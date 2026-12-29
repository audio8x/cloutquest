"""
MIT-licensed OpenVoice v2 ToneColorConverter wrapper.
Extracts 256-dim speaker tone color embeddings from an authorized voice reference
and converts newly generated neural vocals into the user's recognizable voice timbre.
"""

import os
import numpy as np
import torch
import librosa
from . import utils
from .mel_processing import spectrogram_torch
from .models import SynthesizerTrn


class OpenVoiceV2Converter:
    def __init__(self, config_path: str, ckpt_path: str, device: str = "cpu"):
        self.device = device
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

    def extract_speaker_embedding(self, audio_f32: np.ndarray, sr: int) -> torch.Tensor:
        """Extract a normalized 256-dim speaker embedding from a mono float32 vocal waveform."""
        if sr != self.sample_rate:
            audio_rs = librosa.resample(audio_f32.astype(np.float32), orig_sr=sr, target_sr=self.sample_rate)
        else:
            audio_rs = audio_f32.astype(np.float32)

        # Trim silence and keep voiced speech/singing segments for pure timbre extraction
        intervals = librosa.effects.split(audio_rs, top_db=28)
        if len(intervals) > 0:
            chunks = [audio_rs[s:e] for s, e in intervals if (e - s) > int(0.15 * self.sample_rate)]
            if chunks:
                audio_rs = np.concatenate(chunks)

        # Cap at 25s of richest active vocal audio for fast, stable speaker embedding
        max_len = int(25 * self.sample_rate)
        if len(audio_rs) > max_len:
            audio_rs = audio_rs[:max_len]

        # Ensure minimum 0.5s length
        min_len = int(0.5 * self.sample_rate)
        if len(audio_rs) < min_len:
            audio_rs = np.pad(audio_rs, (0, min_len - len(audio_rs)))

        # Peak normalize cleanly
        peak = float(np.max(np.abs(audio_rs)) + 1e-6)
        audio_rs = (audio_rs / peak) * 0.85

        with torch.no_grad():
            y = torch.from_numpy(audio_rs).float().unsqueeze(0).to(self.device)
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

    def convert_waveform(
        self,
        src_audio: np.ndarray,
        src_sr: int,
        src_se: torch.Tensor,
        tgt_se: torch.Tensor,
        tau: float = 0.32,
    ) -> tuple[np.ndarray, int]:
        """Convert generated neural vocal audio into target user's voice tone color."""
        if src_sr != self.sample_rate:
            audio_rs = librosa.resample(src_audio.astype(np.float32), orig_sr=src_sr, target_sr=self.sample_rate)
        else:
            audio_rs = src_audio.astype(np.float32)

        peak = float(np.max(np.abs(audio_rs)) + 1e-6)
        if peak < 1e-4:
            return np.zeros_like(audio_rs), self.sample_rate

        audio_norm = (audio_rs / peak) * 0.85
        with torch.no_grad():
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
                self.model.voice_conversion(spec, spec_lengths, sid_src=src_se, sid_tgt=tgt_se, tau=tau)[0][0, 0]
                .data.cpu()
                .float()
                .numpy()
            )
        return out.astype(np.float32), self.sample_rate
