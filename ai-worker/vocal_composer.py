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
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import librosa
import numpy as np
import pyworld as pw
import soundfile as sf
from kokoro_onnx import Kokoro
from scipy.signal import butter, sosfiltfilt

from openvoice_mit.converter import OpenVoiceV2Converter

TARGET_SR = 48000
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
    if len(audio) < 256:
        return audio
    trimmed, _ = librosa.effects.trim(audio.astype(np.float32), top_db=top_db)
    if len(trimmed) < int(0.08 * sr):
        return audio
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
    Loads Apache-2.0 Kokoro-82M + MIT OpenVoice v2 ToneColorConverter + MIT PyWORLD
    to generate brand-new AI singing/rapping vocal performances from lyrics + voice reference.
    """

    def __init__(self, models_dir: str | Path, device: str = "cpu"):
        self.models_dir = Path(models_dir)
        self.device = device

        kokoro_onnx = self.models_dir / "kokoro" / "kokoro-v1.0.onnx"
        kokoro_voices = self.models_dir / "kokoro" / "voices-v1.0.bin"
        ov_cfg = self.models_dir / "openvoice_v2" / "config.json"
        ov_ckpt = self.models_dir / "openvoice_v2" / "checkpoint.pth"

        missing = [str(p) for p in (kokoro_onnx, kokoro_voices, ov_cfg, ov_ckpt) if not p.exists()]
        if missing:
            raise FileNotFoundError(
                f"Missing required open-source AI model weights: {', '.join(missing)}. "
                f"Run `python ai-worker/download_models.py` first."
            )

        self.kokoro = Kokoro(str(kokoro_onnx), str(kokoro_voices))
        self.available_voices = set(self.kokoro.get_voices())
        self.converter = OpenVoiceV2Converter(str(ov_cfg), str(ov_ckpt), device=device)
        self._base_se_cache: dict[str, Any] = {}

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

    def analyze_voice_reference(self, ref_wav_path: str) -> VoiceReferenceProfile:
        """
        Analyze uploaded voice reference for pitch range, spectral tone, and 256-dim speaker embedding.
        """
        audio, sr = librosa.load(ref_wav_path, sr=TARGET_SR, mono=True)
        duration_sec = float(len(audio) / TARGET_SR)
        if duration_sec < 0.8:
            raise ValueError("Voice reference recording must be at least 1 second long.")

        clean = highpass_clean(audio, 75.0, TARGET_SR)
        # Analyze up to 18s of active audio for fast F0 profiling
        trimmed = trim_silence_clean(clean, TARGET_SR, top_db=30.0)
        sample_for_f0 = trimmed[: int(18 * TARGET_SR)].astype(np.float64)

        f0, t = pw.dio(sample_for_f0, TARGET_SR, f0_floor=65.0, f0_ceil=750.0, frame_period=10.0)
        f0 = pw.stonemask(sample_for_f0, f0, t, TARGET_SR)
        voiced = f0[(f0 > 68.0) & (f0 < 720.0)]

        if len(voiced) >= 10:
            median_f0 = float(np.median(voiced))
            min_f0 = float(np.percentile(voiced, 15))
            max_f0 = float(np.percentile(voiced, 85))
        else:
            median_f0, min_f0, max_f0 = 155.0, 115.0, 220.0

        centroid = float(np.mean(librosa.feature.spectral_centroid(y=trimmed[: int(15 * TARGET_SR)], sr=TARGET_SR)))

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

        tgt_se = self.converter.extract_speaker_embedding(clean, TARGET_SR)

        return VoiceReferenceProfile(
            median_f0_hz=round(median_f0, 1),
            min_f0_hz=round(min_f0, 1),
            max_f0_hz=round(max_f0, 1),
            spectral_centroid_hz=round(centroid, 1),
            register_label=register_label,
            base_voice_pool=pool,
            duration_sec=round(duration_sec, 2),
            speaker_embedding=tgt_se,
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
        1. Generate brand-new neural speech/vocal audio for `text` using Kokoro-82M (Apache 2.0).
        2. Clone the user's recognizable voice timbre onto it using OpenVoice v2 (MIT).
        3. Resample cleanly to 48 kHz float32 with zero lossy compression.
        """
        base_audio, base_sr = self.kokoro.create(text, voice=voice_name, speed=float(speed), lang="en-us")
        base_audio = trim_silence_clean(np.asarray(base_audio, dtype=np.float32), base_sr, top_db=36.0)
        if len(base_audio) < int(0.06 * base_sr):
            return np.zeros(int(0.2 * TARGET_SR), dtype=np.float32)

        src_se = self._get_base_speaker_se(voice_name)
        cloned_audio, cloned_sr = self.converter.convert_waveform(
            base_audio, base_sr, src_se=src_se, tgt_se=tgt_se, tau=tau
        )

        # High-quality polyphase resample to 48 kHz studio sample rate
        audio_48k = librosa.resample(cloned_audio.astype(np.float32), orig_sr=cloned_sr, target_sr=TARGET_SR)
        audio_48k = highpass_clean(audio_48k, 75.0, TARGET_SR)
        return trim_silence_clean(audio_48k, TARGET_SR, top_db=36.0)

    def _apply_musical_melody_world(
        self,
        phrase_48k: np.ndarray,
        *,
        target_dur_sec: float,
        melody_midis: list[float],
        autotune_intensity: float,  # 0..100
        vocal_energy: float,  # 0..100
        vocal_clarity: float,  # 0..100
        vibrato_depth_cents: float = 18.0,
        harmonic_shift_semitones: float = 0.0,
        formant_preserve_ratio: float = 1.0,
    ) -> np.ndarray:
        """
        Uses PyWORLD (MIT) at 48 kHz to transform the newly-generated cloned voice
        into an expressive, on-beat, key-locked sung/rapped vocal performance!
        """
        x = phrase_48k.astype(np.float64)
        if len(x) < 1024:
            return phrase_48k.astype(np.float32)

        frame_period = 5.0  # 5ms studio precision (200 fps)
        f0, t = pw.dio(x, TARGET_SR, f0_floor=65.0, f0_ceil=820.0, frame_period=frame_period)
        f0 = pw.stonemask(x, f0, t, TARGET_SR)
        sp = pw.cheaptrick(x, f0, t, TARGET_SR)
        ap = pw.d4c(x, f0, t, TARGET_SR)

        # Align phrase duration smoothly to the beat-grid slot (clamp stretch to natural 0.72x..1.42x)
        cur_dur = len(x) / TARGET_SR
        clamped_target = max(cur_dur * 0.74, min(cur_dur * 1.38, target_dur_sec))
        target_frames = max(12, int(round((clamped_target * 1000.0) / frame_period)))
        f0, sp, ap = time_stretch_world(f0, sp, ap, target_frames)

        n_frames = len(f0)
        voiced_mask = f0 > 50.0
        if np.any(voiced_mask) and len(melody_midis) > 0:
            # Build continuous musical note trajectory across voiced regions of the line
            n_notes = len(melody_midis)
            target_midi = np.zeros(n_frames, dtype=np.float64)
            for i in range(n_frames):
                frac = i / max(1, n_frames - 1)
                note_idx = min(n_notes - 1, int(frac * n_notes))
                target_midi[i] = melody_midis[note_idx] + harmonic_shift_semitones

            # Smooth note transitions (portamento glide: faster with higher Auto-Tune intensity!)
            at_norm = max(0.0, min(1.0, autotune_intensity / 100.0))
            glide_frames = max(2, int(round(12 - at_norm * 9)))  # 3 frames (15ms) hard AT -> 12 frames (60ms) smooth
            kernel = np.hanning(glide_frames * 2 + 1)
            kernel /= np.sum(kernel)
            smooth_target_midi = np.convolve(np.pad(target_midi, glide_frames, mode="edge"), kernel, mode="valid")[
                :n_frames
            ]

            # Add expressive musical vibrato on held notes (reduced when heavy robotic Auto-Tune is cranked)
            vib_scale = max(0.15, 1.0 - at_norm * 0.72)
            time_sec = np.arange(n_frames) * (frame_period / 1000.0)
            vibrato_st = (vibrato_depth_cents / 100.0) * vib_scale * np.sin(2.0 * np.pi * 5.4 * time_sec)

            # Blend original expressive pitch inflection (centered around median) with composed melody!
            voiced_f0 = f0[voiced_mask]
            orig_med_midi = hz_to_midi(float(np.median(voiced_f0)))
            orig_midi = np.array([hz_to_midi(v) if v > 50.0 else orig_med_midi for v in f0], dtype=np.float64)
            # Keep subtle micro-inflection (speech prosody) so it sounds human & expressive, not robotic TTS!
            inflection = np.clip(orig_midi - orig_med_midi, -3.0, 3.0) * (0.32 * (1.0 - at_norm * 0.65))

            # Strong musical pitch lock (0.72..1.00) so vocals genuinely SING the composed melody
            melody_lock = 0.72 + 0.28 * at_norm
            new_midi = (
                orig_midi * (1.0 - melody_lock)
                + (smooth_target_midi + inflection + vibrato_st) * melody_lock
            )

            new_f0 = np.zeros_like(f0)
            for i in range(n_frames):
                if voiced_mask[i]:
                    new_f0[i] = np.clip(midi_to_hz(float(new_midi[i])), 68.0, 880.0)
            f0 = new_f0

        # Subtle vocal clarity & brightness contour in WORLD spectral envelope (prevents muffled 22kHz tone!)
        n_bins = sp.shape[1]
        freqs = np.linspace(0.0, TARGET_SR / 2.0, n_bins)
        clarity_boost = 0.75 + (vocal_clarity / 100.0) * 0.95  # 0.75..1.70
        energy_boost = 0.85 + (vocal_energy / 100.0) * 0.55

        # Gentle presence lift (2.4kHz - 6kHz) + airy extension (6kHz - 13kHz) to restore crisp 48kHz vocal sheen
        presence_curve = 1.0 + 0.42 * clarity_boost * np.exp(-((freqs - 3400.0) / 1600.0) ** 2)
        air_curve = 1.0 + 0.55 * clarity_boost * np.exp(-((freqs - 9500.0) / 3800.0) ** 2)
        # De-mud low-mids slightly around 280 Hz
        mud_curve = 1.0 - 0.16 * np.exp(-((freqs - 280.0) / 130.0) ** 2)
        tilt = (presence_curve * air_curve * mud_curve) ** 2  # power spectrum (sp) is magnitude^2
        sp = np.maximum(1e-16, sp * tilt[None, :] * (energy_boost ** 0.4))

        # Reduce excessive high-frequency noise in aperiodicity for cleaner, less raspy studio clarity
        ap = np.clip(ap * (0.94 - 0.12 * (vocal_clarity / 100.0)), 0.001, 0.999)

        y = pw.synthesize(f0, sp, ap, TARGET_SR, frame_period=frame_period)
        y = np.nan_to_num(y, nan=0.0, posinf=0.0, neginf=0.0).astype(np.float32)

        # Smooth 12ms fade-in/out to prevent clicks at phrase edges
        fade_len = min(int(0.012 * TARGET_SR), len(y) // 4)
        if fade_len > 2:
            ramp = np.linspace(0.0, 1.0, fade_len, dtype=np.float32)
            y[:fade_len] *= ramp
            y[-fade_len:] *= ramp[::-1]

        peak = float(np.max(np.abs(y)) + 1e-6)
        if peak > 0.01:
            y = (y / peak) * 0.78
        return y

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

        # Distinct signature melodic archetypes per version so all 3 songs have unique melodies!
        if version_index == 1:
            # Song 1: Clean Melodic Anthem — catchy ascending hook contour, crisp balanced verse
            base_hook = [0, 2, 4, 4, 5, 4, 2, 0]
            base_verse = [0, 1, 2, 2, 0, 2, 3, 2]
        elif version_index == 2:
            # Song 2: Atmospheric Emotional — soaring upper-register emotional lift & tender cadence
            base_hook = [4, 5, 6, 7, 6, 5, 4, 2]
            base_verse = [2, 4, 3, 2, 0, 2, 1, 0]
        else:
            # Song 3: Energetic Commercial Bounce — punchy rhythmic chant & triumphant octave climax
            base_hook = [0, 4, 4, 7, 5, 4, 2, 4]
            base_verse = [0, 0, 2, 0, 3, 2, 0, -1]

        # Genre-specific rhythmic/melodic flair
        if "drill" in g or "hip-hop" in g:
            # Tighter rhythmic rap pocket on verses, melodic lift on hooks
            if not is_hook:
                base_verse = [0, 0, 1, 0, 2, 0, 1, 0] if version_index != 2 else [2, 2, 1, 0, 2, 1, 0, 0]
        elif "r&b" in g or "pop" in g:
            if is_hook:
                base_hook = [d + (1 if idx % 3 == 2 else 0) for idx, d in enumerate(base_hook)]
        elif "rage" in g:
            if is_hook:
                base_hook = [d + (2 if idx % 2 == 1 else 0) for idx, d in enumerate(base_hook)]

        motif = base_hook if is_hook else base_verse
        # Vary motif gracefully across lines so the song evolves instead of repeating robotically
        shift = ((line_idx + seed_int) % 3) - 1 if melody_complexity > 35 else 0
        out: list[int] = []
        for i in range(n_notes):
            deg = motif[(i + line_idx) % len(motif)]
            if melody_complexity < 25:
                # Simpler tight rhythmic rap delivery
                deg = int(round(deg * 0.4))
            elif melody_complexity > 70 and is_hook and i == n_notes - 2:
                deg += 2  # expressive melodic climax leap!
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
    ) -> dict[str, Any]:
        """
        Generates a complete, original, beat-synchronized AI vocal performance (lead + harmonies + doubles + ad-libs)
        for one song version using the user's cloned voice performing the submitted lyrics.
        Saves 48 kHz 24-bit WAV stems into `output_dir`.
        """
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

        # Anchor vocal octave cleanly to the user's real voice pitch range!
        user_med_midi = hz_to_midi(voice_profile.median_f0_hz)
        root_idx = NOTE_NAMES.index(musical_key) if musical_key in NOTE_NAMES else 0
        # Find nearest octave base so scale root sits comfortably inside user's natural vocal range
        best_oct_base = 48
        best_dist = 999.0
        for oct_base in (36, 48, 60):
            cand = oct_base + root_idx + 2
            d = abs(cand - user_med_midi)
            if d < best_dist:
                best_dist = d
                best_oct_base = oct_base

        seed_int = int(hashlib.sha256(f"{seed_str}-{version_index}-{genre}".encode()).hexdigest()[:8], 16)

        # Version-specific vocal personality: distinct speed, delivery voice, flow pocket, harmonies & ad-libs!
        if version_index == 1:
            base_speed = 0.98 + (vocal_energy - 50) * 0.0018
            lead_voice = self._pick_valid_voice(voice_profile.base_voice_pool, 0)
            bar_beats_per_line = 4.0  # Classic 1-bar phrasing
            eff_autotune = max(75.0, min(100.0, autotune_intensity * 0.75 + 25.0))
            vibrato_cents = 14.0
            flow_label = "Melodic Anthem Pocket (1-bar flow, crisp hook lift)"
        elif version_index == 2:
            base_speed = 0.86 + (vocal_energy - 50) * 0.0012
            lead_voice = self._pick_valid_voice(voice_profile.base_voice_pool, 1)
            bar_beats_per_line = 6.0  # Spacious atmospheric 1.5-bar legato phrasing
            eff_autotune = max(60.0, min(92.0, autotune_intensity * 0.85 + 8.0))
            vibrato_cents = 26.0
            flow_label = "Atmospheric Legato Flow (spacious phrasing, choir harmonies)"
        else:
            base_speed = 1.12 + (vocal_energy - 50) * 0.0022
            lead_voice = self._pick_valid_voice(voice_profile.base_voice_pool, 2)
            bar_beats_per_line = 3.5  # Tight energetic syncopated commercial cadence!
            eff_autotune = max(68.0, min(96.0, autotune_intensity * 0.8 + 16.0))
            vibrato_cents = 10.0
            flow_label = "Energetic Syncopated Bounce (punchy double-tracked cadence)"

        beat_sec = 60.0 / max(65.0, min(185.0, float(bpm)))
        intro_sec = first_beat_sec + beat_sec * (2.0 if version_index == 2 else 1.0)

        # Schedule each lyric line cleanly onto the instrumental beat grid
        rendered_phrases: list[dict[str, Any]] = []
        cursor_sec = intro_sec

        for idx, line in enumerate(lines):
            is_hook = line.section_type in ("chorus", "hook", "bridge")
            # Compute musical slot duration aligned to beat subdivisions
            words_factor = max(0.75, min(2.0, line.word_count / 6.5))
            beats_for_line = max(2.0, round(bar_beats_per_line * words_factor * 2.0) / 2.0)
            slot_sec = beats_for_line * beat_sec
            # Leave a crisp musical breath gap between lines (0.25..0.5 beats)
            active_target_sec = max(0.65, slot_sec - beat_sec * (0.45 if version_index == 2 else 0.25))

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

            # 1) Generate NEW neural vocal performing this lyric line in the user's cloned voice
            line_speed = max(0.75, min(1.32, base_speed * (0.94 if is_hook else 1.03)))
            cloned_raw = self._synthesize_cloned_phrase(
                line.text, voice_name=lead_voice, speed=line_speed, tgt_se=voice_profile.speaker_embedding
            )

            # 2) Sing/rap it onto the composed musical melody & exact beat duration via 48kHz PyWORLD!
            sung_lead = self._apply_musical_melody_world(
                cloned_raw,
                target_dur_sec=active_target_sec,
                melody_midis=midis,
                autotune_intensity=eff_autotune,
                vocal_energy=vocal_energy + (10.0 if is_hook else 0.0),
                vocal_clarity=vocal_clarity,
                vibrato_depth_cents=vibrato_cents,
            )

            # 3) Generate independent Harmony / Double layers per version & hook structure!
            harm_left = None
            harm_right = None
            dbl_left = None
            dbl_right = None

            harm_active = harmony_intensity >= 15.0 and (is_hook or version_index == 2)
            if harm_active:
                # Diatonic +3rd harmony (always 100% in musical key!)
                harm3_midis = [scale_degree_to_midi(musical_key, musical_scale, best_oct_base, d + 2) for d in degrees]
                harm_left = self._apply_musical_melody_world(
                    cloned_raw,
                    target_dur_sec=active_target_sec,
                    melody_midis=harm3_midis,
                    autotune_intensity=95.0,
                    vocal_energy=vocal_energy * 0.85,
                    vocal_clarity=vocal_clarity * 0.9,
                    vibrato_depth_cents=vibrato_cents * 0.8,
                )
                if version_index == 2 or is_hook:
                    # Second harmony voice: diatonic +5th (or -3rd for higher voices)
                    step2 = -2 if user_med_midi > 60 else 4
                    harm5_midis = [
                        scale_degree_to_midi(musical_key, musical_scale, best_oct_base, d + step2) for d in degrees
                    ]
                    harm_right = self._apply_musical_melody_world(
                        cloned_raw,
                        target_dur_sec=active_target_sec,
                        melody_midis=harm5_midis,
                        autotune_intensity=95.0,
                        vocal_energy=vocal_energy * 0.82,
                        vocal_clarity=vocal_clarity * 0.88,
                        vibrato_depth_cents=vibrato_cents * 0.8,
                    )

            # True independent double-tracked AI vocal takes on Version 3 (and hooks on V1)
            if version_index == 3 or (version_index == 1 and is_hook):
                alt_voice = self._pick_valid_voice(voice_profile.base_voice_pool, (version_index + 1) % 3)
                cloned_dbl = self._synthesize_cloned_phrase(
                    line.text,
                    voice_name=alt_voice,
                    speed=max(0.75, min(1.32, line_speed * 1.02)),
                    tgt_se=voice_profile.speaker_embedding,
                    tau=0.36,
                )
                dbl_left = self._apply_musical_melody_world(
                    cloned_dbl,
                    target_dur_sec=active_target_sec,
                    melody_midis=[m - 0.08 for m in midis],  # -8c stereo width
                    autotune_intensity=min(100.0, eff_autotune + 6.0),
                    vocal_energy=vocal_energy,
                    vocal_clarity=vocal_clarity * 0.95,
                    vibrato_depth_cents=8.0,
                )
                if version_index == 3:
                    dbl_right = self._apply_musical_melody_world(
                        cloned_dbl,
                        target_dur_sec=active_target_sec,
                        melody_midis=[m + 0.08 for m in midis],  # +8c stereo width
                        autotune_intensity=min(100.0, eff_autotune + 6.0),
                        vocal_energy=vocal_energy,
                        vocal_clarity=vocal_clarity * 0.95,
                        vibrato_depth_cents=8.0,
                    )

            # 4) Generate original musical Ad-Lib in breath pocket after hook/energetic lines!
            adlib_audio = None
            adlib_start_sec = cursor_sec + active_target_sec + beat_sec * 0.08
            should_adlib = (is_hook and idx % 2 == 1) or (version_index == 3 and idx % 2 == 0)
            if should_adlib:
                g_key = next((k for k in GENRE_ADLIBS if k in genre.lower()), "melodic rap")
                adlib_bank = GENRE_ADLIBS[g_key]
                # Alternate between lyrical last-word echo and expressive genre ad-lib!
                words_in_line = re.findall(r"[A-Za-z']+", line.text)
                if idx % 4 == 1 and len(words_in_line) >= 2:
                    adlib_text = " ".join(words_in_line[-2:])
                else:
                    adlib_text = adlib_bank[(idx + version_index) % len(adlib_bank)]

                cloned_adlib = self._synthesize_cloned_phrase(
                    adlib_text,
                    voice_name=lead_voice,
                    speed=1.08 if version_index == 3 else 0.92,
                    tgt_se=voice_profile.speaker_embedding,
                )
                adlib_midis = [scale_degree_to_midi(musical_key, musical_scale, best_oct_base, 4),
                               scale_degree_to_midi(musical_key, musical_scale, best_oct_base, 2)]
                adlib_audio = self._apply_musical_melody_world(
                    cloned_adlib,
                    target_dur_sec=min(1.1, beat_sec * 1.4),
                    melody_midis=adlib_midis,
                    autotune_intensity=92.0,
                    vocal_energy=vocal_energy,
                    vocal_clarity=vocal_clarity,
                    vibrato_depth_cents=16.0,
                )

            rendered_phrases.append(
                {
                    "start_sec": cursor_sec,
                    "duration_sec": len(sung_lead) / TARGET_SR,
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
                    "adlib_start_sec": adlib_start_sec,
                    "adlib_pan": -0.65 if idx % 2 == 0 else 0.65,
                }
            )

            # Advance cursor to next beat-aligned bar slot
            cursor_sec += max(slot_sec, len(sung_lead) / TARGET_SR + beat_sec * 0.25)

        total_dur_sec = cursor_sec + 1.8
        total_samples = int(math.ceil(total_dur_sec * TARGET_SR))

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
            pos = max(0, int(round(start_s * TARGET_SR)))
            end = min(len(dst), pos + len(src))
            if end > pos:
                dst[pos:end] += src[: end - pos] * gain

        for p in rendered_phrases:
            mix_into(lead_buf, p["lead"], p["start_sec"], 1.0)
            mix_into(harm_l_buf, p["harm_l"], p["start_sec"] + 0.012, 0.85)
            mix_into(harm_r_buf, p["harm_r"], p["start_sec"] + 0.022, 0.85)
            mix_into(dbl_l_buf, p["dbl_l"], p["start_sec"] + 0.011, 0.90)
            mix_into(dbl_r_buf, p["dbl_r"], p["start_sec"] + 0.021, 0.90)
            if p["adlib"] is not None:
                pan = p["adlib_pan"]
                ang = ((pan + 1.0) * math.pi) / 4.0
                mix_into(adlib_l_buf, p["adlib"], p["adlib_start_sec"], math.cos(ang) * 0.72)
                mix_into(adlib_r_buf, p["adlib"], p["adlib_start_sec"], math.sin(ang) * 0.72)

        # Write 48 kHz 24-bit PCM WAV stems (zero lossy compression!)
        lead_path = out_dir / f"ai_lead_v{version_index}.wav"
        harm_path = out_dir / f"ai_harmonies_v{version_index}.wav"
        dbl_path = out_dir / f"ai_doubles_v{version_index}.wav"
        adlib_path = out_dir / f"ai_adlibs_v{version_index}.wav"

        def safe_write_24bit(path_obj: Path, data: np.ndarray):
            clipped = np.clip(data, -0.98, 0.98)
            sf.write(str(path_obj), clipped, TARGET_SR, subtype="PCM_24")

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

        return {
            "versionIndex": version_index,
            "leadWavPath": str(lead_path),
            "harmoniesWavPath": str(harm_path),
            "doublesWavPath": str(dbl_path),
            "adlibsWavPath": str(adlib_path),
            "durationSec": round(total_dur_sec, 2),
            "sampleRate": TARGET_SR,
            "bitDepth": 24,
            "flowStyle": flow_label,
            "baseVoiceSelected": lead_voice,
            "melodySample": rendered_phrases[0]["melody_midis"] if rendered_phrases else [],
            "linesPerformed": len(rendered_phrases),
            "sections": sections_out,
            "modelStack": "Kokoro-82M (Apache 2.0) + OpenVoice v2 ToneColorConverter (MIT) + PyWORLD 48kHz Singing Vocoder (MIT)",
        }
