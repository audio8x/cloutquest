"""
Clout City Records — Genuine AI Vocal Generation & Musical Performance Composer
==============================================================================
Commercially permitted open-source AI stack:
  - Kokoro-82M v1.0 ONNX (Apache 2.0): neural lyric-to-vocal generation
  - OpenVoice v2 ToneColorConverter (MIT): zero-shot voice reference cloning
  - PyWORLD (MIT): 48 kHz studio singing vocoder (melody, flow, harmony resynthesis)

The user's uploaded voice recording is STRICTLY used as a voice reference
(to extract pitch range, tonal character, and 256-dim speaker embedding).
Its raw audio is NEVER placed into the generated song outputs.
"""

from __future__ import annotations

import hashlib
import math
import os
import re
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np
import pyworld as pw
import soundfile as sf
import torch
from kokoro_onnx import Kokoro
from scipy.signal import butter, sosfiltfilt

from openvoice_mit.converter import OpenVoiceV2Converter, fast_resample

VOCODER_SR = 22050  # Native OpenVoice v2 SR — eliminates redundant Python resamples; FFmpeg upsamples cleanly to 48 kHz
TARGET_SR = VOCODER_SR
NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]

# Register-matched Kokoro-82M (Apache 2.0) base voices before OpenVoice v2 timbre cloning
VOICE_POOL_DEEP_MALE = ["am_onyx", "am_fenrir", "am_michael"]
VOICE_POOL_MID_MALE = ["am_michael", "am_adam", "am_eric"]
VOICE_POOL_BRIGHT_MALE = ["am_liam", "am_eric", "am_puck"]
VOICE_POOL_ALTO_FEMALE = ["af_bella", "af_sarah", "af_nicole"]
VOICE_POOL_SOPRANO_FEMALE = ["af_heart", "af_nova", "af_sky"]

GENRE_ADLIBS: dict[str, list[str]] = {
    "melodic rap": ["yeah", "woah", "uh-huh", "ayy", "oh yeah"],
    "trap": ["yeah", "skrrt", "ayy", "uh", "let's go"],
    "rage": ["yeah!", "woah!", "what!", "let's go!", "ayy!"],
    "drill": ["uh", "bow", "look", "yeah", "grrah"],
    "r&b": ["oh yeah", "mmm", "baby", "ooh", "yeah"],
    "pop": ["oh-oh", "yeah", "hey", "ooh", "come on"],
    "hip-hop": ["uh", "check it", "yeah", "yo", "uh-huh"],
    "alternative": ["ooh", "yeah", "ah", "woah", "mmm"],
}


def get_scale_semitones(scale: str) -> list[int]:
    return [0, 2, 4, 5, 7, 9, 11] if scale == "major" else [0, 2, 3, 5, 7, 8, 10]


def midi_to_hz(midi: float) -> float:
    return 440.0 * (2.0 ** ((midi - 69.0) / 12.0))


def hz_to_midi(hz: float) -> float:
    return 69.0 + 12.0 * math.log2(max(20.0, hz) / 440.0)


def scale_degree_to_midi(root_key: str, scale: str, octave_midi_base: int, degree: int) -> float:
    root_idx = NOTE_NAMES.index(root_key) if root_key in NOTE_NAMES else 0
    intervals = get_scale_semitones(scale)
    n = len(intervals)
    oct_shift = degree // n
    deg_mod = degree % n
    return float(octave_midi_base + root_idx + oct_shift * 12 + intervals[deg_mod])


def highpass_clean(audio: np.ndarray, cutoff_hz: float, sr: int) -> np.ndarray:
    if len(audio) < 64:
        return audio
    sos = butter(3, cutoff_hz / (0.5 * sr), btype="highpass", output="sos")
    return sosfiltfilt(sos, audio).astype(np.float32)


def trim_silence_clean(audio: np.ndarray, sr: int, top_db: float = 34.0) -> np.ndarray:
    """Fast vectorized RMS edge-trimming (~20x faster than librosa.effects.trim on CPU)."""
    x = np.asarray(audio, dtype=np.float32)
    n = len(x)
    if n < 256:
        return x
    hop = max(64, int(0.01 * sr))  # 10ms frames
    n_frames = n // hop
    if n_frames < 4:
        return x
    frames = x[: n_frames * hop].reshape(n_frames, hop)
    rms = np.sqrt(np.mean(frames * frames, axis=1) + 1e-12)
    peak_rms = float(np.max(rms))
    if peak_rms < 1e-5:
        return x
    thresh = peak_rms * (10.0 ** (-top_db / 20.0))
    active = np.flatnonzero(rms >= thresh)
    if len(active) == 0:
        return x
    pad_frames = 2  # 20ms safety margin
    start = max(0, (int(active[0]) - pad_frames) * hop)
    end = min(n, (int(active[-1]) + 1 + pad_frames) * hop)
    trimmed = x[start:end]
    if len(trimmed) < int(0.08 * sr):
        return x
    return trimmed


@dataclass
class VoiceReferenceProfile:
    median_f0_hz: float
    min_f0_hz: float
    max_f0_hz: float
    spectral_centroid_hz: float
    register_label: str
    base_voice_pool: list[str]
    duration_sec: float
    speaker_embedding: Any  # torch.Tensor
    profile_id: str = ""


@dataclass
class LyricLine:
    text: str
    section_type: str  # verse | chorus | hook | pre_chorus | bridge | intro | outro
    section_label: str
    word_count: int


def parse_lyrics_lines(lyrics: str) -> list[LyricLine]:
    """Parse lyrics into structured performable lines with verse/chorus/hook labels."""
    header_re = re.compile(
        r"^[\[(]?\s*(intro|verse\s*\d*|pre[- ]?chorus|chorus|hook|bridge|outro|refrain)\s*:?\s*[\])]?$",
        re.IGNORECASE,
    )
    lines_out: list[LyricLine] = []
    cur_type = "verse"
    cur_label = "Verse 1"

    for raw in (lyrics or "").splitlines():
        clean = raw.strip()
        if not clean:
            continue
        m = header_re.match(clean)
        if m:
            tag = m.group(1).lower()
            if "pre" in tag:
                cur_type = "pre_chorus"
            elif "chorus" in tag or "refrain" in tag:
                cur_type = "chorus"
            elif "hook" in tag:
                cur_type = "hook"
            elif "bridge" in tag:
                cur_type = "bridge"
            elif "intro" in tag:
                cur_type = "intro"
            elif "outro" in tag:
                cur_type = "outro"
            else:
                cur_type = "verse"
            cur_label = re.sub(r"\s+", " ", m.group(1)).title()
            continue

        # Remove inline stage directions in brackets/parens if purely non-lyrical
        spoken = re.sub(r"\[[^\]]*\]", "", clean).strip()
        if len(spoken) < 2:
            continue
        wc = len(re.findall(r"[A-Za-z0-9']+", spoken))
        lines_out.append(
            LyricLine(
                text=spoken,
                section_type=cur_type,
                section_label=cur_label,
                word_count=max(1, wc),
            )
        )

    # If no explicit chorus/hook markers were provided and we have >= 4 lines, mark second half as hook lift
    if lines_out and not any(l.section_type in ("chorus", "hook") for l in lines_out):
        if len(lines_out) >= 4:
            mid = len(lines_out) // 2
            for idx in range(mid, len(lines_out)):
                lines_out[idx].section_type = "hook"
                lines_out[idx].section_label = "Hook"

    return lines_out[:24]  # Cap at 24 lines (~90s) for crisp focused studio songs


def time_stretch_world(
    f0: np.ndarray, sp: np.ndarray, ap: np.ndarray, target_frames: int
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Cleanly resample WORLD vocoder parameter frames without phase-vocoder smearing."""
    src_frames = len(f0)
    if src_frames < 4 or target_frames < 4 or abs(src_frames - target_frames) <= 2:
        return f0, sp, ap

    src_x = np.linspace(0.0, 1.0, src_frames)
    dst_x = np.linspace(0.0, 1.0, target_frames)

    # Interpolate voiced/unvoiced F0 cleanly (nearest for unvoiced boundaries, linear inside voiced)
    voiced = f0 > 40.0
    voiced_dst = np.interp(dst_x, src_x, voiced.astype(np.float64)) >= 0.5
    f0_filled = f0.copy()
    if np.any(voiced):
        v_idx = np.where(voiced)[0]
        f0_filled = np.interp(np.arange(src_frames), v_idx, f0[v_idx])
    f0_dst = np.interp(dst_x, src_x, f0_filled)
    f0_dst[~voiced_dst] = 0.0

    # Interpolate spectral envelope & aperiodicity along time axis
    idx_float = dst_x * (src_frames - 1)
    idx0 = np.floor(idx_float).astype(np.int32)
    idx1 = np.minimum(src_frames - 1, idx0 + 1)
    frac = (idx_float - idx0)[:, None]

    sp_dst = sp[idx0] * (1.0 - frac) + sp[idx1] * frac
    ap_dst = ap[idx0] * (1.0 - frac) + ap[idx1] * frac
    return f0_dst.astype(np.float64), sp_dst.astype(np.float64), ap_dst.astype(np.float64)


class CloutAiVocalEngine:
    """
    Loads Apache-2.0 Kokoro-82M (INT8 ONNX) + MIT OpenVoice v2 ToneColorConverter + MIT PyWORLD
    to generate brand-new AI singing/rapping vocal performances from lyrics + voice reference.
    """

    def __init__(self, models_dir: str | Path, device: str = "cpu"):
        self.models_dir = Path(models_dir)
        self.device = device

        kokoro_int8 = self.models_dir / "kokoro" / "kokoro-v1.0.int8.onnx"
        kokoro_fp32 = self.models_dir / "kokoro" / "kokoro-v1.0.onnx"
        kokoro_onnx = kokoro_int8 if kokoro_int8.exists() else kokoro_fp32
        kokoro_voices = self.models_dir / "kokoro" / "voices-v1.0.bin"
        ov_cfg = self.models_dir / "openvoice_v2" / "config.json"
        ov_ckpt = self.models_dir / "openvoice_v2" / "checkpoint.pth"

        missing = [str(p) for p in (kokoro_onnx, kokoro_voices, ov_cfg, ov_ckpt) if not p.exists()]
        if missing:
            raise FileNotFoundError(
                f"Missing required open-source AI model weights: {', '.join(missing)}. "
                f"Run `python ai-worker/download_models.py` first."
            )

        self.kokoro_quantized = kokoro_onnx.name.endswith(".int8.onnx")
        self.kokoro = Kokoro(str(kokoro_onnx), str(kokoro_voices))
        self.available_voices = set(self.kokoro.get_voices())
        self.converter = OpenVoiceV2Converter(str(ov_cfg), str(ov_ckpt), device=device)
        self._base_se_cache: dict[str, Any] = {}
        self._adlib_cache: dict[tuple[str, str, str], np.ndarray] = {}  # (profile_id, voice, text) -> cloned 22k audio
        self._load_prewarmed_base_se()

    def _load_prewarmed_base_se(self) -> None:
        cache_path = self.models_dir / "openvoice_v2" / "base_se_cache.pt"
        if not cache_path.exists():
            return
        try:
            loaded = torch.load(str(cache_path), map_location=torch.device(self.device), weights_only=False)
            if isinstance(loaded, dict):
                for k, v in loaded.items():
                    self._base_se_cache[str(k)] = v.to(self.device) if hasattr(v, "to") else v
                print(f"[clout-ai-worker] Loaded {len(self._base_se_cache)} pre-warmed base speaker embeddings")
        except Exception as exc:
            print(f"[clout-ai-worker] Pre-warmed base SE cache load skipped: {exc}")

    def _pick_valid_voice(self, candidates: list[str], index: int = 0) -> str:
        valid = [v for v in candidates if v in self.available_voices]
        if valid:
            return valid[index % len(valid)]
        for fallback in ("am_michael", "af_heart", "am_adam", "af_bella"):
            if fallback in self.available_voices:
                return fallback
        return next(iter(self.available_voices))

    def _get_base_speaker_se(self, voice_name: str):
        if voice_name in self._base_se_cache:
            return self._base_se_cache[voice_name]
        # Generate a short neutral calibration phrase to extract exact source tone color embedding
        cal_audio, cal_sr = self.kokoro.create(
            "Music flows through the city lights tonight, every melody shining bright and clear.",
            voice=voice_name,
            speed=1.0,
            lang="en-us",
        )
        se = self.converter.extract_speaker_embedding(cal_audio, cal_sr)
        self._base_se_cache[voice_name] = se
        return se

    def _load_mono_22k(self, audio_path: str) -> tuple[np.ndarray, float]:
        """Fast C-level audio decode via soundfile + polyphase resample to 22.05 kHz (librosa fallback only for non-PCM)."""
        try:
            data, sr = sf.read(audio_path, dtype="float32", always_2d=False)
            if data.ndim > 1:
                data = np.mean(data, axis=1, dtype=np.float32)
            dur = float(len(data) / max(1, sr))
            if sr != VOCODER_SR:
                data = fast_resample(data, sr, VOCODER_SR)
            return data.astype(np.float32, copy=False), dur
        except Exception:
            import librosa

            audio, sr = librosa.load(audio_path, sr=VOCODER_SR, mono=True)
            return audio.astype(np.float32, copy=False), float(len(audio) / VOCODER_SR)

    def analyze_voice_reference(self, ref_wav_path: str, profile_id: str = "") -> VoiceReferenceProfile:
        """
        Analyze uploaded voice reference ONCE per session for pitch range, spectral tone,
        and 256-dim speaker embedding (native 22.05 kHz — ~5x faster than 48 kHz librosa).
        """
        audio, duration_sec = self._load_mono_22k(ref_wav_path)
        if duration_sec < 0.8:
            raise ValueError("Voice reference recording must be at least 1 second long.")

        clean = highpass_clean(audio, 75.0, VOCODER_SR)
        trimmed = trim_silence_clean(clean, VOCODER_SR, top_db=30.0)
        # Analyze up to 10s of active audio at 22.05 kHz with speed=2 DIO + stonemask
        sample_for_f0 = trimmed[: int(10 * VOCODER_SR)].astype(np.float64)

        f0, t = pw.dio(sample_for_f0, VOCODER_SR, f0_floor=65.0, f0_ceil=750.0, frame_period=10.0, speed=2)
        f0 = pw.stonemask(sample_for_f0, f0, t, VOCODER_SR)
        voiced = f0[(f0 > 68.0) & (f0 < 720.0)]

        if len(voiced) >= 10:
            median_f0 = float(np.median(voiced))
            min_f0 = float(np.percentile(voiced, 15))
            max_f0 = float(np.percentile(voiced, 85))
        else:
            median_f0, min_f0, max_f0 = 155.0, 115.0, 220.0

        # Fast vectorized FFT spectral centroid on up to 6s of active audio
        c_slice = trimmed[: int(6 * VOCODER_SR)]
        frame_len = 1024
        n_f = max(1, len(c_slice) // frame_len)
        if n_f >= 2:
            framed = c_slice[: n_f * frame_len].reshape(n_f, frame_len) * np.hanning(frame_len).astype(np.float32)
            mag = np.abs(np.fft.rfft(framed, axis=1)) + 1e-8
            freqs = np.fft.rfftfreq(frame_len, d=1.0 / VOCODER_SR)
            centroid = float(np.mean(np.sum(mag * freqs[None, :], axis=1) / np.sum(mag, axis=1)))
        else:
            centroid = 1800.0

        if median_f0 < 128.0:
            register_label = "Deep Baritone / Bass"
            pool = VOICE_POOL_DEEP_MALE
        elif median_f0 < 168.0:
            register_label = "Warm Baritone / Tenor"
            pool = VOICE_POOL_MID_MALE
        elif median_f0 < 205.0:
            register_label = "Bright Tenor / Alto"
            pool = VOICE_POOL_BRIGHT_MALE if centroid < 2250 else VOICE_POOL_ALTO_FEMALE
        elif median_f0 < 260.0:
            register_label = "Alto / Mezzo-Soprano"
            pool = VOICE_POOL_ALTO_FEMALE
        else:
            register_label = "Soprano / High Melodic"
            pool = VOICE_POOL_SOPRANO_FEMALE

        # clean is already at 22.05 kHz -> zero resampling inside extract_speaker_embedding!
        tgt_se = self.converter.extract_speaker_embedding(clean, VOCODER_SR)

        return VoiceReferenceProfile(
            median_f0_hz=round(median_f0, 1),
            min_f0_hz=round(min_f0, 1),
            max_f0_hz=round(max_f0, 1),
            spectral_centroid_hz=round(centroid, 1),
            register_label=register_label,
            base_voice_pool=pool,
            duration_sec=round(duration_sec, 2),
            speaker_embedding=tgt_se,
            profile_id=profile_id,
        )

    def _synthesize_cloned_phrase(
        self,
        text: str,
        voice_name: str,
        speed: float,
        tgt_se: Any,
        tau: float = 0.34,
    ) -> np.ndarray:
        """
        1. Generate brand-new neural speech/vocal audio for `text` using Kokoro-82M INT8 ONNX (Apache 2.0).
        2. Clone the user's recognizable voice timbre onto it using OpenVoice v2 (MIT) at 22.05 kHz.
        3. Keep natively at VOCODER_SR (22.05 kHz) — zero redundant resampling before PyWORLD!
        """
        base_audio, base_sr = self.kokoro.create(text, voice=voice_name, speed=float(speed), lang="en-us")
        base_audio = trim_silence_clean(np.asarray(base_audio, dtype=np.float32), base_sr, top_db=36.0)
        if len(base_audio) < int(0.06 * base_sr):
            return np.zeros(int(0.2 * VOCODER_SR), dtype=np.float32)

        src_se = self._get_base_speaker_se(voice_name)
        cloned_audio, cloned_sr = self.converter.convert_waveform(
            base_audio, base_sr, src_se=src_se, tgt_se=tgt_se, tau=tau
        )

        if cloned_sr != VOCODER_SR:
            audio_voc = fast_resample(cloned_audio, cloned_sr, VOCODER_SR)
        else:
            audio_voc = cloned_audio.astype(np.float32, copy=False)
        audio_voc = highpass_clean(audio_voc, 75.0, VOCODER_SR)
        return trim_silence_clean(audio_voc, VOCODER_SR, top_db=36.0)

    def _get_cached_adlib_phrase(
        self,
        profile_id: str,
        text: str,
        voice_name: str,
        speed: float,
        tgt_se: Any,
    ) -> np.ndarray:
        key = (profile_id or "default", voice_name, text.strip().lower())
        cached = self._adlib_cache.get(key)
        if cached is not None:
            return cached
        cloned = self._synthesize_cloned_phrase(text, voice_name=voice_name, speed=speed, tgt_se=tgt_se)
        if len(self._adlib_cache) >= 48:
            self._adlib_cache.pop(next(iter(self._adlib_cache)))
        self._adlib_cache[key] = cloned
        return cloned

    def _analyze_phrase_world(
        self,
        phrase_voc: np.ndarray,
        target_dur_sec: float,
    ) -> tuple[np.ndarray, np.ndarray, np.ndarray, float] | None:
        """
        Perform PyWORLD harmonic/spectral/aperiodicity analysis ONCE per phrase at 22.05 kHz
        (frame_period=10ms, DIO speed=2 + stonemask). Releases GIL cleanly for multi-core execution!
        """
        frame_period = 10.0
        x = phrase_voc.astype(np.float64)
        if len(x) < 1024:
            return None

        f0, t = pw.dio(x, VOCODER_SR, f0_floor=65.0, f0_ceil=820.0, frame_period=frame_period, speed=2)
        f0 = pw.stonemask(x, f0, t, VOCODER_SR)
        sp = pw.cheaptrick(x, f0, t, VOCODER_SR)
        ap = pw.d4c(x, f0, t, VOCODER_SR)

        cur_dur = len(x) / VOCODER_SR
        clamped_target = max(cur_dur * 0.74, min(cur_dur * 1.38, target_dur_sec))
        target_frames = max(10, int(round((clamped_target * 1000.0) / frame_period)))
        f0, sp, ap = time_stretch_world(f0, sp, ap, target_frames)
        return f0, sp, ap, frame_period

    def _synthesize_from_world(
        self,
        base_f0: np.ndarray,
        base_sp: np.ndarray,
        base_ap: np.ndarray,
        frame_period: float,
        *,
        melody_midis: list[float],
        autotune_intensity: float,  # 0..100
        vocal_energy: float,  # 0..100
        vocal_clarity: float,  # 0..100
        vibrato_depth_cents: float = 18.0,
        harmonic_shift_semitones: float = 0.0,
        vibrato_phase_rad: float = 0.0,
        warmth_tilt: float = 0.0,
    ) -> np.ndarray:
        """
        Synthesizes one expressive, key-locked sung/rapped vocal layer from pre-analyzed
        PyWORLD (f0, sp, ap) features at native 22.05 kHz float32 (FFmpeg upsamples cleanly to 48 kHz).
        """
        f0 = base_f0.copy()
        n_frames = len(f0)
        voiced_mask = f0 > 50.0
        if np.any(voiced_mask) and len(melody_midis) > 0:
            n_notes = len(melody_midis)
            frame_pos = np.arange(n_frames, dtype=np.float64)
            note_idx = np.minimum(n_notes - 1, ((frame_pos / max(1, n_frames - 1)) * n_notes).astype(np.int32))
            mel_arr = np.asarray(melody_midis, dtype=np.float64) + harmonic_shift_semitones
            target_midi = mel_arr[note_idx]

            at_norm = max(0.0, min(1.0, autotune_intensity / 100.0))
            glide_frames = max(1, int(round(6 - at_norm * 4.5)))
            kernel = np.hanning(glide_frames * 2 + 1)
            kernel /= np.sum(kernel)
            smooth_target_midi = np.convolve(np.pad(target_midi, glide_frames, mode="edge"), kernel, mode="valid")[:n_frames]

            vib_scale = max(0.15, 1.0 - at_norm * 0.72)
            time_sec = frame_pos * (frame_period / 1000.0)
            vibrato_st = (vibrato_depth_cents / 100.0) * vib_scale * np.sin(2.0 * np.pi * 5.4 * time_sec + vibrato_phase_rad)

            voiced_f0 = f0[voiced_mask]
            orig_med_midi = hz_to_midi(float(np.median(voiced_f0)))
            orig_midi = np.where(voiced_mask, 69.0 + 12.0 * np.log2(np.maximum(f0, 50.0) / 440.0), orig_med_midi)
            inflection = np.clip(orig_midi - orig_med_midi, -3.0, 3.0) * (0.32 * (1.0 - at_norm * 0.65))

            melody_lock = 0.72 + 0.28 * at_norm
            new_midi = orig_midi * (1.0 - melody_lock) + (smooth_target_midi + inflection + vibrato_st) * melody_lock
            new_f0 = np.where(voiced_mask, np.clip(440.0 * (2.0 ** ((new_midi - 69.0) / 12.0)), 68.0, 880.0), 0.0)
            f0 = new_f0

        # Presence, air & warmth tilt in WORLD spectral envelope (Nyquist = 11,025 Hz)
        n_bins = base_sp.shape[1]
        freqs = np.linspace(0.0, VOCODER_SR / 2.0, n_bins)
        clarity_boost = 0.75 + (vocal_clarity / 100.0) * 0.95
        energy_boost = 0.85 + (vocal_energy / 100.0) * 0.55

        presence_curve = 1.0 + 0.42 * clarity_boost * np.exp(-((freqs - 3400.0) / 1600.0) ** 2)
        air_curve = 1.0 + 0.44 * clarity_boost * np.exp(-((freqs - 7800.0) / 2400.0) ** 2)
        mud_curve = 1.0 - 0.16 * np.exp(-((freqs - 280.0) / 130.0) ** 2)
        warmth_curve = 1.0 + warmth_tilt * np.exp(-((freqs - 1200.0) / 900.0) ** 2) if warmth_tilt != 0.0 else 1.0
        tilt = (presence_curve * air_curve * mud_curve * warmth_curve) ** 2
        sp = np.maximum(1e-16, base_sp * tilt[None, :] * (energy_boost ** 0.4))
        ap = np.clip(base_ap * (0.94 - 0.12 * (vocal_clarity / 100.0)), 0.001, 0.999)

        y = pw.synthesize(f0, sp, ap, VOCODER_SR, frame_period=frame_period)
        y = np.nan_to_num(y, nan=0.0, posinf=0.0, neginf=0.0).astype(np.float32)

        fade_len = min(int(0.012 * VOCODER_SR), len(y) // 4)
        if fade_len > 2:
            ramp = np.linspace(0.0, 1.0, fade_len, dtype=np.float32)
            y[:fade_len] *= ramp
            y[-fade_len:] *= ramp[::-1]

        peak = float(np.max(np.abs(y)) + 1e-6)
        if peak > 0.01:
            y = (y / peak) * 0.78
        return y

    def _apply_musical_melody_world(
        self,
        phrase_voc: np.ndarray,
        *,
        target_dur_sec: float,
        melody_midis: list[float],
        autotune_intensity: float,
        vocal_energy: float,
        vocal_clarity: float,
        vibrato_depth_cents: float = 18.0,
        harmonic_shift_semitones: float = 0.0,
        formant_preserve_ratio: float = 1.0,
    ) -> np.ndarray:
        analyzed = self._analyze_phrase_world(phrase_voc, target_dur_sec)
        if analyzed is None:
            return phrase_voc.astype(np.float32, copy=False)
        f0, sp, ap, fp = analyzed
        return self._synthesize_from_world(
            f0,
            sp,
            ap,
            fp,
            melody_midis=melody_midis,
            autotune_intensity=autotune_intensity,
            vocal_energy=vocal_energy,
            vocal_clarity=vocal_clarity,
            vibrato_depth_cents=vibrato_depth_cents,
            harmonic_shift_semitones=harmonic_shift_semitones,
        )

    def _compose_melody_degrees(
        self,
        version_index: int,
        section_type: str,
        line_idx: int,
        word_count: int,
        melody_complexity: float,
        genre: str,
        seed_int: int,
    ) -> list[int]:
        """
        Generates 3 genuinely distinct melodic motifs (scale degrees) per song version,
        evolving dynamically between Verses and Choruses/Hooks and scaled by melody_complexity.
        """
        g = genre.lower()
        is_hook = section_type in ("chorus", "hook", "bridge")
        n_notes = max(3, min(10, int(round(3 + (melody_complexity / 100.0) * 5))))

        if version_index == 1:
            base_hook = [0, 2, 4, 4, 5, 4, 2, 0]
            base_verse = [0, 1, 2, 2, 0, 2, 3, 2]
        elif version_index == 2:
            base_hook = [4, 5, 6, 7, 6, 5, 4, 2]
            base_verse = [2, 4, 3, 2, 0, 2, 1, 0]
        else:
            base_hook = [0, 4, 4, 7, 5, 4, 2, 4]
            base_verse = [0, 0, 2, 0, 3, 2, 0, -1]

        if "drill" in g or "hip-hop" in g:
            if not is_hook:
                base_verse = [0, 0, 1, 0, 2, 0, 1, 0] if version_index != 2 else [2, 2, 1, 0, 2, 1, 0, 0]
        elif "r&b" in g or "pop" in g:
            if is_hook:
                base_hook = [d + (1 if idx % 3 == 2 else 0) for idx, d in enumerate(base_hook)]
        elif "rage" in g:
            if is_hook:
                base_hook = [d + (2 if idx % 2 == 1 else 0) for idx, d in enumerate(base_hook)]

        motif = base_hook if is_hook else base_verse
        shift = ((line_idx + seed_int) % 3) - 1 if melody_complexity > 35 else 0
        out: list[int] = []
        for i in range(n_notes):
            deg = motif[(i + line_idx) % len(motif)]
            if melody_complexity < 25:
                deg = int(round(deg * 0.4))
            elif melody_complexity > 70 and is_hook and i == n_notes - 2:
                deg += 2
            out.append(deg + shift)
        return out

    def generate_version_vocals(
        self,
        *,
        version_index: int,  # 1 | 2 | 3
        lyrics: str,
        voice_profile: VoiceReferenceProfile,
        bpm: float,
        musical_key: str,
        musical_scale: str,
        first_beat_sec: float,
        genre: str,
        controls: dict[str, Any],
        output_dir: str | Path,
        seed_str: str = "clout",
        max_duration_sec: float | None = None,
        on_line_progress: Any = None,
        should_cancel: Any = None,
    ) -> dict[str, Any]:
        """
        Generates a complete, original, beat-synchronized AI vocal performance (lead + harmonies + doubles + ad-libs)
        for one song version using the user's cloned voice performing the submitted lyrics.

        Optimized 2-phase CPU architecture:
          Phase 1: Kokoro-82M INT8 ONNX + OpenVoice v2 ToneColorConverter (uses all intra-op threads cleanly).
          Phase 2: Multi-core ThreadPoolExecutor PyWORLD analysis + Auto-Tune + harmonies + stereo doubles
                   (PyWORLD C extensions release the GIL, scaling cleanly across all CPU cores).
        Saves lossless 22.05 kHz 24-bit PCM WAV stems into `output_dir` (FFmpeg upsamples to 48 kHz/24-bit on master).
        """
        t_start = time.perf_counter()
        out_dir = Path(output_dir)
        out_dir.mkdir(parents=True, exist_ok=True)

        lines = parse_lyrics_lines(lyrics)
        if not lines:
            raise ValueError("No performable lyrics were found. Please enter lyrics to generate vocals.")

        autotune_intensity = float(controls.get("autotuneIntensity", 78))
        vocal_energy = float(controls.get("vocalEnergy", 72))
        melody_complexity = float(controls.get("melodyComplexity", 65))
        vocal_clarity = float(controls.get("vocalClarity", 76))
        harmony_intensity = float(controls.get("harmonyIntensity", 48))

        user_med_midi = hz_to_midi(voice_profile.median_f0_hz)
        root_idx = NOTE_NAMES.index(musical_key) if musical_key in NOTE_NAMES else 0
        best_oct_base = 48
        best_dist = 999.0
        for oct_base in (36, 48, 60):
            cand = oct_base + root_idx + 2
            d = abs(cand - user_med_midi)
            if d < best_dist:
                best_dist = d
                best_oct_base = oct_base

        seed_int = int(hashlib.sha256(f"{seed_str}-{version_index}-{genre}".encode()).hexdigest()[:8], 16)

        if version_index == 1:
            base_speed = 0.98 + (vocal_energy - 50) * 0.0018
            lead_voice = self._pick_valid_voice(voice_profile.base_voice_pool, 0)
            bar_beats_per_line = 4.0
            eff_autotune = max(75.0, min(100.0, autotune_intensity * 0.75 + 25.0))
            vibrato_cents = 14.0
            flow_label = "Melodic Anthem Pocket (1-bar flow, crisp hook lift)"
        elif version_index == 2:
            base_speed = 0.86 + (vocal_energy - 50) * 0.0012
            lead_voice = self._pick_valid_voice(voice_profile.base_voice_pool, 1)
            bar_beats_per_line = 6.0
            eff_autotune = max(60.0, min(92.0, autotune_intensity * 0.85 + 8.0))
            vibrato_cents = 26.0
            flow_label = "Atmospheric Legato Flow (spacious phrasing, choir harmonies)"
        else:
            base_speed = 1.12 + (vocal_energy - 50) * 0.0022
            lead_voice = self._pick_valid_voice(voice_profile.base_voice_pool, 2)
            bar_beats_per_line = 3.5
            eff_autotune = max(68.0, min(96.0, autotune_intensity * 0.8 + 16.0))
            vibrato_cents = 10.0
            flow_label = "Energetic Syncopated Bounce (punchy double-tracked cadence)"

        beat_sec = 60.0 / max(65.0, min(185.0, float(bpm)))
        intro_sec = first_beat_sec + beat_sec * (2.0 if version_index == 2 else 1.0)
        is_preview = max_duration_sec is not None and float(max_duration_sec) > 0.0

        # Pre-plan line slots & melodies; trim cleanly for Quick Preview (e.g. ~15s)
        planned_lines: list[dict[str, Any]] = []
        projected_sec = intro_sec
        for idx, line in enumerate(lines):
            is_hook = line.section_type in ("chorus", "hook", "bridge")
            words_factor = max(0.75, min(2.0, line.word_count / 6.5))
            beats_for_line = max(2.0, round(bar_beats_per_line * words_factor * 2.0) / 2.0)
            slot_sec = beats_for_line * beat_sec
            active_target_sec = max(0.65, slot_sec - beat_sec * (0.45 if version_index == 2 else 0.25))

            if is_preview and len(planned_lines) >= 2 and (projected_sec + active_target_sec) > (float(max_duration_sec) - 0.6):
                break

            degrees = self._compose_melody_degrees(
                version_index=version_index,
                section_type=line.section_type,
                line_idx=idx,
                word_count=line.word_count,
                melody_complexity=melody_complexity,
                genre=genre,
                seed_int=seed_int,
            )
            midis = [scale_degree_to_midi(musical_key, musical_scale, best_oct_base, d) for d in degrees]
            line_speed = max(0.75, min(1.32, base_speed * (0.94 if is_hook else 1.03)))

            # Decide musical ad-lib token (uses cached cloned ad-lib bank -> near-zero extra CPU!)
            should_adlib = (not is_preview or idx == 1) and (
                (is_hook and idx % 2 == 1) or (version_index == 3 and idx % 3 == 0)
            )
            adlib_text = None
            if should_adlib:
                g_key = next((k for k in GENRE_ADLIBS if k in genre.lower()), "melodic rap")
                adlib_bank = GENRE_ADLIBS[g_key]
                adlib_text = adlib_bank[(idx + version_index) % len(adlib_bank)]

            planned_lines.append(
                {
                    "idx": idx,
                    "line": line,
                    "is_hook": is_hook,
                    "slot_sec": slot_sec,
                    "active_target_sec": active_target_sec,
                    "degrees": degrees,
                    "midis": midis,
                    "line_speed": line_speed,
                    "adlib_text": adlib_text,
                }
            )
            projected_sec += slot_sec
            if is_preview and len(planned_lines) >= 6:
                break

        total_lines = len(planned_lines)
        total_steps = max(1, total_lines * 2)

        # ------------------------------------------------------------------
        # Phase 1: Neural Lyric Synthesis (Kokoro INT8 ONNX) + Voice Cloning (OpenVoice v2)
        # Sequential so ONNX Runtime & PyTorch use all CPU threads without contention.
        # ------------------------------------------------------------------
        t_tts_start = time.perf_counter()
        cloned_items: list[dict[str, Any]] = []
        for step_i, plan in enumerate(planned_lines):
            if should_cancel and should_cancel():
                raise RuntimeError("Generation cancelled by user.")
            if on_line_progress:
                on_line_progress(step_i + 1, total_steps, f"{plan['line'].section_label} • cloning voice")

            cloned_raw = self._synthesize_cloned_phrase(
                plan["line"].text,
                voice_name=lead_voice,
                speed=plan["line_speed"],
                tgt_se=voice_profile.speaker_embedding,
            )
            cloned_adlib = None
            if plan["adlib_text"]:
                cloned_adlib = self._get_cached_adlib_phrase(
                    profile_id=voice_profile.profile_id,
                    text=plan["adlib_text"],
                    voice_name=lead_voice,
                    speed=1.08 if version_index == 3 else 0.92,
                    tgt_se=voice_profile.speaker_embedding,
                )
            cloned_items.append({**plan, "cloned_raw": cloned_raw, "cloned_adlib": cloned_adlib})
        tts_clone_ms = int((time.perf_counter() - t_tts_start) * 1000)

        # ------------------------------------------------------------------
        # Phase 2: Multi-core PyWORLD Singing Vocoder (Auto-Tune, Harmonies, Stereo Doubles, Ad-libs)
        # PyWORLD releases the Python GIL -> scales cleanly across all 4 Modal CPU cores!
        # ------------------------------------------------------------------
        t_world_start = time.perf_counter()

        def _vocode_line(item: dict[str, Any]) -> dict[str, Any]:
            if should_cancel and should_cancel():
                raise RuntimeError("Generation cancelled by user.")
            line = item["line"]
            is_hook = item["is_hook"]
            degrees = item["degrees"]
            midis = item["midis"]
            cloned_raw = item["cloned_raw"]
            active_target_sec = item["active_target_sec"]

            analyzed_lead = self._analyze_phrase_world(cloned_raw, active_target_sec)
            if analyzed_lead is not None:
                l_f0, l_sp, l_ap, l_fp = analyzed_lead
                sung_lead = self._synthesize_from_world(
                    l_f0,
                    l_sp,
                    l_ap,
                    l_fp,
                    melody_midis=midis,
                    autotune_intensity=eff_autotune,
                    vocal_energy=vocal_energy + (10.0 if is_hook else 0.0),
                    vocal_clarity=vocal_clarity,
                    vibrato_depth_cents=vibrato_cents,
                )
            else:
                sung_lead = cloned_raw.astype(np.float32, copy=False)

            harm_left = None
            harm_right = None
            dbl_left = None
            dbl_right = None

            harm_active = harmony_intensity >= 15.0 and (is_hook or version_index == 2)
            if harm_active and analyzed_lead is not None:
                l_f0, l_sp, l_ap, l_fp = analyzed_lead
                harm3_midis = [scale_degree_to_midi(musical_key, musical_scale, best_oct_base, d + 2) for d in degrees]
                harm_left = self._synthesize_from_world(
                    l_f0,
                    l_sp,
                    l_ap,
                    l_fp,
                    melody_midis=harm3_midis,
                    autotune_intensity=95.0,
                    vocal_energy=vocal_energy * 0.85,
                    vocal_clarity=vocal_clarity * 0.9,
                    vibrato_depth_cents=vibrato_cents * 0.8,
                )
                if version_index == 2 or is_hook:
                    step2 = -2 if user_med_midi > 60 else 4
                    harm5_midis = [
                        scale_degree_to_midi(musical_key, musical_scale, best_oct_base, d + step2) for d in degrees
                    ]
                    harm_right = self._synthesize_from_world(
                        l_f0,
                        l_sp,
                        l_ap,
                        l_fp,
                        melody_midis=harm5_midis,
                        autotune_intensity=95.0,
                        vocal_energy=vocal_energy * 0.82,
                        vocal_clarity=vocal_clarity * 0.88,
                        vibrato_depth_cents=vibrato_cents * 0.8,
                    )

            # Studio stereo doubles derived directly from analyzed lead (zero redundant Kokoro/OpenVoice/WORLD runs!)
            if (version_index == 3 or (version_index == 1 and is_hook)) and analyzed_lead is not None:
                l_f0, l_sp, l_ap, l_fp = analyzed_lead
                dbl_left = self._synthesize_from_world(
                    l_f0,
                    l_sp,
                    l_ap,
                    l_fp,
                    melody_midis=[m - 0.09 for m in midis],
                    autotune_intensity=min(100.0, eff_autotune + 6.0),
                    vocal_energy=vocal_energy,
                    vocal_clarity=vocal_clarity * 0.94,
                    vibrato_depth_cents=10.0,
                    vibrato_phase_rad=1.4,
                    warmth_tilt=0.14,
                )
                if version_index == 3:
                    dbl_right = self._synthesize_from_world(
                        l_f0,
                        l_sp,
                        l_ap,
                        l_fp,
                        melody_midis=[m + 0.09 for m in midis],
                        autotune_intensity=min(100.0, eff_autotune + 6.0),
                        vocal_energy=vocal_energy,
                        vocal_clarity=vocal_clarity * 0.94,
                        vibrato_depth_cents=10.0,
                        vibrato_phase_rad=2.9,
                        warmth_tilt=-0.10,
                    )

            adlib_audio = None
            if item["cloned_adlib"] is not None:
                adlib_midis = [
                    scale_degree_to_midi(musical_key, musical_scale, best_oct_base, 4),
                    scale_degree_to_midi(musical_key, musical_scale, best_oct_base, 2),
                ]
                adlib_audio = self._apply_musical_melody_world(
                    item["cloned_adlib"],
                    target_dur_sec=min(1.0, beat_sec * 1.3),
                    melody_midis=adlib_midis,
                    autotune_intensity=92.0,
                    vocal_energy=vocal_energy,
                    vocal_clarity=vocal_clarity,
                    vibrato_depth_cents=16.0,
                )

            return {
                "idx": item["idx"],
                "slot_sec": item["slot_sec"],
                "active_target_sec": active_target_sec,
                "section_type": line.section_type,
                "section_label": line.section_label,
                "text": line.text,
                "melody_midis": [round(m, 1) for m in midis],
                "lead": sung_lead,
                "harm_l": harm_left,
                "harm_r": harm_right,
                "dbl_l": dbl_left,
                "dbl_r": dbl_right,
                "adlib": adlib_audio,
                "adlib_pan": -0.65 if item["idx"] % 2 == 0 else 0.65,
            }

        max_workers = max(1, min(4, os.cpu_count() or 2, total_lines))
        vocoded_by_idx: dict[int, dict[str, Any]] = {}
        done_count = 0
        if max_workers == 1:
            for item in cloned_items:
                res = _vocode_line(item)
                vocoded_by_idx[res["idx"]] = res
                done_count += 1
                if on_line_progress:
                    on_line_progress(total_lines + done_count, total_steps, f"{res['section_label']} • Auto-Tune & harmonies")
        else:
            with ThreadPoolExecutor(max_workers=max_workers, thread_name_prefix="pyworld") as pool:
                futures = [pool.submit(_vocode_line, item) for item in cloned_items]
                for fut in as_completed(futures):
                    res = fut.result()
                    vocoded_by_idx[res["idx"]] = res
                    done_count += 1
                    if on_line_progress:
                        on_line_progress(total_lines + done_count, total_steps, f"{res['section_label']} • Auto-Tune & harmonies")

        world_vocoder_ms = int((time.perf_counter() - t_world_start) * 1000)

        # Assemble beat-locked timeline in original lyric order
        rendered_phrases: list[dict[str, Any]] = []
        cursor_sec = intro_sec
        for item in cloned_items:
            p = vocoded_by_idx[item["idx"]]
            dur_s = len(p["lead"]) / VOCODER_SR
            p["start_sec"] = cursor_sec
            p["duration_sec"] = dur_s
            p["adlib_start_sec"] = cursor_sec + p["active_target_sec"] + beat_sec * 0.08
            rendered_phrases.append(p)
            cursor_sec += max(p["slot_sec"], dur_s + beat_sec * 0.25)

        total_dur_sec = cursor_sec + (1.0 if is_preview else 1.8)
        if is_preview and max_duration_sec is not None:
            total_dur_sec = min(total_dur_sec, max(12.0, float(max_duration_sec) + 1.0))
        total_samples = int(math.ceil(total_dur_sec * VOCODER_SR))

        lead_buf = np.zeros(total_samples, dtype=np.float32)
        harm_l_buf = np.zeros(total_samples, dtype=np.float32)
        harm_r_buf = np.zeros(total_samples, dtype=np.float32)
        dbl_l_buf = np.zeros(total_samples, dtype=np.float32)
        dbl_r_buf = np.zeros(total_samples, dtype=np.float32)
        adlib_l_buf = np.zeros(total_samples, dtype=np.float32)
        adlib_r_buf = np.zeros(total_samples, dtype=np.float32)

        def mix_into(dst: np.ndarray, src: np.ndarray | None, start_s: float, gain: float = 1.0):
            if src is None or len(src) == 0:
                return
            pos = max(0, int(round(start_s * VOCODER_SR)))
            end = min(len(dst), pos + len(src))
            if end > pos:
                dst[pos:end] += src[: end - pos] * gain

        for p in rendered_phrases:
            mix_into(lead_buf, p["lead"], p["start_sec"], 1.0)
            mix_into(harm_l_buf, p["harm_l"], p["start_sec"] + 0.012, 0.85)
            mix_into(harm_r_buf, p["harm_r"], p["start_sec"] + 0.022, 0.85)
            mix_into(dbl_l_buf, p["dbl_l"], p["start_sec"] + 0.014, 0.90)
            mix_into(dbl_r_buf, p["dbl_r"], p["start_sec"] + 0.026, 0.90)
            if p["adlib"] is not None:
                pan = p["adlib_pan"]
                ang = ((pan + 1.0) * math.pi) / 4.0
                mix_into(adlib_l_buf, p["adlib"], p["adlib_start_sec"], math.cos(ang) * 0.72)
                mix_into(adlib_r_buf, p["adlib"], p["adlib_start_sec"], math.sin(ang) * 0.72)

        # Write lossless 22.05 kHz 24-bit PCM WAV stems (zero lossy compression, 2.2x smaller & faster transfer)
        lead_path = out_dir / f"ai_lead_v{version_index}.wav"
        harm_path = out_dir / f"ai_harmonies_v{version_index}.wav"
        dbl_path = out_dir / f"ai_doubles_v{version_index}.wav"
        adlib_path = out_dir / f"ai_adlibs_v{version_index}.wav"

        def safe_write_24bit(path_obj: Path, data: np.ndarray):
            clipped = np.clip(data, -0.98, 0.98)
            sf.write(str(path_obj), clipped, VOCODER_SR, subtype="PCM_24")

        safe_write_24bit(lead_path, lead_buf)
        safe_write_24bit(harm_path, np.stack([harm_l_buf, harm_r_buf], axis=-1))
        safe_write_24bit(dbl_path, np.stack([dbl_l_buf, dbl_r_buf], axis=-1))
        safe_write_24bit(adlib_path, np.stack([adlib_l_buf, adlib_r_buf], axis=-1))

        # Summarize timeline sections for UI transparency
        sections_out = []
        for p in rendered_phrases:
            if not sections_out or sections_out[-1]["label"] != p["section_label"]:
                sections_out.append(
                    {
                        "type": p["section_type"],
                        "label": p["section_label"],
                        "startSec": round(p["start_sec"], 2),
                        "endSec": round(p["start_sec"] + p["duration_sec"], 2),
                        "wordCount": len(p["text"].split()),
                        "energyScore": 0.92 if p["section_type"] in ("chorus", "hook") else 0.72,
                    }
                )
            else:
                sections_out[-1]["endSec"] = round(p["start_sec"] + p["duration_sec"], 2)
                sections_out[-1]["wordCount"] += len(p["text"].split())

        total_vocal_ms = int((time.perf_counter() - t_start) * 1000)
        quant_tag = "INT8 ONNX" if self.kokoro_quantized else "ONNX"
        return {
            "versionIndex": version_index,
            "leadWavPath": str(lead_path),
            "harmoniesWavPath": str(harm_path),
            "doublesWavPath": str(dbl_path),
            "adlibsWavPath": str(adlib_path),
            "durationSec": round(total_dur_sec, 2),
            "sampleRate": VOCODER_SR,
            "bitDepth": 24,
            "flowStyle": flow_label,
            "baseVoiceSelected": lead_voice,
            "melodySample": rendered_phrases[0]["melody_midis"] if rendered_phrases else [],
            "linesPerformed": len(rendered_phrases),
            "sections": sections_out,
            "timingsMs": {
                "ttsCloneMs": tts_clone_ms,
                "worldVocoderMs": world_vocoder_ms,
                "totalVocalMs": total_vocal_ms,
                "worldWorkers": max_workers,
            },
            "modelStack": f"Kokoro-82M {quant_tag} (Apache 2.0) + OpenVoice v2 (MIT) + PyWORLD Multi-Core Singing Vocoder (MIT)",
        }
