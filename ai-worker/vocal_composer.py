"""
Clout City Records — Genuine AI Vocal Generation & Musical Performance Composer
===============================================================================
Commercially permitted open-source AI stack:
  - Kokoro-82M v1.0 ONNX (Apache 2.0): expressive neural lyric-to-vocal generation
  - OpenVoice v2 ToneColorConverter (MIT): single-pass zero-shot voice timbre cloning
  - Formant-Preserving Glottal TD-PSOLA Singing & Auto-Tune Engine (MIT/BSD):
      * Syllable-nucleus-aligned musical melodies (never mid-vowel pitch jumps)
      * Unvoiced consonant & breath pass-through (zero vocoder buzz on s/t/k/p/f/sh)
      * Antares-style Auto-Tune with Retune Speed (ms), Humanization (%), Strength (%)
      * Natural vibrato preservation + delayed-onset vibrato on sustained vowels
      * Vowel-selective beat synchronization & studio harmonic air restoration

The user's authorized voice recording is STRICTLY used as a voice reference
(to extract pitch register, tonal character, and multi-window 256-dim speaker embedding).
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
from typing import Any, Optional

import numpy as np
import pyworld as pw
import soundfile as sf
import torch
from kokoro_onnx import Kokoro
from scipy.signal import butter, sosfiltfilt

from openvoice_mit.converter import OpenVoiceV2Converter, fast_resample
from pitch_engine import (
    NOTE_NAMES,
    build_musical_pitch_contour,
    extract_f0_clean,
    generate_subtle_breath_intake,
    get_scale_semitones,
    hz_to_midi,
    level_and_polish_vocal_phrase,
    midi_to_hz,
    scale_degree_to_midi,
    td_psola_pitch_and_time,
)

VOCODER_SR = 22050  # Native OpenVoice v2 SR — zero redundant resampling before FFmpeg 48kHz mastering
TARGET_SR = VOCODER_SR

# Register-matched Kokoro-82M (Apache 2.0) base voices before single-pass OpenVoice v2 timbre cloning
VOICE_POOL_DEEP_MALE = ["am_onyx", "am_fenrir", "am_michael"]
VOICE_POOL_MID_MALE = ["am_michael", "am_adam", "am_eric"]
VOICE_POOL_BRIGHT_MALE = ["am_liam", "am_eric", "am_puck"]
VOICE_POOL_ALTO_FEMALE = ["af_bella", "af_sarah", "af_nicole"]
VOICE_POOL_SOPRANO_FEMALE = ["af_heart", "af_nova", "af_sky"]

GENRE_ADLIBS: dict[str, list[str]] = {
    "melodic rap": ["yeah", "woah", "uh-huh", "ayy", "oh yeah"],
    "trap": ["yeah", "skrrt", "ayy", "let's go", "uh"],
    "rage": ["yeah!", "woah!", "what!", "let's go!", "ayy!"],
    "drill": ["uh", "bow", "look", "yeah", "grrah"],
    "r&b": ["oh yeah", "mmm", "baby", "ooh", "yeah"],
    "pop": ["oh-oh", "yeah", "hey", "ooh", "come on"],
    "hip-hop": ["uh", "check it", "yeah", "yo", "uh-huh"],
    "alternative": ["ooh", "yeah", "ah", "woah", "mmm"],
}

# Vocal Production Preset Profiles (wired directly from UI/backend presetId!)
VOCAL_PRESET_PROFILES: dict[str, dict[str, Any]] = {
    "melodic_rap": {
        "label": "Melodic Rap",
        "autotuneStrength": 84.0,
        "retuneSpeedMs": 12.0,
        "humanize": 34.0,
        "melodicGuidance": 0.80,
        "vibratoCents": 15.0,
        "speedMult": 0.98,
        "adlibRate": "medium",
        "doubleStrength": 0.44,
        "harmonyStyle": "third_fifth",
        "subtleDrive": 0.06,
        "airExciter": 0.20,
        "breathDb": -33.0,
        "maxShiftSt": 5.0,
    },
    "clean_studio": {
        "label": "Studio Clean",
        "autotuneStrength": 26.0,
        "retuneSpeedMs": 54.0,
        "humanize": 84.0,
        "melodicGuidance": 0.18,
        "vibratoCents": 10.0,
        "speedMult": 0.99,
        "adlibRate": "low",
        "doubleStrength": 0.15,
        "harmonyStyle": "subtle_third",
        "subtleDrive": 0.0,
        "airExciter": 0.16,
        "breathDb": -32.0,
        "maxShiftSt": 3.5,
    },
    "rage_vocals": {
        "label": "Rage",
        "autotuneStrength": 90.0,
        "retuneSpeedMs": 6.0,
        "humanize": 20.0,
        "melodicGuidance": 0.84,
        "vibratoCents": 9.0,
        "speedMult": 1.07,
        "adlibRate": "high",
        "doubleStrength": 0.72,
        "harmonyStyle": "power_fifth",
        "subtleDrive": 0.34,
        "airExciter": 0.26,
        "breathDb": -35.0,
        "maxShiftSt": 5.5,
    },
    "smooth_rnb": {
        "label": "R&B",
        "autotuneStrength": 62.0,
        "retuneSpeedMs": 28.0,
        "humanize": 66.0,
        "melodicGuidance": 0.76,
        "vibratoCents": 24.0,
        "speedMult": 0.90,
        "adlibRate": "medium",
        "doubleStrength": 0.38,
        "harmonyStyle": "lush_triad",
        "subtleDrive": 0.04,
        "airExciter": 0.18,
        "breathDb": -31.0,
        "maxShiftSt": 5.5,
    },
    "trap_flow": {
        "label": "Trap",
        "autotuneStrength": 72.0,
        "retuneSpeedMs": 16.0,
        "humanize": 44.0,
        "melodicGuidance": 0.56,
        "vibratoCents": 11.0,
        "speedMult": 1.04,
        "adlibRate": "high",
        "doubleStrength": 0.46,
        "harmonyStyle": "subtle_third",
        "subtleDrive": 0.14,
        "airExciter": 0.20,
        "breathDb": -34.0,
        "maxShiftSt": 4.5,
    },
    "aggressive_drill": {
        "label": "Drill",
        "autotuneStrength": 34.0,
        "retuneSpeedMs": 38.0,
        "humanize": 74.0,
        "melodicGuidance": 0.22,
        "vibratoCents": 6.0,
        "speedMult": 1.09,
        "adlibRate": "high",
        "doubleStrength": 0.52,
        "harmonyStyle": "low_octave_third",
        "subtleDrive": 0.22,
        "airExciter": 0.22,
        "breathDb": -35.0,
        "maxShiftSt": 3.5,
    },
    "heavy_autotune": {
        "label": "Heavy AutoTune",
        "autotuneStrength": 94.0,
        "retuneSpeedMs": 4.0,
        "humanize": 16.0,
        "melodicGuidance": 0.88,
        "vibratoCents": 10.0,
        "speedMult": 0.98,
        "adlibRate": "medium",
        "doubleStrength": 0.48,
        "harmonyStyle": "third_fifth",
        "subtleDrive": 0.08,
        "airExciter": 0.22,
        "breathDb": -34.0,
        "maxShiftSt": 5.5,
    },
    "emotional_rap": {
        "label": "Emotional Rap",
        "autotuneStrength": 74.0,
        "retuneSpeedMs": 22.0,
        "humanize": 56.0,
        "melodicGuidance": 0.74,
        "vibratoCents": 20.0,
        "speedMult": 0.93,
        "adlibRate": "medium",
        "doubleStrength": 0.36,
        "harmonyStyle": "lush_triad",
        "subtleDrive": 0.04,
        "airExciter": 0.16,
        "breathDb": -31.5,
        "maxShiftSt": 5.0,
    },
    "dreamy_vocals": {
        "label": "Dreamy Vocals",
        "autotuneStrength": 68.0,
        "retuneSpeedMs": 24.0,
        "humanize": 60.0,
        "melodicGuidance": 0.78,
        "vibratoCents": 22.0,
        "speedMult": 0.89,
        "adlibRate": "medium",
        "doubleStrength": 0.62,
        "harmonyStyle": "lush_triad",
        "subtleDrive": 0.02,
        "airExciter": 0.22,
        "breathDb": -31.0,
        "maxShiftSt": 5.5,
    },
    "deep_vocals": {
        "label": "Deep Vocals",
        "autotuneStrength": 62.0,
        "retuneSpeedMs": 20.0,
        "humanize": 52.0,
        "melodicGuidance": 0.58,
        "vibratoCents": 14.0,
        "speedMult": 0.94,
        "adlibRate": "medium",
        "doubleStrength": 0.48,
        "harmonyStyle": "low_octave_third",
        "subtleDrive": 0.12,
        "airExciter": 0.14,
        "breathDb": -33.0,
        "maxShiftSt": 4.5,
    },
    "radio_ready": {
        "label": "Radio Ready",
        "autotuneStrength": 68.0,
        "retuneSpeedMs": 18.0,
        "humanize": 52.0,
        "melodicGuidance": 0.66,
        "vibratoCents": 15.0,
        "speedMult": 1.00,
        "adlibRate": "medium",
        "doubleStrength": 0.36,
        "harmonyStyle": "third_fifth",
        "subtleDrive": 0.08,
        "airExciter": 0.20,
        "breathDb": -33.0,
        "maxShiftSt": 4.8,
    },
}


def highpass_clean(audio: np.ndarray, cutoff_hz: float, sr: int) -> np.ndarray:
    if len(audio) < 64:
        return audio
    sos = butter(3, min(0.45, cutoff_hz / (0.5 * sr)), btype="highpass", output="sos")
    return sosfiltfilt(sos, audio).astype(np.float32)


def trim_silence_clean(audio: np.ndarray, sr: int, top_db: float = 38.0) -> np.ndarray:
    """
    Consonant-safe vectorized RMS edge-trimming.
    Preserves 50ms leading margin (so soft consonants like 'L', 'S', 'F', 'H' are NEVER clipped!)
    and 75ms trailing decay margin with smooth 8ms anti-click tapers.
    """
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
    pre_pad = 5  # 50ms pre-consonant safety margin
    post_pad = 7  # 70ms tail safety margin
    start = max(0, (int(active[0]) - pre_pad) * hop)
    end = min(n, (int(active[-1]) + 1 + post_pad) * hop)
    trimmed = x[start:end].copy()
    if len(trimmed) < int(0.08 * sr):
        return x
    fade = min(int(0.008 * sr), len(trimmed) // 6)
    if fade > 2:
        ramp = np.linspace(0.0, 1.0, fade, dtype=np.float32)
        trimmed[:fade] *= ramp
        trimmed[-fade:] *= ramp[::-1]
    return trimmed


def prepare_expressive_lyric_text(text: str, *, is_hook: bool, preset_key: str) -> str:
    """
    Condition raw lyrics for natural sung/rapped pronunciation, rhythm, and phrasing
    without changing the user's words:
      - Normalizes tricky slang/abbreviations for clean English phonemization
      - Inserts gentle rhythmic phrasing commas on long unpunctuated bars (> 9 words)
        so the neural synthesizer breathes and phrases naturally instead of rushing monotone
      - Strips stray symbols that confuse phonemizers
    """
    s = re.sub(r"[\"*_`~<>|#]+", "", str(text or "")).strip()
    s = re.sub(r"\s+", " ", s)
    if not s:
        return ""

    # Natural phonetic spellings for common hip-hop/rap/R&B vocalizations that TTS otherwise spells or stiffens
    replacements = [
        (r"\btryna\b", "try-na"),
        (r"\bfinna\b", "fin-na"),
        (r"\blil['’]?\b", "little"),
        (r"\bclout\b", "clout"),
        (r"\bskrrt+\b", "skurt"),
        (r"\bgrrah+\b", "grah"),
        (r"\bayy+\b", "ay"),
        (r"\bwoah+\b", "whoa"),
        (r"\booh+\b", "oooh"),
    ]
    for pat, rep in replacements:
        s = re.sub(pat, rep, s, flags=re.IGNORECASE)

    # Add natural mid-bar phrasing breath comma on long unpunctuated lines (9+ words)
    words = s.split(" ")
    if len(words) >= 9 and not any(p in s for p in (",", ";", "—", "-", "?", "!")):
        mid = len(words) // 2
        # Prefer breaking right before a conjunction/preposition near the middle
        for offset in (0, -1, 1, -2, 2):
            idx = mid + offset
            if 3 <= idx <= len(words) - 3 and words[idx].lower() in (
                "and", "but", "when", "while", "with", "from", "through", "like", "yeah", "got", "watch", "feel", "know", "then",
            ):
                mid = idx
                break
        words[mid - 1] = words[mid - 1].rstrip(",") + ","
        s = " ".join(words)

    # Subtle punctuation phrasing cue for delivery contour
    if preset_key in ("rage_vocals", "aggressive_drill") and is_hook and not s.endswith(("!", "?", ".")):
        s = s + "!"
    elif is_hook and not s.endswith((".", "!", "?", ",")):
        s = s + "."
    return s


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

    if lines_out and not any(l.section_type in ("chorus", "hook") for l in lines_out):
        if len(lines_out) >= 4:
            mid = len(lines_out) // 2
            for idx in range(mid, len(lines_out)):
                lines_out[idx].section_type = "hook"
                lines_out[idx].section_label = "Hook"

    return lines_out[:24]


def resolve_preset_profile(preset_id: Optional[str], genre: str) -> tuple[str, dict[str, Any]]:
    pid = (preset_id or "").strip().lower()
    if pid in VOCAL_PRESET_PROFILES:
        return pid, dict(VOCAL_PRESET_PROFILES[pid])
    g = (genre or "").strip().lower()
    if "rage" in g:
        return "rage_vocals", dict(VOCAL_PRESET_PROFILES["rage_vocals"])
    if "drill" in g:
        return "aggressive_drill", dict(VOCAL_PRESET_PROFILES["aggressive_drill"])
    if "r&b" in g or "soul" in g:
        return "smooth_rnb", dict(VOCAL_PRESET_PROFILES["smooth_rnb"])
    if "trap" in g:
        return "trap_flow", dict(VOCAL_PRESET_PROFILES["trap_flow"])
    return "melodic_rap", dict(VOCAL_PRESET_PROFILES["melodic_rap"])


class CloutAiVocalEngine:
    """
    Loads Apache-2.0 Kokoro-82M (ONNX) + MIT OpenVoice v2 ToneColorConverter (FP32)
    + Formant-Preserving Glottal TD-PSOLA Musical Auto-Tune & Singing Engine
    to generate brand-new AI singing/rapping vocal performances from lyrics + voice reference.
    """

    def __init__(self, models_dir: str | Path, device: str = "cpu"):
        self.models_dir = Path(models_dir)
        self.device = device

        kokoro_fp32 = self.models_dir / "kokoro" / "kokoro-v1.0.onnx"
        kokoro_int8 = self.models_dir / "kokoro" / "kokoro-v1.0.int8.onnx"
        # Prefer INT8 on CPU if present (3.5x smaller & 2.5x faster on free hosts), else FP32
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
        self._adlib_cache: dict[tuple[str, str, str], np.ndarray] = {}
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
        Analyze authorized voice reference ONCE per session (and cache by SHA-256)
        for accurate pitch register, vocal tone, and multi-window 256-dim speaker embedding.
        """
        audio, duration_sec = self._load_mono_22k(ref_wav_path)
        if duration_sec < 0.8:
            raise ValueError("Voice reference recording must be at least 1 second long.")

        clean = highpass_clean(audio, 72.0, VOCODER_SR)
        trimmed = trim_silence_clean(clean, VOCODER_SR, top_db=30.0)
        sample_for_f0 = trimmed[: int(10 * VOCODER_SR)].astype(np.float64)

        f0, t = pw.dio(sample_for_f0, VOCODER_SR, f0_floor=50.0, f0_ceil=720.0, frame_period=10.0, speed=1)
        f0 = pw.stonemask(sample_for_f0, f0, t, VOCODER_SR)
        voiced = f0[(f0 > 55.0) & (f0 < 680.0)]

        if len(voiced) >= 10:
            median_f0 = float(np.median(voiced))
            min_f0 = float(np.percentile(voiced, 15))
            max_f0 = float(np.percentile(voiced, 85))
        else:
            median_f0, min_f0, max_f0 = 155.0, 115.0, 220.0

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

        if median_f0 < 124.0:
            register_label = "Deep Baritone / Bass"
            pool = VOICE_POOL_DEEP_MALE
        elif median_f0 < 166.0:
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
        tau: float = 0.25,
    ) -> np.ndarray:
        """
        Single-pass neural vocal generation + voice cloning:
          1. Generate expressive neural vocal audio for `text` using Kokoro-82M (Apache 2.0).
          2. Convert tone color ONCE onto the user's authorized voice via OpenVoice v2 (MIT, FP32, tau=0.25).
          3. Apply consonant-safe trimming so leading soft consonants and natural tails stay intact.
        """
        base_audio, base_sr = self.kokoro.create(text, voice=voice_name, speed=float(speed), lang="en-us")
        base_audio = trim_silence_clean(np.asarray(base_audio, dtype=np.float32), base_sr, top_db=40.0)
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
        audio_voc = highpass_clean(audio_voc, 72.0, VOCODER_SR)
        return trim_silence_clean(audio_voc, VOCODER_SR, top_db=40.0)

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
        cloned = self._synthesize_cloned_phrase(text, voice_name=voice_name, speed=speed, tgt_se=tgt_se, tau=0.25)
        if len(self._adlib_cache) >= 64:
            self._adlib_cache.pop(next(iter(self._adlib_cache)))
        self._adlib_cache[key] = cloned
        return cloned

    def _compose_melody_degrees(
        self,
        version_index: int,
        section_type: str,
        line_idx: int,
        word_count: int,
        melody_complexity: float,
        genre: str,
        preset_key: str,
        seed_int: int,
    ) -> list[int]:
        """
        Compose natural, singable, stepwise musical motifs (never chaotic leaps)
        that evolve between Verses and Hooks/Choruses and adapt to the vocal preset.
        """
        g = genre.lower()
        is_hook = section_type in ("chorus", "hook", "bridge")
        n_notes = max(4, min(9, int(round(4 + (melody_complexity / 100.0) * 4))))

        # Smooth, singable motifs with stepwise motion & memorable hook resolution
        if version_index == 1:
            base_hook = [0, 2, 3, 4, 4, 3, 2, 0]
            base_verse = [0, 0, 1, 2, 2, 1, 0, 0]
        elif version_index == 2:
            base_hook = [2, 3, 4, 5, 4, 3, 2, 1]
            base_verse = [2, 2, 1, 0, 1, 2, 1, 0]
        else:
            base_hook = [0, 2, 4, 4, 3, 2, 1, 2]
            base_verse = [0, 0, 2, 1, 0, 2, 1, 0]

        if preset_key == "aggressive_drill" or "drill" in g:
            base_verse = [0, 0, 0, 1, 0, 0, 1, 0]
            base_hook = [0, 0, 2, 1, 0, 2, 1, 0]
        elif preset_key == "trap_flow" or g == "trap":
            if not is_hook:
                base_verse = [0, 0, 2, 2, 1, 0, 2, 0]
        elif preset_key == "smooth_rnb" or "r&b" in g or "soul" in g:
            base_hook = [0, 2, 4, 5, 4, 3, 2, 0] if version_index != 2 else [2, 4, 5, 4, 3, 2, 1, 0]
        elif preset_key == "rage_vocals" or "rage" in g:
            base_hook = [0, 2, 4, 5, 4, 4, 2, 4]
        elif preset_key == "clean_studio":
            base_verse = [0, 1, 1, 2, 1, 0, 1, 0]

        motif = base_hook if is_hook else base_verse
        # Gentle phrase transposition (max +/-1 scale step) keeps vocal range natural
        shift = ((line_idx + seed_int) % 3) - 1 if melody_complexity > 45 and is_hook else 0
        out: list[int] = []
        for i in range(n_notes):
            deg = motif[(i + line_idx) % len(motif)]
            if melody_complexity < 25:
                deg = int(round(deg * 0.4))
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
        preset_id: str | None = None,
        vocal_style: str | None = None,
        mood: str | None = None,
        on_line_progress: Any = None,
        should_cancel: Any = None,
    ) -> dict[str, Any]:
        """
        Generates a natural, musical, beat-synchronized AI vocal performance (lead + harmonies + doubles + ad-libs)
        for one song version using the user's authorized cloned voice performing the submitted lyrics.

        2-Phase CPU-Optimized Architecture:
          Phase 1: Single-pass Kokoro-82M (Apache 2.0) + OpenVoice v2 FP32 (MIT, tau=0.25) voice cloning.
          Phase 2: Multi-core ThreadPoolExecutor Formant-Preserving Glottal TD-PSOLA singing pitch contour,
                   Antares-style Auto-Tune (retune speed + humanize + strength), harmonies, stereo doubles,
                   and realistic breath phrasing.
        """
        t_start = time.perf_counter()
        out_dir = Path(output_dir)
        out_dir.mkdir(parents=True, exist_ok=True)

        lines = parse_lyrics_lines(lyrics)
        if not lines:
            raise ValueError("No performable lyrics were found. Please enter lyrics to generate vocals.")

        preset_key, preset_prof = resolve_preset_profile(preset_id or controls.get("presetId"), genre)

        # Respect user sliders directly (NO forced 75% Auto-Tune floor!)
        autotune_intensity = float(
            controls.get("autotuneIntensity", preset_prof["autotuneStrength"])
        )
        retune_speed_ms = float(
            controls.get("retuneSpeedMs", preset_prof["retuneSpeedMs"])
        )
        humanize = float(
            controls.get("humanize", preset_prof["humanize"])
        )
        vocal_energy = float(controls.get("vocalEnergy", 74))
        melody_complexity = float(controls.get("melodyComplexity", 66))
        vocal_clarity = float(controls.get("vocalClarity", 76))
        harmony_intensity = float(controls.get("harmonyIntensity", controls.get("harmoniesMix", 46)))
        vocal_doubling = float(controls.get("vocalDoubling", round(preset_prof["doubleStrength"] * 100)))
        user_saturation = controls.get("saturation")
        subtle_drive = (
            max(0.0, min(1.0, float(user_saturation) / 100.0)) * 0.45
            if user_saturation is not None
            else float(preset_prof["subtleDrive"])
        )

        # Vocal style cadence nuance
        vs = (vocal_style or controls.get("vocalStyle") or "").lower()
        style_speed_mult = 1.0
        style_guidance_delta = 0.0
        if "fast" in vs or "double-time" in vs:
            style_speed_mult = 1.09
            style_guidance_delta = -0.10
        elif "laid-back" in vs or "silky" in vs or "whisper" in vs:
            style_speed_mult = 0.92
            style_guidance_delta = 0.08
        elif "aggressive" in vs:
            style_speed_mult = 1.06
            style_guidance_delta = -0.18
        elif "melodic" in vs or "anthemic" in vs:
            style_guidance_delta = 0.10

        user_med_midi = hz_to_midi(voice_profile.median_f0_hz)
        root_idx = NOTE_NAMES.index(musical_key) if musical_key in NOTE_NAMES else 0

        # Choose exact octave base closest to the singer's natural comfortable pitch register
        best_oct_base = 48
        best_dist = 999.0
        for oct_base in (24, 36, 48, 60, 72):
            cand = oct_base + root_idx + 2
            d = abs(cand - user_med_midi)
            if d < best_dist:
                best_dist = d
                best_oct_base = oct_base

        seed_int = int(hashlib.sha256(f"{seed_str}-{version_index}-{genre}-{preset_key}".encode()).hexdigest()[:8], 16)

        # Keep primary register-matched Kokoro voice across versions so voice identity stays consistent,
        # varying phrasing, melody, harmony voicing, and rhythmic pocket between Versions 1, 2, 3!
        lead_voice = self._pick_valid_voice(voice_profile.base_voice_pool, 0)
        eff_autotune = max(0.0, min(100.0, autotune_intensity))
        eff_retune_ms = max(2.0, min(120.0, retune_speed_ms))
        eff_humanize = max(0.0, min(100.0, humanize))
        base_guidance = max(0.05, min(0.95, float(preset_prof["melodicGuidance"]) + style_guidance_delta))
        # Scale melodic guidance gently with autotune strength so Studio Clean stays natural!
        if eff_autotune < 40.0:
            base_guidance = min(base_guidance, 0.25)

        if version_index == 1:
            base_speed = preset_prof["speedMult"] * style_speed_mult * (0.98 + (vocal_energy - 50) * 0.0014)
            bar_beats_per_line = 4.0
            vibrato_cents = float(preset_prof["vibratoCents"])
            flow_label = f"{preset_prof['label']} Pocket (natural melodic flow, crisp hook lift)"
        elif version_index == 2:
            base_speed = preset_prof["speedMult"] * style_speed_mult * (0.91 + (vocal_energy - 50) * 0.0010)
            bar_beats_per_line = 5.5
            vibrato_cents = min(30.0, float(preset_prof["vibratoCents"]) * 1.35 + 4.0)
            eff_retune_ms = min(120.0, eff_retune_ms + 8.0)
            eff_humanize = min(100.0, eff_humanize + 10.0)
            flow_label = f"{preset_prof['label']} Atmospheric Legato (expressive phrasing & smooth harmonies)"
        else:
            base_speed = preset_prof["speedMult"] * style_speed_mult * (1.06 + (vocal_energy - 50) * 0.0018)
            bar_beats_per_line = 3.5
            vibrato_cents = max(6.0, float(preset_prof["vibratoCents"]) * 0.72)
            eff_retune_ms = max(3.0, eff_retune_ms * 0.85)
            flow_label = f"{preset_prof['label']} Energetic Bounce (punchy cadence & wide stereo doubles)"

        beat_sec = 60.0 / max(65.0, min(185.0, float(bpm)))
        intro_sec = first_beat_sec + beat_sec * (1.5 if version_index == 2 else 1.0)
        is_preview = max_duration_sec is not None and float(max_duration_sec) > 0.0

        # Pre-plan line slots & melodies; trim cleanly for 15s Quick Preview
        planned_lines: list[dict[str, Any]] = []
        projected_sec = intro_sec
        for idx, line in enumerate(lines):
            is_hook = line.section_type in ("chorus", "hook", "bridge")
            words_factor = max(0.75, min(1.9, line.word_count / 6.8))
            beats_for_line = max(2.0, round(bar_beats_per_line * words_factor * 2.0) / 2.0)
            slot_sec = beats_for_line * beat_sec
            # Leave realistic breath gap (0.28..0.45 beats) between phrases
            active_target_sec = max(0.70, slot_sec - beat_sec * (0.45 if version_index == 2 else 0.30))

            if is_preview and len(planned_lines) >= 2 and (projected_sec + active_target_sec) > (float(max_duration_sec) - 0.6):
                break

            degrees = self._compose_melody_degrees(
                version_index=version_index,
                section_type=line.section_type,
                line_idx=idx,
                word_count=line.word_count,
                melody_complexity=melody_complexity,
                genre=genre,
                preset_key=preset_key,
                seed_int=seed_int,
            )
            midis = [scale_degree_to_midi(musical_key, musical_scale, best_oct_base, d) for d in degrees]
            line_speed = max(0.80, min(1.24, base_speed * (0.95 if is_hook else 1.02)))
            phrased_text = prepare_expressive_lyric_text(line.text, is_hook=is_hook, preset_key=preset_key)

            # Preset-driven ad-lib scheduling (cached per voice profile -> ~0ms overhead!)
            adlib_rate = preset_prof["adlibRate"]
            if adlib_rate == "low":
                should_adlib = False
            elif adlib_rate == "high":
                should_adlib = (not is_preview or idx in (1, 3)) and (is_hook or idx % 2 == 1)
            else:
                should_adlib = (not is_preview or idx == 1) and ((is_hook and idx % 2 == 1) or (version_index == 3 and idx % 3 == 0))

            adlib_text = None
            if should_adlib:
                g_key = next((k for k in GENRE_ADLIBS if k in genre.lower()), None)
                if not g_key:
                    g_key = "rage" if preset_key == "rage_vocals" else "drill" if preset_key == "aggressive_drill" else "trap" if preset_key == "trap_flow" else "r&b" if preset_key == "smooth_rnb" else "melodic rap"
                adlib_bank = GENRE_ADLIBS[g_key]
                adlib_text = adlib_bank[(idx + version_index) % len(adlib_bank)]

            planned_lines.append(
                {
                    "idx": idx,
                    "line": line,
                    "phrased_text": phrased_text or line.text,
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
        # Phase 1: Single-Pass Neural Lyric Synthesis (Kokoro-82M) + Voice Cloning (OpenVoice v2 FP32)
        # ------------------------------------------------------------------
        t_tts_start = time.perf_counter()
        cloned_items: list[dict[str, Any]] = []
        for step_i, plan in enumerate(planned_lines):
            if should_cancel and should_cancel():
                raise RuntimeError("Generation cancelled by user.")
            if on_line_progress:
                on_line_progress(step_i + 1, total_steps, f"{plan['line'].section_label} • synthesizing & cloning voice")

            cloned_raw = self._synthesize_cloned_phrase(
                plan["phrased_text"],
                voice_name=lead_voice,
                speed=plan["line_speed"],
                tgt_se=voice_profile.speaker_embedding,
                tau=0.25,
            )
            cloned_adlib = None
            if plan["adlib_text"]:
                cloned_adlib = self._get_cached_adlib_phrase(
                    profile_id=voice_profile.profile_id,
                    text=plan["adlib_text"],
                    voice_name=lead_voice,
                    speed=1.06 if version_index == 3 or preset_key in ("rage_vocals", "trap_flow") else 0.94,
                    tgt_se=voice_profile.speaker_embedding,
                )
            cloned_items.append({**plan, "cloned_raw": cloned_raw, "cloned_adlib": cloned_adlib})
        tts_clone_ms = int((time.perf_counter() - t_tts_start) * 1000)

        # ------------------------------------------------------------------
        # Phase 2: Multi-Core Formant-Preserving Glottal TD-PSOLA Musical Auto-Tune,
        #          Harmonies, Stereo Doubles & Ad-Libs (zero PyWORLD metallic vocoding!)
        # ------------------------------------------------------------------
        t_pitch_start = time.perf_counter()
        air_amt = float(preset_prof["airExciter"]) * (0.7 + 0.5 * (vocal_clarity / 100.0))
        max_shift_st = float(preset_prof["maxShiftSt"])
        breath_db = float(preset_prof["breathDb"])
        harmony_style = str(preset_prof["harmonyStyle"])

        def _render_musical_line(item: dict[str, Any]) -> dict[str, Any]:
            if should_cancel and should_cancel():
                raise RuntimeError("Generation cancelled by user.")
            line = item["line"]
            is_hook = item["is_hook"]
            midis = item["midis"]
            cloned_raw = item["cloned_raw"]
            active_target_sec = item["active_target_sec"]

            # Extract high-resolution 5ms F0 ONCE per phrase
            orig_f0, rms = extract_f0_clean(cloned_raw, VOCODER_SR, frame_period_ms=5.0)

            # Build syllable-aligned, humanized, register-anchored musical Auto-Tune contour
            line_guidance = min(0.95, base_guidance + (0.08 if is_hook else -0.05))
            lead_target_f0, at_stats = build_musical_pitch_contour(
                orig_f0,
                rms,
                frame_period_ms=5.0,
                root_key=musical_key,
                scale=musical_scale,
                melody_midis=midis,
                autotune_strength=eff_autotune,
                retune_speed_ms=eff_retune_ms,
                humanize=eff_humanize,
                melodic_guidance=line_guidance,
                vibrato_depth_cents=vibrato_cents * (1.15 if is_hook else 0.85),
                vibrato_phase_rad=float(item["idx"]) * 0.7,
                harmony_steps=0,
                detune_cents=0.0,
                max_shift_st=max_shift_st,
                speaker_median_midi=user_med_midi,
            )

            sung_lead = td_psola_pitch_and_time(
                cloned_raw,
                VOCODER_SR,
                orig_f0,
                lead_target_f0,
                frame_period_ms=5.0,
                target_dur_sec=active_target_sec,
                vowel_selective_stretch=True,
            )
            sung_lead = level_and_polish_vocal_phrase(
                sung_lead,
                VOCODER_SR,
                target_rms_db=-15.5 if is_hook else -16.5,
                air_exciter=air_amt,
                subtle_drive=subtle_drive * (1.15 if is_hook else 0.85),
            )

            harm_left = None
            harm_right = None
            dbl_left = None
            dbl_right = None

            # Smooth diatonic vocal harmonies (derived cleanly via TD-PSOLA — zero repeated VC!)
            harm_active = harmony_intensity >= 14.0 and (is_hook or version_index == 2 or preset_key == "smooth_rnb")
            if harm_active and at_stats.get("voicedFrames", 0) > 8:
                if harmony_style == "low_octave_third":
                    step_l, step_r = -2, None
                elif harmony_style == "subtle_third":
                    step_l, step_r = 2, (-2 if is_hook else None)
                elif harmony_style == "power_fifth":
                    step_l, step_r = 4, -3
                else:  # third_fifth / lush_triad
                    step_l = 2
                    step_r = 4 if user_med_midi < 60 else -2

                h_l_f0, _ = build_musical_pitch_contour(
                    orig_f0, rms, frame_period_ms=5.0, root_key=musical_key, scale=musical_scale,
                    melody_midis=midis, autotune_strength=max(82.0, eff_autotune), retune_speed_ms=min(14.0, eff_retune_ms),
                    humanize=max(25.0, eff_humanize * 0.7), melodic_guidance=line_guidance,
                    vibrato_depth_cents=vibrato_cents * 0.85, vibrato_phase_rad=1.1 + item["idx"] * 0.5,
                    harmony_steps=step_l, detune_cents=-4.0, max_shift_st=7.0, speaker_median_midi=user_med_midi,
                )
                harm_left = td_psola_pitch_and_time(
                    cloned_raw, VOCODER_SR, orig_f0, h_l_f0, frame_period_ms=5.0, target_dur_sec=active_target_sec
                )
                harm_left = level_and_polish_vocal_phrase(harm_left, VOCODER_SR, target_rms_db=-18.5, air_exciter=0.06)

                if step_r is not None and (version_index == 2 or is_hook or preset_key == "smooth_rnb"):
                    h_r_f0, _ = build_musical_pitch_contour(
                        orig_f0, rms, frame_period_ms=5.0, root_key=musical_key, scale=musical_scale,
                        melody_midis=midis, autotune_strength=max(82.0, eff_autotune), retune_speed_ms=min(14.0, eff_retune_ms),
                        humanize=max(25.0, eff_humanize * 0.7), melodic_guidance=line_guidance,
                        vibrato_depth_cents=vibrato_cents * 0.85, vibrato_phase_rad=2.6 + item["idx"] * 0.5,
                        harmony_steps=step_r, detune_cents=4.0, max_shift_st=7.5, speaker_median_midi=user_med_midi,
                    )
                    harm_right = td_psola_pitch_and_time(
                        cloned_raw, VOCODER_SR, orig_f0, h_r_f0, frame_period_ms=5.0, target_dur_sec=active_target_sec
                    )
                    harm_right = level_and_polish_vocal_phrase(harm_right, VOCODER_SR, target_rms_db=-19.0, air_exciter=0.06)

            # Wide stereo vocal doubles (Rage / Trap / Drill / hooks / Version 3)
            dbl_active = vocal_doubling >= 22.0 and (
                preset_key in ("rage_vocals", "aggressive_drill", "dreamy_vocals")
                or version_index == 3
                or (is_hook and vocal_doubling >= 32.0)
            )
            if dbl_active and at_stats.get("voicedFrames", 0) > 8:
                dl_f0, _ = build_musical_pitch_contour(
                    orig_f0, rms, frame_period_ms=5.0, root_key=musical_key, scale=musical_scale,
                    melody_midis=midis, autotune_strength=eff_autotune, retune_speed_ms=eff_retune_ms,
                    humanize=min(100.0, eff_humanize + 8.0), melodic_guidance=line_guidance,
                    vibrato_depth_cents=vibrato_cents * 0.75, vibrato_phase_rad=1.5,
                    harmony_steps=0, detune_cents=-7.5, max_shift_st=max_shift_st, speaker_median_midi=user_med_midi,
                )
                dbl_left = td_psola_pitch_and_time(
                    cloned_raw, VOCODER_SR, orig_f0, dl_f0, frame_period_ms=5.0, target_dur_sec=active_target_sec * 1.006
                )
                dbl_left = level_and_polish_vocal_phrase(
                    dbl_left, VOCODER_SR, target_rms_db=-17.5, air_exciter=air_amt * 0.6, subtle_drive=subtle_drive * 1.1
                )

                if version_index == 3 or preset_key in ("rage_vocals", "dreamy_vocals") or is_hook:
                    dr_f0, _ = build_musical_pitch_contour(
                        orig_f0, rms, frame_period_ms=5.0, root_key=musical_key, scale=musical_scale,
                        melody_midis=midis, autotune_strength=eff_autotune, retune_speed_ms=eff_retune_ms,
                        humanize=min(100.0, eff_humanize + 8.0), melodic_guidance=line_guidance,
                        vibrato_depth_cents=vibrato_cents * 0.75, vibrato_phase_rad=3.1,
                        harmony_steps=0, detune_cents=7.5, max_shift_st=max_shift_st, speaker_median_midi=user_med_midi,
                    )
                    dbl_right = td_psola_pitch_and_time(
                        cloned_raw, VOCODER_SR, orig_f0, dr_f0, frame_period_ms=5.0, target_dur_sec=active_target_sec * 0.994
                    )
                    dbl_right = level_and_polish_vocal_phrase(
                        dbl_right, VOCODER_SR, target_rms_db=-17.5, air_exciter=air_amt * 0.6, subtle_drive=subtle_drive * 1.1
                    )

            adlib_audio = None
            if item["cloned_adlib"] is not None:
                ad_raw = item["cloned_adlib"]
                ad_f0, ad_rms = extract_f0_clean(ad_raw, VOCODER_SR, frame_period_ms=5.0)
                ad_midis = [
                    scale_degree_to_midi(musical_key, musical_scale, best_oct_base, 4),
                    scale_degree_to_midi(musical_key, musical_scale, best_oct_base, 2),
                ]
                ad_tgt_f0, _ = build_musical_pitch_contour(
                    ad_f0, ad_rms, frame_period_ms=5.0, root_key=musical_key, scale=musical_scale,
                    melody_midis=ad_midis, autotune_strength=max(65.0, eff_autotune), retune_speed_ms=min(16.0, eff_retune_ms),
                    humanize=max(30.0, eff_humanize * 0.8), melodic_guidance=0.7,
                    vibrato_depth_cents=14.0, max_shift_st=5.0, speaker_median_midi=user_med_midi,
                )
                adlib_audio = td_psola_pitch_and_time(
                    ad_raw, VOCODER_SR, ad_f0, ad_tgt_f0, frame_period_ms=5.0, target_dur_sec=min(0.95, beat_sec * 1.25)
                )
                adlib_audio = level_and_polish_vocal_phrase(
                    adlib_audio, VOCODER_SR, target_rms_db=-18.0, air_exciter=air_amt * 0.8, subtle_drive=subtle_drive
                )

            return {
                "idx": item["idx"],
                "slot_sec": item["slot_sec"],
                "active_target_sec": active_target_sec,
                "section_type": line.section_type,
                "section_label": line.section_label,
                "text": line.text,
                "melody_midis": [round(m, 1) for m in midis],
                "mean_shift_cents": at_stats.get("meanShiftCents", 0.0),
                "lead": sung_lead,
                "harm_l": harm_left,
                "harm_r": harm_right,
                "dbl_l": dbl_left,
                "dbl_r": dbl_right,
                "adlib": adlib_audio,
                "adlib_pan": -0.62 if item["idx"] % 2 == 0 else 0.62,
            }

        max_workers = max(1, min(4, os.cpu_count() or 2, total_lines))
        vocoded_by_idx: dict[int, dict[str, Any]] = {}
        done_count = 0
        if max_workers == 1:
            for item in cloned_items:
                res = _render_musical_line(item)
                vocoded_by_idx[res["idx"]] = res
                done_count += 1
                if on_line_progress:
                    on_line_progress(total_lines + done_count, total_steps, f"{res['section_label']} • musical Auto-Tune & harmonies")
        else:
            with ThreadPoolExecutor(max_workers=max_workers, thread_name_prefix="tdpsola") as pool:
                futures = [pool.submit(_render_musical_line, item) for item in cloned_items]
                for fut in as_completed(futures):
                    res = fut.result()
                    vocoded_by_idx[res["idx"]] = res
                    done_count += 1
                    if on_line_progress:
                        on_line_progress(total_lines + done_count, total_steps, f"{res['section_label']} • musical Auto-Tune & harmonies")

        pitch_engine_ms = int((time.perf_counter() - t_pitch_start) * 1000)

        # Assemble beat-locked timeline with realistic subtle studio breath intakes before phrases
        rendered_phrases: list[dict[str, Any]] = []
        cursor_sec = intro_sec
        for item in cloned_items:
            p = vocoded_by_idx[item["idx"]]
            dur_s = len(p["lead"]) / VOCODER_SR
            p["start_sec"] = cursor_sec
            p["duration_sec"] = dur_s
            p["adlib_start_sec"] = cursor_sec + max(dur_s * 0.88, p["active_target_sec"] * 0.94) + beat_sec * 0.06
            rendered_phrases.append(p)
            cursor_sec += max(p["slot_sec"], dur_s + beat_sec * 0.28)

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

        for i_p, p in enumerate(rendered_phrases):
            # Soft realistic breath intake right before section starts & every 2nd line
            if p["start_sec"] > 0.22 and (i_p == 0 or i_p % 2 == 0 or p["section_type"] in ("chorus", "hook")):
                breath = generate_subtle_breath_intake(
                    VOCODER_SR,
                    duration_sec=0.17 if p["section_type"] in ("chorus", "hook") else 0.14,
                    level_db=breath_db,
                    seed=seed_int + i_p * 31,
                )
                mix_into(lead_buf, breath, p["start_sec"] - 0.16, 1.0)

            mix_into(lead_buf, p["lead"], p["start_sec"], 1.0)
            mix_into(harm_l_buf, p["harm_l"], p["start_sec"] + 0.014, 0.86)
            mix_into(harm_r_buf, p["harm_r"], p["start_sec"] + 0.024, 0.86)
            mix_into(dbl_l_buf, p["dbl_l"], p["start_sec"] + 0.016, 0.88)
            mix_into(dbl_r_buf, p["dbl_r"], p["start_sec"] + 0.028, 0.88)
            if p["adlib"] is not None:
                pan = p["adlib_pan"]
                ang = ((pan + 1.0) * math.pi) / 4.0
                mix_into(adlib_l_buf, p["adlib"], p["adlib_start_sec"], math.cos(ang) * 0.74)
                mix_into(adlib_r_buf, p["adlib"], p["adlib_start_sec"], math.sin(ang) * 0.74)

        lead_path = out_dir / f"ai_lead_v{version_index}.wav"
        harm_path = out_dir / f"ai_harmonies_v{version_index}.wav"
        dbl_path = out_dir / f"ai_doubles_v{version_index}.wav"
        adlib_path = out_dir / f"ai_adlibs_v{version_index}.wav"

        def safe_write_24bit(path_obj: Path, data: np.ndarray):
            clipped = np.clip(data, -0.96, 0.96)
            sf.write(str(path_obj), clipped, VOCODER_SR, subtype="PCM_24")

        safe_write_24bit(lead_path, lead_buf)
        safe_write_24bit(harm_path, np.stack([harm_l_buf, harm_r_buf], axis=-1))
        safe_write_24bit(dbl_path, np.stack([dbl_l_buf, dbl_r_buf], axis=-1))
        safe_write_24bit(adlib_path, np.stack([adlib_l_buf, adlib_r_buf], axis=-1))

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

        mean_cents = float(np.mean([p["mean_shift_cents"] for p in rendered_phrases])) if rendered_phrases else 0.0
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
            "presetApplied": preset_key,
            "presetLabel": preset_prof["label"],
            "flowStyle": flow_label,
            "baseVoiceSelected": lead_voice,
            "melodySample": rendered_phrases[0]["melody_midis"] if rendered_phrases else [],
            "meanPitchCorrectionCents": round(mean_cents, 1),
            "autotuneApplied": {
                "strength": round(eff_autotune, 1),
                "retuneSpeedMs": round(eff_retune_ms, 1),
                "humanize": round(eff_humanize, 1),
            },
            "linesPerformed": len(rendered_phrases),
            "sections": sections_out,
            "timingsMs": {
                "ttsCloneMs": tts_clone_ms,
                "worldVocoderMs": pitch_engine_ms,
                "pitchEngineMs": pitch_engine_ms,
                "totalVocalMs": total_vocal_ms,
                "worldWorkers": max_workers,
            },
            "modelStack": f"Kokoro-82M {quant_tag} (Apache 2.0) + OpenVoice v2 FP32 (MIT) + Formant-Preserving TD-PSOLA Auto-Tune (MIT)",
        }
