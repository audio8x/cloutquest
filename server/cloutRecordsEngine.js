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

const FFMPEG_BIN = ffmpegPath && fs.existsSync(ffmpegPath) ? ffmpegPath : 'ffmpeg';

export const FFMPEG_TIMEOUT_SEC = Math.max(
  60,
  Math.min(1200, Number(process.env.CLOUT_FFMPEG_TIMEOUT_SEC) || 600)
);
export const FFMPEG_TIMEOUT_MS = FFMPEG_TIMEOUT_SEC * 1000;

const IS_CLOUD_RUN = Boolean(process.env.K_SERVICE || process.env.CLOUD_RUN_JOB);
export const FFMPEG_THREADS = Math.max(
  1,
  Math.min(
    4,
    Number(process.env.CLOUT_FFMPEG_THREADS) || (IS_CLOUD_RUN ? 1 : Math.min(2, os.cpus().length || 1))
  )
);

export const RECORDS_STORAGE_DIR =
  (process.env.CLOUT_RECORDS_STORAGE_DIR || '').trim() || path.join(os.tmpdir(), 'cloutquest-records-studio');
const IR_STORAGE_DIR = path.join(RECORDS_STORAGE_DIR, 'irs');
fs.mkdirSync(RECORDS_STORAGE_DIR, { recursive: true });
fs.mkdirSync(IR_STORAGE_DIR, { recursive: true });

// Priority-aware single-worker FFmpeg queue (prevents 512 MiB OOM while guaranteeing
// foreground mastering NEVER stalls at 32% or 39% behind low-priority background FLAC archiving!)
const ffmpegHighQueue = [];
const ffmpegLowQueue = [];
let ffmpegActive = false;

function pumpFfmpegQueue() {
  if (ffmpegActive) return;
  const next = ffmpegHighQueue.shift() || ffmpegLowQueue.shift();
  if (!next) return;
  ffmpegActive = true;
  Promise.resolve()
    .then(next.fn)
    .then(next.resolve, next.reject)
    .finally(() => {
      ffmpegActive = false;
      pumpFfmpegQueue();
    });
}

function enqueueFfmpegTask(fn, priority = 'high') {
  return new Promise((resolve, reject) => {
    const item = { fn, resolve, reject };
    if (priority === 'low') ffmpegLowQueue.push(item);
    else ffmpegHighQueue.push(item);
    pumpFfmpegQueue();
  });
}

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
      flacSupported: encoders.includes('flac'),
      rubberbandSupported: filters.includes(' rubberband '),
      convolutionReverbSupported: filters.includes(' afir '),
      sidechainSupported: filters.includes(' sidechaincompress '),
    };
  } catch {
    cachedFfmpegCaps = {
      available: false,
      mp3Supported: false,
      wavSupported: false,
      flacSupported: false,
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
      timeoutSec: FFMPEG_TIMEOUT_SEC,
      threads: FFMPEG_THREADS,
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

/**
 * Execute FFmpeg safely inside the serialized single-worker queue:
 * - Configurable timeout (default 600s via CLOUT_FFMPEG_TIMEOUT_SEC)
 * - CPU thread cap (-threads / -filter_threads / -filter_complex_threads) for low-resource hosting
 * - Drains BOTH stdout & stderr cleanly (no blocked pipes)
 * - Streams real FFmpeg progress via `-progress pipe:1 -stats_period 0.5`
 * - Supports mid-run cancellation
 */
function runFfmpeg(args, optionsOrTimeout = {}) {
  const opts =
    typeof optionsOrTimeout === 'number'
      ? { timeoutMs: optionsOrTimeout }
      : optionsOrTimeout || {};
  const timeoutMs = Math.max(15000, Number(opts.timeoutMs) || FFMPEG_TIMEOUT_MS);
  const expectedDurationSec = Number(opts.expectedDurationSec) > 0 ? Number(opts.expectedDurationSec) : 0;
  const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : null;
  const shouldCancel = typeof opts.shouldCancel === 'function' ? opts.shouldCancel : null;
  const label = String(opts.label || 'ffmpeg');

  return enqueueFfmpegTask(
    () =>
      new Promise((resolve, reject) => {
        if (shouldCancel?.()) {
          return reject(new Error('Generation cancelled by user.'));
        }

        const threadStr = String(FFMPEG_THREADS);
        const prefixArgs = [
          '-y',
          '-nostdin',
          '-hide_banner',
          '-loglevel',
          'warning',
          '-threads',
          threadStr,
          '-filter_threads',
          threadStr,
          '-filter_complex_threads',
          threadStr,
        ];
        if (onProgress && expectedDurationSec > 0) {
          prefixArgs.push('-progress', 'pipe:1', '-stats_period', '0.5');
        }

        const fullArgs = [...prefixArgs, ...args];
        const startedAt = Date.now();
        const proc = spawn(FFMPEG_BIN, fullArgs, {
          stdio: ['ignore', 'pipe', 'pipe'],
        });

        let stderr = '';
        let stdoutBuf = '';
        let settled = false;
        let lastOutTimeSec = 0;
        let lastSpeed = '';
        let lastReportedPct = -1;

        const finish = (err) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (cancelInterval) clearInterval(cancelInterval);
          if (err) reject(err);
          else resolve({ elapsedMs: Date.now() - startedAt, stderr });
        };

        const killProc = () => {
          try {
            proc.kill('SIGTERM');
          } catch {
            // ignore
          }
          setTimeout(() => {
            try {
              if (!proc.killed) proc.kill('SIGKILL');
            } catch {
              // ignore
            }
          }, 1500).unref?.();
        };

        const timer = setTimeout(() => {
          killProc();
          const tail = stderr.trim().slice(-500);
          console.error(
            `[FFmpeg timeout] label=${label} timeoutSec=${Math.round(timeoutMs / 1000)} lastOutTime=${lastOutTimeSec.toFixed(2)}s/${expectedDurationSec.toFixed(2)}s speed=${lastSpeed || 'n/a'} stderr=${tail}`
          );
          finish(
            new Error(
              `FFmpeg audio processing timed out after ${Math.round(timeoutMs / 1000)}s during ${label}` +
                (lastOutTimeSec > 0 ? ` (processed ${lastOutTimeSec.toFixed(1)}s)` : '') +
                (tail ? `: ${tail.slice(0, 220)}` : '')
            )
          );
        }, timeoutMs);

        const cancelInterval = shouldCancel
          ? setInterval(() => {
              if (shouldCancel()) {
                killProc();
                finish(new Error('Generation cancelled by user.'));
              }
            }, 600)
          : null;

        proc.stdout.on('data', (chunk) => {
          if (!onProgress || expectedDurationSec <= 0) return;
          stdoutBuf += String(chunk);
          let nlIdx;
          while ((nlIdx = stdoutBuf.indexOf('\n')) >= 0) {
            const line = stdoutBuf.slice(0, nlIdx).trim();
            stdoutBuf = stdoutBuf.slice(nlIdx + 1);
            if (!line) continue;
            const eq = line.indexOf('=');
            if (eq < 0) continue;
            const key = line.slice(0, eq).trim();
            const val = line.slice(eq + 1).trim();
            if (key === 'out_time_us' || key === 'out_time_ms') {
              const rawNum = Number(val);
              if (Number.isFinite(rawNum) && rawNum >= 0) {
                // Both out_time_us and out_time_ms in FFmpeg -progress are microseconds!
                lastOutTimeSec = rawNum / 1_000_000;
              }
            } else if (key === 'speed' && val && val !== 'N/A') {
              lastSpeed = val;
            } else if (key === 'progress') {
              const done = val === 'end';
              const pct = done
                ? 100
                : Math.max(0, Math.min(99, Math.round((lastOutTimeSec / expectedDurationSec) * 100)));
              if (done || pct !== lastReportedPct) {
                lastReportedPct = pct;
                try {
                  onProgress({
                    label,
                    percent: pct,
                    outTimeSec: Number(lastOutTimeSec.toFixed(2)),
                    totalSec: Number(expectedDurationSec.toFixed(2)),
                    speed: lastSpeed,
                    done,
                  });
                } catch {
                  // ignore callback errors
                }
              }
            }
          }
        });

        proc.stderr.on('data', (chunk) => {
          // Keep bounded 8 KB ring tail of stderr so memory stays tiny and pipes never block
          stderr = (stderr + String(chunk)).slice(-8192);
        });

        proc.on('error', (err) => {
          finish(err);
        });

        proc.on('close', (code, signal) => {
          if (code === 0) {
            if (onProgress && expectedDurationSec > 0 && lastReportedPct < 100) {
              try {
                onProgress({
                  label,
                  percent: 100,
                  outTimeSec: Number(expectedDurationSec.toFixed(2)),
                  totalSec: Number(expectedDurationSec.toFixed(2)),
                  speed: lastSpeed,
                  done: true,
                });
              } catch {
                // ignore
              }
            }
            finish(null);
          } else {
            const tail = stderr.trim().slice(-600);
            console.error(
              `[FFmpeg error] label=${label} code=${code} signal=${signal || 'none'} elapsed=${Date.now() - startedAt}ms stderr=${tail}`
            );
            finish(new Error(`FFmpeg failed during ${label} (code ${code ?? signal}): ${tail.slice(0, 420)}`));
          }
        });
      }),
    opts.priority === 'low' ? 'low' : 'high'
  );
}

/**
 * Losslessly compress a 48 kHz 24-bit WAV into 24-bit FLAC for compact persistent storage (~2.5-3x smaller).
 */
export async function encodeWavToLosslessFlac(wavPath, flacPath) {
  await runFfmpeg(
    ['-i', wavPath, '-c:a', 'flac', '-compression_level', '3', '-sample_fmt', 's32', '-bits_per_raw_sample', '24', flacPath],
    { label: 'lossless FLAC archive', timeoutMs: Math.min(FFMPEG_TIMEOUT_MS, 180000), priority: 'low' }
  );
  return flacPath;
}

/**
 * Losslessly restore a 48 kHz 24-bit FLAC archive back to bit-exact 48 kHz 24-bit PCM WAV.
 */
export async function decodeLosslessFlacToWav(flacPath, wavPath) {
  await runFfmpeg(
    ['-i', flacPath, '-ac', '2', '-ar', String(SAMPLE_RATE), '-c:a', 'pcm_s24le', wavPath],
    { label: 'restore 24-bit WAV from archive', timeoutMs: Math.min(FFMPEG_TIMEOUT_MS, 180000) }
  );
  return wavPath;
}

/**
 * Zero-spawn, streaming 64 KB-buffer analyzer for uncompressed 16/24-bit PCM WAV files.
 * Computes exact duration, active RMS dB, overall RMS dB, peak dB, and 96-bar waveform peaks
 * in ~15 ms using < 1 MB RAM (avoids spawning extra FFmpeg decode processes on 512 MiB Cloud Run!).
 */
export function analyzePcmWavStreaming(wavPath, bars = 96) {
  const fd = fs.openSync(wavPath, 'r');
  try {
    const fileSize = fs.fstatSync(fd).size;
    if (fileSize < 44) return null;

    const headerProbe = Buffer.allocUnsafe(Math.min(4096, fileSize));
    fs.readSync(fd, headerProbe, 0, headerProbe.length, 0);
    if (headerProbe.toString('ascii', 0, 4) !== 'RIFF' || headerProbe.toString('ascii', 8, 12) !== 'WAVE') {
      return null;
    }

    let offset = 12;
    let audioFormat = 0;
    let subFormat = 0;
    let channels = 0;
    let sampleRate = SAMPLE_RATE;
    let bitsPerSample = 0;
    let dataOffset = -1;
    let dataSize = 0;

    while (offset + 8 <= headerProbe.length) {
      const chunkId = headerProbe.toString('ascii', offset, offset + 4);
      const chunkSize = headerProbe.readUInt32LE(offset + 4);
      if (chunkId === 'fmt ' && offset + 24 <= headerProbe.length) {
        audioFormat = headerProbe.readUInt16LE(offset + 8);
        channels = headerProbe.readUInt16LE(offset + 10);
        sampleRate = headerProbe.readUInt32LE(offset + 12);
        bitsPerSample = headerProbe.readUInt16LE(offset + 22);
        if (audioFormat === 0xfffe && chunkSize >= 40 && offset + 34 <= headerProbe.length) {
          subFormat = headerProbe.readUInt16LE(offset + 32);
        }
      } else if (chunkId === 'data') {
        dataOffset = offset + 8;
        dataSize = Math.min(chunkSize, Math.max(0, fileSize - dataOffset));
        break;
      }
      offset += 8 + chunkSize + (chunkSize % 2);
    }

    const isPcm = audioFormat === 1 || (audioFormat === 0xfffe && subFormat === 1);
    if (!isPcm || dataOffset < 0 || dataSize <= 0 || ![16, 24].includes(bitsPerSample) || channels < 1 || channels > 2) {
      return null;
    }

    const bytesPerSample = bitsPerSample / 8;
    const frameBytes = channels * bytesPerSample;
    const totalFrames = Math.floor(dataSize / frameBytes);
    if (totalFrames <= 0) return null;

    const durationSec = totalFrames / sampleRate;
    const frameWinSize = Math.max(1, Math.floor(sampleRate * 0.05)); // 50ms active-RMS window
    const framesPerBar = Math.max(1, Math.floor(totalFrames / bars));

    const chunkFrames = 16384; // ~96 KB for 24-bit stereo
    const chunkBuf = Buffer.allocUnsafe(chunkFrames * frameBytes);

    let sumSqAll = 0;
    let globalPeak = 1e-6;
    let winSq = 0;
    let winCount = 0;
    const activeFrameRms = [];
    const barPeaks = new Float32Array(bars);

    let framesRead = 0;
    let filePos = dataOffset;

    while (framesRead < totalFrames) {
      const toReadFrames = Math.min(chunkFrames, totalFrames - framesRead);
      const bytesToRead = toReadFrames * frameBytes;
      const bytesRead = fs.readSync(fd, chunkBuf, 0, bytesToRead, filePos);
      if (bytesRead < frameBytes) break;
      filePos += bytesRead;
      const actualFrames = Math.floor(bytesRead / frameBytes);

      let pos = 0;
      for (let f = 0; f < actualFrames; f++) {
        let mono = 0;
        let sampleMaxAbs = 0;
        for (let c = 0; c < channels; c++) {
          let v;
          if (bitsPerSample === 24) {
            let s24 = chunkBuf[pos] | (chunkBuf[pos + 1] << 8) | (chunkBuf[pos + 2] << 16);
            if (s24 & 0x800000) s24 |= ~0xffffff;
            v = s24 / 8388608;
            pos += 3;
          } else {
            v = chunkBuf.readInt16LE(pos) / 32768;
            pos += 2;
          }
          mono += v;
          const av = Math.abs(v);
          if (av > sampleMaxAbs) sampleMaxAbs = av;
        }
        mono /= channels;

        if (sampleMaxAbs > globalPeak) globalPeak = sampleMaxAbs;
        sumSqAll += mono * mono;
        winSq += mono * mono;
        winCount += 1;
        if (winCount >= frameWinSize) {
          const r = Math.sqrt(winSq / winCount);
          if (r > 0.008) activeFrameRms.push(r);
          winSq = 0;
          winCount = 0;
        }

        const globalFrameIdx = framesRead + f;
        const barIdx = Math.min(bars - 1, Math.floor(globalFrameIdx / framesPerBar));
        const am = Math.abs(mono);
        if (am > barPeaks[barIdx]) barPeaks[barIdx] = am;
      }
      framesRead += actualFrames;
    }

    const overallRms = Math.sqrt(sumSqAll / Math.max(1, framesRead));
    let activeRms = overallRms;
    if (activeFrameRms.length > 0) {
      activeFrameRms.sort((a, b) => a - b);
      const startIdx = Math.floor(activeFrameRms.length * 0.35);
      let acc = 0;
      let cnt = 0;
      for (let i = startIdx; i < activeFrameRms.length; i++) {
        acc += activeFrameRms[i] * activeFrameRms[i];
        cnt++;
      }
      activeRms = Math.sqrt(acc / Math.max(1, cnt));
    }

    let maxBar = 0.001;
    for (let i = 0; i < bars; i++) {
      if (barPeaks[i] > maxBar) maxBar = barPeaks[i];
    }
    const waveformPeaks = Array.from(barPeaks, (v) => Math.max(0.05, Math.min(1, Number((v / maxBar).toFixed(3)))));

    const totalWindows = Math.max(1, Math.floor(framesRead / frameWinSize));
    return {
      sampleRate,
      channels,
      bitsPerSample,
      durationSec: Number(durationSec.toFixed(2)),
      activeRmsDb: Number((20 * Math.log10(Math.max(1e-6, activeRms))).toFixed(2)),
      overallRmsDb: Number((20 * Math.log10(Math.max(1e-6, overallRms))).toFixed(2)),
      peakDb: Number((20 * Math.log10(Math.max(1e-6, globalPeak))).toFixed(2)),
      activeRatio: Number((activeFrameRms.length / totalWindows).toFixed(3)),
      waveformPeaks,
    };
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Decode any audio file (wav/mp3/m4a/mp4/webm/ogg/flac) into 48 kHz mono Float32Array.
 */
export async function decodeAudioToMonoFloat32(inputPath) {
  const rawOut = `${inputPath}.${crypto.randomBytes(3).toString('hex')}.f32.raw`;
  try {
    await runFfmpeg(
      [
        '-i', inputPath,
        '-ac', '1',
        '-ar', String(SAMPLE_RATE),
        '-f', 'f32le',
        rawOut,
      ],
      { label: `decode ${path.basename(inputPath)}` }
    );
    const buf = fs.readFileSync(rawOut);
    const samples = new Float32Array(buf.buffer, buf.byteOffset, Math.floor(buf.byteLength / 4));
    return new Float32Array(samples);
  } finally {
    fs.rmSync(rawOut, { force: true });
  }
}

/**
 * Fast low-RAM excerpt decoder (default: first 45s at 22.05 kHz -> 3.9 MB vs 60 MB at 48 kHz full track)
 * for BPM/key detection without decoding an entire 4-minute beat into memory.
 */
export async function decodeAudioExcerptToMonoFloat32(inputPath, maxSec = 45, targetSr = 22050) {
  const rawOut = `${inputPath}.${crypto.randomBytes(3).toString('hex')}.excerpt.f32.raw`;
  try {
    await runFfmpeg(
      [
        '-i', inputPath,
        '-t', String(maxSec),
        '-ac', '1',
        '-ar', String(targetSr),
        '-f', 'f32le',
        rawOut,
      ],
      { label: `analyze excerpt ${path.basename(inputPath)}` }
    );
    const buf = fs.readFileSync(rawOut);
    const samples = new Float32Array(buf.buffer, buf.byteOffset, Math.floor(buf.byteLength / 4));
    return new Float32Array(samples);
  } finally {
    fs.rmSync(rawOut, { force: true });
  }
}

// Reusable in-memory LRU caches (survive across requests in the warm Cloud Run instance!)
const instrumentalAnalysisCache = new Map(); // beatSha256 -> instrumentalAnalysis
const voiceProfileIdCache = new Map(); // voiceRefSha256 -> worker voiceProfileId

function setBoundedCache(map, key, value, maxEntries = 16) {
  if (!key) return;
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  if (map.size > maxEntries) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
}

function hashFileSha256(filePath) {
  const h = crypto.createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  try {
    const chunk = Buffer.allocUnsafe(65536);
    let bytesRead;
    while ((bytesRead = fs.readSync(fd, chunk, 0, chunk.length, null)) > 0) {
      h.update(chunk.subarray(0, bytesRead));
    }
    return h.digest('hex');
  } finally {
    fs.closeSync(fd);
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
 * Preserves the high-quality newly AI-generated 48 kHz 24-bit stems (lead, harmonies, doubles, ad-libs)
 * with clean studio EQ, single-stage musical compression, de-essing, IR convolution reverb, and BPM ping-pong delay.
 */
async function mixGeneratedAiVocalStems({
  aiVersionResult,
  workDir,
  bpm,
  genre,
  presetId = 'melodic_rap',
  fx,
  versionVariant, // 1 | 2 | 3
  onFfmpegProgress,
  shouldCancel,
}) {
  const caps = getFfmpegCapabilities();
  const genreProf = getGenreProductionProfile(genre);
  const pid = String(presetId || 'melodic_rap').toLowerCase();

  const vocalEnergy = Math.max(0, Math.min(100, Number(fx.vocalEnergy ?? 72)));
  const vocalClarity = Math.max(0, Math.min(100, Number(fx.vocalClarity ?? 76)));
  const harmonyIntensity = Math.max(0, Math.min(100, Number(fx.harmonyIntensity ?? fx.harmoniesMix ?? 48)));
  const doublingSlider = Math.max(0, Math.min(100, Number(fx.vocalDoubling ?? 42)));
  const compSlider = Math.max(0, Math.min(100, Number(fx.compression ?? 70)));
  const reverbSlider = Math.max(0, Math.min(100, Number(fx.reverbMix ?? 32)));
  const delaySlider = Math.max(0, Math.min(100, Number(fx.delayMix ?? 24)));
  const stereoWidthSlider = Math.max(0, Math.min(100, Number(fx.stereoWidth ?? 62)));
  const satSlider = fx.saturation != null ? Math.max(0, Math.min(100, Number(fx.saturation))) : null;

  const isCleanStudio = pid === 'clean_studio';
  const isRage = pid === 'rage_vocals';
  const isDrill = pid === 'aggressive_drill';
  const isRnb = pid === 'smooth_rnb';
  const isTrap = pid === 'trap_flow';

  const irPreset =
    isCleanStudio || isDrill
      ? 'room_punchy'
      : isRnb || versionVariant === 2
        ? 'hall_atmospheric'
        : versionVariant === 3 || isTrap
          ? 'room_punchy'
          : genreProf.reverbPreset;
  const irPath = ensureReverbImpulseWav(IR_STORAGE_DIR, irPreset, SAMPLE_RATE);

  // Balanced, preset-aware studio send levels (avoids artificial underwater reverb/delay wash)
  const baseRev = (reverbSlider / 100) * (isCleanStudio ? 0.24 : isDrill ? 0.22 : isRnb ? 0.44 : 0.36);
  const baseDel = (delaySlider / 100) * (isCleanStudio ? 0.16 : isDrill ? 0.20 : 0.30);
  const widthFactor = 0.96 + (stereoWidthSlider / 100) * 0.42;

  let reverbWet;
  let delayWet;
  let stereoSide;
  let harmGain;
  let dblGain;
  let adlibGain;

  if (versionVariant === 1) {
    reverbWet = Math.max(0.06, Math.min(0.38, baseRev));
    delayWet = Math.max(0.04, Math.min(0.28, baseDel));
    stereoSide = Number(Math.min(1.36, widthFactor).toFixed(2));
    harmGain = isCleanStudio ? Math.min(0.18, (harmonyIntensity / 100) * 0.25) : Math.max(0.08, (harmonyIntensity / 100) * (isRnb ? 0.52 : 0.36));
    dblGain = isCleanStudio ? Math.min(0.14, (doublingSlider / 100) * 0.22) : Math.max(0.08, (doublingSlider / 100) * (isRage ? 0.58 : 0.40));
    adlibGain = isCleanStudio ? 0.22 : isTrap || isDrill || isRage ? 0.56 : 0.44;
  } else if (versionVariant === 2) {
    reverbWet = Math.max(0.22, Math.min(0.54, baseRev + 0.16));
    delayWet = Math.max(0.14, Math.min(0.38, baseDel + 0.10));
    stereoSide = Number(Math.min(1.48, widthFactor + 0.14).toFixed(2));
    harmGain = Math.max(0.24, (harmonyIntensity / 100) * 0.58 + 0.12);
    dblGain = Math.max(0.12, (doublingSlider / 100) * 0.34);
    adlibGain = 0.54;
  } else {
    reverbWet = Math.max(0.08, Math.min(0.28, baseRev * 0.85));
    delayWet = Math.max(0.10, Math.min(0.32, baseDel + 0.06));
    stereoSide = Number(Math.min(1.44, widthFactor + 0.08).toFixed(2));
    harmGain = Math.max(0.14, (harmonyIntensity / 100) * 0.40 + 0.08);
    dblGain = Math.max(0.32, (doublingSlider / 100) * 0.54 + 0.14);
    adlibGain = 0.62;
  }

  const eqLow = Number(fx.eqLowDb ?? 0);
  const eqMid = Number(fx.eqMidDb ?? 0);
  const eqHigh = Number(fx.eqHighDb ?? 0);
  const clarityShift = ((vocalClarity - 50) / 50) * 1.8; // gentle, non-piercing presence trim
  const compExtra = ((compSlider - 65) / 35) * 2.0 + ((vocalEnergy - 50) / 50) * 1.0;

  const mudCut = Math.max(-4.2, Math.min(1.5, genreProf.mudCutDb * 0.72 + eqLow * 0.35)).toFixed(1);
  const presenceDb = Math.max(-2.5, Math.min(3.8, genreProf.presenceDb * 0.52 + eqMid * 0.35 + clarityShift + (isDrill || isRage ? 0.8 : 0))).toFixed(1);
  const airDb = Math.max(-2.0, Math.min(3.6, genreProf.airDb * 0.48 + eqHigh * 0.35 + clarityShift * 0.65)).toFixed(1);

  // Dual-stage transparent studio compression:
  // Stage A: fast peak-taming (catches consonants/plosives cleanly)
  // Stage B: gentle optical smoothing (keeps vocal upfront & consistent without pumping)
  const fastThresh = Math.max(-20, Math.min(-12, -15.5 - compExtra * 0.5)).toFixed(1);
  const optoThresh = Math.max(-24, Math.min(-15, -19.0 - compExtra * 0.6)).toFixed(1);
  const optoRatio = Math.max(1.8, Math.min(3.2, 2.0 + (compSlider / 100) * 0.9)).toFixed(1);
  const deessI = Math.max(0.18, Math.min(0.68, ((fx.deEsser ?? 58) / 100) * 0.48 + genreProf.deessIntensity * 0.32)).toFixed(2);

  // Surgical, musical vocal strip:
  // 1) Clean 82-98 Hz HPF + 16.5 kHz ultrasonic cleanup
  // 2) Mud control (250-290 Hz) + anti-boxiness cut (520 Hz)
  // 3) Surgical metallic/nasal de-harshness notches (2650 Hz & 4650 Hz)
  // 4) Smooth presence lift (3500 Hz) + airy shelf (9200 Hz)
  // 5) Dual-stage compression (fast peak + optical leveler) + precision de-esser
  const leadStrip = [
    `highpass=f=${Math.max(78, Math.min(102, genreProf.highpassHz))}`,
    `lowpass=f=16500`,
    `equalizer=f=${genreProf.mudCutFreq}:width_type=q:w=1.2:g=${mudCut}`,
    `equalizer=f=520:width_type=q:w=1.6:g=-1.2`,
    `equalizer=f=2650:width_type=q:w=2.2:g=-1.5`,
    `equalizer=f=4650:width_type=q:w=2.4:g=-0.9`,
    `equalizer=f=3500:width_type=q:w=1.2:g=${presenceDb}`,
    `treble=g=${airDb}:f=9200`,
    `acompressor=threshold=${fastThresh}dB:ratio=2.4:attack=5:release=55:knee=4:makeup=1.1`,
    `acompressor=threshold=${optoThresh}dB:ratio=${optoRatio}:attack=18:release=135:knee=6:makeup=1.35`,
    `deesser=i=${deessI}:m=0.52:f=0.58:s=o`,
  ];

  // Controlled preset-aware analog/harmonic saturation (Rage = aggressive drive; Drill/Trap = crisp punch; Studio Clean = none)
  const satAmount = satSlider != null ? satSlider / 100 : isRage ? 0.68 : isDrill ? 0.42 : isTrap ? 0.30 : isCleanStudio ? 0.0 : 0.14;
  if (satAmount >= 0.22 || versionVariant === 3) {
    const satThresh = isRage ? '0.74' : isDrill || versionVariant === 3 ? '0.84' : '0.90';
    leadStrip.push(`asoftclip=type=tanh:threshold=${satThresh}`);
  }

  // Optional manual pitch shift (only invoked if explicitly non-zero)
  const shiftSemi = Number(fx.pitchShiftSemitones || 0);
  if (Math.abs(shiftSemi) >= 0.25 && caps.rubberbandSupported) {
    leadStrip.push(`rubberband=pitch=${Math.pow(2, shiftSemi / 12).toFixed(4)}:formant=preserved`);
  }

  const delaySubdiv = versionVariant === 2 || isRnb ? 'dotted_eighth' : isTrap ? 'quarter' : genreProf.delaySubdivision;
  const { leftMs, rightMs } = computeDelayTimesMs(bpm, delaySubdiv);
  const dL = Math.max(85, Math.min(720, leftMs));
  const dR = Math.max(120, Math.min(920, rightMs));
  const dFeedback = versionVariant === 2 ? 0.36 : isCleanStudio || isDrill ? 0.14 : 0.22;

  // Build clean, strictly bounded 48 kHz 24-bit multi-stem studio mixgraph:
  // [0:a]=AI Lead, [1:a]=Reverb IR, [2:a]=AI Harmonies, [3:a]=AI Doubles, [4:a]=AI Ad-Libs
  const tailPadSec = versionVariant === 2 ? 1.8 : versionVariant === 1 ? 1.2 : 0.95;
  const rawVocalDurSec = Math.max(4, Number(aiVersionResult.durationSec) || 12);
  const boundedVocalDurSec = Number((rawVocalDurSec + tailPadSec).toFixed(3));

  // Parallel Aphex-style 48 kHz studio air exciter restores silky 7.5-15 kHz harmonic sheen
  // cleanly on top of 22.05 kHz-originated neural voice conversion without boosting harsh mid buzz!
  const airExciterGain = isCleanStudio ? '0.11' : isRage ? '0.18' : '0.14';
  const fcParts = [
    `[0:a]aresample=${SAMPLE_RATE},${leadStrip.join(',')},asplit=2[lead_main][lead_exc_in]`,
    `[lead_exc_in]highpass=f=3600,lowpass=f=7200,volume=1.6,asoftclip=type=tanh:threshold=0.55,highpass=f=7400,lowpass=f=15200,volume=${airExciterGain}[lead_air]`,
    `[lead_main][lead_air]amix=inputs=2:normalize=0:duration=first,pan=stereo|c0=c0|c1=c0[lead_clean]`,
    `[2:a]aresample=${SAMPLE_RATE},highpass=f=240,lowpass=f=7800,equalizer=f=2700:width_type=q:w=1.8:g=-1.8,acompressor=threshold=-20dB:ratio=2.8:attack=10:release=110,volume=${harmGain.toFixed(2)}[harm_clean]`,
    `[3:a]aresample=${SAMPLE_RATE},highpass=f=200,lowpass=f=8800,equalizer=f=2650:width_type=q:w=2.0:g=-1.4,acompressor=threshold=-20dB:ratio=3.0:attack=8:release=90,volume=${dblGain.toFixed(2)}[dbl_clean]`,
    `[4:a]aresample=${SAMPLE_RATE},highpass=f=320,lowpass=f=6800,acompressor=threshold=-20dB:ratio=3.0:attack=8:release=90,volume=${adlibGain.toFixed(2)}[adlib_clean]`,
  ];

  const mixInputs = ['[lead_clean]', '[harm_clean]', '[dbl_clean]', '[adlib_clean]'];

  // Strictly bounded duration with atrim + asetpts so no downstream filter ever sees an unbounded stream
  fcParts.push(
    `${mixInputs.join('')}amix=inputs=${mixInputs.length}:normalize=0:duration=longest,` +
    `apad=pad_dur=${tailPadSec.toFixed(2)},atrim=0:${boundedVocalDurSec},asetpts=PTS-STARTPTS,` +
    `asplit=3[dry_bus][rev_in][del_in]`
  );

  // Genuine 48 kHz Studio Convolution Reverb Send (high-passed & de-harshed so reverb stays silky)
  if (caps.convolutionReverbSupported) {
    const revLp = versionVariant === 2 || isRnb ? 6800 : isDrill ? 4600 : 5800;
    const revBusGain = (versionVariant === 2 ? reverbWet * 0.95 : versionVariant === 3 ? reverbWet * 0.55 : reverbWet * 0.78).toFixed(2);
    fcParts.push(
      `[rev_in]highpass=f=300,lowpass=f=${revLp}[rev_eq];` +
      `[rev_eq][1:a]afir=dry=0:wet=10,volume=${revBusGain},atrim=0:${boundedVocalDurSec},asetpts=PTS-STARTPTS[rev_wet]`
    );
  } else {
    fcParts.push(
      `[rev_in]highpass=f=300,lowpass=f=5800,aecho=0.8:0.85:45|95|170:0.34|0.26|0.18,volume=${reverbWet.toFixed(2)},atrim=0:${boundedVocalDurSec},asetpts=PTS-STARTPTS[rev_wet]`
    );
  }

  // Pure-Wet BPM-Synced Stereo Ping-Pong Delay Send (band-limited so echoes stay behind lead vocals)
  const delayBusGain = (versionVariant === 2 ? delayWet * 0.72 : versionVariant === 3 ? delayWet * 0.48 : delayWet * 0.40).toFixed(2);
  fcParts.push(
    `[del_in]highpass=f=420,lowpass=f=3800,asplit=2[dl_src][dr_src];` +
    `[dl_src]adelay=${dL}|${dL},aecho=0.9:0.78:${dL * 2}:${dFeedback.toFixed(2)},pan=stereo|c0=c0|c1=0.22*c0,atrim=0:${boundedVocalDurSec},asetpts=PTS-STARTPTS[del_l];` +
    `[dr_src]adelay=${dR}|${dR},aecho=0.9:0.78:${dR * 2}:${dFeedback.toFixed(2)},pan=stereo|c0=0.22*c1|c1=c1,atrim=0:${boundedVocalDurSec},asetpts=PTS-STARTPTS[del_r];` +
    `[del_l][del_r]amix=inputs=2:normalize=0:duration=first,volume=${delayBusGain}[del_wet]`
  );

  fcParts.push(
    `[dry_bus][rev_wet][del_wet]amix=inputs=3:normalize=0:duration=first,` +
    `stereotools=mlev=1.0:slev=${stereoSide.toFixed(2)},` +
    `alimiter=limit=0.92:attack=5:release=60:level=disabled[vocal_out]`
  );

  const mixedVocalPath = path.join(workDir, `vocal_mixed_v${versionVariant}.wav`);
  await runFfmpeg(
    [
      '-i', aiVersionResult.leadWavPath,
      '-i', irPath,
      '-i', aiVersionResult.harmoniesWavPath,
      '-i', aiVersionResult.doublesWavPath,
      '-i', aiVersionResult.adlibsWavPath,
      '-filter_complex', fcParts.join(';'),
      '-map', '[vocal_out]',
      '-t', boundedVocalDurSec.toFixed(3),
      '-ac', '2',
      '-ar', String(SAMPLE_RATE),
      '-c:a', 'pcm_s24le',
      mixedVocalPath,
    ],
    {
      label: `Song ${versionVariant} vocal bus mix`,
      expectedDurationSec: boundedVocalDurSec,
      onProgress: onFfmpegProgress,
      shouldCancel,
    }
  );

  return {
    vocalWavPath: mixedVocalPath,
    dspSummary: {
      autotuneIntensity: Number(aiVersionResult.autotuneApplied?.strength ?? fx.autotuneIntensity ?? 78),
      retuneSpeedMs: Number(aiVersionResult.autotuneApplied?.retuneSpeedMs ?? fx.retuneSpeedMs ?? 12),
      humanize: Number(aiVersionResult.autotuneApplied?.humanize ?? fx.humanize ?? 40),
      meanPitchCorrectionCents: Number(aiVersionResult.meanPitchCorrectionCents ?? 0),
      vocalEnergy,
      melodyComplexity: Number(fx.melodyComplexity ?? 65),
      vocalClarity,
      harmonyIntensity,
      saturation: Math.round(satAmount * 100),
      reverbPreset: irPreset,
      reverbWet: Number(reverbWet.toFixed(2)),
      delayMs: `${dL}/${dR}ms`,
      delayWet: Number(delayWet.toFixed(2)),
      stereoSideLevel: stereoSide,
      genreProfile: genreProf.label,
      presetApplied: aiVersionResult.presetLabel || pid,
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
  onFfmpegProgress,
  shouldCancel,
}) {
  const caps = getFfmpegCapabilities();
  const safeDur = Math.max(8, Math.min(240, targetDurationSec));
  const safeDurStr = safeDur.toFixed(3);
  const fadeOutStart = Math.max(1, safeDur - 1.5).toFixed(2);
  const ffOpts = {
    label: `Song ${versionIndex} instrumental preparation`,
    expectedDurationSec: safeDur,
    onProgress: onFfmpegProgress,
    shouldCancel,
  };

  if (versionIndex === 1) {
    await runFfmpeg(
      [
        '-stream_loop', '-1',
        '-i', customBeatPath,
        '-t', safeDurStr,
        '-af',
        `atrim=0:${safeDurStr},asetpts=PTS-STARTPTS,highpass=f=28,equalizer=f=2800:width_type=q:w=1.1:g=-2.2,equalizer=f=120:width_type=q:w=1.0:g=0.8,afade=t=out:st=${fadeOutStart}:d=1.4`,
        '-ac', '2',
        '-ar', String(SAMPLE_RATE),
        '-c:a', 'pcm_s24le',
        outPath,
      ],
      ffOpts
    );
    return 'Selected Beat + Clean Radio Pocket';
  }

  if (versionIndex === 2) {
    const padPath = path.join(workDir, 'atm_pad_v2.wav');
    generateAtmosphericPadBedWav(padPath, { rootKey: musicalKey, scale: musicalScale, bpm, durationSec: safeDur, seed: 7331 });
    const hallIrPath = ensureReverbImpulseWav(IR_STORAGE_DIR, 'hall_atmospheric', SAMPLE_RATE);

    if (caps.convolutionReverbSupported) {
      await runFfmpeg(
        [
          '-stream_loop', '-1',
          '-i', customBeatPath,
          '-i', padPath,
          '-i', hallIrPath,
          '-t', safeDurStr,
          '-filter_complex',
          `[0:a]atrim=0:${safeDurStr},asetpts=PTS-STARTPTS,highpass=f=32,lowpass=f=14500,equalizer=f=2600:width_type=q:w=1.0:g=-2.6,asplit=2[b_dry][b_rev_in];` +
          `[b_rev_in]highpass=f=320,lowpass=f=5600[b_rev_eq];` +
          `[b_rev_eq][2:a]afir=dry=0:wet=10,volume=0.28,atrim=0:${safeDurStr},asetpts=PTS-STARTPTS[b_rev];` +
          `[1:a]atrim=0:${safeDurStr},asetpts=PTS-STARTPTS,highpass=f=160,lowpass=f=4500,volume=0.38[pad];` +
          `[b_dry][b_rev][pad]amix=inputs=3:normalize=0:duration=first,stereotools=mlev=0.96:slev=1.28,afade=t=out:st=${fadeOutStart}:d=1.4,alimiter=limit=0.92:attack=5:release=60:level=disabled[out]`,
          '-map', '[out]',
          '-ac', '2',
          '-ar', String(SAMPLE_RATE),
          '-c:a', 'pcm_s24le',
          outPath,
        ],
        ffOpts
      );
    } else {
      await runFfmpeg(
        [
          '-stream_loop', '-1',
          '-i', customBeatPath,
          '-i', padPath,
          '-t', safeDurStr,
          '-filter_complex',
          `[0:a]atrim=0:${safeDurStr},asetpts=PTS-STARTPTS,highpass=f=32,lowpass=f=14500,equalizer=f=2600:width_type=q:w=1.0:g=-2.6[b_dry];` +
          `[1:a]atrim=0:${safeDurStr},asetpts=PTS-STARTPTS,volume=0.38[pad];` +
          `[b_dry][pad]amix=inputs=2:normalize=0:duration=first,stereotools=mlev=0.96:slev=1.28,afade=t=out:st=${fadeOutStart}:d=1.4,alimiter=limit=0.92:attack=5:release=60:level=disabled[out]`,
          '-map', '[out]',
          '-ac', '2',
          '-ar', String(SAMPLE_RATE),
          '-c:a', 'pcm_s24le',
          outPath,
        ],
        ffOpts
      );
    }
    return 'Selected Beat + Atmospheric Spatial Flip';
  }

  await runFfmpeg(
    [
      '-stream_loop', '-1',
      '-i', customBeatPath,
      '-t', safeDurStr,
      '-af',
      `atrim=0:${safeDurStr},asetpts=PTS-STARTPTS,highpass=f=30,equalizer=f=62:width_type=q:w=1.1:g=2.2,equalizer=f=2600:width_type=q:w=1.1:g=-2.2,treble=g=1.8:f=9500,` +
      `acompressor=threshold=-16dB:ratio=2.2:attack=12:release=95:makeup=1.2,` +
      `stereotools=mlev=1.0:slev=1.22,afade=t=out:st=${fadeOutStart}:d=1.4,alimiter=limit=0.92:attack=5:release=60:level=disabled`,
      '-ac', '2',
      '-ar', String(SAMPLE_RATE),
      '-c:a', 'pcm_s24le',
      outPath,
    ],
    ffOpts
  );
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
 * Compute 96-bar normalized waveform peaks from a rendered 48 kHz 24-bit WAV file
 * using zero-spawn streaming reads (falls back to FFmpeg decode only for non-PCM files).
 */
async function computeWaveformFromWav(wavPath, bars = 96) {
  const fast = analyzePcmWavStreaming(wavPath, bars);
  if (fast && Array.isArray(fast.waveformPeaks) && fast.waveformPeaks.length === bars) {
    return fast.waveformPeaks;
  }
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

const SYNTH_STEM_KEYS = [
  ['lead', 'leadWavPath'],
  ['harmonies', 'harmoniesWavPath'],
  ['doubles', 'doublesWavPath'],
  ['adlibs', 'adlibsWavPath'],
];

/**
 * Persist newly synthesized AI vocal stems (lead, harmonies, doubles, ad-libs) to disk AND Firestore
 * BEFORE FFmpeg mastering starts — so if mastering fails or the server restarts, mastering can retry
 * cleanly without ever regenerating the vocals!
 */
export async function saveSynthesizedVersionCheckpoint(songId, versionIndex, aiVer, persistence = null) {
  const songDir = path.join(RECORDS_STORAGE_DIR, songId);
  const aiDir = path.join(songDir, `ai_v${versionIndex}`);
  fs.mkdirSync(aiDir, { recursive: true });

  const stemFiles = {};
  for (const [stemKey, pathProp] of SYNTH_STEM_KEYS) {
    const srcPath = aiVer[pathProp];
    if (!srcPath || !fs.existsSync(srcPath)) {
      throw new Error(`Synthesized vocal stem '${stemKey}' missing on disk for Song ${versionIndex}.`);
    }
    const ext = path.extname(srcPath).toLowerCase() === '.wav' ? 'wav' : 'flac';
    const canonicalPath = path.join(aiDir, `${stemKey}.${ext}`);
    if (path.resolve(srcPath) !== path.resolve(canonicalPath)) {
      fs.copyFileSync(srcPath, canonicalPath);
    }
    stemFiles[stemKey] = {
      ext,
      relPath: `ai_v${versionIndex}/${stemKey}.${ext}`,
      localPath: canonicalPath,
    };
  }

  const savedMeta = {
    versionIndex,
    durationSec: Number(aiVer.durationSec || 12),
    sampleRate: Number(aiVer.sampleRate || SAMPLE_RATE),
    bitDepth: Number(aiVer.bitDepth || 24),
    presetLabel: aiVer.presetLabel || '',
    autotuneApplied: aiVer.autotuneApplied || undefined,
    meanPitchCorrectionCents: Number(aiVer.meanPitchCorrectionCents || 0),
    flowStyle: aiVer.flowStyle || '',
    baseVoiceSelected: aiVer.baseVoiceSelected || '',
    melodySample: Array.isArray(aiVer.melodySample) ? aiVer.melodySample : [],
    linesPerformed: Number(aiVer.linesPerformed || 0),
    sections: Array.isArray(aiVer.sections) ? aiVer.sections : [],
    modelStack: aiVer.modelStack || 'Kokoro-82M + OpenVoice v2 FP32 + Formant-Preserving TD-PSOLA Auto-Tune',
    stemFormats: {
      lead: stemFiles.lead.ext,
      harmonies: stemFiles.harmonies.ext,
      doubles: stemFiles.doubles.ext,
      adlibs: stemFiles.adlibs.ext,
    },
    savedAt: new Date().toISOString(),
  };

  fs.writeFileSync(path.join(aiDir, 'meta.json'), JSON.stringify(savedMeta, null, 2));

  // Mirror synthesized stems to Firestore asynchronously in background so FFmpeg mastering
  // NEVER stalls at 32% waiting on cloud storage RPCs or quota backoff!
  if (persistence?.enabled) {
    const mirrorFn = async () => {
      for (const [stemKey] of SYNTH_STEM_KEYS) {
        const info = stemFiles[stemKey];
        if (!fs.existsSync(info.localPath)) continue;
        await persistence.persistAudioBlob(songId, info.relPath, info.localPath, {
          contentType: info.ext === 'flac' ? 'audio/flac' : 'audio/wav',
          compressedAsFlac: false,
        });
      }
    };
    if (typeof persistence.enqueueBackgroundPersist === 'function') {
      persistence.enqueueBackgroundPersist(mirrorFn);
    } else {
      void mirrorFn().catch(() => {});
    }
  }

  return {
    savedMeta,
    hydratedAiVer: {
      ...savedMeta,
      leadWavPath: stemFiles.lead.localPath,
      harmoniesWavPath: stemFiles.harmonies.localPath,
      doublesWavPath: stemFiles.doubles.localPath,
      adlibsWavPath: stemFiles.adlibs.localPath,
    },
  };
}

/**
 * Load saved synthesized AI vocal stems for a song version from local disk or Firestore persistent store.
 * Returns null if stems were not previously synthesized for this version.
 */
export async function loadSynthesizedVersionCheckpoint(songId, versionIndex, savedMetaHint = null, persistence = null) {
  const songDir = path.join(RECORDS_STORAGE_DIR, songId);
  const aiDir = path.join(songDir, `ai_v${versionIndex}`);
  const metaPath = path.join(aiDir, 'meta.json');

  let meta = savedMetaHint || null;
  if (!meta && fs.existsSync(metaPath)) {
    try {
      meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    } catch {
      meta = null;
    }
  }
  if (!meta) return null;

  fs.mkdirSync(aiDir, { recursive: true });
  const stemFormats = meta.stemFormats || { lead: 'flac', harmonies: 'flac', doubles: 'flac', adlibs: 'flac' };
  const resolvedPaths = {};

  for (const [stemKey, pathProp] of SYNTH_STEM_KEYS) {
    const ext = stemFormats[stemKey] === 'wav' ? 'wav' : 'flac';
    const localPath = path.join(aiDir, `${stemKey}.${ext}`);
    const altExt = ext === 'flac' ? 'wav' : 'flac';
    const altLocalPath = path.join(aiDir, `${stemKey}.${altExt}`);

    if (fs.existsSync(localPath) && fs.statSync(localPath).size >= 1024) {
      resolvedPaths[pathProp] = localPath;
      continue;
    }
    if (fs.existsSync(altLocalPath) && fs.statSync(altLocalPath).size >= 1024) {
      resolvedPaths[pathProp] = altLocalPath;
      continue;
    }
    if (persistence?.enabled) {
      const ok = await persistence.restoreAudioBlob(
        songId,
        `ai_v${versionIndex}/${stemKey}.${ext}`,
        localPath,
        decodeLosslessFlacToWav
      );
      if (ok && fs.existsSync(localPath)) {
        resolvedPaths[pathProp] = localPath;
        continue;
      }
    }
    return null;
  }

  return {
    ...meta,
    ...resolvedPaths,
  };
}

/**
 * Persist completed mastered song audio files (320 kbps MP3 + lossless 24-bit FLAC archives for 24-bit WAV)
 * to Firestore in the background so playback/download starts immediately and server restarts preserve songs.
 */
export function persistCompletedVersionAssets(songId, versionIndex, persistence = null, { includeWavArchive = true } = {}) {
  if (!persistence?.enabled) return;
  const vDir = path.join(RECORDS_STORAGE_DIR, songId, `v${versionIndex}`);
  const runPersist = async () => {
    const mp3Items = [
      [`v${versionIndex}/mix.mp3`, path.join(vDir, 'mix.mp3')],
      [`v${versionIndex}/vocals.mp3`, path.join(vDir, 'vocals.mp3')],
      [`v${versionIndex}/instrumental.mp3`, path.join(vDir, 'instrumental.mp3')],
    ];
    for (const [relPath, filePath] of mp3Items) {
      if (fs.existsSync(filePath)) {
        await persistence.persistAudioBlob(songId, relPath, filePath, {
          contentType: 'audio/mpeg',
          compressedAsFlac: false,
        });
      }
    }

    if (!includeWavArchive) return;

    // Archive 24-bit WAV masters losslessly as 24-bit FLAC (~2.5-3x smaller, bit-exact on restore!)
    const wavItems = [
      [`v${versionIndex}/mix.wav`, path.join(vDir, 'mix.wav')],
      [`v${versionIndex}/vocals.wav`, path.join(vDir, 'vocals.wav')],
      [`v${versionIndex}/instrumental.wav`, path.join(vDir, 'instrumental.wav')],
    ];
    for (const [relPath, wavPath] of wavItems) {
      if (!fs.existsSync(wavPath)) continue;
      const tmpFlac = `${wavPath}.archive.flac`;
      try {
        await encodeWavToLosslessFlac(wavPath, tmpFlac);
        await persistence.persistAudioBlob(songId, relPath, wavPath, {
          contentType: 'audio/wav',
          compressedAsFlac: true,
          actualFilePath: tmpFlac,
        });
      } catch (err) {
        console.warn(`[cloutRecordsEngine] Lossless WAV archive skipped for ${relPath}:`, err?.message || err);
      } finally {
        fs.rmSync(tmpFlac, { force: true });
      }
    }
  };

  if (typeof persistence.enqueueBackgroundPersist === 'function') {
    persistence.enqueueBackgroundPersist(runPersist);
  } else {
    void runPersist().catch(() => {});
  }
}

/**
 * Mix & master one newly AI-generated song version into 48 kHz 24-bit WAV first,
 * then encode 48 kHz 320 kbps CBR MP3 separately and sequentially!
 * Reports real FFmpeg progress across each sub-stage.
 */
export async function masterGeneratedAiVersion({
  songId,
  versionIndex,
  aiVersionResult,
  customBeatPath,
  title,
  artistHandle,
  genre,
  presetId = 'melodic_rap',
  mood,
  bpm,
  musicalKey,
  musicalScale,
  fx,
  seedOffset = 0,
  totalSongs = 3,
  isQuickPreview = false,
  onMasterProgress,
  shouldCancel,
}) {
  const caps = getFfmpegCapabilities();
  const spec = VERSION_SPECS.find((v) => v.versionIndex === versionIndex) || VERSION_SPECS[0];
  const genreProf = getGenreProductionProfile(genre);
  const songDir = path.join(RECORDS_STORAGE_DIR, songId);
  const vDir = path.join(songDir, `v${versionIndex}`);
  fs.mkdirSync(vDir, { recursive: true });
  const songTag = isQuickPreview ? 'Quick Preview' : totalSongs === 1 ? 'Song 1' : `Song ${versionIndex}/${totalSongs}`;

  const emitMasterStep = (subBase, subSpan, stepLabel) => (ffInfo) => {
    const subPct = Math.max(0, Math.min(100, Number(ffInfo?.percent || 0)));
    const overallMasterPct = Math.max(0, Math.min(100, Math.round(subBase + (subPct / 100) * subSpan)));
    onMasterProgress?.({
      versionIndex,
      stepLabel,
      stepPercent: subPct,
      overallMasterPct,
      outTimeSec: ffInfo?.outTimeSec || 0,
      totalSec: ffInfo?.totalSec || 0,
      speed: ffInfo?.speed || '',
    });
  };

  // 1. Mix the brand-new AI vocal stems (lead + harmonies + doubles + ad-libs) through 48kHz studio bus
  emitMasterStep(0, 28, `${songTag} — mixing vocal bus (EQ, dual-stage comp, air exciter, IR reverb & delay)`)({ percent: 0 });
  const { vocalWavPath, dspSummary } = await mixGeneratedAiVocalStems({
    aiVersionResult,
    workDir: vDir,
    bpm,
    genre,
    presetId,
    fx,
    versionVariant: versionIndex,
    onFfmpegProgress: emitMasterStep(0, 28, `${songTag} — mixing vocal bus`),
    shouldCancel,
  });
  if (shouldCancel?.()) throw new Error('Generation cancelled by user.');

  // 2. Prepare 48 kHz 24-bit instrumental matched to the generated vocal's full duration
  const instWavPath = path.join(vDir, 'instrumental.wav');
  const vocalStats = analyzePcmWavStreaming(vocalWavPath, 32);
  const vocalDurationSec = Math.max(5, vocalStats?.durationSec || Number(aiVersionResult.durationSec) || 12);
  const targetMixDurationSec = Number((vocalDurationSec + (isQuickPreview ? 0.6 : 1.2)).toFixed(2));
  let beatLabel = `Clout ${genreProf.label} 48kHz Synth`;

  emitMasterStep(28, 16, `${songTag} — preparing 48 kHz instrumental`)({ percent: 0 });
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
      onFfmpegProgress: emitMasterStep(28, 16, `${songTag} — preparing instrumental beat`),
      shouldCancel,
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
    emitMasterStep(28, 16, `${songTag} — 48 kHz instrumental ready`)({ percent: 100 });
  }
  if (shouldCancel?.()) throw new Error('Generation cancelled by user.');

  // 3. Zero-spawn streaming RMS analysis for exact Vocal-to-Instrumental balance & headroom calibration
  const vStats = vocalStats || measureActiveAudioStats(await decodeAudioToMonoFloat32(vocalWavPath), SAMPLE_RATE);
  const iStats = analyzePcmWavStreaming(instWavPath, 32) || measureActiveAudioStats(await decodeAudioToMonoFloat32(instWavPath), SAMPLE_RATE);

  const userVocalVolDb = percentToDbOffset(fx.vocalVolume, 100);
  const userInstVolDb = percentToDbOffset(fx.instrumentalVolume, 100);

  // Maintain crisp, clear vocals sitting cleanly (+2.2..+3.0 dB) in front of the instrumental
  const targetVocalLeadDb = genreProf.vocalBeatOffsetDb * 0.5 + spec.vocalBiasDb * 0.5;
  const autoTrimDb = Math.max(-9.0, Math.min(9.5, iStats.activeRmsDb + targetVocalLeadDb - vStats.activeRmsDb));
  const finalVocalGainDb = Math.max(-18.0, Math.min(13.0, Number((autoTrimDb + userVocalVolDb).toFixed(2))));

  const baseInstDb = versionIndex === 3 ? -0.9 : versionIndex === 2 ? -1.5 : -1.2;
  const finalInstGainDb = Math.max(-24.0, Math.min(5.0, Number((baseInstDb + userInstVolDb).toFixed(2))));

  // Compute exact calibrated master gain to hit target studio loudness cleanly WITHOUT 192kHz dynamic loudnorm pumping!
  const targetLufs = Math.max(-14.0, Math.min(-11.0, Number((genreProf.targetLufs + spec.targetLufsOffset).toFixed(1))));
  const estInstMixDb = iStats.activeRmsDb + finalInstGainDb;
  const estVocalMixDb = vStats.activeRmsDb + finalVocalGainDb;
  const combinedPower = Math.pow(10, estInstMixDb / 10) + Math.pow(10, estVocalMixDb / 10);
  const estCombinedRmsDb = 10 * Math.log10(Math.max(1e-7, combinedPower));
  const desiredActiveRmsDb = targetLufs - 0.6;
  const masterGainDb = Math.max(-6.0, Math.min(6.5, Number((desiredActiveRmsDb - estCombinedRmsDb).toFixed(2))));

  const mixDurSec = Number(Math.max(iStats.durationSec || targetMixDurationSec, vocalDurationSec).toFixed(3));
  const mixDurStr = mixDurSec.toFixed(3);
  const mixWavPath = path.join(vDir, 'mix.wav');

  // Transparent studio mastering bus: calibrated gain -> gentle glue compression -> -1.0 dBFS true-peak ceiling (zero clipping!)
  const glueRatio = versionIndex === 3 ? '2.1' : '1.7';
  const masterTail =
    `volume=${masterGainDb}dB,` +
    `acompressor=threshold=-14dB:ratio=${glueRatio}:attack=18:release=130:knee=5:makeup=1.1,` +
    `alimiter=limit=0.89:attack=5:release=60:level=disabled`;

  // Strictly bounded apad=whole_dur + atrim + asetpts (NEVER unbounded apad!)
  let mixFilterComplex;
  if (caps.sidechainSupported) {
    const scRatio = versionIndex === 3 ? '2.1' : versionIndex === 2 ? '1.6' : '1.9';
    mixFilterComplex =
      `[0:a]atrim=0:${mixDurStr},asetpts=PTS-STARTPTS,volume=${finalInstGainDb}dB[inst_pre];` +
      `[1:a]volume=${finalVocalGainDb}dB,apad=whole_dur=${mixDurStr},atrim=0:${mixDurStr},asetpts=PTS-STARTPTS[vox_pad];` +
      `[vox_pad]asplit=2[vox_mix][vox_sc];` +
      `[inst_pre][vox_sc]sidechaincompress=threshold=0.05:ratio=${scRatio}:attack=10:release=145:makeup=1[inst_ducked];` +
      `[inst_ducked][vox_mix]amix=inputs=2:duration=first:dropout_transition=2:normalize=0,${masterTail}[master_out]`;
  } else {
    mixFilterComplex =
      `[0:a]atrim=0:${mixDurStr},asetpts=PTS-STARTPTS,volume=${finalInstGainDb}dB[inst_pre];` +
      `[1:a]volume=${finalVocalGainDb}dB,apad=whole_dur=${mixDurStr},atrim=0:${mixDurStr},asetpts=PTS-STARTPTS[vox_mix];` +
      `[inst_pre][vox_mix]amix=inputs=2:duration=first:dropout_transition=2:normalize=0,${masterTail}[master_out]`;
  }

  // 4. Generate 48 kHz / 24-bit WAV masters FIRST (full mix + isolated vocals stem)
  emitMasterStep(44, 24, `${songTag} — rendering 48 kHz / 24-bit WAV master`)({ percent: 0 });
  await runFfmpeg(
    [
      '-i', instWavPath,
      '-i', vocalWavPath,
      '-filter_complex', mixFilterComplex,
      '-map', '[master_out]',
      '-t', mixDurStr,
      '-ac', '2',
      '-ar', String(SAMPLE_RATE),
      '-c:a', 'pcm_s24le', // 48 kHz / 24-bit studio WAV master!
      mixWavPath,
    ],
    {
      label: `${songTag} 24-bit WAV master`,
      expectedDurationSec: mixDurSec,
      onProgress: emitMasterStep(44, 24, `${songTag} — rendering 24-bit WAV master`),
      shouldCancel,
    }
  );
  if (shouldCancel?.()) throw new Error('Generation cancelled by user.');

  const vocalsFinalWav = path.join(vDir, 'vocals.wav');
  const vocalStemGainDb = Math.max(-8.0, Math.min(8.0, Number((-14.5 - vStats.activeRmsDb).toFixed(2))));
  emitMasterStep(68, 8, `${songTag} — finalizing 24-bit isolated vocals WAV`)({ percent: 0 });
  await runFfmpeg(
    [
      '-i', vocalWavPath,
      '-af', `volume=${vocalStemGainDb}dB,alimiter=limit=0.89:attack=5:release=60:level=disabled`,
      '-t', vocalDurationSec.toFixed(3),
      '-ac', '2',
      '-ar', String(SAMPLE_RATE),
      '-c:a', 'pcm_s24le',
      vocalsFinalWav,
    ],
    {
      label: `${songTag} 24-bit vocals WAV`,
      expectedDurationSec: vocalDurationSec,
      onProgress: emitMasterStep(68, 8, `${songTag} — finalizing vocals WAV`),
      shouldCancel,
    }
  );
  if (shouldCancel?.()) throw new Error('Generation cancelled by user.');

  // 5. Encode 48 kHz / 320 kbps CBR MP3 separately & SEQUENTIALLY directly from the 24-bit WAV masters
  const mixMp3Path = path.join(vDir, 'mix.mp3');
  const vocalsMp3Path = path.join(vDir, 'vocals.mp3');
  const instMp3Path = path.join(vDir, 'instrumental.mp3');

  const mp3EncodeFlags = ['-c:a', 'libmp3lame', '-b:a', '320k', '-ar', String(SAMPLE_RATE), '-id3v2_version', '3', '-write_xing', '1'];

  emitMasterStep(76, 10, `${songTag} — encoding 320 kbps MP3 master`)({ percent: 0 });
  await runFfmpeg(
    ['-i', mixWavPath, ...mp3EncodeFlags, mixMp3Path],
    {
      label: `${songTag} 320k MP3 master`,
      expectedDurationSec: mixDurSec,
      onProgress: emitMasterStep(76, 10, `${songTag} — encoding 320 kbps MP3 master`),
      shouldCancel,
    }
  );
  if (shouldCancel?.()) throw new Error('Generation cancelled by user.');

  emitMasterStep(86, 7, `${songTag} — encoding 320 kbps vocals MP3`)({ percent: 0 });
  await runFfmpeg(
    ['-i', vocalsFinalWav, ...mp3EncodeFlags, vocalsMp3Path],
    {
      label: `${songTag} 320k vocals MP3`,
      expectedDurationSec: vocalDurationSec,
      onProgress: emitMasterStep(86, 7, `${songTag} — encoding vocals MP3`),
      shouldCancel,
    }
  );
  if (shouldCancel?.()) throw new Error('Generation cancelled by user.');

  emitMasterStep(93, 7, `${songTag} — encoding 320 kbps instrumental MP3`)({ percent: 0 });
  await runFfmpeg(
    ['-i', instWavPath, ...mp3EncodeFlags, instMp3Path],
    {
      label: `${songTag} 320k instrumental MP3`,
      expectedDurationSec: mixDurSec,
      onProgress: emitMasterStep(93, 7, `${songTag} — encoding instrumental MP3`),
      shouldCancel,
    }
  );

  for (const p of [mixWavPath, mixMp3Path, vocalsFinalWav, vocalsMp3Path, instWavPath, instMp3Path]) {
    if (!fs.existsSync(p) || fs.statSync(p).size < 4096) {
      throw new Error(`Export verification failed for ${path.basename(p)} (${songTag}).`);
    }
  }

  // Zero-spawn streaming analysis of final 24-bit WAV master (exact waveform peaks, duration, peak & RMS verification!)
  const finalMasterStats = analyzePcmWavStreaming(mixWavPath, 96);
  const waveformPeaks = finalMasterStats?.waveformPeaks || (await computeWaveformFromWav(mixWavPath, 96));
  const statWav = fs.statSync(mixWavPath);
  const durationSec =
    finalMasterStats?.durationSec || Number(Math.max(1, (statWav.size - 44) / (SAMPLE_RATE * 6)).toFixed(2));
  const effectiveLabel = isQuickPreview ? 'Quick Preview (15s)' : spec.versionLabel;
  const coverArtDataUrl = generateCoverArtDataUrl({
    title,
    artistHandle,
    genre,
    mood,
    bpm,
    keyLabel: `${musicalKey} ${musicalScale}`,
    versionIndex,
    versionLabel: effectiveLabel,
  });

  // Clean up temporary intermediate vocal_mixed_v{N}.wav to keep tmpfs footprint lean
  fs.rmSync(vocalWavPath, { force: true });

  const ts = Date.now();
  return {
    versionIndex,
    versionLabel: effectiveLabel,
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
    providerEngine: `${aiVersionResult.modelStack || 'Kokoro-82M INT8 ONNX + OpenVoice v2 + PyWORLD'} • ${beatLabel}`,
    dspSummary: {
      ...dspSummary,
      vocalBalanceTrimDb: finalVocalGainDb,
      instrumentalTrimDb: finalInstGainDb,
      targetMasterLufs: targetLufs,
      masterPeakDb: finalMasterStats?.peakDb,
      masterActiveRmsDb: finalMasterStats?.activeRmsDb,
      rawReferenceReused: false,
      wavFormat: '48 kHz / 24-bit PCM WAV',
      mp3Format: '48 kHz / 320 kbps CBR MP3',
    },
    generatedAt: new Date().toISOString(),
  };
}

/**
 * FULL GENUINE AI MUSIC GENERATION PIPELINE (WITH STEM CHECKPOINTING & RESUME / RETRY MASTERING)
 * ---------------------------------------------------------------------------------------------
 * 1. Verifies explicit voice owner consent & live AI Vocal Worker availability (NO fake fallback!).
 * 2. Decodes uploaded voice strictly as a 48 kHz voice reference (NEVER copied into final songs)
 *    and saves it to persistent storage.
 * 3. Analyzes selected instrumental for real BPM, downbeat, and musical key/scale.
 * 4. Processes Songs 1, 2, 3 sequentially:
 *    - If synthesized vocal stems for a song are already saved (e.g., retrying failed mastering or
 *      resuming after restart), SKIPS AI regeneration and reuses the saved vocal stems!
 *    - Otherwise calls the AI Vocal Worker (Kokoro-82M + OpenVoice v2 + PyWORLD) and IMMEDIATELY
 *      saves synthesized vocal stems to disk & Firestore BEFORE FFmpeg mastering starts.
 *    - Masters 48 kHz / 24-bit WAV first, then encodes 320 kbps CBR MP3 sequentially, emitting real
 *      FFmpeg progress updates.
 *    - Saves each completed song immediately so users can play & download Song 1 while Songs 2 & 3 run.
 */
export async function runFullSongGenerationPipeline({
  songId,
  vocalFilePath,
  customBeatPath,
  title,
  lyrics = '',
  artistHandle,
  genre,
  presetId = 'melodic_rap',
  vocalStyle = 'Melodic Flow',
  mood,
  bpm,
  requestedKey,
  requestedScale,
  autoDetectKey,
  voiceConsentGranted = false,
  generationMode = 'studio_triple', // 'quick_preview' | 'fast_single' | 'studio_triple'
  fx,
  persistence = null,
  existingVersions = [],
  savedSynthesizedByVersion = {},
  precomputedMeta = null,
  onProgress,
  onFfmpegProgress,
  onVocalsSynthesized,
  onVersionComplete,
  onTimingsUpdate,
  shouldCancel,
}) {
  const tPipelineStart = Date.now();
  if (!voiceConsentGranted) {
    throw new Error(
      'Explicit voice owner consent is required before Clout Records can replicate your voice from your reference recording.'
    );
  }

  const caps = getFfmpegCapabilities();
  if (!caps.available || !caps.mp3Supported || !caps.wavSupported) {
    throw new Error('FFmpeg 48 kHz 24-bit WAV / 320 kbps MP3 mastering engine is unavailable on this server.');
  }

  const safeMode = ['quick_preview', 'fast_single', 'studio_triple'].includes(generationMode)
    ? generationMode
    : 'studio_triple';
  const isQuickPreview = safeMode === 'quick_preview';
  const targetVersions = safeMode === 'studio_triple' ? [1, 2, 3] : [1];
  const maxDurationSec = isQuickPreview ? 15 : null;
  const totalSongs = targetVersions.length;

  const stageTimings = {
    generationMode: safeMode,
    workerWakeMs: 0,
    inputPrepMs: 0,
    beatAnalysisMs: 0,
    beatCacheHit: false,
    versions: [],
    totalMs: 0,
  };

  const songDir = path.join(RECORDS_STORAGE_DIR, songId);
  fs.mkdirSync(songDir, { recursive: true });

  const savedVoiceRefPath = path.join(songDir, 'voice_reference.wav');
  const compactVoiceFlacPath = path.join(songDir, 'voice_reference_22k.flac');
  const savedBeatCandidate = path.join(songDir, 'source_beat.wav');

  const existingMap = new Map();
  for (const v of existingVersions || []) {
    if (v && targetVersions.includes(Number(v.versionIndex))) {
      existingMap.set(Number(v.versionIndex), v);
    }
  }

  const needsAnyAiSynthesis = targetVersions.some(
    (vIdx) => !existingMap.has(vIdx) && !savedSynthesizedByVersion?.[String(vIdx)] && !fs.existsSync(path.join(songDir, `ai_v${vIdx}`, 'meta.json'))
  );

  if (needsAnyAiSynthesis) {
    const tWake = Date.now();
    onProgress?.('analyzing_vocals', 8, 'Connecting to AI Vocal Worker (Kokoro-82M ONNX + OpenVoice v2 FP32 + TD-PSOLA)...');
    await ensureAiVocalWorkerReady({ onProgress, waitForColdStart: true });
    stageTimings.workerWakeMs = Date.now() - tWake;
    if (shouldCancel?.()) throw new Error('Generation cancelled by user.');
  }

  const tInputPrep = Date.now();
  // Restore or prepare voice reference ONCE (22.05 kHz mono 24-bit WAV + compact lossless FLAC for 25x faster upload!)
  if (!fs.existsSync(savedVoiceRefPath) && persistence?.enabled) {
    await persistence.restoreAudioBlob(songId, 'voice_reference.wav', savedVoiceRefPath, decodeLosslessFlacToWav);
  }
  if (!fs.existsSync(savedVoiceRefPath) && vocalFilePath && fs.existsSync(vocalFilePath)) {
    onProgress?.('analyzing_vocals', 11, 'Cleaning voice reference & analyzing instrumental BPM and key...');
    const applyVoiceRefDenoise = Number(fx?.noiseReduction ?? 64) >= 25;
    if (applyVoiceRefDenoise) {
      try {
        await runFfmpeg(
          [
            '-i', vocalFilePath,
            '-t', '30',
            '-ac', '1',
            '-ar', '22050',
            '-af', 'highpass=f=75,afftdn=nf=-28:tn=1',
            '-c:a', 'pcm_s24le',
            savedVoiceRefPath,
          ],
          { label: 'decode & denoise voice reference', shouldCancel }
        );
      } catch {
        // Fallback cleanly if FFmpeg build omits afftdn or input is unusual
        await runFfmpeg(
          [
            '-i', vocalFilePath,
            '-t', '30',
            '-ac', '1',
            '-ar', '22050',
            '-c:a', 'pcm_s24le',
            savedVoiceRefPath,
          ],
          { label: 'decode voice reference', shouldCancel }
        );
      }
    } else {
      await runFfmpeg(
        [
          '-i', vocalFilePath,
          '-t', '30',
          '-ac', '1',
          '-ar', '22050',
          '-c:a', 'pcm_s24le',
          savedVoiceRefPath,
        ],
        { label: 'decode voice reference', shouldCancel }
      );
    }
  }

  if (needsAnyAiSynthesis && !fs.existsSync(savedVoiceRefPath)) {
    throw new Error('Voice reference recording is missing. Record or upload your voice reference again to continue.');
  }

  // Encode compact lossless 22.05 kHz FLAC voice reference (~150-300 KB vs 6-10 MB 48k WAV)
  let workerVoiceUploadPath = savedVoiceRefPath;
  let voiceRefSha256 = '';
  if (fs.existsSync(savedVoiceRefPath)) {
    if (!fs.existsSync(compactVoiceFlacPath)) {
      try {
        await runFfmpeg(
          ['-i', savedVoiceRefPath, '-c:a', 'flac', '-compression_level', '3', '-sample_fmt', 's32', '-bits_per_raw_sample', '24', compactVoiceFlacPath],
          { label: 'pack compact voice reference', timeoutMs: 45000, shouldCancel }
        );
      } catch {
        // fallback to WAV if FLAC fails
      }
    }
    if (fs.existsSync(compactVoiceFlacPath) && fs.statSync(compactVoiceFlacPath).size >= 512) {
      workerVoiceUploadPath = compactVoiceFlacPath;
    }
    voiceRefSha256 = hashFileSha256(workerVoiceUploadPath);

    // Non-blocking background persistence of voice reference (zero critical-path delay!)
    if (persistence?.enabled && typeof persistence.enqueueBackgroundPersist === 'function') {
      const refArchivePath = workerVoiceUploadPath;
      const isFlac = refArchivePath.endsWith('.flac');
      persistence.enqueueBackgroundPersist(async () => {
        if (!fs.existsSync(refArchivePath)) return;
        await persistence.persistAudioBlob(songId, 'voice_reference.wav', savedVoiceRefPath, {
          contentType: 'audio/wav',
          compressedAsFlac: isFlac,
          actualFilePath: refArchivePath,
        });
      });
    }
  }

  let savedBeatPath = null;
  let instrumentalAnalysis = precomputedMeta?.instrumentalAnalysis || null;
  let resolvedBpm = Math.max(65, Math.min(185, Number(precomputedMeta?.bpm || bpm) || 132));
  let firstBeatSec = Number(instrumentalAnalysis?.firstBeatSec || 0);

  if (fs.existsSync(savedBeatCandidate)) {
    savedBeatPath = savedBeatCandidate;
  } else if (precomputedMeta?.hasCustomBeat && persistence?.enabled) {
    const restoredBeat = await persistence.restoreAudioBlob(songId, 'source_beat.wav', savedBeatCandidate, decodeLosslessFlacToWav);
    if (restoredBeat) savedBeatPath = savedBeatCandidate;
  } else if (customBeatPath && fs.existsSync(customBeatPath)) {
    savedBeatPath = savedBeatCandidate;
    await runFfmpeg(
      [
        '-i', customBeatPath,
        '-ac', '2',
        '-ar', String(SAMPLE_RATE),
        '-c:a', 'pcm_s24le',
        savedBeatPath,
      ],
      { label: 'decode uploaded beat', shouldCancel }
    );
    // Non-blocking background beat persistence (never stalls generation start!)
    if (persistence?.enabled && typeof persistence.enqueueBackgroundPersist === 'function') {
      persistence.enqueueBackgroundPersist(async () => {
        if (!fs.existsSync(savedBeatPath)) return;
        const tmpBeatFlac = `${savedBeatPath}.archive.flac`;
        try {
          await encodeWavToLosslessFlac(savedBeatPath, tmpBeatFlac);
          await persistence.persistAudioBlob(songId, 'source_beat.wav', savedBeatPath, {
            contentType: 'audio/wav',
            compressedAsFlac: true,
            actualFilePath: tmpBeatFlac,
          });
        } catch {
          // non-fatal
        } finally {
          fs.rmSync(tmpBeatFlac, { force: true });
        }
      });
    }
  }
  stageTimings.inputPrepMs = Date.now() - tInputPrep;

  // Analyze instrumental BPM & key ONCE using fast 45s @ 22.05 kHz excerpt + SHA-256 LRU cache!
  if (savedBeatPath && !instrumentalAnalysis) {
    const tBeat = Date.now();
    const beatHash = hashFileSha256(customBeatPath && fs.existsSync(customBeatPath) ? customBeatPath : savedBeatPath);
    const cachedBeat = instrumentalAnalysisCache.get(beatHash);
    if (cachedBeat) {
      instrumentalAnalysis = { ...cachedBeat };
      stageTimings.beatCacheHit = true;
    } else {
      const ANALYSIS_SR = 22050;
      const beatMono = await decodeAudioExcerptToMonoFloat32(savedBeatPath, 45, ANALYSIS_SR);
      const beatKey = detectInstrumentalKey(beatMono, ANALYSIS_SR);
      const beatBpm = detectInstrumentalBpm(beatMono, ANALYSIS_SR, resolvedBpm);
      const beatStats = measureActiveAudioStats(beatMono, ANALYSIS_SR);
      const fullBeatMeta = analyzePcmWavStreaming(savedBeatPath, 16);
      instrumentalAnalysis = {
        detectedKey: beatKey.key,
        detectedScale: beatKey.scale,
        keyConfidence: beatKey.confidence,
        detectedBpm: beatBpm.bpm,
        bpmConfidence: beatBpm.confidence,
        firstBeatSec: beatBpm.firstBeatSec,
        rmsDb: beatStats.activeRmsDb,
        durationSec: fullBeatMeta?.durationSec || Number((beatMono.length / ANALYSIS_SR).toFixed(2)),
      };
      setBoundedCache(instrumentalAnalysisCache, beatHash, instrumentalAnalysis, 16);
    }
    stageTimings.beatAnalysisMs = Date.now() - tBeat;
    resolvedBpm = instrumentalAnalysis.detectedBpm || resolvedBpm;
    firstBeatSec = instrumentalAnalysis.firstBeatSec || 0;
  }

  const musicalKey =
    precomputedMeta?.musicalKey ||
    (autoDetectKey
      ? (instrumentalAnalysis?.detectedKey || requestedKey || 'C')
      : (requestedKey || instrumentalAnalysis?.detectedKey || 'C'));
  const musicalScale =
    precomputedMeta?.musicalScale ||
    (autoDetectKey
      ? (instrumentalAnalysis?.detectedScale || requestedScale || 'minor')
      : (requestedScale || instrumentalAnalysis?.detectedScale || 'minor'));

  let vocalAnalysis = precomputedMeta?.vocalAnalysis || null;
  if (!vocalAnalysis) {
    const refStats = fs.existsSync(savedVoiceRefPath) ? analyzePcmWavStreaming(savedVoiceRefPath, 16) : null;
    if (refStats && refStats.durationSec < 0.8) {
      throw new Error('Voice reference recording is too short (< 0.8s). Record or upload at least 2–5 seconds of your voice.');
    }
    vocalAnalysis = {
      detectedKey: musicalKey,
      detectedScale: musicalScale,
      keyConfidence: instrumentalAnalysis?.keyConfidence || 0.9,
      medianPitchHz: 150,
      minPitchHz: 110,
      maxPitchHz: 220,
      registerLabel: 'Analyzed Voice Reference',
      voicedRatio: 0.85,
      peakDb: refStats?.peakDb ?? -6,
      rmsDb: refStats?.activeRmsDb ?? -18,
      durationSec: refStats?.durationSec ?? 5,
      sampleRate: refStats?.sampleRate ?? 22050,
      rawReferenceReusedAsOutput: false,
    };
  }

  let songStructure = precomputedMeta?.songStructure || {
    sections: [],
    hasChorusOrHook: false,
    totalWordCount: 0,
  };

  const versionsByIndex = new Map(existingMap);
  const getOrderedVersions = () =>
    targetVersions.map((idx) => versionsByIndex.get(idx)).filter(Boolean);

  // Dynamic progress spans scaled to Quick Preview / Fast Mode (1 song) vs Studio Mode (3 songs)
  const versionPlan =
    totalSongs === 1
      ? [
          {
            vIdx: 1,
            stage: 'generating_version_1',
            aiBase: 14,
            aiSpan: 50,
            masterBase: 64,
            masterSpan: 34,
            label: isQuickPreview ? 'Quick Preview (15s)' : VERSION_SPECS[0].versionLabel,
          },
        ]
      : [
          { vIdx: 1, stage: 'generating_version_1', aiBase: 14, aiSpan: 18, masterBase: 32, masterSpan: 10, label: VERSION_SPECS[0].versionLabel },
          { vIdx: 2, stage: 'generating_version_2', aiBase: 43, aiSpan: 18, masterBase: 61, masterSpan: 10, label: VERSION_SPECS[1].versionLabel },
          { vIdx: 3, stage: 'generating_version_3', aiBase: 72, aiSpan: 18, masterBase: 90, masterSpan: 9, label: VERSION_SPECS[2].versionLabel },
        ];

  // Reuse worker-side cached voice profile ID across Songs 1, 2, 3 (and across repeat sessions!)
  let sessionVoiceProfileId = voiceRefSha256 ? voiceProfileIdCache.get(voiceRefSha256) || null : null;
  const completedVersionIndicesForArchive = [];

  for (const plan of versionPlan) {
    if (shouldCancel?.()) throw new Error('Generation cancelled by user.');
    const tVersionStart = Date.now();
    const songTag = isQuickPreview ? 'Quick Preview' : totalSongs === 1 ? 'Song 1' : `Song ${plan.vIdx}/${totalSongs}`;

    // Skip version if already mastered & persisted!
    if (versionsByIndex.has(plan.vIdx)) {
      onProgress?.(
        plan.stage,
        plan.masterBase + plan.masterSpan,
        `${songTag} (${plan.label}) already mastered & saved — continuing...`
      );
      continue;
    }

    // Check if synthesized vocal stems were ALREADY saved before a previous mastering failure/restart!
    let aiVer = await loadSynthesizedVersionCheckpoint(
      songId,
      plan.vIdx,
      savedSynthesizedByVersion?.[String(plan.vIdx)] || null,
      persistence
    );

    let aiTimings = null;
    if (aiVer) {
      onProgress?.(
        plan.stage,
        plan.masterBase,
        `${songTag} (${plan.label}) — reusing saved AI vocal stems (skipping vocal regeneration)...`
      );
    } else {
      onProgress?.(
        plan.stage,
        plan.aiBase,
        `${songTag} (${plan.label}) — synthesizing new AI vocals in ${musicalKey} ${musicalScale} (${resolvedBpm} BPM)...`
      );

      const aiWorkerResult = await generateAiVocalsViaWorker(
        {
          referenceVocalPath: workerVoiceUploadPath,
          voiceProfileId: sessionVoiceProfileId || undefined,
          lyrics,
          bpm: resolvedBpm,
          musicalKey,
          musicalScale,
          firstBeatSec,
          genre,
          presetId,
          vocalStyle,
          mood,
          versionIndices: [plan.vIdx],
          outputDir: songDir,
          seed: `${songId}-${title}`,
          voiceConsentGranted: true,
          maxDurationSec,
          generationMode: safeMode,
          controls: {
            presetId,
            vocalStyle,
            autotuneIntensity: fx.autotuneIntensity ?? 78,
            retuneSpeedMs: fx.retuneSpeedMs ?? 12,
            humanize: fx.humanize ?? 40,
            vocalEnergy: fx.vocalEnergy ?? 72,
            melodyComplexity: fx.melodyComplexity ?? 65,
            vocalClarity: fx.vocalClarity ?? 76,
            harmonyIntensity: fx.harmonyIntensity ?? fx.harmoniesMix ?? 48,
            vocalDoubling: fx.vocalDoubling ?? 42,
            saturation: fx.saturation,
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
      if (vRefInfo.voiceProfileId) {
        sessionVoiceProfileId = String(vRefInfo.voiceProfileId);
        if (voiceRefSha256) {
          setBoundedCache(voiceProfileIdCache, voiceRefSha256, sessionVoiceProfileId, 16);
        }
      }
      if (vRefInfo.medianPitchHz) {
        vocalAnalysis = {
          ...vocalAnalysis,
          medianPitchHz: Number(vRefInfo.medianPitchHz || vocalAnalysis.medianPitchHz),
          minPitchHz: Number(vRefInfo.minPitchHz || vocalAnalysis.minPitchHz),
          maxPitchHz: Number(vRefInfo.maxPitchHz || vocalAnalysis.maxPitchHz),
          registerLabel: vRefInfo.registerLabel || vocalAnalysis.registerLabel,
        };
      }

      const rawAiVer = aiWorkerResult.versions.find((v) => v.versionIndex === plan.vIdx) || aiWorkerResult.versions[0];
      if (!rawAiVer) {
        throw new Error(`AI Vocal Worker did not return generated vocals for ${songTag}.`);
      }

      aiTimings = {
        ...(aiWorkerResult.timingsMs || {}),
        ...(rawAiVer.timingsMs || {}),
      };

      // Instant local disk checkpoint (<15 ms) + non-blocking background Firestore mirror (NEVER stalls at 32%!)
      onProgress?.(
        plan.stage,
        plan.masterBase,
        `${songTag} — vocal stems saved, starting 48 kHz studio mastering...`
      );
      const { savedMeta, hydratedAiVer } = await saveSynthesizedVersionCheckpoint(
        songId,
        plan.vIdx,
        rawAiVer,
        persistence
      );
      aiVer = hydratedAiVer;

      await onVocalsSynthesized?.(plan.vIdx, savedMeta, {
        vocalAnalysis,
        instrumentalAnalysis,
        songStructure,
        bpm: resolvedBpm,
        musicalKey,
        musicalScale,
      });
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
      plan.masterBase,
      `Mastering ${songTag} (${plan.label}) at 48 kHz / 24-bit WAV + 320 kbps MP3...`
    );

    const tMasterStart = Date.now();
    const masteredVersion = await masterGeneratedAiVersion({
      songId,
      versionIndex: plan.vIdx,
      aiVersionResult: aiVer,
      customBeatPath: savedBeatPath,
      title,
      artistHandle,
      genre,
      presetId,
      mood,
      bpm: resolvedBpm,
      musicalKey,
      musicalScale,
      fx,
      totalSongs,
      isQuickPreview,
      shouldCancel,
      onMasterProgress: (mInfo) => {
        const mappedPct = Math.max(
          plan.masterBase,
          Math.min(plan.masterBase + plan.masterSpan, plan.masterBase + Math.round((mInfo.overallMasterPct / 100) * plan.masterSpan))
        );
        const speedSuffix = mInfo.speed ? ` • ${mInfo.speed}` : '';
        const msg = `${mInfo.stepLabel} (${mInfo.stepPercent}%${speedSuffix})`;
        onFfmpegProgress?.({
          active: mInfo.overallMasterPct < 100,
          versionIndex: plan.vIdx,
          stepLabel: mInfo.stepLabel,
          percent: mInfo.overallMasterPct,
          stepPercent: mInfo.stepPercent,
          outTimeSec: mInfo.outTimeSec,
          totalSec: mInfo.totalSec,
          speed: mInfo.speed,
        });
        onProgress?.(plan.stage, mappedPct, msg);
      },
    });
    const masteringMs = Date.now() - tMasterStart;

    onFfmpegProgress?.({ active: false, versionIndex: plan.vIdx, stepLabel: 'Complete', percent: 100 });

    stageTimings.versions.push({
      versionIndex: plan.vIdx,
      durationSec: masteredVersion.durationSec,
      aiWorkerMs: aiTimings?.totalClientWorkerMs ?? 0,
      voiceAnalysisMs: aiTimings?.voiceAnalysisMs ?? 0,
      voiceCacheHit: Boolean(aiTimings?.voiceCacheHit),
      ttsCloneMs: aiTimings?.ttsCloneMs ?? 0,
      worldVocoderMs: aiTimings?.worldVocoderMs ?? 0,
      stemPackMs: aiTimings?.stemPackMs ?? 0,
      stemDownloadMs: aiTimings?.stemDownloadMs ?? 0,
      masteringMs,
      totalVersionMs: Date.now() - tVersionStart,
    });
    onTimingsUpdate?.({ ...stageTimings, totalMs: Date.now() - tPipelineStart });

    versionsByIndex.set(plan.vIdx, masteredVersion);
    completedVersionIndicesForArchive.push(plan.vIdx);

    // Immediately surface this completed song so the user can play & download right away!
    await onVersionComplete?.(masteredVersion, {
      vocalAnalysis,
      instrumentalAnalysis,
      songStructure,
      bpm: resolvedBpm,
      musicalKey,
      musicalScale,
      versions: getOrderedVersions(),
    });

    // Mirror fast MP3 assets to Firestore in background without stalling Song 2/3 FFmpeg queue!
    persistCompletedVersionAssets(songId, plan.vIdx, persistence, { includeWavArchive: false });
  }

  // After all requested songs are mastered & delivered, enqueue lossless 24-bit WAV FLAC archiving in background
  for (const vIdx of completedVersionIndicesForArchive) {
    persistCompletedVersionAssets(songId, vIdx, persistence, { includeWavArchive: true });
  }

  stageTimings.totalMs = Date.now() - tPipelineStart;
  onTimingsUpdate?.(stageTimings);

  const doneLabel = isQuickPreview
    ? 'Verified 15s Quick Preview (48 kHz 24-bit WAV + 320 kbps MP3)!'
    : totalSongs === 1
      ? 'Verified mastered AI song (48 kHz 24-bit WAV + 320 kbps MP3)!'
      : 'Verified all 3 newly-generated AI vocal songs (48 kHz 24-bit WAV + 320 kbps MP3)!';
  onProgress?.('mastering_exports', 99, doneLabel);

  return {
    vocalAnalysis,
    instrumentalAnalysis,
    songStructure,
    bpm: resolvedBpm,
    musicalKey,
    musicalScale,
    versions: getOrderedVersions(),
    stageTimings,
  };
}

/**
 * Regenerate one single song version (1, 2, or 3) by generating a FRESH AI vocal performance from the saved voice reference.
 */
export async function regenerateSingleVersion({ song, versionIndex, seedOffset, persistence = null }) {
  const songDir = path.join(RECORDS_STORAGE_DIR, song.id);
  fs.mkdirSync(songDir, { recursive: true });
  const savedVoiceRefPath = path.join(songDir, 'voice_reference.wav');
  if (!fs.existsSync(savedVoiceRefPath) && persistence?.enabled) {
    await persistence.restoreAudioBlob(song.id, 'voice_reference.wav', savedVoiceRefPath, decodeLosslessFlacToWav);
  }
  if (!fs.existsSync(savedVoiceRefPath)) {
    throw new Error('Voice reference recording is no longer cached. Record or upload your voice reference again to regenerate.');
  }
  const savedBeat = path.join(songDir, 'source_beat.wav');
  if (!fs.existsSync(savedBeat) && song.instrumentalAnalysis && persistence?.enabled) {
    await persistence.restoreAudioBlob(song.id, 'source_beat.wav', savedBeat, decodeLosslessFlacToWav);
  }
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
    presetId: song.presetId || 'melodic_rap',
    vocalStyle: song.vocalStyle || 'Melodic Flow',
    mood: song.mood || 'Hype & Triumphant',
    versionIndices: [versionIndex],
    outputDir: songDir,
    seed: `${song.id}-regen-${seedOffset}`,
    voiceConsentGranted: true,
    controls: {
      presetId: song.presetId || 'melodic_rap',
      vocalStyle: song.vocalStyle || 'Melodic Flow',
      autotuneIntensity: song.fxSettings?.autotuneIntensity ?? 78,
      retuneSpeedMs: song.fxSettings?.retuneSpeedMs ?? 12,
      humanize: song.fxSettings?.humanize ?? 40,
      vocalEnergy: song.fxSettings?.vocalEnergy ?? 72,
      melodyComplexity: song.fxSettings?.melodyComplexity ?? 65,
      vocalClarity: song.fxSettings?.vocalClarity ?? 76,
      harmonyIntensity: song.fxSettings?.harmonyIntensity ?? song.fxSettings?.harmoniesMix ?? 48,
      vocalDoubling: song.fxSettings?.vocalDoubling ?? 42,
      saturation: song.fxSettings?.saturation,
    },
  });

  const rawAiVer = aiWorkerResult.versions[0];
  const { hydratedAiVer } = await saveSynthesizedVersionCheckpoint(song.id, versionIndex, rawAiVer, persistence);
  const mastered = await masterGeneratedAiVersion({
    songId: song.id,
    versionIndex,
    aiVersionResult: hydratedAiVer,
    customBeatPath: hasSavedBeat ? savedBeat : null,
    title: song.title,
    artistHandle: song.ownerHandle,
    genre: song.genre,
    presetId: song.presetId || 'melodic_rap',
    mood: song.mood,
    bpm: song.bpm,
    musicalKey: song.musicalKey,
    musicalScale: song.musicalScale,
    fx: song.fxSettings || {},
    seedOffset,
  });
  await persistCompletedVersionAssets(song.id, versionIndex, persistence);
  return mastered;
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

/**
 * Resolve audio file from local disk cache OR transparently restore it from persistent Firestore storage
 * (including bit-exact 24-bit WAV restoration from lossless 24-bit FLAC archive after a server restart!).
 */
export async function resolveSongAudioFileAsync(songId, versionIndex, stem = 'mix', format = 'mp3', persistence = null) {
  const existing = resolveSongAudioFile(songId, versionIndex, stem, format);
  if (existing) return existing;
  if (!persistence?.enabled) return null;

  const cleanId = String(songId || '').replace(/[^a-zA-Z0-9_-]/g, '');
  const vNum = Number(versionIndex);
  if (!cleanId || ![1, 2, 3].includes(vNum)) return null;
  const safeStem = ['mix', 'vocals', 'instrumental'].includes(stem) ? stem : 'mix';
  const safeFmt = ['mp3', 'wav'].includes(format) ? format : 'mp3';
  const relPath = `v${vNum}/${safeStem}.${safeFmt}`;
  const filePath = path.join(RECORDS_STORAGE_DIR, cleanId, `v${vNum}`, `${safeStem}.${safeFmt}`);

  const restored = await persistence.restoreAudioBlob(cleanId, relPath, filePath, decodeLosslessFlacToWav);
  if (!restored || !fs.existsSync(filePath)) return null;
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
