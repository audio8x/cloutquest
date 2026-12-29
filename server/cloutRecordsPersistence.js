/**
 * Clout City Records — Non-Blocking Persistent Storage Layer (Firestore + Local Disk Cache)
 * =========================================================================================
 * Ensures server restarts, Cloud Run scale-to-zero, or redeployments preserve progress
 * WITHOUT EVER freezing the generation/mastering pipeline:
 *   - Every Firestore read/write is bounded by a strict timeout (default 4.5s)
 *   - Automatic circuit-breaker pauses writes for 60s if Firestore free-tier daily quota
 *     (RESOURCE_EXHAUSTED) or transient gRPC stalls occur — local disk cache continues at 100% speed!
 *   - Binary audio blobs (synthesized vocal stems + mastered MP3/FLAC) are mirrored asynchronously
 *     so they NEVER block mastering at 32% or delay Song 1 playback/download!
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const CHUNK_BYTES = 700 * 1024; // 700 KB binary chunks (under Firestore's 1 MiB doc limit)
const MAX_BLOB_BYTES = 28 * 1024 * 1024;
const FIRESTORE_OP_TIMEOUT_MS = 4500;

const COL_SONGS = 'cloutRecordsSongs';
const COL_JOBS = 'cloutRecordsJobs';
const COL_META = 'cloutRecordsMeta';
const COL_BLOBS = 'cloutRecordsBlobs';
const COL_BLOB_CHUNKS = 'cloutRecordsBlobChunks';

function makeBlobId(songId, relPath) {
  const cleanSong = String(songId || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
  const cleanRel = String(relPath || '')
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .replace(/[^a-zA-Z0-9_.-]/g, '_');
  const hash = crypto.createHash('sha1').update(`${cleanSong}/${cleanRel}`).digest('hex').slice(0, 12);
  return `${cleanSong}__${cleanRel.slice(-40)}__${hash}`;
}

function sanitizeForFirestore(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export function createRecordsPersistence(db) {
  const enabled = Boolean(db && typeof db.collection === 'function');
  const inflightRestores = new Map();
  let metaSaveTimer = null;
  let pendingMetaState = null;
  let writeBackoffUntilMs = 0;

  // Serialized background queue for async blob mirroring (never blocks critical path!)
  let bgBlobQueue = Promise.resolve();

  function isWriteBackedOff() {
    return Date.now() < writeBackoffUntilMs;
  }

  function handleWriteError(label, err) {
    const msg = String(err?.message || err || '');
    if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('Quota') || msg.includes('timed out')) {
      writeBackoffUntilMs = Date.now() + 60_000;
    }
    console.warn(`[cloutRecordsPersistence] ${label} warning:`, msg.slice(0, 220));
  }

  async function safeSet(colName, docId, payload, label) {
    if (!enabled || isWriteBackedOff()) return false;
    try {
      await withTimeout(db.collection(colName).doc(docId).set(payload), FIRESTORE_OP_TIMEOUT_MS, label);
      return true;
    } catch (err) {
      handleWriteError(label, err);
      return false;
    }
  }

  async function persistSong(song) {
    if (!enabled || !song?.id) return;
    await safeSet(COL_SONGS, song.id, sanitizeForFirestore(song), `persistSong(${song.id})`);
  }

  async function deleteSong(songId) {
    if (!enabled || !songId) return;
    try {
      await withTimeout(db.collection(COL_SONGS).doc(songId).delete(), FIRESTORE_OP_TIMEOUT_MS, `deleteSong(${songId})`);
      await deleteSongBlobs(songId);
    } catch (err) {
      handleWriteError(`deleteSong(${songId})`, err);
    }
  }

  async function persistJob(jobRecord) {
    if (!enabled || !jobRecord?.jobId) return;
    const { cancelRequested: _c, song: _s, ...persistable } = jobRecord;
    await safeSet(COL_JOBS, jobRecord.jobId, sanitizeForFirestore(persistable), `persistJob(${jobRecord.jobId})`);
  }

  function schedulePersistMeta(state) {
    if (!enabled || !state || isWriteBackedOff()) return;
    pendingMetaState = state;
    if (metaSaveTimer) return;
    metaSaveTimer = setTimeout(async () => {
      metaSaveTimer = null;
      const st = pendingMetaState;
      pendingMetaState = null;
      if (!st || isWriteBackedOff()) return;
      await Promise.all([
        safeSet(COL_META, 'wallets', sanitizeForFirestore({ wallets: st.wallets || {}, updatedAt: new Date().toISOString() }), 'persistMeta(wallets)'),
        safeSet(COL_META, 'voiceProfiles', sanitizeForFirestore({ voiceProfiles: st.voiceProfiles || {}, updatedAt: new Date().toISOString() }), 'persistMeta(voiceProfiles)'),
        safeSet(
          COL_META,
          'social',
          sanitizeForFirestore({
            likes: st.likes || {},
            comments: (st.comments || []).slice(0, 500),
            albums: st.albums || {},
            collaborations: (st.collaborations || []).slice(0, 200),
            concerts: (st.concerts || []).slice(0, 100),
            competitions: st.competitions || [],
            updatedAt: new Date().toISOString(),
          }),
          'persistMeta(social)'
        ),
      ]);
    }, 500);
  }

  /**
   * Persist an audio file into Firestore chunks with strict per-chunk timeout (4.5s) and circuit-breaker.
   * Never hangs the process even if Firestore hits quota or transient network latency.
   */
  async function persistAudioBlob(songId, relPath, localFilePath, options = {}) {
    if (!enabled || isWriteBackedOff() || !songId || !relPath || !localFilePath) {
      return false;
    }
    const {
      contentType = 'application/octet-stream',
      compressedAsFlac = false,
      actualFilePath = localFilePath,
    } = options;

    if (!fs.existsSync(actualFilePath)) return false;
    const stat = fs.statSync(actualFilePath);
    if (stat.size < 256 || stat.size > MAX_BLOB_BYTES) return false;

    const blobId = makeBlobId(songId, relPath);
    const chunkCount = Math.ceil(stat.size / CHUNK_BYTES);
    const fd = fs.openSync(actualFilePath, 'r');
    try {
      for (let i = 0; i < chunkCount; i++) {
        if (isWriteBackedOff()) return false;
        const offset = i * CHUNK_BYTES;
        const len = Math.min(CHUNK_BYTES, stat.size - offset);
        const buf = Buffer.allocUnsafe(len);
        fs.readSync(fd, buf, 0, len, offset);
        const ok = await safeSet(
          COL_BLOB_CHUNKS,
          `${blobId}_${i}`,
          { blobId, songId, index: i, byteLength: len, data: buf },
          `persistBlobChunk(${relPath}#${i})`
        );
        if (!ok) return false;
      }
      return await safeSet(
        COL_BLOBS,
        blobId,
        {
          blobId,
          songId,
          relPath,
          sizeBytes: stat.size,
          chunkCount,
          contentType,
          compressedAsFlac: Boolean(compressedAsFlac),
          updatedAt: new Date().toISOString(),
        },
        `persistBlobMeta(${relPath})`
      );
    } catch (err) {
      handleWriteError(`persistAudioBlob(${relPath})`, err);
      return false;
    } finally {
      fs.closeSync(fd);
    }
  }

  /**
   * Enqueue a non-blocking background persistence task (used for mirroring stems & completed masters
   * to Firestore without EVER stalling FFmpeg mastering or Song 1 delivery!).
   */
  function enqueueBackgroundPersist(taskFn) {
    if (!enabled) return;
    bgBlobQueue = bgBlobQueue
      .catch(() => {})
      .then(async () => {
        if (isWriteBackedOff()) return;
        await taskFn();
      })
      .catch((err) => {
        console.warn('[cloutRecordsPersistence] background persist warning:', err?.message || err);
      });
  }

  /**
   * Restore a persisted audio file from Firestore to local disk cache if missing.
   */
  async function restoreAudioBlob(songId, relPath, destLocalPath, decodeFlacToWav = null) {
    if (fs.existsSync(destLocalPath) && fs.statSync(destLocalPath).size >= 256) {
      return true;
    }
    if (!enabled) return false;

    const blobId = makeBlobId(songId, relPath);
    const existingTask = inflightRestores.get(blobId);
    if (existingTask) return existingTask;

    const task = (async () => {
      try {
        const metaSnap = await withTimeout(
          db.collection(COL_BLOBS).doc(blobId).get(),
          FIRESTORE_OP_TIMEOUT_MS,
          `restoreBlobMeta(${relPath})`
        );
        if (!metaSnap.exists) return false;
        const meta = metaSnap.data() || {};
        const chunkCount = Number(meta.chunkCount || 0);
        if (chunkCount <= 0) return false;

        fs.mkdirSync(path.dirname(destLocalPath), { recursive: true });
        const needsFlacDecode = Boolean(meta.compressedAsFlac) && destLocalPath.toLowerCase().endsWith('.wav');
        const tmpOutPath = needsFlacDecode
          ? `${destLocalPath}.restore_${crypto.randomBytes(3).toString('hex')}.flac`
          : `${destLocalPath}.restore_${crypto.randomBytes(3).toString('hex')}.tmp`;

        const fd = fs.openSync(tmpOutPath, 'w');
        try {
          for (let i = 0; i < chunkCount; i++) {
            const cSnap = await withTimeout(
              db.collection(COL_BLOB_CHUNKS).doc(`${blobId}_${i}`).get(),
              FIRESTORE_OP_TIMEOUT_MS,
              `restoreBlobChunk(${relPath}#${i})`
            );
            if (!cSnap.exists) {
              throw new Error(`Missing blob chunk ${i}/${chunkCount} for ${relPath}`);
            }
            const raw = cSnap.data()?.data;
            const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
            fs.writeSync(fd, buf);
          }
        } finally {
          fs.closeSync(fd);
        }

        if (needsFlacDecode) {
          if (typeof decodeFlacToWav !== 'function') {
            fs.rmSync(tmpOutPath, { force: true });
            return false;
          }
          try {
            await decodeFlacToWav(tmpOutPath, destLocalPath);
          } finally {
            fs.rmSync(tmpOutPath, { force: true });
          }
        } else {
          fs.renameSync(tmpOutPath, destLocalPath);
        }

        return fs.existsSync(destLocalPath) && fs.statSync(destLocalPath).size >= 256;
      } catch (err) {
        console.warn(`[cloutRecordsPersistence] restoreAudioBlob(${songId}/${relPath}) warning:`, err?.message || err);
        return false;
      } finally {
        inflightRestores.delete(blobId);
      }
    })();

    inflightRestores.set(blobId, task);
    return task;
  }

  async function deleteSongBlobs(songId) {
    if (!enabled || !songId) return;
    try {
      const blobsSnap = await withTimeout(
        db.collection(COL_BLOBS).where('songId', '==', songId).get(),
        FIRESTORE_OP_TIMEOUT_MS,
        `listSongBlobs(${songId})`
      );
      for (const doc of blobsSnap.docs) {
        const d = doc.data() || {};
        const chunkCount = Number(d.chunkCount || 0);
        for (let i = 0; i < chunkCount; i++) {
          await withTimeout(db.collection(COL_BLOB_CHUNKS).doc(`${doc.id}_${i}`).delete(), 3000, 'delChunk').catch(() => {});
        }
        await withTimeout(doc.ref.delete(), 3000, 'delBlob').catch(() => {});
      }
    } catch (err) {
      console.warn(`[cloutRecordsPersistence] deleteSongBlobs(${songId}) warning:`, err?.message || err);
    }
  }

  async function hydrateFromFirestore(state, jobsMap) {
    if (!enabled) return { loadedSongs: 0, loadedJobs: 0 };
    let loadedSongs = 0;
    let loadedJobs = 0;
    try {
      const [walletsSnap, vpSnap, socialSnap, songsSnap, jobsSnap] = await Promise.all([
        withTimeout(db.collection(COL_META).doc('wallets').get(), FIRESTORE_OP_TIMEOUT_MS, 'hydrate(wallets)').catch(() => null),
        withTimeout(db.collection(COL_META).doc('voiceProfiles').get(), FIRESTORE_OP_TIMEOUT_MS, 'hydrate(vp)').catch(() => null),
        withTimeout(db.collection(COL_META).doc('social').get(), FIRESTORE_OP_TIMEOUT_MS, 'hydrate(social)').catch(() => null),
        withTimeout(db.collection(COL_SONGS).limit(200).get(), FIRESTORE_OP_TIMEOUT_MS, 'hydrate(songs)').catch(() => null),
        withTimeout(db.collection(COL_JOBS).limit(60).get(), FIRESTORE_OP_TIMEOUT_MS, 'hydrate(jobs)').catch(() => null),
      ]);

      if (walletsSnap?.exists) {
        const d = walletsSnap.data() || {};
        if (d.wallets && typeof d.wallets === 'object') state.wallets = { ...d.wallets, ...state.wallets };
      }
      if (vpSnap?.exists) {
        const d = vpSnap.data() || {};
        if (d.voiceProfiles && typeof d.voiceProfiles === 'object') state.voiceProfiles = { ...d.voiceProfiles, ...state.voiceProfiles };
      }
      if (socialSnap?.exists) {
        const d = socialSnap.data() || {};
        if (d.likes && typeof d.likes === 'object') state.likes = { ...d.likes, ...state.likes };
        if (Array.isArray(d.comments) && d.comments.length > (state.comments?.length || 0)) state.comments = d.comments;
        if (d.albums && typeof d.albums === 'object') state.albums = { ...d.albums, ...state.albums };
        if (Array.isArray(d.collaborations) && d.collaborations.length > (state.collaborations?.length || 0)) {
          state.collaborations = d.collaborations;
        }
        if (Array.isArray(d.concerts) && d.concerts.length > (state.concerts?.length || 0)) state.concerts = d.concerts;
        if (Array.isArray(d.competitions) && d.competitions.length > 0) state.competitions = d.competitions;
      }

      if (songsSnap && !songsSnap.empty) {
        for (const doc of songsSnap.docs) {
          const song = doc.data();
          if (song?.id && !state.songs[song.id]) {
            state.songs[song.id] = song;
            loadedSongs += 1;
          }
        }
      }

      if (jobsSnap && !jobsSnap.empty) {
        const nowIso = new Date().toISOString();
        const docs = jobsSnap.docs
          .map((d) => d.data())
          .filter((j) => j && j.jobId)
          .sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')))
          .slice(-40);

        for (const j of docs) {
          if (jobsMap.has(j.jobId)) continue;
          if (j.status === 'queued' || j.status === 'running') {
            const hasSavedVocals = Array.isArray(j.savedVocalVersions) && j.savedVocalVersions.length > 0;
            j.status = 'failed';
            j.stage = 'failed';
            j.canRetryMastering = hasSavedVocals;
            j.canResume = Boolean(j.generationParams);
            j.error = hasSavedVocals
              ? 'Server restarted during mastering. Your synthesized AI vocal stems were saved — tap Retry Mastering to finish without regenerating vocals.'
              : 'Server restarted while this generation was in progress. Tap Resume / Retry to continue from saved progress.';
            j.message = j.error;
            j.updatedAt = nowIso;
          }
          if (j.songId && state.songs[j.songId]) {
            j.song = state.songs[j.songId];
          }
          jobsMap.set(j.jobId, j);
          loadedJobs += 1;
        }
      }

      if (loadedSongs > 0 || loadedJobs > 0) {
        console.log(`[cloutRecordsPersistence] Hydrated ${loadedSongs} song(s) & ${loadedJobs} job(s) from Firestore.`);
      }
    } catch (err) {
      console.warn('[cloutRecordsPersistence] hydrateFromFirestore warning:', err?.message || err);
    }
    return { loadedSongs, loadedJobs };
  }

  return {
    enabled,
    persistSong,
    deleteSong,
    persistJob,
    schedulePersistMeta,
    persistAudioBlob,
    enqueueBackgroundPersist,
    restoreAudioBlob,
    deleteSongBlobs,
    hydrateFromFirestore,
  };
}
