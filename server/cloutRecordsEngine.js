import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import ffmpegPath from 'ffmpeg-static';
import {
  NOTE_NAMES,
  SAMPLE_RATE,
  detectInstrumentalBpm,
  detectInstrumentalKey,
  ensureReverbImpulseWav,
  getGenreProductionProfile,
  getScaleSemitones,
  measureActiveAudioStats,
  midiToHz,
} from './cloutRecordsDsp.js';
import {
  ensureAiVocalWorkerReady,
  generateAiVocalsViaWorker,
  getAiWorkerStatus,
} from './aiVocalWorkerClient.js';

const FFMPEG_BIN = ffmpegPath || 'ffmpeg';

export const RECORDS_STORAGE_DIR = path.join(os.tmpdir(), 'cloutquest-records-studio');
const IR_STORAGE_DIR = path.join(RECORDS_STORAGE_DIR, 'irs');
fs.mkdirSync(RECORDS_STORAGE_DIR, { recursive: true });
fs.mkdirSync(IR_STORAGE_DIR, { recursive: true });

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
    const filters = execFileSync(FFMPEG_BIN, ['-filters'], { encoding: 'utf8', timeout: 8000 });
    const encoders = execFileSync(FFMPEG_BIN, ['-encoders'], { encoding: 'utf8', timeout: 8000 });
    cachedFfmpegCaps = {
      available: true,
      mp3Supported: encoders.includes('libmp3lame'),
      wavSupported: encoders.includes('pcm_s24le'),
      rubberbandSupported: filters.includes(' rubberband '),
      convolutionReverbSupported: filters.includes(' afir '),
      sidechainSupported: filters.includes(' sidechaincompress '),
    };
  } catch {
    cachedFfmpegCaps = {
      available: false,
      mp3Supported: false,
      wavSupported: false,
      rubberbandSupported: false,
      convolutionReverbSupported: false,
      sidechainSupported: false,
    };
  }
  return cachedFfmpegCaps;
}

export async function getProviderStatus() {
  const caps = getFfmpegCapabilities();
  const aiWorker = await getAiWorkerStatus();
  const stabilityKey = Boolean((process.env.STABILITY_API_KEY || '').trim());
  const replicateKey = Boolean((process.env.REPLICATE_API_TOKEN || '').trim());
  const elevenKey = Boolean((process.env.ELEVENLABS_API_KEY || '').trim());

  const configuredExternal = [];
  if (aiWorker.available) configuredExternal.push('Clout AI Vocal Worker (Kokoro-82M Apache 2.0 + OpenVoice v2 MIT + PyWORLD MIT)');
  if (stabilityKey) configuredExternal.push('Stability AI Stable Audio 2');
  if (replicateKey) configuredExternal.push('Replicate MusicGen');
  if (elevenKey) configuredExternal.push('ElevenLabs Voice API');

  return {
    audioMastering: {
      engine: '48 kHz / 24-bit WAV + 320 kbps MP3 FFmpeg Mastering & IR Convolution Reverb',
      available: caps.available,
      mp3Supported: caps.mp3Supported,
      wavSupported: caps.wavSupported,
      wavBitDepth: 24,
      sampleRate: SAMPLE_RATE,
      rubberbandSupported: caps.rubberbandSupported,
      convolutionReverbSupported: caps.convolutionReverbSupported,
      sidechainSupported: caps.sidechainSupported,
    },
    aiVocalGeneration: aiWorker,
    musicGeneration: {
      activeProvider: aiWorker.available ? 'clout_ai_vocal_worker' : 'missing_ai_worker',
      configuredExternalProviders: configuredExternal,
      commercialUseReady: aiWorker.available,
      fallbackActive: false, // STRICT: never fall back to raw vocal overlays!
      missingExternalDependencies: aiWorker.missingRequirements,
    },
    voiceSynthesis: {
      activeProvider: aiWorker.available
        ? 'openvoice_v2_kokoro_pyworld'
        : elevenKey
        ? 'elevenlabs_voice'
        : 'unconfigured',
      voiceCloningAvailable: aiWorker.available || elevenKey,
      consentRequired: true,
      impersonationBlocked: true,
    },
  };
}

function runFfmpeg(args, timeoutMs = 90000) {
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
      reject(new Error(`FFmpeg audio processing timed out after ${Math.round(timeoutMs / 1000)}s`));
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
      else reject(new Error(`FFmpeg failed (code ${code}): ${stderr.slice(0, 600)}`));
    });
  });
}

/**
 * Decode any audio file (wav/mp3/m4a/mp4/webm/ogg/flac) into 48 kHz mono Float32Array.
 */
export async function decodeAudioToMonoFloat32(inputPath) {
  const rawOut = `${inputPath}.${crypto.randomBytes(3).toString('hex')}.f32.raw`;
  try {
    await runFfmpeg([
      '-i', inputPath,
      '-ac', '1',
      '-ar', String(SAMPLE_RATE),
      '-f', 'f32le',
      rawOut,
    ]);
    const buf = fs.readFileSync(rawOut);
    const samples = new Float32Array(buf.buffer, buf.byteOffset, Math.floor(buf.byteLength / 4));
    return new Float32Array(samples);
  } finally {
    fs.rmSync(rawOut, { force: true });
  }
}

/**
 * Write stereo Float32Array [L, R] into a studio 48 kHz 24-bit PCM WAV file.
 */
export function writeStereoWav(outPath, left, right, sr = SAMPLE_RATE) {
  const length = Math.min(left.length, right.length);
  const bytesPerSample = 3; // 24-bit PCM
  const blockAlign = 2 * bytesPerSample;
  const dataSize = length * blockAlign;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(2, 22); // stereo
  buf.writeUInt32LE(sr, 24);
  buf.writeUInt32LE(sr * blockAlign, 28);
  buf.writeUInt16LE(blockAlign, 32);
  buf.writeUInt16LE(24, 34); // 24-bit
  buf.write('data', 36);
  buf.writeUInt32LE(dataSize, 40);

  let off = 44;
  for (let i = 0; i < length; i++) {
    const l = Math.max(-1, Math.min(1, left[i]));
    const r = Math.max(-1, Math.min(1, right[i]));
    const li = Math.max(-8388608, Math.min(8388607, Math.round(l * 8388607)));
    const ri = Math.max(-8388608, Math.min(8388607, Math.round(r * 8388607)));
    buf[off] = li & 0xff;
    buf[off + 1] = (li >> 8) & 0xff;
    buf[off + 2] = (li >> 16) & 0xff;
    buf[off + 3] = ri & 0xff;
    buf[off + 4] = (ri >> 8) & 0xff;
    buf[off + 5] = (ri >> 16) & 0xff;
    off += 6;
  }
  fs.writeFileSync(outPath, buf);
}

export function writeMonoWav(outPath, mono, sr = SAMPLE_RATE) {
  writeStereoWav(outPath, mono, mono, sr);
}

// ======================================================================================
// 3 GENUINELY DIFFERENT SONG VERSIONS (Melodies, Flows, Arrangements, Mixes)
// ======================================================================================

export const VERSION_SPECS = [
  {
    versionIndex: 1,
    versionLabel: 'Melodic Radio Anthem',
    productionStyle: 'AI-sung melodic hook contour, clean 1-bar radio flow, crisp vocal presence, Plate IR reverb & balanced mix',
    arrangementNotes: 'Original ascending melodic lead, tight rhythmic pocket, subtle hook harmonies & clean call-and-response ad-libs',
    reverbIr: 'plate_clean',
    vocalBiasDb: 2.4,
    targetLufsOffset: 0.0,
  },
  {
    versionIndex: 2,
    versionLabel: 'Atmospheric Harmonic Edition',
    productionStyle: 'AI-sung soaring emotional melody, spacious legato flow, multi-voice diatonic harmonies, Hall IR reverb & ping-pong delay',
    arrangementNotes: 'Different upper-register emotional melody, layered +3rd/+5th/+12 AI vocal choir, floating ad-lib echoes & dreamy atmosphere',
    reverbIr: 'hall_atmospheric',
    vocalBiasDb: 1.9,
    targetLufsOffset: -0.4,
  },
  {
    versionIndex: 3,
    versionLabel: 'Energetic Commercial Bounce',
    productionStyle: 'AI-sung syncopated commercial bounce, independent double-tracked vocal takes, punchy saturation & hot club master',
    arrangementNotes: 'Different rhythmic double-time cadence, wide L/R re-synthesized vocal doubles, hyped ad-libs, deep octave hooks & loud master',
    reverbIr: 'room_punchy',
    vocalBiasDb: 2.9,
    targetLufsOffset: 1.3,
  },
];

function computeDelayTimesMs(bpm, subdivision) {
  const beatMs = (60 / Math.max(65, Math.min(185, bpm || 132))) * 1000;
  if (subdivision === 'quarter') return { leftMs: Math.round(beatMs * 0.5), rightMs: Math.round(beatMs) };
  if (subdivision === 'dotted_eighth') return { leftMs: Math.round(beatMs * 0.75), rightMs: Math.round(beatMs * 1.0) };
  return { leftMs: Math.round(beatMs * 0.5), rightMs: Math.round(beatMs * 0.75) };
}

function percentToDbOffset(pct, defaultPct = 100) {
  const v = Math.max(5, Math.min(180, Number(pct ?? defaultPct)));
  return Number((20 * Math.log10(v / 100)).toFixed(2));
}

/**
 * FFmpeg Studio Vocal Mixing & Mastering Bus (strictly mixing/FX/export — NEVER substitutes for AI generation).
 * Combines the newly AI-generated 48 kHz 24-bit stems (lead, harmonies, doubles, ad-libs)
 * with noise cleanup, compression, EQ, de-essing, saturation, IR convolution reverb, and BPM ping-pong delay.
 */
async function mixGeneratedAiVocalStems({
  aiVersionResult,
  workDir,
  bpm,
  genre,
  fx,
  versionVariant, // 1 | 2 | 3
}) {
  const caps = getFfmpegCapabilities();
  const genreProf = getGenreProductionProfile(genre);

  const vocalEnergy = Math.max(0, Math.min(100, Number(fx.vocalEnergy ?? 72)));
  const vocalClarity = Math.max(0, Math.min(100, Number(fx.vocalClarity ?? 76)));
  const harmonyIntensity = Math.max(0, Math.min(100, Number(fx.harmonyIntensity ?? fx.harmoniesMix ?? 48)));
  const reverbSlider = Math.max(0, Math.min(100, Number(fx.reverbMix ?? 36)));
  const delaySlider = Math.max(0, Math.min(100, Number(fx.delayMix ?? 26)));

  const irPreset =
    versionVariant === 2 ? 'hall_atmospheric' : versionVariant === 3 ? 'room_punchy' : genreProf.reverbPreset;
  const irPath = ensureReverbImpulseWav(IR_STORAGE_DIR, irPreset, SAMPLE_RATE);

  // Version-specific studio mixing personality
  let reverbWet;
  let delayWet;
  let stereoSide;
  let harmGain;
  let dblGain;
  let adlibGain;

  if (versionVariant === 1) {
    reverbWet = Math.max(0.18, Math.min(0.55, (reverbSlider / 100) * 0.65 + 0.14));
    delayWet = Math.max(0.12, Math.min(0.40, (delaySlider / 100) * 0.55 + 0.08));
    stereoSide = 1.18;
    harmGain = Math.max(0.10, (harmonyIntensity / 100) * 0.42);
    dblGain = Math.max(0.12, (harmonyIntensity / 100) * 0.34);
    adlibGain = 0.48;
  } else if (versionVariant === 2) {
    reverbWet = Math.max(0.56, Math.min(0.95, (reverbSlider / 100) * 0.55 + 0.46));
    delayWet = Math.max(0.36, Math.min(0.68, (delaySlider / 100) * 0.55 + 0.28));
    stereoSide = 1.56;
    harmGain = Math.max(0.44, (harmonyIntensity / 100) * 0.72 + 0.22);
    dblGain = Math.max(0.18, (harmonyIntensity / 100) * 0.36);
    adlibGain = 0.68;
  } else {
    reverbWet = Math.max(0.14, Math.min(0.36, (reverbSlider / 100) * 0.40 + 0.10));
    delayWet = Math.max(0.22, Math.min(0.48, (delaySlider / 100) * 0.55 + 0.16));
    stereoSide = 1.44;
    harmGain = Math.max(0.24, (harmonyIntensity / 100) * 0.48 + 0.14);
    dblGain = Math.max(0.52, (harmonyIntensity / 100) * 0.58 + 0.30);
    adlibGain = 0.74;
  }

  const eqLow = Number(fx.eqLowDb ?? 0);
  const eqMid = Number(fx.eqMidDb ?? 0);
  const eqHigh = Number(fx.eqHighDb ?? 0);
  const clarityShift = ((vocalClarity - 50) / 50) * 3.0; // -3dB..+3dB presence & air
  const energyCompExtra = ((vocalEnergy - 50) / 50) * 2.0;

  const mudCut = Math.max(-6, Math.min(3, genreProf.mudCutDb + eqLow * 0.4)).toFixed(1);
  const presenceDb = Math.max(-4, Math.min(8, genreProf.presenceDb * 0.75 + eqMid * 0.5 + clarityShift + (versionVariant === 3 ? 1.5 : 0))).toFixed(1);
  const airDb = Math.max(-4, Math.min(8.5, genreProf.airDb * 0.8 + eqHigh * 0.5 + clarityShift * 1.1 + (versionVariant === 2 ? -0.6 : 1.0))).toFixed(1);

  const compThresh = Math.max(-28, Math.min(-14, genreProf.compThresholdDb - (versionVariant === 3 ? 2.5 : 0) - energyCompExtra)).toFixed(1);
  const compRatio = Math.max(2.4, Math.min(8.5, genreProf.compRatio * (versionVariant === 3 ? 1.2 : 1.0))).toFixed(1);
  const deessI = Math.max(0.18, Math.min(0.85, ((fx.deEsser ?? 58) / 100) * 0.55 + genreProf.deessIntensity * 0.45)).toFixed(2);
  const nrFloor = Math.max(-54, Math.min(-28, -28 - Math.round(((fx.noiseReduction ?? 62) / 100) * 22)));

  const leadStrip = [
    `highpass=f=${genreProf.highpassHz}`,
    `afftdn=nr=10:nf=${nrFloor}:tn=1`,
    `equalizer=f=${genreProf.mudCutFreq}:width_type=q:w=1.2:g=${mudCut}`,
    `equalizer=f=540:width_type=q:w=1.4:g=-1.2`,
    `equalizer=f=${genreProf.presenceFreq}:width_type=q:w=1.1:g=${presenceDb}`,
    `treble=g=${airDb}:f=${genreProf.airFreq}`,
    `acompressor=threshold=${compThresh}dB:ratio=${compRatio}:attack=6:release=70:knee=4:makeup=2.8`,
    `deesser=i=${deessI}:m=0.55:f=0.55:s=o`,
    `acompressor=threshold=-17dB:ratio=2.6:attack=18:release=140:knee=5:makeup=1.8`,
  ];

  // Warm analog saturation for punch/energy on Version 3 or high Vocal Energy
  if (versionVariant === 3 || vocalEnergy >= 78) {
    const satThresh = versionVariant === 3 ? '0.80' : '0.88';
    leadStrip.push(`asoftclip=type=tanh:threshold=${satThresh}`);
  }

  // Optional manual pitch shift (e.g. Deep Vocals)
  const shiftSemi = Number(fx.pitchShiftSemitones || 0);
  if (Math.abs(shiftSemi) >= 0.25 && caps.rubberbandSupported) {
    leadStrip.push(`rubberband=pitch=${Math.pow(2, shiftSemi / 12).toFixed(4)}:formant=preserved`);
  }

  const delaySubdiv = versionVariant === 2 ? 'dotted_eighth' : versionVariant === 3 ? 'eighth' : genreProf.delaySubdivision;
  const { leftMs, rightMs } = computeDelayTimesMs(bpm, delaySubdiv);
  const dL = Math.max(85, Math.min(720, leftMs));
  const dR = Math.max(120, Math.min(920, rightMs));
  const dFeedback = versionVariant === 2 ? 0.48 : versionVariant === 3 ? 0.30 : 0.24;

  // Build clean 48 kHz 24-bit multi-stem studio mixgraph:
  // [0:a]=AI Lead, [1:a]=Reverb IR, [2:a]=AI Harmonies, [3:a]=AI Doubles, [4:a]=AI Ad-Libs
  const tailPadSec = versionVariant === 2 ? '2.4' : versionVariant === 1 ? '1.3' : '1.0';
  const fcParts = [
    `[0:a]${leadStrip.join(',')},pan=stereo|c0=c0|c1=c0[lead_clean]`,
    `[2:a]highpass=f=220,lowpass=f=7600,acompressor=threshold=-22dB:ratio=4:attack=10:release=110,volume=${harmGain.toFixed(2)}[harm_clean]`,
    `[3:a]highpass=f=200,lowpass=f=8800,acompressor=threshold=-21dB:ratio=5:attack=6:release=80,volume=${dblGain.toFixed(2)}[dbl_clean]`,
    `[4:a]highpass=f=320,lowpass=f=6800,acompressor=threshold=-22dB:ratio=4:attack=8:release=90,volume=${adlibGain.toFixed(2)}[adlib_clean]`,
  ];

  // Add octave shimmer on Version 2 or deep commercial sub-octave backing on Version 3 via RubberBand!
  const mixInputs = ['[lead_clean]', '[harm_clean]', '[dbl_clean]', '[adlib_clean]'];
  if (caps.rubberbandSupported && versionVariant === 2 && harmonyIntensity >= 20) {
    fcParts.push(`[harm_clean]asplit=2[harm_m][harm_oct_in]`);
    fcParts.push(`[harm_oct_in]rubberband=pitch=2.0000:formant=preserved,highpass=f=450,lowpass=f=8500,volume=0.32[harm_shimmer]`);
    mixInputs[1] = '[harm_m]';
    mixInputs.push('[harm_shimmer]');
  } else if (caps.rubberbandSupported && versionVariant === 3) {
    fcParts.push(`[dbl_clean]asplit=2[dbl_m][dbl_sub_in]`);
    fcParts.push(`[dbl_sub_in]rubberband=pitch=0.5000:formant=preserved,highpass=f=120,lowpass=f=2200,volume=0.30[dbl_sub]`);
    mixInputs[2] = '[dbl_m]';
    mixInputs.push('[dbl_sub]');
  }

  fcParts.push(
    `${mixInputs.join('')}amix=inputs=${mixInputs.length}:normalize=0:duration=longest,apad=pad_dur=${tailPadSec},asplit=3[dry_bus][rev_in][del_in]`
  );

  // Genuine 48 kHz Studio Convolution Reverb Send (irnorm=-1 keeps true acoustic hall/plate energy!)
  if (caps.convolutionReverbSupported) {
    const revLp = versionVariant === 2 ? 8200 : versionVariant === 3 ? 5200 : 7000;
    const revBusGain = (versionVariant === 2 ? reverbWet * 1.4 : versionVariant === 3 ? reverbWet * 0.62 : reverbWet * 0.92).toFixed(2);
    fcParts.push(
      `[rev_in]highpass=f=240,lowpass=f=${revLp}[rev_eq];` +
      `[rev_eq][1:a]afir=dry=0:wet=10:irnorm=-1,volume=${revBusGain}[rev_wet]`
    );
  } else {
    fcParts.push(
      `[rev_in]highpass=f=240,lowpass=f=6500,aecho=0.8:0.85:45|95|170:0.42|0.34|0.24,volume=${reverbWet.toFixed(2)}[rev_wet]`
    );
  }

  // Pure-Wet BPM-Synced Stereo Ping-Pong Delay Send
  const delayBusGain = (versionVariant === 2 ? delayWet * 0.95 : versionVariant === 3 ? delayWet * 0.65 : delayWet * 0.52).toFixed(2);
  fcParts.push(
    `[del_in]highpass=f=360,lowpass=f=4200,asplit=2[dl_src][dr_src];` +
    `[dl_src]adelay=${dL}|${dL},aecho=0.9:0.78:${dL * 2}:${dFeedback.toFixed(2)},pan=stereo|c0=c0|c1=0.22*c0[del_l];` +
    `[dr_src]adelay=${dR}|${dR},aecho=0.9:0.78:${dR * 2}:${dFeedback.toFixed(2)},pan=stereo|c0=0.22*c1|c1=c1[del_r];` +
    `[del_l][del_r]amix=inputs=2:normalize=0:duration=first,volume=${delayBusGain}[del_wet]`
  );

  fcParts.push(
    `[dry_bus][rev_wet][del_wet]amix=inputs=3:normalize=0:duration=first,` +
    `stereotools=mlev=1.0:slev=${stereoSide.toFixed(2)},` +
    `alimiter=limit=0.95:attack=3:release=50[vocal_out]`
  );

  const mixedVocalPath = path.join(workDir, `vocal_mixed_v${versionVariant}.wav`);
  await runFfmpeg([
    '-i', aiVersionResult.leadWavPath,
    '-i', irPath,
    '-i', aiVersionResult.harmoniesWavPath,
    '-i', aiVersionResult.doublesWavPath,
    '-i', aiVersionResult.adlibsWavPath,
    '-filter_complex', fcParts.join(';'),
    '-map', '[vocal_out]',
    '-ac', '2',
    '-ar', String(SAMPLE_RATE),
    '-c:a', 'pcm_s24le',
    mixedVocalPath,
  ]);

  return {
    vocalWavPath: mixedVocalPath,
    dspSummary: {
      autotuneIntensity: Number(fx.autotuneIntensity ?? 78),
      retuneSpeedMs: Number(fx.retuneSpeedMs ?? 12),
      vocalEnergy,
      melodyComplexity: Number(fx.melodyComplexity ?? 65),
      vocalClarity,
      harmonyIntensity,
      reverbPreset: irPreset,
      reverbWet: Number(reverbWet.toFixed(2)),
      delayMs: `${dL}/${dR}ms`,
      delayWet: Number(delayWet.toFixed(2)),
      stereoSideLevel: stereoSide,
      genreProfile: genreProf.label,
      flowStyle: aiVersionResult.flowStyle,
      melodySample: aiVersionResult.melodySample,
      linesPerformed: aiVersionResult.linesPerformed,
      aiModelStack: aiVersionResult.modelStack,
    },
  };
}

// ======================================================================================
// INSTRUMENTAL PREPARATION (48 kHz / 24-bit)
// ======================================================================================

function generateAtmosphericPadBedWav(outPath, { rootKey, scale, bpm, durationSec, seed = 42 }) {
  const safeDur = Math.max(6, Math.min(240, durationSec));
  const totalSamples = Math.floor(safeDur * SAMPLE_RATE);
  const left = new Float32Array(totalSamples);
  const right = new Float32Array(totalSamples);
  const rootPc = Math.max(0, NOTE_NAMES.indexOf(rootKey));
  const scaleIv = getScaleSemitones(scale);
  const barSec = (60 / Math.max(65, Math.min(185, bpm || 120))) * 4;
  const prog = [0, 3, 5, 4];

  const numBars = Math.ceil(safeDur / barSec);
  for (let bar = 0; bar < numBars; bar++) {
    const startSample = Math.floor(bar * barSec * SAMPLE_RATE);
    const durSamples = Math.floor(barSec * SAMPLE_RATE);
    const deg = prog[bar % prog.length];
    const notes = [
      48 + rootPc + scaleIv[deg % 7],
      48 + rootPc + scaleIv[(deg + 2) % 7] + (deg + 2 >= 7 ? 12 : 0),
      48 + rootPc + scaleIv[(deg + 4) % 7] + (deg + 4 >= 7 ? 12 : 0),
      60 + rootPc + scaleIv[(deg + 6) % 7],
    ];
    const freqs = notes.map(midiToHz);
    const phasesL = freqs.map((_, idx) => ((seed + idx * 1.7) % 6.28));
    const phasesR = freqs.map((_, idx) => ((seed + idx * 2.3 + 1.1) % 6.28));

    for (let i = 0; i < durSamples && startSample + i < totalSamples; i++) {
      const t = i / SAMPLE_RATE;
      const att = Math.min(1, t / 0.35);
      const rel = Math.min(1, (durSamples - i) / (0.35 * SAMPLE_RATE));
      const env = att * rel * 0.13;
      let sL = 0;
      let sR = 0;
      for (let n = 0; n < freqs.length; n++) {
        phasesL[n] += (2 * Math.PI * freqs[n]) / SAMPLE_RATE;
        phasesR[n] += (2 * Math.PI * freqs[n] * 1.0035) / SAMPLE_RATE;
        sL += Math.sin(phasesL[n]) * 0.72 + Math.sin(phasesL[n] * 2) * 0.18;
        sR += Math.sin(phasesR[n]) * 0.72 + Math.sin(phasesR[n] * 2) * 0.18;
      }
      left[startSample + i] += (sL / freqs.length) * env;
      right[startSample + i] += (sR / freqs.length) * env;
    }
  }
  writeStereoWav(outPath, left, right, SAMPLE_RATE);
}

async function prepareCustomBeatForVersion({
  customBeatPath,
  outPath,
  workDir,
  versionIndex,
  targetDurationSec,
  musicalKey,
  musicalScale,
  bpm,
}) {
  const caps = getFfmpegCapabilities();
  const safeDur = Math.max(8, Math.min(240, targetDurationSec));
  const fadeOutStart = Math.max(1, safeDur - 1.5).toFixed(2);

  if (versionIndex === 1) {
    await runFfmpeg([
      '-stream_loop', '-1',
      '-i', customBeatPath,
      '-t', safeDur.toFixed(2),
      '-af',
      `highpass=f=28,equalizer=f=2800:width_type=q:w=1.1:g=-2.2,equalizer=f=120:width_type=q:w=1.0:g=0.8,afade=t=out:st=${fadeOutStart}:d=1.4`,
      '-ac', '2',
      '-ar', String(SAMPLE_RATE),
      '-c:a', 'pcm_s24le',
      outPath,
    ]);
    return 'Selected Beat + Clean Radio Pocket';
  }

  if (versionIndex === 2) {
    const padPath = path.join(workDir, 'atm_pad_v2.wav');
    generateAtmosphericPadBedWav(padPath, { rootKey: musicalKey, scale: musicalScale, bpm, durationSec: safeDur, seed: 7331 });
    const hallIrPath = ensureReverbImpulseWav(IR_STORAGE_DIR, 'hall_atmospheric', SAMPLE_RATE);

    if (caps.convolutionReverbSupported) {
      await runFfmpeg([
        '-stream_loop', '-1',
        '-i', customBeatPath,
        '-i', padPath,
        '-i', hallIrPath,
        '-t', safeDur.toFixed(2),
        '-filter_complex',
        `[0:a]highpass=f=32,lowpass=f=13500,equalizer=f=2600:width_type=q:w=1.0:g=-2.8,asplit=2[b_dry][b_rev_in];` +
        `[b_rev_in]highpass=f=320,lowpass=f=5600[b_rev_eq];` +
        `[b_rev_eq][2:a]afir=dry=0:wet=10:irnorm=-1,volume=0.32[b_rev];` +
        `[1:a]highpass=f=160,lowpass=f=4500,volume=0.40[pad];` +
        `[b_dry][b_rev][pad]amix=inputs=3:normalize=0:duration=first,stereotools=mlev=0.95:slev=1.35,afade=t=out:st=${fadeOutStart}:d=1.4[out]`,
        '-map', '[out]',
        '-ac', '2',
        '-ar', String(SAMPLE_RATE),
        '-c:a', 'pcm_s24le',
        outPath,
      ]);
    } else {
      await runFfmpeg([
        '-stream_loop', '-1',
        '-i', customBeatPath,
        '-i', padPath,
        '-t', safeDur.toFixed(2),
        '-filter_complex',
        `[0:a]highpass=f=32,lowpass=f=13500,equalizer=f=2600:width_type=q:w=1.0:g=-2.8[b_dry];` +
        `[1:a]volume=0.40[pad];` +
        `[b_dry][pad]amix=inputs=2:normalize=0:duration=first,stereotools=mlev=0.95:slev=1.35,afade=t=out:st=${fadeOutStart}:d=1.4[out]`,
        '-map', '[out]',
        '-ac', '2',
        '-ar', String(SAMPLE_RATE),
        '-c:a', 'pcm_s24le',
        outPath,
      ]);
    }
    return 'Selected Beat + Atmospheric Spatial Flip';
  }

  await runFfmpeg([
    '-stream_loop', '-1',
    '-i', customBeatPath,
    '-t', safeDur.toFixed(2),
    '-af',
    `highpass=f=30,equalizer=f=62:width_type=q:w=1.1:g=2.8,equalizer=f=2600:width_type=q:w=1.1:g=-2.4,treble=g=2.2:f=9500,` +
    `crystalizer=i=1.6,acompressor=threshold=-16dB:ratio=3.0:attack=10:release=85:makeup=2.0,` +
    `stereotools=mlev=1.0:slev=1.26,asoftclip=type=tanh:threshold=0.88,afade=t=out:st=${fadeOutStart}:d=1.4`,
    '-ac', '2',
    '-ar', String(SAMPLE_RATE),
    '-c:a', 'pcm_s24le',
    outPath,
  ]);
  return 'Selected Beat + Energetic Commercial Punch';
}

// ======================================================================================
// BUILT-IN 48 kHz 24-BIT MULTI-GENRE INSTRUMENTAL SYNTHESIZER (when no custom beat uploaded)
// ======================================================================================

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
  const progressionsByVersion = {
    1: [0, 5, 3, 4],
    2: [0, 3, 5, 6],
    3: [0, 2, 5, 4],
  };
  const prog = progressionsByVersion[versionIndex] || progressionsByVersion[1];
  const bpm = Math.max(68, Math.min(176, Number(baseBpm) || 128));
  const g = String(genre || 'Melodic rap').toLowerCase();

  let drumStyle = 'trap';
  let synthTimbre = 'epiano';
  let bassDrive = 1.6;
  let hihatDensity = 0.65;
  let swing = 0.04;

  if (g.includes('melodic')) {
    drumStyle = 'trap';
    synthTimbre = versionIndex === 2 ? 'dark_pad' : versionIndex === 3 ? 'bell_pluck' : 'epiano';
    bassDrive = 1.8;
    hihatDensity = 0.72;
  } else if (g === 'trap') {
    drumStyle = 'trap';
    synthTimbre = versionIndex === 2 ? 'dark_pad' : 'bell_pluck';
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
    synthTimbre = versionIndex === 2 ? 'dark_pad' : 'epiano';
    bassDrive = 1.2;
    hihatDensity = 0.45;
    swing = 0.1;
  } else if (g === 'pop' || g === 'edm') {
    drumStyle = 'four_on_floor';
    synthTimbre = g === 'edm' || versionIndex === 3 ? 'supersaw' : 'bell_pluck';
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
    synthTimbre = g === 'rock' || versionIndex === 3 ? 'rock_guitar' : 'dark_pad';
    bassDrive = 2.5;
    hihatDensity = 0.65;
  }

  return { rootPc, scaleIv, prog, bpm, drumStyle, synthTimbre, bassDrive, hihatDensity, swing };
}

function synthesizeGenreInstrumentalWav(outPath, { genre, bpm, musicalKey, musicalScale, durationSec, versionIndex, seed }) {
  const safeDur = Math.max(10, Math.min(200, Math.ceil(durationSec + 2.0)));
  const totalSamples = Math.floor(safeDur * SAMPLE_RATE);
  const left = new Float32Array(totalSamples);
  const right = new Float32Array(totalSamples);

  const prof = buildGenreProfile(genre, versionIndex, bpm, musicalKey, musicalScale);
  const rand = seededRand(seed + versionIndex * 7919);

  const stepSec = 60 / prof.bpm / 4;
  const totalSteps = Math.ceil(safeDur / stepSec);

  const addKick = (startSample, gain = 0.85, punchFreq = 135, endFreq = 44) => {
    const durSamples = Math.floor(0.24 * SAMPLE_RATE);
    const vBoost = versionIndex === 3 ? 1.12 : versionIndex === 2 ? 0.86 : 1.0;
    for (let i = 0; i < durSamples && startSample + i < totalSamples; i++) {
      const t = i / SAMPLE_RATE;
      const env = Math.exp(-t * 14.5);
      const f = endFreq + (punchFreq - endFreq) * Math.exp(-t * 42);
      const click = i < 180 ? (1 - i / 180) * 0.25 : 0;
      const s = Math.tanh((Math.sin(2 * Math.PI * f * t) + click) * 1.45) * env * gain * vBoost;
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
    const vDrive = versionIndex === 3 ? drive * 1.25 : versionIndex === 2 ? drive * 0.8 : drive;
    for (let i = 0; i < durSamples && startSample + i < totalSamples; i++) {
      const t = i / SAMPLE_RATE;
      const frac = i / Math.max(1, durSamples);
      const f =
        freqGlide > 0 && frac > 0.62
          ? freqStart + (freqGlide - freqStart) * ((frac - 0.62) / 0.38)
          : freqStart + 38 * Math.exp(-t * 48);
      phase += (2 * Math.PI * f) / SAMPLE_RATE;
      const attack = Math.min(1, i / 140);
      const release = Math.min(1, (durSamples - i) / 600);
      const decay = Math.exp(-t * 1.9);
      const raw = Math.sin(phase) + 0.22 * Math.sin(phase * 2);
      const s = Math.tanh(raw * vDrive) * attack * release * decay * gain;
      left[startSample + i] += s;
      right[startSample + i] += s;
    }
  };

  const addChordPad = (startSample, durSec, midiNotes, timbre, gain = 0.22) => {
    const durSamples = Math.floor(durSec * SAMPLE_RATE);
    const freqs = midiNotes.map(midiToHz);
    const phasesL = freqs.map(() => rand() * Math.PI * 2);
    const phasesR = freqs.map(() => rand() * Math.PI * 2);
    const detune = timbre === 'supersaw' ? 1.006 : timbre === 'dark_pad' ? 1.0045 : 1.002;

    for (let i = 0; i < durSamples && startSample + i < totalSamples; i++) {
      const t = i / SAMPLE_RATE;
      const attack = Math.min(1, t / (timbre === 'dark_pad' ? 0.24 : 0.025));
      const release = Math.min(1, (durSamples - i) / (0.18 * SAMPLE_RATE));
      const decay = timbre === 'bell_pluck' ? Math.exp(-t * 4.2) : timbre === 'epiano' ? Math.exp(-t * 1.15) : 0.88;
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
          sumL += Math.sin(phasesL[n]) + 0.28 * Math.sin(phasesL[n] * 2) + 0.1 * Math.sin(phasesL[n] * 3);
          sumR += Math.sin(phasesR[n]) + 0.28 * Math.sin(phasesR[n] * 2) + 0.1 * Math.sin(phasesR[n] * 3);
        }
      }

      const env = attack * release * decay * (gain / Math.max(1, freqs.length * 0.72));
      left[startSample + i] += sumL * env;
      right[startSample + i] += sumR * env;
    }
  };

  const addMelodyPluck = (startSample, durSec, midi, gain = 0.16, pan = -0.22) => {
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

  for (let step = 0; step < totalSteps; step++) {
    const bar = Math.floor(step / 16);
    const stepInBar = step % 16;
    const isOutro = step > totalSteps - 16;
    const swingOffset = step % 2 === 1 ? prof.swing * stepSec : 0;
    const samplePos = Math.floor((step * stepSec + swingOffset) * SAMPLE_RATE);
    if (samplePos >= totalSamples) break;

    const degree = prof.prog[bar % prof.prog.length];
    const chordRootMidi = 48 + prof.rootPc + prof.scaleIv[degree % prof.scaleIv.length];
    const thirdMidi = 48 + prof.rootPc + prof.scaleIv[(degree + 2) % prof.scaleIv.length] + (degree + 2 >= 7 ? 12 : 0);
    const fifthMidi = 48 + prof.rootPc + prof.scaleIv[(degree + 4) % prof.scaleIv.length] + (degree + 4 >= 7 ? 12 : 0);
    const seventhMidi = 48 + prof.rootPc + prof.scaleIv[(degree + 6) % prof.scaleIv.length] + (degree + 6 >= 7 ? 12 : 0);

    if (stepInBar === 0) {
      const chordNotes =
        versionIndex === 2
          ? [chordRootMidi, thirdMidi, fifthMidi, seventhMidi]
          : [chordRootMidi + 12, thirdMidi + 12, fifthMidi + 12];
      addChordPad(samplePos, stepSec * 15.5, chordNotes, prof.synthTimbre, isOutro ? 0.14 : versionIndex === 2 ? 0.26 : 0.22);
    } else if (versionIndex === 3 && stepInBar === 10 && !isOutro) {
      addChordPad(samplePos, stepSec * 5.2, [chordRootMidi + 12, thirdMidi + 12, fifthMidi + 12], prof.synthTimbre, 0.16);
    }

    const melodyPattern =
      versionIndex === 1 ? [0, 3, 6, 10, 12] : versionIndex === 2 ? [0, 4, 8, 12] : [0, 2, 4, 7, 10, 14];
    if (melodyPattern.includes(stepInBar) && !isOutro) {
      const idx = (degree + stepInBar + versionIndex) % prof.scaleIv.length;
      const melMidi = 60 + prof.rootPc + prof.scaleIv[idx] + (versionIndex === 3 ? 12 : 0);
      addMelodyPluck(samplePos, stepSec * 2.2, melMidi, 0.13, stepInBar % 4 === 0 ? -0.32 : 0.32);
    }

    if (isOutro) continue;

    const bassMidi = chordRootMidi - 12;
    const glideMidi = prof.drumStyle === 'drill' ? bassMidi + 12 : bassMidi + 7;

    if (prof.drumStyle === 'trap' || prof.drumStyle === 'rage') {
      if (stepInBar === 0 || stepInBar === 6 || (stepInBar === 10 && versionIndex !== 2) || (stepInBar === 14 && versionIndex === 3)) {
        addKick(samplePos, 0.88);
        add808Bass(samplePos, stepSec * 5.2, midiToHz(bassMidi), stepInBar === 10 ? midiToHz(glideMidi) : 0, prof.bassDrive, 0.62);
      }
      if (stepInBar === 8) addSnare(samplePos, 0.62, true);
      if (stepInBar % 2 === 0 || (versionIndex === 3 && stepInBar >= 12)) {
        addHat(samplePos, stepInBar % 4 === 0 ? 0.24 : 0.16, stepInBar === 14, stepInBar % 4 === 0 ? -0.2 : 0.24);
      }
      if (stepInBar === 13 && prof.hihatDensity > 0.7) {
        addHat(samplePos + Math.floor((stepSec * SAMPLE_RATE) / 2), 0.14, false, 0.3);
      }
    } else if (prof.drumStyle === 'drill') {
      if (stepInBar === 0 || stepInBar === 6 || stepInBar === 12) {
        addKick(samplePos, 0.9);
        add808Bass(samplePos, stepSec * 5.0, midiToHz(bassMidi), stepInBar === 12 ? midiToHz(glideMidi) : 0, prof.bassDrive, 0.66);
      }
      if (stepInBar === 8 || stepInBar === 14) addSnare(samplePos, 0.64, true);
      if ([0, 3, 6, 8, 11, 14].includes(stepInBar)) addHat(samplePos, 0.22, stepInBar === 11, 0.22);
    } else if (prof.drumStyle === 'jersey') {
      if ([0, 4, 8, 11, 14].includes(stepInBar)) {
        addKick(samplePos, 0.92, 160, 48);
        if (stepInBar === 0 || stepInBar === 8) add808Bass(samplePos, stepSec * 3.8, midiToHz(bassMidi), 0, 2.0, 0.56);
      }
      if (stepInBar === 4 || stepInBar === 12) addSnare(samplePos, 0.52, true);
      if (stepInBar % 2 === 0) addHat(samplePos, 0.18, false, -0.2);
    } else if (prof.drumStyle === 'dembow') {
      if (stepInBar % 4 === 0) {
        addKick(samplePos, 0.88);
        if (stepInBar === 0 || stepInBar === 8) add808Bass(samplePos, stepSec * 7.2, midiToHz(bassMidi), 0, 1.6, 0.58);
      }
      if ([3, 6, 11, 14].includes(stepInBar)) addSnare(samplePos, 0.56, true);
      if (stepInBar % 2 === 0) addHat(samplePos, 0.14, false, 0.2);
    } else if (prof.drumStyle === 'afrobeat') {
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
      if (stepInBar === 0 || stepInBar === 7 || stepInBar === 10) {
        addKick(samplePos, 0.84);
        add808Bass(samplePos, stepSec * 5.8, midiToHz(bassMidi), 0, prof.bassDrive, 0.54);
      }
      if (stepInBar === 4 || stepInBar === 12) addSnare(samplePos, 0.58, false);
      if (stepInBar % 2 === 0) addHat(samplePos, 0.18, stepInBar === 14, 0.15);
    }
  }

  const fadeSamples = Math.floor(1.4 * SAMPLE_RATE);
  for (let i = 0; i < totalSamples; i++) {
    let fade = 1.0;
    if (i > totalSamples - fadeSamples) fade = Math.max(0, (totalSamples - i) / fadeSamples);
    left[i] = Math.tanh(left[i] * 0.78) * fade;
    right[i] = Math.tanh(right[i] * 0.78) * fade;
  }

  writeStereoWav(outPath, left, right, SAMPLE_RATE);
  return { bpm: prof.bpm, durationSec: safeDur };
}

/**
 * Compute 96-bar normalized waveform peaks from a rendered 48 kHz 24-bit WAV file.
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

export function generateCoverArtDataUrl({ title, artistHandle, genre, mood, bpm, keyLabel, versionIndex, versionLabel }) {
  const palettes = [
    { bg1: '#15082e', bg2: '#050816', c1: '#00e5ff', c2: '#a855f7', c3: '#f5c542' },
    { bg1: '#091a2e', bg2: '#050612', c1: '#38bdf8', c2: '#c084fc', c3: '#a855f7' },
    { bg1: '#280818', bg2: '#080510', c1: '#f43f5e', c2: '#f5c542', c3: '#fb923c' },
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
  <text x="416" y="47" font-family="sans-serif" font-size="13" font-weight="700" fill="${p.c2}" text-anchor="middle">SONG 0${versionIndex}</text>
  <text x="256" y="400" font-family="sans-serif" font-size="30" font-weight="800" fill="#ffffff" text-anchor="middle">${esc(title)}</text>
  <text x="256" y="432" font-family="sans-serif" font-size="16" font-weight="700" fill="${p.c2}" text-anchor="middle">@${esc(artistHandle)} • ${esc(genre)}</text>
  <text x="256" y="462" font-family="sans-serif" font-size="13" font-weight="600" fill="#cbd5e1" text-anchor="middle">${esc(versionLabel)} • ${bpm} BPM • ${esc(keyLabel)}</text>
  <text x="256" y="488" font-family="sans-serif" font-size="11" fill="#94a3b8" text-anchor="middle">${esc(mood)}</text>
</svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;
}

/**
 * Mix & master one newly AI-generated song version into 48 kHz 24-bit WAV + 320 kbps MP3!
 */
async function masterGeneratedAiVersion({
  songId,
  versionIndex,
  aiVersionResult,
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
  const caps = getFfmpegCapabilities();
  const spec = VERSION_SPECS.find((v) => v.versionIndex === versionIndex) || VERSION_SPECS[0];
  const genreProf = getGenreProductionProfile(genre);
  const songDir = path.join(RECORDS_STORAGE_DIR, songId);
  const vDir = path.join(songDir, `v${versionIndex}`);
  fs.mkdirSync(vDir, { recursive: true });

  // 1. Mix the brand-new AI vocal stems (lead + harmonies + doubles + ad-libs) through 48kHz studio bus
  const { vocalWavPath, dspSummary } = await mixGeneratedAiVocalStems({
    aiVersionResult,
    workDir: vDir,
    bpm,
    genre,
    fx,
    versionVariant: versionIndex,
  });

  // 2. Prepare 48 kHz 24-bit instrumental matched to the generated vocal's full duration
  const instWavPath = path.join(vDir, 'instrumental.wav');
  const vocalDurationSec = Math.max(6, Number(aiVersionResult.durationSec) || 12);
  const targetMixDurationSec = vocalDurationSec + 2.2;
  let beatLabel = `Clout ${genreProf.label} 48kHz Synth`;

  if (customBeatPath && fs.existsSync(customBeatPath)) {
    beatLabel = await prepareCustomBeatForVersion({
      customBeatPath,
      outPath: instWavPath,
      workDir: vDir,
      versionIndex,
      targetDurationSec: targetMixDurationSec,
      musicalKey,
      musicalScale,
      bpm,
    });
  } else {
    const seed = crypto
      .createHash('sha256')
      .update(`${songId}-${versionIndex}-${seedOffset}-${genre}-${title}`)
      .digest()
      .readUInt32BE(0);
    synthesizeGenreInstrumentalWav(instWavPath, {
      genre,
      bpm,
      musicalKey,
      musicalScale,
      durationSec: targetMixDurationSec,
      versionIndex,
      seed,
    });
  }

  // 3. Automatic Vocal-to-Instrumental Balancing + User Vocal Volume & Instrumental Volume Controls + Sidechain Glue
  const [vocalCheckMono, instCheckMono] = await Promise.all([
    decodeAudioToMonoFloat32(vocalWavPath),
    decodeAudioToMonoFloat32(instWavPath),
  ]);
  const vStats = measureActiveAudioStats(vocalCheckMono, SAMPLE_RATE);
  const iStats = measureActiveAudioStats(instCheckMono, SAMPLE_RATE);

  const userVocalVolDb = percentToDbOffset(fx.vocalVolume, 100);
  const userInstVolDb = percentToDbOffset(fx.instrumentalVolume, 100);

  const targetVocalLeadDb = genreProf.vocalBeatOffsetDb * 0.5 + spec.vocalBiasDb * 0.5;
  const autoTrimDb = Math.max(-9.0, Math.min(9.5, iStats.activeRmsDb + targetVocalLeadDb - vStats.activeRmsDb));
  const finalVocalGainDb = Math.max(-18.0, Math.min(14.0, Number((autoTrimDb + userVocalVolDb).toFixed(2))));

  const baseInstDb = versionIndex === 3 ? -0.7 : versionIndex === 2 ? -1.4 : -1.0;
  const finalInstGainDb = Math.max(-24.0, Math.min(6.0, Number((baseInstDb + userInstVolDb).toFixed(2))));

  const targetLufs = Math.max(-14.5, Math.min(-10.5, Number((genreProf.targetLufs + spec.targetLufsOffset).toFixed(1))));
  const mixWavPath = path.join(vDir, 'mix.wav');

  const masterTail =
    `acompressor=threshold=-15dB:ratio=${versionIndex === 3 ? '2.8' : '2.0'}:attack=14:release=115:knee=4:makeup=1.4,` +
    `loudnorm=I=${targetLufs}:TP=-1.0:LRA=9,` +
    `alimiter=limit=0.95:attack=3:release=50`;

  let mixFilterComplex;
  if (caps.sidechainSupported) {
    const scRatio = versionIndex === 3 ? '2.5' : versionIndex === 2 ? '1.8' : '2.1';
    mixFilterComplex =
      `[0:a]volume=${finalInstGainDb}dB[inst_pre];` +
      `[1:a]volume=${finalVocalGainDb}dB,apad[vox_pad];` +
      `[vox_pad]asplit=2[vox_mix][vox_sc];` +
      `[inst_pre][vox_sc]sidechaincompress=threshold=0.045:ratio=${scRatio}:attack=12:release=160:makeup=1[inst_ducked];` +
      `[inst_ducked][vox_mix]amix=inputs=2:duration=first:dropout_transition=2:normalize=0,${masterTail}[master_out]`;
  } else {
    mixFilterComplex =
      `[0:a]volume=${finalInstGainDb}dB[inst_pre];` +
      `[1:a]volume=${finalVocalGainDb}dB[vox_mix];` +
      `[inst_pre][vox_mix]amix=inputs=2:duration=longest:dropout_transition=2:normalize=0,${masterTail}[master_out]`;
  }

  await runFfmpeg([
    '-i', instWavPath,
    '-i', vocalWavPath,
    '-filter_complex', mixFilterComplex,
    '-map', '[master_out]',
    '-ac', '2',
    '-ar', String(SAMPLE_RATE),
    '-c:a', 'pcm_s24le', // 24-bit WAV studio master!
    mixWavPath,
  ]);

  // 4. Export 48 kHz 24-bit WAV + 320 kbps CBR MP3 (single clean encode directly from 24-bit master!)
  const mixMp3Path = path.join(vDir, 'mix.mp3');
  const vocalsFinalWav = path.join(vDir, 'vocals.wav');
  const vocalsMp3Path = path.join(vDir, 'vocals.mp3');
  const instMp3Path = path.join(vDir, 'instrumental.mp3');

  await runFfmpeg([
    '-i', vocalWavPath,
    '-af', 'loudnorm=I=-14:TP=-1.0:LRA=11,alimiter=limit=0.95:attack=3:release=50',
    '-ac', '2',
    '-ar', String(SAMPLE_RATE),
    '-c:a', 'pcm_s24le',
    vocalsFinalWav,
  ]);

  await Promise.all([
    runFfmpeg(['-i', mixWavPath, '-c:a', 'libmp3lame', '-b:a', '320k', '-ar', String(SAMPLE_RATE), mixMp3Path]),
    runFfmpeg(['-i', vocalsFinalWav, '-c:a', 'libmp3lame', '-b:a', '320k', '-ar', String(SAMPLE_RATE), vocalsMp3Path]),
    runFfmpeg(['-i', instWavPath, '-c:a', 'libmp3lame', '-b:a', '320k', '-ar', String(SAMPLE_RATE), instMp3Path]),
  ]);

  for (const p of [mixWavPath, mixMp3Path, vocalsFinalWav, vocalsMp3Path, instWavPath, instMp3Path]) {
    if (!fs.existsSync(p) || fs.statSync(p).size < 4096) {
      throw new Error(`Export verification failed for ${path.basename(p)} (Song ${versionIndex}).`);
    }
  }

  const waveformPeaks = await computeWaveformFromWav(mixWavPath, 96);
  const statWav = fs.statSync(mixWavPath);
  const durationSec = Number(Math.max(1, (statWav.size - 44) / (SAMPLE_RATE * 6)).toFixed(2)); // 24-bit stereo = 6 bytes/frame
  const coverArtDataUrl = generateCoverArtDataUrl({
    title,
    artistHandle,
    genre,
    mood,
    bpm,
    keyLabel: `${musicalKey} ${musicalScale}`,
    versionIndex,
    versionLabel: spec.versionLabel,
  });

  const ts = Date.now();
  return {
    versionIndex,
    versionLabel: spec.versionLabel,
    productionStyle: spec.productionStyle,
    arrangementNotes: `${aiVersionResult.flowStyle} • ${spec.arrangementNotes}`,
    bpm,
    musicalKey,
    musicalScale,
    durationSec,
    sampleRate: SAMPLE_RATE,
    bitDepth: 24,
    coverArtDataUrl,
    waveformPeaks,
    mixMp3Url: `/api/records/audio/${songId}/${versionIndex}?stem=mix&format=mp3&v=${ts}`,
    mixWavUrl: `/api/records/audio/${songId}/${versionIndex}?stem=mix&format=wav&v=${ts}`,
    vocalsMp3Url: `/api/records/audio/${songId}/${versionIndex}?stem=vocals&format=mp3&v=${ts}`,
    vocalsWavUrl: `/api/records/audio/${songId}/${versionIndex}?stem=vocals&format=wav&v=${ts}`,
    instrumentalMp3Url: `/api/records/audio/${songId}/${versionIndex}?stem=instrumental&format=mp3&v=${ts}`,
    instrumentalWavUrl: `/api/records/audio/${songId}/${versionIndex}?stem=instrumental&format=wav&v=${ts}`,
    stemsSupported: true,
    providerEngine: `AI Cloned Vocals (Kokoro-82M + OpenVoice v2 + PyWORLD 48kHz) • ${beatLabel}`,
    dspSummary: {
      ...dspSummary,
      vocalBalanceTrimDb: finalVocalGainDb,
      instrumentalTrimDb: finalInstGainDb,
      targetMasterLufs: targetLufs,
      rawReferenceReused: false,
      wavFormat: '48 kHz / 24-bit PCM WAV',
      mp3Format: '48 kHz / 320 kbps CBR MP3',
    },
    generatedAt: new Date().toISOString(),
  };
}

/**
 * FULL GENUINE AI MUSIC GENERATION PIPELINE
 * -----------------------------------------
 * 1. Verifies explicit voice owner consent & live AI Vocal Worker availability (NO fake fallback!).
 * 2. Decodes uploaded voice strictly as a 48 kHz voice reference (NEVER copied into final songs).
 * 3. Analyzes selected instrumental for real BPM, downbeat, and musical key/scale.
 * 4. Calls the neural AI Vocal Worker (Kokoro-82M Apache 2.0 + OpenVoice v2 MIT + PyWORLD MIT)
 *    to generate 3 COMPLETELY NEW vocal performances from the submitted lyrics in the user's cloned voice
 *    (3 distinct melodies, flows, arrangements, harmonies & ad-libs).
 * 5. Mixes & masters all 3 songs at 48 kHz / 24-bit WAV + 320 kbps MP3 using FFmpeg.
 */
export async function runFullSongGenerationPipeline({
  songId,
  vocalFilePath,
  customBeatPath,
  title,
  lyrics = '',
  artistHandle,
  genre,
  mood,
  bpm,
  requestedKey,
  requestedScale,
  autoDetectKey,
  voiceConsentGranted = false,
  fx,
  onProgress,
  onVersionComplete,
  shouldCancel,
}) {
  if (!voiceConsentGranted) {
    throw new Error(
      'Explicit voice owner consent is required before Clout Records can replicate your voice from your reference recording.'
    );
  }

  const caps = getFfmpegCapabilities();
  if (!caps.available || !caps.mp3Supported || !caps.wavSupported) {
    throw new Error('FFmpeg 48 kHz 24-bit WAV / 320 kbps MP3 mastering engine is unavailable on this server.');
  }

  onProgress?.('analyzing_vocals', 8, 'Verifying AI Vocal Generation Worker (Kokoro-82M + OpenVoice v2 + PyWORLD)...');
  await ensureAiVocalWorkerReady({ onProgress, waitForColdStart: true });
  if (shouldCancel?.()) throw new Error('Generation cancelled by user.');

  onProgress?.('analyzing_vocals', 12, 'Decoding voice reference recording & analyzing instrumental BPM and key...');
  const songDir = path.join(RECORDS_STORAGE_DIR, songId);
  fs.mkdirSync(songDir, { recursive: true });

  // Decode uploaded recording strictly as 48 kHz mono 24-bit VOICE REFERENCE ONLY (capped at 35s for clean embedding + fast remote transfer)
  const savedVoiceRefPath = path.join(songDir, 'voice_reference.wav');
  await runFfmpeg([
    '-i', vocalFilePath,
    '-t', '35',
    '-ac', '1',
    '-ar', String(SAMPLE_RATE),
    '-c:a', 'pcm_s24le',
    savedVoiceRefPath,
  ]);
  const refMono = await decodeAudioToMonoFloat32(savedVoiceRefPath);
  if (refMono.length < SAMPLE_RATE * 0.8) {
    throw new Error('Voice reference recording is too short (< 0.8s). Record or upload at least 2–5 seconds of your voice.');
  }

  let savedBeatPath = null;
  let instrumentalAnalysis = null;
  let resolvedBpm = Math.max(65, Math.min(185, Number(bpm) || 132));
  let firstBeatSec = 0;

  if (customBeatPath && fs.existsSync(customBeatPath)) {
    savedBeatPath = path.join(songDir, 'source_beat.wav');
    await runFfmpeg([
      '-i', customBeatPath,
      '-ac', '2',
      '-ar', String(SAMPLE_RATE),
      '-c:a', 'pcm_s24le',
      savedBeatPath,
    ]);
    const beatMono = await decodeAudioToMonoFloat32(savedBeatPath);
    const beatKey = detectInstrumentalKey(beatMono, SAMPLE_RATE);
    const beatBpm = detectInstrumentalBpm(beatMono, SAMPLE_RATE, resolvedBpm);
    const beatStats = measureActiveAudioStats(beatMono, SAMPLE_RATE);
    instrumentalAnalysis = {
      detectedKey: beatKey.key,
      detectedScale: beatKey.scale,
      keyConfidence: beatKey.confidence,
      detectedBpm: beatBpm.bpm,
      bpmConfidence: beatBpm.confidence,
      firstBeatSec: beatBpm.firstBeatSec,
      rmsDb: beatStats.activeRmsDb,
      durationSec: Number((beatMono.length / SAMPLE_RATE).toFixed(2)),
    };
    resolvedBpm = beatBpm.bpm;
    firstBeatSec = beatBpm.firstBeatSec;
  }

  const musicalKey = autoDetectKey
    ? (instrumentalAnalysis?.detectedKey || requestedKey || 'C')
    : (requestedKey || instrumentalAnalysis?.detectedKey || 'C');
  const musicalScale = autoDetectKey
    ? (instrumentalAnalysis?.detectedScale || requestedScale || 'minor')
    : (requestedScale || instrumentalAnalysis?.detectedScale || 'minor');

  const refStats = measureActiveAudioStats(refMono, SAMPLE_RATE);
  let vocalAnalysis = {
    detectedKey: musicalKey,
    detectedScale: musicalScale,
    keyConfidence: instrumentalAnalysis?.keyConfidence || 0.9,
    medianPitchHz: 150,
    minPitchHz: 110,
    maxPitchHz: 220,
    registerLabel: 'Analyzed Voice Reference',
    voicedRatio: 0.85,
    peakDb: refStats.peakDb,
    rmsDb: refStats.activeRmsDb,
    durationSec: Number((refMono.length / SAMPLE_RATE).toFixed(2)),
    sampleRate: SAMPLE_RATE,
    rawReferenceReusedAsOutput: false,
  };

  let songStructure = {
    sections: [],
    hasChorusOrHook: false,
    totalWordCount: 0,
  };

  const versions = [];
  const versionPlan = [
    { vIdx: 1, stage: 'generating_version_1', aiBase: 15, aiSpan: 22, masterPct: 39, label: VERSION_SPECS[0].versionLabel },
    { vIdx: 2, stage: 'generating_version_2', aiBase: 43, aiSpan: 22, masterPct: 67, label: VERSION_SPECS[1].versionLabel },
    { vIdx: 3, stage: 'generating_version_3', aiBase: 71, aiSpan: 22, masterPct: 95, label: VERSION_SPECS[2].versionLabel },
  ];

  // STEP 2: SEQUENTIAL 1-SONG-AT-A-TIME AI VOCAL GENERATION + IMMEDIATE STUDIO MASTERING & SAVE
  for (const plan of versionPlan) {
    if (shouldCancel?.()) throw new Error('Generation cancelled by user.');

    onProgress?.(
      plan.stage,
      plan.aiBase,
      `Song ${plan.vIdx}/3 (${plan.label}) — synthesizing new AI vocals in ${musicalKey} ${musicalScale} (${resolvedBpm} BPM)...`
    );

    const aiWorkerResult = await generateAiVocalsViaWorker(
      {
        referenceVocalPath: savedVoiceRefPath,
        lyrics,
        bpm: resolvedBpm,
        musicalKey,
        musicalScale,
        firstBeatSec,
        genre,
        versionIndices: [plan.vIdx],
        outputDir: songDir,
        seed: `${songId}-${title}`,
        voiceConsentGranted: true,
        controls: {
          autotuneIntensity: fx.autotuneIntensity ?? 78,
          vocalEnergy: fx.vocalEnergy ?? 72,
          melodyComplexity: fx.melodyComplexity ?? 65,
          vocalClarity: fx.vocalClarity ?? 76,
          harmonyIntensity: fx.harmonyIntensity ?? fx.harmoniesMix ?? 48,
        },
      },
      {
        onProgress,
        shouldCancel,
        progressBasePct: plan.aiBase,
        progressSpanPct: plan.aiSpan,
        stageName: plan.stage,
      }
    );

    if (shouldCancel?.()) throw new Error('Generation cancelled by user.');

    const vRefInfo = aiWorkerResult.voiceReferenceAnalysis || {};
    if (vRefInfo.medianPitchHz) {
      vocalAnalysis = {
        ...vocalAnalysis,
        medianPitchHz: Number(vRefInfo.medianPitchHz || vocalAnalysis.medianPitchHz),
        minPitchHz: Number(vRefInfo.minPitchHz || vocalAnalysis.minPitchHz),
        maxPitchHz: Number(vRefInfo.maxPitchHz || vocalAnalysis.maxPitchHz),
        registerLabel: vRefInfo.registerLabel || vocalAnalysis.registerLabel,
      };
    }

    const aiVer = aiWorkerResult.versions.find((v) => v.versionIndex === plan.vIdx) || aiWorkerResult.versions[0];
    if (!aiVer) {
      throw new Error(`AI Vocal Worker did not return generated vocals for Song ${plan.vIdx}.`);
    }

    if (songStructure.sections.length === 0 && Array.isArray(aiVer.sections)) {
      songStructure = {
        sections: aiVer.sections,
        hasChorusOrHook: aiVer.sections.some((s) => s.type === 'chorus' || s.type === 'hook'),
        totalWordCount: aiVer.sections.reduce((a, s) => a + (s.wordCount || 0), 0),
      };
    }

    onProgress?.(
      plan.stage,
      plan.masterPct,
      `Mastering Song ${plan.vIdx}/3 (${plan.label}) at 48 kHz / 24-bit WAV + 320 kbps MP3...`
    );

    const masteredVersion = await masterGeneratedAiVersion({
      songId,
      versionIndex: plan.vIdx,
      aiVersionResult: aiVer,
      customBeatPath: savedBeatPath,
      title,
      artistHandle,
      genre,
      mood,
      bpm: resolvedBpm,
      musicalKey,
      musicalScale,
      fx,
    });

    versions.push(masteredVersion);

    // Immediately persist & surface this completed song version so the user doesn't have to wait for all 3!
    onVersionComplete?.(masteredVersion, {
      vocalAnalysis,
      instrumentalAnalysis,
      songStructure,
      bpm: resolvedBpm,
      musicalKey,
      musicalScale,
      versions: [...versions],
    });
  }

  onProgress?.('mastering_exports', 98, 'Verified all 3 newly-generated AI vocal songs (48 kHz 24-bit WAV + 320 kbps MP3)!');

  return {
    vocalAnalysis,
    instrumentalAnalysis,
    songStructure,
    bpm: resolvedBpm,
    musicalKey,
    musicalScale,
    versions,
  };
}

/**
 * Regenerate one single song version (1, 2, or 3) by generating a FRESH AI vocal performance from the saved voice reference.
 */
export async function regenerateSingleVersion({ song, versionIndex, seedOffset }) {
  const songDir = path.join(RECORDS_STORAGE_DIR, song.id);
  const savedVoiceRefPath = path.join(songDir, 'voice_reference.wav');
  if (!fs.existsSync(savedVoiceRefPath)) {
    throw new Error('Voice reference recording is no longer cached on disk. Record or upload your voice reference again to regenerate.');
  }
  const savedBeat = path.join(songDir, 'source_beat.wav');
  const hasSavedBeat = fs.existsSync(savedBeat);

  await ensureAiVocalWorkerReady();
  const aiWorkerResult = await generateAiVocalsViaWorker({
    referenceVocalPath: savedVoiceRefPath,
    lyrics: song.lyrics || '',
    bpm: song.bpm,
    musicalKey: song.musicalKey,
    musicalScale: song.musicalScale,
    firstBeatSec: song.instrumentalAnalysis?.firstBeatSec || 0,
    genre: song.genre,
    versionIndices: [versionIndex],
    outputDir: songDir,
    seed: `${song.id}-regen-${seedOffset}`,
    voiceConsentGranted: true,
    controls: {
      autotuneIntensity: song.fxSettings?.autotuneIntensity ?? 78,
      vocalEnergy: song.fxSettings?.vocalEnergy ?? 72,
      melodyComplexity: song.fxSettings?.melodyComplexity ?? 65,
      vocalClarity: song.fxSettings?.vocalClarity ?? 76,
      harmonyIntensity: song.fxSettings?.harmonyIntensity ?? song.fxSettings?.harmoniesMix ?? 48,
    },
  });

  const aiVer = aiWorkerResult.versions[0];
  return masterGeneratedAiVersion({
    songId: song.id,
    versionIndex,
    aiVersionResult: aiVer,
    customBeatPath: hasSavedBeat ? savedBeat : null,
    title: song.title,
    artistHandle: song.ownerHandle,
    genre: song.genre,
    mood: song.mood,
    bpm: song.bpm,
    musicalKey: song.musicalKey,
    musicalScale: song.musicalScale,
    fx: song.fxSettings || {},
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

export async function createAuthorizedVoiceOnProvider({ uid, displayName, sampleFilePath }) {
  const elevenKey = (process.env.ELEVENLABS_API_KEY || '').trim();
  const sampleMono = await decodeAudioToMonoFloat32(sampleFilePath);
  const sampleDurationSec = Number((sampleMono.length / SAMPLE_RATE).toFixed(2));
  if (sampleDurationSec < 1.0) {
    throw new Error('Voice authorization sample must be at least 1 second long.');
  }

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
          return { provider: 'elevenlabs', providerVoiceId: String(json.voice_id), sampleDurationSec };
        }
      }
    } catch (err) {
      console.warn('ElevenLabs voice add failed, using local OpenVoice v2 authorized profile:', err.message);
    }
  }

  return {
    provider: 'openvoice_v2_authorized',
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
