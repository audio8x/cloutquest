/**
 * Clout City Records — AI Vocal Generation Worker Client
 * ------------------------------------------------------
 * Connects Node.js (Cloud Run or local) to the genuine Python AI Vocal Generation Worker:
 *   - Commercially-permitted open-source models:
 *       * Kokoro-82M v1.0 ONNX (Apache 2.0) — neural lyric-to-vocal generation
 *       * OpenVoice v2 ToneColorConverter (MIT) — zero-shot voice reference cloning
 *       * PyWORLD 48 kHz Singing Vocoder (MIT) — melodies, harmonies, doubles, ad-libs
 *   - Remote HTTP mode (when CLOUT_AI_WORKER_URL is set):
 *       * Async job queue (POST /v2/jobs + GET /v2/jobs/{id}) so reverse proxies
 *         on Hugging Face Spaces / Modal / Cloudflare never time out
 *       * Lossless 48 kHz 24-bit FLAC stem streaming directly to disk (keeps Cloud Run
 *         within 512 MiB RAM with zero lossy compression)
 *       * Graceful cold-start wake-up retries for sleeping free-tier workers
 *       * Optional CLOUT_AI_WORKER_TOKEN (X-Clout-Worker-Token / Bearer) and
 *         optional CLOUT_AI_HF_TOKEN (for private Hugging Face Spaces)
 *
 * STRICT POLICY: Never silently falls back to placing the user's raw uploaded audio
 * over the beat. If the AI vocal worker or required models are missing, reports the exact requirement.
 */

import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const AI_WORKER_DIR = path.join(REPO_ROOT, 'ai-worker');
const DEFAULT_LOCAL_PORT = Number(process.env.CLOUT_AI_WORKER_PORT || 8091);

let managedWorkerProc = null;
let managedWorkerBootPromise = null;

function getConfiguredWorkerUrl() {
  const envUrl = String(process.env.CLOUT_AI_WORKER_URL || '').trim().replace(/\/+$/, '');
  if (envUrl) return envUrl;
  return `http://127.0.0.1:${DEFAULT_LOCAL_PORT}`;
}

function isRemoteWorkerConfigured() {
  return Boolean((process.env.CLOUT_AI_WORKER_URL || '').trim());
}

function buildWorkerHeaders(extra = {}) {
  const headers = { ...extra };
  const workerToken = String(process.env.CLOUT_AI_WORKER_TOKEN || '').trim();
  const hfToken = String(process.env.CLOUT_AI_HF_TOKEN || process.env.HF_TOKEN || '').trim();

  if (hfToken) {
    headers.Authorization = `Bearer ${hfToken}`;
    if (workerToken) {
      headers['X-Clout-Worker-Token'] = workerToken;
    }
  } else if (workerToken) {
    headers.Authorization = `Bearer ${workerToken}`;
    headers['X-Clout-Worker-Token'] = workerToken;
  }
  return headers;
}

export function inspectLocalAiWorkerInstall() {
  const venvPython = path.join(AI_WORKER_DIR, '.venv', 'bin', 'python');
  const venvUvicorn = path.join(AI_WORKER_DIR, '.venv', 'bin', 'uvicorn');
  const serverScript = path.join(AI_WORKER_DIR, 'server.py');
  const kokoroInt8 = path.join(AI_WORKER_DIR, 'models', 'kokoro', 'kokoro-v1.0.int8.onnx');
  const kokoroFp32 = path.join(AI_WORKER_DIR, 'models', 'kokoro', 'kokoro-v1.0.onnx');
  const kokoroVoices = path.join(AI_WORKER_DIR, 'models', 'kokoro', 'voices-v1.0.bin');
  const ovConfig = path.join(AI_WORKER_DIR, 'models', 'openvoice_v2', 'config.json');
  const ovCkpt = path.join(AI_WORKER_DIR, 'models', 'openvoice_v2', 'checkpoint.pth');

  const missing = [];
  if (!fs.existsSync(serverScript)) missing.push('ai-worker/server.py');
  if (!fs.existsSync(venvUvicorn)) missing.push('Python AI environment (ai-worker/.venv with kokoro-onnx, torch, pyworld, fastapi, uvicorn)');
  if ((!fs.existsSync(kokoroInt8) && !fs.existsSync(kokoroFp32)) || !fs.existsSync(kokoroVoices)) {
    missing.push('Kokoro-82M v1.0 ONNX weights (Apache 2.0) — run `python ai-worker/download_models.py`');
  }
  if (!fs.existsSync(ovConfig) || !fs.existsSync(ovCkpt)) {
    missing.push('OpenVoice v2 ToneColorConverter weights (MIT) — run `python ai-worker/download_models.py`');
  }

  return {
    installedLocally: missing.length === 0,
    venvPython,
    venvUvicorn,
    missing,
  };
}

async function probeWorkerHealth(url, timeoutMs = 4000) {
  try {
    const res = await fetch(`${url}/health`, {
      headers: buildWorkerHeaders(),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      return { ok: false, ready: false, httpStatus: res.status };
    }
    const contentType = String(res.headers.get('content-type') || '');
    if (!contentType.includes('application/json')) {
      return { ok: false, ready: false, httpStatus: res.status, booting: true };
    }
    const data = await res.json();
    return data && typeof data === 'object' ? { ...data, httpStatus: res.status } : null;
  } catch (err) {
    const code = err?.cause?.code || err?.code || '';
    const timedOut = err?.name === 'TimeoutError' || err?.name === 'AbortError';
    return {
      ok: false,
      ready: false,
      networkError: true,
      timedOut,
      connectionRefused: code === 'ECONNREFUSED',
      error: err?.message || 'Connection failed',
    };
  }
}

/**
 * Ensures the AI vocal worker is reachable.
 * - When CLOUT_AI_WORKER_URL is set, supports waking a sleeping remote worker (Hugging Face Space / Modal).
 * - When local, auto-starts the local FastAPI worker if ai-worker/.venv and model weights exist.
 * - Otherwise throws a descriptive error listing exact missing requirements (never falls back to raw vocals).
 */
export async function ensureAiVocalWorkerReady(options = {}) {
  const { onProgress = null, waitForColdStart = true } = options;
  const workerUrl = getConfiguredWorkerUrl();
  const isRemote = isRemoteWorkerConfigured();

  const existing = await probeWorkerHealth(workerUrl, isRemote ? 15000 : 2500);
  if (existing?.ready) {
    return { url: workerUrl, health: existing, isRemote };
  }

  if (isRemote) {
    // Allow sleeping remote workers (e.g., Hugging Face Spaces / Modal scale-to-zero) to wake up cleanly,
    // unless localhost immediately refused the TCP connection.
    const isLocalhostUrl = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i.test(workerUrl);
    if (waitForColdStart && !(isLocalhostUrl && existing?.connectionRefused)) {
      const maxAttempts = 20; // ~2+ min max cold-start wake window
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        onProgress?.(
          'analyzing_audio',
          Math.min(18, 6 + Math.floor(attempt / 2)),
          `Waking remote AI vocal worker (${attempt}/${maxAttempts})...`
        );
        await new Promise((r) => setTimeout(r, 3000));
        const h = await probeWorkerHealth(workerUrl, 15000);
        if (h?.ready) {
          return { url: workerUrl, health: h, isRemote: true };
        }
        if (isLocalhostUrl && h?.connectionRefused) break;
      }
    }
    throw new Error(
      `Configured AI Vocal Worker (${workerUrl}) is unreachable or missing model weights` +
      (existing?.error ? `: ${existing.error}` : '. Check that your deployed AI worker (Hugging Face Space / Modal / Docker) is running.')
    );
  }

  const localInfo = inspectLocalAiWorkerInstall();
  if (!localInfo.installedLocally) {
    throw new Error(
      `Real AI Vocal Generation requires the Clout AI Vocal Worker (set CLOUT_AI_WORKER_URL to your deployed Hugging Face Space / Modal worker). ` +
      `Missing local requirements: ${localInfo.missing.join('; ')}. ` +
      `Refusing to fall back to placing your raw uploaded vocal over the beat.`
    );
  }

  if (!managedWorkerBootPromise) {
    managedWorkerBootPromise = (async () => {
      if (!managedWorkerProc || managedWorkerProc.killed) {
        managedWorkerProc = spawn(
          localInfo.venvUvicorn,
          ['server:app', '--app-dir', AI_WORKER_DIR, '--host', '127.0.0.1', '--port', String(DEFAULT_LOCAL_PORT)],
          {
            cwd: REPO_ROOT,
            stdio: ['ignore', 'pipe', 'pipe'],
            env: { ...process.env, PYTHONUNBUFFERED: '1' },
          }
        );
        let bootStderr = '';
        managedWorkerProc.stderr?.on('data', (d) => {
          bootStderr = (bootStderr + String(d)).slice(-1200);
        });
        managedWorkerProc.on('exit', () => {
          managedWorkerProc = null;
          managedWorkerBootPromise = null;
        });
        const cleanup = () => {
          if (managedWorkerProc && !managedWorkerProc.killed) {
            try {
              managedWorkerProc.kill('SIGTERM');
            } catch {
              // ignore
            }
          }
        };
        process.once('SIGINT', cleanup);
        process.once('SIGTERM', cleanup);
        process.once('exit', cleanup);

        // Wait up to 45s for Kokoro-82M + OpenVoice v2 models to load
        for (let attempt = 0; attempt < 90; attempt++) {
          await new Promise((r) => setTimeout(r, 500));
          const h = await probeWorkerHealth(workerUrl, 1500);
          if (h?.ready) return { url: workerUrl, health: h, isRemote: false };
          if (!managedWorkerProc) {
            throw new Error(`Local AI Vocal Worker exited during startup: ${bootStderr.slice(-400)}`);
          }
        }
        throw new Error(`Local AI Vocal Worker timed out starting up. Logs: ${bootStderr.slice(-400)}`);
      }
      const h = await probeWorkerHealth(workerUrl, 2500);
      if (!h?.ready) throw new Error('Local AI Vocal Worker is not ready.');
      return { url: workerUrl, health: h, isRemote: false };
    })();
  }

  try {
    return await managedWorkerBootPromise;
  } catch (err) {
    managedWorkerBootPromise = null;
    throw err;
  }
}

export async function getAiWorkerStatus() {
  const workerUrl = getConfiguredWorkerUrl();
  const isRemote = isRemoteWorkerConfigured();
  const isLocalhostUrl = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i.test(workerUrl);
  const health = await probeWorkerHealth(workerUrl, isRemote ? 12000 : 1200);
  const localInfo = inspectLocalAiWorkerInstall();

  const isSleepingRemote =
    isRemote &&
    !isLocalhostUrl &&
    !health?.ready &&
    !health?.connectionRefused &&
    (Boolean(health?.booting) || Boolean(health?.timedOut) || [502, 503, 504].includes(Number(health?.httpStatus)));

  const missingRequirements = [];
  if (!health?.ready && !isSleepingRemote) {
    if (isRemote) {
      missingRequirements.push(`Remote AI Vocal Worker at ${workerUrl} is unreachable or missing models`);
    } else if (!localInfo.installedLocally) {
      missingRequirements.push(...localInfo.missing);
      missingRequirements.push('Or set CLOUT_AI_WORKER_URL to your deployed Hugging Face Space / Modal AI worker');
    }
  }

  return {
    available: Boolean(health?.ready || isSleepingRemote || (!isRemote && localInfo.installedLocally)),
    running: Boolean(health?.ready),
    sleeping: isSleepingRemote,
    remote: isRemote,
    endpoint: isRemote ? workerUrl : 'local-managed-ai-worker',
    device: health?.device || (isSleepingRemote ? 'remote (wakes on demand)' : localInfo.installedLocally ? 'cpu (auto-starts on demand)' : 'unavailable'),
    cudaAvailable: Boolean(health?.cudaAvailable),
    gpuName: health?.gpuName || null,
    models: health?.models || {
      lyricVocalGenerator: 'Kokoro-82M v1.0 ONNX (Apache 2.0)',
      voiceCloning: 'OpenVoice v2 ToneColorConverter (MIT)',
      singingVocoder: 'PyWORLD 48 kHz Singing Vocoder (MIT)',
      optionalGpuSinging: 'ACE-Step 1.5 (MIT) via ACESTEP_API_URL',
    },
    missingRequirements,
  };
}

async function downloadRemoteStemToFile(url, destPath) {
  let lastErr = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(url, {
        headers: buildWorkerHeaders(),
        signal: AbortSignal.timeout(180000),
      });
      if (!res.ok || !res.body) {
        throw new Error(`Failed downloading AI vocal stem (${res.status}) from ${url}`);
      }
      fs.mkdirSync(path.dirname(destPath), { recursive: true });
      const writeStream = fs.createWriteStream(destPath);
      await pipeline(Readable.fromWeb(res.body), writeStream);
      if (!fs.existsSync(destPath) || fs.statSync(destPath).size < 1024) {
        throw new Error(`Downloaded AI vocal stem is empty or corrupted: ${path.basename(destPath)}`);
      }
      return destPath;
    } catch (err) {
      lastErr = err;
      if (attempt === 0) await new Promise((r) => setTimeout(r, 1500));
    }
  }
  throw lastErr;
}

/**
 * Remote HTTP v2 async job protocol:
 *   1. POST /v2/jobs (sends base64 voice reference + lyrics + musical metadata)
 *   2. Poll GET /v2/jobs/{jobId} until completed (forwards real per-song progress)
 *   3. Stream lossless 48 kHz 24-bit FLAC/WAV stems straight to local temp files
 *   4. DELETE /v2/jobs/{jobId} to free remote ephemeral storage
 */
async function generateAiVocalsRemoteAsync(url, payload, options = {}) {
  const {
    onProgress = null,
    shouldCancel = null,
    progressBasePct = 20,
    progressSpanPct = 24,
    stageName = 'generating_vocals',
  } = options;

  if (shouldCancel?.()) {
    throw new Error('Generation cancelled by user.');
  }

  const reqStartMs = Date.now();
  const buildCreateBody = (includeAudio) => {
    const body = {
      voiceProfileId: payload.voiceProfileId || undefined,
      lyrics: payload.lyrics,
      bpm: payload.bpm,
      musicalKey: payload.musicalKey,
      musicalScale: payload.musicalScale,
      firstBeatSec: payload.firstBeatSec,
      genre: payload.genre,
      versionIndices: payload.versionIndices || [1],
      seed: payload.seed || 'clout',
      voiceConsentGranted: Boolean(payload.voiceConsentGranted),
      maxDurationSec: payload.maxDurationSec ?? undefined,
      generationMode: payload.generationMode || undefined,
      controls: payload.controls || {},
    };
    if (includeAudio) {
      if (!payload.referenceVocalPath || !fs.existsSync(payload.referenceVocalPath)) {
        throw new Error('Voice reference file is missing before remote AI worker upload.');
      }
      body.referenceVocalBase64 = fs.readFileSync(payload.referenceVocalPath).toString('base64');
      body.referenceFilename = path.basename(payload.referenceVocalPath);
    }
    return JSON.stringify(body);
  };

  // Fast path: if we already have a voiceProfileId cached on the worker, omit audio payload (0-byte upload!).
  // If worker replies 409 VOICE_PROFILE_CACHE_MISS (e.g., cold container recycle), upload compact voice ref once.
  let includeAudio = !payload.voiceProfileId;
  let createRes = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (shouldCancel?.()) throw new Error('Generation cancelled by user.');
    createRes = await fetch(`${url}/v2/jobs`, {
      method: 'POST',
      headers: buildWorkerHeaders({ 'Content-Type': 'application/json' }),
      body: buildCreateBody(includeAudio),
      signal: AbortSignal.timeout(60000),
    });
    if (createRes.status === 409 && !includeAudio) {
      includeAudio = true;
      continue;
    }
    if (createRes.ok || ![502, 503, 504].includes(createRes.status)) break;
    await new Promise((r) => setTimeout(r, 2500));
  }

  if (!createRes || !createRes.ok) {
    let detail = `HTTP ${createRes?.status || 'network_error'}`;
    try {
      const errJson = await createRes?.json();
      detail = errJson?.detail || errJson?.error || detail;
    } catch {
      // ignore
    }
    throw new Error(`Remote AI Vocal Worker rejected job: ${detail}`);
  }

  const created = await createRes.json();
  const jobId = created?.jobId;
  if (!jobId) {
    throw new Error('Remote AI Vocal Worker did not return a jobId.');
  }

  const startedAt = Date.now();
  const maxWaitSec = Math.max(120, Math.min(900, Number(process.env.CLOUT_AI_SONG_TIMEOUT_SEC) || 480));
  const maxWaitMs = maxWaitSec * 1000;
  let finalJob = null;
  let consecutivePollFailures = 0;
  let lastForwardedMessage = '';
  let lastForwardedPct = -1;

  try {
    while (Date.now() - startedAt < maxWaitMs) {
      if (shouldCancel?.()) {
        throw new Error('Generation cancelled by user.');
      }
      await new Promise((r) => setTimeout(r, 1000));
      if (shouldCancel?.()) {
        throw new Error('Generation cancelled by user.');
      }

      let pollRes;
      try {
        pollRes = await fetch(`${url}/v2/jobs/${encodeURIComponent(jobId)}`, {
          headers: buildWorkerHeaders(),
          signal: AbortSignal.timeout(20000),
        });
      } catch (pollErr) {
        consecutivePollFailures += 1;
        if (consecutivePollFailures >= 5) {
          throw new Error(`Lost connection to remote AI Vocal Worker during generation: ${pollErr?.message || 'timeout'}`);
        }
        continue;
      }

      if (!pollRes.ok) {
        if ([401, 403, 404].includes(pollRes.status)) {
          throw new Error(`Remote AI Vocal Worker poll failed (HTTP ${pollRes.status}).`);
        }
        consecutivePollFailures += 1;
        if (consecutivePollFailures >= 5) {
          throw new Error(`Remote AI Vocal Worker returned HTTP ${pollRes.status} repeatedly.`);
        }
        continue;
      }

      consecutivePollFailures = 0;
      const status = await pollRes.json();
      const workerPct = Math.max(0, Math.min(100, Number(status.progress || 0)));
      const mappedPct = Math.max(
        progressBasePct,
        Math.min(progressBasePct + progressSpanPct, progressBasePct + Math.round((workerPct / 100) * progressSpanPct))
      );

      if (status.message && (status.message !== lastForwardedMessage || mappedPct !== lastForwardedPct)) {
        lastForwardedMessage = status.message;
        lastForwardedPct = mappedPct;
        onProgress?.(status.stage || stageName, mappedPct, status.message);
      }

      if (status.status === 'cancelled') {
        throw new Error('Generation cancelled by user.');
      }
      if (status.status === 'failed') {
        throw new Error(status.error || status.message || 'Remote AI Vocal Worker job failed.');
      }
      if (status.status === 'completed') {
        finalJob = status;
        break;
      }
    }

    if (!finalJob) {
      throw new Error(`Remote AI Vocal Worker timed out on this song (exceeded ${Math.round(maxWaitSec / 60)} minutes). Please retry or check worker health.`);
    }

    if (shouldCancel?.()) {
      throw new Error('Generation cancelled by user.');
    }

    const tDownloadStart = Date.now();
    const hydratedVersions = [];
    for (const ver of finalJob.versions || []) {
      const vIdx = Number(ver.versionIndex);
      const vOutDir = path.join(payload.outputDir, `ai_v${vIdx}`);
      fs.mkdirSync(vOutDir, { recursive: true });
      const stems = ver.stems || {};

      const downloads = [
        ['lead', 'leadWavPath'],
        ['harmonies', 'harmoniesWavPath'],
        ['doubles', 'doublesWavPath'],
        ['adlibs', 'adlibsWavPath'],
      ];

      const paths = {};
      await Promise.all(
        downloads.map(async ([stemKey, targetProp]) => {
          const meta = stems[stemKey];
          if (!meta?.downloadPath) {
            throw new Error(`Remote AI worker response missing '${stemKey}' stem for Song ${vIdx}.`);
          }
          const ext = meta.format === 'wav' ? 'wav' : 'flac';
          const localFile = path.join(vOutDir, `${stemKey}.${ext}`);
          await downloadRemoteStemToFile(`${url}${meta.downloadPath}`, localFile);
          paths[targetProp] = localFile;
        })
      );

      hydratedVersions.push({
        ...ver,
        ...paths,
      });
    }
    const stemDownloadMs = Date.now() - tDownloadStart;

    return {
      ok: true,
      device: finalJob.device || 'remote',
      voiceReferenceAnalysis: finalJob.voiceReferenceAnalysis || {},
      versions: hydratedVersions,
      timingsMs: {
        ...(finalJob.timingsMs || {}),
        stemDownloadMs,
        totalClientWorkerMs: Date.now() - reqStartMs,
      },
    };
  } finally {
    // Best-effort remote temp cleanup (also signals cancellation if still running!)
    fetch(`${url}/v2/jobs/${encodeURIComponent(jobId)}`, {
      method: 'DELETE',
      headers: buildWorkerHeaders(),
      signal: AbortSignal.timeout(8000),
    }).catch(() => {});
  }
}

/**
 * Invokes the real neural AI Vocal Worker to generate brand-new singing/rapping vocal
 * performances for the submitted lyrics in the user's cloned voice reference.
 */
export async function generateAiVocalsViaWorker(payload, options = {}) {
  const { onProgress = null } = options;
  const { url, health, isRemote } = await ensureAiVocalWorkerReady({ onProgress, waitForColdStart: true });

  if (isRemote && health?.remoteAsyncSupported !== false) {
    return generateAiVocalsRemoteAsync(url, payload, options);
  }

  const res = await fetch(`${url}/generate-vocals`, {
    method: 'POST',
    headers: buildWorkerHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(240000),
  });

  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const errJson = await res.json();
      detail = errJson.detail || errJson.error || detail;
    } catch {
      // ignore
    }
    throw new Error(`AI Vocal Generation Worker rejected request: ${detail}`);
  }

  const data = await res.json();
  if (!data?.ok || !Array.isArray(data.versions) || data.versions.length === 0) {
    throw new Error('AI Vocal Generation Worker returned an empty result.');
  }
  return data;
}

export async function verifyGeneratedLyricsViaWorker(audioPath, expectedLyrics) {
  const { url, isRemote } = await ensureAiVocalWorkerReady({ waitForColdStart: true });
  const body = isRemote
    ? { audioBase64: fs.readFileSync(audioPath).toString('base64'), expectedLyrics }
    : { audioPath, expectedLyrics };

  const res = await fetch(`${url}/verify-lyrics`, {
    method: 'POST',
    headers: buildWorkerHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(90000),
  });
  if (!res.ok) {
    throw new Error(`ASR lyric verification failed (HTTP ${res.status})`);
  }
  return res.json();
}
