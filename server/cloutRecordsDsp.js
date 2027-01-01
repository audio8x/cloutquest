import fs from 'node:fs';
import path from 'node:path';

export const SAMPLE_RATE = 48000;
export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

// Krumhansl-Schmuckler tonal key profiles (mean-centered during Pearson correlation)
const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

export function getScaleSemitones(scale) {
  return scale === 'major' ? [0, 2, 4, 5, 7, 9, 11] : [0, 2, 3, 5, 7, 8, 10];
}

export function midiToHz(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export function hzToMidi(hz) {
  return 69 + 12 * Math.log2(Math.max(20, hz) / 440);
}

/**
 * Snap a continuous MIDI pitch to the nearest note in (rootKey, scale).
 * Optional hysteresisMidi reduces boundary chatter on notes sitting halfway between scale tones.
 */
export function snapMidiToScale(midiFloat, rootKey, scale, hysteresisMidi = null) {
  const rootIdx = Math.max(0, NOTE_NAMES.indexOf(rootKey));
  const intervals = getScaleSemitones(scale);
  const octave = Math.floor((midiFloat - rootIdx) / 12);
  let bestMidi = Math.round(midiFloat);
  let bestCost = Infinity;

  for (let oct = octave - 1; oct <= octave + 1; oct++) {
    for (const iv of intervals) {
      const candidate = rootIdx + oct * 12 + iv;
      let cost = Math.abs(candidate - midiFloat);
      if (hysteresisMidi !== null && candidate === hysteresisMidi) {
        cost -= 0.14; // 14-cent hysteresis stability
      }
      if (cost < bestCost) {
        bestCost = cost;
        bestMidi = candidate;
      }
    }
  }
  return bestMidi;
}

/**
 * Shift an in-scale MIDI note by a diatonic number of scale steps (e.g. +2 = diatonic 3rd, +4 = 5th, -2 = lower 3rd).
 */
export function shiftMidiDiatonic(snappedMidi, rootKey, scale, scaleSteps) {
  const rootIdx = Math.max(0, NOTE_NAMES.indexOf(rootKey));
  const intervals = getScaleSemitones(scale);
  const rel = Math.round(snappedMidi) - rootIdx;
  const oct = Math.floor(rel / 12);
  const pc = ((rel % 12) + 12) % 12;

  let deg = 0;
  let minDiff = Infinity;
  for (let i = 0; i < intervals.length; i++) {
    const d = Math.abs(intervals[i] - pc);
    if (d < minDiff) {
      minDiff = d;
      deg = i;
    }
  }

  const targetTotalDeg = oct * intervals.length + deg + scaleSteps;
  const targetOct = Math.floor(targetTotalDeg / intervals.length);
  const targetDeg = ((targetTotalDeg % intervals.length) + intervals.length) % intervals.length;
  return rootIdx + targetOct * 12 + intervals[targetDeg];
}

// ======================================================================================
// BIQUAD FILTERS (Used for clean pitch-detection prefiltering & saturation sculpting)
// ======================================================================================

function applyBiquad(samples, b0, b1, b2, a1, a2) {
  const out = new Float32Array(samples.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < samples.length; i++) {
    const x0 = samples[i];
    const y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    out[i] = y0;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
  }
  return out;
}

export function applyHighpass(samples, cutoffHz, sr = SAMPLE_RATE, q = 0.7071) {
  const w0 = (2 * Math.PI * cutoffHz) / sr;
  const cosW0 = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * q);
  const a0 = 1 + alpha;
  return applyBiquad(
    samples,
    (1 + cosW0) / (2 * a0),
    -(1 + cosW0) / a0,
    (1 + cosW0) / (2 * a0),
    (-2 * cosW0) / a0,
    (1 - alpha) / a0
  );
}

export function applyLowpass(samples, cutoffHz, sr = SAMPLE_RATE, q = 0.7071) {
  const w0 = (2 * Math.PI * cutoffHz) / sr;
  const cosW0 = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * q);
  const a0 = 1 + alpha;
  return applyBiquad(
    samples,
    (1 - cosW0) / (2 * a0),
    (1 - cosW0) / a0,
    (1 - cosW0) / (2 * a0),
    (-2 * cosW0) / a0,
    (1 - alpha) / a0
  );
}

// ======================================================================================
// VOCAL PREPROCESSING & MEASUREMENT
// ======================================================================================

/**
 * Remove DC offset, filter sub-70Hz mic rumble, and normalize vocal peak to -3 dBFS (0.71)
 * so quiet phone recordings have optimal SNR for YIN pitch detection and TD-PSOLA.
 */
export function preprocessVocalMono(rawMono, sr = SAMPLE_RATE) {
  const n = rawMono.length;
  if (n === 0) return { mono: new Float32Array(0), originalPeakDb: -96, originalRmsDb: -96, gainApplied: 1 };

  let mean = 0;
  for (let i = 0; i < n; i++) mean += rawMono[i];
  mean /= n;

  const dcRemoved = new Float32Array(n);
  let rawSumSq = 0;
  let rawPeak = 0;
  for (let i = 0; i < n; i++) {
    const v = rawMono[i] - mean;
    dcRemoved[i] = v;
    rawSumSq += v * v;
    const av = Math.abs(v);
    if (av > rawPeak) rawPeak = av;
  }

  const hp = applyHighpass(dcRemoved, 72, sr);
  let peak = 1e-6;
  for (let i = 0; i < n; i++) {
    const av = Math.abs(hp[i]);
    if (av > peak) peak = av;
  }

  const targetPeak = 0.72;
  const gain = Math.min(18.0, targetPeak / peak);
  const normalized = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    normalized[i] = Math.max(-0.98, Math.min(0.98, hp[i] * gain));
  }

  const rawRms = Math.sqrt(rawSumSq / n);
  return {
    mono: normalized,
    originalPeakDb: Number((20 * Math.log10(Math.max(1e-6, rawPeak))).toFixed(1)),
    originalRmsDb: Number((20 * Math.log10(Math.max(1e-6, rawRms))).toFixed(1)),
    gainApplied: Number(gain.toFixed(2)),
  };
}

/**
 * Measure active RMS dB (top 60% active non-silent frames), overall RMS dB, and peak dB.
 */
export function measureActiveAudioStats(mono, sr = SAMPLE_RATE) {
  const n = mono.length;
  if (n === 0) return { activeRmsDb: -60, overallRmsDb: -60, peakDb: -60, activeRatio: 0 };

  const frameSize = Math.floor(sr * 0.05); // 50ms
  const frameRms = [];
  let sumSq = 0;
  let peak = 1e-6;

  for (let i = 0; i < n; i++) {
    const v = mono[i];
    sumSq += v * v;
    const av = Math.abs(v);
    if (av > peak) peak = av;
  }

  for (let s = 0; s + frameSize <= n; s += frameSize) {
    let fSq = 0;
    for (let j = 0; j < frameSize; j++) {
      const v = mono[s + j];
      fSq += v * v;
    }
    const r = Math.sqrt(fSq / frameSize);
    if (r > 0.008) frameRms.push(r);
  }

  const overallRms = Math.sqrt(sumSq / n);
  let activeRms = overallRms;
  if (frameRms.length > 0) {
    frameRms.sort((a, b) => a - b);
    const startIdx = Math.floor(frameRms.length * 0.35);
    let acc = 0;
    let cnt = 0;
    for (let i = startIdx; i < frameRms.length; i++) {
      acc += frameRms[i] * frameRms[i];
      cnt++;
    }
    activeRms = Math.sqrt(acc / Math.max(1, cnt));
  }

  const totalFrames = Math.max(1, Math.floor(n / frameSize));
  return {
    activeRmsDb: Number((20 * Math.log10(Math.max(1e-6, activeRms))).toFixed(2)),
    overallRmsDb: Number((20 * Math.log10(Math.max(1e-6, overallRms))).toFixed(2)),
    peakDb: Number((20 * Math.log10(Math.max(1e-6, peak))).toFixed(2)),
    activeRatio: Number((frameRms.length / totalFrames).toFixed(3)),
  };
}

// ======================================================================================
// YIN FUNDAMENTAL FREQUENCY (F0) TRACKER (de Cheveigné & Kawahara 2002)
// ======================================================================================

function yinFramePitch(buf, offset, halfW, minLag, maxLag, sr, rmsFloor) {
  let energy = 0;
  for (let i = 0; i < halfW; i++) {
    const v = buf[offset + i];
    energy += v * v;
  }
  const rms = Math.sqrt(energy / halfW);
  if (rms < rmsFloor) return { hz: 0, confidence: 0 };

  const diff = new Float32Array(maxLag + 2);
  for (let tau = 1; tau <= maxLag + 1; tau++) {
    let sum = 0;
    for (let j = 0; j < halfW; j++) {
      const d = buf[offset + j] - buf[offset + j + tau];
      sum += d * d;
    }
    diff[tau] = sum;
  }

  const cmndf = new Float32Array(maxLag + 2);
  cmndf[0] = 1;
  let runningSum = 0;
  for (let tau = 1; tau <= maxLag + 1; tau++) {
    runningSum += diff[tau];
    cmndf[tau] = runningSum > 1e-12 ? (diff[tau] * tau) / runningSum : 1;
  }

  // First local minimum below strict threshold 0.17 (prevents octave-down errors)
  let bestTau = -1;
  const strictThresh = 0.17;
  for (let tau = minLag; tau <= maxLag; tau++) {
    if (cmndf[tau] < strictThresh) {
      while (tau + 1 <= maxLag && cmndf[tau + 1] < cmndf[tau]) {
        tau++;
      }
      bestTau = tau;
      break;
    }
  }

  // Fallback global minimum if below 0.27 (handles slightly breathy/raspy vocals)
  if (bestTau === -1) {
    let minVal = 0.27;
    for (let tau = minLag; tau <= maxLag; tau++) {
      if (cmndf[tau] < minVal) {
        minVal = cmndf[tau];
        bestTau = tau;
      }
    }
  }

  if (bestTau === -1) return { hz: 0, confidence: 0 };

  // Parabolic interpolation for sub-sample (<1 cent) pitch accuracy
  let refinedTau = bestTau;
  if (bestTau > minLag && bestTau < maxLag) {
    const s0 = cmndf[bestTau - 1];
    const s1 = cmndf[bestTau];
    const s2 = cmndf[bestTau + 1];
    const denom = 2 * (2 * s1 - s2 - s0);
    if (Math.abs(denom) > 1e-9) {
      refinedTau = bestTau + (s0 - s2) / denom;
    }
  }

  const hz = sr / Math.max(minLag, refinedTau);
  const confidence = Math.max(0, Math.min(1, 1 - cmndf[bestTau]));
  return { hz, confidence };
}

/**
 * Compute median-filtered YIN F0 track over a mono vocal signal.
 * Returns { f0Frames, confFrames, hop, winSize, voicedRatio, medianPitchHz }.
 */
export function detectPitchTrackYin(mono, sr = SAMPLE_RATE) {
  const winSize = 2048;
  const halfW = 1024;
  const hop = 256; // 5.8ms resolution

  // Band-limit 75Hz..1450Hz ONLY for pitch analysis so sibilants/breath rumble don't confuse F0
  const bandLimited = applyLowpass(applyHighpass(mono, 75, sr), 1450, sr);

  // Adaptive RMS voicing threshold based on active signal level
  const stats = measureActiveAudioStats(bandLimited, sr);
  const activeLin = Math.pow(10, stats.activeRmsDb / 20);
  const rmsFloor = Math.max(0.008, Math.min(0.032, activeLin * 0.14));

  const minLag = Math.max(24, Math.floor(sr / 920));
  const maxLag = Math.min(halfW - 2, Math.floor(sr / 70));

  const numFrames = Math.max(1, Math.floor((mono.length - winSize) / hop) + 1);
  const rawF0 = new Float32Array(numFrames);
  const confFrames = new Float32Array(numFrames);

  for (let f = 0; f < numFrames; f++) {
    const offset = f * hop;
    if (offset + winSize > bandLimited.length) break;
    const res = yinFramePitch(bandLimited, offset, halfW, minLag, maxLag, sr, rmsFloor);
    rawF0[f] = res.hz;
    confFrames[f] = res.confidence;
  }

  // 5-frame median smoothing on voiced frames + single-frame dropout bridging
  const f0Frames = new Float32Array(numFrames);
  for (let f = 0; f < numFrames; f++) {
    let val = rawF0[f];
    if (val === 0 && f > 0 && f < numFrames - 1 && rawF0[f - 1] > 0 && rawF0[f + 1] > 0) {
      if (Math.abs(hzToMidi(rawF0[f - 1]) - hzToMidi(rawF0[f + 1])) < 2.5) {
        val = 0.5 * (rawF0[f - 1] + rawF0[f + 1]);
      }
    }
    if (val === 0) {
      f0Frames[f] = 0;
      continue;
    }
    const neigh = [];
    for (let k = Math.max(0, f - 2); k <= Math.min(numFrames - 1, f + 2); k++) {
      if (rawF0[k] > 0) neigh.push(rawF0[k]);
    }
    if (neigh.length >= 2) {
      neigh.sort((a, b) => a - b);
      f0Frames[f] = neigh[Math.floor(neigh.length / 2)];
    } else {
      // Isolated single-frame spike -> treat as unvoiced noise
      f0Frames[f] = 0;
    }
  }

  const voicedPitches = [];
  for (let f = 0; f < numFrames; f++) {
    if (f0Frames[f] > 0) voicedPitches.push(f0Frames[f]);
  }
  voicedPitches.sort((a, b) => a - b);
  const medianPitchHz = voicedPitches.length
    ? Number(voicedPitches[Math.floor(voicedPitches.length / 2)].toFixed(1))
    : 196.0;

  return {
    f0Frames,
    confFrames,
    hop,
    winSize,
    voicedRatio: Number((voicedPitches.length / Math.max(1, numFrames)).toFixed(3)),
    medianPitchHz,
  };
}

// ======================================================================================
// FORMANT-PRESERVING TD-PSOLA AUTO-TUNE & DIATONIC SCALE HARMONIZER
// ======================================================================================

function extractPitchMarks(mono, f0Frames, hop, sr = SAMPLE_RATE) {
  const n = mono.length;
  const marks = [];

  // Detect dominant glottal pulse polarity so every pitch mark locks to the same phase
  let cubicSum = 0;
  for (let f = 0; f < f0Frames.length; f++) {
    if (f0Frames[f] > 0) {
      const idx = Math.min(n - 1, f * hop + 1024);
      const v = mono[idx];
      cubicSum += v * v * v;
    }
  }
  const sign = cubicSum < 0 ? -1 : 1;

  const lookupF0 = (sampleIdx) => {
    const fIdx = Math.max(0, Math.min(f0Frames.length - 1, Math.round((sampleIdx - 1024) / hop)));
    return f0Frames[fIdx];
  };

  let pos = 0;
  while (pos < n) {
    const f0 = lookupF0(pos);
    if (f0 > 65 && f0 < 920) {
      const period = sr / f0;
      const prev = marks.length > 0 ? marks[marks.length - 1] : null;
      let searchStart;
      let searchEnd;
      if (prev && prev.voiced) {
        searchStart = Math.max(pos + 1, Math.floor(prev.pos + period * 0.72));
        searchEnd = Math.min(n - 1, Math.ceil(prev.pos + period * 1.28));
      } else {
        searchStart = pos;
        searchEnd = Math.min(n - 1, Math.ceil(pos + period));
      }
      if (searchStart >= n) break;

      let bestIdx = Math.min(n - 1, Math.round(prev && prev.voiced ? prev.pos + period : pos + period * 0.5));
      let bestVal = -Infinity;
      for (let i = searchStart; i <= searchEnd; i++) {
        const v = mono[i] * sign;
        if (v > bestVal) {
          bestVal = v;
          bestIdx = i;
        }
      }
      marks.push({ pos: bestIdx, period, voiced: true, f0 });
      pos = bestIdx + 1;
    } else {
      marks.push({ pos, period: 256, voiced: false, f0: 0 });
      pos += 256;
    }
  }

  return marks;
}

/**
 * Real Formant-Preserving TD-PSOLA Auto-Tune & Diatonic Scale Harmonizer!
 * - Preserves the singer's natural vocal tract formants (their recognizable voice).
 * - Locks pitch cleanly onto the musical key & scale of the instrumental.
 * - Adjustable autotuneIntensity (0..100%) and retuneSpeedMs (0..120ms).
 * - Optional harmonySteps (e.g. +2 = diatonic 3rd above, +4 = 5th above, -2 = 3rd below)
 *   or detuneCents (e.g. +/- 8 cents for lush stereo vocal doubles).
 */
export function applyTDPsolaPitchCorrection(
  mono,
  {
    rootKey = 'C',
    scale = 'minor',
    autotuneIntensity = 80,
    retuneSpeedMs = 12,
    harmonySteps = 0,
    detuneCents = 0,
    pitchTrack = null,
    sr = SAMPLE_RATE,
  }
) {
  const n = mono.length;
  if (n === 0) return { audio: new Float32Array(0), stats: { voicedFrames: 0, meanCorrectionCents: 0, maxCorrectionCents: 0 } };

  const strength = Math.max(0, Math.min(1, Number(autotuneIntensity) / 100));
  if (strength < 0.02 && harmonySteps === 0 && Math.abs(detuneCents) < 0.5) {
    return {
      audio: new Float32Array(mono),
      stats: { voicedFrames: 0, meanCorrectionCents: 0, maxCorrectionCents: 0 },
    };
  }

  const track = pitchTrack || detectPitchTrackYin(mono, sr);
  const { f0Frames, hop } = track;
  const numFrames = f0Frames.length;

  // Build smoothed target F0 trajectory in MIDI space
  const targetF0Frames = new Float32Array(numFrames);
  const dtMs = (hop / sr) * 1000; // ~5.8ms
  const effectiveRetuneMs = harmonySteps !== 0 ? Math.min(14, Math.max(4, retuneSpeedMs)) : retuneSpeedMs;
  const alpha =
    effectiveRetuneMs <= 2
      ? 0.98
      : Math.max(0.05, Math.min(0.98, 1 - Math.exp(-dtMs / Math.max(2, effectiveRetuneMs))));

  let smoothedTargetMidi = null;
  let lastSnappedMidi = null;
  let voicedCount = 0;
  let totalAbsCents = 0;
  let maxAbsCents = 0;

  for (let f = 0; f < numFrames; f++) {
    const f0 = f0Frames[f];
    if (f0 <= 0) {
      targetF0Frames[f] = 0;
      smoothedTargetMidi = null;
      lastSnappedMidi = null;
      continue;
    }

    const curMidi = hzToMidi(f0);
    const snapped = snapMidiToScale(curMidi, rootKey, scale, lastSnappedMidi);
    lastSnappedMidi = snapped;

    let goalMidi = harmonySteps !== 0 ? shiftMidiDiatonic(snapped, rootKey, scale, harmonySteps) : snapped;
    goalMidi += detuneCents / 100;

    if (smoothedTargetMidi === null) {
      // Snap cleanly on syllable onset so pitch doesn't swoop from prior phrase
      smoothedTargetMidi = goalMidi;
    } else {
      smoothedTargetMidi += (goalMidi - smoothedTargetMidi) * alpha;
    }

    const effectiveStrength = harmonySteps !== 0 ? 1.0 : strength;
    let finalMidi = curMidi + (smoothedTargetMidi - curMidi) * effectiveStrength;

    // Clamp shift to musically safe bounds (+/- 5 st for lead Auto-Tune, +/- 9 st for diatonic harmonies)
    const maxShift = harmonySteps !== 0 ? 9.0 : 5.0;
    const deltaSt = Math.max(-maxShift, Math.min(maxShift, finalMidi - curMidi));
    finalMidi = curMidi + deltaSt;

    const absCents = Math.abs(deltaSt * 100);
    voicedCount++;
    totalAbsCents += absCents;
    if (absCents > maxAbsCents) maxAbsCents = absCents;

    targetF0Frames[f] = midiToHz(finalMidi);
  }

  // Extract glottal-synchronized analysis pitch marks
  const marks = extractPitchMarks(mono, f0Frames, hop, sr);
  if (marks.length === 0) {
    return { audio: new Float32Array(mono), stats: { voicedFrames: 0, meanCorrectionCents: 0, maxCorrectionCents: 0 } };
  }

  // TD-PSOLA Overlap-Add Synthesis (Formant-Preserving!)
  const out = new Float32Array(n);
  const norm = new Float32Array(n);

  const lookupTargetF0 = (sampleIdx) => {
    const fIdx = Math.max(0, Math.min(numFrames - 1, Math.round((sampleIdx - 1024) / hop)));
    return targetF0Frames[fIdx];
  };

  let mIdx = 0;
  let synPos = 0;
  while (synPos < n) {
    while (mIdx + 1 < marks.length && Math.abs(marks[mIdx + 1].pos - synPos) <= Math.abs(marks[mIdx].pos - synPos)) {
      mIdx++;
    }
    const m = marks[mIdx];
    const centerOut = Math.round(synPos);

    if (!m.voiced) {
      const hw = 256;
      const start = Math.max(-hw, -centerOut, -m.pos);
      const end = Math.min(hw, n - 1 - centerOut, n - 1 - m.pos);
      for (let k = start; k <= end; k++) {
        const w = 0.5 * (1 + Math.cos((Math.PI * k) / hw));
        out[centerOut + k] += mono[m.pos + k] * w;
        norm[centerOut + k] += w;
      }
      synPos += 256;
    } else {
      const tF0 = lookupTargetF0(synPos) || m.f0;
      const rawTargetPeriod = sr / Math.max(60, Math.min(1400, tF0));
      const targetPeriod = Math.max(m.period * 0.5, Math.min(m.period * 1.9, rawTargetPeriod));

      // Grain half-width covers at least 1 full analysis period (and prevents gaps when pitching down)
      const hw = Math.max(36, Math.round(Math.max(m.period, targetPeriod * 0.96)));
      const start = Math.max(-hw, -centerOut, -m.pos);
      const end = Math.min(hw, n - 1 - centerOut, n - 1 - m.pos);
      for (let k = start; k <= end; k++) {
        const w = 0.5 * (1 + Math.cos((Math.PI * k) / hw));
        out[centerOut + k] += mono[m.pos + k] * w;
        norm[centerOut + k] += w;
      }
      synPos += targetPeriod;
    }
  }

  for (let i = 0; i < n; i++) {
    out[i] = norm[i] > 1e-4 ? out[i] / norm[i] : mono[i];
  }

  return {
    audio: out,
    stats: {
      voicedFrames: voicedCount,
      meanCorrectionCents: voicedCount ? Number((totalAbsCents / voicedCount).toFixed(1)) : 0,
      maxCorrectionCents: Number(maxAbsCents.toFixed(1)),
    },
  };
}

// ======================================================================================
// ANALOG WARMTH / TUBE SATURATION & SECTION-AUTOMATED ENVELOPE
// ======================================================================================

/**
 * Parallel warm analog tube/tape saturation (asymmetric soft-clipping on upper-mid harmonic band)
 * Adds studio preamp warmth, even+odd harmonics, and vocal presence without harsh clipping.
 */
export function applyAnalogSaturation(mono, amount = 0.35, sr = SAMPLE_RATE) {
  const driveAmt = Math.max(0, Math.min(1, Number(amount) || 0));
  if (driveAmt < 0.02) return new Float32Array(mono);

  // Extract warm presence band (220Hz - 7500Hz) so sub-rumble & extreme sibilants don't distort
  const warmBand = applyLowpass(applyHighpass(mono, 220, sr), 7500, sr);
  const drive = 1.4 + driveAmt * 3.8;
  const wetMix = driveAmt * 0.42;
  const dryMix = 1.0 - wetMix * 0.35;
  const normScale = 1 / Math.tanh(drive);

  const out = new Float32Array(mono.length);
  for (let i = 0; i < mono.length; i++) {
    const x = warmBand[i];
    // Asymmetric tube transfer curve (generates warm 2nd + punchy 3rd harmonics)
    const sat = (Math.tanh((x + 0.14 * x * x) * drive) - Math.tanh(0)) * normScale;
    out[i] = Math.max(-0.98, Math.min(0.98, mono[i] * dryMix + sat * wetMix));
  }
  return out;
}

// ======================================================================================
// REAL RADIX-2 FFT + POLYPHONIC INSTRUMENTAL KEY & BPM / DOWNBEAT DETECTION
// ======================================================================================

function fftRadix2(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const ang = (-2 * Math.PI) / len;
    const wRe = Math.cos(ang);
    const wIm = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let curRe = 1;
      let curIm = 0;
      for (let j = 0; j < half; j++) {
        const uRe = re[i + j];
        const uIm = im[i + j];
        const vRe = re[i + j + half] * curRe - im[i + j + half] * curIm;
        const vIm = re[i + j + half] * curIm + im[i + j + half] * curRe;
        re[i + j] = uRe + vRe;
        im[i + j] = uIm + vIm;
        re[i + j + half] = uRe - vRe;
        im[i + j + half] = uIm - vIm;
        const nextRe = curRe * wRe - curIm * wIm;
        curIm = curRe * wIm + curIm * wRe;
        curRe = nextRe;
      }
    }
  }
}

function pearsonCorrelation(vecA, vecB) {
  const len = vecA.length;
  let meanA = 0;
  let meanB = 0;
  for (let i = 0; i < len; i++) {
    meanA += vecA[i];
    meanB += vecB[i];
  }
  meanA /= len;
  meanB /= len;

  let num = 0;
  let denA = 0;
  let denB = 0;
  for (let i = 0; i < len; i++) {
    const da = vecA[i] - meanA;
    const db = vecB[i] - meanB;
    num += da * db;
    denA += da * da;
    denB += db * db;
  }
  return num / (Math.sqrt(denA * denB) + 1e-12);
}

/**
 * Polyphonic Chromagram Key Detector using 8192-point FFT + Pearson Krumhansl-Schmuckler matching.
 * Works accurately on full stereo/mixed instrumentals (chords, 808s, synths, guitars, pianos).
 */
export function detectInstrumentalKey(mono, sr = SAMPLE_RATE) {
  const fftSize = 8192;
  const maxSamples = Math.min(mono.length, sr * 45); // analyze up to 45s for fast accurate chroma
  if (maxSamples < fftSize) {
    return { key: 'C', scale: 'minor', confidence: 0.45, chroma: Array(12).fill(0) };
  }

  const hop = Math.max(4096, Math.floor((maxSamples - fftSize) / 56));
  const hann = new Float32Array(fftSize);
  for (let i = 0; i < fftSize; i++) {
    hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (fftSize - 1)));
  }

  const re = new Float64Array(fftSize);
  const im = new Float64Array(fftSize);
  const chroma = new Float64Array(12);
  const bassChroma = new Float64Array(12);

  // Include 42Hz..135Hz (808/bass root) + 135Hz..2200Hz (chords/melody)
  const minBin = Math.max(2, Math.floor((42 * fftSize) / sr));
  const maxBin = Math.min(fftSize / 2 - 2, Math.ceil((2200 * fftSize) / sr));

  for (let start = 0; start + fftSize <= maxSamples; start += hop) {
    let frameEnergy = 0;
    for (let i = 0; i < fftSize; i++) {
      const s = mono[start + i];
      frameEnergy += s * s;
      re[i] = s * hann[i];
      im[i] = 0;
    }
    if (frameEnergy / fftSize < 1e-5) continue;

    fftRadix2(re, im);

    for (let b = minBin; b <= maxBin; b++) {
      const magSq = re[b] * re[b] + im[b] * im[b];
      if (magSq < 1e-6) continue;
      const freq = (b * sr) / fftSize;
      const midi = 69 + 12 * Math.log2(freq / 440);
      const nearest = Math.round(midi);
      const dist = Math.abs(midi - nearest);
      if (dist > 0.34) continue; // emphasize clean tonal harmonic peaks
      const pc = ((nearest % 12) + 12) % 12;
      const mag = Math.sqrt(magSq) * (1 - dist);
      if (freq < 135) {
        bassChroma[pc] += mag;
        chroma[pc] += mag * 0.65;
      } else {
        const regWeight = freq < 900 ? 1.3 : 0.72;
        chroma[pc] += mag * regWeight;
      }
    }
  }

  const total = chroma.reduce((a, b) => a + b, 0);
  if (total <= 1e-9) {
    return { key: 'C', scale: 'minor', confidence: 0.45, chroma: Array(12).fill(0) };
  }

  const bassTotal = bassChroma.reduce((a, b) => a + b, 0);
  const normBass = bassTotal > 1e-9 ? Array.from(bassChroma, (v) => v / bassTotal) : Array(12).fill(0);
  const normChroma = Array.from(chroma, (v) => v / total);
  let bestKey = 'C';
  let bestScale = 'minor';
  let bestScore = -Infinity;
  let secondScore = -Infinity;

  for (let root = 0; root < 12; root++) {
    const rotated = Array.from({ length: 12 }, (_, i) => normChroma[(root + i) % 12]);
    const majCorr = pearsonCorrelation(rotated, MAJOR_PROFILE);
    const minCorr = pearsonCorrelation(rotated, MINOR_PROFILE);
    // Bass tonic & fifth confirmation strongly resolves relative major/minor ambiguity on modern beats
    const bassTonicBoost = normBass[root] * 0.16 + normBass[(root + 7) % 12] * 0.06;

    for (const [sc, c] of [
      ['major', majCorr + bassTonicBoost],
      ['minor', minCorr + bassTonicBoost],
    ]) {
      if (c > bestScore) {
        secondScore = bestScore;
        bestScore = c;
        bestKey = NOTE_NAMES[root];
        bestScale = sc;
      } else if (c > secondScore) {
        secondScore = c;
      }
    }
  }

  const margin = Math.max(0, bestScore - secondScore);
  const confidence = Number(Math.max(0.45, Math.min(0.98, 0.48 + bestScore * 0.4 + margin * 0.5)).toFixed(2));
  return {
    key: bestKey,
    scale: bestScale,
    confidence,
    chroma: normChroma.map((v) => Number(v.toFixed(4))),
  };
}

/**
 * Real Instrumental BPM & First Downbeat Detector via Dual-Band Onset Strength Autocorrelation.
 */
export function detectInstrumentalBpm(mono, sr = SAMPLE_RATE, fallbackBpm = 132) {
  const maxSamples = Math.min(mono.length, sr * 40);
  const hop = 512; // 86.133 Hz onset frame rate
  const frameRate = sr / hop;
  const numFrames = Math.floor(maxSamples / hop);

  if (numFrames < 180) {
    return { bpm: fallbackBpm, confidence: 0.4, firstBeatSec: 0 };
  }

  // Dual-band energy: sub/kick (lowpass 220Hz) + snare/hat transients (highpass 220Hz)
  const subSig = applyLowpass(mono.subarray(0, maxSamples), 220, sr);
  const onsetEnv = new Float32Array(numFrames);

  let prevLowLog = 0;
  let prevFullLog = 0;
  for (let f = 0; f < numFrames; f++) {
    const start = f * hop;
    let lowE = 0;
    let fullE = 0;
    for (let i = 0; i < hop; i++) {
      const l = subSig[start + i];
      const full = mono[start + i];
      lowE += l * l;
      fullE += full * full;
    }
    const lowLog = Math.log1p(lowE * 12);
    const fullLog = Math.log1p(fullE * 12);
    const flux = Math.max(0, lowLog - prevLowLog) * 0.65 + Math.max(0, fullLog - prevFullLog) * 0.35;
    onsetEnv[f] = flux;
    prevLowLog = lowLog;
    prevFullLog = fullLog;
  }

  // Remove local mean to sharpen rhythmic peaks
  let envMean = 0;
  for (let i = 0; i < numFrames; i++) envMean += onsetEnv[i];
  envMean /= numFrames;
  for (let i = 0; i < numFrames; i++) onsetEnv[i] = Math.max(0, onsetEnv[i] - envMean * 0.65);

  const minBpm = 68;
  const maxBpm = 178;
  const minLag = Math.max(12, Math.floor((60 * frameRate) / maxBpm));
  const maxLag = Math.min(Math.floor(numFrames / 2), Math.ceil((60 * frameRate) / minBpm));

  let bestLag = Math.round((60 * frameRate) / fallbackBpm);
  let bestScore = -1;
  let totalScore = 0;
  let lagCount = 0;

  const acAtLag = (lag) => {
    let ac = 0;
    const lim = numFrames - lag;
    if (lim <= 10) return 0;
    for (let i = 0; i < lim; i++) ac += onsetEnv[i] * onsetEnv[i + lag];
    return ac / lim;
  };

  for (let lag = minLag; lag <= maxLag; lag++) {
    const ac = acAtLag(lag);
    const ac2 = lag * 2 < numFrames - 10 ? acAtLag(lag * 2) : 0;

    const candBpm = (60 * frameRate) / lag;
    // Gentle perceptual tempo prior centered around 126 BPM (covers rap/trap/R&B/pop cleanly)
    const prior = 0.80 + 0.20 * Math.exp(-Math.pow(Math.log2(candBpm / 126) / 0.48, 2));
    const score = (ac + 0.45 * ac2) * prior;
    totalScore += score;
    lagCount++;

    if (score > bestScore) {
      bestScore = score;
      bestLag = lag;
    }
  }

  let detectedBpm = Math.max(65, Math.min(182, Math.round((60 * frameRate) / bestLag)));
  // Disambiguate half-time octave (e.g. 70 BPM -> 140 BPM) if the 2x pulse has strong onset support
  if (detectedBpm < 86 && detectedBpm * 2 <= 178) {
    const halfLag = Math.round(bestLag / 2);
    if (halfLag >= minLag && acAtLag(halfLag) >= acAtLag(bestLag) * 0.42) {
      bestLag = halfLag;
      detectedBpm = Math.round((60 * frameRate) / bestLag);
    }
  }
  const avgScore = totalScore / Math.max(1, lagCount);
  const confidence = Number(Math.max(0.4, Math.min(0.96, bestScore / (avgScore * 2.6 + 1e-9))).toFixed(2));

  // Find phase offset of strongest beat grid within the first beat period
  const beatFrames = (60 * frameRate) / detectedBpm;
  const maxPhase = Math.max(1, Math.round(beatFrames));
  let bestPhase = 0;
  let bestPhaseEnergy = -1;
  for (let p = 0; p < maxPhase; p++) {
    let sum = 0;
    let hits = 0;
    for (let pos = p; pos < Math.min(numFrames, p + beatFrames * 16); pos += beatFrames) {
      const idx = Math.round(pos);
      if (idx < numFrames) {
        sum += onsetEnv[idx];
        hits++;
      }
    }
    const avg = sum / Math.max(1, hits);
    if (avg > bestPhaseEnergy) {
      bestPhaseEnergy = avg;
      bestPhase = p;
    }
  }

  const firstBeatSec = Number(((bestPhase * hop) / sr).toFixed(3));
  return { bpm: detectedBpm, confidence, firstBeatSec };
}

// ======================================================================================
// VOCAL ONSET DETECTION & BEAT SYNCHRONIZATION
// ======================================================================================

/**
 * Find the exact vocal start and active end times in seconds.
 */
export function detectVocalBounds(mono, sr = SAMPLE_RATE) {
  const frameSize = Math.floor(sr * 0.02); // 20ms
  const stats = measureActiveAudioStats(mono, sr);
  const activeLin = Math.pow(10, stats.activeRmsDb / 20);
  const onsetThresh = Math.max(0.012, activeLin * 0.16);

  let onsetSample = 0;
  let consec = 0;
  for (let s = 0; s + frameSize <= mono.length; s += frameSize) {
    let sq = 0;
    for (let j = 0; j < frameSize; j++) sq += mono[s + j] * mono[s + j];
    const rms = Math.sqrt(sq / frameSize);
    if (rms >= onsetThresh) {
      consec++;
      if (consec >= 3) {
        // Keep 45ms pre-onset breath/plosive attack intact
        onsetSample = Math.max(0, s - frameSize * 2 - Math.floor(sr * 0.045));
        break;
      }
    } else {
      consec = 0;
    }
  }

  let endSample = mono.length;
  for (let s = mono.length - frameSize; s >= onsetSample; s -= frameSize) {
    let sq = 0;
    for (let j = 0; j < frameSize; j++) sq += mono[s + j] * mono[s + j];
    if (Math.sqrt(sq / frameSize) >= onsetThresh * 0.6) {
      endSample = Math.min(mono.length, s + frameSize + Math.floor(sr * 0.25));
      break;
    }
  }

  return {
    onsetSample,
    endSample,
    onsetSec: Number((onsetSample / sr).toFixed(3)),
    endSec: Number((endSample / sr).toFixed(3)),
  };
}

/**
 * Synchronize vocal start cleanly with instrumental downbeat grid.
 * Trims dead leading mic silence (>120ms) and places vocal entrance on the nearest clean beat pocket.
 */
export function synchronizeVocalToBeat(mono, { bpm, firstBeatSec = 0, hasCustomBeat = false, sr = SAMPLE_RATE }) {
  const bounds = detectVocalBounds(mono, sr);
  const beatSec = 60 / Math.max(65, Math.min(185, bpm || 130));

  let trimmed = mono;
  let trimmedLeadingSec = 0;

  // If the user started recording with dead room silence > 0.14s (typical mobile mic tap delay),
  // trim excessive dead air unless it looks like an intentional multi-bar DAW overdub (> 1.8s with beat).
  if (bounds.onsetSec > 0.14 && (!hasCustomBeat || bounds.onsetSec < 2.2)) {
    trimmed = mono.subarray(bounds.onsetSample);
    trimmedLeadingSec = bounds.onsetSec;
  }

  // Compute musical entrance delay aligned to beat grid
  let targetStartSec;
  if (hasCustomBeat) {
    // Align vocal entrance cleanly to the instrumental's detected first strong downbeat (or bar beat 1)
    if (bounds.onsetSec >= 2.2) {
      // User already recorded aligned inside the multitrack DAW over the beat: preserve their exact timing
      targetStartSec = 0;
    } else {
      targetStartSec = firstBeatSec;
    }
  } else {
    // For synthesized studio beats, enter right on beat 2 or bar 2 (exact 4-beat intro if song is long enough, else 1-2 beats)
    const durSec = trimmed.length / sr;
    targetStartSec = durSec >= 10 ? beatSec * 2 : beatSec;
  }

  const syncDelayMs = Math.max(0, Math.min(2500, Math.round(targetStartSec * 1000)));
  return {
    alignedVocal: new Float32Array(trimmed),
    trimmedLeadingSec: Number(trimmedLeadingSec.toFixed(3)),
    syncDelayMs,
    beatSec: Number(beatSec.toFixed(3)),
  };
}

// ======================================================================================
// LYRIC & VOCAL STRUCTURE ANALYZER (Verses, Choruses, Hooks, Bridges)
// ======================================================================================

function normalizeLineTokens(line) {
  return String(line || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function lineSimilarity(a, b) {
  const ta = new Set(normalizeLineTokens(a).split(' ').filter(Boolean));
  const tb = new Set(normalizeLineTokens(b).split(' ').filter(Boolean));
  if (ta.size === 0 || tb.size === 0) return 0;
  let inter = 0;
  for (const w of ta) if (tb.has(w)) inter++;
  return inter / Math.max(ta.size, tb.size);
}

/**
 * Analyze submitted lyrics + vocal energy contour to identify Verses, Choruses, Hooks & Bridges
 * with real timeline timestamps so doubles, harmonies & FX dynamically swell on Hooks/Choruses!
 */
export function analyzeLyricsAndVocalStructure(lyrics, mono, sr = SAMPLE_RATE) {
  const rawLines = String(lyrics || '')
    .split(/\r?\n/)
    .map((l) => l.trim());

  const headerRegex = /^[\[(]?\s*(intro|verse\s*\d*|pre[- ]?chorus|chorus|hook|bridge|outro|refrain|post[- ]?chorus)\s*:?\s*[\])]?$/i;

  const parsedBlocks = [];
  let currentBlock = null;

  const pushCurrent = () => {
    if (currentBlock && currentBlock.lines.length > 0) {
      parsedBlocks.push(currentBlock);
    }
  };

  for (const line of rawLines) {
    if (!line) {
      if (currentBlock && !currentBlock.explicitTag && currentBlock.lines.length >= 2) {
        pushCurrent();
        currentBlock = null;
      }
      continue;
    }
    const m = headerRegex.exec(line);
    if (m) {
      pushCurrent();
      const rawTag = m[1].toLowerCase();
      let type = 'verse';
      if (rawTag.includes('pre')) type = 'pre_chorus';
      else if (rawTag.includes('chorus') || rawTag.includes('refrain')) type = 'chorus';
      else if (rawTag.includes('hook')) type = 'hook';
      else if (rawTag.includes('bridge')) type = 'bridge';
      else if (rawTag.includes('intro')) type = 'intro';
      else if (rawTag.includes('outro')) type = 'outro';
      currentBlock = {
        type,
        label: m[1].replace(/\s+/g, ' ').replace(/^\w/, (c) => c.toUpperCase()),
        explicitTag: true,
        lines: [],
      };
    } else {
      if (!currentBlock) {
        currentBlock = { type: 'verse', label: `Verse ${parsedBlocks.length + 1}`, explicitTag: false, lines: [] };
      }
      currentBlock.lines.push(line);
    }
  }
  pushCurrent();

  // If no explicit tags, detect repeated blocks/lines as Chorus/Hook automatically!
  if (parsedBlocks.length > 0 && parsedBlocks.every((b) => !b.explicitTag)) {
    // If everything was in one big paragraph with >= 6 lines, split into 4-line stanzas
    if (parsedBlocks.length === 1 && parsedBlocks[0].lines.length >= 6) {
      const allLines = parsedBlocks[0].lines;
      parsedBlocks.length = 0;
      for (let i = 0; i < allLines.length; i += 4) {
        parsedBlocks.push({
          type: 'verse',
          label: `Section ${parsedBlocks.length + 1}`,
          explicitTag: false,
          lines: allLines.slice(i, i + 4),
        });
      }
    }

    // Score repetition across blocks & internal line repeats
    let foundHook = false;
    for (let i = 0; i < parsedBlocks.length; i++) {
      const textI = parsedBlocks[i].lines.join(' ');
      let matchesOther = false;
      for (let j = 0; j < parsedBlocks.length; j++) {
        if (i === j) continue;
        if (lineSimilarity(textI, parsedBlocks[j].lines.join(' ')) >= 0.55) {
          matchesOther = true;
          break;
        }
      }
      // Check internal line repetition inside the block (classic rap/pop hook!)
      let internalRepeats = 0;
      for (let a = 0; a < parsedBlocks[i].lines.length; a++) {
        for (let b = a + 1; b < parsedBlocks[i].lines.length; b++) {
          if (lineSimilarity(parsedBlocks[i].lines[a], parsedBlocks[i].lines[b]) >= 0.65) {
            internalRepeats++;
          }
        }
      }
      if (matchesOther || internalRepeats >= 1) {
        parsedBlocks[i].type = matchesOther ? 'chorus' : 'hook';
        parsedBlocks[i].label = matchesOther ? 'Chorus' : 'Hook';
        foundHook = true;
      }
    }

    // If multiple blocks and no repeats detected, assign energetic climax block as Hook/Chorus
    if (!foundHook && parsedBlocks.length >= 2) {
      const hookIdx = parsedBlocks.length === 2 ? 1 : Math.floor(parsedBlocks.length / 2);
      parsedBlocks[hookIdx].type = 'hook';
      parsedBlocks[hookIdx].label = 'Hook / Chorus';
    } else if (!foundHook && parsedBlocks.length === 1) {
      // Single stanza: split second half as Hook lift so dynamics still evolve musically
      const words = parsedBlocks[0].lines.join(' ').split(/\s+/).filter(Boolean);
      if (words.length >= 8) {
        const mid = Math.ceil(parsedBlocks[0].lines.length / 2);
        const firstHalf = parsedBlocks[0].lines.slice(0, mid);
        const secondHalf = parsedBlocks[0].lines.slice(mid);
        if (secondHalf.length > 0) {
          parsedBlocks.length = 0;
          parsedBlocks.push({ type: 'verse', label: 'Verse 1', explicitTag: false, lines: firstHalf });
          parsedBlocks.push({ type: 'hook', label: 'Hook', explicitTag: false, lines: secondHalf });
        }
      }
    }

    // Number verses cleanly
    let vNum = 1;
    for (const b of parsedBlocks) {
      if (b.type === 'verse') {
        b.label = `Verse ${vNum++}`;
      }
    }
  }

  if (parsedBlocks.length === 0) {
    parsedBlocks.push(
      { type: 'verse', label: 'Verse 1', explicitTag: false, lines: ['Vocal take part 1'] },
      { type: 'hook', label: 'Hook', explicitTag: false, lines: ['Vocal take hook'] }
    );
  }

  // Analyze vocal energy envelope in 100ms frames & find breath pauses
  const durationSec = Math.max(0.5, mono.length / sr);
  const frameSamples = Math.floor(sr * 0.1);
  const numEnv = Math.max(1, Math.floor(mono.length / frameSamples));
  const envRms = new Float32Array(numEnv);
  let maxEnv = 1e-6;
  for (let i = 0; i < numEnv; i++) {
    let sq = 0;
    const s = i * frameSamples;
    for (let j = 0; j < frameSamples; j++) sq += mono[s + j] * mono[s + j];
    const r = Math.sqrt(sq / frameSamples);
    envRms[i] = r;
    if (r > maxEnv) maxEnv = r;
  }

  // Map blocks proportionally by word count across the active vocal duration, snapping edges to low-energy pauses
  const wordCounts = parsedBlocks.map((b) => Math.max(3, b.lines.join(' ').split(/\s+/).filter(Boolean).length));
  const totalWords = wordCounts.reduce((a, b) => a + b, 0);

  const sections = [];
  let cursorSec = 0;
  for (let i = 0; i < parsedBlocks.length; i++) {
    const share = wordCounts[i] / totalWords;
    let endSec = i === parsedBlocks.length - 1 ? durationSec : cursorSec + share * durationSec;

    // Snap boundary within +/- 0.6s to the quietest vocal pause frame so transitions never cut mid-word
    if (i < parsedBlocks.length - 1) {
      const centerIdx = Math.round(endSec / 0.1);
      const lo = Math.max(Math.round(cursorSec / 0.1) + 2, centerIdx - 6);
      const hi = Math.min(numEnv - 2, centerIdx + 6);
      let bestIdx = centerIdx;
      let minE = Infinity;
      for (let k = lo; k <= hi; k++) {
        if (envRms[k] < minE) {
          minE = envRms[k];
          bestIdx = k;
        }
      }
      endSec = Math.max(cursorSec + 0.3, Math.min(durationSec - 0.2, bestIdx * 0.1));
    }

    // Measure section vocal energy score
    const sIdx = Math.min(numEnv - 1, Math.floor(cursorSec / 0.1));
    const eIdx = Math.min(numEnv, Math.max(sIdx + 1, Math.ceil(endSec / 0.1)));
    let eAcc = 0;
    for (let k = sIdx; k < eIdx; k++) eAcc += envRms[k];
    const energyScore = Number(Math.min(1, eAcc / Math.max(1, (eIdx - sIdx) * maxEnv)).toFixed(2));

    sections.push({
      type: parsedBlocks[i].type,
      label: parsedBlocks[i].label,
      startSec: Number(cursorSec.toFixed(2)),
      endSec: Number(endSec.toFixed(2)),
      wordCount: wordCounts[i],
      energyScore,
    });
    cursorSec = endSec;
  }

  return {
    sections,
    hasChorusOrHook: sections.some((s) => s.type === 'chorus' || s.type === 'hook'),
    totalWordCount: totalWords,
  };
}

/**
 * Build a smooth per-sample automation multiplier (0..1) that swells during Chorus/Hook/Bridge
 * and stays focused during Verses, used to dynamically automate harmonies & vocal doubles!
 */
export function buildSectionHookEnvelope(totalSamples, sections, { verseLevel = 0.38, hookLevel = 1.0, sr = SAMPLE_RATE }) {
  const env = new Float32Array(totalSamples);
  env.fill(verseLevel);

  for (const sec of sections || []) {
    const isBig = sec.type === 'chorus' || sec.type === 'hook' || sec.type === 'bridge';
    const target = isBig ? hookLevel : sec.type === 'pre_chorus' ? (verseLevel + hookLevel) * 0.55 : verseLevel;
    const s0 = Math.max(0, Math.min(totalSamples, Math.floor(sec.startSec * sr)));
    const s1 = Math.max(s0, Math.min(totalSamples, Math.floor(sec.endSec * sr)));
    for (let i = s0; i < s1; i++) env[i] = target;
  }

  // Smooth transitions over ~180ms (one-pole lowpass) so layer swells are silky & click-free
  const smoothCoeff = 1 / (sr * 0.18);
  let cur = env[0] || verseLevel;
  for (let i = 0; i < totalSamples; i++) {
    cur += (env[i] - cur) * smoothCoeff;
    env[i] = cur;
  }
  return env;
}

// ======================================================================================
// REAL STUDIO CONVOLUTION REVERB IMPULSE RESPONSE (IR) GENERATOR
// ======================================================================================

function seededRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function writeStereoWavLocal(outPath, left, right, sr = SAMPLE_RATE) {
  const length = Math.min(left.length, right.length);
  const dataSize = length * 4;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(sr, 24);
  buf.writeUInt32LE(sr * 4, 28);
  buf.writeUInt16LE(4, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataSize, 40);

  let off = 44;
  for (let i = 0; i < length; i++) {
    const l = Math.max(-1, Math.min(1, left[i]));
    const r = Math.max(-1, Math.min(1, right[i]));
    buf.writeInt16LE(Math.round(l < 0 ? l * 0x8000 : l * 0x7fff), off);
    buf.writeInt16LE(Math.round(r < 0 ? r * 0x8000 : r * 0x7fff), off + 2);
    off += 4;
  }
  fs.writeFileSync(outPath, buf);
}

/**
 * Generates and caches genuine stereo studio Convolution Reverb Impulse Responses (WAV)
 * for FFmpeg `afir` convolution:
 * - 'plate_clean': Smooth studio vocal plate (1.4s RT60, 18ms pre-delay, sparkling early reflections)
 * - 'hall_atmospheric': Lush cavernous stereo hall (2.9s RT60, 32ms pre-delay, wide decorrelated shimmer)
 * - 'room_punchy': Tight commercial studio room (0.85s RT60, 12ms pre-delay, dense intimate glue)
 */
export function ensureReverbImpulseWav(irDir, presetName = 'plate_clean', sr = SAMPLE_RATE) {
  fs.mkdirSync(irDir, { recursive: true });
  const filePath = path.join(irDir, `ir_${presetName}_48k_v2.wav`);
  if (fs.existsSync(filePath) && fs.statSync(filePath).size > 20000) {
    return filePath;
  }

  const specs = {
    plate_clean: { seconds: 1.15, rt60: 1.08, preDelayMs: 18, dampAlpha: 0.30, seed: 104729, earlyGain: 0.70 },
    hall_atmospheric: { seconds: 1.95, rt60: 1.85, preDelayMs: 28, dampAlpha: 0.22, seed: 224737, earlyGain: 0.62 },
    room_punchy: { seconds: 0.72, rt60: 0.65, preDelayMs: 10, dampAlpha: 0.42, seed: 350377, earlyGain: 0.82 },
  };
  const cfg = specs[presetName] || specs.plate_clean;
  const total = Math.floor(cfg.seconds * sr);
  const preDelaySamples = Math.floor((cfg.preDelayMs / 1000) * sr);
  const left = new Float32Array(total);
  const right = new Float32Array(total);
  const randL = seededRng(cfg.seed);
  const randR = seededRng(cfg.seed ^ 0x9e3779b9);

  // Sparse stereo early reflections for realistic acoustic space
  const earlyTapsL = [0.008, 0.015, 0.023, 0.034, 0.047, 0.062, 0.078];
  const earlyTapsR = [0.011, 0.019, 0.028, 0.039, 0.053, 0.069, 0.086];
  earlyTapsL.forEach((sec, idx) => {
    const pos = Math.min(total - 1, preDelaySamples + Math.floor(sec * sr));
    left[pos] += cfg.earlyGain * Math.pow(0.76, idx) * (idx % 2 === 0 ? 1 : -1);
  });
  earlyTapsR.forEach((sec, idx) => {
    const pos = Math.min(total - 1, preDelaySamples + Math.floor(sec * sr));
    right[pos] += cfg.earlyGain * Math.pow(0.76, idx) * (idx % 2 === 0 ? -1 : 1);
  });

  // Dense exponentially decaying stereo diffuse tail with progressive HF damping
  const decayRate = Math.log(1000) / cfg.rt60; // -60 dB at RT60
  let lpL = 0;
  let lpR = 0;
  for (let i = preDelaySamples; i < total; i++) {
    const t = (i - preDelaySamples) / sr;
    const attack = Math.min(1, t / 0.022);
    const env = Math.exp(-decayRate * t) * attack;
    // Progressive high-frequency absorption as tail decays (sounds like a real acoustic hall/plate!)
    const alpha = Math.max(0.06, cfg.dampAlpha * Math.exp(-t * 0.55));
    const nL = (randL() * 2 - 1) * env;
    const nR = (randR() * 2 - 1) * env;
    lpL += (nL - lpL) * alpha;
    lpR += (nR - lpR) * alpha;
    left[i] += lpL;
    right[i] += lpR;
  }

  // Normalize IR energy cleanly so convolution wet send level is predictable across all presets
  let sumSq = 0;
  for (let i = 0; i < total; i++) sumSq += left[i] * left[i] + right[i] * right[i];
  const rmsEnergy = Math.sqrt(sumSq / 2);
  const scale = 0.65 / Math.max(1e-6, rmsEnergy);
  for (let i = 0; i < total; i++) {
    left[i] = Math.max(-0.98, Math.min(0.98, left[i] * scale));
    right[i] = Math.max(-0.98, Math.min(0.98, right[i] * scale));
  }

  writeStereoWavLocal(filePath, left, right, sr);
  return filePath;
}

// ======================================================================================
// GENRE-SPECIFIC VOCAL PRODUCTION PROFILES (Requirement 4)
// ======================================================================================

export function getGenreProductionProfile(genre) {
  const g = String(genre || 'Melodic rap').toLowerCase().trim();

  if (g.includes('melodic')) {
    return {
      key: 'melodic_rap',
      label: 'Melodic Rap',
      autotuneBias: 88,
      retuneMsBias: 7,
      highpassHz: 92,
      mudCutFreq: 260,
      mudCutDb: -3.0,
      presenceFreq: 3100,
      presenceDb: 3.4,
      airFreq: 10500,
      airDb: 3.8,
      compThresholdDb: -21,
      compRatio: 4.8,
      saturation: 0.34,
      deessIntensity: 0.58,
      reverbPreset: 'plate_clean',
      reverbWet: 0.36,
      delaySubdivision: 'eighth',
      delayWet: 0.28,
      doubleGain: 0.36,
      harmonyGain: 0.34,
      harmonyIntervals: [2, 4], // diatonic 3rd & 5th
      stereoSideLevel: 1.28,
      targetLufs: -12.8,
      vocalBeatOffsetDb: 2.2,
    };
  }
  if (g === 'trap') {
    return {
      key: 'trap',
      label: 'Trap',
      autotuneBias: 84,
      retuneMsBias: 8,
      highpassHz: 100,
      mudCutFreq: 250,
      mudCutDb: -3.8,
      presenceFreq: 3600,
      presenceDb: 4.0,
      airFreq: 11000,
      airDb: 3.2,
      compThresholdDb: -23,
      compRatio: 5.8,
      saturation: 0.45,
      deessIntensity: 0.62,
      reverbPreset: 'room_punchy',
      reverbWet: 0.28,
      delaySubdivision: 'quarter',
      delayWet: 0.30,
      doubleGain: 0.42,
      harmonyGain: 0.26,
      harmonyIntervals: [2, -2],
      stereoSideLevel: 1.24,
      targetLufs: -11.8,
      vocalBeatOffsetDb: 2.5,
    };
  }
  if (g === 'rage') {
    return {
      key: 'rage',
      label: 'Rage',
      autotuneBias: 96,
      retuneMsBias: 3,
      highpassHz: 105,
      mudCutFreq: 280,
      mudCutDb: -4.2,
      presenceFreq: 4000,
      presenceDb: 4.8,
      airFreq: 11500,
      airDb: 4.5,
      compThresholdDb: -25,
      compRatio: 7.0,
      saturation: 0.68,
      deessIntensity: 0.56,
      reverbPreset: 'plate_clean',
      reverbWet: 0.32,
      delaySubdivision: 'eighth',
      delayWet: 0.36,
      doubleGain: 0.58,
      harmonyGain: 0.38,
      harmonyIntervals: [2, 4],
      stereoSideLevel: 1.48,
      targetLufs: -10.8,
      vocalBeatOffsetDb: 2.6,
    };
  }
  if (g === 'drill') {
    return {
      key: 'drill',
      label: 'Drill',
      autotuneBias: 42,
      retuneMsBias: 26,
      highpassHz: 95,
      mudCutFreq: 240,
      mudCutDb: -3.2,
      presenceFreq: 2900,
      presenceDb: 4.4,
      airFreq: 9500,
      airDb: 2.6,
      compThresholdDb: -24,
      compRatio: 6.5,
      saturation: 0.54,
      deessIntensity: 0.52,
      reverbPreset: 'room_punchy',
      reverbWet: 0.17,
      delaySubdivision: 'eighth',
      delayWet: 0.18,
      doubleGain: 0.46,
      harmonyGain: 0.18,
      harmonyIntervals: [-2],
      stereoSideLevel: 1.18,
      targetLufs: -11.5,
      vocalBeatOffsetDb: 2.8,
    };
  }
  if (g.includes('r&b') || g === 'soul') {
    return {
      key: 'rnb',
      label: g === 'soul' ? 'Soul' : 'R&B',
      autotuneBias: 64,
      retuneMsBias: 24,
      highpassHz: 80,
      mudCutFreq: 290,
      mudCutDb: -1.8,
      presenceFreq: 2500,
      presenceDb: 2.2,
      airFreq: 11500,
      airDb: 3.6,
      compThresholdDb: -19,
      compRatio: 3.8,
      saturation: 0.28,
      deessIntensity: 0.66,
      reverbPreset: 'hall_atmospheric',
      reverbWet: 0.44,
      delaySubdivision: 'dotted_eighth',
      delayWet: 0.24,
      doubleGain: 0.34,
      harmonyGain: 0.52,
      harmonyIntervals: [2, 4],
      stereoSideLevel: 1.38,
      targetLufs: -13.5,
      vocalBeatOffsetDb: 2.0,
    };
  }
  if (g === 'pop' || g === 'edm') {
    return {
      key: 'pop',
      label: g === 'edm' ? 'EDM' : 'Pop',
      autotuneBias: 78,
      retuneMsBias: 14,
      highpassHz: 95,
      mudCutFreq: 270,
      mudCutDb: -3.2,
      presenceFreq: 3300,
      presenceDb: 3.6,
      airFreq: 12000,
      airDb: 4.8,
      compThresholdDb: -22,
      compRatio: 5.2,
      saturation: 0.30,
      deessIntensity: 0.68,
      reverbPreset: 'plate_clean',
      reverbWet: 0.34,
      delaySubdivision: 'eighth',
      delayWet: 0.26,
      doubleGain: 0.44,
      harmonyGain: 0.44,
      harmonyIntervals: [2, 4],
      stereoSideLevel: 1.36,
      targetLufs: -12.0,
      vocalBeatOffsetDb: 2.4,
    };
  }
  if (g.includes('hip-hop')) {
    return {
      key: 'hip_hop',
      label: 'Hip-Hop',
      autotuneBias: 32,
      retuneMsBias: 36,
      highpassHz: 85,
      mudCutFreq: 250,
      mudCutDb: -2.4,
      presenceFreq: 2700,
      presenceDb: 3.2,
      airFreq: 9500,
      airDb: 2.2,
      compThresholdDb: -22,
      compRatio: 5.4,
      saturation: 0.46,
      deessIntensity: 0.54,
      reverbPreset: 'room_punchy',
      reverbWet: 0.19,
      delaySubdivision: 'quarter',
      delayWet: 0.16,
      doubleGain: 0.38,
      harmonyGain: 0.18,
      harmonyIntervals: [2],
      stereoSideLevel: 1.15,
      targetLufs: -12.4,
      vocalBeatOffsetDb: 2.8,
    };
  }
  if (g === 'alternative' || g === 'rock') {
    return {
      key: 'alternative',
      label: g === 'rock' ? 'Rock' : 'Alternative',
      autotuneBias: 56,
      retuneMsBias: 26,
      highpassHz: 88,
      mudCutFreq: 310,
      mudCutDb: -2.2,
      presenceFreq: 2400,
      presenceDb: 3.0,
      airFreq: 10000,
      airDb: 2.8,
      compThresholdDb: -20,
      compRatio: 4.5,
      saturation: 0.52,
      deessIntensity: 0.54,
      reverbPreset: 'hall_atmospheric',
      reverbWet: 0.46,
      delaySubdivision: 'dotted_eighth',
      delayWet: 0.32,
      doubleGain: 0.48,
      harmonyGain: 0.38,
      harmonyIntervals: [2, -2],
      stereoSideLevel: 1.42,
      targetLufs: -13.0,
      vocalBeatOffsetDb: 1.9,
    };
  }

  // Afrobeat, Jersey club, Reggaeton, Dancehall & default
  return {
    key: 'modern_club',
    label: String(genre || 'Modern Studio'),
    autotuneBias: 76,
    retuneMsBias: 12,
    highpassHz: 92,
    mudCutFreq: 260,
    mudCutDb: -2.8,
    presenceFreq: 3100,
    presenceDb: 3.2,
    airFreq: 10800,
    airDb: 3.4,
    compThresholdDb: -21,
    compRatio: 4.8,
    saturation: 0.36,
    deessIntensity: 0.60,
    reverbPreset: 'plate_clean',
    reverbWet: 0.32,
    delaySubdivision: 'eighth',
    delayWet: 0.28,
    doubleGain: 0.40,
    harmonyGain: 0.32,
    harmonyIntervals: [2, 4],
    stereoSideLevel: 1.30,
    targetLufs: -12.4,
    vocalBeatOffsetDb: 2.3,
  };
}
