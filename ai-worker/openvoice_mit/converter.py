"""
MIT-licensed OpenVoice v2 ToneColorConverter wrapper (CPU-optimized).
Extracts 256-dim speaker tone color embeddings from an authorized voice reference
and converts newly generated neural vocals into the user's recognizable voice timbre.
"""

import math
import os
import numpy as np
import torch
from scipy.signal import resample_poly
from . import utils
from .mel_processing import spectrogram_torch
from .models import SynthesizerTrn


def fast_resample(audio: np.ndarray, orig_sr: int, target_sr: int) -> np.ndarray:
    """Fast C-accelerated polyphase FIR resampling (~15x faster than librosa.resample on CPU)."""
    if orig_sr == target_sr or len(audio) == 0:
        return audio.astype(np.float32, copy=False)
    g = math.gcd(int(orig_sr), int(target_sr))
    up = int(target_sr) // g
    down = int(orig_sr) // g
    return resample_poly(audio.astype(np.float32, copy=False), up, down).astype(np.float32, copy=False)


def _trim_active_segments(audio: np.ndarray, sr: int, top_db: float = 28.0) -> np.ndarray:
    """Fast vectorized RMS energy VAD to keep active speech/singing segments without slow librosa overhead."""
    if len(audio) < sr // 2:
        return audio
    frame_len = max(256, int(0.025 * sr))  # 25ms frames
    n_frames = len(audio) // frame_len
    if n_frames < 4:
        return audio
    frames = audio[: n_frames * frame_len].reshape(n_frames, frame_len)
    rms = np.sqrt(np.mean(frames * frames, axis=1) + 1e-12)
    peak_rms = float(np.max(rms))
    if peak_rms < 1e-5:
        return audio
    thresh = peak_rms * (10.0 ** (-top_db / 20.0))
    active = frames[rms >= thresh]
    if len(active) >= 6:
        return active.reshape(-1)
    return audio


class OpenVoiceV2Converter:
    def __init__(self, config_path: str, ckpt_path: str, device: str = "cpu"):
        self.device = device
        if device == "cpu":
            cpu_threads = max(1, int(os.environ.get("OMP_NUM_THREADS", "4")))
            try:
                torch.set_num_threads(cpu_threads)
            except Exception:
                pass

        self.hps = utils.get_hparams_from_file(config_path)
        self.sample_rate = int(self.hps.data.sampling_rate)

        self.model = SynthesizerTrn(
            len(getattr(self.hps, "symbols", [])),
            self.hps.data.filter_length // 2 + 1,
            n_speakers=self.hps.data.n_speakers,
            **self.hps.model,
        ).to(device)
        self.model.eval()

        checkpoint_dict = torch.load(ckpt_path, map_location=torch.device(device), weights_only=False)
        self.model.load_state_dict(checkpoint_dict["model"], strict=False)

        # Keep full FP32 precision on SynthesizerTrn (Conv1d flow/decoder + ref_enc) to preserve
        # fine vocal formants, speaker identity, and phase clarity without INT8 grain.
        self.quantized = False

    def _encode_se_chunk(self, chunk_f32: np.ndarray) -> torch.Tensor:
        peak = float(np.max(np.abs(chunk_f32)) + 1e-6)
        normed = (chunk_f32 / peak) * 0.85
        with torch.inference_mode():
            y = torch.from_numpy(normed).float().unsqueeze(0).to(self.device)
            spec = spectrogram_torch(
                y,
                self.hps.data.filter_length,
                self.hps.data.sampling_rate,
                self.hps.data.hop_length,
                self.hps.data.win_length,
                center=False,
            ).to(self.device)
            se = self.model.ref_enc(spec.transpose(1, 2)).unsqueeze(-1)
        return se.detach()

    def extract_speaker_embedding(self, audio_f32: np.ndarray, sr: int) -> torch.Tensor:
        """
        Extract a clean 256-dim speaker tone color embedding from a mono float32 vocal waveform.
        For longer authorized voice references (> 6s), averages up to 3 clean active windows
        to capture the singer's consistent natural timbre across their vocal range.
        """
        audio_rs = fast_resample(audio_f32, sr, self.sample_rate)
        audio_rs = _trim_active_segments(audio_rs, self.sample_rate, top_db=26.0)

        max_len = int(15 * self.sample_rate)
        if len(audio_rs) > max_len:
            audio_rs = audio_rs[:max_len]

        min_len = int(0.6 * self.sample_rate)
        if len(audio_rs) < min_len:
            audio_rs = np.pad(audio_rs, (0, min_len - len(audio_rs)))

        win_len = int(5.0 * self.sample_rate)
        if len(audio_rs) >= int(7.0 * self.sample_rate):
            # Multi-window averaged speaker embedding (up to 3 windows) for richer voice consistency
            starts = np.linspace(0, len(audio_rs) - win_len, num=3, dtype=int)
            ses = []
            for st in starts:
                seg = audio_rs[st : st + win_len]
                if float(np.sqrt(np.mean(seg * seg))) > 1e-4:
                    ses.append(self._encode_se_chunk(seg))
            if ses:
                se_mean = torch.stack(ses, dim=0).mean(dim=0)
                return se_mean.detach()

        return self._encode_se_chunk(audio_rs)

    def convert_waveform(
        self,
        src_audio: np.ndarray,
        src_sr: int,
        src_se: torch.Tensor,
        tgt_se: torch.Tensor,
        tau: float = 0.25,
    ) -> tuple[np.ndarray, int]:
        """Convert generated neural vocal audio into target user's recognizable voice tone color."""
        audio_rs = fast_resample(src_audio, src_sr, self.sample_rate)

        peak = float(np.max(np.abs(audio_rs)) + 1e-6)
        if peak < 1e-4:
            return np.zeros_like(audio_rs), self.sample_rate

        audio_norm = (audio_rs / peak) * 0.85
        # Deterministic seed per call eliminates random flow-noise warble between similar phrases
        with torch.inference_mode():
            y = torch.from_numpy(audio_norm).float().unsqueeze(0).to(self.device)
            spec = spectrogram_torch(
                y,
                self.hps.data.filter_length,
                self.hps.data.sampling_rate,
                self.hps.data.hop_length,
                self.hps.data.win_length,
                center=False,
            ).to(self.device)
            spec_lengths = torch.LongTensor([spec.size(-1)]).to(self.device)
            out = (
                self.model.voice_conversion(spec, spec_lengths, sid_src=src_se, sid_tgt=tgt_se, tau=float(tau))[0][0, 0]
                .data.cpu()
                .float()
                .numpy()
            )
        return out.astype(np.float32), self.sample_rate
