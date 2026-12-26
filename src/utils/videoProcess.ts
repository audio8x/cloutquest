export interface ProcessedVideo {
  blob: Blob;
  mimeType: 'video/mp4' | 'video/quicktime';
  extension: 'mp4' | 'mov';
  durationSec: number;
  width: number;
  height: number;
  originalBytes: number;
  compressedBytes: number;
  wasCompressed: boolean;
  posterDataUrl: string;
}

export const MIN_VIDEO_DURATION_SEC = 5;
export const MAX_VIDEO_DURATION_SEC = 180; // 3 minutes
export const MAX_VIDEO_UPLOAD_BYTES = 15 * 1024 * 1024; // 15 MB permanent free-tier cap
export const MAX_RAW_VIDEO_BYTES = 120 * 1024 * 1024; // Reject raw files > 120 MB
export const VIDEO_CHUNK_SIZE = 750_000; // 750 KB binary chunks

export function detectVideoMime(file: File): { mimeType: 'video/mp4' | 'video/quicktime'; extension: 'mp4' | 'mov' } | null {
  const type = (file.type || '').toLowerCase();
  const name = (file.name || '').toLowerCase();
  if (type === 'video/mp4' || name.endsWith('.mp4') || name.endsWith('.m4v')) {
    return { mimeType: 'video/mp4', extension: 'mp4' };
  }
  if (type === 'video/quicktime' || name.endsWith('.mov')) {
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

export async function inspectVideoFile(file: File): Promise<{
  durationSec: number;
  width: number;
  height: number;
  posterDataUrl: string;
}> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;
    video.setAttribute('playsinline', 'true');
    video.src = objectUrl;

    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error('Timed out reading video metadata. Make sure the file is a valid MP4 or MOV video.')), 15000);
      video.onloadedmetadata = () => {
        window.clearTimeout(timer);
        resolve();
      };
      video.onerror = () => {
        window.clearTimeout(timer);
        reject(new Error('Could not decode this video file. Please choose a valid MP4 or MOV video.'));
      };
    });

    const durationSec = Number(video.duration);
    if (!Number.isFinite(durationSec) || durationSec <= 0) {
      throw new Error('Could not determine video duration. Please try another MP4 or MOV clip.');
    }

    const width = video.videoWidth || 720;
    const height = video.videoHeight || 1280;

    // Seek briefly to grab a compressed poster thumbnail frame
    let posterDataUrl = '';
    try {
      const seekTarget = Math.min(0.6, Math.max(0.1, durationSec * 0.1));
      await new Promise<void>((resolve) => {
        const done = () => resolve();
        const t = window.setTimeout(done, 2500);
        video.onseeked = () => {
          window.clearTimeout(t);
          done();
        };
        video.currentTime = seekTarget;
      });
      const scale = Math.min(1, 540 / Math.max(width, height));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(width * scale));
      c.height = Math.max(1, Math.round(height * scale));
      const ctx = c.getContext('2d');
      if (ctx) {
        ctx.drawImage(video, 0, 0, c.width, c.height);
        posterDataUrl = c.toDataURL('image/jpeg', 0.72);
        if (posterDataUrl.length > 140_000) {
          posterDataUrl = c.toDataURL('image/jpeg', 0.55);
        }
      }
    } catch {
      posterDataUrl = '';
    }

    return { durationSec, width, height, posterDataUrl };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function getSupportedMp4RecorderMime(): string | null {
  if (typeof MediaRecorder === 'undefined') return null;
  const candidates = [
    'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
    'video/mp4;codecs=avc1,mp4a',
    'video/mp4',
  ];
  for (const mime of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(mime)) return mime;
    } catch {
      // ignore unsupported query
    }
  }
  return null;
}

/**
 * Automatically compresses MP4/MOV videos in-browser into compact iOS-Safari-compatible MP4
 * when the video is larger than our optimal target size and the browser supports MP4 MediaRecorder.
 * Keeps already-compact clips untouched for zero unnecessary generation loss.
 */
export async function processAndCompressVideo(
  file: File,
  onProgress?: (pct: number, stage: string) => void
): Promise<ProcessedVideo> {
  const detected = detectVideoMime(file);
  if (!detected) {
    throw new Error('Only MP4 and MOV video files are supported.');
  }
  if (file.size > MAX_RAW_VIDEO_BYTES) {
    throw new Error('Video file is over 120 MB. Please trim or lower camera resolution before uploading.');
  }

  onProgress?.(5, 'Inspecting video duration and resolution...');
  const meta = await inspectVideoFile(file);

  if (meta.durationSec < MIN_VIDEO_DURATION_SEC) {
    throw new Error(`Video is ${meta.durationSec.toFixed(1)}s. Minimum length is 5 seconds.`);
  }
  if (meta.durationSec > MAX_VIDEO_DURATION_SEC) {
    throw new Error(`Video is ${formatDuration(meta.durationSec)}. Maximum length is 3 minutes (3:00).`);
  }

  // Target size budget: keep files super lean (<= 5.5 MB preferred, hard cap 15 MB)
  const needsCompression = file.size > 5.5 * 1024 * 1024;
  const mp4RecorderMime = getSupportedMp4RecorderMime();

  if (!needsCompression) {
    onProgress?.(100, 'Video is already optimally sized.');
    return {
      blob: file,
      mimeType: detected.mimeType,
      extension: detected.extension,
      durationSec: meta.durationSec,
      width: meta.width,
      height: meta.height,
      originalBytes: file.size,
      compressedBytes: file.size,
      wasCompressed: false,
      posterDataUrl: meta.posterDataUrl,
    };
  }

  // Only transcode when browser supports MP4 output (guarantees iPhone Safari playback!)
  if (mp4RecorderMime && typeof AudioContext !== 'undefined') {
    try {
      onProgress?.(10, 'Compressing video to high-efficiency MP4...');
      const compressedBlob = await transcodeToCompactMp4(file, meta, mp4RecorderMime, (pct) => {
        onProgress?.(10 + Math.round(pct * 0.88), `Compressing video (${pct}%)...`);
      });

      if (compressedBlob.size > 10_000 && compressedBlob.size < file.size && compressedBlob.size <= MAX_VIDEO_UPLOAD_BYTES) {
        onProgress?.(100, 'Compression complete!');
        return {
          blob: compressedBlob,
          mimeType: 'video/mp4',
          extension: 'mp4',
          durationSec: meta.durationSec,
          width: meta.width,
          height: meta.height,
          originalBytes: file.size,
          compressedBytes: compressedBlob.size,
          wasCompressed: true,
          posterDataUrl: meta.posterDataUrl,
        };
      }
    } catch {
      // Fall back gracefully if mobile browser blocks captureStream/AudioContext during transcode
    }
  }

  if (file.size <= MAX_VIDEO_UPLOAD_BYTES) {
    onProgress?.(100, 'Ready to upload.');
    return {
      blob: file,
      mimeType: detected.mimeType,
      extension: detected.extension,
      durationSec: meta.durationSec,
      width: meta.width,
      height: meta.height,
      originalBytes: file.size,
      compressedBytes: file.size,
      wasCompressed: false,
      posterDataUrl: meta.posterDataUrl,
    };
  }

  throw new Error(
    `This video is ${(file.size / (1024 * 1024)).toFixed(1)} MB and exceeds the 15 MB upload limit. On iPhone, select a shorter clip or choose Medium/720p quality in Camera settings.`
  );
}

async function transcodeToCompactMp4(
  file: File,
  meta: { durationSec: number; width: number; height: number },
  recorderMime: string,
  onPct: (pct: number) => void
): Promise<Blob> {
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.src = url;
  video.muted = false;
  video.volume = 0.001; // Required so audio track flows into MediaElementAudioSource without loud playback
  video.playsInline = true;
  video.setAttribute('playsinline', 'true');

  const maxSide = 720;
  const scale = Math.min(1, maxSide / Math.max(meta.width, meta.height));
  const outW = Math.max(2, Math.round((meta.width * scale) / 2) * 2);
  const outH = Math.max(2, Math.round((meta.height * scale) / 2) * 2);

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    URL.revokeObjectURL(url);
    throw new Error('Canvas unavailable');
  }

  let audioCtx: AudioContext | null = null;
  let rafId = 0;

  try {
    await new Promise<void>((resolve, reject) => {
      video.onloadeddata = () => resolve();
      video.onerror = () => reject(new Error('Could not load video for compression'));
    });

    const canvasStream = canvas.captureStream(24);
    const tracks: MediaStreamTrack[] = [...canvasStream.getVideoTracks()];

    try {
      audioCtx = new AudioContext();
      const source = audioCtx.createMediaElementSource(video);
      const dest = audioCtx.createMediaStreamDestination();
      source.connect(dest);
      tracks.push(...dest.stream.getAudioTracks());
    } catch {
      // Video may have no audio track
    }

    const combined = new MediaStream(tracks);
    // Calculate bitrate so even a 3-minute clip stays comfortably under 14 MB
    const targetBytes = Math.min(13.5 * 1024 * 1024, Math.max(2.5 * 1024 * 1024, file.size * 0.55));
    const totalBps = Math.floor((targetBytes * 8) / Math.max(5, meta.durationSec));
    const videoBitsPerSecond = Math.min(1_200_000, Math.max(380_000, totalBps - 96_000));

    const recorder = new MediaRecorder(combined, {
      mimeType: recorderMime,
      videoBitsPerSecond,
      audioBitsPerSecond: 64_000,
    });

    const parts: BlobPart[] = [];
    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) parts.push(ev.data);
    };

    const finished = new Promise<Blob>((resolve, reject) => {
      recorder.onstop = () => resolve(new Blob(parts, { type: 'video/mp4' }));
      recorder.onerror = () => reject(new Error('Video compression failed'));
    });

    const drawFrame = () => {
      if (video.paused || video.ended) return;
      ctx.drawImage(video, 0, 0, outW, outH);
      const pct = Math.min(99, Math.round((video.currentTime / Math.max(1, meta.durationSec)) * 100));
      onPct(pct);
      rafId = requestAnimationFrame(drawFrame);
    };

    recorder.start(500);
    await video.play();
    drawFrame();

    await new Promise<void>((resolve) => {
      video.onended = () => resolve();
    });

    cancelAnimationFrame(rafId);
    if (recorder.state !== 'inactive') recorder.stop();
    const outBlob = await finished;
    onPct(100);
    return outBlob;
  } finally {
    cancelAnimationFrame(rafId);
    video.pause();
    URL.revokeObjectURL(url);
    if (audioCtx) {
      audioCtx.close().catch(() => {});
    }
  }
}
