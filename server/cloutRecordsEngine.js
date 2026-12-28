import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import ffmpegPath from 'ffmpeg-static';

const FFMPEG_BIN = ffmpegPath || 'ffmpeg';
const SAMPLE_RATE = 44100;

export const RECORDS_STORAGE_DIR = path.join(os.tmpdir(), 'cloutquest-records-studio');
fs.mkdirSync(RECORDS_STORAGE_DIR, { recursive: true });

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

// Krumhansl-Schmuckler key profiles for real automatic key detection
const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

const CELEBRITY_BLOCKLIST = [
  'drake', 'taylor swift', 'beyonce', 'beyoncé', 'kanye', 'ye ', 'travis scott',
  'playboi carti', 'kendrick lamar', 'sza', 'the weeknd', 'rihanna', 'eminem',
  'future', 'lil baby', 'lil uzi', 'young thug', 'gunna', 'bad bunny', 'ariana grande',
  'justin bieber', 'billie eilish', 'olivia rodrigo', 'doja cat', 'nicki minaj',
  'cardi b', 'megan thee stallion', 'post malone', 'juice wrld', 'xxxtentacion',
  'pop smoke', 'tupac', '2pac', 'biggie', 'notorious', 'jay-z', 'jay z', 'nas',
  'lil wayne', 'chris brown', 'usher', 'frank ocean', 'metro boomin', 'sabrina carpenter',
  'burna boy', 'wizkid', 'rema', 'tems', 'ice spice', 'central cee', 'yeat', 'ken carson',
  'donald trump', 'joe biden', 'barack obama', 'elon musk', 'michael jackson', 'elvis',
];

export function checkImpersonationName(rawName) {
  const normalized = String(rawName || '').toLowerCase().trim();
  for (const blocked of CELEBRITY_BLOCKLIST) {
    if (normalized.includes(blocked.trim())) {
      return `Voice profile names cannot impersonate public figures or celebrities ("${blocked.trim()}"). Use your own artist name.`;
    }
  }
  return null;
}

let cachedFfmpegCaps = null;
export function getFfmpegCapabilities() {
  if (cachedFfmpegCaps) return cachedFfmpegCaps;
  try {
    const filters = execFileSync(FFMPEG_BIN, ['-filters'], { encoding: 'utf8', timeout: 6000 });
    const encoders = execFileSync(FFMPEG_BIN, ['-encoders'], { encoding: 'utf8', timeout: 6000 });
    cachedFfmpegCaps = {
      available: true,
      mp3Supported: encoders.includes('libmp3lame'),
      wavSupported: encoders.includes('pcm_s16le'),
      rubberbandSupported: filters.includes(' rubberband '),
    };
  } catch {
    cachedFfmpegCaps = {
      available: false,
      mp3Supported: false,
      wavSupported: false,
      rubberbandSupported: false,
    };
  }
  return cachedFfmpegCaps;
}

export function getProviderStatus() {
  const caps = getFfmpegCapabilities();
  const stabilityKey = Boolean((process.env.STABILITY_API_KEY || '').trim());
  const replicateKey = Boolean((process.env.REPLICATE_API_TOKEN || '').trim());
  const elevenKey = Boolean((process.env.ELEVENLABS_API_KEY || '').trim());

  const configuredExternal = [];
  if (stabilityKey) configuredExternal.push('Stability AI Stable Audio 2');
  if (replicateKey) configuredExternal.push('Replicate MusicGen');
  if (elevenKey) configuredExternal.push('ElevenLabs Music & Voice');

  let activeMusicProvider = 'clout_dsp_studio';
  if (stabilityKey) activeMusicProvider = 'stability_audio';
  else if (replicateKey) activeMusicProvider = 'replicate_musicgen';
  else if (elevenKey) activeMusicProvider = 'elevenlabs_music';

  return {
    audioMastering: {
      engine: 'FFmpeg 7.0 + RubberBand + Clout DSP Pitch Engine',
      available: caps.available,
      mp3Supported: caps.mp3Supported,
      wavSupported: caps.wavSupported,
      rubberbandSupported: caps.rubberbandSupported,
    },
    musicGeneration: {
      activeProvider: activeMusicProvider,
      configuredExternalProviders: configuredExternal,
      commercialUseReady: true,
      fallbackActive: configuredExternal.length === 0,
    },
    voiceSynthesis: {
      activeProvider: elevenKey ? 'elevenlabs_voice' : 'authorized_vocal_dsp',
      voiceCloningAvailable: elevenKey,
      consentRequired: true,
      impersonationBlocked: true,
    },
  };
}

function runFfmpeg(args, timeoutMs = 45000) {
  return new Promise((resolve, reject) => {
    const proc = spawn(FFMPEG_BIN, ['-y', '-hide_banner', '-loglevel', 'error', ...args], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stderr = '';
    const timer = setTimeout(() => {
      try {
        proc.kill('SIGKILL');
      } catch {
        // ignore
      }
      reject(new Error(`FFmpeg processing timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    proc.stderr.on('data', (chunk) => {
      stderr += String(chunk);
    });
    proc.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    proc.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`FFmpeg failed (${code}): ${stderr.slice(0, 400)}`));
    });
  });
}

/**
 * Decode any browser-recorded audio file (webm/m4a/mp4/ogg/mp3/wav) into 44.1kHz mono Float32Array.
 */
async function decodeAudioToMonoFloat32(inputPath) {
  const rawOut = `${inputPath}.f32.raw`;
  await runFfmpeg([
    '-i', inputPath,
    '-ac', '1',
    '-ar', String(SAMPLE_RATE),
    '-f', 'f32le',
    rawOut,
  ]);
  const buf = fs.readFileSync(rawOut);
  fs.rmSync(rawOut, { force: true });
  const samples = new Float32Array(buf.buffer, buf.byteOffset, Math.floor(buf.byteLength / 4));
  // Copy into clean standalone ArrayBuffer
  return new Float32Array(samples);
}

/**
 * Write stereo Float32Array [L, R] into a standard 44.1 kHz 16-bit PCM WAV file.
 */
function writeStereoWav(outPath, left, right, sr = SAMPLE_RATE) {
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

function writeMonoWav(outPath, mono, sr = SAMPLE_RATE) {
  writeStereoWav(outPath, mono, mono, sr);
}

/**
 * Real Autocorrelation Pitch Estimator for a vocal frame (75 Hz - 880 Hz).
 */
function estimateFramePitch(frame, sr = SAMPLE_RATE) {
  let energy = 0;
  for (let i = 0; i < frame.length; i++) energy += frame[i] * frame[i];
  const rms = Math.sqrt(energy / frame.length);
  if (rms < 0.012) return 0;

  const minLag = Math.floor(sr / 880);
  const maxLag = Math.min(frame.length - 2, Math.floor(sr / 75));
  let bestLag = 0;
  let bestCorr = 0;

  for (let lag = minLag; lag <= maxLag; lag++) {
    let sum = 0;
    let normA = 0;
    let normB = 0;
    const lim = frame.length - lag;
    for (let i = 0; i < lim; i += 2) {
      const a = frame[i];
      const b = frame[i + lag];
      sum += a * b;
      normA += a * a;
      normB += b * b;
    }
    const corr = sum / (Math.sqrt(normA * normB) + 1e-9);
    if (corr > bestCorr) {
      bestCorr = corr;
      bestLag = lag;
    }
  }
  if (bestCorr < 0.54 || bestLag === 0) return 0;
  return sr / bestLag;
}

/**
 * Real vocal pitch analysis & Krumhansl-Schmuckler Automatic Key Detection.
 */
export function analyzeVocalPcm(mono, sr = SAMPLE_RATE) {
  const frameSize = 2048;
  const hop = 1024;
  const pitchClasses = new Float64Array(12);
  const pitches = [];
  let sumSq = 0;
  let peak = 0;

  for (let i = 0; i < mono.length; i++) {
    const v = mono[i];
    sumSq += v * v;
    const av = Math.abs(v);
    if (av > peak) peak = av;
  }

  let totalFrames = 0;
  for (let start = 0; start + frameSize <= mono.length; start += hop) {
    totalFrames++;
    const hz = estimateFramePitch(mono.subarray(start, start + frameSize), sr);
    if (hz > 70 && hz < 950) {
      pitches.push(hz);
      const midi = Math.round(69 + 12 * Math.log2(hz / 440));
      const pc = ((midi % 12) + 12) % 12;
      pitchClasses[pc] += 1;
    }
  }

  let bestKey = 'C';
  let bestScale = 'minor';
  let bestScore = -Infinity;

  const totalPc = pitchClasses.reduce((a, b) => a + b, 0);
  if (totalPc > 0) {
    for (let root = 0; root < 12; root++) {
      let majScore = 0;
      let minScore = 0;
      for (let i = 0; i < 12; i++) {
        const w = pitchClasses[(root + i) % 12] / totalPc;
        majScore += w * MAJOR_PROFILE[i];
        minScore += w * MINOR_PROFILE[i];
      }
      if (majScore > bestScore) {
        bestScore = majScore;
        bestKey = NOTE_NAMES[root];
        bestScale = 'major';
      }
      if (minScore > bestScore) {
        bestScore = minScore;
        bestKey = NOTE_NAMES[root];
        bestScale = 'minor';
      }
    }
  }

  pitches.sort((a, b) => a - b);
  const medianPitchHz = pitches.length ? Number(pitches[Math.floor(pitches.length / 2)].toFixed(1)) : 196.0;
  const rms = Math.sqrt(sumSq / Math.max(1, mono.length));
  const peakDb = Number((20 * Math.log10(Math.max(1e-6, peak))).toFixed(1));
  const rmsDb = Number((20 * Math.log10(Math.max(1e-6, rms))).toFixed(1));
  const voicedRatio = Number((pitches.length / Math.max(1, totalFrames)).toFixed(3));
  const keyConfidence = totalPc > 5 ? Number(Math.min(0.98, Math.max(0.45, bestScore / 5.4)).toFixed(2)) : 0.52;

  return {
    detectedKey: bestKey,
    detectedScale: bestScale,
    keyConfidence,
    medianPitchHz,
    voicedRatio,
    peakDb,
    rmsDb,
    durationSec: Number((mono.length / sr).toFixed(2)),
    sampleRate: sr,
  };
}

function getScaleSemitones(scale) {
  return scale === 'major' ? [0, 2, 4, 5, 7, 9, 11] : [0, 2, 3, 5, 7, 8, 10];
}

function snapMidiToScale(midiFloat, rootKey, scale) {
  const rootIdx = Math.max(0, NOTE_NAMES.indexOf(rootKey));
  const intervals = getScaleSemitones(scale);
  const octave = Math.floor((midiFloat - rootIdx) / 12);
  let bestMidi = Math.round(midiFloat);
  let bestDiff = Infinity;
  for (let oct = octave - 1; oct <= octave + 1; oct++) {
    for (const iv of intervals) {
      const candidate = rootIdx + oct * 12 + iv;
      const diff = Math.abs(candidate - midiFloat);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestMidi = candidate;
      }
    }
  }
  return bestMidi;
}

/**
 * Real Overlap-Add Scale-Quantized Pitch Correction (AutoTune) on mono PCM vocal audio.
 * Computes per-frame F0, finds nearest in-key scale note, applies retune speed smoothing
 * and intensity blend, and resamples each Hann-windowed voiced grain cleanly!
 */
function applyPitchCorrectionAutoTune(mono, rootKey, scale, autotuneIntensity, retuneSpeedMs, sr = SAMPLE_RATE) {
  const strength = Math.max(0, Math.min(1, Number(autotuneIntensity || 0) / 100));
  if (strength < 0.04) return new Float32Array(mono);

  const frameSize = 1024;
  const hop = 256;
  const out = new Float32Array(mono.length);
  const weight = new Float32Array(mono.length);

  // Precompute Hann window
  const hann = new Float32Array(frameSize);
  for (let i = 0; i < frameSize; i++) {
    hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (frameSize - 1)));
  }

  // Retune smoothing alpha (0 ms = instant hard snap, 100 ms = gentle glide)
  const hopMs = (hop / sr) * 1000;
  const smoothAlpha = retuneSpeedMs <= 5 ? 0.95 : Math.max(0.12, Math.min(0.95, hopMs / (retuneSpeedMs + hopMs)));
  let smoothedRatio = 1.0;

  for (let start = 0; start + frameSize <= mono.length; start += hop) {
    const frame = mono.subarray(start, start + frameSize);
    const hz = estimateFramePitch(frame, sr);
    let targetRatio = 1.0;
    if (hz > 75 && hz < 900) {
      const midiFloat = 69 + 12 * Math.log2(hz / 440);
      const snappedMidi = snapMidiToScale(midiFloat, rootKey, scale);
      const semitoneDelta = (snappedMidi - midiFloat) * strength;
      // Clamp shift per frame to +/- 2.5 semitones to preserve vocal intelligibility
      const clampedDelta = Math.max(-2.5, Math.min(2.5, semitoneDelta));
      targetRatio = Math.pow(2, clampedDelta / 12);
    }

    smoothedRatio += (targetRatio - smoothedRatio) * smoothAlpha;

    // Resample grain around frame center using linear interpolation with Hann overlap-add
    const half = frameSize / 2;
    for (let i = 0; i < frameSize; i++) {
      const srcIdx = half + (i - half) * smoothedRatio;
      let sample = 0;
      if (srcIdx >= 0 && srcIdx < frameSize - 1) {
        const i0 = Math.floor(srcIdx);
        const frac = srcIdx - i0;
        sample = frame[i0] * (1 - frac) + frame[i0 + 1] * frac;
      }
      const w = hann[i];
      out[start + i] += sample * w;
      weight[start + i] += w;
    }
  }

  for (let i = 0; i < mono.length; i++) {
    out[i] = weight[i] > 1e-4 ? out[i] / weight[i] : mono[i];
  }
  return out;
}

/**
 * Process pitch-corrected vocal audio through studio FFmpeg chain:
 * noise reduction, high-pass, 3-band EQ, de-esser, compression, optional formant/deep pitch shift,
 * vocal doubling, scale harmonies, reverb/delay, stereo widening, and loudness normalization.
 */
async function processStudioVocals({
  rawMono,
  workDir,
  rootKey,
  scale,
  bpm,
  fx,
  versionVariant, // 1 | 2 | 3
}) {
  const tuned = applyPitchCorrectionAutoTune(
    rawMono,
    rootKey,
    scale,
    fx.autotuneIntensity,
    fx.retuneSpeedMs,
    SAMPLE_RATE
  );

  // Normalize tuned vocal RMS gently before FFmpeg chain
  let peak = 0.001;
  for (let i = 0; i < tuned.length; i++) {
    const a = Math.abs(tuned[i]);
    if (a > peak) peak = a;
  }
  const normGain = Math.min(6.0, 0.78 / peak);
  for (let i = 0; i < tuned.length; i++) {
    tuned[i] = Math.max(-0.98, Math.min(0.98, tuned[i] * normGain));
  }

  const tunedWavPath = path.join(workDir, `vocal_tuned_v${versionVariant}.wav`);
  writeMonoWav(tunedWavPath, tuned, SAMPLE_RATE);

  const caps = getFfmpegCapabilities();
  const beatMs = Math.round((60 / Math.max(70, Math.min(180, bpm))) * 1000);
  const eighthMs = Math.max(90, Math.min(600, Math.round(beatMs / 2)));
  const quarterMs = Math.max(180, Math.min(900, beatMs));

  // Version-specific vocal mix polish so all 3 versions genuinely sound different!
  const vReverbBoost = versionVariant === 3 ? 1.38 : versionVariant === 2 ? 0.85 : 1.0;
  const vDelayBoost = versionVariant === 3 ? 1.32 : versionVariant === 2 ? 1.15 : 1.0;
  const vDoubleBoost = versionVariant === 2 ? 1.35 : versionVariant === 3 ? 1.15 : 1.0;
  const vEqHighExtra = versionVariant === 2 ? 1.5 : versionVariant === 3 ? -0.5 : 0.8;

  const nrFloor = -20 - Math.round((fx.noiseReduction / 100) * 32);
  const compThresh = (-10 - (fx.compression / 100) * 18).toFixed(1);
  const compRatio = (2.0 + (fx.compression / 100) * 6.0).toFixed(1);
  const deessIntensity = Math.max(0.05, Math.min(0.9, fx.deEsser / 110)).toFixed(2);
  const reverbDecay = Math.min(0.68, Math.max(0.08, (fx.reverbMix / 100) * 0.45 * vReverbBoost)).toFixed(2);
  const delayDecay = Math.min(0.55, Math.max(0.06, (fx.delayMix / 100) * 0.36 * vDelayBoost)).toFixed(2);
  const stereoFactor = (1.0 + (fx.stereoWidth / 100) * 1.15).toFixed(2);

  const filters = [
    `afftdn=nf=${nrFloor}`,
    'highpass=f=85',
    `equalizer=f=170:width_type=q:w=1.0:g=${Number(fx.eqLowDb || 0).toFixed(1)}`,
    `equalizer=f=2600:width_type=q:w=1.2:g=${Number(fx.eqMidDb || 0).toFixed(1)}`,
    `equalizer=f=9000:width_type=q:w=0.9:g=${(Number(fx.eqHighDb || 0) + vEqHighExtra).toFixed(1)}`,
    `deesser=i=${deessIntensity}:m=0.5:f=0.5:s=o`,
    `acompressor=threshold=${compThresh}dB:ratio=${compRatio}:attack=8:release=110:makeup=3`,
  ];

  // Apply pitchShiftSemitones if Deep Vocals or manual pitch shift is active
  const shiftSemi = Number(fx.pitchShiftSemitones || 0);
  if (Math.abs(shiftSemi) >= 0.25 && caps.rubberbandSupported) {
    const pitchRatio = Math.pow(2, shiftSemi / 12).toFixed(4);
    filters.push(`rubberband=pitch=${pitchRatio}:formant=preserved`);
  }

  // Stereo Doubling via chorus
  if (fx.vocalDoubling > 12) {
    const dMix = Math.min(0.6, (fx.vocalDoubling / 100) * 0.42 * vDoubleBoost).toFixed(2);
    filters.push(`chorus=0.75:${dMix}:28|36:0.35|0.25:0.25|0.3:1.8|2.2`);
  }

  // Tempo-synced Delay + Studio Reverb tail via aecho
  if (fx.reverbMix > 5 || fx.delayMix > 5) {
    const d1 = Math.min(480, Math.round(eighthMs * 0.35));
    const d2 = Math.min(820, eighthMs);
    const d3 = Math.min(950, quarterMs);
    filters.push(`aecho=0.85:0.88:${d1}|${d2}|${d3}:${reverbDecay}|${delayDecay}|${(Number(reverbDecay) * 0.6).toFixed(2)}`);
  }

  filters.push(`extrastereo=m=${stereoFactor}`);
  filters.push('alimiter=limit=0.92:attack=5:release=60');

  const leadProcessedPath = path.join(workDir, `vocal_lead_v${versionVariant}.wav`);
  await runFfmpeg([
    '-i', tunedWavPath,
    '-af', filters.join(','),
    '-ac', '2',
    '-ar', String(SAMPLE_RATE),
    '-c:a', 'pcm_s16le',
    leadProcessedPath,
  ]);

  // Real Scale Harmony Layer using rubberband (+3rd / +4th / octave-down) when harmoniesMix > 15
  const finalVocalPath = path.join(workDir, `vocal_final_v${versionVariant}.wav`);
  if (fx.harmoniesMix > 15 && caps.rubberbandSupported) {
    const harmSemi = versionVariant === 3 ? -12 : scale === 'major' ? 4 : 3;
    const harmPitch = Math.pow(2, harmSemi / 12).toFixed(4);
    const harmGain = Math.min(0.42, (fx.harmoniesMix / 100) * (versionVariant === 3 ? 0.38 : 0.28)).toFixed(2);
    await runFfmpeg([
      '-i', leadProcessedPath,
      '-filter_complex',
      `[0:a]asplit=2[lead][hsrc];[hsrc]rubberband=pitch=${harmPitch}:formant=preserved,highpass=f=220,lowpass=f=7000,volume=${harmGain},aecho=0.8:0.8:35|70:0.4|0.25[harm];[lead][harm]amix=inputs=2:normalize=0,alimiter=limit=0.95`,
      '-ac', '2',
      '-ar', String(SAMPLE_RATE),
      '-c:a', 'pcm_s16le',
      finalVocalPath,
    ]);
  } else {
    fs.copyFileSync(leadProcessedPath, finalVocalPath);
  }

  return finalVocalPath;
}

// ======================================================================================
// REAL 15-GENRE STUDIO INSTRUMENTAL SYNTHESIZER (44.1 kHz STEREO PCM)
// Produces genuinely musical, multi-stem, genre-authentic beats with 3 distinct versions
// ======================================================================================

function midiToHz(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function seededRand(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function buildGenreProfile(genre, versionIndex, baseBpm, rootKey, scale) {
  const rootPc = Math.max(0, NOTE_NAMES.indexOf(rootKey));
  const scaleIv = getScaleSemitones(scale);

  // 3 different chord progressions per version so all 3 songs have unique harmony!
  const progressionsByVersion = {
    1: [0, 5, 3, 4], // i - VI - iv - v (Mainstream radio)
    2: [0, 2, 5, 4], // i - III - VI - v (Club / high-energy lift)
    3: [0, 3, 5, 6], // i - iv - VI - VII (Late-night deluxe)
  };
  const prog = progressionsByVersion[versionIndex] || progressionsByVersion[1];

  // Slight version tempo personality
  let bpm = Math.max(68, Math.min(176, Number(baseBpm) || 128));
  if (versionIndex === 2) bpm = Math.min(176, Math.round(bpm + 4));
  if (versionIndex === 3) bpm = Math.max(68, Math.round(bpm - 4));

  const g = String(genre || 'Melodic rap').toLowerCase();

  let drumStyle = 'trap';
  let synthTimbre = 'epiano';
  let bassDrive = 1.6;
  let hihatDensity = 0.65;
  let swing = 0.04;

  if (g.includes('melodic')) {
    drumStyle = 'trap';
    synthTimbre = versionIndex === 2 ? 'bell_pluck' : 'epiano';
    bassDrive = 1.8;
    hihatDensity = 0.72;
  } else if (g === 'trap') {
    drumStyle = 'trap';
    synthTimbre = versionIndex === 3 ? 'dark_pad' : 'bell_pluck';
    bassDrive = 2.4;
    hihatDensity = 0.85;
  } else if (g === 'rage') {
    drumStyle = 'rage';
    synthTimbre = 'supersaw';
    bassDrive = 3.2;
    hihatDensity = 0.88;
  } else if (g.includes('hip-hop')) {
    drumStyle = 'boombap';
    synthTimbre = 'epiano';
    bassDrive = 1.3;
    hihatDensity = 0.55;
    swing = 0.14;
  } else if (g === 'drill') {
    drumStyle = 'drill';
    synthTimbre = 'dark_pad';
    bassDrive = 2.6;
    hihatDensity = 0.78;
    swing = 0.08;
  } else if (g.includes('r&b') || g === 'soul') {
    drumStyle = 'rnb';
    synthTimbre = 'epiano';
    bassDrive = 1.2;
    hihatDensity = 0.45;
    swing = 0.1;
  } else if (g === 'pop' || g === 'edm') {
    drumStyle = 'four_on_floor';
    synthTimbre = g === 'edm' ? 'supersaw' : 'bell_pluck';
    bassDrive = 1.7;
    hihatDensity = 0.7;
  } else if (g === 'afrobeat') {
    drumStyle = 'afrobeat';
    synthTimbre = 'bell_pluck';
    bassDrive = 1.5;
    hihatDensity = 0.6;
    swing = 0.09;
  } else if (g.includes('jersey')) {
    drumStyle = 'jersey';
    synthTimbre = 'supersaw';
    bassDrive = 2.2;
    hihatDensity = 0.75;
  } else if (g === 'reggaeton' || g === 'dancehall') {
    drumStyle = 'dembow';
    synthTimbre = 'bell_pluck';
    bassDrive = 1.8;
    hihatDensity = 0.55;
  } else if (g === 'rock' || g === 'alternative') {
    drumStyle = 'rock';
    synthTimbre = g === 'rock' ? 'rock_guitar' : 'dark_pad';
    bassDrive = 2.5;
    hihatDensity = 0.65;
  }

  return { rootPc, scaleIv, prog, bpm, drumStyle, synthTimbre, bassDrive, hihatDensity, swing };
}

function synthesizeGenreInstrumentalWav(outPath, { genre, mood, bpm, musicalKey, musicalScale, durationSec, versionIndex, seed }) {
  const safeDur = Math.max(12, Math.min(180, Math.ceil(durationSec + 3.5)));
  const totalSamples = Math.floor(safeDur * SAMPLE_RATE);
  const left = new Float32Array(totalSamples);
  const right = new Float32Array(totalSamples);

  const prof = buildGenreProfile(genre, versionIndex, bpm, musicalKey, musicalScale);
  const rand = seededRand(seed + versionIndex * 7919);

  const stepSec = 60 / prof.bpm / 4; // 16th note
  const totalSteps = Math.ceil(safeDur / stepSec);

  const addKick = (startSample, gain = 0.85, punchFreq = 135, endFreq = 44) => {
    const durSamples = Math.floor(0.24 * SAMPLE_RATE);
    for (let i = 0; i < durSamples && startSample + i < totalSamples; i++) {
      const t = i / SAMPLE_RATE;
      const env = Math.exp(-t * 14.5);
      const f = endFreq + (punchFreq - endFreq) * Math.exp(-t * 42);
      const click = i < 180 ? (1 - i / 180) * 0.25 : 0;
      const s = Math.tanh((Math.sin(2 * Math.PI * f * t) + click) * 1.4) * env * gain;
      left[startSample + i] += s;
      right[startSample + i] += s;
    }
  };

  const addSnare = (startSample, gain = 0.55, snappy = true) => {
    const durSamples = Math.floor((snappy ? 0.17 : 0.22) * SAMPLE_RATE);
    for (let i = 0; i < durSamples && startSample + i < totalSamples; i++) {
      const t = i / SAMPLE_RATE;
      const env = Math.exp(-t * (snappy ? 22 : 16));
      const body = Math.sin(2 * Math.PI * 195 * t) * Math.exp(-t * 34) * 0.55;
      const noise = (rand() * 2 - 1) * 0.72;
      const s = (body + noise) * env * gain;
      left[startSample + i] += s * 0.96;
      right[startSample + i] += s * 1.04;
    }
  };

  const addHat = (startSample, gain = 0.22, open = false, pan = 0.18) => {
    const durSamples = Math.floor((open ? 0.22 : 0.055) * SAMPLE_RATE);
    let prev = 0;
    const lGain = gain * (1 - Math.max(0, pan));
    const rGain = gain * (1 + Math.min(0, pan));
    for (let i = 0; i < durSamples && startSample + i < totalSamples; i++) {
      const t = i / SAMPLE_RATE;
      const env = Math.exp(-t * (open ? 15 : 58));
      const white = rand() * 2 - 1;
      const hp = white - prev * 0.86;
      prev = white;
      const metal = Math.sin(2 * Math.PI * 6400 * t) * 0.25 + Math.sin(2 * Math.PI * 9100 * t) * 0.2;
      const s = (hp * 0.75 + metal) * env;
      left[startSample + i] += s * lGain;
      right[startSample + i] += s * rGain;
    }
  };

  const add808Bass = (startSample, durSec, freqStart, freqGlide, drive = 1.8, gain = 0.62) => {
    const durSamples = Math.floor(durSec * SAMPLE_RATE);
    let phase = 0;
    for (let i = 0; i < durSamples && startSample + i < totalSamples; i++) {
      const t = i / SAMPLE_RATE;
      const frac = i / Math.max(1, durSamples);
      const f = freqGlide > 0 && frac > 0.62
        ? freqStart + (freqGlide - freqStart) * ((frac - 0.62) / 0.38)
        : freqStart + 38 * Math.exp(-t * 48);
      phase += (2 * Math.PI * f) / SAMPLE_RATE;
      const attack = Math.min(1, i / 140);
      const release = Math.min(1, (durSamples - i) / 600);
      const decay = Math.exp(-t * 1.9);
      const raw = Math.sin(phase) + 0.22 * Math.sin(phase * 2);
      const s = Math.tanh(raw * drive) * attack * release * decay * gain;
      left[startSample + i] += s;
      right[startSample + i] += s;
    }
  };

  const addChordPad = (startSample, durSec, midiNotes, timbre, gain = 0.22) => {
    const durSamples = Math.floor(durSec * SAMPLE_RATE);
    const freqs = midiNotes.map(midiToHz);
    const phasesL = freqs.map(() => rand() * Math.PI * 2);
    const phasesR = freqs.map(() => rand() * Math.PI * 2);
    const detune = timbre === 'supersaw' ? 1.006 : timbre === 'dark_pad' ? 1.004 : 1.002;

    for (let i = 0; i < durSamples && startSample + i < totalSamples; i++) {
      const t = i / SAMPLE_RATE;
      const attack = Math.min(1, t / (timbre === 'dark_pad' ? 0.22 : 0.025));
      const release = Math.min(1, (durSamples - i) / (0.18 * SAMPLE_RATE));
      const decay = timbre === 'bell_pluck' ? Math.exp(-t * 4.2) : timbre === 'epiano' ? Math.exp(-t * 1.15) : 0.85;
      let sumL = 0;
      let sumR = 0;

      for (let n = 0; n < freqs.length; n++) {
        const f = freqs[n];
        phasesL[n] += (2 * Math.PI * f) / SAMPLE_RATE;
        phasesR[n] += (2 * Math.PI * f * detune) / SAMPLE_RATE;

        if (timbre === 'supersaw' || timbre === 'rock_guitar') {
          const sawL = ((phasesL[n] / Math.PI) % 2) - 1;
          const sawR = ((phasesR[n] / Math.PI) % 2) - 1;
          const shapedL = timbre === 'rock_guitar' ? Math.tanh(sawL * 2.6) : sawL * 0.65 + Math.sin(phasesL[n]) * 0.35;
          const shapedR = timbre === 'rock_guitar' ? Math.tanh(sawR * 2.6) : sawR * 0.65 + Math.sin(phasesR[n]) * 0.35;
          sumL += shapedL;
          sumR += shapedR;
        } else if (timbre === 'bell_pluck') {
          sumL += Math.sin(phasesL[n]) + 0.38 * Math.sin(phasesL[n] * 2.0 + Math.sin(phasesL[n] * 3) * 0.6);
          sumR += Math.sin(phasesR[n]) + 0.38 * Math.sin(phasesR[n] * 2.0 + Math.sin(phasesR[n] * 3) * 0.6);
        } else {
          // Warm electric piano / atmospheric pad
          sumL += Math.sin(phasesL[n]) + 0.28 * Math.sin(phasesL[n] * 2) + 0.1 * Math.sin(phasesL[n] * 3);
          sumR += Math.sin(phasesR[n]) + 0.28 * Math.sin(phasesR[n] * 2) + 0.1 * Math.sin(phasesR[n] * 3);
        }
      }

      const env = attack * release * decay * (gain / Math.max(1, freqs.length * 0.72));
      left[startSample + i] += sumL * env;
      right[startSample + i] += sumR * env;
    }
  };

  const addMelodyPluck = (startSample, durSec, midi, gain = 0.18, pan = -0.22) => {
    const durSamples = Math.floor(durSec * SAMPLE_RATE);
    const freq = midiToHz(midi);
    const lGain = gain * (1 - Math.max(0, pan));
    const rGain = gain * (1 + Math.min(0, pan));
    for (let i = 0; i < durSamples && startSample + i < totalSamples; i++) {
      const t = i / SAMPLE_RATE;
      const env = Math.min(1, i / 120) * Math.exp(-t * 5.8);
      const s = (Math.sin(2 * Math.PI * freq * t) * 0.7 + Math.sin(2 * Math.PI * freq * 2 * t) * 0.3) * env;
      left[startSample + i] += s * lGain;
      right[startSample + i] += s * rGain;
    }
  };

  // Sequence bars & 16th-note steps
  for (let step = 0; step < totalSteps; step++) {
    const bar = Math.floor(step / 16);
    const stepInBar = step % 16;
    const isIntro = bar === 0 && totalSteps > 48;
    const isOutro = step > totalSteps - 16;
    const swingOffset = step % 2 === 1 ? prof.swing * stepSec : 0;
    const samplePos = Math.floor((step * stepSec + swingOffset) * SAMPLE_RATE);
    if (samplePos >= totalSamples) break;

    const degree = prof.prog[bar % prof.prog.length];
    const chordRootMidi = 48 + prof.rootPc + prof.scaleIv[degree % prof.scaleIv.length];
    const thirdMidi = 48 + prof.rootPc + prof.scaleIv[(degree + 2) % prof.scaleIv.length] + (degree + 2 >= 7 ? 12 : 0);
    const fifthMidi = 48 + prof.rootPc + prof.scaleIv[(degree + 4) % prof.scaleIv.length] + (degree + 4 >= 7 ? 12 : 0);
    const seventhMidi = 48 + prof.rootPc + prof.scaleIv[(degree + 6) % prof.scaleIv.length] + (degree + 6 >= 7 ? 12 : 0);

    // Chords on beat 1 (and syncopated stabs on beat 3 for version 2)
    if (stepInBar === 0) {
      const chordNotes = versionIndex === 3
        ? [chordRootMidi, thirdMidi, fifthMidi, seventhMidi]
        : [chordRootMidi + 12, thirdMidi + 12, fifthMidi + 12];
      addChordPad(samplePos, stepSec * 15.5, chordNotes, prof.synthTimbre, isOutro ? 0.14 : 0.24);
    } else if (versionIndex === 2 && stepInBar === 10 && !isOutro) {
      addChordPad(samplePos, stepSec * 5.2, [chordRootMidi + 12, thirdMidi + 12, fifthMidi + 12], prof.synthTimbre, 0.16);
    }

    // Counter-melody / Arpeggio hook unique to each version
    const melodyPattern = versionIndex === 1
      ? [0, 3, 6, 10, 12]
      : versionIndex === 2
      ? [0, 2, 4, 7, 10, 14]
      : [0, 4, 8, 12];
    if (melodyPattern.includes(stepInBar) && !isOutro) {
      const idx = (degree + stepInBar + versionIndex) % prof.scaleIv.length;
      const melMidi = 60 + prof.rootPc + prof.scaleIv[idx] + (versionIndex === 2 ? 12 : 0);
      const pan = stepInBar % 4 === 0 ? -0.28 : 0.28;
      addMelodyPluck(samplePos, stepSec * 2.2, melMidi, isIntro ? 0.18 : 0.14, pan);
    }

    if (isIntro || isOutro) continue; // Let intro/outro breathe musically!

    // Genre-authentic Drums & 808 Sub-Bass
    const bassMidi = chordRootMidi - 12; // Deep sub octave (36..47)
    const glideMidi = prof.drumStyle === 'drill' ? bassMidi + 12 : bassMidi + 7;

    if (prof.drumStyle === 'trap' || prof.drumStyle === 'rage') {
      if (stepInBar === 0 || stepInBar === 6 || (stepInBar === 10 && versionIndex !== 3) || (stepInBar === 14 && versionIndex === 2)) {
        addKick(samplePos, 0.88);
        add808Bass(samplePos, stepSec * 5.2, midiToHz(bassMidi), stepInBar === 10 ? midiToHz(glideMidi) : 0, prof.bassDrive, 0.62);
      }
      if (stepInBar === 8) addSnare(samplePos, 0.62, true);
      if (stepInBar % 2 === 0 || (versionIndex === 2 && stepInBar >= 12)) {
        addHat(samplePos, stepInBar % 4 === 0 ? 0.24 : 0.16, stepInBar === 14, stepInBar % 4 === 0 ? -0.2 : 0.24);
      }
      // Trap triplet hi-hat roll on step 13-15
      if (stepInBar === 13 && prof.hihatDensity > 0.7) {
        const subStep = Math.floor((stepSec * SAMPLE_RATE) / 2);
        addHat(samplePos + subStep, 0.14, false, 0.3);
      }
    } else if (prof.drumStyle === 'drill') {
      if (stepInBar === 0 || stepInBar === 6 || stepInBar === 12) {
        addKick(samplePos, 0.9);
        add808Bass(samplePos, stepSec * 5.0, midiToHz(bassMidi), stepInBar === 12 ? midiToHz(glideMidi) : 0, prof.bassDrive, 0.66);
      }
      if (stepInBar === 8 || stepInBar === 14) addSnare(samplePos, 0.64, true);
      if ([0, 3, 6, 8, 11, 14].includes(stepInBar)) addHat(samplePos, 0.22, stepInBar === 11, 0.22);
    } else if (prof.drumStyle === 'jersey') {
      // Iconic Jersey Club 5-kick pattern: 0, 4, 8, 11, 14!
      if ([0, 4, 8, 11, 14].includes(stepInBar)) {
        addKick(samplePos, 0.92, 160, 48);
        if (stepInBar === 0 || stepInBar === 8) {
          add808Bass(samplePos, stepSec * 3.8, midiToHz(bassMidi), 0, 2.0, 0.56);
        }
      }
      if (stepInBar === 4 || stepInBar === 12) addSnare(samplePos, 0.52, true);
      if (stepInBar % 2 === 0) addHat(samplePos, 0.18, false, -0.2);
    } else if (prof.drumStyle === 'dembow') {
      // Reggaeton / Dancehall Dembow riddim: Kick on 0, 4, 8, 12; Snare on 3, 6, 11, 14!
      if (stepInBar % 4 === 0) {
        addKick(samplePos, 0.88);
        if (stepInBar === 0 || stepInBar === 8) {
          add808Bass(samplePos, stepSec * 7.2, midiToHz(bassMidi), 0, 1.6, 0.58);
        }
      }
      if ([3, 6, 11, 14].includes(stepInBar)) addSnare(samplePos, 0.56, true);
      if (stepInBar % 2 === 0) addHat(samplePos, 0.14, false, 0.2);
    } else if (prof.drumStyle === 'afrobeat') {
      // Afrobeat log drum & syncopated rimshot groove
      if (stepInBar === 0 || stepInBar === 10) addKick(samplePos, 0.82);
      if ([3, 6, 12, 14].includes(stepInBar)) addSnare(samplePos, 0.44, true);
      if ([0, 6, 9, 14].includes(stepInBar)) {
        add808Bass(samplePos, stepSec * 2.8, midiToHz(bassMidi + (stepInBar === 14 ? 7 : 0)), 0, 1.4, 0.58);
      }
      if (stepInBar % 2 === 0) addHat(samplePos, 0.16, stepInBar === 6, 0.25);
    } else if (prof.drumStyle === 'four_on_floor') {
      if (stepInBar % 4 === 0) addKick(samplePos, 0.88);
      if (stepInBar === 4 || stepInBar === 12) addSnare(samplePos, 0.54, true);
      if (stepInBar % 4 === 2) addHat(samplePos, 0.24, true, 0.25);
      else addHat(samplePos, 0.13, false, -0.18);
      if (stepInBar % 4 === 0) add808Bass(samplePos, stepSec * 3.5, midiToHz(bassMidi), 0, 1.5, 0.52);
    } else {
      // Boom-bap Hip-Hop / R&B / Soul / Rock
      if (stepInBar === 0 || stepInBar === 7 || stepInBar === 10) {
        addKick(samplePos, 0.84);
        add808Bass(samplePos, stepSec * 5.8, midiToHz(bassMidi), 0, prof.bassDrive, 0.54);
      }
      if (stepInBar === 4 || stepInBar === 12) addSnare(samplePos, 0.58, false);
      if (stepInBar % 2 === 0) addHat(samplePos, 0.18, stepInBar === 14, 0.15);
    }
  }

  // Gentle master bus soft-clipping & fade-out on last 1.5s
  const fadeSamples = Math.floor(1.5 * SAMPLE_RATE);
  for (let i = 0; i < totalSamples; i++) {
    let fade = 1.0;
    if (i > totalSamples - fadeSamples) {
      fade = Math.max(0, (totalSamples - i) / fadeSamples);
    }
    left[i] = Math.tanh(left[i] * 0.78) * fade;
    right[i] = Math.tanh(right[i] * 0.78) * fade;
  }

  writeStereoWav(outPath, left, right, SAMPLE_RATE);
  return { bpm: prof.bpm, durationSec: safeDur };
}

/**
 * Optional legitimate commercial external AI music provider adapter (Stability AI / Replicate / ElevenLabs).
 * Uses ONLY server-side environment secrets. Falls back gracefully if not configured or on quota error.
 */
async function tryExternalAiInstrumental({
  outPath,
  genre,
  mood,
  bpm,
  musicalKey,
  musicalScale,
  durationSec,
  versionLabel,
  productionStyle,
}) {
  const prompt = `${genre} instrumental beat, ${mood} mood, ${bpm} BPM, key of ${musicalKey} ${musicalScale}, ${productionStyle}, no vocals, clean studio mix, commercial quality`;
  const targetDur = Math.max(15, Math.min(45, Math.round(durationSec + 2)));

  // 1. Stability AI Stable Audio 2 (Official Commercial REST API)
  const stabilityKey = (process.env.STABILITY_API_KEY || '').trim();
  if (stabilityKey) {
    try {
      const form = new FormData();
      form.append('prompt', prompt);
      form.append('duration', String(targetDur));
      form.append('output_format', 'wav');
      const res = await fetch('https://api.stability.ai/v2beta/audio/stable-audio-2/text-to-audio', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${stabilityKey}`,
          Accept: 'audio/*',
        },
        body: form,
        signal: AbortSignal.timeout(45000),
      });
      if (res.ok) {
        const arrBuf = await res.arrayBuffer();
        if (arrBuf.byteLength > 10000) {
          fs.writeFileSync(outPath, Buffer.from(arrBuf));
          return { providerEngine: 'Stability AI Stable Audio 2 + Clout Mastering' };
        }
      }
    } catch (err) {
      console.warn(`Stability AI fallback (${versionLabel}):`, err.message);
    }
  }

  // 2. ElevenLabs Music API (Official Commercial REST API)
  const elevenKey = (process.env.ELEVENLABS_API_KEY || '').trim();
  if (elevenKey) {
    try {
      const res = await fetch('https://api.elevenlabs.io/v1/music', {
        method: 'POST',
        headers: {
          'xi-api-key': elevenKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          prompt,
          music_length_ms: targetDur * 1000,
          force_instrumental: true,
        }),
        signal: AbortSignal.timeout(45000),
      });
      if (res.ok) {
        const arrBuf = await res.arrayBuffer();
        if (arrBuf.byteLength > 10000) {
          const tmpMp3 = `${outPath}.el.mp3`;
          fs.writeFileSync(tmpMp3, Buffer.from(arrBuf));
          await runFfmpeg(['-i', tmpMp3, '-ac', '2', '-ar', String(SAMPLE_RATE), '-c:a', 'pcm_s16le', outPath]);
          fs.rmSync(tmpMp3, { force: true });
          return { providerEngine: 'ElevenLabs Music API + Clout Mastering' };
        }
      }
    } catch (err) {
      console.warn(`ElevenLabs Music fallback (${versionLabel}):`, err.message);
    }
  }

  // 3. Replicate MusicGen API (Official Commercial REST API)
  const replicateToken = (process.env.REPLICATE_API_TOKEN || '').trim();
  if (replicateToken) {
    try {
      const createRes = await fetch('https://api.replicate.com/v1/models/meta/musicgen/predictions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${replicateToken}`,
          'Content-Type': 'application/json',
          Prefer: 'wait=35',
        },
        body: JSON.stringify({
          input: {
            prompt,
            duration: Math.min(30, targetDur),
            model_version: 'stereo-large',
            output_format: 'wav',
          },
        }),
        signal: AbortSignal.timeout(45000),
      });
      if (createRes.ok) {
        const pred = await createRes.json();
        const audioUrl = typeof pred.output === 'string' ? pred.output : Array.isArray(pred.output) ? pred.output[0] : '';
        if (audioUrl) {
          const dl = await fetch(audioUrl, { signal: AbortSignal.timeout(25000) });
          if (dl.ok) {
            const arrBuf = await dl.arrayBuffer();
            if (arrBuf.byteLength > 10000) {
              fs.writeFileSync(outPath, Buffer.from(arrBuf));
              return { providerEngine: 'Replicate Meta MusicGen + Clout Mastering' };
            }
          }
        }
      }
    } catch (err) {
      console.warn(`Replicate MusicGen fallback (${versionLabel}):`, err.message);
    }
  }

  return null;
}

/**
 * Compute real 96-bar normalized waveform peaks from a rendered WAV file.
 */
async function computeWaveformFromWav(wavPath, bars = 96) {
  const mono = await decodeAudioToMonoFloat32(wavPath);
  if (mono.length === 0) return Array(bars).fill(0.08);
  const blockSize = Math.max(1, Math.floor(mono.length / bars));
  const raw = [];
  let maxVal = 0.001;
  for (let i = 0; i < bars; i++) {
    const s = i * blockSize;
    const e = Math.min(mono.length, s + blockSize);
    let pk = 0;
    const stride = Math.max(1, Math.floor((e - s) / 140));
    for (let j = s; j < e; j += stride) {
      const a = Math.abs(mono[j]);
      if (a > pk) pk = a;
    }
    if (pk > maxVal) maxVal = pk;
    raw.push(pk);
  }
  return raw.map((v) => Math.max(0.05, Math.min(1, Number((v / maxVal).toFixed(3)))));
}

/**
 * Generate unique, sharp SVG Cover Artwork for each song version.
 */
export function generateCoverArtDataUrl({ title, artistHandle, genre, mood, bpm, keyLabel, versionIndex, versionLabel }) {
  const palettes = [
    { bg1: '#15082e', bg2: '#050816', c1: '#a855f7', c2: '#00e5ff', c3: '#f5c542' },
    { bg1: '#26081a', bg2: '#070612', c1: '#f43f5e', c2: '#f5c542', c3: '#a855f7' },
    { bg1: '#071c2b', bg2: '#05060f', c1: '#00e5ff', c2: '#38bdf8', c3: '#c084fc' },
  ];
  const p = palettes[(versionIndex - 1) % palettes.length];
  const esc = (s) =>
    String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .slice(0, 32);

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${p.bg1}"/>
      <stop offset="100%" stop-color="${p.bg2}"/>
    </linearGradient>
    <radialGradient id="glow" cx="50%" cy="42%" r="55%">
      <stop offset="0%" stop-color="${p.c1}" stop-opacity="0.58"/>
      <stop offset="55%" stop-color="${p.c2}" stop-opacity="0.18"/>
      <stop offset="100%" stop-color="#000000" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="512" height="512" fill="url(#bg)"/>
  <rect width="512" height="512" fill="url(#glow)"/>
  <circle cx="256" cy="215" r="132" fill="#090914" stroke="${p.c1}" stroke-width="4"/>
  <circle cx="256" cy="215" r="102" fill="none" stroke="${p.c2}" stroke-opacity="0.45" stroke-width="2" stroke-dasharray="10 6"/>
  <circle cx="256" cy="215" r="72" fill="none" stroke="${p.c3}" stroke-opacity="0.55" stroke-width="2"/>
  <circle cx="256" cy="215" r="36" fill="${p.c1}" stroke="#ffffff" stroke-width="3"/>
  <circle cx="256" cy="215" r="10" fill="#090914"/>
  <rect x="28" y="26" width="160" height="32" rx="16" fill="rgba(0,0,0,0.6)" stroke="${p.c3}" stroke-width="1.5"/>
  <text x="108" y="47" font-family="sans-serif" font-size="13" font-weight="700" fill="${p.c3}" text-anchor="middle">CLOUT RECORDS</text>
  <rect x="348" y="26" width="136" height="32" rx="16" fill="rgba(0,0,0,0.6)" stroke="${p.c2}" stroke-width="1.5"/>
  <text x="416" y="47" font-family="sans-serif" font-size="13" font-weight="700" fill="${p.c2}" text-anchor="middle">VERSION 0${versionIndex}</text>
  <text x="256" y="400" font-family="sans-serif" font-size="30" font-weight="800" fill="#ffffff" text-anchor="middle">${esc(title)}</text>
  <text x="256" y="432" font-family="sans-serif" font-size="16" font-weight="700" fill="${p.c2}" text-anchor="middle">@${esc(artistHandle)} • ${esc(genre)}</text>
  <text x="256" y="462" font-family="sans-serif" font-size="13" font-weight="600" fill="#cbd5e1" text-anchor="middle">${esc(versionLabel)} • ${bpm} BPM • ${esc(keyLabel)}</text>
  <text x="256" y="488" font-family="sans-serif" font-size="11" fill="#94a3b8" text-anchor="middle">${esc(mood)}</text>
</svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;
}

const VERSION_SPECS = [
  {
    versionIndex: 1,
    versionLabel: 'Mainstream Radio Mix',
    productionStyle: 'Billboard radio bounce, tight low-end & glossy upfront lead vocal',
    arrangementNotes: 'Core progression (i-VI-iv-v), punchy drums, crisp stereo vocal polish',
    vocalGain: 1.18,
    instGain: 0.78,
  },
  {
    versionIndex: 2,
    versionLabel: 'Club Energy Flip',
    productionStyle: 'High-energy club drums, aggressive 808 bounce & stacked stereo vocal doubles',
    arrangementNotes: 'Lifted progression (i-III-VI-v), +4 BPM energy, bright lead plucks & wide ad-lib sheen',
    vocalGain: 1.22,
    instGain: 0.84,
  },
  {
    versionIndex: 3,
    versionLabel: 'Late-Night Deluxe Mix',
    productionStyle: 'Atmospheric deluxe pads, spacious vocal throws & harmonic sub-layer',
    arrangementNotes: 'Lush 7th-chord voicing (i-iv-VI-VII), -4 BPM chill pocket, cavernous reverb & octave harmony',
    vocalGain: 1.15,
    instGain: 0.76,
  },
];

/**
 * Generate a single mastered song version (mix.mp3, mix.wav, vocals.mp3/wav, instrumental.mp3/wav)
 */
export async function renderSingleSongVersion({
  songId,
  versionIndex,
  rawMono,
  customBeatPath,
  title,
  artistHandle,
  genre,
  mood,
  bpm,
  musicalKey,
  musicalScale,
  fx,
  seedOffset = 0,
}) {
  const spec = VERSION_SPECS.find((v) => v.versionIndex === versionIndex) || VERSION_SPECS[0];
  const songDir = path.join(RECORDS_STORAGE_DIR, songId);
  const vDir = path.join(songDir, `v${versionIndex}`);
  fs.mkdirSync(vDir, { recursive: true });

  // 1. Process vocals (AutoTune + Noise Reduction + EQ + Comp + De-ess + Reverb/Delay + Doubles + Harmonies)
  const vocalWavPath = await processStudioVocals({
    rawMono,
    workDir: vDir,
    rootKey: musicalKey,
    scale: musicalScale,
    bpm,
    fx,
    versionVariant: versionIndex,
  });

  // 2. Produce Instrumental (Imported Custom Beat OR Commercial External AI Provider OR Built-in 15-Genre Studio Synth)
  const instWavPath = path.join(vDir, 'instrumental.wav');
  const vocalDurationSec = Math.max(8, rawMono.length / SAMPLE_RATE);
  let resolvedBpm = bpm;
  let providerEngine = 'Clout Studio DSP Synth + FFmpeg -14 LUFS Mastering';

  if (customBeatPath && fs.existsSync(customBeatPath) && versionIndex === 1) {
    // Use user's imported beat for Version 1 while still generating fresh AI variations for v2/v3
    await runFfmpeg([
      '-i', customBeatPath,
      '-ac', '2',
      '-ar', String(SAMPLE_RATE),
      '-t', String(Math.ceil(vocalDurationSec + 4)),
      '-c:a', 'pcm_s16le',
      instWavPath,
    ]);
    providerEngine = 'Imported Beat + Clout Vocal AutoTune & Mastering';
  } else {
    const extResult = await tryExternalAiInstrumental({
      outPath: instWavPath,
      genre,
      mood,
      bpm,
      musicalKey,
      musicalScale,
      durationSec: vocalDurationSec,
      versionLabel: spec.versionLabel,
      productionStyle: spec.productionStyle,
    });
    if (extResult) {
      providerEngine = extResult.providerEngine;
    } else {
      const seed = crypto.createHash('sha256').update(`${songId}-${versionIndex}-${seedOffset}-${genre}-${title}`).digest().readUInt32BE(0);
      const synthInfo = synthesizeGenreInstrumentalWav(instWavPath, {
        genre,
        mood,
        bpm,
        musicalKey,
        musicalScale,
        durationSec: vocalDurationSec,
        versionIndex,
        seed,
      });
      resolvedBpm = synthInfo.bpm;
    }
  }

  // 3. Master Mixdown (Align vocals cleanly after 1-beat intro, auto-balance vocal vs beat, broadcast -14 LUFS loudnorm)
  const mixWavPath = path.join(vDir, 'mix.wav');
  const introDelayMs = Math.min(1200, Math.round((60 / Math.max(70, resolvedBpm)) * 1000));
  await runFfmpeg([
    '-i', instWavPath,
    '-i', vocalWavPath,
    '-filter_complex',
    `[0:a]volume=${spec.instGain}[inst];[1:a]adelay=${introDelayMs}|${introDelayMs},volume=${spec.vocalGain}[vox];[inst][vox]amix=inputs=2:duration=longest:dropout_transition=2:normalize=0,loudnorm=I=-14:TP=-1.0:LRA=11,alimiter=limit=0.96`,
    '-ac', '2',
    '-ar', String(SAMPLE_RATE),
    '-c:a', 'pcm_s16le',
    mixWavPath,
  ]);

  // 4. Encode Downloadable 320 kbps MP3s (Mix + Isolated Vocals + Isolated Instrumental)
  const mixMp3Path = path.join(vDir, 'mix.mp3');
  const vocalsFinalWav = path.join(vDir, 'vocals.wav');
  const vocalsMp3Path = path.join(vDir, 'vocals.mp3');
  const instMp3Path = path.join(vDir, 'instrumental.mp3');

  fs.copyFileSync(vocalWavPath, vocalsFinalWav);

  await Promise.all([
    runFfmpeg(['-i', mixWavPath, '-c:a', 'libmp3lame', '-b:a', '320k', mixMp3Path]),
    runFfmpeg(['-i', vocalsFinalWav, '-c:a', 'libmp3lame', '-b:a', '256k', vocalsMp3Path]),
    runFfmpeg(['-i', instWavPath, '-c:a', 'libmp3lame', '-b:a', '256k', instMp3Path]),
  ]);

  // 5. Real waveform peaks from mastered mix WAV + unique cover art
  const waveformPeaks = await computeWaveformFromWav(mixWavPath, 96);
  const statWav = fs.statSync(mixWavPath);
  const durationSec = Number(Math.max(1, (statWav.size - 44) / (SAMPLE_RATE * 4)).toFixed(2));
  const coverArtDataUrl = generateCoverArtDataUrl({
    title,
    artistHandle,
    genre,
    mood,
    bpm: resolvedBpm,
    keyLabel: `${musicalKey} ${musicalScale}`,
    versionIndex,
    versionLabel: spec.versionLabel,
  });

  const ts = Date.now();
  return {
    versionIndex,
    versionLabel: spec.versionLabel,
    productionStyle: spec.productionStyle,
    arrangementNotes: spec.arrangementNotes,
    bpm: resolvedBpm,
    musicalKey,
    musicalScale,
    durationSec,
    coverArtDataUrl,
    waveformPeaks,
    mixMp3Url: `/api/records/audio/${songId}/${versionIndex}?stem=mix&format=mp3&v=${ts}`,
    mixWavUrl: `/api/records/audio/${songId}/${versionIndex}?stem=mix&format=wav&v=${ts}`,
    vocalsMp3Url: `/api/records/audio/${songId}/${versionIndex}?stem=vocals&format=mp3&v=${ts}`,
    vocalsWavUrl: `/api/records/audio/${songId}/${versionIndex}?stem=vocals&format=wav&v=${ts}`,
    instrumentalMp3Url: `/api/records/audio/${songId}/${versionIndex}?stem=instrumental&format=mp3&v=${ts}`,
    instrumentalWavUrl: `/api/records/audio/${songId}/${versionIndex}?stem=instrumental&format=wav&v=${ts}`,
    stemsSupported: true,
    providerEngine,
    generatedAt: new Date().toISOString(),
  };
}

/**
 * Full 3-version background production pipeline!
 */
export async function runFullSongGenerationPipeline({
  songId,
  vocalFilePath,
  customBeatPath,
  title,
  artistHandle,
  genre,
  mood,
  bpm,
  requestedKey,
  requestedScale,
  autoDetectKey,
  fx,
  onProgress,
}) {
  onProgress?.('analyzing_vocals', 12, 'Decoding microphone recording & running automatic key detection...');
  const rawMono = await decodeAudioToMonoFloat32(vocalFilePath);
  if (rawMono.length < SAMPLE_RATE * 0.35) {
    throw new Error('Vocal recording is too short (< 0.4s). Record at least a few words before generating.');
  }

  // Persist raw mono vocal WAV in song folder so individual versions can be regenerated later!
  const songDir = path.join(RECORDS_STORAGE_DIR, songId);
  fs.mkdirSync(songDir, { recursive: true });
  const savedSourceVocal = path.join(songDir, 'source_vocal.wav');
  writeMonoWav(savedSourceVocal, rawMono, SAMPLE_RATE);

  const vocalAnalysis = analyzeVocalPcm(rawMono, SAMPLE_RATE);
  const musicalKey = autoDetectKey ? vocalAnalysis.detectedKey : (requestedKey || vocalAnalysis.detectedKey);
  const musicalScale = autoDetectKey ? vocalAnalysis.detectedScale : (requestedScale || vocalAnalysis.detectedScale);

  onProgress?.(
    'pitch_correction',
    26,
    `Detected ${vocalAnalysis.detectedKey} ${vocalAnalysis.detectedScale} (${Math.round(vocalAnalysis.keyConfidence * 100)}% confidence, ${vocalAnalysis.medianPitchHz} Hz). Applying AutoTune & studio FX...`
  );

  const versions = [];

  onProgress?.('generating_version_1', 42, `Producing Version 1 (${VERSION_SPECS[0].versionLabel})...`);
  versions.push(
    await renderSingleSongVersion({
      songId,
      versionIndex: 1,
      rawMono,
      customBeatPath,
      title,
      artistHandle,
      genre,
      mood,
      bpm,
      musicalKey,
      musicalScale,
      fx,
    })
  );

  onProgress?.('generating_version_2', 64, `Producing Version 2 (${VERSION_SPECS[1].versionLabel})...`);
  versions.push(
    await renderSingleSongVersion({
      songId,
      versionIndex: 2,
      rawMono,
      customBeatPath: null,
      title,
      artistHandle,
      genre,
      mood,
      bpm,
      musicalKey,
      musicalScale,
      fx,
    })
  );

  onProgress?.('generating_version_3', 84, `Producing Version 3 (${VERSION_SPECS[2].versionLabel})...`);
  versions.push(
    await renderSingleSongVersion({
      songId,
      versionIndex: 3,
      rawMono,
      customBeatPath: null,
      title,
      artistHandle,
      genre,
      mood,
      bpm,
      musicalKey,
      musicalScale,
      fx,
    })
  );

  onProgress?.('mastering_exports', 95, 'Finalizing -14 LUFS MP3/WAV masters & isolated vocal/instrumental stems...');

  return {
    vocalAnalysis,
    musicalKey,
    musicalScale,
    versions,
  };
}

/**
 * Regenerate one single version (1, 2, or 3) using the saved source vocal recording.
 */
export async function regenerateSingleVersion({ song, versionIndex, seedOffset }) {
  const songDir = path.join(RECORDS_STORAGE_DIR, song.id);
  const savedSourceVocal = path.join(songDir, 'source_vocal.wav');
  if (!fs.existsSync(savedSourceVocal)) {
    throw new Error('Source vocal recording is no longer cached on disk. Record or upload a fresh vocal take to regenerate.');
  }
  const rawMono = await decodeAudioToMonoFloat32(savedSourceVocal);
  return renderSingleSongVersion({
    songId: song.id,
    versionIndex,
    rawMono,
    customBeatPath: null,
    title: song.title,
    artistHandle: song.ownerHandle,
    genre: song.genre,
    mood: song.mood,
    bpm: song.bpm,
    musicalKey: song.musicalKey,
    musicalScale: song.musicalScale,
    fx: song.fxSettings,
    seedOffset,
  });
}

export function resolveSongAudioFile(songId, versionIndex, stem = 'mix', format = 'mp3') {
  const cleanId = String(songId || '').replace(/[^a-zA-Z0-9_-]/g, '');
  const vNum = Number(versionIndex);
  if (!cleanId || ![1, 2, 3].includes(vNum)) return null;
  const safeStem = ['mix', 'vocals', 'instrumental'].includes(stem) ? stem : 'mix';
  const safeFmt = ['mp3', 'wav'].includes(format) ? format : 'mp3';
  const filePath = path.join(RECORDS_STORAGE_DIR, cleanId, `v${vNum}`, `${safeStem}.${safeFmt}`);
  if (!fs.existsSync(filePath)) return null;
  return {
    filePath,
    mimeType: safeFmt === 'wav' ? 'audio/wav' : 'audio/mpeg',
    ext: safeFmt,
    stem: safeStem,
  };
}

export function deleteSongFiles(songId) {
  const cleanId = String(songId || '').replace(/[^a-zA-Z0-9_-]/g, '');
  if (!cleanId) return;
  const songDir = path.join(RECORDS_STORAGE_DIR, cleanId);
  if (fs.existsSync(songDir)) {
    fs.rmSync(songDir, { recursive: true, force: true });
  }
}

/**
 * Authorized ElevenLabs Voice Profile creation (only with explicit consent + server secret).
 */
export async function createAuthorizedVoiceOnProvider({ uid, displayName, sampleFilePath }) {
  const elevenKey = (process.env.ELEVENLABS_API_KEY || '').trim();
  const sampleMono = await decodeAudioToMonoFloat32(sampleFilePath);
  const sampleDurationSec = Number((sampleMono.length / SAMPLE_RATE).toFixed(2));
  if (sampleDurationSec < 1.0) {
    throw new Error('Voice authorization sample must be at least 1 second long.');
  }

  // Persist user's authorized voice sample privately (deleted immediately on voice profile delete)
  const voiceDir = path.join(RECORDS_STORAGE_DIR, 'voice_profiles', uid.replace(/[^a-zA-Z0-9_-]/g, ''));
  fs.mkdirSync(voiceDir, { recursive: true });
  const storedSamplePath = path.join(voiceDir, 'authorized_sample.wav');
  writeMonoWav(storedSamplePath, sampleMono, SAMPLE_RATE);

  if (elevenKey) {
    try {
      const form = new FormData();
      form.append('name', `CloutRecords_${displayName.slice(0, 28)}_${uid.slice(0, 6)}`);
      form.append('description', 'Authorized CloutQuest user voice profile with explicit consent');
      const wavBytes = fs.readFileSync(storedSamplePath);
      form.append('files', new Blob([wavBytes], { type: 'audio/wav' }), 'authorized_sample.wav');
      const res = await fetch('https://api.elevenlabs.io/v1/voices/add', {
        method: 'POST',
        headers: { 'xi-api-key': elevenKey },
        body: form,
        signal: AbortSignal.timeout(30000),
      });
      if (res.ok) {
        const json = await res.json();
        if (json.voice_id) {
          return {
            provider: 'elevenlabs',
            providerVoiceId: String(json.voice_id),
            sampleDurationSec,
          };
        }
      }
    } catch (err) {
      console.warn('ElevenLabs voice add failed, falling back to authorized_dsp:', err.message);
    }
  }

  return {
    provider: 'authorized_dsp',
    providerVoiceId: undefined,
    sampleDurationSec,
  };
}

export async function deleteAuthorizedVoiceFromProvider(uid, providerVoiceId) {
  const elevenKey = (process.env.ELEVENLABS_API_KEY || '').trim();
  if (elevenKey && providerVoiceId) {
    try {
      await fetch(`https://api.elevenlabs.io/v1/voices/${encodeURIComponent(providerVoiceId)}`, {
        method: 'DELETE',
        headers: { 'xi-api-key': elevenKey },
        signal: AbortSignal.timeout(15000),
      });
    } catch (err) {
      console.warn('ElevenLabs voice delete warning:', err.message);
    }
  }
  const voiceDir = path.join(RECORDS_STORAGE_DIR, 'voice_profiles', String(uid || '').replace(/[^a-zA-Z0-9_-]/g, ''));
  if (fs.existsSync(voiceDir)) {
    fs.rmSync(voiceDir, { recursive: true, force: true });
  }
}
