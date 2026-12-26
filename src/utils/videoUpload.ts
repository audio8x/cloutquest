import { auth } from '../firebase';
import { apiRequest } from './api';
import { UPLOAD_CHUNK_SIZE, VideoMetadata } from './videoProcess';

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
  uploadPct: number; // Real bytes-sent percentage (0-100)
  processingPct: number; // Real backend FFmpeg percentage (0-100)
  currentChunk: number;
  totalChunks: number;
  statusText: string;
  error: string | null;
  finalBytes?: number;
  durationSec?: number;
  transcoded?: boolean;
  posterDataUrl?: string;
}

const CHUNK_TIMEOUT_MS = 35_000;
const MAX_CHUNK_RETRIES = 3;

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new DOMException('Aborted', 'AbortError'));
    const timer = window.setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function uploadChunkWithXhr(
  url: string,
  token: string,
  blob: Blob,
  signal: AbortSignal,
  onLoadedBytes: (loaded: number) => void
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException('Upload cancelled', 'AbortError'));
      return;
    }

    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url, true);
    xhr.timeout = CHUNK_TIMEOUT_MS;
    xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');

    const onAbort = () => {
      xhr.abort();
      reject(new DOMException('Upload cancelled', 'AbortError'));
    };
    signal.addEventListener('abort', onAbort, { once: true });

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable) {
        onLoadedBytes(Math.min(blob.size, ev.loaded));
      }
    };

    xhr.onload = () => {
      signal.removeEventListener('abort', onAbort);
      if (xhr.status >= 200 && xhr.status < 300) {
        onLoadedBytes(blob.size);
        resolve();
      } else {
        let msg = `Chunk upload failed (HTTP ${xhr.status})`;
        try {
          const parsed = JSON.parse(xhr.responseText);
          if (parsed?.error) msg = parsed.error;
        } catch {
          // ignore
        }
        const err = new Error(msg) as Error & { status?: number };
        err.status = xhr.status;
        reject(err);
      }
    };

    xhr.onerror = () => {
      signal.removeEventListener('abort', onAbort);
      reject(new Error('Network connection interrupted while uploading video.'));
    };

    xhr.ontimeout = () => {
      signal.removeEventListener('abort', onAbort);
      reject(new Error('Upload timed out on this chunk. Retrying...'));
    };

    xhr.send(blob);
  });
}

export class ResumableVideoUploader {
  private abortController: AbortController | null = null;
  private uploadId: string | null = null;
  private chunkSize: number = UPLOAD_CHUNK_SIZE;
  private totalChunks: number = 0;

  public getUploadId(): string | null {
    return this.uploadId;
  }

  public async cancel(): Promise<void> {
    if (this.abortController) {
      this.abortController.abort();
      this.abortController = null;
    }
    const id = this.uploadId;
    this.uploadId = null;
    if (id && auth.currentUser) {
      apiRequest(`/api/uploads/video/${id}`, { method: 'DELETE' }).catch(() => {});
    }
  }

  public async startOrResume(
    file: File,
    meta: VideoMetadata,
    onUpdate: (state: UploadProgressState) => void,
    existingUploadId?: string | null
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
        currentChunk: 0,
        totalChunks: this.totalChunks,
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

      let uploadedSet = new Set<number>();

      if (existingUploadId) {
        this.uploadId = existingUploadId;
        emit({ phase: 'initializing', statusText: 'Checking resumable upload progress...' });
        const statusRes = await apiRequest<{
          status: string;
          chunkSize: number;
          chunkCount: number;
          uploadedIndices: number[];
          processingPct?: number;
          finalBytes?: number;
          durationSec?: number;
          transcoded?: boolean;
          posterDataUrl?: string;
        }>(`/api/uploads/video/${existingUploadId}/status`);

        this.chunkSize = statusRes.chunkSize || UPLOAD_CHUNK_SIZE;
        this.totalChunks = statusRes.chunkCount || Math.ceil(file.size / this.chunkSize);
        uploadedSet = new Set(statusRes.uploadedIndices || []);

        if (statusRes.status === 'ready') {
          return emit({
            phase: 'ready',
            uploadedBytes: file.size,
            uploadPct: 100,
            processingPct: 100,
            currentChunk: this.totalChunks,
            statusText: 'Video processed and ready to publish!',
            finalBytes: statusRes.finalBytes,
            durationSec: statusRes.durationSec,
            transcoded: statusRes.transcoded,
            posterDataUrl: statusRes.posterDataUrl,
          });
        }
      } else {
        emit({ phase: 'initializing', statusText: 'Starting secure resumable upload...' });
        const initRes = await apiRequest<{
          uploadId: string;
          chunkSize: number;
          chunkCount: number;
        }>('/api/uploads/video/init', {
          method: 'POST',
          body: {
            mimeType: meta.mimeType,
            extension: meta.extension,
            totalBytes: file.size,
            durationSec: meta.durationSec,
          },
        });
        this.uploadId = initRes.uploadId;
        this.chunkSize = initRes.chunkSize || UPLOAD_CHUNK_SIZE;
        this.totalChunks = initRes.chunkCount;
      }

      const uploadId = this.uploadId!;
      let completedBytes = 0;
      for (const idx of uploadedSet) {
        const start = idx * this.chunkSize;
        const end = Math.min(file.size, start + this.chunkSize);
        completedBytes += Math.max(0, end - start);
      }

      // Upload each missing chunk with real XHR upload progress + exponential backoff retries
      for (let i = 0; i < this.totalChunks; i++) {
        if (signal.aborted) throw new DOMException('Upload cancelled', 'AbortError');
        if (uploadedSet.has(i)) continue;

        const start = i * this.chunkSize;
        const end = Math.min(file.size, start + this.chunkSize);
        const slice = file.slice(start, end);

        let chunkDone = false;
        let lastErr: Error | null = null;

        for (let attempt = 1; attempt <= MAX_CHUNK_RETRIES && !chunkDone; attempt++) {
          if (signal.aborted) throw new DOMException('Upload cancelled', 'AbortError');
          try {
            const token = await auth.currentUser.getIdToken();
            await uploadChunkWithXhr(
              `/api/uploads/video/${uploadId}/chunk/${i}`,
              token,
              slice,
              signal,
              (loadedInChunk) => {
                const totalSent = Math.min(file.size, completedBytes + loadedInChunk);
                const pct = Math.min(100, Math.round((totalSent / Math.max(1, file.size)) * 100));
                emit({
                  phase: 'uploading',
                  uploadedBytes: totalSent,
                  uploadPct: pct,
                  currentChunk: i + 1,
                  statusText: `Uploading original video (${(totalSent / (1024 * 1024)).toFixed(1)} / ${(file.size / (1024 * 1024)).toFixed(1)} MB)`,
                });
              }
            );
            chunkDone = true;
            completedBytes += slice.size;
            uploadedSet.add(i);
          } catch (err: unknown) {
            if (err instanceof DOMException && err.name === 'AbortError') throw err;
            const e = err instanceof Error ? err : new Error('Upload error');
            const status = (err as { status?: number })?.status;
            // Do not retry 4xx validation errors (bad header, unauthorized, etc.)
            if (status && status >= 400 && status < 500 && status !== 408 && status !== 429) {
              throw e;
            }
            lastErr = e;
            if (attempt < MAX_CHUNK_RETRIES) {
              const backoffMs = attempt * 1500;
              emit({
                phase: 'uploading',
                uploadedBytes: completedBytes,
                uploadPct: Math.round((completedBytes / Math.max(1, file.size)) * 100),
                currentChunk: i + 1,
                statusText: `Connection blip on part ${i + 1}/${this.totalChunks} — retrying (${attempt}/${MAX_CHUNK_RETRIES})...`,
              });
              await sleep(backoffMs, signal);
            }
          }
        }

        if (!chunkDone) {
          throw lastErr || new Error('Upload failed after multiple retries. Tap Resume Upload to continue where you left off.');
        }
      }

      // Trigger backend FFmpeg probe + H.264/AAC conversion (if needed) + permanent cloud chunk storage
      emit({
        phase: 'processing',
        uploadedBytes: file.size,
        uploadPct: 100,
        processingPct: 5,
        currentChunk: this.totalChunks,
        statusText: 'Uploaded 100%! Optimizing video on server for universal playback...',
      });

      await apiRequest(`/api/uploads/video/${uploadId}/process`, { method: 'POST' });

      // Poll real backend processing status until ready or failed (max 4 minutes timeout)
      const pollStartedAt = Date.now();
      const maxPollMs = 240_000;
      while (Date.now() - pollStartedAt < maxPollMs) {
        if (signal.aborted) throw new DOMException('Upload cancelled', 'AbortError');
        const st = await apiRequest<{
          status: string;
          processingPct?: number;
          processingStage?: string;
          error?: string;
          finalBytes?: number;
          durationSec?: number;
          transcoded?: boolean;
          posterDataUrl?: string;
        }>(`/api/uploads/video/${uploadId}/status`);

        if (st.status === 'ready') {
          return emit({
            phase: 'ready',
            uploadedBytes: file.size,
            uploadPct: 100,
            processingPct: 100,
            currentChunk: this.totalChunks,
            statusText: st.transcoded
              ? `Optimized to H.264 MP4 (${((st.finalBytes || 0) / (1024 * 1024)).toFixed(1)} MB) — ready to publish!`
              : `Verified H.264 MP4 (${((st.finalBytes || 0) / (1024 * 1024)).toFixed(1)} MB) — ready to publish!`,
            finalBytes: st.finalBytes,
            durationSec: st.durationSec,
            transcoded: st.transcoded,
            posterDataUrl: st.posterDataUrl,
          });
        }

        if (st.status === 'failed') {
          throw new Error(st.error || 'Video processing failed on server.');
        }

        emit({
          phase: 'processing',
          uploadedBytes: file.size,
          uploadPct: 100,
          processingPct: st.processingPct ?? 15,
          currentChunk: this.totalChunks,
          statusText: st.processingStage || 'Converting to universal H.264 MP4 on server...',
        });

        await sleep(1200, signal);
      }

      throw new Error('Server video processing timed out. Try a shorter clip or tap Retry.');
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return emit({
          phase: 'cancelled',
          statusText: 'Upload cancelled.',
          error: null,
        });
      }
      const message = err instanceof Error ? err.message : 'Upload failed.';
      return emit({
        phase: 'error',
        error: message,
        statusText: 'Upload paused due to an error.',
      });
    }
  }
}
