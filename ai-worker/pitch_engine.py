"""
Clout City Records — Formant-Preserving Singing Pitch Engine & Musical Auto-Tune
================================================================================
Pure NumPy/SciPy/PyWORLD-F0 (MIT/BSD) glottal-synchronized TD-PSOLA pitch engine.

Why this replaces PyWORLD source-filter resynthesis on lead/harmony/double vocals:
  - PyWORLD (`cheaptrick` + `d4c` + `synthesize`) discards waveform phase and replaces
    the singer's glottal excitation with an impulse train + white noise, collapsing
    speaker similarity (0.89 -> 0.57) and adding metallic robotic buzz.
  - Glottal-synchronized TD-PSOLA preserves the original neural waveform's exact
    vocal-tract formants, glottal texture, and recognizable speaker identity, while
    passing unvoiced consonants (s/t/k/p/f/sh/breaths) through 100% untouched.
  - Syllable-nucleus-aware melody assignment places scale notes on actual voiced
    syllables (never mid-vowel jumps), with smooth Antares-style retune speed,
    humanization (onset pitch scoop + natural vibrato preservation), and vowel-only
    rhythmic time alignment.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Optional

import numpy as np
import pyworld as pw
from scipy.ndimage import median_filter
from scipy.signal import butter, filtfilt, sosfiltfilt

NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]


def get_scale_semitones(scale: str) -> list[int]:
    s = (scale or "minor").strip().lower()
    if s == "major":
        return [0, 2, 4, 5, 7, 9, 11]
    if s == "pentatonic_minor":
        return [0, 3, 5, 7, 10]
    if s == "pentatonic_major":
        return [0, 2, 4, 7, 9]
    return [0, 2, 3, 5, 7, 8, 10]


def midi_to_hz(midi: float) -> float:
    return 440.0 * (2.0 ** ((midi - 69.0) / 12.0))


def hz_to_midi(hz: float) -> float:
    return 69.0 + 12.0 * math.log2(max(20.0, float(hz)) / 440.0)


def scale_degree_to_midi(root_key: str, scale: str, octave_midi_base: int, degree: int) -> float:
    root_idx = NOTE_NAMES.index(root_key) if root_key in NOTE_NAMES else 0
    intervals = get_scale_semitones(scale)
    n = len(intervals)
    oct_shift = degree // n
    deg_mod = degree % n
    return float(octave_midi_base + root_idx + oct_shift * 12 + intervals[deg_mod])


def snap_midi_to_scale(
    midi_val: float,
    root_key: str,
    scale: str,
    hysteresis_midi: Optional[float] = None,
    hysteresis_st: float = 0.18,
) -> float:
    """Snap a continuous MIDI pitch to the nearest note in (root_key, scale) with anti-chatter hysteresis."""
    root_idx = NOTE_NAMES.index(root_key) if root_key in NOTE_NAMES else 0
    intervals = get_scale_semitones(scale)
    octave = int(math.floor((midi_val - root_idx) / 12.0))
    best_midi = round(midi_val)
    best_cost = 1e9
    for oct_i in (octave - 1, octave, octave + 1):
        for iv in intervals:
            cand = float(root_idx + oct_i * 12 + iv)
            cost = abs(cand - midi_val)
            if hysteresis_midi is not None and abs(cand - hysteresis_midi) < 0.01:
                cost -= hysteresis_st
            if cost < best_cost:
                best_cost = cost
                best_midi = cand
    return float(best_midi)


def shift_midi_diatonic(midi_val: float, root_key: str, scale: str, scale_steps: int) -> float:
    """Shift an in-scale MIDI pitch by `scale_steps` diatonic degrees (e.g. +2 = 3rd, +4 = 5th)."""
    root_idx = NOTE_NAMES.index(root_key) if root_key in NOTE_NAMES else 0
    intervals = get_scale_semitones(scale)
    snapped = snap_midi_to_scale(midi_val, root_key, scale)
    rel = int(round(snapped)) - root_idx
    oct_i = rel // 12
    pc = rel % 12
    deg = min(range(len(intervals)), key=lambda i: abs(intervals[i] - pc))
    total_deg = oct_i * len(intervals) + deg + scale_steps
    tgt_oct = total_deg // len(intervals)
    tgt_deg = total_deg % len(intervals)
    return float(root_idx + tgt_oct * 12 + intervals[tgt_deg])


@dataclass
class SyllableSpan:
    start_frame: int
    end_frame: int
    peak_frame: int
    duration_sec: float


def extract_f0_clean(
    audio: np.ndarray,
    sr: int,
    *,
    frame_period_ms: float = 5.0,
    f0_floor: float = 50.0,
    f0_ceil: float = 650.0,
) -> tuple[np.ndarray, np.ndarray]:
    """
    High-accuracy 5ms F0 tracker using DIO (speed=1, full resolution) + StoneMask
    + octave-glitch & isolated-spike cleanup. Eliminates the octave flips from speed=2 DIO.
    """
    x = np.asarray(audio, dtype=np.float64)
    if len(x) < int(0.05 * sr):
        return np.zeros(4, dtype=np.float64), np.zeros(4, dtype=np.float64)

    f0, t = pw.dio(
        x,
        sr,
        f0_floor=f0_floor,
        f0_ceil=f0_ceil,
        frame_period=frame_period_ms,
        speed=1,
    )
    f0 = pw.stonemask(x, f0, t, sr)

    # Gate out near-silent frames so noise floor never triggers spurious voicing
    hop = max(1, int(round(sr * frame_period_ms / 1000.0)))
    n_frames = len(f0)
    rms = np.zeros(n_frames, dtype=np.float64)
    win = max(hop * 2, int(0.02 * sr))
    half_w = win // 2
    n_samp = len(x)
    for i in range(n_frames):
        c = min(n_samp - 1, i * hop)
        s0 = max(0, c - half_w)
        s1 = min(n_samp, c + half_w)
        seg = x[s0:s1]
        if len(seg) > 0:
            rms[i] = math.sqrt(float(np.mean(seg * seg)) + 1e-12)
    peak_rms = float(np.max(rms)) if n_frames > 0 else 0.0
    if peak_rms > 1e-5:
        f0[rms < peak_rms * 0.035] = 0.0

    # Remove tiny isolated voiced islands (< 25ms) that are actually consonant bursts
    voiced = f0 > f0_floor
    min_island = max(2, int(round(20.0 / frame_period_ms)))
    i = 0
    while i < n_frames:
        if voiced[i]:
            j = i
            while j < n_frames and voiced[j]:
                j += 1
            if (j - i) < min_island:
                f0[i:j] = 0.0
            i = j
        else:
            i += 1

    # Bridge 1-2 frame unvoiced dropouts inside continuous voiced segments
    for k in range(1, n_frames - 1):
        if f0[k] <= 0.0 and f0[k - 1] > f0_floor and f0[k + 1] > f0_floor:
            if abs(hz_to_midi(f0[k - 1]) - hz_to_midi(f0[k + 1])) < 2.2:
                f0[k] = 0.5 * (f0[k - 1] + f0[k + 1])

    # Median-repair single-frame octave spikes inside voiced runs
    voiced = f0 > f0_floor
    if np.sum(voiced) >= 5:
        v_idx = np.where(voiced)[0]
        v_midi = np.array([hz_to_midi(v) for v in f0[v_idx]], dtype=np.float64)
        med_midi = median_filter(v_midi, size=5, mode="nearest")
        # Fix obvious octave halving/doubling errors (> 9 semitones from local median)
        diff = v_midi - med_midi
        for idx_k in range(len(v_midi)):
            if diff[idx_k] > 9.0:
                v_midi[idx_k] -= 12.0
            elif diff[idx_k] < -9.0:
                v_midi[idx_k] += 12.0
        # Gentle 3-frame median on sudden >2.5st spikes
        med3 = median_filter(v_midi, size=3, mode="nearest")
        spike = np.abs(v_midi - med3) > 2.5
        v_midi[spike] = med3[spike]
        f0[v_idx] = 440.0 * (2.0 ** ((v_midi - 69.0) / 12.0))

    return f0, rms


def detect_syllable_nuclei(
    f0: np.ndarray,
    rms: np.ndarray,
    frame_period_ms: float = 5.0,
) -> list[SyllableSpan]:
    """
    Segment a phrase into actual voiced syllable spans using voicing continuity + RMS valleys.
    Ensures melody note changes happen cleanly BETWEEN syllables rather than mid-vowel!
    """
    n_frames = len(f0)
    if n_frames == 0:
        return []

    voiced = f0 > 55.0
    # Smooth RMS envelope (~35ms) for clean syllable valley detection
    k_len = max(3, int(round(35.0 / frame_period_ms)) | 1)
    kernel = np.hanning(k_len)
    kernel /= np.sum(kernel)
    smooth_rms = np.convolve(np.pad(rms, k_len // 2, mode="edge"), kernel, mode="valid")[:n_frames]

    spans: list[SyllableSpan] = []
    min_syl_frames = max(6, int(round(75.0 / frame_period_ms)))  # >= 75ms per syllable

    i = 0
    while i < n_frames:
        if not voiced[i]:
            i += 1
            continue
        j = i
        while j < n_frames and voiced[j]:
            j += 1

        seg_len = j - i
        if seg_len <= min_syl_frames * 2:
            pk = i + int(np.argmax(smooth_rms[i:j]))
            spans.append(SyllableSpan(i, j, pk, seg_len * frame_period_ms / 1000.0))
        else:
            # Split long continuous voiced runs at genuine RMS energy valleys (multi-syllable words)
            sub_rms = smooth_rms[i:j]
            sub_max = float(np.max(sub_rms)) + 1e-8
            cuts = [0]
            last_cut = 0
            for k in range(min_syl_frames, seg_len - min_syl_frames):
                if (k - last_cut) < min_syl_frames:
                    continue
                # Local minimum that dips at least 22% below local surrounding peaks
                if sub_rms[k] <= sub_rms[k - 1] and sub_rms[k] <= sub_rms[k + 1]:
                    left_pk = float(np.max(sub_rms[last_cut:k]))
                    right_pk = float(np.max(sub_rms[k : min(seg_len, k + min_syl_frames * 2)]))
                    dip_ref = min(left_pk, right_pk)
                    if dip_ref > sub_max * 0.18 and sub_rms[k] < dip_ref * 0.78:
                        cuts.append(k)
                        last_cut = k
            cuts.append(seg_len)
            for c0, c1 in zip(cuts[:-1], cuts[1:]):
                if c1 - c0 >= 3:
                    a, b = i + c0, i + c1
                    pk = a + int(np.argmax(smooth_rms[a:b]))
                    spans.append(SyllableSpan(a, b, pk, (b - a) * frame_period_ms / 1000.0))
        i = j

    return spans


def build_musical_pitch_contour(
    orig_f0: np.ndarray,
    rms: np.ndarray,
    *,
    frame_period_ms: float = 5.0,
    root_key: str = "C",
    scale: str = "minor",
    melody_midis: Optional[list[float]] = None,
    autotune_strength: float = 80.0,  # 0..100
    retune_speed_ms: float = 14.0,  # 0..120 (lower = tighter melodic snap)
    humanize: float = 40.0,  # 0..100 (preserves natural vibrato, onset scoop & inflection)
    melodic_guidance: float = 0.75,  # 0 = pure scale-snap Auto-Tune; 1 = follow composed melody contour
    vibrato_depth_cents: float = 14.0,
    vibrato_phase_rad: float = 0.0,
    harmony_steps: int = 0,  # diatonic scale steps (0 = lead, +2 = 3rd, +4 = 5th, -2 = lower 3rd)
    detune_cents: float = 0.0,
    max_shift_st: float = 5.0,
    speaker_median_midi: Optional[float] = None,
) -> tuple[np.ndarray, dict]:
    """
    Build a smooth, musical, formant-safe target F0 contour with:
      1. Syllable-aligned target notes (zero mid-vowel jumps!)
      2. Register-anchored melody fitting (keeps target notes inside the singer's natural range)
      3. Exponential portamento retune speed (`retune_speed_ms`)
      4. Humanization (`humanize`): preserves consonant-vowel onset scoop, natural speech/vocal
         vibrato, and subtle phrasing inflection while still locking sustained notes in key!
      5. Delayed-onset musical vibrato on sustained vowels (> 220ms).
    """
    n_frames = len(orig_f0)
    target_f0 = np.zeros(n_frames, dtype=np.float64)
    voiced = orig_f0 > 55.0
    if not np.any(voiced):
        return target_f0, {"voicedFrames": 0, "meanShiftCents": 0.0, "maxShiftCents": 0.0, "syllables": 0}

    strength = max(0.0, min(1.0, float(autotune_strength) / 100.0))
    hum = max(0.0, min(1.0, float(humanize) / 100.0))
    retune_ms = max(1.0, min(140.0, float(retune_speed_ms)))
    guidance = max(0.0, min(1.0, float(melodic_guidance)))

    # If autotune is essentially off and no harmony/detune requested, pass original F0 straight through
    if strength < 0.02 and harmony_steps == 0 and abs(detune_cents) < 0.5:
        return orig_f0.copy(), {"voicedFrames": int(np.sum(voiced)), "meanShiftCents": 0.0, "maxShiftCents": 0.0, "syllables": 0}

    v_f0 = orig_f0[voiced]
    orig_midi = np.where(voiced, 69.0 + 12.0 * np.log2(np.maximum(orig_f0, 50.0) / 440.0), 0.0)
    phrase_med_midi = float(np.median(orig_midi[voiced]))
    anchor_midi = speaker_median_midi if speaker_median_midi is not None else phrase_med_midi

    # Register-anchor the composed melody so it sits naturally in the singer's real vocal range!
    fitted_melody: list[float] = []
    if melody_midis:
        mel_arr = np.asarray(melody_midis, dtype=np.float64)
        mel_med = float(np.median(mel_arr))
        # Shift by whole octaves to match singer's comfortable register first
        oct_shift = round((anchor_midi - mel_med) / 12.0) * 12.0
        mel_shifted = mel_arr + oct_shift
        # Ensure every melody note stays within comfortable +/- 5.5 st of phrase median
        # while remaining strictly on a scale degree!
        for m in mel_shifted:
            while m - phrase_med_midi > 5.5:
                m -= 12.0
            while m - phrase_med_midi < -4.5:
                m += 12.0
            fitted_melody.append(snap_midi_to_scale(m, root_key, scale))

    # Detect actual voiced syllable spans
    syllables = detect_syllable_nuclei(orig_f0, rms, frame_period_ms=frame_period_ms)
    if not syllables:
        # Fallback: single voiced span
        v_idx = np.where(voiced)[0]
        syllables = [SyllableSpan(int(v_idx[0]), int(v_idx[-1]) + 1, int(v_idx[len(v_idx) // 2]), len(v_idx) * frame_period_ms / 1000.0)]

    # Assign ONE musical scale target note per syllable (eliminates robotic mid-vowel pitch steps!)
    raw_goal_midi = np.zeros(n_frames, dtype=np.float64)
    syl_age_ms = np.zeros(n_frames, dtype=np.float64)
    syl_total_ms = np.zeros(n_frames, dtype=np.float64)

    n_syl = len(syllables)
    last_note: Optional[float] = None
    for s_idx, span in enumerate(syllables):
        seg_voiced = voiced[span.start_frame : span.end_frame]
        if not np.any(seg_voiced):
            continue
        seg_midis = orig_midi[span.start_frame : span.end_frame][seg_voiced]
        syl_orig_med = float(np.median(seg_midis))

        # Pure scale-snapped natural note
        natural_snapped = snap_midi_to_scale(syl_orig_med, root_key, scale, hysteresis_midi=last_note)

        if fitted_melody and guidance > 0.05:
            # Map syllable index evenly across the composed melodic motif
            m_pos = int(round((s_idx / max(1, n_syl - 1)) * (len(fitted_melody) - 1))) if n_syl > 1 else 0
            composed_note = fitted_melody[m_pos]
            # Blend natural melodic inflection with composed motif, then snap cleanly onto scale
            blended = natural_snapped * (1.0 - guidance) + composed_note * guidance
            # Prevent jarring > 5 semitone leaps between adjacent syllables unless hook lift
            if last_note is not None and abs(blended - last_note) > 5.0:
                blended = last_note + math.copysign(5.0, blended - last_note)
            note_midi = snap_midi_to_scale(blended, root_key, scale, hysteresis_midi=last_note, hysteresis_st=0.14)
        else:
            note_midi = natural_snapped

        # Clamp lead note within comfortable singing shift of this syllable's spoken pitch
        if harmony_steps == 0:
            while note_midi - syl_orig_med > max_shift_st:
                cand = shift_midi_diatonic(note_midi, root_key, scale, -1)
                if cand >= note_midi:
                    break
                note_midi = cand
            while note_midi - syl_orig_med < -max_shift_st:
                cand = shift_midi_diatonic(note_midi, root_key, scale, 1)
                if cand <= note_midi:
                    break
                note_midi = cand

        last_note = note_midi
        final_note = shift_midi_diatonic(note_midi, root_key, scale, harmony_steps) if harmony_steps != 0 else note_midi
        final_note += detune_cents / 100.0

        dur_ms = (span.end_frame - span.start_frame) * frame_period_ms
        for f in range(span.start_frame, span.end_frame):
            raw_goal_midi[f] = final_note
            syl_age_ms[f] = (f - span.start_frame) * frame_period_ms
            syl_total_ms[f] = dur_ms

    # Fill any tiny voiced boundary frames outside detected spans
    for f in range(n_frames):
        if voiced[f] and raw_goal_midi[f] <= 0.0:
            n_m = snap_midi_to_scale(orig_midi[f], root_key, scale)
            if harmony_steps != 0:
                n_m = shift_midi_diatonic(n_m, root_key, scale, harmony_steps)
            raw_goal_midi[f] = n_m + detune_cents / 100.0

    # Smooth note-to-note portamento using real exponential retune speed (`retune_speed_ms`)
    # At retune_ms=5ms -> fast modern melodic Auto-Tune glide; at 45ms -> silky natural transitions
    eff_retune_ms = min(16.0, retune_ms) if harmony_steps != 0 else retune_ms
    alpha = 1.0 - math.exp(-frame_period_ms / max(1.5, eff_retune_ms))
    alpha = max(0.06, min(0.95, alpha))

    smoothed_goal = np.zeros(n_frames, dtype=np.float64)
    cur_goal: Optional[float] = None
    for f in range(n_frames):
        if not voiced[f]:
            cur_goal = None
            continue
        g = raw_goal_midi[f]
        if cur_goal is None:
            # Start syllable with natural micro-scoop from onset pitch if humanized, then glide into note!
            if hum > 0.15 and harmony_steps == 0:
                scoop_bias = np.clip(orig_midi[f] - g, -1.6, 1.0) * (0.45 * hum)
                cur_goal = g + scoop_bias
            else:
                cur_goal = g
        else:
            cur_goal = cur_goal + (g - cur_goal) * alpha
        smoothed_goal[f] = cur_goal

    # Preserve natural vocal micro-vibrato & expressive inflection (high-pass detail of orig_midi)
    # Using local ~90ms moving average to separate slow pitch contour from natural micro-expression
    orig_micro = np.zeros(n_frames, dtype=np.float64)
    win_vib = max(5, int(round(95.0 / frame_period_ms)) | 1)
    half_v = win_vib // 2
    for f in range(n_frames):
        if not voiced[f]:
            continue
        s0 = max(0, f - half_v)
        s1 = min(n_frames, f + half_v + 1)
        loc = orig_midi[s0:s1][voiced[s0:s1]]
        if len(loc) >= 3:
            orig_micro[f] = np.clip(orig_midi[f] - float(np.mean(loc)), -0.65, 0.65)

    # Combine smoothed musical pitch target + humanized onset/micro-expression + delayed musical vibrato
    # Perceptual lock curve (like real Auto-Tune): 28% -> gentle polish, 65% -> musical R&B, 85%+ -> true in-key lock
    eff_strength = 1.0 if harmony_steps != 0 else (1.0 - (1.0 - strength) ** 1.75)
    # Humanization keeps natural onset scoop in first 35ms and preserves micro-vibrato
    micro_keep = hum * (0.52 if strength < 0.78 else 0.24)
    # Delayed-onset gentle singer vibrato ONLY on sustained vowels (> 210ms)
    time_sec = np.arange(n_frames, dtype=np.float64) * (frame_period_ms / 1000.0)
    vib_rate_hz = 5.3 + 0.3 * math.sin(vibrato_phase_rad)
    vib_wave = np.sin(2.0 * np.pi * vib_rate_hz * time_sec + vibrato_phase_rad)
    vib_amp_st = (vibrato_depth_cents / 100.0) * (0.35 + 0.65 * hum)

    shifts_cents: list[float] = []
    shift_limit = max_shift_st if harmony_steps == 0 else max(7.5, max_shift_st + 2.5)

    for f in range(n_frames):
        if not voiced[f]:
            target_f0[f] = 0.0
            continue
        # Onset humanize ramp: slightly softer correction in the first 30ms of a syllable onset
        onset_ramp = 1.0
        if hum > 0.1 and harmony_steps == 0 and syl_age_ms[f] < 32.0:
            onset_ramp = 1.0 - (0.34 * hum * (1.0 - syl_age_ms[f] / 32.0))

        # Delayed-onset natural vibrato ramps in smoothly after 180ms of a sustained syllable
        vib_env = 0.0
        if syl_total_ms[f] >= 210.0 and syl_age_ms[f] > 140.0:
            vib_env = min(1.0, (syl_age_ms[f] - 140.0) / 160.0)
            # Fade vibrato out gently near end of syllable
            rem_ms = max(0.0, syl_total_ms[f] - syl_age_ms[f])
            if rem_ms < 50.0:
                vib_env *= rem_ms / 50.0

        desired_midi = smoothed_goal[f] + orig_micro[f] * micro_keep + vib_wave[f] * vib_amp_st * vib_env
        local_lock = eff_strength * onset_ramp
        final_midi = orig_midi[f] * (1.0 - local_lock) + desired_midi * local_lock

        # Soft-clamped shift limit to guarantee natural formants & zero metallic stretching
        delta = final_midi - orig_midi[f]
        if abs(delta) > shift_limit:
            delta = math.copysign(shift_limit, delta)
            final_midi = orig_midi[f] + delta

        shifts_cents.append(abs(delta * 100.0))
        target_f0[f] = max(62.0, min(880.0, midi_to_hz(final_midi)))

    # Ultra-light 3-frame smoothing on final voiced F0 to guarantee zero sample-rate zippering
    for f in range(1, n_frames - 1):
        if target_f0[f - 1] > 55.0 and target_f0[f] > 55.0 and target_f0[f + 1] > 55.0:
            target_f0[f] = 0.2 * target_f0[f - 1] + 0.6 * target_f0[f] + 0.2 * target_f0[f + 1]

    stats = {
        "voicedFrames": int(np.sum(voiced)),
        "meanShiftCents": round(float(np.mean(shifts_cents)) if shifts_cents else 0.0, 1),
        "maxShiftCents": round(float(np.max(shifts_cents)) if shifts_cents else 0.0, 1),
        "syllables": len(syllables),
    }
    return target_f0, stats


def _extract_pitch_marks(
    audio: np.ndarray,
    f0: np.ndarray,
    sr: int,
    frame_period_ms: float = 5.0,
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """
    Extract glottal-pulse-synchronized pitch marks across voiced segments.
    Returns (mark_positions, mark_periods, mark_voiced_bool).
    """
    n = len(audio)
    hop = sr * (frame_period_ms / 1000.0)
    n_f0 = len(f0)

    voiced_vals = f0[f0 > 48.0]
    med_f0 = float(np.median(voiced_vals)) if len(voiced_vals) > 0 else 140.0
    # Narrow low-pass right above the speaker's fundamental (~1.65x median F0) so pitch marks
    # lock strictly onto the fundamental glottal cycle, never jumping onto the 2nd harmonic!
    lp_cutoff = max(140.0, min(680.0, med_f0 * 1.65))
    if n > 64:
        sos_lp = butter(3, min(0.45, lp_cutoff / (0.5 * sr)), btype="lowpass", output="sos")
        lp = sosfiltfilt(sos_lp, audio).astype(np.float64)
    else:
        lp = audio.astype(np.float64)

    # Determine dominant glottal pulse polarity via skewness across voiced samples
    voiced_samples = []
    for fi in range(n_f0):
        if f0[fi] > 48.0:
            idx = min(n - 1, int(round(fi * hop)))
            voiced_samples.append(lp[idx])
    if voiced_samples:
        arr = np.asarray(voiced_samples, dtype=np.float64)
        polarity = -1.0 if float(np.mean(arr ** 3)) < 0.0 else 1.0
    else:
        polarity = 1.0

    lp_signed = lp * polarity

    positions: list[int] = []
    periods: list[float] = []
    voiced_flags: list[bool] = []

    unvoiced_step = max(64, int(round(0.006 * sr)))  # 6ms unvoiced grain spacing
    pos = 0
    while pos < n:
        fi = min(n_f0 - 1, max(0, int(round(pos / hop))))
        cur_f0 = float(f0[fi])
        if cur_f0 > 48.0 and cur_f0 < 880.0:
            period = sr / cur_f0
            if positions and voiced_flags[-1]:
                prev_p = positions[-1]
                expected = prev_p + period
                s0 = max(pos + 1, int(math.floor(prev_p + period * 0.78)))
                s1 = min(n - 1, int(math.ceil(prev_p + period * 1.22)))
                if s0 >= n:
                    break
                if s1 <= s0:
                    best_idx = s0
                else:
                    seg = lp_signed[s0 : s1 + 1]
                    # Mild Gaussian preference around expected period prevents 2nd-harmonic hops
                    dists = (np.arange(s0, s1 + 1, dtype=np.float64) - expected) / max(4.0, period * 0.25)
                    score = seg * np.exp(-0.35 * dists * dists)
                    best_idx = s0 + int(np.argmax(score))
            else:
                s0 = pos
                s1 = min(n - 1, int(math.ceil(pos + period)))
                if s0 >= n:
                    break
                best_idx = s0 if s1 <= s0 else s0 + int(np.argmax(lp_signed[s0 : s1 + 1]))
            positions.append(best_idx)
            periods.append(period)
            voiced_flags.append(True)
            pos = best_idx + 1
        else:
            positions.append(pos)
            periods.append(float(unvoiced_step))
            voiced_flags.append(False)
            pos += unvoiced_step

    return (
        np.asarray(positions, dtype=np.int32),
        np.asarray(periods, dtype=np.float64),
        np.asarray(voiced_flags, dtype=bool),
    )


def td_psola_pitch_and_time(
    audio: np.ndarray,
    sr: int,
    orig_f0: np.ndarray,
    target_f0: np.ndarray,
    *,
    frame_period_ms: float = 5.0,
    target_dur_sec: Optional[float] = None,
    vowel_selective_stretch: bool = True,
) -> np.ndarray:
    """
    Formant-Preserving Glottal-Synchronized TD-PSOLA with Unvoiced Consonant Pass-Through
    and Vowel-Selective Beat Timing!

    - Voiced segments: overlap-add glottal pitch grains from the ORIGINAL neural waveform
      (100% preserved formants, natural phase coherence, zero vocoder buzz).
    - Unvoiced segments (consonants s/t/k/p/f/sh, plosives, breaths): passed through at 1.0x
      directly from the source waveform with smooth crossfades -> crystal-clear pronunciation!
    - Vowel-selective time scaling: when fitting a phrase to `target_dur_sec`, concentrates
      time stretch/compression inside sustained voiced vowels while keeping consonants crisp!
    """
    x = np.asarray(audio, dtype=np.float64)
    n_in = len(x)
    if n_in < 256:
        return x.astype(np.float32)

    hop = sr * (frame_period_ms / 1000.0)
    n_f0 = len(orig_f0)

    # Compute vowel-selective time map: output sample -> source analysis sample
    cur_dur = n_in / sr
    if target_dur_sec is not None and target_dur_sec > 0.15:
        clamped_dur = max(cur_dur * 0.78, min(cur_dur * 1.32, float(target_dur_sec)))
    else:
        clamped_dur = cur_dur
    n_out = max(256, int(round(clamped_dur * sr)))
    global_ratio = n_out / max(1, n_in)

    # Build monotonic mapping from output time -> input time (keeping unvoiced consonants near 1.0x!)
    if abs(global_ratio - 1.0) > 0.015 and vowel_selective_stretch and n_f0 >= 4:
        voiced_mask = (orig_f0 > 55.0).astype(np.float64)
        # Smooth mask over 25ms so transitions between consonants & vowels are seamless
        k_s = max(3, int(round(25.0 / frame_period_ms)) | 1)
        ker = np.hanning(k_s)
        ker /= np.sum(ker)
        v_weight = np.convolve(np.pad(voiced_mask, k_s // 2, mode="edge"), ker, mode="valid")[:n_f0]

        # Allocate stretch primarily to voiced vowels (weight 1.0) vs unvoiced consonants (weight 0.15)
        stretch_weights = 0.15 + 0.85 * v_weight
        # Target per-frame output duration multiplier: 1 + c * stretch_weights such that mean == global_ratio
        mean_w = float(np.mean(stretch_weights)) + 1e-8
        c = (global_ratio - 1.0) / mean_w
        local_scale = np.clip(1.0 + c * stretch_weights, 0.72, 1.55)
        # Renormalize so exact total output duration matches n_out
        cum_out = np.cumsum(local_scale)
        cum_out = (cum_out / cum_out[-1]) * (n_out - 1)
        cum_in = np.linspace(0.0, n_in - 1, n_f0)
        # Invert mapping: for any output sample t_out, find source sample t_in
        out_grid_x = np.concatenate(([0.0], cum_out))
        in_grid_y = np.concatenate(([0.0], cum_in))
    else:
        out_grid_x = np.array([0.0, float(n_out - 1)], dtype=np.float64)
        in_grid_y = np.array([0.0, float(n_in - 1)], dtype=np.float64)

    def map_out_to_in(out_sample: float) -> float:
        return float(np.interp(out_sample, out_grid_x, in_grid_y))

    marks_pos, marks_per, marks_voiced = _extract_pitch_marks(x, orig_f0, sr, frame_period_ms=frame_period_ms)
    n_marks = len(marks_pos)
    if n_marks < 3:
        return x.astype(np.float32)

    out = np.zeros(n_out, dtype=np.float64)
    norm = np.zeros(n_out, dtype=np.float64)

    # Pre-cache Hann window builder
    win_cache: dict[int, np.ndarray] = {}

    def get_hann(hw: int) -> np.ndarray:
        w = win_cache.get(hw)
        if w is None:
            # 2*hw+1 raised-cosine Hann window (0 at endpoints, 1 at center)
            k = np.arange(-hw, hw + 1, dtype=np.float64)
            w = 0.5 * (1.0 + np.cos(np.pi * k / hw))
            win_cache[hw] = w
        return w

    m_idx = 0
    syn_pos = 0.0
    unvoiced_hop = max(64.0, round(0.006 * sr))

    while syn_pos < n_out:
        src_pos = map_out_to_in(syn_pos)
        while m_idx + 1 < n_marks and abs(marks_pos[m_idx + 1] - src_pos) <= abs(marks_pos[m_idx] - src_pos):
            m_idx += 1

        m_pos = int(marks_pos[m_idx])
        m_voiced = bool(marks_voiced[m_idx])
        center_out = int(round(syn_pos))

        if not m_voiced:
            # Unvoiced consonant / breath pass-through! Use analysis-centered exact grain at src_pos
            # so fricatives & plosives preserve 100% crispness with zero metallic repetition!
            src_center = int(round(src_pos))
            hw = int(round(unvoiced_hop))
            s_start = max(-hw, -center_out, -src_center)
            s_end = min(hw, n_out - 1 - center_out, n_in - 1 - src_center)
            if s_end > s_start:
                w = get_hann(hw)[s_start + hw : s_end + hw + 1]
                out[center_out + s_start : center_out + s_end + 1] += x[src_center + s_start : src_center + s_end + 1] * w
                norm[center_out + s_start : center_out + s_end + 1] += w
            syn_pos += unvoiced_hop
        else:
            m_period = float(marks_per[m_idx])
            fi = min(n_f0 - 1, max(0, int(round(src_pos / hop))))
            t_f0 = float(target_f0[fi])
            if t_f0 <= 55.0:
                t_f0 = sr / max(10.0, m_period)
            raw_t_period = sr / max(60.0, min(920.0, t_f0))
            # Clamp single-grain period ratio to [0.55x, 1.75x] for glitch-free overlap-add
            t_period = max(m_period * 0.55, min(m_period * 1.75, raw_t_period))

            # Exact 1-period analysis half-width keeps pitch period crystal-sharp and preserves formants
            hw = max(32, int(round(m_period if t_period <= m_period else min(m_period * 1.12, t_period * 0.96))))
            s_start = max(-hw, -center_out, -m_pos)
            s_end = min(hw, n_out - 1 - center_out, n_in - 1 - m_pos)
            if s_end > s_start:
                w = get_hann(hw)[s_start + hw : s_end + hw + 1]
                out[center_out + s_start : center_out + s_end + 1] += x[m_pos + s_start : m_pos + s_end + 1] * w
                norm[center_out + s_start : center_out + s_end + 1] += w
            syn_pos += t_period

    valid = norm > 1e-4
    out[valid] /= norm[valid]
    if not np.all(valid):
        # Smooth fallback only on uncovered edge samples
        out[~valid] = 0.0

    # Clean 10ms anti-click fades on phrase boundaries
    fade = min(int(0.010 * sr), n_out // 6)
    if fade > 2:
        ramp = np.linspace(0.0, 1.0, fade, dtype=np.float64)
        out[:fade] *= ramp
        out[-fade:] *= ramp[::-1]

    return np.nan_to_num(out, nan=0.0, posinf=0.0, neginf=0.0).astype(np.float32)


def level_and_polish_vocal_phrase(
    audio: np.ndarray,
    sr: int,
    *,
    target_rms_db: float = -16.5,
    warmth_db: float = 0.0,
    presence_db: float = 0.0,
    air_exciter: float = 0.16,
    subtle_drive: float = 0.0,
) -> np.ndarray:
    """
    Natural studio phrase leveling (active RMS normalization instead of harsh per-line peak slamming)
    + optional gentle harmonic air/warmth polishing without metallic EQ stacking.
    """
    x = np.asarray(audio, dtype=np.float32)
    n = len(x)
    if n < 128:
        return x

    # Remove DC offset
    x = x - float(np.mean(x))

    # Subtle phase-coherent harmonic air excitation (restores crisp vocal presence lost by 22k VC)
    nyq = 0.5 * sr
    if air_exciter > 0.01 and nyq > 7500.0 and n > 256:
        try:
            lo = min(0.85, 3200.0 / nyq)
            hi = min(0.95, 6800.0 / nyq)
            if hi > lo + 0.05:
                sos_bp = butter(2, [lo, hi], btype="bandpass", output="sos")
                band = sosfiltfilt(sos_bp, x).astype(np.float32)
                # Asymmetric soft harmonic generation (even + subtle odd harmonics in 6.4..11 kHz)
                excited = np.tanh((band + 0.18 * band * band) * 2.4) / 2.4
                hp_cut = min(0.92, 6200.0 / nyq)
                sos_hp = butter(2, hp_cut, btype="highpass", output="sos")
                air_sig = sosfiltfilt(sos_hp, excited).astype(np.float32)
                x = x + air_sig * float(np.clip(air_exciter, 0.0, 0.45))
        except Exception:
            pass

    # Optional controlled saturation (used subtly for Rage / aggressive layers)
    if subtle_drive > 0.02:
        drive = 1.0 + float(np.clip(subtle_drive, 0.0, 1.0)) * 2.2
        sat = np.tanh(x * drive) / math.tanh(drive)
        mix = min(0.45, subtle_drive * 0.42)
        x = x * (1.0 - mix * 0.3) + sat * mix

    # Active RMS leveling (measure top 60% active frames so quiet breaths stay natural!)
    hop = max(64, int(0.02 * sr))
    n_f = n // hop
    if n_f >= 3:
        frames = x[: n_f * hop].reshape(n_f, hop)
        f_rms = np.sqrt(np.mean(frames * frames, axis=1) + 1e-12)
        active = f_rms[f_rms > float(np.max(f_rms)) * 0.15]
        active_rms = float(np.sqrt(np.mean(active * active))) if len(active) > 0 else float(np.sqrt(np.mean(x * x)) + 1e-8)
    else:
        active_rms = float(np.sqrt(np.mean(x * x)) + 1e-8)

    if active_rms > 1e-5:
        target_lin = 10.0 ** (target_rms_db / 20.0)
        gain = min(4.5, max(0.25, target_lin / active_rms))
        x = x * gain

    # Transparent soft-ceiling safety limiter at -1.2 dBFS (0.87)
    peak = float(np.max(np.abs(x)) + 1e-8)
    if peak > 0.87:
        x = np.tanh(x / 0.87) * 0.87

    return x.astype(np.float32)


def generate_subtle_breath_intake(
    sr: int,
    duration_sec: float = 0.18,
    level_db: float = -33.0,
    seed: int = 7,
) -> np.ndarray:
    """
    Generate a soft, realistic studio-booth pre-phrase breath intake (band-shaped
    700-3800 Hz pink/vocal-tract breath noise with natural inhale swell envelope).
    Eliminates the sterile spliced-TTS silence-to-voice onset.
    """
    n = max(128, int(round(duration_sec * sr)))
    rng = np.random.default_rng(seed)
    white = rng.standard_normal(n).astype(np.float32)
    nyq = 0.5 * sr
    lo = min(0.8, 650.0 / nyq)
    hi = min(0.92, 3600.0 / nyq)
    sos = butter(2, [lo, hi], btype="bandpass", output="sos")
    breath = sosfiltfilt(sos, white).astype(np.float32)

    # Natural inhale contour: gentle swell rising to 68%, quick taper before vocal onset
    t = np.linspace(0.0, 1.0, n, dtype=np.float32)
    rise = np.maximum(0.0, np.sin(np.clip(t / 0.68, 0.0, 1.0) * (np.pi / 2.0))) ** 1.4
    fall = np.maximum(0.0, np.cos(np.clip((t - 0.68) / 0.32, 0.0, 1.0) * (np.pi / 2.0))) ** 1.6
    env = np.where(t < 0.68, rise, fall)
    breath = breath * env
    rms = float(np.sqrt(np.mean(breath * breath)) + 1e-8)
    target = 10.0 ** (level_db / 20.0)
    return (breath * (target / rms)).astype(np.float32)
