export interface CompressedImage {
  dataUrl: string;
  originalBytes: number;
  compressedBytes: number;
  width: number;
  height: number;
}

const MAX_UPLOAD_BYTES = 12 * 1024 * 1024; // Reject raw files over 12 MB before processing

export async function compressImageFile(
  file: File,
  maxDimension = 760,
  targetMaxBytes = 210_000
): Promise<CompressedImage> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Please choose a valid photo (JPG, PNG, or WebP).');
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new Error('Original photo must be under 12 MB.');
  }

  const bitmapUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode image file.'));
      el.src = bitmapUrl;
    });

    const scale = Math.min(1, maxDimension / Math.max(img.width, img.height));
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Image compression canvas unavailable.');
    ctx.drawImage(img, 0, 0, width, height);

    const mimeCandidates = ['image/webp', 'image/jpeg'];
    let dataUrl = '';
    for (const mime of mimeCandidates) {
      let quality = 0.78;
      let attempt = canvas.toDataURL(mime, quality);
      if (!attempt.startsWith(`data:${mime}`)) continue;
      while (attempt.length > targetMaxBytes && quality > 0.36) {
        quality -= 0.08;
        attempt = canvas.toDataURL(mime, quality);
      }
      dataUrl = attempt;
      if (dataUrl.length <= targetMaxBytes) break;
    }

    if (!dataUrl || dataUrl.length > 340_000) {
      const smallCanvas = document.createElement('canvas');
      smallCanvas.width = Math.round(width * 0.72);
      smallCanvas.height = Math.round(height * 0.72);
      const sctx = smallCanvas.getContext('2d');
      if (sctx) {
        sctx.drawImage(canvas, 0, 0, smallCanvas.width, smallCanvas.height);
        dataUrl = smallCanvas.toDataURL('image/jpeg', 0.62);
      }
    }

    if (!dataUrl || dataUrl.length > 350_000) {
      throw new Error('Could not compress image under the 350 KB free-tier limit. Try a smaller photo.');
    }

    return {
      dataUrl,
      originalBytes: file.size,
      compressedBytes: Math.round((dataUrl.length * 3) / 4),
      width,
      height,
    };
  } finally {
    URL.revokeObjectURL(bitmapUrl);
  }
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
