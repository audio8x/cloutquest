import * as THREE from 'three';
import {
  AvatarConfig,
  ClothingCatalogItem,
  HairArchetypeId,
  HairLengthId,
  HairTextureId,
  PatternStyleId,
} from './types';
import { BODY_TYPES, CLOTHING_BY_ID, FACE_SHAPES, HAIR_BY_ID } from './catalog';

// ================== LRU PROCEDURAL TEXTURE CACHE ==================

const MAX_TEXTURE_CACHE = 96;
const textureCache = new Map<string, THREE.CanvasTexture>();

function getCachedTexture(key: string, draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void, w = 256, h = 256): THREE.CanvasTexture {
  const existing = textureCache.get(key);
  if (existing) {
    textureCache.delete(key);
    textureCache.set(key, existing);
    return existing;
  }
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (ctx) draw(ctx, w, h);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;

  if (textureCache.size >= MAX_TEXTURE_CACHE) {
    const oldestKey = textureCache.keys().next().value;
    if (oldestKey) {
      textureCache.get(oldestKey)?.dispose();
      textureCache.delete(oldestKey);
    }
  }
  textureCache.set(key, tex);
  return tex;
}

function getFabricTexture(
  primary: string,
  secondary: string,
  accent: string,
  pattern: PatternStyleId,
  brand: string
): THREE.CanvasTexture {
  const key = `fab|${primary}|${secondary}|${accent}|${pattern}|${brand}`;
  return getCachedTexture(key, (ctx, w, h) => {
    ctx.fillStyle = primary;
    ctx.fillRect(0, 0, w, h);

    // Subtle woven micro-grain for realistic fabric depth
    ctx.fillStyle = 'rgba(255,255,255,0.035)';
    for (let y = 0; y < h; y += 4) {
      ctx.fillRect(0, y, w, 1);
    }
    ctx.fillStyle = 'rgba(0,0,0,0.045)';
    for (let x = 0; x < w; x += 6) {
      ctx.fillRect(x, 0, 1, h);
    }

    if (pattern === 'cyber_gradient') {
      const grad = ctx.createLinearGradient(0, 0, w, h);
      grad.addColorStop(0, primary);
      grad.addColorStop(0.55, secondary);
      grad.addColorStop(1, accent);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
    } else if (pattern === 'graphic_crest') {
      ctx.strokeStyle = accent;
      ctx.lineWidth = 4;
      ctx.strokeRect(w * 0.24, h * 0.22, w * 0.52, h * 0.36);
      ctx.fillStyle = secondary;
      ctx.fillRect(w * 0.27, h * 0.25, w * 0.46, h * 0.3);
      ctx.fillStyle = accent;
      ctx.font = 'bold 28px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(brand.slice(0, 8), w * 0.5, h * 0.42);
      ctx.font = 'bold 14px sans-serif';
      ctx.fillStyle = '#ffffff';
      ctx.fillText('CLOUT CITY', w * 0.5, h * 0.51);
    } else if (pattern === 'street_graffiti') {
      ctx.strokeStyle = accent;
      ctx.lineWidth = 8;
      ctx.beginPath();
      ctx.moveTo(20, h * 0.3);
      ctx.bezierCurveTo(w * 0.35, h * 0.1, w * 0.65, h * 0.6, w - 20, h * 0.35);
      ctx.stroke();
      ctx.strokeStyle = secondary;
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(30, h * 0.65);
      ctx.lineTo(w - 30, h * 0.5);
      ctx.stroke();
      ctx.fillStyle = accent;
      ctx.font = 'italic bold 26px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('CQ//26', w * 0.5, h * 0.46);
    } else if (pattern === 'denim_ripped') {
      // Diagonal twill + distressed white frayed horizontal rips
      ctx.strokeStyle = 'rgba(255,255,255,0.08)';
      ctx.lineWidth = 1;
      for (let i = -h; i < w + h; i += 5) {
        ctx.beginPath();
        ctx.moveTo(i, 0);
        ctx.lineTo(i + h, h);
        ctx.stroke();
      }
      ctx.fillStyle = 'rgba(241,245,249,0.72)';
      for (let r = 0; r < 5; r++) {
        const ry = 42 + r * 38;
        ctx.fillRect(46 + (r % 2) * 34, ry, 76, 5);
        ctx.fillRect(54 + (r % 2) * 34, ry + 7, 58, 2);
      }
    } else if (pattern === 'quilted_puffer') {
      ctx.strokeStyle = 'rgba(0,0,0,0.45)';
      ctx.lineWidth = 4;
      for (let y = 24; y < h; y += 36) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
        ctx.fillStyle = 'rgba(255,255,255,0.09)';
        ctx.fillRect(0, y - 16, w, 8);
      }
    } else if (pattern === 'track_stripe') {
      ctx.fillStyle = accent;
      ctx.fillRect(0, 0, 14, h);
      ctx.fillRect(w - 14, 0, 14, h);
      ctx.fillStyle = secondary;
      ctx.fillRect(18, 0, 8, h);
      ctx.fillRect(w - 26, 0, 8, h);
    } else if (pattern === 'luxury_pinstripe') {
      ctx.fillStyle = accent;
      ctx.globalAlpha = 0.45;
      for (let x = 8; x < w; x += 16) {
        ctx.fillRect(x, 0, 2, h);
      }
      ctx.globalAlpha = 1;
    } else if (pattern === 'monogram_grid') {
      ctx.fillStyle = accent;
      ctx.globalAlpha = 0.35;
      ctx.font = 'bold 18px serif';
      ctx.textAlign = 'center';
      const mono = brand.slice(0, 2).toUpperCase();
      for (let y = 24; y < h; y += 44) {
        for (let x = 22; x < w; x += 44) {
          ctx.fillText(mono, x + ((y / 44) % 2) * 16, y);
        }
      }
      ctx.globalAlpha = 1;
    } else if (pattern === 'camo_urban') {
      const blobs = [
        [30, 40, 70, 42, secondary],
        [130, 30, 85, 48, accent],
        [70, 120, 95, 50, secondary],
        [170, 150, 75, 55, '#18181f'],
        [20, 190, 88, 42, accent],
      ] as const;
      ctx.globalAlpha = 0.55;
      for (const [x, y, bw, bh, col] of blobs) {
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.ellipse(x + bw / 2, y + bh / 2, bw / 2, bh / 2, 0.3, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    } else if (pattern === 'iced_diamond') {
      ctx.fillStyle = '#dbeafe';
      ctx.fillRect(0, 0, w, h);
      for (let y = 8; y < h; y += 16) {
        for (let x = 8; x < w; x += 16) {
          ctx.fillStyle = (x + y) % 32 === 0 ? '#ffffff' : '#93c5fd';
          ctx.beginPath();
          ctx.arc(x, y, 4, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
  });
}

function getFaceTexture(cfg: AvatarConfig): THREE.CanvasTexture {
  const key = `face|${cfg.skinTone}|${cfg.eyeColor}|${cfg.eyebrowStyle}|${cfg.facialHair}|${cfg.makeupId}|${cfg.tattooId}|${cfg.lipFullness.toFixed(2)}|${cfg.gender}`;
  return getCachedTexture(
    key,
    (ctx, w, h) => {
      // Base realistic warm skin tone
      ctx.fillStyle = cfg.skinTone;
      ctx.fillRect(0, 0, w, h);

      // Subtle natural cheekbone & nose bridge shading
      const rad = ctx.createRadialGradient(w * 0.5, h * 0.48, 12, w * 0.5, h * 0.5, w * 0.45);
      rad.addColorStop(0, 'rgba(255,245,235,0.09)');
      rad.addColorStop(1, 'rgba(20,10,5,0.16)');
      ctx.fillStyle = rad;
      ctx.fillRect(0, 0, w, h);

      // Face center on sphere UV (standard Three.js SphereGeometry puts +Z front at u=0.25 or u=0.5 when rotated; we align head sphere so front is u=0.5!)
      const cx = w * 0.5;
      const eyeY = h * 0.44;
      const eyeDx = w * 0.088;

      // Makeup: blush & eyeshadow
      if (cfg.makeupId !== 'none') {
        const blushColor =
          cfg.makeupId === 'peach_blush'
            ? 'rgba(251, 146, 120, 0.34)'
            : cfg.makeupId === 'goth_noir'
            ? 'rgba(136, 19, 55, 0.25)'
            : 'rgba(244, 114, 182, 0.24)';
        ctx.fillStyle = blushColor;
        ctx.beginPath();
        ctx.ellipse(cx - eyeDx * 1.25, eyeY + 24, 20, 11, -0.2, 0, Math.PI * 2);
        ctx.ellipse(cx + eyeDx * 1.25, eyeY + 24, 20, 11, 0.2, 0, Math.PI * 2);
        ctx.fill();

        const shadowCol =
          cfg.makeupId === 'smoky_purple'
            ? 'rgba(147, 51, 234, 0.55)'
            : cfg.makeupId === 'cyber_cyan'
            ? 'rgba(0, 229, 255, 0.55)'
            : cfg.makeupId === 'gold_shimmer'
            ? 'rgba(245, 197, 66, 0.55)'
            : cfg.makeupId === 'goth_noir'
            ? 'rgba(15, 15, 25, 0.65)'
            : 'rgba(120, 62, 54, 0.3)';
        ctx.fillStyle = shadowCol;
        ctx.beginPath();
        ctx.ellipse(cx - eyeDx, eyeY - 4, 18, 8, 0, 0, Math.PI * 2);
        ctx.ellipse(cx + eyeDx, eyeY - 4, 18, 8, 0, 0, Math.PI * 2);
        ctx.fill();
      }

      // Eyes (sclera, colored iris, pupil, specular glint)
      for (const side of [-1, 1]) {
        const ex = cx + side * eyeDx;
        ctx.fillStyle = '#f8fafc';
        ctx.beginPath();
        ctx.ellipse(ex, eyeY, 12, 6.8, 0, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = cfg.eyeColor;
        ctx.beginPath();
        ctx.arc(ex, eyeY, 5.8, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#090910';
        ctx.beginPath();
        ctx.arc(ex, eyeY, 2.9, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(ex + 2, eyeY - 2, 1.4, 0, Math.PI * 2);
        ctx.fill();

        // Eyeliner / lashes
        ctx.strokeStyle = cfg.makeupId === 'cyber_cyan' ? '#00e5ff' : '#120e12';
        ctx.lineWidth = cfg.makeupId !== 'none' || cfg.gender === 'female' ? 2.8 : 1.7;
        ctx.beginPath();
        ctx.moveTo(ex - 13, eyeY);
        ctx.quadraticCurveTo(ex, eyeY - 9, ex + 13, eyeY);
        if (cfg.makeupId === 'winged_liner' || cfg.makeupId === 'goth_noir' || cfg.makeupId === 'cyber_cyan') {
          ctx.lineTo(ex + side * 19, eyeY - 5);
        }
        ctx.stroke();
      }

      // Eyebrows
      ctx.strokeStyle = '#181416';
      ctx.lineWidth = cfg.eyebrowStyle === 'bold_thick' ? 5.2 : cfg.eyebrowStyle === 'sculpted_glam' ? 3.2 : 4.1;
      ctx.lineCap = 'round';
      for (const side of [-1, 1]) {
        const ex = cx + side * eyeDx;
        const arch = cfg.eyebrowStyle === 'arched' || cfg.eyebrowStyle === 'sculpted_glam' ? 6 : 2;
        ctx.beginPath();
        ctx.moveTo(ex - 14, eyeY - 14);
        ctx.quadraticCurveTo(ex, eyeY - 16 - arch, ex + 14, eyeY - 13);
        ctx.stroke();
        if (side === -1 && (cfg.eyebrowStyle === 'slit_left' || cfg.eyebrowStyle === 'double_slit')) {
          ctx.strokeStyle = cfg.skinTone;
          ctx.lineWidth = 2.6;
          ctx.beginPath();
          ctx.moveTo(ex - 5, eyeY - 19);
          ctx.lineTo(ex - 3, eyeY - 10);
          if (cfg.eyebrowStyle === 'double_slit') {
            ctx.moveTo(ex + 1, eyeY - 19);
            ctx.lineTo(ex + 3, eyeY - 10);
          }
          ctx.stroke();
          ctx.strokeStyle = '#181416';
          ctx.lineWidth = 4.1;
        }
      }

      // Subtle nose contour
      ctx.strokeStyle = 'rgba(30,14,8,0.28)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(cx - 5, eyeY + 26);
      ctx.quadraticCurveTo(cx, eyeY + 30, cx + 5, eyeY + 26);
      ctx.stroke();

      // Lips with fullness & optional lipstick makeup
      const lipY = h * 0.62;
      const lipH = 5.5 * cfg.lipFullness;
      let lipCol = 'rgba(135, 62, 60, 0.55)';
      if (cfg.makeupId === 'crimson_lip') lipCol = '#be123c';
      else if (cfg.makeupId === 'berry_matte') lipCol = '#701a45';
      else if (cfg.makeupId === 'goth_noir') lipCol = '#1c1018';
      else if (cfg.makeupId === 'glossy_nude' || cfg.makeupId === 'soft_glam') lipCol = '#b56565';
      else if (cfg.makeupId === 'gold_shimmer') lipCol = '#b97254';

      ctx.fillStyle = lipCol;
      ctx.beginPath();
      ctx.ellipse(cx, lipY, 15, lipH, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(20,8,8,0.35)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(cx - 14, lipY);
      ctx.lineTo(cx + 14, lipY);
      ctx.stroke();

      // Facial Hair (baked cleanly onto jaw/chin/upper lip)
      if (cfg.facialHair !== 'none') {
        const isStubble = cfg.facialHair === 'light_stubble' || cfg.facialHair === 'heavy_stubble';
        ctx.fillStyle = isStubble
          ? cfg.facialHair === 'light_stubble'
            ? 'rgba(20,16,16,0.22)'
            : 'rgba(20,16,16,0.42)'
          : 'rgba(18,14,15,0.82)';

        if (cfg.facialHair === 'pencil_stache' || cfg.facialHair === 'goatee' || cfg.facialHair === 'van_dyke' || cfg.facialHair === 'short_boxed' || cfg.facialHair === 'full_lined' || cfg.facialHair === 'fade_beard' || cfg.facialHair === 'imperial_full' || isStubble) {
          ctx.beginPath();
          ctx.ellipse(cx, lipY - 9, 17, 3.8, 0, 0, Math.PI * 2);
          ctx.fill();
        }
        if (cfg.facialHair === 'soul_patch') {
          ctx.fillRect(cx - 4, lipY + 6, 8, 8);
        } else if (cfg.facialHair === 'goatee' || cfg.facialHair === 'van_dyke') {
          ctx.beginPath();
          ctx.ellipse(cx, lipY + 14, 15, 12, 0, 0, Math.PI * 2);
          ctx.fill();
        } else if (cfg.facialHair === 'chin_strap') {
          ctx.strokeStyle = 'rgba(18,14,15,0.85)';
          ctx.lineWidth = 5;
          ctx.beginPath();
          ctx.arc(cx, lipY - 4, 34, 0.25 * Math.PI, 0.75 * Math.PI);
          ctx.stroke();
        } else if (cfg.facialHair !== 'pencil_stache') {
          // Boxed / full / lined / stubble beard
          ctx.beginPath();
          ctx.ellipse(cx, lipY + 16, 36, cfg.facialHair === 'imperial_full' ? 28 : 22, 0, 0, Math.PI * 2);
          ctx.fill();
          // Re-punch lips over full beard
          ctx.fillStyle = lipCol;
          ctx.beginPath();
          ctx.ellipse(cx, lipY, 15, lipH, 0, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Face tattoos (cheek star, temple lightning, editorial crystals)
      if (cfg.tattooId === 'face_star' || cfg.tattooId === 'full_street_ink') {
        ctx.fillStyle = '#0f172a';
        ctx.font = 'bold 14px sans-serif';
        ctx.fillText('★', cx + eyeDx * 1.45, eyeY + 18);
      }
      if (cfg.tattooId === 'face_lightning' || cfg.tattooId === 'full_street_ink') {
        ctx.fillStyle = '#0f172a';
        ctx.font = 'bold 16px sans-serif';
        ctx.fillText('⚡', cx - eyeDx * 1.65, eyeY + 8);
      }
      if (cfg.makeupId === 'editorial_star') {
        ctx.fillStyle = '#f5c542';
        ctx.font = 'bold 12px sans-serif';
        ctx.fillText('✦', cx + eyeDx * 1.45, eyeY + 6);
        ctx.fillText('✦', cx - eyeDx * 1.65, eyeY + 6);
      }
    },
    256,
    256
  );
}

function getSkinWithTattooTexture(skinTone: string, tattooId: string, region: 'arm' | 'torso' | 'neck'): THREE.CanvasTexture | null {
  if (tattooId === 'none') return null;
  const hasRegion =
    (region === 'neck' && (tattooId === 'neck_script' || tattooId === 'neck_crown' || tattooId === 'full_street_ink')) ||
    (region === 'torso' && (tattooId === 'chest_wings' || tattooId === 'gold_circuit' || tattooId === 'full_street_ink')) ||
    (region === 'arm' &&
      ['sleeve_tribal', 'sleeve_roses', 'dual_cyber', 'forearm_flames', 'sleeve_dragon', 'gold_circuit', 'hand_stars', 'full_street_ink'].includes(tattooId));
  if (!hasRegion) return null;

  return getCachedTexture(`ink|${skinTone}|${tattooId}|${region}`, (ctx, w, h) => {
    ctx.fillStyle = skinTone;
    ctx.fillRect(0, 0, w, h);
    const inkColor =
      tattooId === 'gold_circuit'
        ? '#f5c542'
        : tattooId === 'dual_cyber'
        ? '#1e1b4b'
        : 'rgba(15, 23, 42, 0.78)';
    ctx.strokeStyle = inkColor;
    ctx.fillStyle = inkColor;
    ctx.lineWidth = 4;

    if (region === 'neck') {
      ctx.font = 'italic bold 22px serif';
      ctx.textAlign = 'center';
      ctx.fillText(tattooId === 'neck_crown' ? '♛' : 'CLOUT', w * 0.5, h * 0.58);
    } else if (region === 'torso') {
      ctx.beginPath();
      ctx.moveTo(w * 0.2, h * 0.35);
      ctx.quadraticCurveTo(w * 0.5, h * 0.15, w * 0.8, h * 0.35);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(w * 0.25, h * 0.45);
      ctx.quadraticCurveTo(w * 0.5, h * 0.28, w * 0.75, h * 0.45);
      ctx.stroke();
    } else {
      // Arm sleeve art
      for (let y = 26; y < h - 20; y += 28) {
        ctx.beginPath();
        ctx.moveTo(16, y);
        ctx.bezierCurveTo(w * 0.35, y - 16, w * 0.65, y + 16, w - 16, y);
        ctx.stroke();
      }
      if (tattooId === 'sleeve_roses' || tattooId === 'sleeve_dragon' || tattooId === 'hand_stars') {
        ctx.font = 'bold 26px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(tattooId === 'hand_stars' ? '★ ★ ★' : '❖', w * 0.5, h * 0.55);
      }
    }
  });
}

// ================== PARAMETRIC BODY METRICS ==================

export interface BodyMetrics {
  height: number;
  chestR: number;
  waistR: number;
  hipR: number;
  shoulderHalfW: number;
  upperArmR: number;
  forearmR: number;
  thighR: number;
  shinR: number;
  headScaleX: number;
  headScaleY: number;
  torsoHeight: number;
  legLength: number;
}

export function computeBodyMetrics(cfg: AvatarConfig): BodyMetrics {
  const bt = BODY_TYPES.find((b) => b.id === cfg.bodyType) || BODY_TYPES[1];
  const fs = FACE_SHAPES.find((f) => f.id === cfg.faceShape) || FACE_SHAPES[0];
  const isFemale = cfg.gender === 'female';

  return {
    height: Math.min(1.14, Math.max(0.88, cfg.heightScale || 1.0)),
    chestR: (isFemale ? 0.175 : 0.205) * bt.torsoW,
    waistR: (isFemale ? 0.132 : 0.168) * bt.waistW,
    hipR: (isFemale ? 0.195 : 0.178) * bt.hipW,
    shoulderHalfW: (isFemale ? 0.215 : 0.255) * bt.torsoW,
    upperArmR: (isFemale ? 0.052 : 0.064) * bt.limbScale,
    forearmR: (isFemale ? 0.042 : 0.052) * bt.limbScale,
    thighR: (isFemale ? 0.088 : 0.092) * bt.limbScale * (isFemale ? bt.hipW * 0.96 : 1),
    shinR: (isFemale ? 0.058 : 0.064) * bt.limbScale,
    headScaleX: fs.scaleX * (cfg.jawWidth * 0.35 + 0.65),
    headScaleY: fs.scaleY,
    torsoHeight: 0.54,
    legLength: 0.86,
  };
}

// ================== 24 DISTINCT 3D HAIR ARCHETYPE BUILDERS ==================

function hairRoughnessForTexture(tex: HairTextureId): { roughness: number; metalness: number } {
  switch (tex) {
    case 'silky':
      return { roughness: 0.28, metalness: 0.14 };
    case 'wavy':
      return { roughness: 0.42, metalness: 0.08 };
    case 'curly':
      return { roughness: 0.62, metalness: 0.04 };
    case 'coily':
      return { roughness: 0.78, metalness: 0.02 };
    case 'kinky':
      return { roughness: 0.88, metalness: 0.0 };
    default:
      return { roughness: 0.82, metalness: 0.02 };
  }
}

function lengthFactor(len: HairLengthId): number {
  if (len === 'short') return 0.74;
  if (len === 'medium') return 1.0;
  if (len === 'long') return 1.32;
  return 1.62;
}

function buildHairGroup(
  archetype: HairArchetypeId,
  baseColor: string,
  highlightColor: string,
  length: HairLengthId,
  texture: HairTextureId,
  lowDetail: boolean
): THREE.Group {
  const group = new THREE.Group();
  const { roughness, metalness } = hairRoughnessForTexture(texture);
  const baseMat = new THREE.MeshStandardMaterial({ color: baseColor, roughness, metalness });
  const hiMat = new THREE.MeshStandardMaterial({ color: highlightColor, roughness: Math.max(0.22, roughness - 0.1), metalness: metalness + 0.06 });
  const lenK = lengthFactor(length);

  // Fitted scalp cap prevents any bald seam between hair strands and head!
  const capGeo = new THREE.SphereGeometry(0.149, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.62);
  const cap = new THREE.Mesh(capGeo, baseMat);
  cap.position.set(0, 0.015, -0.004);
  group.add(cap);

  const strandStep = lowDetail ? 2 : 1;

  if (archetype === 'buzz_cut' || archetype === 'waves_360') {
    if (archetype === 'waves_360') {
      // Sculpted concentric wave ridges around crown
      for (let r = 0; r < 5; r++) {
        const ring = new THREE.Mesh(
          new THREE.TorusGeometry(0.055 + r * 0.02, 0.008, 6, 18),
          r % 2 === 0 ? baseMat : hiMat
        );
        ring.rotation.x = Math.PI / 2;
        ring.position.set(0, 0.145 - r * 0.018, -0.008);
        group.add(ring);
      }
    }
    return group;
  }

  if (archetype === 'taper_fade') {
    const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.132, 0.138, 0.09 * lenK, 16), baseMat);
    crown.position.set(0, 0.115 + 0.025 * lenK, 0.0);
    group.add(crown);
    const spongeCap = new THREE.Mesh(new THREE.SphereGeometry(0.134, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.5), hiMat);
    spongeCap.position.set(0, 0.14 + 0.03 * lenK, 0);
    group.add(spongeCap);
    return group;
  }

  if (archetype === 'afro_classic' || archetype === 'afro_puff_crown' || archetype === 'curly_sponge_top') {
    const baseR = archetype === 'afro_puff_crown' ? 0.215 : archetype === 'afro_classic' ? 0.195 : 0.158;
    const puff = new THREE.Mesh(new THREE.IcosahedronGeometry(baseR * (0.88 + lenK * 0.14), lowDetail ? 1 : 2), baseMat);
    puff.position.set(0, archetype === 'curly_sponge_top' ? 0.115 : 0.085, -0.015);
    group.add(puff);
    // Curl cluster accents
    const count = lowDetail ? 8 : 16;
    for (let i = 0; i < count; i++) {
      const phi = (i / count) * Math.PI * 2;
      const cluster = new THREE.Mesh(new THREE.SphereGeometry(0.048, 8, 8), i % 3 === 0 ? hiMat : baseMat);
      cluster.position.set(Math.cos(phi) * baseR * 0.72, 0.1 + (i % 3) * 0.04, Math.sin(phi) * baseR * 0.72 - 0.01);
      group.add(cluster);
    }
    return group;
  }

  if (archetype === 'cornrows') {
    // 7 tight parallel braided rows running front-to-back over crown
    for (let i = -3; i <= 3; i += strandStep) {
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(i * 0.034, 0.085, 0.115),
        new THREE.Vector3(i * 0.038, 0.168, 0.0),
        new THREE.Vector3(i * 0.036, 0.095, -0.145),
        new THREE.Vector3(i * 0.032, -0.02 - 0.08 * lenK, -0.155),
      ]);
      const row = new THREE.Mesh(new THREE.TubeGeometry(curve, 12, 0.015, 6, false), i % 2 === 0 ? baseMat : hiMat);
      group.add(row);
    }
    return group;
  }

  if (archetype === 'bantu_knots') {
    const positions = [
      [0, 0.185, 0.05],
      [-0.1, 0.165, 0.04],
      [0.1, 0.165, 0.04],
      [-0.13, 0.105, -0.04],
      [0.13, 0.105, -0.04],
      [0, 0.165, -0.08],
      [-0.08, 0.08, -0.13],
      [0.08, 0.08, -0.13],
    ];
    positions.forEach(([x, y, z], i) => {
      const knot = new THREE.Mesh(new THREE.ConeGeometry(0.042, 0.068 * lenK, 10), i % 2 === 0 ? baseMat : hiMat);
      knot.position.set(x, y, z);
      knot.lookAt(x * 3, y * 3, z * 3);
      knot.rotateX(Math.PI / 2);
      group.add(knot);
    });
    return group;
  }

  if (archetype === 'braided_high_bun' || archetype === 'high_sleek_ponytail') {
    if (archetype === 'braided_high_bun') {
      const bun = new THREE.Mesh(new THREE.TorusGeometry(0.068, 0.036, 10, 18), baseMat);
      bun.rotation.x = Math.PI / 2;
      bun.position.set(0, 0.205, -0.03);
      group.add(bun);
      const topKnot = new THREE.Mesh(new THREE.SphereGeometry(0.06, 12, 10), hiMat);
      topKnot.position.set(0, 0.22, -0.03);
      group.add(topKnot);
    } else {
      // Sleek high ponytail flowing down back
      const tie = new THREE.Mesh(new THREE.TorusGeometry(0.034, 0.011, 8, 12), hiMat);
      tie.position.set(0, 0.165, -0.1);
      tie.rotation.x = 0.6;
      group.add(tie);
      const tailLen = 0.34 * lenK;
      for (let i = -2; i <= 2; i += strandStep) {
        const curve = new THREE.CatmullRomCurve3([
          new THREE.Vector3(i * 0.01, 0.16, -0.105),
          new THREE.Vector3(i * 0.025, 0.1, -0.195),
          new THREE.Vector3(i * 0.035, 0.12 - tailLen * 0.6, -0.22),
          new THREE.Vector3(i * 0.028, 0.12 - tailLen, -0.19),
        ]);
        const tail = new THREE.Mesh(new THREE.TubeGeometry(curve, 12, 0.026, 7, false), i === 0 ? hiMat : baseMat);
        group.add(tail);
      }
    }
    return group;
  }

  if (
    archetype === 'freeform_dreads' ||
    archetype === 'two_strand_twists' ||
    archetype === 'short_locs' ||
    archetype === 'long_locs' ||
    archetype === 'box_braids_masc' ||
    archetype === 'box_braids_long' ||
    archetype === 'goddess_locs' ||
    archetype === 'short_butterfly_locs'
  ) {
    const isLong = archetype === 'long_locs' || archetype === 'box_braids_long' || archetype === 'goddess_locs';
    const isSpikyFreeform = archetype === 'freeform_dreads';
    const strandCount = lowDetail ? 14 : 26;
    const dropLen = (isLong ? 0.38 : archetype === 'short_locs' ? 0.13 : 0.22) * lenK;
    const radius = archetype === 'short_butterfly_locs' || isSpikyFreeform ? 0.019 : 0.013;

    for (let i = 0; i < strandCount; i++) {
      const angle = (i / strandCount) * Math.PI * 2;
      // Keep face clear on front-center unless bangs/hangtime
      const isFrontCenter = Math.cos(angle) > 0.72 && Math.abs(Math.sin(angle)) < 0.48;
      if (isFrontCenter && !isSpikyFreeform && archetype !== 'two_strand_twists' && archetype !== 'box_braids_masc') {
        continue;
      }
      const rx = Math.sin(angle);
      const rz = Math.cos(angle);
      const startR = 0.125;
      const mat = i % 3 === 0 ? hiMat : baseMat;

      if (isSpikyFreeform) {
        const spike = new THREE.Mesh(new THREE.ConeGeometry(radius * 1.15, 0.14 * lenK, 7), mat);
        spike.position.set(rx * 0.13, 0.13 + (i % 3) * 0.03, rz * 0.13);
        spike.rotation.z = -rx * 0.75;
        spike.rotation.x = rz * 0.75;
        group.add(spike);
      } else {
        const wave = archetype === 'goddess_locs' || archetype === 'short_butterfly_locs' ? 0.025 : 0.008;
        const curve = new THREE.CatmullRomCurve3([
          new THREE.Vector3(rx * startR * 0.65, 0.145, rz * startR * 0.65),
          new THREE.Vector3(rx * (startR + 0.03), 0.09, rz * (startR + 0.03)),
          new THREE.Vector3(rx * (startR + 0.045 + wave), 0.06 - dropLen * 0.5, rz * (startR + 0.045) - (rz > 0 ? 0.01 : 0.03)),
          new THREE.Vector3(rx * (startR + 0.035), 0.06 - dropLen, rz * (startR + 0.035) - (rz > 0 ? 0.0 : 0.04)),
        ]);
        const strand = new THREE.Mesh(new THREE.TubeGeometry(curve, 10, radius, 6, false), mat);
        group.add(strand);
      }
    }
    return group;
  }

  // Flowing / Lace-Front / Silk Press / Bob / Curly Volume / Straight Slick Flow
  const isBob = archetype === 'chin_length_bob';
  const isSlick = archetype === 'straight_slick_flow';
  const isCurly = archetype === 'curly_volume_crown' || archetype === 'lace_front_body_wave';
  const drop = (isBob ? 0.19 : isSlick ? 0.15 : 0.42) * lenK;
  const panelCount = lowDetail ? 9 : 16;

  for (let i = 0; i < panelCount; i++) {
    const t = i / (panelCount - 1);
    // Wrap from left temple around back to right temple (-125 deg to +125 deg around -Z)
    const angle = Math.PI + (t - 0.5) * Math.PI * 1.48;
    const rx = Math.sin(angle);
    const rz = Math.cos(angle);
    const flare = isCurly ? 0.055 : isBob ? 0.018 : 0.032;
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(rx * 0.08, 0.155, rz * 0.08),
      new THREE.Vector3(rx * 0.155, 0.08, rz * 0.155),
      new THREE.Vector3(rx * (0.165 + flare), 0.06 - drop * 0.52, rz * (0.165 + flare) - 0.02),
      new THREE.Vector3(rx * (0.16 + flare * 0.7), 0.06 - drop, rz * (0.16 + flare * 0.7) - 0.025),
    ]);
    const sheet = new THREE.Mesh(
      new THREE.TubeGeometry(curve, 12, isCurly ? 0.034 : 0.026, 7, false),
      i % 4 === 0 ? hiMat : baseMat
    );
    group.add(sheet);
  }
  return group;
}

// ================== ARTICULATED HUMAN RIG & MODULAR CLOTHING BUILDER ==================

export interface ArticulatedAvatarRig {
  root: THREE.Group;
  hips: THREE.Group;
  spine: THREE.Group;
  head: THREE.Group;
  leftShoulder: THREE.Group;
  rightShoulder: THREE.Group;
  leftHip: THREE.Group;
  rightHip: THREE.Group;
  speakingSprite: THREE.Sprite;
  nameSprite: THREE.Sprite;
  dispose: () => void;
}

function makeMaterialForClothing(item: ClothingCatalogItem, customColor?: string): THREE.MeshStandardMaterial {
  const primary = customColor || item.primaryColor;
  const tex = getFabricTexture(primary, item.secondaryColor, item.accentColor, item.pattern, item.brand);
  const isMetal = item.pattern === 'metallic_gold' || item.pattern === 'iced_diamond' || ['chain', 'watch', 'rings', 'bracelet'].includes(item.slot);
  return new THREE.MeshStandardMaterial({
    map: tex,
    roughness: isMetal ? 0.22 : item.pattern === 'quilted_puffer' ? 0.45 : 0.78,
    metalness: isMetal ? 0.85 : item.pattern === 'quilted_puffer' ? 0.15 : 0.05,
  });
}

function createNameplateSprite(label: string, level: number): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 320;
  canvas.height = 72;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = 'rgba(8, 8, 20, 0.82)';
    ctx.strokeStyle = 'rgba(168, 85, 247, 0.75)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(6, 10, 308, 52, 24);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 22px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(label.slice(0, 18), 160, 44);

    ctx.fillStyle = '#f5c542';
    ctx.font = 'bold 14px sans-serif';
    ctx.fillText(`LVL ${level}`, 276, 42);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(1.25, 0.28, 1);
  return sprite;
}

function createSpeakingMicSprite(): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 160;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = 'rgba(0, 229, 255, 0.92)';
    ctx.beginPath();
    ctx.roundRect(8, 8, 144, 48, 24);
    ctx.fill();
    ctx.fillStyle = '#06060d';
    ctx.font = 'bold 22px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('LIVE MIC', 80, 40);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(0.66, 0.26, 1);
  sprite.visible = false;
  return sprite;
}

export function buildArticulatedAvatar(
  cfg: AvatarConfig,
  options: { displayName?: string; level?: number; showNameplate?: boolean; lowDetail?: boolean } = {}
): ArticulatedAvatarRig {
  const { displayName = 'Player', level = 1, showNameplate = false, lowDetail = false } = options;
  const m = computeBodyMetrics(cfg);

  const root = new THREE.Group();
  root.scale.setScalar(m.height);

  const hips = new THREE.Group();
  hips.position.set(0, 0.92, 0);
  root.add(hips);

  const spine = new THREE.Group();
  spine.position.set(0, 0.08, 0);
  hips.add(spine);

  const head = new THREE.Group();
  head.position.set(0, m.torsoHeight + 0.14, 0);
  spine.add(head);

  const leftShoulder = new THREE.Group();
  leftShoulder.position.set(-m.shoulderHalfW, m.torsoHeight - 0.04, 0);
  spine.add(leftShoulder);

  const rightShoulder = new THREE.Group();
  rightShoulder.position.set(m.shoulderHalfW, m.torsoHeight - 0.04, 0);
  spine.add(rightShoulder);

  const leftHip = new THREE.Group();
  leftHip.position.set(-m.hipR * 0.56, -0.04, 0);
  hips.add(leftHip);

  const rightHip = new THREE.Group();
  rightHip.position.set(m.hipR * 0.56, -0.04, 0);
  hips.add(rightHip);

  // Skin materials (base + optional tattoo canvas overlays)
  const skinMat = new THREE.MeshStandardMaterial({ color: cfg.skinTone, roughness: 0.64, metalness: 0.02 });
  const torsoInkTex = getSkinWithTattooTexture(cfg.skinTone, cfg.tattooId, 'torso');
  const torsoSkinMat = torsoInkTex
    ? new THREE.MeshStandardMaterial({ map: torsoInkTex, roughness: 0.64, metalness: 0.02 })
    : skinMat;
  const armInkTex = getSkinWithTattooTexture(cfg.skinTone, cfg.tattooId, 'arm');
  const armSkinMat = armInkTex
    ? new THREE.MeshStandardMaterial({ map: armInkTex, roughness: 0.64, metalness: 0.02 })
    : skinMat;
  const neckInkTex = getSkinWithTattooTexture(cfg.skinTone, cfg.tattooId, 'neck');
  const neckSkinMat = neckInkTex
    ? new THREE.MeshStandardMaterial({ map: neckInkTex, roughness: 0.64, metalness: 0.02 })
    : skinMat;

  // Pelvis / Hips mesh
  const pelvisMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(m.waistR * 0.96, m.hipR, 0.18, 18),
    skinMat
  );
  pelvisMesh.scale.set(1.0, 1.0, 0.72);
  hips.add(pelvisMesh);

  // Anatomical sculpted torso (chest -> waist Lathe profile)
  const torsoPts = [
    new THREE.Vector2(m.waistR * 0.94, 0.0),
    new THREE.Vector2(m.waistR * 0.96, 0.14),
    new THREE.Vector2(m.chestR * 0.96, 0.34),
    new THREE.Vector2(m.chestR * 1.02, 0.46),
    new THREE.Vector2(m.chestR * 0.74, 0.54),
  ];
  const torsoMesh = new THREE.Mesh(new THREE.LatheGeometry(torsoPts, 20), torsoSkinMat);
  torsoMesh.scale.set(1.08, 1.0, 0.74);
  spine.add(torsoMesh);

  // Neck
  const neckMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.068, 0.13, 14), neckSkinMat);
  neckMesh.position.set(0, m.torsoHeight + 0.04, 0);
  spine.add(neckMesh);

  // Sculpted Head + Face Texture (rotated so UV center 0.5 faces +Z forward!)
  const faceMat = new THREE.MeshStandardMaterial({
    map: getFaceTexture(cfg),
    roughness: 0.58,
    metalness: 0.02,
  });
  const headSphere = new THREE.Mesh(new THREE.SphereGeometry(0.142, 24, 20), faceMat);
  headSphere.rotation.y = -Math.PI / 2;
  headSphere.scale.set(m.headScaleX * 0.96, m.headScaleY * 1.04, 0.98);
  head.add(headSphere);

  // Sculpted 3D Nose & Ears for true 360-degree human profile depth
  const noseMesh = new THREE.Mesh(
    new THREE.ConeGeometry(0.017 * cfg.noseWidth, 0.044, 8),
    skinMat
  );
  noseMesh.position.set(0, -0.008, 0.142);
  noseMesh.rotation.x = Math.PI * 0.44;
  head.add(noseMesh);

  for (const side of [-1, 1]) {
    const ear = new THREE.Mesh(new THREE.SphereGeometry(0.024, 10, 8), skinMat);
    ear.scale.set(0.5, 1.15, 0.75);
    ear.position.set(side * 0.136 * m.headScaleX, -0.005, -0.006);
    head.add(ear);
  }

  // 3D Piercings anchored directly to exact head coordinates
  if (cfg.piercingId !== 'none' && !lowDetail) {
    const isGold = cfg.piercingId.includes('gold');
    const isIced = cfg.piercingId.includes('diamond') || cfg.piercingId.includes('iced');
    const pMat = new THREE.MeshStandardMaterial({
      color: isGold ? '#f5c542' : isIced ? '#e0f2fe' : '#e2e8f0',
      roughness: 0.12,
      metalness: 0.92,
      emissive: isIced ? '#38bdf8' : '#000000',
      emissiveIntensity: isIced ? 0.25 : 0,
    });
    if (cfg.piercingId.includes('studs') || cfg.piercingId.includes('iced') || cfg.piercingId.includes('silver_stack')) {
      for (const side of [-1, 1]) {
        const stud = new THREE.Mesh(new THREE.OctahedronGeometry(0.011, 0), pMat);
        stud.position.set(side * 0.143 * m.headScaleX, -0.024, 0.004);
        head.add(stud);
      }
    }
    if (cfg.piercingId.includes('hoops') || cfg.piercingId.includes('cuff')) {
      for (const side of [-1, 1]) {
        const hoop = new THREE.Mesh(new THREE.TorusGeometry(0.026, 0.004, 8, 16), pMat);
        hoop.rotation.y = Math.PI / 2;
        hoop.position.set(side * 0.145 * m.headScaleX, -0.045, 0.0);
        head.add(hoop);
      }
    }
    if (cfg.piercingId.includes('septum')) {
      const sep = new THREE.Mesh(new THREE.TorusGeometry(0.011, 0.003, 6, 12), pMat);
      sep.position.set(0, -0.028, 0.144);
      head.add(sep);
    }
    if (cfg.piercingId.includes('nose') || cfg.piercingId.includes('iced')) {
      const nStud = new THREE.Mesh(new THREE.SphereGeometry(0.0055, 8, 8), pMat);
      nStud.position.set(0.015, -0.02, 0.144);
      head.add(nStud);
    }
    if (cfg.piercingId === 'lip_ring') {
      const lRing = new THREE.Mesh(new THREE.TorusGeometry(0.009, 0.0025, 6, 12), pMat);
      lRing.rotation.y = Math.PI / 2;
      lRing.position.set(-0.024, -0.056, 0.132);
      head.add(lRing);
    }
    if (cfg.piercingId === 'eyebrow_bar') {
      const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.0028, 0.0028, 0.024, 6), pMat);
      bar.rotation.z = 0.25;
      bar.position.set(0.056, 0.044, 0.134);
      head.add(bar);
    }
  }

  // Arms & Hands
  const buildArm = (pivot: THREE.Group, isRight: boolean) => {
    const mat = isRight || cfg.tattooId === 'dual_cyber' || cfg.tattooId === 'full_street_ink' ? armSkinMat : skinMat;
    const upper = new THREE.Mesh(new THREE.CapsuleGeometry(m.upperArmR, 0.24, 6, 12), mat);
    upper.position.set(0, -0.14, 0);
    pivot.add(upper);

    const lower = new THREE.Mesh(new THREE.CapsuleGeometry(m.forearmR, 0.23, 6, 12), mat);
    lower.position.set(0, -0.42, 0.015);
    pivot.add(lower);

    const hand = new THREE.Mesh(new THREE.SphereGeometry(m.forearmR * 1.05, 10, 8), skinMat);
    hand.scale.set(0.82, 1.15, 0.65);
    hand.position.set(0, -0.58, 0.025);
    pivot.add(hand);
  };
  buildArm(leftShoulder, false);
  buildArm(rightShoulder, true);

  // Legs & Feet
  const buildLeg = (pivot: THREE.Group) => {
    const thigh = new THREE.Mesh(new THREE.CapsuleGeometry(m.thighR, 0.32, 6, 14), skinMat);
    thigh.position.set(0, -0.22, 0);
    pivot.add(thigh);

    const shin = new THREE.Mesh(new THREE.CapsuleGeometry(m.shinR, 0.34, 6, 12), skinMat);
    shin.position.set(0, -0.62, -0.01);
    pivot.add(shin);

    const foot = new THREE.Mesh(new THREE.BoxGeometry(0.092, 0.065, 0.21), skinMat);
    foot.position.set(0, -0.85, 0.045);
    pivot.add(foot);
  };
  buildLeg(leftHip);
  buildLeg(rightHip);

  // ================== HAIR (360 SELECTABLE VARIATIONS, ALL 24 3D ARCHETYPES) ==================
  const hairItem = HAIR_BY_ID[cfg.hairId];
  const hairArchetype: HairArchetypeId = hairItem?.archetype || 'taper_fade';
  const hairBaseCol = cfg.hairColorOverride || hairItem?.baseColor || '#131318';
  const hairHiCol = cfg.hairHighlightOverride || hairItem?.highlightColor || '#272736';
  const hairLen = cfg.hairLengthOverride || hairItem?.length || 'medium';
  const hairTex = cfg.hairTextureOverride || hairItem?.texture || 'coily';
  const hairGroup = buildHairGroup(hairArchetype, hairBaseCol, hairHiCol, hairLen, hairTex, lowDetail);
  head.add(hairGroup);

  // ================== MODULAR CLOTHING FITTED PARAMETRICALLY TO BODY METRICS ==================
  const fullItem = cfg.equipped.full_outfit ? CLOTHING_BY_ID[cfg.equipped.full_outfit] : undefined;
  const topItem = fullItem ? undefined : cfg.equipped.top ? CLOTHING_BY_ID[cfg.equipped.top] : undefined;
  const bottomItem = fullItem ? undefined : cfg.equipped.bottom ? CLOTHING_BY_ID[cfg.equipped.bottom] : undefined;
  const outerItem = cfg.equipped.outerwear ? CLOTHING_BY_ID[cfg.equipped.outerwear] : undefined;
  const shoeItem = cfg.equipped.footwear ? CLOTHING_BY_ID[cfg.equipped.footwear] : undefined;

  // Helper to attach sleeved garment on torso + arms at exact radial layer offset (zero clipping!)
  const attachTopLayer = (item: ClothingCatalogItem, layerOffset: number, customColor?: string) => {
    const mat = makeMaterialForClothing(item, customColor);
    const model = item.modelId;
    const isCropped = model === 'crop_top' || model === 'corset_top';
    const isPuffer = model === 'puffer_jacket';
    const isHoodie = model === 'oversized_hoodie';
    const isSleeveless = model === 'fitted_tank' || model === 'corset_top' || model === 'bodycon_dress';
    const isShortSleeve = model === 'graphic_tee';
    const pad = layerOffset + (isPuffer ? 0.026 : isHoodie ? 0.014 : 0);

    const pts = [
      new THREE.Vector2(m.waistR * 0.98 + pad, isCropped ? 0.15 : -0.03),
      new THREE.Vector2(m.waistR * 1.0 + pad, 0.16),
      new THREE.Vector2(m.chestR * 1.0 + pad, 0.36),
      new THREE.Vector2(m.chestR * 1.05 + pad, 0.48),
      new THREE.Vector2(m.chestR * 0.8 + pad * 0.7, 0.555),
    ];
    const shell = new THREE.Mesh(new THREE.LatheGeometry(pts, 20), mat);
    shell.scale.set(1.09, 1.0, 0.76);
    spine.add(shell);

    // Hoodie hood / blazer collar lapel / puffer collar
    if (isHoodie) {
      const hood = new THREE.Mesh(new THREE.TorusGeometry(0.115, 0.038, 10, 18), mat);
      hood.rotation.x = Math.PI / 2.2;
      hood.position.set(0, 0.54, -0.055);
      spine.add(hood);
    } else if (model === 'luxury_blazer' || model === 'luxury_suit_set' || model === 'denim_jacket' || model === 'varsity_jacket' || isPuffer) {
      const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.088, 0.105, 0.075, 16, 1, true), mat);
      collar.position.set(0, 0.56, -0.01);
      spine.add(collar);
    }

    if (!isSleeveless) {
      const sleeveLen = isShortSleeve ? 0.2 : 0.44;
      const sleeveY = isShortSleeve ? -0.11 : -0.23;
      const sleeveR = m.upperArmR + pad * 0.85 + (isPuffer ? 0.015 : 0.008);
      for (const pivot of [leftShoulder, rightShoulder]) {
        const sleeve = new THREE.Mesh(new THREE.CapsuleGeometry(sleeveR, sleeveLen, 6, 12), mat);
        sleeve.position.set(0, sleeveY, 0.005);
        pivot.add(sleeve);
      }
    }
  };

  // Helper to attach bottom garment (jeans/cargos/sweatpants/trousers/leggings/skirt)
  const attachBottomLayer = (item: ClothingCatalogItem, customColor?: string) => {
    const mat = makeMaterialForClothing(item, customColor);
    const model = item.modelId;

    // Waist/hip band
    const hipShell = new THREE.Mesh(
      new THREE.CylinderGeometry(m.waistR * 1.02 + 0.014, m.hipR + 0.016, 0.21, 18),
      mat
    );
    hipShell.scale.set(1.02, 1.0, 0.75);
    hipShell.position.set(0, 0.0, 0);
    hips.add(hipShell);

    if (model === 'pleated_skirt' || model === 'bodycon_dress') {
      const skirtLen = model === 'bodycon_dress' ? 0.56 : 0.36;
      const flare = model === 'pleated_skirt' ? 0.065 : 0.012;
      const skirt = new THREE.Mesh(
        new THREE.CylinderGeometry(m.hipR + 0.015, m.hipR + flare, skirtLen, 22),
        mat
      );
      skirt.scale.set(1.02, 1.0, 0.78);
      skirt.position.set(0, -skirtLen * 0.5 - 0.02, 0);
      hips.add(skirt);
      return;
    }

    const baggy = model === 'cargo_pants' || model === 'sweatpants' ? 0.022 : model === 'leggings' ? 0.007 : 0.014;
    for (const pivot of [leftHip, rightHip]) {
      const upperLeg = new THREE.Mesh(new THREE.CapsuleGeometry(m.thighR + baggy, 0.33, 6, 14), mat);
      upperLeg.position.set(0, -0.22, 0);
      pivot.add(upperLeg);

      const lowerLeg = new THREE.Mesh(new THREE.CapsuleGeometry(m.shinR + baggy * 0.9, 0.35, 6, 12), mat);
      lowerLeg.position.set(0, -0.61, -0.01);
      pivot.add(lowerLeg);

      // Cargo pockets on sides!
      if (model === 'cargo_pants' && !lowDetail) {
        const pocket = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.11, 0.09), mat);
        pocket.position.set(pivot === leftHip ? -(m.thighR + baggy + 0.01) : m.thighR + baggy + 0.01, -0.32, 0.01);
        pivot.add(pocket);
      }
    }
  };

  if (fullItem) {
    attachTopLayer(fullItem, 0.014, cfg.customColors.full_outfit);
    attachBottomLayer(fullItem, cfg.customColors.full_outfit);
  } else {
    if (topItem) attachTopLayer(topItem, 0.014, cfg.customColors.top);
    if (bottomItem) attachBottomLayer(bottomItem, cfg.customColors.bottom);
  }
  if (outerItem) {
    attachTopLayer(outerItem, 0.034, cfg.customColors.outerwear);
  }

  // Footwear (High-tops, Chunky Runners, Combat Boots, Loafers)
  if (shoeItem) {
    const shoeMat = makeMaterialForClothing(shoeItem, cfg.customColors.footwear);
    const soleMat = new THREE.MeshStandardMaterial({ color: shoeItem.accentColor || '#f8fafc', roughness: 0.55 });
    const isBoot = shoeItem.modelId === 'combat_boots';
    const isHigh = shoeItem.modelId === 'high_top_sneakers' || isBoot;
    const isChunky = shoeItem.modelId === 'chunky_runners';

    for (const pivot of [leftHip, rightHip]) {
      const sole = new THREE.Mesh(
        new THREE.BoxGeometry(0.112, isChunky ? 0.042 : 0.028, 0.245),
        soleMat
      );
      sole.position.set(0, -0.875, 0.048);
      pivot.add(sole);

      const upperShoe = new THREE.Mesh(
        new THREE.BoxGeometry(0.106, isHigh ? 0.115 : 0.072, 0.23),
        shoeMat
      );
      upperShoe.position.set(0, isHigh ? -0.81 : -0.835, 0.044);
      pivot.add(upperShoe);
    }
  }

  // ================== 3D ACCESSORIES & JEWELRY ==================
  if (cfg.equipped.chain && CLOTHING_BY_ID[cfg.equipped.chain]) {
    const ch = CLOTHING_BY_ID[cfg.equipped.chain];
    const chMat = makeMaterialForClothing(ch, cfg.customColors.chain);
    const chainRing = new THREE.Mesh(new THREE.TorusGeometry(0.11, ch.modelId === 'cuban_chain' ? 0.015 : 0.01, 10, 22), chMat);
    chainRing.rotation.x = Math.PI / 2.25;
    chainRing.position.set(0, 0.485, 0.065);
    spine.add(chainRing);
    if (ch.modelId === 'iced_pendant_chain') {
      const pendant = new THREE.Mesh(new THREE.OctahedronGeometry(0.036, 0), chMat);
      pendant.position.set(0, 0.39, 0.175);
      spine.add(pendant);
    }
  }

  if (cfg.equipped.watch && CLOTHING_BY_ID[cfg.equipped.watch] && !lowDetail) {
    const wItem = CLOTHING_BY_ID[cfg.equipped.watch];
    const wMat = makeMaterialForClothing(wItem, cfg.customColors.watch);
    const band = new THREE.Mesh(new THREE.TorusGeometry(m.forearmR + 0.008, 0.008, 8, 16), wMat);
    band.rotation.x = Math.PI / 2;
    band.position.set(0, -0.52, 0.02);
    leftShoulder.add(band);
    const dial = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.012, 12), wMat);
    dial.rotation.z = Math.PI / 2;
    dial.position.set(-(m.forearmR + 0.01), -0.52, 0.02);
    leftShoulder.add(dial);
  }

  if (cfg.equipped.bracelet && CLOTHING_BY_ID[cfg.equipped.bracelet] && !lowDetail) {
    const bItem = CLOTHING_BY_ID[cfg.equipped.bracelet];
    const bMat = makeMaterialForClothing(bItem, cfg.customColors.bracelet);
    const br = new THREE.Mesh(new THREE.TorusGeometry(m.forearmR + 0.008, 0.007, 8, 16), bMat);
    br.rotation.x = Math.PI / 2;
    br.position.set(0, -0.52, 0.02);
    rightShoulder.add(br);
  }

  if (cfg.equipped.rings && CLOTHING_BY_ID[cfg.equipped.rings] && !lowDetail) {
    const rItem = CLOTHING_BY_ID[cfg.equipped.rings];
    const rMat = makeMaterialForClothing(rItem, cfg.customColors.rings);
    for (const pivot of [leftShoulder, rightShoulder]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.014, 0.004, 6, 12), rMat);
      ring.position.set(0, -0.605, 0.036);
      pivot.add(ring);
    }
  }

  if (cfg.equipped.eyewear && CLOTHING_BY_ID[cfg.equipped.eyewear]) {
    const ew = CLOTHING_BY_ID[cfg.equipped.eyewear];
    const frameMat = makeMaterialForClothing(ew, cfg.customColors.eyewear);
    const lensMat = new THREE.MeshStandardMaterial({
      color: '#090915',
      roughness: 0.08,
      metalness: 0.9,
      transparent: true,
      opacity: 0.88,
    });
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.165, 0.046, 0.024), lensMat);
    visor.position.set(0, 0.016, 0.145);
    head.add(visor);
    const topBar = new THREE.Mesh(new THREE.BoxGeometry(0.175, 0.01, 0.028), frameMat);
    topBar.position.set(0, 0.04, 0.146);
    head.add(topBar);
  }

  if (cfg.equipped.hat && CLOTHING_BY_ID[cfg.equipped.hat]) {
    const hItem = CLOTHING_BY_ID[cfg.equipped.hat];
    const hMat = makeMaterialForClothing(hItem, cfg.customColors.hat);
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.162, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.54), hMat);
    dome.position.set(0, 0.042, 0);
    head.add(dome);
    if (hItem.modelId === 'snapback_cap') {
      const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.165, 0.012, 16, 1, false, -0.9, 1.8), hMat);
      brim.position.set(0, 0.044, 0.075);
      head.add(brim);
    } else {
      const cuff = new THREE.Mesh(new THREE.TorusGeometry(0.155, 0.022, 8, 18), hMat);
      cuff.rotation.x = Math.PI / 2;
      cuff.position.set(0, 0.044, 0);
      head.add(cuff);
    }
  }

  if (cfg.equipped.bag && CLOTHING_BY_ID[cfg.equipped.bag]) {
    const bagItem = CLOTHING_BY_ID[cfg.equipped.bag];
    const bagMat = makeMaterialForClothing(bagItem, cfg.customColors.bag);
    const bagBody = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.18, 0.22), bagMat);
    bagBody.position.set(0.04, -0.66, 0.03);
    rightShoulder.add(bagBody);
    const handle = new THREE.Mesh(new THREE.TorusGeometry(0.055, 0.008, 6, 14, Math.PI), bagMat);
    handle.rotation.y = Math.PI / 2;
    handle.position.set(0.04, -0.57, 0.03);
    rightShoulder.add(handle);
  }

  // Nameplate & Speaking Indicator above head
  const nameSprite = createNameplateSprite(displayName, level);
  nameSprite.position.set(0, 0.36, 0);
  nameSprite.visible = showNameplate;
  head.add(nameSprite);

  const speakingSprite = createSpeakingMicSprite();
  speakingSprite.position.set(0, 0.55, 0);
  head.add(speakingSprite);

  // Enable real-time shadow casting & receiving for realistic grounded characters
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.castShadow = !lowDetail;
      obj.receiveShadow = true;
    }
  });

  const dispose = () => {
    root.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const mt of mats) mt.dispose();
      } else if (obj instanceof THREE.Sprite) {
        obj.material.map?.dispose();
        obj.material.dispose();
      }
    });
  };

  return {
    root,
    hips,
    spine,
    head,
    leftShoulder,
    rightShoulder,
    leftHip,
    rightHip,
    speakingSprite,
    nameSprite,
    dispose,
  };
}

/**
 * Shared skeletal animation updater (60fps idle breathing, natural walk cycle,
 * athletic running/sprint cycle, mid-air jumping pose, emotes, and speaking pulse).
 */
export function animateAvatarRig(
  rig: ArticulatedAvatarRig,
  timeSec: number,
  state: {
    moving: boolean;
    running?: boolean;
    jumping?: boolean;
    verticalVel?: number;
    emote?: '' | 'wave' | 'hype';
    speaking?: boolean;
  }
) {
  if (state.jumping) {
    // Athletic jump arc: tuck hips/legs slightly and raise arms naturally
    const rising = (state.verticalVel ?? 0) > 0;
    rig.leftHip.rotation.x += ((rising ? -0.58 : -0.24) - rig.leftHip.rotation.x) * 0.25;
    rig.rightHip.rotation.x += ((rising ? 0.36 : 0.14) - rig.rightHip.rotation.x) * 0.25;
    rig.leftShoulder.rotation.x += ((-0.85) - rig.leftShoulder.rotation.x) * 0.22;
    rig.rightShoulder.rotation.x += ((-0.65) - rig.rightShoulder.rotation.x) * 0.22;
    rig.leftShoulder.rotation.z = 0.28;
    rig.rightShoulder.rotation.z = -0.28;
    rig.spine.rotation.x += ((rising ? 0.14 : -0.06) - rig.spine.rotation.x) * 0.22;
    rig.hips.position.y = 0.92;
  } else if (state.moving) {
    const isRun = Boolean(state.running);
    const freq = isRun ? 12.8 : 8.4;
    const stride = isRun ? 0.86 : 0.56;
    const armStride = isRun ? 0.95 : 0.68;
    const phase = timeSec * freq;
    const swing = Math.sin(phase) * stride;

    rig.leftHip.rotation.x = swing;
    rig.rightHip.rotation.x = -swing;
    rig.leftShoulder.rotation.x = -Math.sin(phase) * armStride;
    rig.rightShoulder.rotation.x = Math.sin(phase) * armStride;
    rig.leftShoulder.rotation.z = isRun ? 0.16 : 0.08;
    rig.rightShoulder.rotation.z = isRun ? -0.16 : -0.08;
    rig.hips.position.y = 0.92 + Math.abs(Math.sin(phase)) * (isRun ? 0.06 : 0.032);
    rig.spine.rotation.y = Math.sin(phase) * (isRun ? 0.12 : 0.065);
    rig.spine.rotation.x += ((isRun ? 0.16 : 0.04) - rig.spine.rotation.x) * 0.2;
    rig.head.rotation.y *= 0.85;
  } else {
    // Natural idle breathing & subtle ambient head glance
    const breath = Math.sin(timeSec * 2.0);
    rig.leftHip.rotation.x *= 0.82;
    rig.rightHip.rotation.x *= 0.82;
    rig.hips.position.y = 0.92 + breath * 0.009;
    rig.spine.rotation.y *= 0.86;
    rig.spine.rotation.x *= 0.82;
    rig.head.rotation.y = Math.sin(timeSec * 0.65) * 0.08;

    if (state.emote === 'wave') {
      rig.rightShoulder.rotation.x = -2.35;
      rig.rightShoulder.rotation.z = -0.45 + Math.sin(timeSec * 9) * 0.32;
      rig.leftShoulder.rotation.x *= 0.85;
      rig.leftShoulder.rotation.z = 0.08;
    } else if (state.emote === 'hype') {
      rig.leftShoulder.rotation.x = -2.4 + Math.sin(timeSec * 10) * 0.22;
      rig.rightShoulder.rotation.x = -2.4 + Math.cos(timeSec * 10) * 0.22;
      rig.leftShoulder.rotation.z = 0.24;
      rig.rightShoulder.rotation.z = -0.24;
      rig.hips.position.y = 0.92 + Math.abs(Math.sin(timeSec * 5)) * 0.07;
    } else {
      rig.leftShoulder.rotation.x *= 0.85;
      rig.rightShoulder.rotation.x *= 0.85;
      rig.leftShoulder.rotation.z = 0.08 + breath * 0.015;
      rig.rightShoulder.rotation.z = -0.08 - breath * 0.015;
    }
  }

  rig.speakingSprite.visible = Boolean(state.speaking);
  if (state.speaking) {
    const pulse = 1 + Math.sin(timeSec * 10) * 0.08;
    rig.speakingSprite.scale.set(0.66 * pulse, 0.26 * pulse, 1);
  }
}
