import { auth } from '../firebase';
import {
  deleteSupabaseStorageObject,
  getPublicStorageUrl,
  SUPABASE_ANON_KEY,
  SUPABASE_DIRECT_MAX_BYTES,
  SUPABASE_URL,
  uploadPosterToSupabase,
  VIDEO_BUCKET,
} from '../supabase';
import { VideoMetadata } from './videoProcess';

export type UploadPhase =
  | 'idle'
  | 'initializing'
  | 'uploading'
  | 'processing'
  | 'ready'
  | 'error'
  | 'cancelled';

export interface UploadProgressState {
  phase: UploadPhase;
  uploadId: string | null;
  uploadedBytes: number;
  totalBytes: number;
  uploadPct: number; // Real byte-level progress 0-100
  processingPct: number;
  currentChunk: number;
  totalChunks: number;
  statusText: string;
  error: string | null;
  videoUrl?: string;
  storagePath?: string;
  posterUrl?: string;
  finalBytes?: number;
  durationSec?: number;
  mimeType?: 'video/mp4' | 'video/quicktime';
  transcoded?: boolean;
}

const TUS_CHUNK_SIZE = 6 * 1024 * 1024; // 6 MB exact Supabase TUS resumable chunk size
const CHUNK_TIMEOUT_MS = 45_000;
const MAX_RETRIES = 3;

function encodeBase64Utf8(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function randomId(): string {
  const bytes = new Uint8Array(10);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new DOMException('Aborted', 'AbortError'));
    const t = window.setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(t);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Best-effort non-blocking 2-second thumbnail extractor (never freezes or blocks upload!).
 */
async function tryCapturePosterBlob(file: File): Promise<Blob | null> {
  const url = URL.createObjectURL(file);
  try {
    const v = document.createElement('video');
    v.preload = 'metadata';
    v.muted = true;
    v.playsInline = true;
    v.setAttribute('playsinline', 'true');
    v.src = url;

    const ok = await new Promise<boolean>((resolve) => {
      const timer = window.setTimeout(() => resolve(false), 2000);
      v.onloadeddata = () => {
        window.clearTimeout(timer);
        resolve(true);
      };
      v.onerror = () => {
        window.clearTimeout(timer);
        resolve(false);
      };
      v.load();
    });
    if (!ok || !v.videoWidth || !v.videoHeight) return null;

    const scale = Math.min(1, 540 / Math.max(v.videoWidth, v.videoHeight));
    const c = document.createElement('canvas');
    c.width = Math.max(2, Math.round(v.videoWidth * scale));
    c.height = Math.max(2, Math.round(v.videoHeight * scale));
    const ctx = c.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(v, 0, 0, c.width, c.height);
    return await new Promise<Blob | null>((resolve) => c.toBlob((b) => resolve(b), 'image/jpeg', 0.72));
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function sendXhrPatch(
  url: string,
  headers: Record<string, string>,
  blob: Blob,
  signal: AbortSignal,
  onProgress: (loaded: number) => void
): Promise<{ nextOffset: number }> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new DOMException('Cancelled', 'AbortError'));
    const xhr = new XMLHttpRequest();
    xhr.open('PATCH', url, true);
    xhr.timeout = CHUNK_TIMEOUT_MS;
    for (const [k, v] of Object.entries(headers)) {
      xhr.setRequestHeader(k, v);
    }

    const onAbort = () => {
      xhr.abort();
      reject(new DOMException('Cancelled', 'AbortError'));
    };
    signal.addEventListener('abort', onAbort, { once: true });

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable) onProgress(Math.min(blob.size, ev.loaded));
    };

    xhr.onload = () => {
      signal.removeEventListener('abort', onAbort);
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(blob.size);
        const offsetHdr = xhr.getResponseHeader('Upload-Offset') || xhr.getResponseHeader('upload-offset');
        resolve({ nextOffset: offsetHdr ? Number.parseInt(offsetHdr, 10) : -1 });
      } else {
        const err = new Error(xhr.responseText || `Direct storage upload failed (HTTP ${xhr.status})`) as Error & {
          status?: number;
        };
        err.status = xhr.status;
        reject(err);
      }
    };

    xhr.onerror = () => {
      signal.removeEventListener('abort', onAbort);
      reject(new Error('Network interrupted during direct-to-storage upload.'));
    };

    xhr.ontimeout = () => {
      signal.removeEventListener('abort', onAbort);
      reject(new Error('Upload chunk timed out. Retrying...'));
    };

    xhr.send(blob);
  });
}

function sendXhrPut(
  url: string,
  headers: Record<string, string>,
  blob: Blob,
  signal: AbortSignal,
  onProgress: (loaded: number) => void
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new DOMException('Cancelled', 'AbortError'));
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url, true);
    xhr.timeout = CHUNK_TIMEOUT_MS;
    for (const [k, v] of Object.entries(headers)) {
      xhr.setRequestHeader(k, v);
    }

    const onAbort = () => {
      xhr.abort();
      reject(new DOMException('Cancelled', 'AbortError'));
    };
    signal.addEventListener('abort', onAbort, { once: true });

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable) onProgress(Math.min(blob.size, ev.loaded));
    };

    xhr.onload = () => {
      signal.removeEventListener('abort', onAbort);
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(blob.size);
        resolve();
      } else {
        const err = new Error(xhr.responseText || `Upload failed (HTTP ${xhr.status})`) as Error & { status?: number };
        err.status = xhr.status;
        reject(err);
      }
    };

    xhr.onerror = () => {
      signal.removeEventListener('abort', onAbort);
      reject(new Error('Network interrupted while uploading.'));
    };

    xhr.ontimeout = () => {
      signal.removeEventListener('abort', onAbort);
      reject(new Error('Upload timed out. Retrying...'));
    };

    xhr.send(blob);
  });
}

export class ResumableVideoUploader {
  private abortController: AbortController | null = null;
  private uploadId: string | null = null;
  private tusLocationUrl: string | null = null;
  private objectPath: string | null = null;
  private posterPath: string | null = null;

  public getUploadId(): string | null {
    return this.uploadId;
  }

  public async cancel(): Promise<void> {
    if (this.abortController) {
      this.abortController.abort();
      this.abortController = null;
    }
    const tusUrl = this.tusLocationUrl;
    const objPath = this.objectPath;
    const pPath = this.posterPath;
    this.tusLocationUrl = null;
    this.objectPath = null;
    this.posterPath = null;
    this.uploadId = null;

    if (tusUrl && auth.currentUser) {
      const token = await auth.currentUser.getIdToken().catch(() => '');
      if (token) {
        fetch(tusUrl, {
          method: 'DELETE',
          headers: {
            apikey: SUPABASE_ANON_KEY,
            Authorization: `Bearer ${token}`,
            'Tus-Resumable': '1.0.0',
          },
        }).catch(() => {});
      }
    }
    if (objPath) void deleteSupabaseStorageObject(objPath);
    if (pPath) void deleteSupabaseStorageObject(pPath);
  }

  /**
   * Direct-to-Supabase Storage TUS 1.0.0 Resumable Upload for files <= 49 MB.
   * For oversized 49–100 MB 4K/3-minute videos, automatically compresses on our Cloud Run FFmpeg worker
   * to crisp 720p H.264/AAC MP4 first and then uploads directly to Supabase Storage!
   */
  public async startOrResume(
    file: File,
    meta: VideoMetadata,
    onUpdate: (state: UploadProgressState) => void,
    resume = false
  ): Promise<UploadProgressState> {
    this.abortController = new AbortController();
    const signal = this.abortController.signal;

    const emit = (partial: Partial<UploadProgressState>): UploadProgressState => {
      const next: UploadProgressState = {
        phase: 'uploading',
        uploadId: this.uploadId,
        uploadedBytes: 0,
        totalBytes: file.size,
        uploadPct: 0,
        processingPct: 0,
        currentChunk: 1,
        totalChunks: Math.max(1, Math.ceil(file.size / TUS_CHUNK_SIZE)),
        statusText: '',
        error: null,
        ...partial,
      };
      onUpdate(next);
      return next;
    };

    try {
      if (!auth.currentUser) {
        throw new Error('Please sign in with Google to upload your video.');
      }
      const uid = auth.currentUser.uid;
      if (!resume || !this.uploadId) {
        this.uploadId = randomId();
      }
      const uploadId = this.uploadId;

      let fileToUpload: Blob = file;
      let uploadMime: 'video/mp4' | 'video/quicktime' = meta.mimeType;
      let uploadExt: 'mp4' | 'mov' = meta.extension;
      let finalDuration = meta.durationSec || 15;
      let transcoded = false;
      let serverPosterUrl = '';

      // If raw video is 49–100 MB (exceeds Supabase Free Tier 50 MB direct cap),
      // compress to fast-start 720p H.264 MP4 on Cloud Run FFmpeg worker (~8–14 MB) first!
      if (file.size > SUPABASE_DIRECT_MAX_BYTES) {
        emit({
          phase: 'uploading',
          statusText: `Large video (${(file.size / (1024 * 1024)).toFixed(1)} MB) — streaming to optimizer...`,
        });
        const compressed = await this.compressLargeVideoOnBackend(file, meta, signal, emit);
        fileToUpload = compressed.blob;
        uploadMime = 'video/mp4';
        uploadExt = 'mp4';
        finalDuration = compressed.durationSec || finalDuration;
        transcoded = true;
        if (compressed.posterBlob) {
          this.posterPath = `${uid}/${uploadId}_poster.jpg`;
          serverPosterUrl = await uploadPosterToSupabase(this.posterPath, compressed.posterBlob).catch(() => '');
        }
      }

      const objectPath = `${uid}/${uploadId}.${uploadExt}`;
      this.objectPath = objectPath;

      // Best-effort non-blocking thumbnail capture in parallel (2s cap, never stalls upload!)
      const posterPromise = serverPosterUrl
        ? Promise.resolve(serverPosterUrl)
        : tryCapturePosterBlob(file).then(async (blob) => {
            if (!blob) return '';
            this.posterPath = `${uid}/${uploadId}_poster.jpg`;
            return uploadPosterToSupabase(this.posterPath, blob).catch(() => '');
          });

      const totalBytes = fileToUpload.size;
      const totalChunks = Math.max(1, Math.ceil(totalBytes / TUS_CHUNK_SIZE));
      let offset = 0;

      // Step 1: Create or resume TUS resumable upload directly on Supabase Storage
      if (resume && this.tusLocationUrl) {
        emit({ phase: 'initializing', totalBytes, totalChunks, statusText: 'Checking resumable upload offset...' });
        const token = await auth.currentUser.getIdToken();
        const headRes = await fetch(this.tusLocationUrl, {
          method: 'HEAD',
          signal,
          headers: {
            apikey: SUPABASE_ANON_KEY,
            Authorization: `Bearer ${token}`,
            'Tus-Resumable': '1.0.0',
          },
        });
        if (headRes.ok) {
          const srvOffset = Number.parseInt(headRes.headers.get('upload-offset') || '0', 10);
          if (Number.isFinite(srvOffset) && srvOffset >= 0 && srvOffset <= totalBytes) {
            offset = srvOffset;
          }
        } else {
          this.tusLocationUrl = null;
        }
      }

      if (!this.tusLocationUrl) {
        emit({ phase: 'initializing', totalBytes, totalChunks, statusText: 'Connecting directly to cloud storage...' });
        const token = await auth.currentUser.getIdToken();
        const metadataHeader = [
          `bucketName ${encodeBase64Utf8(VIDEO_BUCKET)}`,
          `objectName ${encodeBase64Utf8(objectPath)}`,
          `contentType ${encodeBase64Utf8(uploadMime)}`,
          `cacheControl ${encodeBase64Utf8('31536000')}`,
        ].join(',');

        const createRes = await fetch(`${SUPABASE_URL}/storage/v1/upload/resumable`, {
          method: 'POST',
          signal,
          headers: {
            apikey: SUPABASE_ANON_KEY,
            Authorization: `Bearer ${token}`,
            'Tus-Resumable': '1.0.0',
            'Upload-Length': String(totalBytes),
            'Upload-Metadata': metadataHeader,
            'x-upsert': 'true',
          },
        });

        if (!createRes.ok) {
          const errText = await createRes.text().catch(() => '');
          if (createRes.status === 401 || createRes.status === 403) {
            throw new Error(
              'Storage authorization failed. Make sure Firebase Third-Party Auth (striped-broker-r4flp) and the Supabase SQL policies are enabled.'
            );
          }
          throw new Error(errText || `Could not start direct storage upload (HTTP ${createRes.status}).`);
        }

        const loc = createRes.headers.get('location') || createRes.headers.get('Location');
        if (!loc) {
          throw new Error('Cloud storage did not return a resumable upload location.');
        }
        this.tusLocationUrl = loc.startsWith('http') ? loc : `${SUPABASE_URL}${loc}`;
      }

      // Step 2: Stream 6 MB resumable chunks directly to Supabase Storage with real XHR progress + auto-retries
      let chunkIdx = Math.floor(offset / TUS_CHUNK_SIZE);
      while (offset < totalBytes) {
        if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
        const end = Math.min(totalBytes, offset + TUS_CHUNK_SIZE);
        const slice = fileToUpload.slice(offset, end);
        chunkIdx += 1;

        let chunkOk = false;
        let lastErr: Error | null = null;

        for (let attempt = 1; attempt <= MAX_RETRIES && !chunkOk; attempt++) {
          if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
          try {
            const token = await auth.currentUser.getIdToken();
            const res = await sendXhrPatch(
              this.tusLocationUrl!,
              {
                apikey: SUPABASE_ANON_KEY,
                Authorization: `Bearer ${token}`,
                'Tus-Resumable': '1.0.0',
                'Upload-Offset': String(offset),
                'Content-Type': 'application/offset+octet-stream',
              },
              slice,
              signal,
              (loadedInSlice) => {
                const sent = Math.min(totalBytes, offset + loadedInSlice);
                const pct = Math.min(99, Math.round((sent / Math.max(1, totalBytes)) * 100));
                emit({
                  phase: 'uploading',
                  uploadedBytes: sent,
                  totalBytes,
                  uploadPct: pct,
                  currentChunk: Math.min(totalChunks, chunkIdx),
                  totalChunks,
                  statusText: `Uploading directly to cloud (${(sent / (1024 * 1024)).toFixed(1)} / ${(totalBytes / (1024 * 1024)).toFixed(1)} MB)`,
                });
              }
            );
            offset = res.nextOffset >= offset ? res.nextOffset : end;
            chunkOk = true;
          } catch (err: unknown) {
            if (err instanceof DOMException && err.name === 'AbortError') throw err;
            const e = err instanceof Error ? err : new Error('Upload interrupted');
            const status = (err as { status?: number })?.status;
            if (status && status >= 400 && status < 500 && status !== 408 && status !== 409 && status !== 429) {
              throw e;
            }
            lastErr = e;
            if (attempt < MAX_RETRIES) {
              // On 409 conflict or network drop, sync exact offset from server before retry
              try {
                const token = await auth.currentUser.getIdToken();
                const headRes = await fetch(this.tusLocationUrl!, {
                  method: 'HEAD',
                  signal,
                  headers: {
                    apikey: SUPABASE_ANON_KEY,
                    Authorization: `Bearer ${token}`,
                    'Tus-Resumable': '1.0.0',
                  },
                });
                if (headRes.ok) {
                  const srvOffset = Number.parseInt(headRes.headers.get('upload-offset') || '', 10);
                  if (Number.isFinite(srvOffset) && srvOffset >= 0) offset = srvOffset;
                }
              } catch {
                // ignore offset sync failure
              }
              emit({
                phase: 'uploading',
                uploadedBytes: offset,
                totalBytes,
                uploadPct: Math.round((offset / Math.max(1, totalBytes)) * 100),
                currentChunk: Math.min(totalChunks, chunkIdx),
                totalChunks,
                statusText: `Connection blip — auto-retrying (${attempt}/${MAX_RETRIES})...`,
              });
              await sleep(attempt * 1500, signal);
            }
          }
        }

        if (!chunkOk) {
          throw lastErr || new Error('Direct storage upload paused. Tap Resume Upload to continue from where you left off.');
        }
      }

      const posterUrl = await posterPromise;
      const publicUrl = getPublicStorageUrl(objectPath);

      return emit({
        phase: 'ready',
        uploadedBytes: totalBytes,
        totalBytes,
        uploadPct: 100,
        processingPct: 100,
        currentChunk: totalChunks,
        totalChunks,
        videoUrl: publicUrl,
        storagePath: objectPath,
        posterUrl,
        finalBytes: totalBytes,
        durationSec: finalDuration,
        mimeType: uploadMime,
        transcoded,
        statusText: `Uploaded 100% (${(totalBytes / (1024 * 1024)).toFixed(1)} MB) — ready to publish!`,
      });
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return emit({ phase: 'cancelled', statusText: 'Upload cancelled.', error: null });
      }
      const message = err instanceof Error ? err.message : 'Upload failed.';
      return emit({ phase: 'error', error: message, statusText: 'Upload paused due to an error.' });
    }
  }

  private async compressLargeVideoOnBackend(
    file: File,
    meta: VideoMetadata,
    signal: AbortSignal,
    emit: (partial: Partial<UploadProgressState>) => UploadProgressState
  ): Promise<{ blob: Blob; durationSec: number; posterBlob: Blob | null }> {
    const token = await auth.currentUser!.getIdToken();
    const initRes = await fetch('/api/uploads/video/init', {
      method: 'POST',
      signal,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mimeType: meta.mimeType,
        extension: meta.extension,
        totalBytes: file.size,
        durationSec: meta.durationSec,
      }),
    });
    const initData = await initRes.json();
    if (!initRes.ok) throw new Error(initData?.error || 'Could not start compression session.');

    const { uploadId, chunkSize, chunkCount } = initData as {
      uploadId: string;
      chunkSize: number;
      chunkCount: number;
    };

    for (let i = 0; i < chunkCount; i++) {
      const start = i * chunkSize;
      const slice = file.slice(start, Math.min(file.size, start + chunkSize));
      const freshToken = await auth.currentUser!.getIdToken();
      await sendXhrPut(
        `/api/uploads/video/${uploadId}/chunk/${i}`,
        { Authorization: `Bearer ${freshToken}`, 'Content-Type': 'application/octet-stream' },
        slice,
        signal,
        (loaded) => {
          const sent = start + loaded;
          const pct = Math.min(50, Math.round((sent / file.size) * 50));
          emit({
            phase: 'uploading',
            uploadedBytes: sent,
            totalBytes: file.size,
            uploadPct: pct,
            currentChunk: i + 1,
            totalChunks: chunkCount,
            statusText: `Preparing large video (${Math.round((sent / file.size) * 100)}%)...`,
          });
        }
      );
    }

    emit({ phase: 'processing', uploadPct: 50, processingPct: 55, statusText: 'Compressing to crisp 720p H.264 MP4...' });
    const compToken = await auth.currentUser!.getIdToken();
    const compRes = await fetch(`/api/uploads/video/${uploadId}/compress-only`, {
      method: 'POST',
      signal,
      headers: { Authorization: `Bearer ${compToken}` },
    });
    if (!compRes.ok) {
      const errData = await compRes.json().catch(() => ({}));
      throw new Error((errData as { error?: string })?.error || 'Backend compression failed.');
    }
    const durationSec = Number(compRes.headers.get('x-video-duration') || meta.durationSec || 15);
    const blob = await compRes.blob();
    return { blob, durationSec, posterBlob: null };
  }
}
