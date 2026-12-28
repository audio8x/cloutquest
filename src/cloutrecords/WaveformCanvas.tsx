import React, { useEffect, useRef } from 'react';

interface WaveformCanvasProps {
  peaks: number[];
  progress?: number; // 0..1
  accentHex?: string;
  height?: number;
  onSeek?: (ratio: number) => void;
}

export const WaveformCanvas: React.FC<WaveformCanvasProps> = ({
  peaks,
  progress = 0,
  accentHex = '#00e5ff',
  height = 54,
  onSeek,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = canvas.clientWidth || 320;
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, width, height);

    const safePeaks = peaks && peaks.length > 0 ? peaks : Array(64).fill(0.12);
    const barCount = safePeaks.length;
    const step = width / barCount;
    const barW = Math.max(2, step * 0.68);
    const midY = height / 2;

    for (let i = 0; i < barCount; i++) {
      const ratio = i / barCount;
      const amp = Math.max(0.06, Math.min(1, safePeaks[i] || 0.08));
      const barH = amp * (height - 8);
      const x = i * step + (step - barW) / 2;
      const y = midY - barH / 2;

      ctx.fillStyle = ratio <= progress ? accentHex : 'rgba(167, 173, 201, 0.32)';
      ctx.beginPath();
      ctx.roundRect(x, y, barW, barH, 2);
      ctx.fill();
    }

    // Playhead indicator
    if (progress > 0 && progress < 1) {
      const px = progress * width;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(px - 1, 0, 2, height);
    }
  }, [peaks, progress, accentHex, height]);

  const handleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!onSeek) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
    onSeek(ratio);
  };

  return (
    <canvas
      ref={canvasRef}
      onClick={handleClick}
      style={{
        width: '100%',
        height,
        display: 'block',
        cursor: onSeek ? 'pointer' : 'default',
        borderRadius: 8,
        background: 'rgba(6, 6, 14, 0.55)',
      }}
    />
  );
};
