import { auth } from '../firebase';

export async function apiRequest<T = Record<string, unknown>>(
  path: string,
  options: { method?: string; body?: unknown; requireAuth?: boolean } = {}
): Promise<T> {
  const { method = 'GET', body, requireAuth = true } = options;
  const headers: Record<string, string> = {};
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (requireAuth && auth.currentUser) {
    const token = await auth.currentUser.getIdToken();
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(path, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string })?.error || `Request failed (${res.status})`);
  }
  return data as T;
}

/**
 * Streams any size WAV/MP3/M4A Blob to Clout Records in raw 4 MB binary chunks,
 * bypassing Cloud Run's 32 MiB per-request body limit with zero base64 bloat or lossy re-encoding.
 */
export async function uploadAudioBlobInChunks(
  blob: Blob,
  ext: string,
  onProgress?: (uploadedBytes: number, totalBytes: number) => void
): Promise<string> {
  const init = await apiRequest<{ uploadId: string; chunkSizeBytes?: number }>('/api/records/uploads/init', {
    method: 'POST',
    body: { ext, totalBytes: blob.size },
  });
  const uploadId = init.uploadId;
  const chunkSize = Math.max(512 * 1024, Math.min(4 * 1024 * 1024, init.chunkSizeBytes || 4 * 1024 * 1024));
  const totalBytes = blob.size;

  for (let offset = 0; offset < totalBytes; offset += chunkSize) {
    const slice = blob.slice(offset, Math.min(totalBytes, offset + chunkSize));
    const headers: Record<string, string> = {
      'Content-Type': 'application/octet-stream',
    };
    if (auth.currentUser) {
      const token = await auth.currentUser.getIdToken();
      headers.Authorization = `Bearer ${token}`;
    }
    const res = await fetch(`/api/records/uploads/${encodeURIComponent(uploadId)}/chunk`, {
      method: 'POST',
      headers,
      body: slice,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error((data as { error?: string })?.error || `Upload chunk failed (${res.status})`);
    }
    onProgress?.(Math.min(totalBytes, offset + slice.size), totalBytes);
  }

  return uploadId;
}

export function generateInteractionProof(): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `cq_${rand}`;
}
