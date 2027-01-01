import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import express from 'express';
import {
  RECORDS_STORAGE_DIR,
  checkImpersonationName,
  createAuthorizedVoiceOnProvider,
  deleteAuthorizedVoiceFromProvider,
  deleteSongFiles,
  generateCoverArtDataUrl,
  getProviderStatus,
  regenerateSingleVersion,
  resolveSongAudioFileAsync,
  runFullSongGenerationPipeline,
} from './cloutRecordsEngine.js';
import { createRecordsPersistence } from './cloutRecordsPersistence.js';

const STATE_FILE = path.join(RECORDS_STORAGE_DIR, 'clout_records_state.json');

const VALID_GENRES = [
  'Melodic rap', 'Trap', 'Rage', 'Hip-hop', 'Drill', 'R&B', 'Pop',
  'Afrobeat', 'Jersey club', 'Reggaeton', 'Dancehall', 'Rock', 'EDM', 'Soul', 'Alternative',
];

const FREE_DAILY_GENERATIONS = 3;
const REWARDED_AD_DAILY_CAP = 5;

const PACKAGES = {
  credits_10: { credits: 10, priceCents: 499, label: '10 AI Studio Generations' },
  credits_30: { credits: 30, priceCents: 1199, label: '30 AI Studio Generations' },
  preset_pack_pro: { presets: ['aggressive_drill', 'dreamy_vocals', 'deep_vocals'], priceCents: 399, label: 'Pro Vocal Presets Bundle' },
  sub_artist_pro: { credits: 25, tier: 'artist_pro', presets: ['aggressive_drill', 'dreamy_vocals', 'deep_vocals'], priceCents: 999, label: 'Artist Pro Membership' },
  studio_penthouse_vip: { studio: 'penthouse_vip', credits: 2, priceCents: 699, label: 'Penthouse Gold Mastering Suite' },
  promote_release_7d: { promote: true, priceCents: 799, label: 'Promote Music Release (7 Days)' },
};

function todayUtc() {
  return new Date().toISOString().slice(0, 10);
}

function createInitialState() {
  const now = new Date().toISOString();
  const in7d = new Date(Date.now() + 7 * 86400 * 1000).toISOString();
  const in14d = new Date(Date.now() + 14 * 86400 * 1000).toISOString();
  return {
    songs: {},
    likes: {}, // `${uid}_${songId}` -> true
    comments: [],
    albums: {},
    voiceProfiles: {},
    wallets: {},
    collaborations: [],
    concerts: [],
    competitions: [
      {
        id: 'comp_clout_records_open',
        title: 'Clout Records Debut Anthem Cup',
        description: 'Record an original verse & chorus inside Clout Records, publish your best mastered version, and compete for top community votes!',
        genre: 'All Genres',
        sponsored: false,
        prizeLabel: '15 Bonus AI Credits + Clout City Main Stage Headliner Slot',
        status: 'open',
        endsAt: in7d,
        entries: [],
        createdAt: now,
      },
      {
        id: 'comp_neon_melodic_sponsored',
        title: 'Neon Wave Melodic & Trap Showcase',
        description: 'Sponsored showcase for the hottest Melodic Rap, Trap, Rage, and Drill drops produced in Clout City.',
        genre: 'Melodic rap',
        sponsored: true,
        sponsorName: 'Clout Audio Labs',
        prizeLabel: 'VIP Penthouse Gold Studio + 25 AI Credits + Featured Chart Banner',
        status: 'open',
        endsAt: in14d,
        entries: [],
        createdAt: now,
      },
    ],
  };
}

function loadState() {
  try {
    if (fs.existsSync(STATE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
      const base = createInitialState();
      return {
        ...base,
        ...parsed,
        competitions: Array.isArray(parsed.competitions) && parsed.competitions.length > 0
          ? parsed.competitions
          : base.competitions,
      };
    }
  } catch (err) {
    console.warn('Clout Records state load warning:', err.message);
  }
  return createInitialState();
}

const JOBS_FILE = path.join(RECORDS_STORAGE_DIR, 'clout_records_jobs.json');

const state = loadState();
const jobs = new Map(); // jobId -> GenerationJobStatus

function loadPersistedJobs() {
  try {
    if (!fs.existsSync(JOBS_FILE)) return;
    const raw = JSON.parse(fs.readFileSync(JOBS_FILE, 'utf8'));
    if (!Array.isArray(raw)) return;
    const nowIso = new Date().toISOString();
    for (const j of raw.slice(-40)) {
      if (!j || !j.jobId) continue;
      if (j.status === 'queued' || j.status === 'running') {
        const hasSavedVocals = Array.isArray(j.savedVocalVersions) && j.savedVocalVersions.length > 0;
        j.status = 'failed';
        j.stage = 'failed';
        j.canRetryMastering = hasSavedVocals;
        j.canResume = Boolean(j.generationParams);
        j.error = hasSavedVocals
          ? 'Server restarted during mastering. Your synthesized AI vocal stems were saved — tap Retry Mastering to continue without regenerating vocals.'
          : 'Server restarted while this generation was in progress. Tap Retry / Resume to continue.';
        j.message = j.error;
        j.updatedAt = nowIso;
      }
      jobs.set(j.jobId, j);
    }
  } catch (err) {
    console.warn('Clout Records jobs load warning:', err.message);
  }
}

function saveJobs() {
  try {
    const list = Array.from(jobs.values()).slice(-40);
    fs.writeFileSync(JOBS_FILE, JSON.stringify(list, null, 2));
  } catch (err) {
    console.warn('Clout Records jobs save warning:', err.message);
  }
}

function pushJobLog(jobRecord, message) {
  const clean = String(message || '').trim();
  if (!clean) return;
  if (!Array.isArray(jobRecord.logs)) jobRecord.logs = [];
  if (jobRecord.logs[jobRecord.logs.length - 1] === clean) return;
  jobRecord.logs.push(clean);
  if (jobRecord.logs.length > 40) {
    jobRecord.logs = jobRecord.logs.slice(-40);
  }
}

function estimateRemainingSeconds(job, elapsedSec) {
  if (['completed', 'failed', 'cancelled'].includes(job.status)) return 0;
  const mode = job.generationMode || job.generationParams?.generationMode || 'studio_triple';
  const priorTotalSec = mode === 'quick_preview' ? 22 : mode === 'fast_single' ? 48 : 135;
  const pct = Math.max(0, Math.min(99, Number(job.progress || 0)));

  if (pct <= 12 || elapsedSec < 4) {
    return Math.max(3, Math.round(priorTotalSec - elapsedSec * 0.6));
  }

  // Compute real measured rate from effective progress (8%..99%)
  const effFrac = Math.max(0.05, Math.min(0.98, (pct - 8) / 91));
  const measuredTotalSec = elapsedSec / effFrac;
  // Blend prior early, trust measured rate 100% once >= 28% complete
  const trustMeasured = Math.max(0.25, Math.min(1.0, (pct - 12) / 18));
  const blendedTotalSec = measuredTotalSec * trustMeasured + priorTotalSec * (1 - trustMeasured);
  return Math.max(2, Math.round(blendedTotalSec - elapsedSec));
}

function serializeJobForClient(job) {
  const startMs = Date.parse(job.startedAt || job.createdAt || '') || Date.now();
  const endMs = ['completed', 'failed', 'cancelled'].includes(job.status)
    ? (Date.parse(job.updatedAt || '') || Date.now())
    : Date.now();
  const elapsedSec = Math.max(0, Math.round((endMs - startMs) / 1000));
  const savedVocalVersions = Array.isArray(job.savedVocalVersions) ? job.savedVocalVersions : [];
  const songObj = job.song || (job.songId && state.songs[job.songId] ? state.songs[job.songId] : undefined);
  const generationMode = job.generationMode || job.generationParams?.generationMode || 'studio_triple';
  const targetVersionsCount = Number(job.targetVersionsCount || (generationMode === 'studio_triple' ? 3 : 1));
  const completedCount = songObj?.versions?.length ?? Number(job.completedVersions || 0);
  const canRetryMastering =
    ['failed', 'cancelled'].includes(job.status) &&
    Boolean(job.generationParams) &&
    (savedVocalVersions.some((v) => !songObj?.versions?.some((mv) => mv.versionIndex === v)) ||
      (completedCount > 0 && completedCount < targetVersionsCount));
  const canResume =
    ['failed', 'cancelled'].includes(job.status) &&
    Boolean(job.generationParams) &&
    completedCount < targetVersionsCount;
  const estimatedRemainingSec = estimateRemainingSeconds(job, elapsedSec);

  const {
    cancelRequested: _c,
    generationParams: _gp,
    synthesizedMetaByVersion: _sm,
    creditSource: _cs,
    ...pub
  } = job;
  return {
    ...pub,
    generationMode,
    targetVersionsCount,
    song: songObj,
    completedVersions: completedCount,
    savedVocalVersions,
    canRetryMastering,
    canResume,
    progressSeq: Number(job.progressSeq || 0),
    elapsedSec,
    estimatedRemainingSec,
    stageTimings: job.stageTimings || undefined,
  };
}

loadPersistedJobs();

let activePersistence = null;

function saveState(changedSong = null) {
  try {
    fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
  } catch (err) {
    console.warn('Clout Records state save warning:', err.message);
  }
  if (activePersistence?.enabled) {
    if (changedSong) {
      void activePersistence.persistSong(changedSong);
    }
    activePersistence.schedulePersistMeta(state);
  }
}

function getOrCreateWallet(uid) {
  const today = todayUtc();
  let w = state.wallets[uid];
  if (!w) {
    w = {
      uid,
      aiCredits: 3, // 3 free starter credits on top of daily allowance
      freeDailyDate: today,
      freeDailyUsed: 0,
      freeDailyLimit: FREE_DAILY_GENERATIONS,
      rewardedDate: today,
      rewardedAdsWatchedToday: 0,
      rewardedAdsDailyCap: REWARDED_AD_DAILY_CAP,
      subscriptionTier: 'free',
      unlockedPresets: [
        'melodic_rap',
        'clean_studio',
        'rage_vocals',
        'smooth_rnb',
        'trap_flow',
        'aggressive_drill',
        'heavy_autotune',
        'emotional_rap',
        'radio_ready',
      ],
      unlockedStudios: ['main_booth_a', 'main_booth_b'],
      updatedAt: new Date().toISOString(),
    };
    state.wallets[uid] = w;
    saveState();
  }
  if (w.freeDailyDate !== today) {
    w.freeDailyDate = today;
    w.freeDailyUsed = 0;
  }
  if (w.rewardedDate !== today) {
    w.rewardedDate = today;
    w.rewardedAdsWatchedToday = 0;
  }
  return {
    ...w,
    stripeConfigured: Boolean((process.env.STRIPE_SECRET_KEY || '').trim()),
  };
}

function consumeGenerationCredit(uid) {
  const today = todayUtc();
  getOrCreateWallet(uid);
  const w = state.wallets[uid];
  if (w.freeDailyDate !== today) {
    w.freeDailyDate = today;
    w.freeDailyUsed = 0;
  }
  if (w.freeDailyUsed < w.freeDailyLimit) {
    w.freeDailyUsed += 1;
    w.updatedAt = new Date().toISOString();
    saveState();
    return { ok: true, source: 'free_daily' };
  }
  if (w.aiCredits > 0) {
    w.aiCredits -= 1;
    w.updatedAt = new Date().toISOString();
    saveState();
    return { ok: true, source: 'credit_balance' };
  }
  return {
    ok: false,
    error: 'You have used your free daily AI song generations and credits. Watch a voluntary rewarded ad (+1 credit) or unlock a credit pack in Studio Upgrades.',
  };
}

function decodeBase64AudioToFile(dataUrlOrBase64, outPath) {
  const raw = String(dataUrlOrBase64 || '').trim();
  if (!raw) throw new Error('Audio payload is empty.');
  const commaIdx = raw.indexOf(',');
  const b64 = commaIdx >= 0 ? raw.slice(commaIdx + 1) : raw;
  const buf = Buffer.from(b64, 'base64');
  if (buf.length < 256) throw new Error('Uploaded audio file is too small or corrupted.');
  if (buf.length > 38 * 1024 * 1024) throw new Error('Audio file exceeds the 38 MB studio upload limit.');
  fs.writeFileSync(outPath, buf);
  return buf.length;
}

export function registerCloutRecordsRoutes(app, { requireAuth, db, createNotification, grantXpAndBadges }) {
  const bigJson = express.json({ limit: '56mb' });
  const persistence = createRecordsPersistence(db);
  activePersistence = persistence;

  // Hydrate persisted songs, jobs, wallets, and voice profiles from Firestore once at startup
  const hydrationPromise = persistence
    .hydrateFromFirestore(state, jobs)
    .catch((err) => {
      console.warn('Clout Records startup hydration warning:', err?.message || err);
    });
  let hydrated = false;
  async function ensureHydrated() {
    if (hydrated) return;
    await hydrationPromise;
    hydrated = true;
  }

  // Long-poll waiter registry (keeps Cloud Run Starter Tier CPU unthrottled via bounded <=12s requests
  // while NEVER holding a single HTTP request open for the entire generation!)
  const jobWaiters = new Map(); // jobId -> Set<() => void>
  const jobPersistThrottle = new Map(); // jobId -> lastPersistMs

  function notifyJobUpdate(jobRecord, { forcePersist = false, forceWake = false } = {}) {
    jobRecord.progressSeq = Number(jobRecord.progressSeq || 0) + 1;
    jobRecord.updatedAt = new Date().toISOString();
    saveJobs();

    const nowMs = Date.now();
    const lastPersist = jobPersistThrottle.get(jobRecord.jobId) || 0;
    if (persistence.enabled && (forcePersist || nowMs - lastPersist >= 3000)) {
      jobPersistThrottle.set(jobRecord.jobId, nowMs);
      void persistence.persistJob(jobRecord);
    }

    const waiters = jobWaiters.get(jobRecord.jobId);
    if (waiters && waiters.size > 0) {
      if (forceWake || ['completed', 'failed', 'cancelled'].includes(jobRecord.status)) {
        for (const wake of Array.from(waiters)) {
          try {
            wake();
          } catch {
            // ignore
          }
        }
      }
    }
  }

  function waitForJobProgress(jobId, sinceSeq, maxWaitMs) {
    return new Promise((resolve) => {
      const job = jobs.get(jobId);
      if (!job || ['completed', 'failed', 'cancelled'].includes(job.status)) {
        return resolve();
      }
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        clearInterval(checkInt);
        const set = jobWaiters.get(jobId);
        if (set) {
          set.delete(done);
          if (set.size === 0) jobWaiters.delete(jobId);
        }
        resolve();
      };
      let set = jobWaiters.get(jobId);
      if (!set) {
        set = new Set();
        jobWaiters.set(jobId, set);
      }
      set.add(done);

      // Hold at least ~900ms on incremental progress ticks so Cloud Run keeps active CPU allocation
      // across consecutive short long-polls, while waking IMMEDIATELY on terminal/milestone events!
      const startedAt = Date.now();
      const checkInt = setInterval(() => {
        const cur = jobs.get(jobId);
        if (!cur || ['completed', 'failed', 'cancelled'].includes(cur.status)) {
          done();
          return;
        }
        if (Number(cur.progressSeq || 0) > sinceSeq && Date.now() - startedAt >= 900) {
          done();
        }
      }, 300);

      const timer = setTimeout(done, maxWaitMs);
    });
  }

  // Dedicated serialized background worker queue for AI generation & FFmpeg mastering
  // (processes 1 job at a time so 512 MiB Cloud Run container never OOMs or thrashes CPU)
  let backgroundWorkerTail = Promise.resolve();
  function enqueueBackgroundWorker(fn) {
    backgroundWorkerTail = backgroundWorkerTail
      .catch(() => {})
      .then(fn)
      .catch((err) => console.error('Clout Records background worker uncaught error:', err));
  }

  async function resolveUserIdentity(req) {
    const uid = req.user.uid;
    let displayName = req.user.name || 'Clout Artist';
    let handle = (req.user.email || uid).split('@')[0].toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 20) || 'artist';
    let avatarUrl = req.user.picture || '';
    try {
      const snap = await db.collection('publicProfiles').doc(uid).get();
      if (snap.exists) {
        const d = snap.data() || {};
        if (d.displayName) displayName = String(d.displayName);
        if (d.handle) handle = String(d.handle);
        if (d.avatarUrl) avatarUrl = String(d.avatarUrl);
      }
    } catch {
      // use Firebase Auth token claims gracefully
    }
    return { uid, displayName, handle, avatarUrl };
  }

  // 1. Provider transparency & live AI Vocal Worker status
  app.get('/api/records/providers', async (_req, res) => {
    res.json(await getProviderStatus());
  });

  // 2. Wallet, free allowance, rewarded ads & authorized upgrades
  app.get('/api/records/wallet', requireAuth, async (req, res) => {
    await ensureHydrated();
    res.json({ wallet: getOrCreateWallet(req.user.uid) });
  });

  app.post('/api/records/wallet/rewarded-ad', requireAuth, (req, res) => {
    const uid = req.user.uid;
    getOrCreateWallet(uid);
    const w = state.wallets[uid];
    if (w.rewardedAdsWatchedToday >= w.rewardedAdsDailyCap) {
      return res.status(429).json({
        error: `Daily rewarded ad limit reached (${w.rewardedAdsDailyCap}/${w.rewardedAdsDailyCap}). Resets tomorrow UTC.`,
      });
    }
    w.rewardedAdsWatchedToday += 1;
    w.aiCredits += 1;
    w.updatedAt = new Date().toISOString();
    saveState();
    return res.json({ ok: true, creditsAdded: 1, wallet: getOrCreateWallet(uid) });
  });

  app.post('/api/records/wallet/checkout', requireAuth, async (req, res) => {
    try {
      const { packageId, paymentMethod = 'stripe', confirmed, promoteSongId } = req.body || {};
      if (confirmed !== true) {
        return res.status(400).json({ error: 'Explicit user authorization confirmation is required before any studio purchase.' });
      }
      const pkg = PACKAGES[packageId];
      if (!pkg) {
        return res.status(400).json({ error: 'Unknown studio upgrade package.' });
      }

      const uid = req.user.uid;
      const stripeKey = (process.env.STRIPE_SECRET_KEY || '').trim();

      // If Stripe is configured and user selected card checkout, create real Stripe Checkout session
      if (paymentMethod === 'stripe' && stripeKey) {
        const origin = `${req.protocol}://${req.get('host')}`;
        const params = new URLSearchParams();
        params.set('mode', packageId === 'sub_artist_pro' ? 'subscription' : 'payment');
        params.set('success_url', `${origin}/?records_checkout=success&pkg=${encodeURIComponent(packageId)}`);
        params.set('cancel_url', `${origin}/?records_checkout=cancelled`);
        params.set('line_items[0][price_data][currency]', 'usd');
        params.set('line_items[0][price_data][unit_amount]', String(pkg.priceCents));
        params.set('line_items[0][price_data][product_data][name]', `Clout Records — ${pkg.label}`);
        if (packageId === 'sub_artist_pro') {
          params.set('line_items[0][price_data][recurring][interval]', 'month');
        }
        params.set('line_items[0][quantity]', '1');
        params.set('metadata[uid]', uid);
        params.set('metadata[packageId]', packageId);

        const sRes = await fetch('https://api.stripe.com/v1/checkout/sessions', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${stripeKey}`,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: params.toString(),
        });
        const sData = await sRes.json();
        if (!sRes.ok) {
          return res.status(502).json({ error: sData?.error?.message || 'Stripe checkout initialization failed.' });
        }
        return res.json({ ok: true, checkoutUrl: sData.url, sessionId: sData.id });
      }

      // CloutCoins or sandbox unlock (strictly authorized by user)
      getOrCreateWallet(uid);
      const w = state.wallets[uid];
      if (pkg.credits) w.aiCredits += pkg.credits;
      if (pkg.tier) w.subscriptionTier = pkg.tier;
      if (pkg.presets) w.unlockedPresets = Array.from(new Set([...w.unlockedPresets, ...pkg.presets]));
      if (pkg.studio) w.unlockedStudios = Array.from(new Set([...w.unlockedStudios, pkg.studio]));
      if (pkg.promote && promoteSongId && state.songs[promoteSongId] && state.songs[promoteSongId].ownerUid === uid) {
        state.songs[promoteSongId].promoted = true;
        state.songs[promoteSongId].updatedAt = new Date().toISOString();
      }
      w.updatedAt = new Date().toISOString();
      saveState();

      return res.json({
        ok: true,
        applied: true,
        packageLabel: pkg.label,
        wallet: getOrCreateWallet(uid),
      });
    } catch (err) {
      console.error('Records checkout error:', err);
      return res.status(500).json({ error: 'Could not complete studio upgrade.' });
    }
  });

  const STAGED_UPLOADS_DIR = path.join(RECORDS_STORAGE_DIR, '_staged_uploads');
  fs.mkdirSync(STAGED_UPLOADS_DIR, { recursive: true });
  const stagedUploads = new Map(); // uploadId -> { uid, ext, filePath, receivedBytes, createdAt }
  const MAX_CHUNKED_UPLOAD_BYTES = 120 * 1024 * 1024; // 120 MB lossless WAV/beat support
  const rawChunkParser = express.raw({ type: 'application/octet-stream', limit: '8mb' });

  function cleanupExpiredUploads() {
    const now = Date.now();
    for (const [id, rec] of stagedUploads.entries()) {
      if (now - rec.createdAt > 60 * 60 * 1000) {
        fs.rmSync(rec.filePath, { force: true });
        stagedUploads.delete(id);
      }
    }
  }

  function consumeStagedUpload(uid, uploadId, destPath) {
    const cleanId = String(uploadId || '').trim();
    const rec = stagedUploads.get(cleanId);
    if (!rec || rec.uid !== uid || !fs.existsSync(rec.filePath)) {
      throw new Error('Uploaded audio file expired or was not found. Please try uploading again.');
    }
    if (rec.receivedBytes < 256) {
      fs.rmSync(rec.filePath, { force: true });
      stagedUploads.delete(cleanId);
      throw new Error('Uploaded audio file is too small or empty.');
    }
    try {
      fs.renameSync(rec.filePath, destPath);
    } catch {
      fs.copyFileSync(rec.filePath, destPath);
      fs.rmSync(rec.filePath, { force: true });
    }
    stagedUploads.delete(cleanId);
    return { bytes: rec.receivedBytes, ext: rec.ext };
  }

  // Chunked raw binary audio uploads (bypasses Cloud Run's 32 MiB single-request body limit with zero lossy re-encoding!)
  app.post('/api/records/uploads/init', requireAuth, express.json({ limit: '64kb' }), (req, res) => {
    cleanupExpiredUploads();
    const ext = String(req.body?.ext || 'wav').replace(/[^a-z0-9]/gi, '').slice(0, 6) || 'wav';
    const totalBytes = Number(req.body?.totalBytes || 0);
    if (totalBytes > MAX_CHUNKED_UPLOAD_BYTES) {
      return res.status(413).json({ error: 'Audio file exceeds the 120 MB studio upload limit.' });
    }
    const uploadId = `up_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;
    const filePath = path.join(STAGED_UPLOADS_DIR, `${uploadId}.${ext}`);
    fs.writeFileSync(filePath, Buffer.alloc(0));
    stagedUploads.set(uploadId, {
      uid: req.user.uid,
      ext,
      filePath,
      receivedBytes: 0,
      createdAt: Date.now(),
    });
    return res.status(201).json({ ok: true, uploadId, chunkSizeBytes: 4 * 1024 * 1024 });
  });

  app.post('/api/records/uploads/:uploadId/chunk', requireAuth, rawChunkParser, (req, res) => {
    const rec = stagedUploads.get(String(req.params.uploadId || ''));
    if (!rec || rec.uid !== req.user.uid) {
      return res.status(404).json({ error: 'Upload session not found or expired.' });
    }
    const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (buf.length === 0) {
      return res.status(400).json({ error: 'Empty upload chunk received.' });
    }
    if (rec.receivedBytes + buf.length > MAX_CHUNKED_UPLOAD_BYTES) {
      fs.rmSync(rec.filePath, { force: true });
      stagedUploads.delete(req.params.uploadId);
      return res.status(413).json({ error: 'Audio file exceeds the 120 MB studio upload limit.' });
    }
    fs.appendFileSync(rec.filePath, buf);
    rec.receivedBytes += buf.length;
    return res.json({ ok: true, receivedBytes: rec.receivedBytes });
  });

  // 3. Start Background AI Song Generation Job (Produces 3 unique real MP3/WAV songs + stems)
  app.post('/api/records/jobs', requireAuth, bigJson, async (req, res) => {
    try {
      const {
        title,
        lyrics,
        genre,
        mood = 'Hype & Triumphant',
        bpm = 138,
        musicalKey = 'C',
        musicalScale = 'minor',
        autoDetectKey = true,
        vocalStyle = 'Melodic Flow',
        presetId = 'melodic_rap',
        generationMode = 'fast_single',
        voiceConsentGranted = false,
        fxSettings = {},
        vocalUploadId,
        vocalAudioBase64,
        vocalFileExt = 'wav',
        customBeatUploadId,
        customBeatBase64,
        customBeatExt = 'mp3',
      } = req.body || {};

      const safeGenerationMode = ['quick_preview', 'fast_single', 'studio_triple'].includes(generationMode)
        ? generationMode
        : 'studio_triple';
      const targetVersionsCount = safeGenerationMode === 'studio_triple' ? 3 : 1;

      const cleanTitle = String(title || '').trim().slice(0, 80);
      const cleanLyrics = String(lyrics || '').trim().slice(0, 6000);
      if (cleanTitle.length < 2) {
        return res.status(400).json({ error: 'Step 1 requires a song title (at least 2 characters).' });
      }
      if (cleanLyrics.length < 8) {
        return res.status(400).json({ error: 'Step 2 requires original lyrics so the AI can generate new vocal performances.' });
      }
      if (!VALID_GENRES.includes(genre)) {
        return res.status(400).json({ error: 'Select one of the 15 supported Clout Records genres.' });
      }
      const hasVocalUpload = Boolean(vocalUploadId && typeof vocalUploadId === 'string');
      const hasVocalBase64 = Boolean(vocalAudioBase64 && typeof vocalAudioBase64 === 'string');
      if (!hasVocalUpload && !hasVocalBase64) {
        return res.status(400).json({ error: 'Step 5 requires a voice reference recording of your own voice.' });
      }

      const activeVoiceProfile = state.voiceProfiles[req.user.uid];
      const hasConsent = voiceConsentGranted === true || Boolean(activeVoiceProfile?.consentGranted && activeVoiceProfile?.status === 'active');
      if (!hasConsent) {
        return res.status(403).json({
          error: 'Explicit voice owner consent is required before Clout Records can replicate your voice to sing/rap your lyrics.',
        });
      }

      // Check AI Vocal Worker readiness upfront — NEVER fake success or fall back to raw vocal overlays!
      const providerStatus = await getProviderStatus();
      if (!providerStatus.aiVocalGeneration?.available) {
        const missing = (providerStatus.aiVocalGeneration?.missingRequirements || []).join(' | ');
        return res.status(503).json({
          error: `AI Vocal Generation Engine is not ready. Missing requirements: ${missing || 'Configure CLOUT_AI_WORKER_URL or install ai-worker open-source models.'}`,
          missingRequirements: providerStatus.aiVocalGeneration?.missingRequirements || [],
        });
      }

      const identity = await resolveUserIdentity(req);
      const songId = `song_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
      const jobId = `job_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
      const songDir = path.join(RECORDS_STORAGE_DIR, songId);
      fs.mkdirSync(songDir, { recursive: true });

      const safeExt = String(vocalFileExt || 'wav').replace(/[^a-z0-9]/gi, '').slice(0, 6) || 'wav';
      const vocalFilePath = path.join(songDir, `input_voice_ref.${safeExt}`);
      if (hasVocalUpload) {
        consumeStagedUpload(req.user.uid, vocalUploadId, vocalFilePath);
      } else {
        decodeBase64AudioToFile(vocalAudioBase64, vocalFilePath);
      }

      let customBeatPath = null;
      if (customBeatUploadId && typeof customBeatUploadId === 'string') {
        const beatExt = String(customBeatExt || 'wav').replace(/[^a-z0-9]/gi, '').slice(0, 6) || 'wav';
        customBeatPath = path.join(songDir, `input_beat.${beatExt}`);
        consumeStagedUpload(req.user.uid, customBeatUploadId, customBeatPath);
      } else if (customBeatBase64 && typeof customBeatBase64 === 'string' && customBeatBase64.length > 200) {
        const beatExt = String(customBeatExt || 'mp3').replace(/[^a-z0-9]/gi, '').slice(0, 6) || 'mp3';
        customBeatPath = path.join(songDir, `input_beat.${beatExt}`);
        decodeBase64AudioToFile(customBeatBase64, customBeatPath);
      }

      // Charge credit ONLY after worker health check and upload decoding succeed
      const creditRes = consumeGenerationCredit(req.user.uid);
      if (!creditRes.ok) {
        try {
          fs.rmSync(songDir, { recursive: true, force: true });
        } catch {
          // ignore cleanup failure
        }
        return res.status(402).json({ error: creditRes.error });
      }

      const safeFx = {
        autotuneIntensity: Math.max(0, Math.min(100, Number(fxSettings.autotuneIntensity ?? 78))),
        retuneSpeedMs: Math.max(0, Math.min(120, Number(fxSettings.retuneSpeedMs ?? 12))),
        humanize: Math.max(0, Math.min(100, Number(fxSettings.humanize ?? 40))),
        vocalEnergy: Math.max(0, Math.min(100, Number(fxSettings.vocalEnergy ?? 72))),
        melodyComplexity: Math.max(0, Math.min(100, Number(fxSettings.melodyComplexity ?? 65))),
        vocalClarity: Math.max(0, Math.min(100, Number(fxSettings.vocalClarity ?? 76))),
        harmonyIntensity: Math.max(0, Math.min(100, Number(fxSettings.harmonyIntensity ?? fxSettings.harmoniesMix ?? 48))),
        noiseReduction: Math.max(0, Math.min(100, Number(fxSettings.noiseReduction ?? 64))),
        eqLowDb: Math.max(-8, Math.min(8, Number(fxSettings.eqLowDb ?? 0))),
        eqMidDb: Math.max(-8, Math.min(8, Number(fxSettings.eqMidDb ?? 2))),
        eqHighDb: Math.max(-8, Math.min(8, Number(fxSettings.eqHighDb ?? 3))),
        compression: Math.max(0, Math.min(100, Number(fxSettings.compression ?? 72))),
        deEsser: Math.max(0, Math.min(100, Number(fxSettings.deEsser ?? 58))),
        saturation: fxSettings.saturation != null ? Math.max(0, Math.min(100, Number(fxSettings.saturation))) : undefined,
        reverbMix: Math.max(0, Math.min(100, Number(fxSettings.reverbMix ?? 36))),
        delayMix: Math.max(0, Math.min(100, Number(fxSettings.delayMix ?? 26))),
        vocalDoubling: Math.max(0, Math.min(100, Number(fxSettings.vocalDoubling ?? 44))),
        harmoniesMix: Math.max(0, Math.min(100, Number(fxSettings.harmonyIntensity ?? fxSettings.harmoniesMix ?? 48))),
        stereoWidth: Math.max(0, Math.min(100, Number(fxSettings.stereoWidth ?? 64))),
        pitchShiftSemitones: Math.max(-6, Math.min(6, Number(fxSettings.pitchShiftSemitones ?? 0))),
        vocalVolume: Math.max(10, Math.min(160, Number(fxSettings.vocalVolume ?? 100))),
        instrumentalVolume: Math.max(10, Math.min(160, Number(fxSettings.instrumentalVolume ?? 100))),
        autoAiMix: Boolean(fxSettings.autoAiMix ?? true),
      };

      const now = new Date().toISOString();
      const generationParams = {
        songId,
        ownerUid: identity.uid,
        ownerName: identity.displayName,
        ownerHandle: identity.handle,
        ownerAvatar: identity.avatarUrl,
        title: cleanTitle,
        lyrics: cleanLyrics,
        genre,
        mood: String(mood).slice(0, 60),
        bpm: Math.max(60, Math.min(200, Number(bpm) || 132)),
        requestedKey: String(musicalKey).slice(0, 4),
        requestedScale: musicalScale === 'major' ? 'major' : 'minor',
        autoDetectKey: Boolean(autoDetectKey),
        vocalStyle: String(vocalStyle).slice(0, 60),
        presetId: String(presetId).slice(0, 40),
        generationMode: safeGenerationMode,
        fxSettings: safeFx,
        hasCustomBeat: Boolean(customBeatPath),
        createdAt: now,
      };

      const modeDisplay =
        safeGenerationMode === 'quick_preview'
          ? 'Quick Preview (15s)'
          : safeGenerationMode === 'fast_single'
            ? 'Fast Mode (1 Full Song)'
            : 'Studio Mode (3 Full Songs)';

      const jobRecord = {
        jobId,
        ownerUid: identity.uid,
        title: cleanTitle,
        generationMode: safeGenerationMode,
        targetVersionsCount,
        status: 'queued',
        stage: 'queued',
        progress: 4,
        progressSeq: 1,
        completedVersions: 0,
        savedVocalVersions: [],
        synthesizedMetaByVersion: {},
        ffmpegProgress: null,
        stageTimings: null,
        generationParams,
        creditSource: creditRes.source,
        creditRefunded: false,
        message: `Queued (${modeDisplay}) in Clout Records AI worker...`,
        logs: [`Voice reference & consent verified. Queued ${modeDisplay} in background studio worker...`],
        songId,
        cancelRequested: false,
        startedAt: now,
        createdAt: now,
        updatedAt: now,
      };
      jobs.set(jobId, jobRecord);
      notifyJobUpdate(jobRecord, { forcePersist: true, forceWake: true });

      launchBackgroundGenerationJob(jobRecord, {
        vocalFilePath,
        customBeatPath,
        creditRes,
        isRetry: false,
      });

      return res.status(202).json({
        jobId,
        status: jobRecord.status,
        generationMode: safeGenerationMode,
        targetVersionsCount,
        wallet: getOrCreateWallet(req.user.uid),
      });
    } catch (err) {
      console.error('Create records job error:', err);
      return res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to start generation job.' });
    }
  });

  function buildSongSnapshotFromJob(jobRecord, meta) {
    const gp = jobRecord.generationParams || {};
    const existing = state.songs[jobRecord.songId];
    return {
      id: jobRecord.songId,
      ownerUid: gp.ownerUid || jobRecord.ownerUid,
      ownerName: gp.ownerName || existing?.ownerName || 'Clout Artist',
      ownerHandle: gp.ownerHandle || existing?.ownerHandle || 'artist',
      ownerAvatar: gp.ownerAvatar || existing?.ownerAvatar || '',
      title: gp.title || jobRecord.title || existing?.title || 'Untitled Track',
      lyrics: gp.lyrics || existing?.lyrics || '',
      genre: gp.genre || existing?.genre || 'Melodic rap',
      mood: gp.mood || existing?.mood || 'Hype & Triumphant',
      bpm: meta.bpm || gp.bpm || existing?.bpm || 132,
      musicalKey: meta.musicalKey || gp.requestedKey || existing?.musicalKey || 'C',
      musicalScale: meta.musicalScale || gp.requestedScale || existing?.musicalScale || 'minor',
      vocalStyle: gp.vocalStyle || existing?.vocalStyle || 'Melodic Flow',
      presetId: gp.presetId || existing?.presetId || 'melodic_rap',
      fxSettings: gp.fxSettings || existing?.fxSettings || {},
      vocalAnalysis: meta.vocalAnalysis || existing?.vocalAnalysis,
      instrumentalAnalysis: meta.instrumentalAnalysis || existing?.instrumentalAnalysis || undefined,
      songStructure: meta.songStructure || existing?.songStructure || undefined,
      versions: meta.versions || existing?.versions || [],
      publishedVersionIndex: existing?.publishedVersionIndex ?? null,
      visibility: existing?.visibility || 'private',
      promoted: Boolean(existing?.promoted),
      playsCount: Number(existing?.playsCount || 0),
      likesCount: Number(existing?.likesCount || 0),
      commentsCount: Number(existing?.commentsCount || 0),
      createdAt: existing?.createdAt || gp.createdAt || jobRecord.createdAt,
      updatedAt: new Date().toISOString(),
    };
  }

  function launchBackgroundGenerationJob(jobRecord, { vocalFilePath = null, customBeatPath = null, creditRes = null, isRetry = false } = {}) {
    enqueueBackgroundWorker(async () => {
      if (jobRecord.cancelRequested) return;
      const gp = jobRecord.generationParams || {};
      const existingSong = state.songs[jobRecord.songId];
      const safeMode = jobRecord.generationMode || gp.generationMode || 'studio_triple';
      const totalSongs = Number(jobRecord.targetVersionsCount || (safeMode === 'studio_triple' ? 3 : 1));
      const isQuickPreview = safeMode === 'quick_preview';

      jobRecord.status = 'running';
      jobRecord.error = undefined;
      jobRecord.ffmpegProgress = null;
      notifyJobUpdate(jobRecord, { forcePersist: true, forceWake: true });

      try {
        const result = await runFullSongGenerationPipeline({
          songId: jobRecord.songId,
          vocalFilePath,
          customBeatPath,
          title: gp.title || jobRecord.title,
          lyrics: gp.lyrics || '',
          artistHandle: gp.ownerHandle || 'artist',
          genre: gp.genre || 'Melodic rap',
          presetId: gp.presetId || 'melodic_rap',
          vocalStyle: gp.vocalStyle || 'Melodic Flow',
          mood: gp.mood || 'Hype & Triumphant',
          bpm: gp.bpm || 132,
          requestedKey: gp.requestedKey || 'C',
          requestedScale: gp.requestedScale === 'major' ? 'major' : 'minor',
          autoDetectKey: Boolean(gp.autoDetectKey),
          voiceConsentGranted: true,
          generationMode: safeMode,
          fx: gp.fxSettings || {},
          persistence,
          existingVersions: existingSong?.versions || [],
          savedSynthesizedByVersion: jobRecord.synthesizedMetaByVersion || {},
          precomputedMeta: gp.resolvedMeta || (existingSong ? {
            bpm: existingSong.bpm,
            musicalKey: existingSong.musicalKey,
            musicalScale: existingSong.musicalScale,
            vocalAnalysis: existingSong.vocalAnalysis,
            instrumentalAnalysis: existingSong.instrumentalAnalysis,
            songStructure: existingSong.songStructure,
            hasCustomBeat: Boolean(gp.hasCustomBeat),
          } : null),
          shouldCancel: () => Boolean(jobRecord.cancelRequested),
          onProgress: (stage, progress, message) => {
            if (jobRecord.cancelRequested) return;
            jobRecord.stage = stage;
            jobRecord.progress = progress;
            jobRecord.message = message;
            pushJobLog(jobRecord, message);
            notifyJobUpdate(jobRecord);
          },
          onFfmpegProgress: (ffProgress) => {
            if (jobRecord.cancelRequested) return;
            jobRecord.ffmpegProgress = ffProgress;
            notifyJobUpdate(jobRecord);
          },
          onTimingsUpdate: (timings) => {
            jobRecord.stageTimings = timings;
          },
          onVocalsSynthesized: async (vIdx, savedMeta, resolvedMeta) => {
            if (!jobRecord.synthesizedMetaByVersion) jobRecord.synthesizedMetaByVersion = {};
            jobRecord.synthesizedMetaByVersion[String(vIdx)] = savedMeta;
            const prevSaved = new Set(Array.isArray(jobRecord.savedVocalVersions) ? jobRecord.savedVocalVersions : []);
            prevSaved.add(vIdx);
            jobRecord.savedVocalVersions = Array.from(prevSaved).sort((a, b) => a - b);
            if (jobRecord.generationParams) {
              jobRecord.generationParams.resolvedMeta = {
                ...resolvedMeta,
                hasCustomBeat: Boolean(jobRecord.generationParams.hasCustomBeat),
              };
            }
            const tag = isQuickPreview ? 'Quick Preview' : totalSongs === 1 ? 'Song 1' : `Song ${vIdx}/${totalSongs}`;
            pushJobLog(
              jobRecord,
              `${tag} synthesized vocal stems saved (${savedMeta.linesPerformed || 0} lines) — starting FFmpeg mastering...`
            );
            notifyJobUpdate(jobRecord, { forcePersist: true, forceWake: true });
          },
          onVersionComplete: async (versionObj, partialMeta) => {
            const partialSong = buildSongSnapshotFromJob(jobRecord, partialMeta);
            state.songs[jobRecord.songId] = partialSong;
            saveState(partialSong);
            jobRecord.completedVersions = partialMeta.versions.length;
            jobRecord.song = partialSong;
            jobRecord.ffmpegProgress = null;
            const tag = isQuickPreview
              ? 'Quick Preview (15s)'
              : totalSongs === 1
                ? `Song 1 (${versionObj.versionLabel})`
                : `Song ${versionObj.versionIndex}/${totalSongs} (${versionObj.versionLabel})`;
            const readyMsg = `${tag} mastered, saved & ready to play/download!`;
            jobRecord.message = readyMsg;
            pushJobLog(jobRecord, readyMsg);
            notifyJobUpdate(jobRecord, { forcePersist: true, forceWake: true });
          },
        });

        const song = buildSongSnapshotFromJob(jobRecord, result);
        state.songs[jobRecord.songId] = song;
        saveState(song);

        jobRecord.status = 'completed';
        jobRecord.stage = 'completed';
        jobRecord.progress = 100;
        jobRecord.ffmpegProgress = null;
        jobRecord.stageTimings = result.stageTimings || jobRecord.stageTimings;
        jobRecord.completedVersions = result.versions.length;
        jobRecord.message = isQuickPreview
          ? '15s Quick Preview ready (48 kHz 24-bit WAV + 320 kbps MP3)!'
          : totalSongs === 1
            ? 'Mastered song ready (48 kHz 24-bit WAV + 320 kbps MP3)!'
            : 'All 3 mastered songs, 24-bit WAV & 320 kbps MP3 exports are ready!';
        pushJobLog(jobRecord, jobRecord.message);
        jobRecord.song = song;
        notifyJobUpdate(jobRecord, { forcePersist: true, forceWake: true });

        if (!isRetry) {
          void grantXpAndBadges(jobRecord.ownerUid, 45, ['first-drop']).catch(() => {});
        }
      } catch (err) {
        jobRecord.ffmpegProgress = null;
        const isCancelled = Boolean(jobRecord.cancelRequested) || /cancelled by user/i.test(String(err?.message || ''));

        // NEVER charge credits for failed or cancelled generations that delivered 0 playable mastered songs
        const deliveredSongs = Number(jobRecord.completedVersions || 0);
        if (!isRetry && deliveredSongs === 0 && !jobRecord.creditRefunded && creditRes) {
          const w = state.wallets[jobRecord.ownerUid];
          if (w) {
            if (creditRes.source === 'free_daily' && w.freeDailyUsed > 0) w.freeDailyUsed -= 1;
            else w.aiCredits += 1;
            jobRecord.creditRefunded = true;
            saveState();
          }
        }

        if (isCancelled) {
          jobRecord.status = 'cancelled';
          jobRecord.stage = 'cancelled';
          jobRecord.error = 'Generation cancelled by user.';
          jobRecord.message =
            deliveredSongs > 0
              ? `Cancelled after saving ${deliveredSongs} completed song(s) to your library.`
              : 'Generation cancelled. Your credit has been refunded.';
          pushJobLog(jobRecord, jobRecord.message);
          notifyJobUpdate(jobRecord, { forcePersist: true, forceWake: true });
        } else {
          console.error(`Clout Records job ${jobRecord.jobId} failed:`, err);
          jobRecord.status = 'failed';
          jobRecord.stage = 'failed';
          jobRecord.error = err instanceof Error ? err.message : 'Audio generation failed.';
          const hasSavedStems = Array.isArray(jobRecord.savedVocalVersions) && jobRecord.savedVocalVersions.length > 0;
          const refundNote = jobRecord.creditRefunded ? ' No credit was charged.' : '';
          jobRecord.message = hasSavedStems
            ? `${jobRecord.error}${refundNote} (Synthesized AI vocal stems are saved — tap Retry Mastering to continue without regenerating vocals.)`
            : `${jobRecord.error}${refundNote}`;
          pushJobLog(jobRecord, `Error: ${jobRecord.error}${refundNote}`);
          notifyJobUpdate(jobRecord, { forcePersist: true, forceWake: true });
        }
      }
    });
  }

  // Active / most recent job lookup so users can leave the studio or restart server and return without losing progress
  app.get('/api/records/jobs/active', requireAuth, async (req, res) => {
    await ensureHydrated();
    const uid = req.user.uid;
    const mine = Array.from(jobs.values())
      .filter((j) => j.ownerUid === uid)
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    const running = mine.find((j) => j.status === 'queued' || j.status === 'running');
    if (running) {
      return res.json({ job: serializeJobForClient(running) });
    }
    const recent = mine[0];
    const ageMs = recent ? Date.now() - (Date.parse(recent.updatedAt || recent.createdAt || '') || 0) : Infinity;
    if (recent && (ageMs < 15 * 60 * 1000 || (recent.status === 'failed' && ageMs < 60 * 60 * 1000 && recent.savedVocalVersions?.length > 0))) {
      return res.json({ job: serializeJobForClient(recent) });
    }
    return res.json({ job: null });
  });

  // Bounded short-lived long-poll endpoint (`?wait=12&since=<seq>`):
  // - Never keeps a single HTTP request open for the whole generation (max 15s per poll)
  // - Keeps Cloud Run Starter Tier's 1.0 vCPU unthrottled while the user watches real FFmpeg progress!
  app.get('/api/records/jobs/:jobId', requireAuth, async (req, res) => {
    await ensureHydrated();
    const job = jobs.get(req.params.jobId);
    if (!job || job.ownerUid !== req.user.uid) {
      return res.status(404).json({ error: 'Generation job not found.' });
    }

    const waitSec = Math.max(0, Math.min(15, Number(req.query.wait) || 0));
    const sinceSeq = Number(req.query.since);
    if (
      waitSec > 0 &&
      Number.isFinite(sinceSeq) &&
      (job.status === 'queued' || job.status === 'running')
    ) {
      await waitForJobProgress(job.jobId, sinceSeq, waitSec * 1000);
    }

    const latest = jobs.get(req.params.jobId) || job;
    return res.json({ job: serializeJobForClient(latest) });
  });

  // Retry FFmpeg mastering (and resume remaining songs) WITHOUT regenerating already-synthesized AI vocals!
  app.post('/api/records/jobs/:jobId/retry-mastering', requireAuth, async (req, res) => {
    await ensureHydrated();
    const job = jobs.get(req.params.jobId);
    if (!job || job.ownerUid !== req.user.uid) {
      return res.status(404).json({ error: 'Generation job not found.' });
    }
    if (job.status === 'queued' || job.status === 'running') {
      return res.json({ ok: true, job: serializeJobForClient(job) });
    }
    if (!job.generationParams) {
      return res.status(400).json({ error: 'Saved generation parameters are unavailable for this job. Please start a new generation.' });
    }

    job.cancelRequested = false;
    job.status = 'queued';
    job.stage = 'mastering_exports';
    job.error = undefined;
    job.ffmpegProgress = null;
    const savedCount = Array.isArray(job.savedVocalVersions) ? job.savedVocalVersions.length : 0;
    job.message =
      savedCount > 0
        ? `Retrying FFmpeg mastering using ${savedCount} saved synthesized vocal stem set(s) (no vocal regeneration)...`
        : 'Resuming song generation from saved checkpoint...';
    pushJobLog(job, job.message);
    notifyJobUpdate(job, { forcePersist: true, forceWake: true });

    launchBackgroundGenerationJob(job, {
      vocalFilePath: null,
      customBeatPath: null,
      creditRes: null,
      isRetry: true,
    });

    return res.status(202).json({ ok: true, job: serializeJobForClient(job) });
  });

  app.post('/api/records/jobs/:jobId/cancel', requireAuth, async (req, res) => {
    await ensureHydrated();
    const job = jobs.get(req.params.jobId);
    if (!job || job.ownerUid !== req.user.uid) {
      return res.status(404).json({ error: 'Generation job not found.' });
    }
    if (job.status === 'queued' || job.status === 'running') {
      job.cancelRequested = true;
      job.status = 'cancelled';
      job.stage = 'cancelled';
      job.ffmpegProgress = null;
      job.message = 'Cancelling generation...';
      pushJobLog(job, 'Cancellation requested by user.');
      notifyJobUpdate(job, { forcePersist: true, forceWake: true });
    }
    return res.json({ ok: true, job: serializeJobForClient(job) });
  });

  // 4. User's Studio Song Library (Private & Published), Rename, Regenerate, Publish, Delete
  app.get('/api/records/songs', requireAuth, async (req, res) => {
    await ensureHydrated();
    const uid = req.user.uid;
    const mine = Object.values(state.songs)
      .filter((s) => s.ownerUid === uid)
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    res.json({ songs: mine });
  });

  app.patch('/api/records/songs/:songId', requireAuth, async (req, res) => {
    await ensureHydrated();
    const song = state.songs[req.params.songId];
    if (!song) return res.status(404).json({ error: 'Song not found.' });
    if (song.ownerUid !== req.user.uid) return res.status(403).json({ error: 'You can only edit your own songs.' });

    const { title, visibility, publishedVersionIndex, albumId } = req.body || {};
    if (typeof title === 'string' && title.trim().length >= 2) {
      song.title = title.trim().slice(0, 80);
      // Update cover art titles to match renamed song
      song.versions = song.versions.map((v) => ({
        ...v,
        coverArtDataUrl: generateCoverArtDataUrl({
          title: song.title,
          artistHandle: song.ownerHandle,
          genre: song.genre,
          mood: song.mood,
          bpm: v.bpm,
          keyLabel: `${v.musicalKey} ${v.musicalScale}`,
          versionIndex: v.versionIndex,
          versionLabel: v.versionLabel,
        }),
      }));
    }
    if (visibility === 'private' || visibility === 'published') {
      song.visibility = visibility;
      if (visibility === 'published' && !song.publishedVersionIndex) {
        song.publishedVersionIndex = 1;
      }
    }
    if ([1, 2, 3].includes(Number(publishedVersionIndex))) {
      song.publishedVersionIndex = Number(publishedVersionIndex);
    }
    if (typeof albumId === 'string') {
      song.albumId = albumId;
    }
    song.updatedAt = new Date().toISOString();
    saveState(song);

    if (visibility === 'published') {
      void grantXpAndBadges(req.user.uid, 35, []).catch(() => {});
    }
    return res.json({ song });
  });

  app.post('/api/records/songs/:songId/regenerate', requireAuth, async (req, res) => {
    await ensureHydrated();
    const song = state.songs[req.params.songId];
    if (!song) return res.status(404).json({ error: 'Song not found.' });
    if (song.ownerUid !== req.user.uid) return res.status(403).json({ error: 'Not authorized.' });

    const versionIndex = Number(req.body?.versionIndex);
    if (![1, 2, 3].includes(versionIndex)) {
      return res.status(400).json({ error: 'versionIndex must be 1, 2, or 3.' });
    }

    try {
      const updatedVersion = await regenerateSingleVersion({
        song,
        versionIndex,
        seedOffset: Math.floor(Math.random() * 100000),
        persistence,
      });
      song.versions = song.versions.map((v) => (v.versionIndex === versionIndex ? updatedVersion : v));
      song.updatedAt = new Date().toISOString();
      saveState(song);
      return res.json({ song, regeneratedVersion: updatedVersion });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'Regeneration failed.' });
    }
  });

  app.delete('/api/records/songs/:songId', requireAuth, async (req, res) => {
    await ensureHydrated();
    const song = state.songs[req.params.songId];
    if (!song) return res.status(404).json({ error: 'Song not found.' });
    if (song.ownerUid !== req.user.uid) return res.status(403).json({ error: 'Not authorized.' });

    delete state.songs[req.params.songId];
    deleteSongFiles(req.params.songId);
    state.comments = state.comments.filter((c) => c.songId !== req.params.songId);
    saveState();
    void persistence.deleteSong(req.params.songId);
    return res.json({ ok: true });
  });

  // 5. Real Audio Streaming & File Downloads (MP3 / WAV / Isolated Vocals / Isolated Instrumental)
  // Full HTTP Range support + persistent Firestore restoration so iPhone Safari <audio> seeking & direct downloads work even after server restarts!
  app.get('/api/records/audio/:songId/:versionIndex', async (req, res) => {
    await ensureHydrated();
    const { songId, versionIndex } = req.params;
    const stem = String(req.query.stem || 'mix');
    const format = String(req.query.format || 'mp3');
    const forceDownload = req.query.download === '1';

    const resolved = await resolveSongAudioFileAsync(songId, versionIndex, stem, format, persistence);
    if (!resolved) {
      return res.status(404).json({ error: 'Audio file not found.' });
    }

    const song = state.songs[songId];
    const safeTitle = (song?.title || 'clout-records-track')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 48) || 'track';
    const fileName = `${safeTitle}-v${versionIndex}-${resolved.stem}.${resolved.ext}`;

    const stat = fs.statSync(resolved.filePath);
    const total = stat.size;
    res.setHeader('Content-Type', resolved.mimeType);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const encodedName = encodeURIComponent(fileName);
    if (forceDownload) {
      res.setHeader('Content-Disposition', `attachment; filename="${fileName}"; filename*=UTF-8''${encodedName}`);
    } else {
      res.setHeader('Content-Disposition', `inline; filename="${fileName}"; filename*=UTF-8''${encodedName}`);
    }

    const range = req.headers.range;
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (match) {
        const start = match[1] ? parseInt(match[1], 10) : 0;
        const end = match[2] ? Math.min(total - 1, parseInt(match[2], 10)) : total - 1;
        if (start <= end && start < total) {
          res.status(206);
          res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
          res.setHeader('Content-Length', String(end - start + 1));
          if (req.method === 'HEAD') return res.end();
          const stream = fs.createReadStream(resolved.filePath, { start, end });
          res.on('close', () => stream.destroy());
          return stream.pipe(res);
        }
        res.status(416);
        res.setHeader('Content-Range', `bytes */${total}`);
        return res.end();
      }
    }

    res.setHeader('Content-Length', String(total));
    if (req.method === 'HEAD') return res.end();
    const stream = fs.createReadStream(resolved.filePath);
    res.on('close', () => stream.destroy());
    return stream.pipe(res);
  });

  // 6. AI Voice Authorization Profile (Explicit Consent + Anti-Impersonation + Permanent Delete)
  app.get('/api/records/voice-profile', requireAuth, async (req, res) => {
    await ensureHydrated();
    const profile = state.voiceProfiles[req.user.uid] || null;
    res.json({ voiceProfile: profile && profile.status === 'active' ? profile : null });
  });

  app.post('/api/records/voice-profile', requireAuth, bigJson, async (req, res) => {
    try {
      const { displayName, consentGranted, consentStatement, sampleUploadId, sampleAudioBase64, sampleFileExt = 'wav' } = req.body || {};
      if (consentGranted !== true) {
        return res.status(400).json({ error: 'Explicit written consent is required before creating an AI voice profile.' });
      }
      const cleanName = String(displayName || '').trim().slice(0, 60);
      if (cleanName.length < 2) {
        return res.status(400).json({ error: 'Enter your artist voice profile name.' });
      }
      const impersonationErr = checkImpersonationName(cleanName);
      if (impersonationErr) {
        return res.status(403).json({ error: impersonationErr });
      }
      const hasSampleUpload = Boolean(sampleUploadId && typeof sampleUploadId === 'string');
      const hasSampleBase64 = Boolean(sampleAudioBase64 && typeof sampleAudioBase64 === 'string');
      if (!hasSampleUpload && !hasSampleBase64) {
        return res.status(400).json({ error: 'Provide an authorized voice recording sample of your own voice.' });
      }

      const tmpDir = path.join(RECORDS_STORAGE_DIR, 'tmp_voice');
      fs.mkdirSync(tmpDir, { recursive: true });
      const ext = String(sampleFileExt).replace(/[^a-z0-9]/gi, '').slice(0, 6) || 'wav';
      const tmpPath = path.join(tmpDir, `${req.user.uid}_${Date.now()}.${ext}`);
      if (hasSampleUpload) {
        consumeStagedUpload(req.user.uid, sampleUploadId, tmpPath);
      } else {
        decodeBase64AudioToFile(sampleAudioBase64, tmpPath);
      }

      const created = await createAuthorizedVoiceOnProvider({
        uid: req.user.uid,
        displayName: cleanName,
        sampleFilePath: tmpPath,
      });
      fs.rmSync(tmpPath, { force: true });

      const now = new Date().toISOString();
      const record = {
        uid: req.user.uid,
        displayName: cleanName,
        consentGranted: true,
        consentTimestamp: now,
        consentStatement:
          String(consentStatement || '').trim().slice(0, 300) ||
          'I certify this recording is strictly my own voice and I authorize Clout Records to process it privately.',
        provider: created.provider,
        providerVoiceId: created.providerVoiceId,
        sampleDurationSec: created.sampleDurationSec,
        status: 'active',
        createdAt: now,
        updatedAt: now,
      };
      state.voiceProfiles[req.user.uid] = record;
      saveState();
      return res.status(201).json({ voiceProfile: record });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create voice profile.' });
    }
  });

  app.delete('/api/records/voice-profile', requireAuth, async (req, res) => {
    const existing = state.voiceProfiles[req.user.uid];
    await deleteAuthorizedVoiceFromProvider(req.user.uid, existing?.providerVoiceId);
    delete state.voiceProfiles[req.user.uid];
    saveState();
    return res.json({ ok: true, deleted: true });
  });

  // 7. Music Social Network: Charts, Likes, Comments, Plays, Albums, Competitions, Collabs, Virtual Concerts
  app.get('/api/records/charts', async (req, res) => {
    await ensureHydrated();
    const published = Object.values(state.songs).filter((s) => s.visibility === 'published');
    const score = (s) => (s.promoted ? 500 : 0) + (s.likesCount || 0) * 8 + (s.playsCount || 0) * 2 + (s.commentsCount || 0) * 5;
    const trendingSongs = [...published].sort((a, b) => score(b) - score(a)).slice(0, 30);

    // Emerging Artists aggregation
    const artistMap = new Map();
    for (const s of published) {
      const cur = artistMap.get(s.ownerUid) || {
        uid: s.ownerUid,
        displayName: s.ownerName,
        handle: s.ownerHandle,
        avatarUrl: s.ownerAvatar || '',
        songsCount: 0,
        totalPlays: 0,
        totalLikes: 0,
        topGenre: s.genre,
      };
      cur.songsCount += 1;
      cur.totalPlays += s.playsCount || 0;
      cur.totalLikes += s.likesCount || 0;
      artistMap.set(s.ownerUid, cur);
    }
    const emergingArtists = Array.from(artistMap.values())
      .sort((a, b) => b.totalLikes * 5 + b.totalPlays - (a.totalLikes * 5 + a.totalPlays))
      .slice(0, 15);

    // Popular Genres aggregation
    const genreCounts = new Map();
    for (const s of published) {
      const g = genreCounts.get(s.genre) || { genre: s.genre, songsCount: 0, totalPlays: 0, totalLikes: 0 };
      g.songsCount += 1;
      g.totalPlays += s.playsCount || 0;
      g.totalLikes += s.likesCount || 0;
      genreCounts.set(s.genre, g);
    }
    const popularGenres = Array.from(genreCounts.values()).sort(
      (a, b) => b.songsCount * 10 + b.totalPlays - (a.songsCount * 10 + a.totalPlays)
    );

    const commentsBySong = {};
    for (const c of state.comments) {
      if (!commentsBySong[c.songId]) commentsBySong[c.songId] = [];
      commentsBySong[c.songId].push(c);
    }

    res.json({
      trendingSongs,
      emergingArtists,
      popularGenres,
      commentsBySong,
    });
  });

  app.post('/api/records/songs/:songId/play', (req, res) => {
    const song = state.songs[req.params.songId];
    if (!song) return res.status(404).json({ error: 'Song not found.' });
    song.playsCount = (song.playsCount || 0) + 1;
    saveState();
    res.json({ playsCount: song.playsCount });
  });

  app.post('/api/records/songs/:songId/like', requireAuth, async (req, res) => {
    const song = state.songs[req.params.songId];
    if (!song) return res.status(404).json({ error: 'Song not found.' });
    const key = `${req.user.uid}_${song.id}`;
    const already = Boolean(state.likes[key]);
    if (already) {
      delete state.likes[key];
      song.likesCount = Math.max(0, (song.likesCount || 0) - 1);
    } else {
      state.likes[key] = true;
      song.likesCount = (song.likesCount || 0) + 1;
      if (song.ownerUid !== req.user.uid) {
        const actor = await resolveUserIdentity(req);
        void createNotification(song.ownerUid, 'like', `${actor.displayName} liked your Clout Records track "${song.title}"!`, actor.displayName).catch(() => {});
      }
    }
    saveState();
    res.json({ liked: !already, likesCount: song.likesCount });
  });

  app.post('/api/records/songs/:songId/comment', requireAuth, async (req, res) => {
    const song = state.songs[req.params.songId];
    if (!song) return res.status(404).json({ error: 'Song not found.' });
    const body = String(req.body?.body || '').trim().slice(0, 320);
    if (body.length < 1) return res.status(400).json({ error: 'Comment cannot be empty.' });
    const actor = await resolveUserIdentity(req);
    const comment = {
      id: `rcmt_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      songId: song.id,
      authorUid: actor.uid,
      authorName: actor.displayName,
      authorHandle: actor.handle,
      body,
      createdAt: new Date().toISOString(),
    };
    state.comments.unshift(comment);
    song.commentsCount = (song.commentsCount || 0) + 1;
    saveState();
    if (song.ownerUid !== actor.uid) {
      void createNotification(song.ownerUid, 'comment', `${actor.displayName} commented on "${song.title}": "${body.slice(0, 60)}"`, actor.displayName).catch(() => {});
    }
    res.status(201).json({ comment, commentsCount: song.commentsCount });
  });

  // Albums
  app.get('/api/records/albums', (_req, res) => {
    const albums = Object.values(state.albums).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    res.json({ albums });
  });

  app.post('/api/records/albums', requireAuth, async (req, res) => {
    const { title, description = '', genre = 'Melodic rap', songIds = [] } = req.body || {};
    const cleanTitle = String(title || '').trim().slice(0, 70);
    if (cleanTitle.length < 2) return res.status(400).json({ error: 'Album title must be at least 2 characters.' });
    const actor = await resolveUserIdentity(req);
    const validSongIds = (Array.isArray(songIds) ? songIds : []).filter(
      (id) => state.songs[id] && state.songs[id].ownerUid === actor.uid
    );
    const id = `alb_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const album = {
      id,
      ownerUid: actor.uid,
      ownerName: actor.displayName,
      ownerHandle: actor.handle,
      title: cleanTitle,
      description: String(description).trim().slice(0, 240),
      genre: VALID_GENRES.includes(genre) ? genre : 'Melodic rap',
      coverArtDataUrl: generateCoverArtDataUrl({
        title: cleanTitle,
        artistHandle: actor.handle,
        genre: VALID_GENRES.includes(genre) ? genre : 'Melodic rap',
        mood: 'Official Album',
        bpm: validSongIds.length || 1,
        keyLabel: `${validSongIds.length} Tracks`,
        versionIndex: 1,
        versionLabel: 'CLOUT ALBUM',
      }),
      songIds: validSongIds,
      createdAt: new Date().toISOString(),
    };
    state.albums[id] = album;
    saveState();
    res.status(201).json({ album });
  });

  app.delete('/api/records/albums/:id', requireAuth, (req, res) => {
    const alb = state.albums[req.params.id];
    if (!alb) return res.status(404).json({ error: 'Album not found.' });
    if (alb.ownerUid !== req.user.uid) return res.status(403).json({ error: 'Not authorized.' });
    delete state.albums[req.params.id];
    saveState();
    res.json({ ok: true });
  });

  // Music Competitions
  app.get('/api/records/competitions', (_req, res) => {
    res.json({ competitions: state.competitions });
  });

  app.post('/api/records/competitions/:id/enter', requireAuth, async (req, res) => {
    const comp = state.competitions.find((c) => c.id === req.params.id);
    if (!comp) return res.status(404).json({ error: 'Competition not found.' });
    const { songId, versionIndex = 1 } = req.body || {};
    const song = state.songs[songId];
    if (!song || song.ownerUid !== req.user.uid) {
      return res.status(400).json({ error: 'Select one of your own Clout Records songs to enter.' });
    }
    const ver = song.versions.find((v) => v.versionIndex === Number(versionIndex)) || song.versions[0];
    if (!ver) return res.status(400).json({ error: 'Selected song version not found.' });

    // Prevent duplicate entry of same song
    if (comp.entries.some((e) => e.songId === song.id)) {
      return res.status(409).json({ error: 'This song is already entered in this competition.' });
    }
    const actor = await resolveUserIdentity(req);
    const entry = {
      id: `cent_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      songId: song.id,
      versionIndex: ver.versionIndex,
      songTitle: song.title,
      artistUid: actor.uid,
      artistName: actor.displayName,
      artistHandle: actor.handle,
      audioUrl: ver.mixMp3Url,
      coverArtDataUrl: ver.coverArtDataUrl,
      votes: 0,
      voterUids: [],
      submittedAt: new Date().toISOString(),
    };
    comp.entries.unshift(entry);
    song.visibility = 'published';
    song.publishedVersionIndex = ver.versionIndex;
    saveState();
    res.status(201).json({ entry, competition: comp });
  });

  app.post('/api/records/competitions/:id/vote', requireAuth, (req, res) => {
    const comp = state.competitions.find((c) => c.id === req.params.id);
    if (!comp) return res.status(404).json({ error: 'Competition not found.' });
    const entry = comp.entries.find((e) => e.id === req.body?.entryId);
    if (!entry) return res.status(404).json({ error: 'Competition entry not found.' });
    if (entry.voterUids.includes(req.user.uid)) {
      return res.status(409).json({ error: 'You already voted for this entry.' });
    }
    entry.voterUids.push(req.user.uid);
    entry.votes += 1;
    saveState();
    res.json({ entry, competition: comp });
  });

  // Artist Collaborations
  app.get('/api/records/collaborations', (_req, res) => {
    res.json({ collaborations: state.collaborations });
  });

  app.post('/api/records/collaborations', requireAuth, async (req, res) => {
    const { title, genre = 'Melodic rap', bpm = 138, musicalKey = 'C', neededRole = 'Verse Feature', notes = '', songId = '' } = req.body || {};
    const cleanTitle = String(title || '').trim().slice(0, 80);
    if (cleanTitle.length < 3) return res.status(400).json({ error: 'Enter a collaboration title.' });
    const actor = await resolveUserIdentity(req);
    const collab = {
      id: `col_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      creatorUid: actor.uid,
      creatorName: actor.displayName,
      creatorHandle: actor.handle,
      songId: String(songId || ''),
      title: cleanTitle,
      genre: VALID_GENRES.includes(genre) ? genre : 'Melodic rap',
      bpm: Math.max(60, Math.min(200, Number(bpm) || 132)),
      musicalKey: String(musicalKey || 'C').slice(0, 4),
      neededRole,
      notes: String(notes).trim().slice(0, 300),
      status: 'open',
      createdAt: new Date().toISOString(),
    };
    state.collaborations.unshift(collab);
    saveState();
    res.status(201).json({ collaboration: collab });
  });

  app.patch('/api/records/collaborations/:id', requireAuth, async (req, res) => {
    const collab = state.collaborations.find((c) => c.id === req.params.id);
    if (!collab) return res.status(404).json({ error: 'Collaboration not found.' });
    const action = req.body?.action;
    const actor = await resolveUserIdentity(req);
    if (action === 'accept' && collab.status === 'open') {
      if (collab.creatorUid === actor.uid) {
        return res.status(400).json({ error: 'You cannot accept your own open collab.' });
      }
      collab.status = 'accepted';
      collab.collaboratorUid = actor.uid;
      collab.collaboratorName = actor.displayName;
      collab.collaboratorHandle = actor.handle;
      saveState();
      void createNotification(collab.creatorUid, 'collab', `${actor.displayName} accepted your Clout Records collab "${collab.title}"!`, actor.displayName).catch(() => {});
      return res.json({ collaboration: collab });
    }
    if (action === 'complete' && (collab.creatorUid === actor.uid || collab.collaboratorUid === actor.uid)) {
      collab.status = 'completed';
      saveState();
      return res.json({ collaboration: collab });
    }
    return res.status(400).json({ error: 'Invalid collaboration action.' });
  });

  // Virtual Concerts inside Clout City
  app.get('/api/records/concerts', (_req, res) => {
    res.json({ concerts: state.concerts });
  });

  app.post('/api/records/concerts', requireAuth, async (req, res) => {
    const { title, venue = 'Clout Records Main Stage', songId, versionIndex = 1, goLiveNow = true } = req.body || {};
    const song = state.songs[songId];
    if (!song || song.ownerUid !== req.user.uid) {
      return res.status(400).json({ error: 'Choose one of your mastered Clout Records songs to perform on stage.' });
    }
    const ver = song.versions.find((v) => v.versionIndex === Number(versionIndex)) || song.versions[0];
    if (!ver) return res.status(400).json({ error: 'Song version unavailable.' });
    const actor = await resolveUserIdentity(req);
    const concert = {
      id: `conc_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      hostUid: actor.uid,
      hostName: actor.displayName,
      hostHandle: actor.handle,
      title: String(title || `${actor.displayName} Live Set`).trim().slice(0, 80),
      venue,
      genre: song.genre,
      featuredSongId: song.id,
      featuredSongTitle: song.title,
      featuredAudioUrl: ver.mixMp3Url,
      featuredCoverUrl: ver.coverArtDataUrl,
      status: goLiveNow ? 'live' : 'scheduled',
      startsAt: new Date().toISOString(),
      attendeeUids: [actor.uid],
      hypeCount: 1,
      createdAt: new Date().toISOString(),
    };
    state.concerts.unshift(concert);
    song.visibility = 'published';
    song.publishedVersionIndex = ver.versionIndex;
    saveState();
    res.status(201).json({ concert });
  });

  app.post('/api/records/concerts/:id/join', requireAuth, (req, res) => {
    const c = state.concerts.find((x) => x.id === req.params.id);
    if (!c) return res.status(404).json({ error: 'Concert not found.' });
    if (!c.attendeeUids.includes(req.user.uid)) {
      c.attendeeUids.push(req.user.uid);
      saveState();
    }
    res.json({ concert: c });
  });

  app.post('/api/records/concerts/:id/hype', requireAuth, (req, res) => {
    const c = state.concerts.find((x) => x.id === req.params.id);
    if (!c) return res.status(404).json({ error: 'Concert not found.' });
    c.hypeCount = (c.hypeCount || 0) + 1;
    saveState();
    res.json({ concert: c });
  });

  app.patch('/api/records/concerts/:id', requireAuth, (req, res) => {
    const c = state.concerts.find((x) => x.id === req.params.id);
    if (!c) return res.status(404).json({ error: 'Concert not found.' });
    if (c.hostUid !== req.user.uid) return res.status(403).json({ error: 'Only the performing artist can end this concert.' });
    if (['live', 'scheduled', 'ended'].includes(req.body?.status)) {
      c.status = req.body.status;
      saveState();
    }
    res.json({ concert: c });
  });
}
