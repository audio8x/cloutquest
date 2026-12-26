export type VideoQualityMode = 'auto' | 'hd' | 'sd';
export type ResolvedQuality = 'hd' | 'sd';

const PREFETCH_BYTES = 524_288; // 512 KB fast-start preload (moov + first ~3-5s)
const inflightPrefetches = new Map<string, Promise<void>>();
const prefetchedUrls = new Set<string>();
const blobCache = new Map<string, string>(); // watched video object URLs (LRU bounded)
const MAX_WATCHED_BLOB_CACHE = 6;

let measuredMbps: number | null = null;
let preferredMode: VideoQualityMode = 'auto';

interface NavigatorConnection {
  effectiveType?: string;
  downlink?: number;
  saveData?: boolean;
}

export function getQualityMode(): VideoQualityMode {
  return preferredMode;
}

export function setQualityMode(mode: VideoQualityMode): void {
  preferredMode = mode;
}

export function getMeasuredBandwidthMbps(): number | null {
  return measuredMbps;
}

export function resolveAdaptiveQuality(mode: VideoQualityMode = preferredMode): ResolvedQuality {
  if (mode === 'hd') return 'hd';
  if (mode === 'sd') return 'sd';

  const conn = (navigator as Navigator & { connection?: NavigatorConnection }).connection;
  if (conn?.saveData) return 'sd';
  if (conn?.effectiveType && ['slow-2g', '2g', '3g'].includes(conn.effectiveType)) {
    return 'sd';
  }
  if (typeof conn?.downlink === 'number' && conn.downlink > 0 && conn.downlink < 1.8) {
    return 'sd';
  }
  if (measuredMbps !== null && measuredMbps < 1.8) {
    return 'sd';
  }
  return 'hd';
}

export function buildVideoStreamUrl(baseVideoUrl: string, quality: ResolvedQuality, hasSdVariant?: boolean): string {
  if (!baseVideoUrl) return '';
  if (quality === 'sd' && hasSdVariant) {
    const sep = baseVideoUrl.includes('?') ? '&' : '?';
    return `${baseVideoUrl}${sep}q=sd`;
  }
  return baseVideoUrl;
}

export function recordTransferSpeed(bytes: number, durationMs: number): void {
  if (bytes < 16_000 || durationMs <= 0) return;
  const mbps = (bytes * 8) / (durationMs * 1000);
  if (!Number.isFinite(mbps) || mbps <= 0) return;
  // Exponential moving average so brief spikes don't flap quality
  measuredMbps = measuredMbps === null ? mbps : measuredMbps * 0.65 + mbps * 0.35;
}

/**
 * Deduplicated 512 KB range preloader for the next 2 videos in the feed.
 * Warms both the server's in-memory LRU chunk cache AND the browser/Service Worker cache
 * without downloading the entire video or issuing duplicate requests.
 */
export function preloadVideoHead(url: string): Promise<void> {
  if (!url || prefetchedUrls.has(url)) return Promise.resolve();
  const existing = inflightPrefetches.get(url);
  if (existing) return existing;

  const task = (async () => {
    const started = performance.now();
    try {
      const res = await fetch(url, {
        method: 'GET',
        headers: { Range: `bytes=0-${PREFETCH_BYTES - 1}` },
        priority: 'low',
      } as RequestInit);
      if (res.ok || res.status === 206) {
        const buf = await res.arrayBuffer();
        recordTransferSpeed(buf.byteLength, performance.now() - started);
        prefetchedUrls.add(url);
      }
    } catch {
      // Non-fatal prefetch error
    } finally {
      inflightPrefetches.delete(url);
    }
  })();

  inflightPrefetches.set(url, task);
  return task;
}

export function getCachedWatchedVideoUrl(streamUrl: string): string | null {
  return blobCache.get(streamUrl) || null;
}

/**
 * Caches a previously watched video in browser Cache API (and small LRU blob map for instant replay)
 * when the clip is compact (<= 10 MB), so scrolling back plays immediately with zero network traffic.
 */
export async function cacheWatchedVideo(streamUrl: string): Promise<void> {
  if (!streamUrl || blobCache.has(streamUrl)) return;
  try {
    if ('caches' in window) {
      const cache = await caches.open('cloutquest-videos-v1');
      const hit = await cache.match(streamUrl);
      if (hit) {
        const blob = await hit.blob();
        if (blob.size > 0 && blob.size <= 10 * 1024 * 1024) {
          rememberBlobUrl(streamUrl, blob);
        }
        return;
      }
    }
  } catch {
    // Ignore Cache API restrictions in private browsing
  }
}

function rememberBlobUrl(streamUrl: string, blob: Blob) {
  if (blobCache.has(streamUrl)) return;
  if (blobCache.size >= MAX_WATCHED_BLOB_CACHE) {
    const oldestKey = blobCache.keys().next().value;
    if (oldestKey) {
      const oldUrl = blobCache.get(oldestKey);
      if (oldUrl) URL.revokeObjectURL(oldUrl);
      blobCache.delete(oldestKey);
    }
  }
  blobCache.set(streamUrl, URL.createObjectURL(blob));
}
