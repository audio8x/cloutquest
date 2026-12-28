import * as THREE from 'three';

export type GraphicsQualityPreset = 'auto' | 'low' | 'medium' | 'high' | 'ultra';
export type ResolvedGraphicsTier = 'low' | 'medium' | 'high' | 'ultra';

export interface GraphicsSettings {
  tier: ResolvedGraphicsTier;
  pixelRatio: number;
  shadowsEnabled: boolean;
  shadowMapSize: number;
  texSize: number;
  drawDistance: number;
  chunkRadius: number;
  maxCars: number;
  maxTrees: number;
  antialias: boolean;
  fogDensity: number;
}

export function detectDeviceGraphicsTier(): ResolvedGraphicsTier {
  if (typeof window === 'undefined') return 'medium';
  const ua = navigator.userAgent || '';
  const isMobile = /iPhone|iPad|iPod|Android|Mobile/i.test(ua);
  const cores = navigator.hardwareConcurrency || 4;
  const mem = (navigator as unknown as { deviceMemory?: number }).deviceMemory || 4;

  if (isMobile) {
    if (cores >= 6 && mem >= 4) return 'medium';
    return 'low';
  }
  if (cores >= 8 && mem >= 8) return 'high';
  if (cores >= 4) return 'medium';
  return 'low';
}

export function getGraphicsSettings(preset: GraphicsQualityPreset, autoOverride?: ResolvedGraphicsTier): GraphicsSettings {
  const tier: ResolvedGraphicsTier = preset === 'auto' ? (autoOverride || detectDeviceGraphicsTier()) : preset;
  const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;

  switch (tier) {
    case 'low':
      return {
        tier,
        pixelRatio: Math.min(dpr, 1.0),
        shadowsEnabled: false,
        shadowMapSize: 0,
        texSize: 128,
        drawDistance: 92,
        chunkRadius: 56,
        maxCars: 4,
        maxTrees: 12,
        antialias: false,
        fogDensity: 0.011,
      };
    case 'medium':
      return {
        tier,
        pixelRatio: Math.min(dpr, 1.45),
        shadowsEnabled: true,
        shadowMapSize: 512,
        texSize: 256,
        drawDistance: 125,
        chunkRadius: 74,
        maxCars: 8,
        maxTrees: 22,
        antialias: true,
        fogDensity: 0.0085,
      };
    case 'high':
      return {
        tier,
        pixelRatio: Math.min(dpr, 1.85),
        shadowsEnabled: true,
        shadowMapSize: 1024,
        texSize: 256,
        drawDistance: 165,
        chunkRadius: 96,
        maxCars: 12,
        maxTrees: 34,
        antialias: true,
        fogDensity: 0.0068,
      };
    case 'ultra':
      return {
        tier,
        pixelRatio: Math.min(dpr, 2.0),
        shadowsEnabled: true,
        shadowMapSize: 2048,
        texSize: 512,
        drawDistance: 210,
        chunkRadius: 130,
        maxCars: 16,
        maxTrees: 44,
        antialias: true,
        fogDensity: 0.0055,
      };
  }
}

// ================== GLOBAL CACHED PROCEDURAL PBR TEXTURES ==================

const cityTexCache = new Map<string, THREE.CanvasTexture>();

function makeCachedCanvasTex(
  key: string,
  size: number,
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
  repeatX = 1,
  repeatY = 1
): THREE.CanvasTexture {
  const fullKey = `${key}_${size}_${repeatX}_${repeatY}`;
  const existing = cityTexCache.get(fullKey);
  if (existing) return existing;

  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) draw(ctx, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 4;
  tex.needsUpdate = true;

  cityTexCache.set(fullKey, tex);
  return tex;
}

export function getAsphaltTexture(size = 256, repeatX = 1, repeatY = 8): THREE.CanvasTexture {
  return makeCachedCanvasTex(
    'asphalt_road',
    size,
    (ctx, w, h) => {
      ctx.fillStyle = '#23262e';
      ctx.fillRect(0, 0, w, h);

      // Realistic asphalt mineral aggregate grain
      for (let i = 0; i < (w * h) / 14; i++) {
        const x = (i * 73) % w;
        const y = (i * 137 + Math.floor(i / 4)) % h;
        const v = 28 + ((i * 29) % 28);
        ctx.fillStyle = `rgb(${v},${v + 2},${v + 6})`;
        ctx.fillRect(x, y, 2, 2);
      }

      // Subtle darker tire-wear tracks
      ctx.fillStyle = 'rgba(10, 12, 16, 0.24)';
      ctx.fillRect(w * 0.16, 0, w * 0.14, h);
      ctx.fillRect(w * 0.70, 0, w * 0.14, h);

      // Outer white shoulder lines
      ctx.fillStyle = 'rgba(235, 240, 248, 0.78)';
      ctx.fillRect(w * 0.04, 0, Math.max(2, w * 0.02), h);
      ctx.fillRect(w * 0.94, 0, Math.max(2, w * 0.02), h);

      // Double yellow Miami-style center divider
      ctx.fillStyle = '#f5b82e';
      ctx.fillRect(w * 0.472, 0, Math.max(2, w * 0.018), h);
      ctx.fillRect(w * 0.51, 0, Math.max(2, w * 0.018), h);

      // Dashed lane dividers
      ctx.fillStyle = 'rgba(241, 245, 249, 0.7)';
      const dashH = h * 0.24;
      for (let y = h * 0.08; y < h; y += h * 0.5) {
        ctx.fillRect(w * 0.25, y, Math.max(2, w * 0.014), dashH);
        ctx.fillRect(w * 0.74, y, Math.max(2, w * 0.014), dashH);
      }
    },
    repeatX,
    repeatY
  );
}

export function getSidewalkConcreteTexture(size = 256, repeatX = 8, repeatY = 8): THREE.CanvasTexture {
  return makeCachedCanvasTex(
    'sidewalk_concrete',
    size,
    (ctx, w, h) => {
      ctx.fillStyle = '#8b909a';
      ctx.fillRect(0, 0, w, h);

      // Subtle concrete aggregate noise
      for (let i = 0; i < (w * h) / 18; i++) {
        const x = (i * 97) % w;
        const y = (i * 53 + (i % 19)) % h;
        const v = 122 + ((i * 17) % 34);
        ctx.fillStyle = `rgb(${v},${v + 2},${v + 4})`;
        ctx.fillRect(x, y, 2, 2);
      }

      // Expansion joint grid lines
      ctx.strokeStyle = 'rgba(42, 46, 54, 0.48)';
      ctx.lineWidth = Math.max(1.5, w * 0.012);
      ctx.strokeRect(1, 1, w - 2, h - 2);
      ctx.beginPath();
      ctx.moveTo(w * 0.5, 0);
      ctx.lineTo(w * 0.5, h);
      ctx.moveTo(0, h * 0.5);
      ctx.lineTo(w, h * 0.5);
      ctx.stroke();

      // Subtle bevel highlight
      ctx.strokeStyle = 'rgba(255,255,255,0.16)';
      ctx.lineWidth = 1;
      ctx.strokeRect(3, 3, w - 6, h - 6);
    },
    repeatX,
    repeatY
  );
}

export function getBrickFacadeTexture(baseHex: string, size = 256, repeatX = 3, repeatY = 2): THREE.CanvasTexture {
  return makeCachedCanvasTex(
    `brick_${baseHex}`,
    size,
    (ctx, w, h) => {
      ctx.fillStyle = '#474340'; // mortar
      ctx.fillRect(0, 0, w, h);

      const rows = 12;
      const cols = 6;
      const bh = h / rows;
      const bw = w / cols;

      const base = new THREE.Color(baseHex);
      for (let r = 0; r < rows; r++) {
        const offset = (r % 2) * (bw * 0.5);
        for (let c = -1; c <= cols; c++) {
          const shade = 0.86 + (((r * 13 + c * 7) & 7) / 7) * 0.24;
          const col = base.clone().multiplyScalar(shade);
          ctx.fillStyle = `#${col.getHexString()}`;
          ctx.fillRect(c * bw + offset + 1.5, r * bh + 1.5, bw - 3, bh - 3);
        }
      }
    },
    repeatX,
    repeatY
  );
}

export function getSkyscraperGlassTexture(tintHex: string, accentHex: string, size = 256, repeatX = 2, repeatY = 5): THREE.CanvasTexture {
  return makeCachedCanvasTex(
    `glass_${tintHex}_${accentHex}`,
    size,
    (ctx, w, h) => {
      // Architectural mullion frame
      ctx.fillStyle = '#181e2c';
      ctx.fillRect(0, 0, w, h);

      const cols = 6;
      const rows = 8;
      const cw = w / cols;
      const rh = h / rows;

      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const hash = (r * 31 + c * 17) % 11;
          const lit = hash === 0 || hash === 3 || hash === 7;
          const grad = ctx.createLinearGradient(c * cw, r * rh, c * cw, (r + 1) * rh);
          if (lit) {
            grad.addColorStop(0, '#fff3cf');
            grad.addColorStop(0.55, '#ffd485');
            grad.addColorStop(1, accentHex);
          } else {
            grad.addColorStop(0, tintHex);
            grad.addColorStop(0.5, '#1b2b44');
            grad.addColorStop(1, '#0e1726');
          }
          ctx.fillStyle = grad;
          ctx.fillRect(c * cw + 3, r * rh + 3, cw - 6, rh - 7);

          // Subtle diagonal sky reflection sheen
          ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
          ctx.fillRect(c * cw + 4, r * rh + 4, cw - 8, (rh - 8) * 0.25);
        }
        // Horizontal spandrel concrete slab between floors
        ctx.fillStyle = '#242c3c';
        ctx.fillRect(0, (r + 1) * rh - 3, w, 3);
      }
    },
    repeatX,
    repeatY
  );
}

export function getArchitecturalConcreteTexture(baseHex: string, size = 256, repeatX = 2, repeatY = 2): THREE.CanvasTexture {
  return makeCachedCanvasTex(
    `arch_concrete_${baseHex}`,
    size,
    (ctx, w, h) => {
      ctx.fillStyle = baseHex;
      ctx.fillRect(0, 0, w, h);

      // Vertical architectural panel flutes
      for (let x = 0; x < w; x += w / 8) {
        ctx.fillStyle = 'rgba(0,0,0,0.12)';
        ctx.fillRect(x, 0, 2, h);
        ctx.fillStyle = 'rgba(255,255,255,0.07)';
        ctx.fillRect(x + 2, 0, 2, h);
      }
      // Subtle weathered concrete grain
      for (let i = 0; i < (w * h) / 24; i++) {
        const px = (i * 89) % w;
        const py = (i * 41 + i % 13) % h;
        ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.05)';
        ctx.fillRect(px, py, 3, 2);
      }
      // Horizontal floor seam
      ctx.fillStyle = 'rgba(0,0,0,0.22)';
      ctx.fillRect(0, h * 0.5, w, 2);
    },
    repeatX,
    repeatY
  );
}

export function getStudioHardwoodTexture(warmGold = false, size = 256): THREE.CanvasTexture {
  return makeCachedCanvasTex(
    `studio_wood_${warmGold ? 'gold' : 'dark'}`,
    size,
    (ctx, w, h) => {
      ctx.fillStyle = warmGold ? '#4e3522' : '#2d2018';
      ctx.fillRect(0, 0, w, h);
      const planks = 8;
      const ph = h / planks;
      for (let p = 0; p < planks; p++) {
        const tone = warmGold
          ? `hsl(28, 38%, ${22 + (p % 3) * 4}%)`
          : `hsl(24, 28%, ${14 + (p % 3) * 3}%)`;
        ctx.fillStyle = tone;
        ctx.fillRect(0, p * ph + 1, w, ph - 2);
        // Wood grain streaks
        ctx.fillStyle = 'rgba(0,0,0,0.14)';
        for (let g = 0; g < 6; g++) {
          ctx.fillRect(0, p * ph + 3 + g * 4, w, 1);
        }
        // Plank end seam
        const seamX = ((p * 91) % (w - 30)) + 15;
        ctx.fillStyle = 'rgba(0,0,0,0.38)';
        ctx.fillRect(seamX, p * ph, 2, ph);
      }
    },
    6,
    5
  );
}

export function getAcousticFoamTexture(size = 128): THREE.CanvasTexture {
  return makeCachedCanvasTex(
    'acoustic_foam',
    size,
    (ctx, w, h) => {
      ctx.fillStyle = '#181826';
      ctx.fillRect(0, 0, w, h);
      const cells = 8;
      const cw = w / cells;
      const ch = h / cells;
      for (let r = 0; r < cells; r++) {
        for (let c = 0; c < cells; c++) {
          const x = c * cw;
          const y = r * ch;
          ctx.fillStyle = '#25243b';
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x + cw, y);
          ctx.lineTo(x + cw * 0.5, y + ch * 0.5);
          ctx.closePath();
          ctx.fill();

          ctx.fillStyle = '#11111c';
          ctx.beginPath();
          ctx.moveTo(x, y + ch);
          ctx.lineTo(x + cw, y + ch);
          ctx.lineTo(x + cw * 0.5, y + ch * 0.5);
          ctx.closePath();
          ctx.fill();
        }
      }
    },
    4,
    3
  );
}

export function getPlazaTileTexture(size = 256): THREE.CanvasTexture {
  return makeCachedCanvasTex(
    'plaza_granite',
    size,
    (ctx, w, h) => {
      ctx.fillStyle = '#2c3142';
      ctx.fillRect(0, 0, w, h);
      const n = 4;
      const s = w / n;
      for (let r = 0; r < n; r++) {
        for (let c = 0; c < n; c++) {
          ctx.fillStyle = (r + c) % 2 === 0 ? '#373d52' : '#2e3345';
          ctx.fillRect(c * s + 2, r * s + 2, s - 4, s - 4);
          ctx.strokeStyle = 'rgba(245, 197, 66, 0.16)';
          ctx.lineWidth = 1;
          ctx.strokeRect(c * s + 4, r * s + 4, s - 8, s - 8);
        }
      }
    },
    4,
    4
  );
}
