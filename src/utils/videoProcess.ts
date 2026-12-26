export interface VideoMetadata {
  mimeType: 'video/mp4' | 'video/quicktime';
  extension: 'mp4' | 'mov';
  durationSec: number | null; // null if browser could not decode HEVC metadata locally (backend FFmpeg validates)
  width: number;
  height: number;
  originalBytes: number;
  posterDataUrl: string;
}

export const MIN_VIDEO_DURATION_SEC = 5;
export const MAX_VIDEO_DURATION_SEC = 180; // 3 minutes
export const MAX_VIDEO_UPLOAD_BYTES = 100 * 1024 * 1024; // 100 MB max upload size
export const UPLOAD_CHUNK_SIZE = 700_000; // 700 KB binary chunks for reliable resumable mobile uploads

export function detectVideoMime(file: File): { mimeType: 'video/mp4' | 'video/quicktime'; extension: 'mp4' | 'mov' } | null {
  const type = (file.type || '').toLowerCase();
  const name = (file.name || '').toLowerCase();
  if (type === 'video/mp4' || name.endsWith('.mp4') || name.endsWith('.m4v')) {
    return { mimeType: 'video/mp4', extension: 'mp4' };
  }
  if (type === 'video/quicktime' || name.endsWith('.mov')) {
    return { mimeType: 'video/quicktime', extension: 'mov' };
  }
  // iPhone Safari sometimes passes empty MIME for camera-captured MOV/MP4 files
  if (type.startsWith('video/')) {
    return { mimeType: 'video/quicktime', extension: 'mov' };
  }
  return null;
}

export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${mins}:${rem.toString().padStart(2, '0')}`;
}

/**
 * Lightweight, strictly time-bounded metadata inspection (max 4.5s).
 * NEVER runs client-side video re-encoding or detaches blocking playback loops.
 * If iPhone Safari / a browser cannot read metadata or poster locally (e.g. HEVC MOV),
 * gracefully returns durationSec: null so the backend FFmpeg pipeline validates & converts it.
 */
export async function inspectVideoQuick(file: File): Promise<VideoMetadata> {
  const detected = detectVideoMime(file);
  if (!detected) {
    throw new Error('Only MP4 and MOV video files are supported.');
  }
  if (file.size < 4_000) {
    throw new Error('This video file appears to be empty or corrupted.');
  }
  if (file.size > MAX_VIDEO_UPLOAD_BYTES) {
    throw new Error(`Video is ${(file.size / (1024 * 1024)).toFixed(1)} MB. Maximum upload size is 100 MB.`);
  }

  const objectUrl = URL.createObjectURL(file);
  let durationSec: number | null = null;
  let width = 0;
  let height = 0;
  let posterDataUrl = '';

  try {
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;
    video.setAttribute('playsinline', 'true');
    video.src = objectUrl;

    const loaded = await new Promise<boolean>((resolve) => {
      const timer = window.setTimeout(() => resolve(false), 4500);
      video.onloadedmetadata = () => {
        window.clearTimeout(timer);
        resolve(true);
      };
      video.onerror = () => {
        window.clearTimeout(timer);
        resolve(false);
      };
    });

    if (loaded && Number.isFinite(video.duration) && video.duration > 0) {
      durationSec = Number(video.duration);
      width = video.videoWidth || 0;
      height = video.videoHeight || 0;

      if (durationSec < MIN_VIDEO_DURATION_SEC) {
        throw new Error(`Video is ${durationSec.toFixed(1)}s long. Videos must be at least 5 seconds.`);
      }
      if (durationSec > MAX_VIDEO_DURATION_SEC) {
        throw new Error(`Video is ${formatDuration(durationSec)} long. Maximum length is 3 minutes (3:00).`);
      }
    }
  } finally {
    URL.revokeObjectURL(objectUrl);
  }

  return {
    mimeType: detected.mimeType,
    extension: detected.extension,
    durationSec,
    width,
    height,
    originalBytes: file.size,
    posterDataUrl,
  };
}
