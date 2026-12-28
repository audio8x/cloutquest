import * as THREE from 'three';
import { CityBuildingDef } from './types';
import { CLOUT_CITY_BUILDINGS } from './catalog';
import {
  getArchitecturalConcreteTexture,
  getAsphaltTexture,
  getBrickFacadeTexture,
  getPlazaTileTexture,
  getSidewalkConcreteTexture,
  getSkyscraperGlassTexture,
  GraphicsSettings,
} from './cityAssets';

export type TimeOfDayMode = 'auto' | 'sunset' | 'day' | 'night' | 'dawn';

export interface AabbCollider {
  kind: 'aabb';
  id: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  maxY: number;
}

export interface CircleCollider {
  kind: 'circle';
  id: string;
  x: number;
  z: number;
  radius: number;
  maxY: number;
}

export type WorldCollider = AabbCollider | CircleCollider;

export interface SafeSpawnPoint {
  id: string;
  label: string;
  x: number;
  z: number;
  rotY: number;
}

// Verified, unobstructed outdoor sidewalk spawn points throughout Clout City
export const SAFE_SPAWN_POINTS: SafeSpawnPoint[] = [
  { id: 'plaza_south', label: 'Central Plaza South Sidewalk', x: 0, z: 9.2, rotY: Math.PI },
  { id: 'plaza_north', label: 'Central Plaza North Promenade', x: 0, z: -8.6, rotY: 0 },
  { id: 'plaza_east', label: 'East Boulevard Sidewalk', x: 11.5, z: 0, rotY: -Math.PI / 2 },
  { id: 'plaza_west', label: 'West Boulevard Sidewalk', x: -11.5, z: 0, rotY: Math.PI / 2 },
  { id: 'records_plaza', label: 'Clout Records Grand Entrance', x: 0, z: -22.8, rotY: 0 },
  { id: 'apartment_walk', label: 'Clout Loft Courtyard Sidewalk', x: 0, z: 20.6, rotY: Math.PI },
  { id: 'streetwear_walk', label: 'North Shopping Promenade', x: 15.5, z: -11.0, rotY: Math.PI },
  { id: 'sneaker_walk', label: 'South Shopping Promenade', x: -15.5, z: 7.5, rotY: 0 },
];

export const WORLD_BOUNDS = { minX: -44, maxX: 44, minZ: -38, maxZ: 40 };

export function isPointInsideCollider(x: number, z: number, radius: number, c: WorldCollider): boolean {
  if (c.kind === 'aabb') {
    const closestX = Math.max(c.minX, Math.min(x, c.maxX));
    const closestZ = Math.max(c.minZ, Math.min(z, c.maxZ));
    const dx = x - closestX;
    const dz = z - closestZ;
    return dx * dx + dz * dz < radius * radius;
  }
  const dx = x - c.x;
  const dz = z - c.z;
  const minDist = c.radius + radius;
  return dx * dx + dz * dz < minDist * minDist;
}

export function isPositionClear(x: number, z: number, radius: number, colliders: WorldCollider[]): boolean {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return false;
  if (x < WORLD_BOUNDS.minX + radius || x > WORLD_BOUNDS.maxX - radius) return false;
  if (z < WORLD_BOUNDS.minZ + radius || z > WORLD_BOUNDS.maxZ - radius) return false;
  for (const c of colliders) {
    if (isPointInsideCollider(x, z, radius, c)) return false;
  }
  return true;
}

/**
 * Validates any saved or requested spawn point against world bounds & solid colliders.
 * If blocked, inside a wall/building/fountain, or NaN, relocates to the nearest verified outdoor sidewalk!
 */
export function validateAndResolveSpawn(
  x: number | undefined,
  z: number | undefined,
  rotY: number | undefined,
  colliders: WorldCollider[]
): { x: number; y: number; z: number; rotY: number; relocated: boolean; label: string } {
  if (typeof x === 'number' && typeof z === 'number' && isPositionClear(x, z, 0.75, colliders)) {
    return {
      x,
      y: 0,
      z,
      rotY: Number.isFinite(rotY) ? Number(rotY) : Math.PI,
      relocated: false,
      label: 'Saved Sidewalk',
    };
  }

  // Pick nearest verified safe sidewalk spawn point
  const refX = typeof x === 'number' && Number.isFinite(x) ? x : 0;
  const refZ = typeof z === 'number' && Number.isFinite(z) ? z : 9.2;
  let best = SAFE_SPAWN_POINTS[0];
  let bestDist = Infinity;
  for (const sp of SAFE_SPAWN_POINTS) {
    if (!isPositionClear(sp.x, sp.z, 0.65, colliders)) continue;
    const d = Math.hypot(sp.x - refX, sp.z - refZ);
    if (d < bestDist) {
      bestDist = d;
      best = sp;
    }
  }
  return { x: best.x, y: 0, z: best.z, rotY: best.rotY, relocated: true, label: best.label };
}

/**
 * Computes the exact safe outdoor sidewalk position outside a building's entrance door, facing outward.
 */
export function resolveBuildingExitSpawn(
  building: CityBuildingDef,
  colliders: WorldCollider[]
): { x: number; y: number; z: number; rotY: number } {
  const dirZ = building.doorZ >= building.z ? 1 : -1;
  const targetX = building.doorX;
  const targetZ = building.doorZ + dirZ * 1.45;
  const faceOutRotY = dirZ > 0 ? 0 : Math.PI;
  if (isPositionClear(targetX, targetZ, 0.6, colliders)) {
    return { x: targetX, y: 0, z: targetZ, rotY: faceOutRotY };
  }
  // Fallback slight step further onto sidewalk
  const fallbackZ = building.doorZ + dirZ * 2.4;
  if (isPositionClear(targetX, fallbackZ, 0.6, colliders)) {
    return { x: targetX, y: 0, z: fallbackZ, rotY: faceOutRotY };
  }
  const safe = validateAndResolveSpawn(targetX, targetZ, faceOutRotY, colliders);
  return { x: safe.x, y: 0, z: safe.z, rotY: safe.rotY };
}

/**
 * Smooth axis-separated movement & wall sliding so the player never clips into buildings
 * and never freezes when walking diagonally along a wall.
 */
export function resolveSlideMovement(
  curX: number,
  curZ: number,
  nextX: number,
  nextZ: number,
  radius: number,
  colliders: WorldCollider[]
): { x: number; z: number; collided: boolean } {
  const clampX = (v: number) => Math.max(WORLD_BOUNDS.minX + radius, Math.min(WORLD_BOUNDS.maxX - radius, v));
  const clampZ = (v: number) => Math.max(WORLD_BOUNDS.minZ + radius, Math.min(WORLD_BOUNDS.maxZ - radius, v));

  const tx = clampX(nextX);
  const tz = clampZ(nextZ);

  if (isPositionClear(tx, tz, radius, colliders)) {
    return { x: tx, z: tz, collided: false };
  }
  // Slide along X axis
  if (isPositionClear(tx, curZ, radius, colliders)) {
    return { x: tx, z: curZ, collided: true };
  }
  // Slide along Z axis
  if (isPositionClear(curX, tz, radius, colliders)) {
    return { x: curX, z: tz, collided: true };
  }
  // If somehow already overlapping, push safely out to nearest safe sidewalk
  if (!isPositionClear(curX, curZ, radius * 0.8, colliders)) {
    const safe = validateAndResolveSpawn(curX, curZ, 0, colliders);
    return { x: safe.x, z: safe.z, collided: true };
  }
  return { x: curX, z: curZ, collided: true };
}

/**
 * Ray-steps from player focus to desired 3rd-person camera position so the camera pulls forward
 * smoothly and NEVER clips through buildings or walls!
 */
export function clampCameraAgainstColliders(
  focusX: number,
  focusY: number,
  focusZ: number,
  desiredX: number,
  desiredY: number,
  desiredZ: number,
  colliders: WorldCollider[]
): { x: number; y: number; z: number } {
  const steps = 14;
  let safeX = focusX;
  let safeY = focusY;
  let safeZ = focusZ;

  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const px = focusX + (desiredX - focusX) * t;
    const py = focusY + (desiredY - focusY) * t;
    const pz = focusZ + (desiredZ - focusZ) * t;

    let hit = false;
    for (const c of colliders) {
      if (py <= c.maxY + 0.35 && isPointInsideCollider(px, pz, 0.55, c)) {
        hit = true;
        break;
      }
    }
    if (hit) break;
    safeX = px;
    safeY = Math.max(0.75, py);
    safeZ = pz;
  }
  return { x: safeX, y: safeY, z: safeZ };
}

// ================== DETAILED ARCHITECTURAL & ENVIRONMENT BUILDERS ==================

export interface CityChunk {
  id: string;
  centerX: number;
  centerZ: number;
  group: THREE.Group;
}

export interface BuiltCityWorld {
  colliders: WorldCollider[];
  chunks: CityChunk[];
  doorPortals: THREE.Mesh[];
  monument: THREE.Mesh;
  recordsVinyl: THREE.Mesh | null;
  updateEnvironment: (elapsedSec: number, normalizedDayTime: number, playerX: number, playerZ: number, chunkRadius: number) => void;
  dispose: () => void;
}

function makeBuildingSignSprite(title: string, subtitle: string, accentHex: string): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createLinearGradient(0, 0, 512, 128);
    grad.addColorStop(0, 'rgba(10, 12, 22, 0.94)');
    grad.addColorStop(1, 'rgba(18, 16, 34, 0.94)');
    ctx.fillStyle = grad;
    ctx.strokeStyle = accentHex;
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.roundRect(8, 8, 496, 112, 20);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 34px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(title, 256, 56);

    ctx.fillStyle = accentHex;
    ctx.font = 'bold 18px sans-serif';
    ctx.fillText(subtitle.slice(0, 46), 256, 94);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true }));
  sprite.scale.set(8.4, 2.1, 1);
  return sprite;
}

function buildPalmTree(castShadow: boolean): THREE.Group {
  const g = new THREE.Group();

  // Concrete urban planter box
  const planter = new THREE.Mesh(
    new THREE.BoxGeometry(1.5, 0.55, 1.5),
    new THREE.MeshStandardMaterial({ color: '#787e8a', roughness: 0.88 })
  );
  planter.position.y = 0.275;
  planter.castShadow = castShadow;
  planter.receiveShadow = true;
  g.add(planter);

  const soil = new THREE.Mesh(
    new THREE.BoxGeometry(1.24, 0.1, 1.24),
    new THREE.MeshStandardMaterial({ color: '#3b2b1e', roughness: 0.96 })
  );
  soil.position.y = 0.54;
  g.add(soil);

  // Tapered slightly curved palm trunk segments
  const trunkMat = new THREE.MeshStandardMaterial({ color: '#7c5d41', roughness: 0.92 });
  let curY = 0.55;
  let curX = 0;
  for (let i = 0; i < 6; i++) {
    const segH = 0.95;
    const rTop = 0.18 - i * 0.016;
    const rBot = 0.22 - i * 0.016;
    const seg = new THREE.Mesh(new THREE.CylinderGeometry(rTop, rBot, segH, 8), trunkMat);
    seg.position.set(curX, curY + segH / 2, 0);
    seg.rotation.z = -0.05 * i;
    seg.castShadow = castShadow;
    g.add(seg);
    curY += segH - 0.04;
    curX += 0.055 * i;
  }

  // Lush coastal palm fronds
  const frondMat = new THREE.MeshStandardMaterial({
    color: '#2d7a47',
    roughness: 0.72,
    side: THREE.DoubleSide,
  });
  const crown = new THREE.Group();
  crown.position.set(curX, curY + 0.1, 0);
  for (let i = 0; i < 7; i++) {
    const angle = (i / 7) * Math.PI * 2;
    const frondPivot = new THREE.Group();
    frondPivot.rotation.y = angle;
    const blade = new THREE.Mesh(new THREE.ConeGeometry(0.46, 2.55, 4), frondMat);
    blade.scale.set(0.85, 1, 0.16);
    blade.rotation.z = -Math.PI * 0.36;
    blade.position.set(1.12, 0.18, 0);
    blade.castShadow = castShadow;
    frondPivot.add(blade);
    crown.add(frondPivot);
  }
  g.add(crown);
  return g;
}

function buildStreetlight(lampMaterials: THREE.MeshStandardMaterial[], castShadow: boolean): THREE.Group {
  const g = new THREE.Group();
  const metalMat = new THREE.MeshStandardMaterial({ color: '#272b36', metalness: 0.75, roughness: 0.35 });

  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.22, 0.55, 10), metalMat);
  base.position.y = 0.275;
  g.add(base);

  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.11, 6.0, 10), metalMat);
  pole.position.y = 3.25;
  pole.castShadow = castShadow;
  g.add(pole);

  const arm = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.09, 0.09), metalMat);
  arm.position.set(0.68, 6.2, 0);
  g.add(arm);

  const lampMat = new THREE.MeshStandardMaterial({
    color: '#fff6d6',
    emissive: '#ffcf70',
    emissiveIntensity: 1.5,
    roughness: 0.2,
  });
  lampMaterials.push(lampMat);

  const fixture = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.12, 0.24), lampMat);
  fixture.position.set(1.32, 6.12, 0);
  g.add(fixture);

  return g;
}

function buildParkedCar(bodyHex: string, castShadow: boolean): THREE.Group {
  const g = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ color: bodyHex, metalness: 0.78, roughness: 0.22 });
  const glassMat = new THREE.MeshStandardMaterial({ color: '#0f172a', metalness: 0.9, roughness: 0.1 });
  const tireMat = new THREE.MeshStandardMaterial({ color: '#111318', roughness: 0.9 });
  const rimMat = new THREE.MeshStandardMaterial({ color: '#cbd5e1', metalness: 0.88, roughness: 0.2 });

  const chassis = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.62, 4.3), bodyMat);
  chassis.position.y = 0.54;
  chassis.castShadow = castShadow;
  chassis.receiveShadow = true;
  g.add(chassis);

  const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.62, 0.56, 2.2), glassMat);
  cabin.position.set(0, 1.06, -0.15);
  cabin.castShadow = castShadow;
  g.add(cabin);

  const roof = new THREE.Mesh(new THREE.BoxGeometry(1.54, 0.08, 1.85), bodyMat);
  roof.position.set(0, 1.36, -0.18);
  g.add(roof);

  // Headlights & Taillights
  const headMat = new THREE.MeshStandardMaterial({ color: '#ffffff', emissive: '#e0f2fe', emissiveIntensity: 1.4 });
  const tailMat = new THREE.MeshStandardMaterial({ color: '#ff3b5c', emissive: '#ff2442', emissiveIntensity: 1.4 });
  for (const sx of [-0.66, 0.66]) {
    const hl = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.14, 0.06), headMat);
    hl.position.set(sx, 0.6, 2.16);
    g.add(hl);
    const tl = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.14, 0.06), tailMat);
    tl.position.set(sx, 0.62, -2.16);
    g.add(tl);
  }

  for (const [wx, wz] of [[-0.95, 1.32], [0.95, 1.32], [-0.95, -1.32], [0.95, -1.32]]) {
    const tire = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.24, 14), tireMat);
    tire.rotation.z = Math.PI / 2;
    tire.position.set(wx, 0.32, wz);
    g.add(tire);
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.26, 10), rimMat);
    rim.rotation.z = Math.PI / 2;
    rim.position.set(wx, 0.32, wz);
    g.add(rim);
  }
  return g;
}

function buildDetailedInteractiveBuilding(
  b: CityBuildingDef,
  texSize: number,
  castShadow: boolean,
  nightEmissiveMats: THREE.MeshStandardMaterial[],
  doorPortals: THREE.Mesh[]
): { group: THREE.Group; recordsVinyl: THREE.Mesh | null } {
  const group = new THREE.Group();
  const isRecords = b.id === 'clout_records';
  const isApartment = b.id === 'apartment';
  const doorDirZ = b.doorZ >= b.z ? 1 : -1;
  const frontZ = b.z + doorDirZ * (b.depth / 2);

  // Pick realistic material style per business
  const useBrick = ['barbershop', 'tattoo_shop', 'sneaker_store'].includes(b.id);
  const useGlass = ['clout_records', 'luxury_boutique', 'jewelry_store', 'apartment'].includes(b.id);

  const mainTex = useBrick
    ? getBrickFacadeTexture(b.id === 'tattoo_shop' ? '#5c332d' : b.id === 'barbershop' ? '#7b4338' : '#4a5568', texSize, 3, 2)
    : useGlass
    ? getSkyscraperGlassTexture(isRecords ? '#1d2442' : '#1b314d', b.accentHex, texSize, 3, Math.max(2, Math.round(b.height / 3.5)))
    : getArchitecturalConcreteTexture(b.id === 'beauty_salon' ? '#493c52' : '#323846', texSize, 3, 2);

  const mainMat = new THREE.MeshStandardMaterial({
    map: mainTex,
    roughness: useGlass ? 0.24 : 0.72,
    metalness: useGlass ? 0.55 : 0.16,
    emissive: useGlass ? new THREE.Color(b.accentHex) : new THREE.Color('#000000'),
    emissiveIntensity: useGlass ? 0.12 : 0,
  });
  if (useGlass) nightEmissiveMats.push(mainMat);

  // 1. Concrete Foundation Plinth (grounding building cleanly on sidewalk with zero floating)
  const plinth = new THREE.Mesh(
    new THREE.BoxGeometry(b.width + 0.5, 0.32, b.depth + 0.5),
    new THREE.MeshStandardMaterial({ color: '#474d59', roughness: 0.85 })
  );
  plinth.position.set(b.x, 0.16, b.z);
  plinth.receiveShadow = true;
  group.add(plinth);

  // 2. Main Architectural Building Mass
  const body = new THREE.Mesh(new THREE.BoxGeometry(b.width, b.height, b.depth), mainMat);
  body.position.set(b.x, b.height / 2 + 0.12, b.z);
  body.castShadow = castShadow;
  body.receiveShadow = true;
  group.add(body);

  // 3. Corner Architectural Pilasters & Floor Cornice Ledges
  const trimStoneMat = new THREE.MeshStandardMaterial({
    color: isRecords ? '#d6b25e' : '#262b38',
    roughness: 0.45,
    metalness: isRecords ? 0.7 : 0.35,
  });
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const pilaster = new THREE.Mesh(new THREE.BoxGeometry(0.55, b.height + 0.25, 0.55), trimStoneMat);
      pilaster.position.set(b.x + sx * (b.width / 2 - 0.1), b.height / 2 + 0.15, b.z + sz * (b.depth / 2 - 0.1));
      pilaster.castShadow = castShadow;
      group.add(pilaster);
    }
  }

  // Mid-height architectural cornice ledge
  const cornice = new THREE.Mesh(new THREE.BoxGeometry(b.width + 0.45, 0.34, b.depth + 0.45), trimStoneMat);
  cornice.position.set(b.x, 4.15, b.z);
  group.add(cornice);

  // Rooftop Parapet Crown + Glowing Neon Architectural Accent Trim
  const parapet = new THREE.Mesh(new THREE.BoxGeometry(b.width + 0.35, 0.55, b.depth + 0.35), trimStoneMat);
  parapet.position.set(b.x, b.height + 0.32, b.z);
  group.add(parapet);

  const neonMat = new THREE.MeshStandardMaterial({
    color: b.accentHex,
    emissive: b.accentHex,
    emissiveIntensity: 1.5,
    roughness: 0.2,
  });
  nightEmissiveMats.push(neonMat);
  const roofNeon = new THREE.Mesh(new THREE.BoxGeometry(b.width + 0.42, 0.16, b.depth + 0.42), neonMat);
  roofNeon.position.set(b.x, b.height + 0.62, b.z);
  group.add(roofNeon);

  // Rooftop HVAC unit / Pent-roof mechanical box for authentic urban skyline silhouette
  const hvac = new THREE.Mesh(
    new THREE.BoxGeometry(b.width * 0.38, 1.3, b.depth * 0.36),
    new THREE.MeshStandardMaterial({ color: '#3b4252', roughness: 0.72, metalness: 0.3 })
  );
  hvac.position.set(b.x - b.width * 0.18, b.height + 1.1, b.z);
  group.add(hvac);

  // Upper Setback Penthouse Tower on Clout Records & Apartment
  let recordsVinyl: THREE.Mesh | null = null;
  if (isRecords || isApartment) {
    const upperW = b.width * 0.62;
    const upperD = b.depth * 0.64;
    const upperH = isRecords ? 4.4 : 3.6;
    const penthouse = new THREE.Mesh(new THREE.BoxGeometry(upperW, upperH, upperD), mainMat);
    penthouse.position.set(b.x, b.height + upperH / 2 + 0.4, b.z);
    penthouse.castShadow = castShadow;
    group.add(penthouse);

    if (isRecords) {
      // Iconic spinning Gold Vinyl Record Emblem on top of Clout Records HQ!
      const vinylGeo = new THREE.CylinderGeometry(2.2, 2.2, 0.22, 32);
      const vinylMat = new THREE.MeshStandardMaterial({
        color: '#f5c542',
        emissive: '#d99b16',
        emissiveIntensity: 0.7,
        metalness: 0.92,
        roughness: 0.18,
      });
      recordsVinyl = new THREE.Mesh(vinylGeo, vinylMat);
      recordsVinyl.rotation.x = Math.PI / 2;
      recordsVinyl.position.set(b.x, b.height + upperH + 2.8, b.z);
      group.add(recordsVinyl);
    }
  }

  // 4. Recessed Illuminated Glass Storefront Display Bays + Awning Canopy + Double Glass Entrance Door
  const canopy = new THREE.Mesh(
    new THREE.BoxGeometry(b.width * 0.88, 0.26, 1.5),
    new THREE.MeshStandardMaterial({ color: '#1b1e2e', metalness: 0.6, roughness: 0.3 })
  );
  canopy.position.set(b.x, 3.85, frontZ + doorDirZ * 0.72);
  canopy.castShadow = castShadow;
  group.add(canopy);

  const canopyEdge = new THREE.Mesh(new THREE.BoxGeometry(b.width * 0.89, 0.08, 0.08), neonMat);
  canopyEdge.position.set(b.x, 3.74, frontZ + doorDirZ * 1.46);
  group.add(canopyEdge);

  // Storefront display windows flanking the entrance
  const displayGlassMat = new THREE.MeshStandardMaterial({
    color: '#bae6fd',
    emissive: b.accentHex,
    emissiveIntensity: 0.35,
    metalness: 0.82,
    roughness: 0.12,
    transparent: true,
    opacity: 0.78,
  });
  for (const side of [-1, 1]) {
    const win = new THREE.Mesh(new THREE.BoxGeometry(b.width * 0.27, 2.75, 0.14), displayGlassMat);
    win.position.set(b.x + side * (b.width * 0.32), 1.85, frontZ + doorDirZ * 0.06);
    group.add(win);
  }

  // Double Glass Entrance Door Frame
  const doorFrame = new THREE.Mesh(
    new THREE.BoxGeometry(3.2, 3.3, 0.22),
    new THREE.MeshStandardMaterial({ color: '#111420', metalness: 0.75, roughness: 0.28 })
  );
  doorFrame.position.set(b.doorX, 1.75, frontZ + doorDirZ * 0.07);
  group.add(doorFrame);

  const doorGlass = new THREE.Mesh(
    new THREE.BoxGeometry(2.85, 3.05, 0.1),
    new THREE.MeshStandardMaterial({
      color: b.accentHex,
      emissive: b.accentHex,
      emissiveIntensity: 0.55,
      transparent: true,
      opacity: 0.65,
      roughness: 0.1,
      metalness: 0.5,
    })
  );
  doorGlass.position.set(b.doorX, 1.7, frontZ + doorDirZ * 0.14);
  group.add(doorGlass);

  // Welcome entrance threshold mat + glowing entry ring right at the door
  const matMesh = new THREE.Mesh(
    new THREE.BoxGeometry(3.2, 0.04, 1.4),
    new THREE.MeshStandardMaterial({ color: isRecords ? '#991b1b' : '#1e2436', roughness: 0.9 })
  );
  matMesh.position.set(b.doorX, 0.09, frontZ + doorDirZ * 0.85);
  group.add(matMesh);

  const portal = new THREE.Mesh(new THREE.TorusGeometry(1.35, 0.07, 10, 32), neonMat);
  portal.rotation.x = Math.PI / 2;
  portal.position.set(b.doorX, 0.11, b.doorZ);
  group.add(portal);
  doorPortals.push(portal);

  // Street-facing readable neon storefront sign
  const sign = makeBuildingSignSprite(b.name, b.subtitle, b.accentHex);
  sign.position.set(b.x, b.height + (isRecords ? 6.6 : isApartment ? 5.6 : 2.1), b.z);
  group.add(sign);

  return { group, recordsVinyl };
}

function buildSkyDome(texSize: number): {
  mesh: THREE.Mesh;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D | null;
  tex: THREE.CanvasTexture;
} {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = Math.max(128, texSize);
  const ctx = canvas.getContext('2d');
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;

  const mesh = new THREE.Mesh(
    new THREE.SphereGeometry(140, 24, 16),
    new THREE.MeshBasicMaterial({ map: tex, side: THREE.BackSide, depthWrite: false, fog: false })
  );
  return { mesh, canvas, ctx, tex };
}

export function buildCloutCityEnvironment(scene: THREE.Scene, gfx: GraphicsSettings): BuiltCityWorld {
  const colliders: WorldCollider[] = [];
  const chunks: CityChunk[] = [];
  const doorPortals: THREE.Mesh[] = [];
  const nightEmissiveMats: THREE.MeshStandardMaterial[] = [];
  const lampMaterials: THREE.MeshStandardMaterial[] = [];
  const rootGroup = new THREE.Group();
  scene.add(rootGroup);

  const castShadow = gfx.shadowsEnabled;

  // ---- 1. DYNAMIC SKY DOME, SUN, MOON, STARS & LIGHTING ----
  const skyDome = buildSkyDome(gfx.texSize);
  rootGroup.add(skyDome.mesh);

  const hemiLight = new THREE.HemisphereLight('#fde68a', '#262b44', 0.95);
  rootGroup.add(hemiLight);

  const sunLight = new THREE.DirectionalLight('#ffd8a8', 1.55);
  sunLight.position.set(36, 44, 24);
  if (castShadow) {
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.set(gfx.shadowMapSize, gfx.shadowMapSize);
    sunLight.shadow.camera.near = 5;
    sunLight.shadow.camera.far = 140;
    const d = 52;
    sunLight.shadow.camera.left = -d;
    sunLight.shadow.camera.right = d;
    sunLight.shadow.camera.top = d;
    sunLight.shadow.camera.bottom = -d;
    sunLight.shadow.bias = -0.0005;
  }
  rootGroup.add(sunLight);

  const sunOrb = new THREE.Mesh(
    new THREE.SphereGeometry(4.2, 16, 16),
    new THREE.MeshBasicMaterial({ color: '#ffcf70', fog: false })
  );
  rootGroup.add(sunOrb);

  const moonOrb = new THREE.Mesh(
    new THREE.SphereGeometry(2.6, 14, 14),
    new THREE.MeshBasicMaterial({ color: '#dbeafe', fog: false })
  );
  rootGroup.add(moonOrb);

  // Starfield points visible during twilight & night
  const starGeo = new THREE.BufferGeometry();
  const starPos: number[] = [];
  for (let i = 0; i < (gfx.tier === 'low' ? 120 : 320); i++) {
    const theta = ((i * 137.5) % 360) * (Math.PI / 180);
    const phi = (0.1 + ((i * 29) % 72) / 100) * (Math.PI / 2);
    const r = 122;
    starPos.push(r * Math.cos(phi) * Math.cos(theta), r * Math.sin(phi) + 8, r * Math.cos(phi) * Math.sin(theta));
  }
  starGeo.setAttribute('position', new THREE.Float32BufferAttribute(starPos, 3));
  const starMat = new THREE.PointsMaterial({ color: '#e2e8f0', size: 0.75, transparent: true, opacity: 0.4, fog: false });
  const stars = new THREE.Points(starGeo, starMat);
  rootGroup.add(stars);

  // ---- 2. URBAN GROUND, CONCRETE SIDEWALKS, ASPHALT BOULEVARDS & CROSSWALKS ----
  // Base concrete sidewalk city deck at y = 0.0 (players walk smoothly at y = 0!)
  const sidewalkDeck = new THREE.Mesh(
    new THREE.PlaneGeometry(180, 180),
    new THREE.MeshStandardMaterial({
      map: getSidewalkConcreteTexture(gfx.texSize, 26, 26),
      roughness: 0.86,
      metalness: 0.06,
    })
  );
  sidewalkDeck.rotation.x = -Math.PI / 2;
  sidewalkDeck.position.y = 0;
  sidewalkDeck.receiveShadow = true;
  rootGroup.add(sidewalkDeck);

  // Main East-West Neon Boulevard (Asphalt at y = 0.015 so zero z-fighting!)
  const ewRoadMat = new THREE.MeshStandardMaterial({
    map: getAsphaltTexture(gfx.texSize, 1, 10),
    roughness: 0.82,
    metalness: 0.08,
  });
  const ewRoad = new THREE.Mesh(new THREE.PlaneGeometry(11, 130), ewRoadMat);
  ewRoad.rotation.x = -Math.PI / 2;
  ewRoad.rotation.z = Math.PI / 2;
  ewRoad.position.set(0, 0.016, 0);
  ewRoad.receiveShadow = true;
  rootGroup.add(ewRoad);

  // Main North-South Clout Avenue
  const nsRoadMat = new THREE.MeshStandardMaterial({
    map: getAsphaltTexture(gfx.texSize, 1, 10),
    roughness: 0.82,
    metalness: 0.08,
  });
  const nsRoad = new THREE.Mesh(new THREE.PlaneGeometry(11, 130), nsRoadMat);
  nsRoad.rotation.x = -Math.PI / 2;
  nsRoad.position.set(0, 0.015, 0);
  nsRoad.receiveShadow = true;
  rootGroup.add(nsRoad);

  // Perimeter Loop Avenues (East, West, North, South)
  for (const xPos of [-36, 36]) {
    const ave = new THREE.Mesh(new THREE.PlaneGeometry(9.5, 120), nsRoadMat);
    ave.rotation.x = -Math.PI / 2;
    ave.position.set(xPos, 0.014, 0);
    ave.receiveShadow = true;
    rootGroup.add(ave);
  }

  // Realistic White Zebra Crosswalks at central intersection
  const stripeMat = new THREE.MeshStandardMaterial({ color: '#e2e8f0', roughness: 0.75 });
  for (let i = -3; i <= 3; i++) {
    for (const zOff of [-7.2, 7.2]) {
      const s = new THREE.Mesh(new THREE.PlaneGeometry(0.55, 2.2), stripeMat);
      s.rotation.x = -Math.PI / 2;
      s.position.set(i * 1.3, 0.022, zOff);
      rootGroup.add(s);
    }
    for (const xOff of [-7.2, 7.2]) {
      const s = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 0.55), stripeMat);
      s.rotation.x = -Math.PI / 2;
      s.position.set(xOff, 0.022, i * 1.3);
      rootGroup.add(s);
    }
  }

  // ---- 3. CENTRAL CLOUT PLAZA & WATER FOUNTAIN LANDMARK (WITH SOLID COLLIDER!) ----
  const plazaBase = new THREE.Mesh(
    new THREE.CylinderGeometry(5.6, 5.9, 0.2, 32),
    new THREE.MeshStandardMaterial({ map: getPlazaTileTexture(gfx.texSize), roughness: 0.55, metalness: 0.2 })
  );
  plazaBase.position.y = 0.1;
  plazaBase.receiveShadow = true;
  rootGroup.add(plazaBase);

  const fountainRim = new THREE.Mesh(
    new THREE.TorusGeometry(4.1, 0.34, 12, 36),
    new THREE.MeshStandardMaterial({ color: '#475569', roughness: 0.45, metalness: 0.35 })
  );
  fountainRim.rotation.x = Math.PI / 2;
  fountainRim.position.y = 0.45;
  rootGroup.add(fountainRim);

  const fountainWater = new THREE.Mesh(
    new THREE.CylinderGeometry(3.95, 3.95, 0.18, 28),
    new THREE.MeshStandardMaterial({
      color: '#06b6d4',
      emissive: '#0891b2',
      emissiveIntensity: 0.55,
      roughness: 0.08,
      metalness: 0.65,
      transparent: true,
      opacity: 0.85,
    })
  );
  fountainWater.position.y = 0.36;
  rootGroup.add(fountainWater);

  const monument = new THREE.Mesh(
    new THREE.OctahedronGeometry(1.35, 0),
    new THREE.MeshStandardMaterial({
      color: '#f5c542',
      emissive: '#a855f7',
      emissiveIntensity: 0.72,
      metalness: 0.9,
      roughness: 0.14,
    })
  );
  monument.position.set(0, 2.75, 0);
  monument.castShadow = castShadow;
  rootGroup.add(monument);

  // Register SOLID collider for the central fountain so players can never spawn or walk inside it!
  colliders.push({ kind: 'circle', id: 'central_fountain', x: 0, z: 0, radius: 5.55, maxY: 4.5 });

  // ---- 4. ALL 10 DETAILED INTERACTIVE BUILDINGS (CLOUT RECORDS + 8 STORES + APARTMENT) ----
  let recordsVinyl: THREE.Mesh | null = null;
  for (const b of CLOUT_CITY_BUILDINGS) {
    const built = buildDetailedInteractiveBuilding(b, gfx.texSize, castShadow, nightEmissiveMats, doorPortals);
    rootGroup.add(built.group);
    if (built.recordsVinyl) recordsVinyl = built.recordsVinyl;

    // Register exact solid AABB building collider (padded slightly to cover plinth/pilasters cleanly)
    colliders.push({
      kind: 'aabb',
      id: `bldg_${b.id}`,
      minX: b.x - b.width / 2 - 0.35,
      maxX: b.x + b.width / 2 + 0.35,
      minZ: b.z - b.depth / 2 - 0.35,
      maxZ: b.z + b.depth / 2 + 0.35,
      maxY: b.height + 2.0,
    });
  }

  // ---- 5. STREETLIGHTS, COASTAL PALM TREES, AND PARKED CARS ----
  const streetLampPositions: [number, number, number][] = [
    [-6.6, -12, 0], [6.6, -12, Math.PI], [-6.6, 10, 0], [6.6, 10, Math.PI],
    [-16, -6.5, -Math.PI / 2], [16, -6.5, -Math.PI / 2],
    [-16, 6.5, Math.PI / 2], [16, 6.5, Math.PI / 2],
    [-6.6, -24, 0], [6.6, -24, Math.PI], [-6.6, 22, 0], [6.6, 22, Math.PI],
  ];
  for (let i = 0; i < streetLampPositions.length; i++) {
    const [lx, lz, rot] = streetLampPositions[i];
    const lamp = buildStreetlight(lampMaterials, castShadow && gfx.tier !== 'medium');
    lamp.position.set(lx, 0, lz);
    lamp.rotation.y = rot;
    rootGroup.add(lamp);
    colliders.push({ kind: 'circle', id: `lamp_${i}`, x: lx, z: lz, radius: 0.38, maxY: 6.2 });
  }

  const palmPositions: [number, number][] = [
    [-16.5, -9.2], [16.5, -9.2], [-16.5, 8.2], [16.5, 8.2],
    [-31.2, -9.2], [31.2, -9.2], [-31.2, 8.2], [31.2, 8.2],
    [-10.2, -25.5], [10.2, -25.5], [-10.2, 23.0], [10.2, 23.0],
    [-29.5, -24.0], [29.5, -24.0], [-29.5, 24.0], [29.5, 24.0],
    [-20, -25.5], [20, -25.5], [-20, 23.0], [20, 23.0],
    [-31.5, -18], [31.5, -18], [-31.5, 18], [31.5, 18],
  ];
  const activePalms = palmPositions.slice(0, gfx.maxTrees);
  for (let i = 0; i < activePalms.length; i++) {
    const [px, pz] = activePalms[i];
    const tree = buildPalmTree(castShadow);
    tree.position.set(px, 0, pz);
    tree.rotation.y = (i * 1.1) % (Math.PI * 2);
    rootGroup.add(tree);
    colliders.push({ kind: 'circle', id: `palm_${i}`, x: px, z: pz, radius: 0.95, maxY: 6.0 });
  }

  const carSpecs: { x: number; z: number; rotY: number; color: string }[] = [
    { x: -18, z: -4.2, rotY: Math.PI / 2, color: '#e11d48' },
    { x: 18, z: 4.2, rotY: -Math.PI / 2, color: '#0284c7' },
    { x: -27, z: 4.2, rotY: Math.PI / 2, color: '#f59e0b' },
    { x: 27, z: -4.2, rotY: -Math.PI / 2, color: '#8b5cf6' },
    { x: -4.2, z: -18, rotY: 0, color: '#f8fafc' },
    { x: 4.2, z: 16, rotY: Math.PI, color: '#10b981' },
    { x: -34.2, z: -8, rotY: 0, color: '#fb7185' },
    { x: 34.2, z: 10, rotY: Math.PI, color: '#38bdf8' },
    { x: -34.2, z: 18, rotY: 0, color: '#facc15' },
    { x: 34.2, z: -18, rotY: Math.PI, color: '#c084fc' },
  ];
  const activeCars = carSpecs.slice(0, gfx.maxCars);
  for (let i = 0; i < activeCars.length; i++) {
    const cs = activeCars[i];
    const car = buildParkedCar(cs.color, castShadow);
    car.position.set(cs.x, 0, cs.z);
    car.rotation.y = cs.rotY;
    rootGroup.add(car);
    const alongX = Math.abs(Math.sin(cs.rotY)) > 0.5;
    const halfX = alongX ? 2.2 : 1.05;
    const halfZ = alongX ? 1.05 : 2.2;
    colliders.push({
      kind: 'aabb',
      id: `car_${i}`,
      minX: cs.x - halfX,
      maxX: cs.x + halfX,
      minZ: cs.z - halfZ,
      maxZ: cs.z + halfZ,
      maxY: 1.6,
    });
  }

  // ---- 6. CHUNKED GTA-STYLE COASTAL SKYSCRAPER SKYLINE (DISTANCE-BASED STREAMING!) ----
  const skyscraperSpecs: { sector: string; x: number; z: number; w: number; d: number; h: number; tint: string; accent: string }[] = [
    // North Skyline Sector
    { sector: 'north', x: -46, z: -48, w: 12, d: 12, h: 42, tint: '#1b3556', accent: '#38bdf8' },
    { sector: 'north', x: -26, z: -50, w: 14, d: 12, h: 54, tint: '#222b4f', accent: '#f5c542' },
    { sector: 'north', x: 0, z: -54, w: 16, d: 14, h: 64, tint: '#1c2c4a', accent: '#a855f7' },
    { sector: 'north', x: 26, z: -50, w: 14, d: 12, h: 48, tint: '#1a3852', accent: '#00e5ff' },
    { sector: 'north', x: 46, z: -46, w: 12, d: 12, h: 38, tint: '#2b2448', accent: '#f43f5e' },
    // East Skyline Sector
    { sector: 'east', x: 54, z: -22, w: 12, d: 14, h: 44, tint: '#1c3250', accent: '#00e5ff' },
    { sector: 'east', x: 56, z: 2, w: 14, d: 14, h: 56, tint: '#21294a', accent: '#f5c542' },
    { sector: 'east', x: 54, z: 26, w: 12, d: 14, h: 40, tint: '#282346', accent: '#ec4899' },
    // West Skyline Sector
    { sector: 'west', x: -54, z: -22, w: 12, d: 14, h: 46, tint: '#1b3454', accent: '#a855f7' },
    { sector: 'west', x: -56, z: 2, w: 14, d: 14, h: 52, tint: '#1e2c4c', accent: '#00e5ff' },
    { sector: 'west', x: -54, z: 26, w: 12, d: 14, h: 39, tint: '#2d2444', accent: '#f5c542' },
    // South Skyline Sector
    { sector: 'south', x: -42, z: 50, w: 13, d: 12, h: 44, tint: '#1a3450', accent: '#38bdf8' },
    { sector: 'south', x: -18, z: 52, w: 14, d: 12, h: 50, tint: '#222a4e', accent: '#a855f7' },
    { sector: 'south', x: 18, z: 52, w: 14, d: 12, h: 48, tint: '#1c3654', accent: '#f5c542' },
    { sector: 'south', x: 42, z: 50, w: 13, d: 12, h: 42, tint: '#2a2448', accent: '#ec4899' },
  ];

  const sectorGroups = new Map<string, { group: THREE.Group; sumX: number; sumZ: number; count: number }>();
  for (const s of skyscraperSpecs) {
    let sec = sectorGroups.get(s.sector);
    if (!sec) {
      sec = { group: new THREE.Group(), sumX: 0, sumZ: 0, count: 0 };
      sectorGroups.set(s.sector, sec);
      rootGroup.add(sec.group);
    }
    sec.sumX += s.x;
    sec.sumZ += s.z;
    sec.count += 1;

    const glassMat = new THREE.MeshStandardMaterial({
      map: getSkyscraperGlassTexture(s.tint, s.accent, gfx.texSize, 2, Math.round(s.h / 7)),
      roughness: 0.25,
      metalness: 0.62,
      emissive: new THREE.Color(s.accent),
      emissiveIntensity: 0.16,
    });
    nightEmissiveMats.push(glassMat);

    const tower = new THREE.Mesh(new THREE.BoxGeometry(s.w, s.h, s.d), glassMat);
    tower.position.set(s.x, s.h / 2, s.z);
    sec.group.add(tower);

    // Tiered upper setback + glowing spire crown
    const setback = new THREE.Mesh(new THREE.BoxGeometry(s.w * 0.68, s.h * 0.22, s.d * 0.68), glassMat);
    setback.position.set(s.x, s.h + (s.h * 0.11), s.z);
    sec.group.add(setback);

    const crownStrip = new THREE.Mesh(
      new THREE.BoxGeometry(s.w * 0.7, 0.35, s.d * 0.7),
      new THREE.MeshStandardMaterial({ color: s.accent, emissive: s.accent, emissiveIntensity: 1.5 })
    );
    crownStrip.position.set(s.x, s.h + s.h * 0.22 + 0.15, s.z);
    sec.group.add(crownStrip);
  }

  for (const [id, sec] of sectorGroups.entries()) {
    chunks.push({
      id,
      centerX: sec.sumX / Math.max(1, sec.count),
      centerZ: sec.sumZ / Math.max(1, sec.count),
      group: sec.group,
    });
  }

  // ---- 7. DYNAMIC DAY / SUNSET / NIGHT / DAWN SKY & LIGHTING UPDATER ----
  let lastSkyBucket = -1;
  const updateSkyGradient = (topHex: string, midHex: string, horizonHex: string) => {
    const ctx = skyDome.ctx;
    if (!ctx) return;
    const h = skyDome.canvas.height;
    const w = skyDome.canvas.width;
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0.0, topHex);
    grad.addColorStop(0.45, midHex);
    grad.addColorStop(0.62, horizonHex);
    grad.addColorStop(1.0, '#11131d');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
    skyDome.tex.needsUpdate = true;
  };

  const cTopDay = new THREE.Color('#1d6fd6');
  const cMidDay = new THREE.Color('#64b5f6');
  const cHorDay = new THREE.Color('#fde6c4');

  const cTopSunset = new THREE.Color('#28184d');
  const cMidSunset = new THREE.Color('#b53d76');
  const cHorSunset = new THREE.Color('#ff9852');

  const cTopNight = new THREE.Color('#050817');
  const cMidNight = new THREE.Color('#0f1633');
  const cHorNight = new THREE.Color('#1e1b4b');

  const updateEnvironment = (
    elapsedSec: number,
    normalizedDayTime: number, // 0..1 (0.25=dawn, 0.5=noon, 0.74=sunset, 0.95/0.05=night)
    playerX: number,
    playerZ: number,
    chunkRadius: number
  ) => {
    monument.rotation.y = elapsedSec * 0.72;
    monument.position.y = 2.75 + Math.sin(elapsedSec * 2.1) * 0.2;
    if (recordsVinyl) {
      recordsVinyl.rotation.z = elapsedSec * 0.9;
    }

    for (const p of doorPortals) {
      const s = 1 + Math.sin(elapsedSec * 3.0) * 0.05;
      p.scale.set(s, s, 1);
    }

    // Distance-based city chunk visibility streaming
    for (const ch of chunks) {
      const dist = Math.hypot(ch.centerX - playerX, ch.centerZ - playerZ);
      ch.group.visible = dist <= chunkRadius + 38;
    }

    // Compute Sun Elevation (-1 midnight .. +1 noon)
    const sunAngle = (normalizedDayTime - 0.25) * Math.PI * 2;
    const sunElev = Math.sin(sunAngle);
    const sunOrbitR = 95;
    sunOrb.position.set(Math.cos(sunAngle) * sunOrbitR, sunElev * sunOrbitR, -45);
    moonOrb.position.set(-Math.cos(sunAngle) * sunOrbitR, -sunElev * sunOrbitR, 45);
    sunOrb.visible = sunElev > -0.15;
    moonOrb.visible = sunElev < 0.2;

    const daylight = THREE.MathUtils.clamp((sunElev + 0.15) / 0.85, 0, 1);
    const twilight = THREE.MathUtils.clamp(1 - Math.abs(sunElev - 0.05) / 0.35, 0, 1);
    const nightWeight = THREE.MathUtils.clamp(1 - daylight * 1.15, 0, 1);

    sunLight.position.set(
      Math.cos(sunAngle) * 52,
      Math.max(12, Math.abs(sunElev) * 54),
      sunElev >= 0 ? 22 : -22
    );

    const sunColor = new THREE.Color('#fff5e4').lerp(new THREE.Color('#ff8e53'), twilight * 0.85).lerp(new THREE.Color('#93c5fd'), nightWeight * 0.9);
    sunLight.color.copy(sunColor);
    sunLight.intensity = 0.65 + daylight * 1.25;

    hemiLight.color.copy(new THREE.Color('#93c5fd').lerp(new THREE.Color('#fda4af'), twilight * 0.7).lerp(new THREE.Color('#4f46e5'), nightWeight * 0.75));
    hemiLight.groundColor.copy(new THREE.Color('#475569').lerp(new THREE.Color('#18142c'), nightWeight));
    hemiLight.intensity = 0.62 + daylight * 0.55;

    starMat.opacity = nightWeight * 0.9;

    // Streetlamps & building window emissives brighten smoothly at sunset/night!
    const lampGlow = 0.25 + nightWeight * 1.85 + twilight * 0.85;
    for (const lm of lampMaterials) lm.emissiveIntensity = lampGlow;
    const bldgGlow = 0.08 + nightWeight * 0.62 + twilight * 0.35;
    for (const nm of nightEmissiveMats) nm.emissiveIntensity = bldgGlow;

    // Refresh Sky Dome gradient + matching Fog color only when time bucket changes (~30 steps/day)
    const bucket = Math.floor(normalizedDayTime * 96);
    if (bucket !== lastSkyBucket) {
      lastSkyBucket = bucket;
      const top = cTopNight.clone().lerp(cTopDay, daylight).lerp(cTopSunset, twilight * 0.75);
      const mid = cMidNight.clone().lerp(cMidDay, daylight).lerp(cMidSunset, twilight * 0.85);
      const hor = cHorNight.clone().lerp(cHorDay, daylight).lerp(cHorSunset, twilight * 0.95);
      updateSkyGradient(`#${top.getHexString()}`, `#${mid.getHexString()}`, `#${hor.getHexString()}`);
      if (scene.fog instanceof THREE.FogExp2) {
        scene.fog.color.copy(hor.clone().lerp(mid, 0.35));
      }
      scene.background = mid.clone();
    }
  };

  const dispose = () => {
    scene.remove(rootGroup);
    rootGroup.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) m.dispose();
      } else if (obj instanceof THREE.Sprite) {
        obj.material.map?.dispose();
        obj.material.dispose();
      } else if (obj instanceof THREE.Points) {
        obj.geometry.dispose();
        if (!Array.isArray(obj.material)) obj.material.dispose();
      }
    });
    skyDome.tex.dispose();
  };

  return {
    colliders,
    chunks,
    doorPortals,
    monument,
    recordsVinyl,
    updateEnvironment,
    dispose,
  };
}
