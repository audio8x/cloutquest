import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import {
  ArrowLeft,
  Disc3,
  Headphones,
  Mic,
  Music,
  Radio,
  Sliders,
  Sparkles,
} from 'lucide-react';
import { AvatarConfig } from './types';
import { animateAvatarRig, ArticulatedAvatarRig, buildArticulatedAvatar } from './avatarBuilder';
import { getAcousticFoamTexture, getStudioHardwoodTexture } from './cityAssets';

export type StudioStationTarget = 'creator' | 'daw' | 'charts' | 'concerts';

interface InteractiveStation {
  id: string;
  label: string;
  actionLabel: string;
  target: StudioStationTarget;
  roomName: string;
  x: number;
  z: number;
  accentHex: string;
}

const STUDIO_STATIONS: InteractiveStation[] = [
  {
    id: 'booth_a_mic',
    label: 'Recording Booth A — Condenser Mic',
    actionLabel: 'Step Up to Mic — Open AI Recording Studio (E)',
    target: 'creator',
    roomName: 'Recording Booth A',
    x: -10.5,
    z: -7.0,
    accentHex: '#ff4d6d',
  },
  {
    id: 'booth_b_mic',
    label: 'VIP Gold Booth B — Condenser Mic',
    actionLabel: 'Use VIP Booth Mic — Open AI Recording Studio (E)',
    target: 'creator',
    roomName: 'VIP Booth B',
    x: 10.5,
    z: -7.0,
    accentHex: '#f5c542',
  },
  {
    id: 'mixing_console',
    label: 'Producer Room — 32-Ch SSL Mixing Console',
    actionLabel: 'Use Mixing Console — Open Multitrack DAW (E)',
    target: 'daw',
    roomName: 'Producer Control Room',
    x: 0,
    z: -6.2,
    accentHex: '#00e5ff',
  },
  {
    id: 'listening_room',
    label: 'Audiophile Listening Room Deck',
    actionLabel: 'Listen to Charts & Clout Records Releases (E)',
    target: 'charts',
    roomName: 'Listening Room',
    x: 10.2,
    z: 6.5,
    accentHex: '#a855f7',
  },
  {
    id: 'artist_lounge',
    label: 'Artist Lounge & Gold Plaques',
    actionLabel: 'Open Artist Hub, Collabs & Charts (E)',
    target: 'charts',
    roomName: 'Artist Lounge',
    x: -9.5,
    z: 6.2,
    accentHex: '#c084fc',
  },
  {
    id: 'concert_stage',
    label: 'Clout Records Live Concert Stage',
    actionLabel: 'Perform at Virtual Concert in Clout City (E)',
    target: 'concerts',
    roomName: 'Live Concert Stage',
    x: 0,
    z: 9.2,
    accentHex: '#22c55e',
  },
];

function makeRoomSign(title: string, accentHex: string, width = 4.6): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 96;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = 'rgba(7, 7, 16, 0.92)';
    ctx.strokeStyle = accentHex;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.roundRect(6, 6, 500, 84, 18);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 28px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(title, 256, 58);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true }));
  sp.scale.set(width, width * (96 / 512), 1);
  return sp;
}

function buildStudioMicAndHeadphones(accentHex: string): THREE.Group {
  const g = new THREE.Group();
  const chrome = new THREE.MeshStandardMaterial({ color: '#e2e8f0', metalness: 0.92, roughness: 0.16 });
  const darkMetal = new THREE.MeshStandardMaterial({ color: '#141622', metalness: 0.72, roughness: 0.32 });
  const goldMat = new THREE.MeshStandardMaterial({ color: '#f5c542', metalness: 0.88, roughness: 0.22 });
  const glowMat = new THREE.MeshStandardMaterial({ color: accentHex, emissive: accentHex, emissiveIntensity: 1.6 });

  // Heavy studio tripod base & vertical stand
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.34, 0.06, 22), darkMetal);
  base.position.y = 0.03;
  base.castShadow = true;
  g.add(base);

  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.028, 1.5, 14), chrome);
  pole.position.y = 0.78;
  pole.castShadow = true;
  g.add(pole);

  // Articulated Boom Arm & Spider Shockmount
  const boom = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.42, 10), chrome);
  boom.rotation.x = Math.PI * 0.38;
  boom.position.set(0, 1.52, 0.12);
  g.add(boom);

  const shockRing = new THREE.Mesh(new THREE.TorusGeometry(0.072, 0.008, 8, 20), darkMetal);
  shockRing.rotation.x = Math.PI / 2;
  shockRing.position.set(0, 1.58, 0.24);
  g.add(shockRing);

  // Large-Diaphragm Studio Condenser Mic (U87 style)
  const micBody = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.044, 0.24, 18), chrome);
  micBody.position.set(0, 1.56, 0.24);
  g.add(micBody);

  const micGrille = new THREE.Mesh(new THREE.SphereGeometry(0.052, 18, 14), goldMat);
  micGrille.scale.set(1, 1.32, 1);
  micGrille.position.set(0, 1.7, 0.24);
  g.add(micGrille);

  // Dual-mesh Pop Filter with goose-neck clamp
  const popRim = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.009, 8, 22), darkMetal);
  popRim.position.set(0, 1.66, 0.38);
  g.add(popRim);
  const popMesh = new THREE.Mesh(
    new THREE.CircleGeometry(0.105, 20),
    new THREE.MeshStandardMaterial({ color: '#090910', roughness: 0.95, transparent: true, opacity: 0.82, side: THREE.DoubleSide })
  );
  popMesh.position.set(0, 1.66, 0.38);
  g.add(popMesh);

  // Studio Closed-Back Headphones resting on boom stand hook
  const hpGroup = new THREE.Group();
  const headband = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.018, 10, 20, Math.PI), darkMetal);
  hpGroup.add(headband);
  const cupL = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.056, 0.045, 16), glowMat);
  cupL.rotation.z = Math.PI / 2;
  cupL.position.set(-0.11, -0.02, 0);
  hpGroup.add(cupL);
  const cupR = cupL.clone();
  cupR.position.x = 0.11;
  hpGroup.add(cupR);
  hpGroup.position.set(0.24, 1.24, 0.04);
  hpGroup.rotation.y = 0.45;
  g.add(hpGroup);

  // Glowing floor interaction ring
  const halo = new THREE.Mesh(new THREE.TorusGeometry(0.95, 0.045, 10, 32), glowMat);
  halo.rotation.x = Math.PI / 2;
  halo.position.y = 0.03;
  g.add(halo);

  return g;
}

function buildStudioSpeaker(height = 1.65, width = 0.48, accentHex = '#00e5ff'): THREE.Group {
  const g = new THREE.Group();
  const cabMat = new THREE.MeshStandardMaterial({ color: '#111320', roughness: 0.38, metalness: 0.42 });
  const coneMat = new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.28, metalness: 0.12 });
  const accentMat = new THREE.MeshStandardMaterial({ color: accentHex, emissive: accentHex, emissiveIntensity: 1.35 });

  // Isolation base stand
  const stand = new THREE.Mesh(new THREE.BoxGeometry(width * 1.12, 0.08, width * 1.0), new THREE.MeshStandardMaterial({ color: '#090912', roughness: 0.8 }));
  stand.position.y = 0.04;
  g.add(stand);

  const cabinet = new THREE.Mesh(new THREE.BoxGeometry(width, height, width * 0.85), cabMat);
  cabinet.position.y = height / 2 + 0.08;
  cabinet.castShadow = true;
  g.add(cabinet);

  const woofer = new THREE.Mesh(new THREE.CylinderGeometry(width * 0.32, width * 0.25, 0.04, 22), coneMat);
  woofer.rotation.x = Math.PI / 2;
  woofer.position.set(0, height * 0.44 + 0.08, width * 0.43);
  g.add(woofer);

  const dustCap = new THREE.Mesh(new THREE.SphereGeometry(width * 0.1, 12, 10), cabMat);
  dustCap.position.set(0, height * 0.44 + 0.08, width * 0.45);
  g.add(dustCap);

  const tweeter = new THREE.Mesh(new THREE.CylinderGeometry(width * 0.14, width * 0.14, 0.04, 16), accentMat);
  tweeter.rotation.x = Math.PI / 2;
  tweeter.position.set(0, height * 0.76 + 0.08, width * 0.43);
  g.add(tweeter);

  return g;
}

interface CloutRecordsInterior3DProps {
  avatarConfig: AvatarConfig;
  displayName: string;
  level: number;
  vipStudioUnlocked?: boolean;
  onExitToCity: () => void;
  onOpenStudioInterface: (initialSection: StudioStationTarget) => void;
}

export const CloutRecordsInterior3D: React.FC<CloutRecordsInterior3DProps> = ({
  avatarConfig,
  displayName,
  level,
  vipStudioUnlocked = false,
  onExitToCity,
  onOpenStudioInterface,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const playerPosRef = useRef({ x: 0, z: 2.2, rotY: Math.PI });
  const cameraYawRef = useRef(0);
  const keysRef = useRef<Set<string>>(new Set());
  const joyVecRef = useRef({ x: 0, z: 0 });
  const orbitRef = useRef<{ active: boolean; pointerId: number; lastX: number }>({ active: false, pointerId: -1, lastX: 0 });
  const thumbRef = useRef<{ active: boolean; pointerId: number; cx: number; cy: number }>({ active: false, pointerId: -1, cx: 0, cy: 0 });

  const [nearbyStation, setNearbyStation] = useState<InteractiveStation | null>(null);
  const [currentRoomLabel, setCurrentRoomLabel] = useState('Clout Records Main Lobby');
  const [thumbVisual, setThumbVisual] = useState({ x: 0, y: 0 });

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const width = container.clientWidth || 840;
    const height = container.clientHeight || 520;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(vipStudioUnlocked ? '#130d07' : '#090915');
    scene.fog = new THREE.FogExp2(vipStudioUnlocked ? '#150e08' : '#0b0b1a', 0.018);

    const camera = new THREE.PerspectiveCamera(56, width / height, 0.15, 85);
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    } catch {
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.8));
    renderer.setSize(width, height);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.18;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    // Rich Studio Acoustic & Accent LED Lighting
    scene.add(new THREE.HemisphereLight('#e0e7ff', '#271e16', 0.92));
    const overhead = new THREE.DirectionalLight('#fff5e6', 1.15);
    overhead.position.set(5, 12, 8);
    overhead.castShadow = true;
    overhead.shadow.mapSize.set(1024, 1024);
    scene.add(overhead);

    const boothALight = new THREE.PointLight('#ff4d6d', 2.6, 15);
    boothALight.position.set(-10.5, 4.4, -7.8);
    scene.add(boothALight);

    const boothBLight = new THREE.PointLight('#f5c542', 2.6, 15);
    boothBLight.position.set(10.5, 4.4, -7.8);
    scene.add(boothBLight);

    const controlLight = new THREE.PointLight('#00e5ff', 2.8, 17);
    controlLight.position.set(0, 4.6, -7.2);
    scene.add(controlLight);

    const stageLight = new THREE.PointLight('#a855f7', 3.0, 18);
    stageLight.position.set(0, 5.2, 10.4);
    scene.add(stageLight);

    // Realistic Textured Studio Hardwood Plank Floor
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(34, 28),
      new THREE.MeshStandardMaterial({
        map: getStudioHardwoodTexture(vipStudioUnlocked, 256),
        roughness: 0.36,
        metalness: 0.14,
      })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    scene.add(floor);

    // Acoustic Foam & Architectural Studio Walls
    const wallMat = new THREE.MeshStandardMaterial({ color: '#141524', roughness: 0.84 });
    const foamMat = new THREE.MeshStandardMaterial({ map: getAcousticFoamTexture(128), roughness: 0.95 });
    const goldMat = new THREE.MeshStandardMaterial({ color: '#f5c542', metalness: 0.88, roughness: 0.22 });
    const frameMetalMat = new THREE.MeshStandardMaterial({ color: '#1e2436', metalness: 0.78, roughness: 0.26 });
    const glassMat = new THREE.MeshStandardMaterial({
      color: '#7dd3fc',
      transparent: true,
      opacity: 0.22,
      roughness: 0.08,
      metalness: 0.55,
      side: THREE.DoubleSide,
    });

    const backWall = new THREE.Mesh(new THREE.BoxGeometry(34, 6.2, 0.4), wallMat);
    backWall.position.set(0, 3.1, -13.8);
    scene.add(backWall);

    const frontWall = new THREE.Mesh(new THREE.BoxGeometry(34, 6.2, 0.4), wallMat);
    frontWall.position.set(0, 3.1, 13.8);
    scene.add(frontWall);

    const leftWall = new THREE.Mesh(new THREE.BoxGeometry(0.4, 6.2, 28), wallMat);
    leftWall.position.set(-16.8, 3.1, 0);
    scene.add(leftWall);

    const rightWall = new THREE.Mesh(new THREE.BoxGeometry(0.4, 6.2, 28), wallMat);
    rightWall.position.set(16.8, 3.1, 0);
    scene.add(rightWall);

    // Ceiling Perimeter LED Cove Lighting Strips (Purple / Cyan / Gold)
    const ledStripNorth = new THREE.Mesh(
      new THREE.BoxGeometry(33, 0.12, 0.14),
      new THREE.MeshStandardMaterial({ color: '#00e5ff', emissive: '#00e5ff', emissiveIntensity: 1.8 })
    );
    ledStripNorth.position.set(0, 5.75, -13.5);
    scene.add(ledStripNorth);

    const ledStripSouth = new THREE.Mesh(
      new THREE.BoxGeometry(33, 0.12, 0.14),
      new THREE.MeshStandardMaterial({ color: '#a855f7', emissive: '#a855f7', emissiveIntensity: 1.8 })
    );
    ledStripSouth.position.set(0, 5.75, 13.5);
    scene.add(ledStripSouth);

    const ledStripWest = new THREE.Mesh(
      new THREE.BoxGeometry(0.14, 0.12, 27),
      new THREE.MeshStandardMaterial({ color: '#f5c542', emissive: '#f5c542', emissiveIntensity: 1.6 })
    );
    ledStripWest.position.set(-16.5, 5.75, 0);
    scene.add(ledStripWest);

    const ledStripEast = ledStripWest.clone();
    ledStripEast.position.x = 16.5;
    scene.add(ledStripEast);

    // Acoustic Pyramid Foam Panels across Back Wall & Corner Bass Traps
    for (let x = -14; x <= 14; x += 2.2) {
      const panel = new THREE.Mesh(new THREE.BoxGeometry(1.75, 3.8, 0.16), foamMat);
      panel.position.set(x, 2.6, -13.52);
      scene.add(panel);
    }
    for (const [bx, bz] of [[-16.2, -13.2], [16.2, -13.2], [-16.2, 13.2], [16.2, 13.2]]) {
      const trap = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 5.8, 6), foamMat);
      trap.position.set(bx, 2.9, bz);
      scene.add(trap);
    }

    // ---- 1. RECORDING BOOTH A (LEFT NORTH) — Acoustic Isolation Glass & Open Entryway ----
    const boothAGlass = new THREE.Mesh(new THREE.BoxGeometry(5.2, 4.2, 0.1), glassMat);
    boothAGlass.position.set(-13.8, 2.1, -4.1);
    scene.add(boothAGlass);
    const boothAFrame = new THREE.Mesh(new THREE.BoxGeometry(5.4, 0.16, 0.18), frameMetalMat);
    boothAFrame.position.set(-13.8, 4.2, -4.1);
    scene.add(boothAFrame);
    const boothADivider = new THREE.Mesh(new THREE.BoxGeometry(0.12, 4.2, 9.6), glassMat);
    boothADivider.position.set(-7.1, 2.1, -8.9);
    scene.add(boothADivider);

    const micA = buildStudioMicAndHeadphones('#ff4d6d');
    micA.position.set(-10.5, 0, -8.6);
    scene.add(micA);

    const onAirA = makeRoomSign('ON AIR • BOOTH A (MIC)', '#ff4d6d', 4.6);
    onAirA.position.set(-10.5, 4.65, -8.2);
    scene.add(onAirA);

    // ---- 2. RECORDING BOOTH B (RIGHT NORTH — VIP GOLD BOOTH) ----
    const boothBGlass = new THREE.Mesh(new THREE.BoxGeometry(5.2, 4.2, 0.1), glassMat);
    boothBGlass.position.set(13.8, 2.1, -4.1);
    scene.add(boothBGlass);
    const boothBFrame = new THREE.Mesh(new THREE.BoxGeometry(5.4, 0.16, 0.18), goldMat);
    boothBFrame.position.set(13.8, 4.2, -4.1);
    scene.add(boothBFrame);
    const boothBDivider = new THREE.Mesh(new THREE.BoxGeometry(0.12, 4.2, 9.6), glassMat);
    boothBDivider.position.set(7.1, 2.1, -8.9);
    scene.add(boothBDivider);

    const micB = buildStudioMicAndHeadphones('#f5c542');
    micB.position.set(10.5, 0, -8.6);
    scene.add(micB);

    const onAirB = makeRoomSign('VIP GOLD BOOTH B (MIC)', '#f5c542', 4.8);
    onAirB.position.set(10.5, 4.65, -8.2);
    scene.add(onAirB);

    // ---- 3. PRODUCER / CONTROL ROOM (32-Ch SSL Console + VU Bridge + Monitors + Rack) ----
    const deskBase = new THREE.Mesh(
      new THREE.BoxGeometry(5.8, 0.96, 1.95),
      new THREE.MeshStandardMaterial({ color: '#141626', roughness: 0.36, metalness: 0.55 })
    );
    deskBase.position.set(0, 0.48, -9.2);
    deskBase.castShadow = true;
    deskBase.receiveShadow = true;
    scene.add(deskBase);

    const consoleSurface = new THREE.Mesh(
      new THREE.BoxGeometry(5.0, 0.14, 1.35),
      new THREE.MeshStandardMaterial({ color: '#0c0d18', roughness: 0.25, metalness: 0.72 })
    );
    consoleSurface.position.set(0, 1.03, -9.05);
    consoleSurface.rotation.x = 0.22;
    scene.add(consoleSurface);

    // Illuminated VU Meter Bridge & Fader Bank
    const vuBridge = new THREE.Mesh(
      new THREE.BoxGeometry(4.9, 0.32, 0.18),
      new THREE.MeshStandardMaterial({ color: '#11131f', metalness: 0.65, roughness: 0.3 })
    );
    vuBridge.position.set(0, 1.32, -9.68);
    scene.add(vuBridge);

    const vuLeds: THREE.Mesh[] = [];
    for (let i = -8; i <= 8; i++) {
      const col = i % 3 === 0 ? '#00e5ff' : i % 3 === 1 ? '#a855f7' : '#f5c542';
      const faderGlow = new THREE.Mesh(
        new THREE.BoxGeometry(0.08, 0.04, 0.45),
        new THREE.MeshStandardMaterial({ color: col, emissive: col, emissiveIntensity: 1.25 })
      );
      faderGlow.position.set(i * 0.26, 1.13, -8.98);
      scene.add(faderGlow);

      const vu = new THREE.Mesh(
        new THREE.BoxGeometry(0.14, 0.16, 0.04),
        new THREE.MeshStandardMaterial({ color: '#22c55e', emissive: '#22c55e', emissiveIntensity: 1.3 })
      );
      vu.position.set(i * 0.26, 1.32, -9.58);
      scene.add(vu);
      vuLeds.push(vu);
    }

    for (const sx of [-1.1, 1.1]) {
      const screen = new THREE.Mesh(
        new THREE.BoxGeometry(1.8, 0.96, 0.08),
        new THREE.MeshStandardMaterial({ color: '#0f172a', emissive: '#00e5ff', emissiveIntensity: 0.48 })
      );
      screen.position.set(sx, 1.85, -9.95);
      scene.add(screen);
    }

    const monL = buildStudioSpeaker(1.5, 0.46, '#00e5ff');
    monL.position.set(-3.4, 0, -9.4);
    monL.rotation.y = 0.32;
    scene.add(monL);

    const monR = buildStudioSpeaker(1.5, 0.46, '#00e5ff');
    monR.position.set(3.4, 0, -9.4);
    monR.rotation.y = -0.32;
    scene.add(monR);

    const consoleHalo = new THREE.Mesh(
      new THREE.TorusGeometry(1.1, 0.045, 10, 32),
      new THREE.MeshStandardMaterial({ color: '#00e5ff', emissive: '#00e5ff', emissiveIntensity: 1.4 })
    );
    consoleHalo.rotation.x = Math.PI / 2;
    consoleHalo.position.set(0, 0.03, -6.2);
    scene.add(consoleHalo);

    const controlSign = makeRoomSign('PRODUCER ROOM • 32-CH CONSOLE', '#00e5ff', 5.2);
    controlSign.position.set(0, 4.65, -9.2);
    scene.add(controlSign);

    // ---- 4. ARTIST LOUNGE (Plush Velvet Sectional, Pillows, Glass Table & Gold Plaques) ----
    const couchMat = new THREE.MeshStandardMaterial({ color: '#4c1d95', roughness: 0.76 });
    const pillowMat = new THREE.MeshStandardMaterial({ color: '#f5c542', roughness: 0.65 });
    const couchSeat = new THREE.Mesh(new THREE.BoxGeometry(5.0, 0.56, 1.5), couchMat);
    couchSeat.position.set(-11.8, 0.3, 9.0);
    couchSeat.castShadow = true;
    scene.add(couchSeat);
    const couchBack = new THREE.Mesh(new THREE.BoxGeometry(5.0, 0.98, 0.34), couchMat);
    couchBack.position.set(-11.8, 0.86, 9.62);
    scene.add(couchBack);
    const couchSide = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.56, 3.4), couchMat);
    couchSide.position.set(-13.5, 0.3, 7.2);
    scene.add(couchSide);

    for (const px of [-13.2, -11.6, -10.0]) {
      const pil = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.42, 0.22), pillowMat);
      pil.position.set(px, 0.78, 9.25);
      pil.rotation.z = 0.08;
      scene.add(pil);
    }

    const coffeeTable = new THREE.Mesh(
      new THREE.BoxGeometry(2.6, 0.38, 1.25),
      new THREE.MeshStandardMaterial({ color: '#1e293b', metalness: 0.76, roughness: 0.14 })
    );
    coffeeTable.position.set(-11.2, 0.22, 6.8);
    coffeeTable.castShadow = true;
    scene.add(coffeeTable);

    for (let i = 0; i < 4; i++) {
      const plaque = new THREE.Mesh(
        new THREE.BoxGeometry(0.12, 1.18, 0.94),
        new THREE.MeshStandardMaterial({ color: '#0f172a', roughness: 0.28 })
      );
      plaque.position.set(-16.52, 2.75, 3.2 + i * 1.9);
      scene.add(plaque);
      const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.05, 22), goldMat);
      disc.rotation.z = Math.PI / 2;
      disc.position.set(-16.43, 2.75, 3.2 + i * 1.9);
      scene.add(disc);
    }

    const loungeSign = makeRoomSign('ARTIST LOUNGE • GOLD PLAQUES', '#c084fc', 5.0);
    loungeSign.position.set(-11.5, 4.3, 7.8);
    scene.add(loungeSign);

    // ---- 5. LISTENING ROOM (Audiophile Tower Speakers + Vinyl Deck) ----
    const towerL = buildStudioSpeaker(2.25, 0.58, '#a855f7');
    towerL.position.set(13.9, 0, 4.2);
    towerL.rotation.y = -Math.PI / 2 - 0.25;
    scene.add(towerL);

    const towerR = buildStudioSpeaker(2.25, 0.58, '#a855f7');
    towerR.position.set(13.9, 0, 8.8);
    towerR.rotation.y = -Math.PI / 2 + 0.25;
    scene.add(towerR);

    const deckStand = new THREE.Mesh(
      new THREE.BoxGeometry(1.4, 0.96, 2.8),
      new THREE.MeshStandardMaterial({ color: '#141628', metalness: 0.55, roughness: 0.3 })
    );
    deckStand.position.set(12.3, 0.48, 6.5);
    deckStand.castShadow = true;
    scene.add(deckStand);

    const vinylPlatter = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 0.05, 24), goldMat);
    vinylPlatter.position.set(12.3, 1.0, 6.5);
    scene.add(vinylPlatter);

    const listenHalo = new THREE.Mesh(
      new THREE.TorusGeometry(1.05, 0.045, 10, 32),
      new THREE.MeshStandardMaterial({ color: '#a855f7', emissive: '#a855f7', emissiveIntensity: 1.4 })
    );
    listenHalo.rotation.x = Math.PI / 2;
    listenHalo.position.set(10.2, 0.03, 6.5);
    scene.add(listenHalo);

    const listenSign = makeRoomSign('LISTENING ROOM • CHARTS DECK', '#a855f7', 5.0);
    listenSign.position.set(11.6, 4.3, 6.5);
    scene.add(listenSign);

    // ---- 6. LIVE VIRTUAL CONCERT STAGE (CENTER SOUTH) ----
    const stageDeck = new THREE.Mesh(
      new THREE.BoxGeometry(8.2, 0.45, 3.8),
      new THREE.MeshStandardMaterial({ color: '#121226', roughness: 0.32, metalness: 0.62 })
    );
    stageDeck.position.set(0, 0.22, 11.4);
    stageDeck.receiveShadow = true;
    scene.add(stageDeck);

    const stageTrim = new THREE.Mesh(
      new THREE.BoxGeometry(8.35, 0.09, 3.95),
      new THREE.MeshStandardMaterial({ color: '#22c55e', emissive: '#22c55e', emissiveIntensity: 1.55 })
    );
    stageTrim.position.set(0, 0.44, 11.4);
    scene.add(stageTrim);

    const stageMic = buildStudioMicAndHeadphones('#22c55e');
    stageMic.position.set(0, 0.45, 10.7);
    scene.add(stageMic);

    const eqBars: THREE.Mesh[] = [];
    for (let i = -4; i <= 4; i++) {
      const bar = new THREE.Mesh(
        new THREE.BoxGeometry(0.42, 1.4, 0.24),
        new THREE.MeshStandardMaterial({
          color: i % 2 === 0 ? '#00e5ff' : '#a855f7',
          emissive: i % 2 === 0 ? '#00e5ff' : '#a855f7',
          emissiveIntensity: 1.45,
        })
      );
      bar.position.set(i * 0.72, 1.35, 13.15);
      scene.add(bar);
      eqBars.push(bar);
    }

    const stageSign = makeRoomSign('CLOUT CITY LIVE CONCERT STAGE', '#22c55e', 5.4);
    stageSign.position.set(0, 4.65, 11.6);
    scene.add(stageSign);

    // Solid Interior Furniture Colliders (so avatar walks around desk/couches/deck cleanly!)
    const furnitureBoxes = [
      { minX: -3.2, maxX: 3.2, minZ: -10.5, maxZ: -8.0 }, // Mixing Console Desk
      { minX: -14.4, maxX: -9.1, minZ: 7.9, maxZ: 10.0 }, // Lounge Sofa Back
      { minX: -12.6, maxX: -9.8, minZ: 6.0, maxZ: 7.5 }, // Coffee Table
      { minX: 11.4, maxX: 13.3, minZ: 5.0, maxZ: 8.1 }, // Listening Deck
    ];

    const isIndoorClear = (nx: number, nz: number) => {
      if (nx < -15.4 || nx > 15.4 || nz < -12.2 || nz > 10.4) return false;
      for (const box of furnitureBoxes) {
        if (nx > box.minX - 0.45 && nx < box.maxX + 0.45 && nz > box.minZ - 0.45 && nz < box.maxZ + 0.45) {
          return false;
        }
      }
      return true;
    };

    // Single Local Player 3D Avatar inside Studio!
    const localRig: ArticulatedAvatarRig = buildArticulatedAvatar(avatarConfig, {
      displayName,
      level,
      showNameplate: true,
      lowDetail: false,
    });
    localRig.root.position.set(playerPosRef.current.x, 0, playerPosRef.current.z);
    localRig.root.rotation.y = playerPosRef.current.rotY;
    scene.add(localRig.root);

    const clock = new THREE.Clock();
    let lastStationId = '';
    let animId = 0;

    const animate = () => {
      animId = window.requestAnimationFrame(animate);
      const dt = Math.min(0.05, clock.getDelta());
      const elapsed = clock.getElapsedTime();

      vinylPlatter.rotation.y = elapsed * 2.2;
      eqBars.forEach((bar, idx) => {
        bar.scale.y = 0.45 + Math.abs(Math.sin(elapsed * 4.5 + idx * 0.75)) * 1.45;
      });
      vuLeds.forEach((vu, idx) => {
        vu.scale.y = 0.35 + Math.abs(Math.sin(elapsed * 6.2 + idx * 0.6)) * 1.1;
      });

      let inX = joyVecRef.current.x;
      let inZ = joyVecRef.current.z;
      const keys = keysRef.current;
      if (keys.has('KeyW') || keys.has('ArrowUp')) inZ -= 1;
      if (keys.has('KeyS') || keys.has('ArrowDown')) inZ += 1;
      if (keys.has('KeyA') || keys.has('ArrowLeft')) inX -= 1;
      if (keys.has('KeyD') || keys.has('ArrowRight')) inX += 1;

      const mag = Math.hypot(inX, inZ);
      const moving = mag > 0.08;
      if (moving) {
        const nx = inX / Math.max(1, mag);
        const nz = inZ / Math.max(1, mag);
        const sinY = Math.sin(cameraYawRef.current);
        const cosY = Math.cos(cameraYawRef.current);
        const worldDx = nx * cosY + nz * sinY;
        const worldDz = -nx * sinY + nz * cosY;
        const speed = 6.2;
        const propX = playerPosRef.current.x + worldDx * speed * dt;
        const propZ = playerPosRef.current.z + worldDz * speed * dt;

        // Smooth axis sliding around studio furniture
        if (isIndoorClear(propX, propZ)) {
          playerPosRef.current.x = propX;
          playerPosRef.current.z = propZ;
        } else if (isIndoorClear(propX, playerPosRef.current.z)) {
          playerPosRef.current.x = propX;
        } else if (isIndoorClear(playerPosRef.current.x, propZ)) {
          playerPosRef.current.z = propZ;
        }

        const targetRot = Math.atan2(worldDx, worldDz);
        let dAng = (targetRot - playerPosRef.current.rotY) % (Math.PI * 2);
        if (dAng > Math.PI) dAng -= Math.PI * 2;
        if (dAng < -Math.PI) dAng += Math.PI * 2;
        playerPosRef.current.rotY += dAng * Math.min(1, dt * 14);
      }

      localRig.root.position.set(playerPosRef.current.x, 0, playerPosRef.current.z);
      localRig.root.rotation.y = playerPosRef.current.rotY;
      animateAvatarRig(localRig, elapsed, { moving, emote: '', speaking: false });

      let closest: InteractiveStation | null = null;
      let minDist = 3.6;
      for (const st of STUDIO_STATIONS) {
        const d = Math.hypot(playerPosRef.current.x - st.x, playerPosRef.current.z - st.z);
        if (d < minDist) {
          minDist = d;
          closest = st;
        }
      }
      const nextId = closest?.id || '';
      if (nextId !== lastStationId) {
        lastStationId = nextId;
        setNearbyStation(closest);
        setCurrentRoomLabel(closest ? closest.roomName : 'Clout Records Main Lobby');
      }

      // Wall-clamped indoor 3rd-person camera (never clips outside studio walls!)
      const camDist = 5.2;
      const rawX = playerPosRef.current.x + Math.sin(cameraYawRef.current) * camDist;
      const rawZ = playerPosRef.current.z + Math.cos(cameraYawRef.current) * camDist;
      const clampedX = Math.max(-15.8, Math.min(15.8, rawX));
      const clampedZ = Math.max(-12.6, Math.min(12.6, rawZ));
      camera.position.x += (clampedX - camera.position.x) * 0.16;
      camera.position.z += (clampedZ - camera.position.z) * 0.16;
      camera.position.y += (3.05 - camera.position.y) * 0.16;
      camera.lookAt(playerPosRef.current.x, 1.45, playerPosRef.current.z);

      renderer.render(scene, camera);
    };
    animate();

    const ro = new ResizeObserver(() => {
      const nw = container.clientWidth || 840;
      const nh = container.clientHeight || 520;
      camera.aspect = nw / nh;
      camera.updateProjectionMatrix();
      renderer.setSize(nw, nh);
    });
    ro.observe(container);

    return () => {
      window.cancelAnimationFrame(animId);
      ro.disconnect();
      scene.remove(localRig.root);
      localRig.dispose();
      renderer.dispose();
    };
  }, [avatarConfig, displayName, level, vipStudioUnlocked]);

  useEffect(() => {
    const onDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      keysRef.current.add(e.code);
      if (e.code === 'KeyE' && nearbyStation) {
        onOpenStudioInterface(nearbyStation.target);
      }
    };
    const onUp = (e: KeyboardEvent) => {
      keysRef.current.delete(e.code);
    };
    window.addEventListener('keydown', onDown);
    window.addEventListener('keyup', onUp);
    return () => {
      window.removeEventListener('keydown', onDown);
      window.removeEventListener('keyup', onUp);
    };
  }, [nearbyStation, onOpenStudioInterface]);

  const walkToStation = (st: InteractiveStation) => {
    playerPosRef.current.x = st.x;
    playerPosRef.current.z = st.z;
    setNearbyStation(st);
    setCurrentRoomLabel(st.roomName);
  };

  return (
    <section aria-label="Clout Records 3D Walk-In Recording Studio">
      {/* Top Studio Bar */}
      <div
        className="cq-card"
        style={{
          padding: '10px 14px',
          marginBottom: 12,
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 10,
          borderColor: 'rgba(245, 197, 66, 0.45)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className="btn-ghost" style={{ padding: '7px 11px', fontSize: '0.78rem' }} onClick={onExitToCity}>
            <ArrowLeft size={14} /> Exit Outside Studio
          </button>
          <span className="cq-pill gold">
            <Disc3 size={12} /> CLOUT RECORDS 3D STUDIO
          </span>
          <span className="cq-pill blue">{currentRoomLabel}</span>
          {vipStudioUnlocked && (
            <span className="cq-pill purple">
              <Sparkles size={12} /> VIP Gold Suite
            </span>
          )}
        </div>

        <div style={{ display: 'flex', gap: 7, flexWrap: 'wrap' }}>
          <button
            type="button"
            id="studio3d-open-mic-btn"
            className="btn-gold"
            style={{ padding: '7px 12px', fontSize: '0.78rem' }}
            onClick={() => onOpenStudioInterface('creator')}
          >
            <Mic size={14} /> Open Recording Interface
          </button>
          <button
            type="button"
            className="btn-glow"
            style={{ padding: '7px 12px', fontSize: '0.78rem' }}
            onClick={() => onOpenStudioInterface('daw')}
          >
            <Sliders size={14} /> Multitrack DAW
          </button>
        </div>
      </div>

      {/* Interactive 3D Recording Studio Viewport (Mobile Touch & Zoom Locked!) */}
      <div
        style={{
          position: 'relative',
          width: '100%',
          height: '62vh',
          minHeight: 420,
          borderRadius: 18,
          overflow: 'hidden',
          border: '1px solid rgba(245, 197, 66, 0.45)',
          background: '#090915',
          touchAction: 'none',
          overscrollBehavior: 'none',
          userSelect: 'none',
        }}
      >
        <div
          ref={mountRef}
          onPointerDown={(e) => {
            if (orbitRef.current.active) return;
            orbitRef.current = { active: true, pointerId: e.pointerId, lastX: e.clientX };
            e.currentTarget.setPointerCapture?.(e.pointerId);
          }}
          onPointerMove={(e) => {
            if (!orbitRef.current.active || orbitRef.current.pointerId !== e.pointerId) return;
            const dx = e.clientX - orbitRef.current.lastX;
            orbitRef.current.lastX = e.clientX;
            cameraYawRef.current -= dx * 0.008;
          }}
          onPointerUp={(e) => {
            if (orbitRef.current.pointerId === e.pointerId) {
              orbitRef.current.active = false;
              orbitRef.current.pointerId = -1;
            }
          }}
          onPointerCancel={() => {
            orbitRef.current.active = false;
            orbitRef.current.pointerId = -1;
          }}
          style={{ width: '100%', height: '100%', touchAction: 'none', cursor: 'grab' }}
        />

        <div
          style={{
            position: 'absolute',
            top: 12,
            left: 12,
            padding: '5px 11px',
            borderRadius: 999,
            background: 'rgba(6,6,14,0.8)',
            fontSize: '0.72rem',
            color: 'var(--text-secondary)',
            pointerEvents: 'none',
          }}
        >
          Walk up to any Booth Microphone, Mixing Console, Listening Deck, or Concert Stage • Press E to interact
        </div>

        {nearbyStation && (
          <div
            style={{
              position: 'absolute',
              top: 48,
              left: '50%',
              transform: 'translateX(-50%)',
              zIndex: 18,
              width: 'max-content',
              maxWidth: '90%',
            }}
          >
            <button
              type="button"
              id="studio3d-interact-btn"
              className="btn-gold"
              style={{
                padding: '11px 18px',
                boxShadow: `0 0 28px ${nearbyStation.accentHex}88`,
              }}
              onClick={() => onOpenStudioInterface(nearbyStation.target)}
            >
              {nearbyStation.target === 'creator' ? (
                <Mic size={16} />
              ) : nearbyStation.target === 'daw' ? (
                <Sliders size={16} />
              ) : nearbyStation.target === 'concerts' ? (
                <Radio size={16} />
              ) : (
                <Headphones size={16} />
              )}
              {nearbyStation.actionLabel}
            </button>
          </div>
        )}

        {/* Responsive Mobile Thumbstick */}
        <div
          aria-label="Studio movement thumbstick"
          onPointerDown={(e) => {
            e.stopPropagation();
            const rect = e.currentTarget.getBoundingClientRect();
            thumbRef.current = { active: true, pointerId: e.pointerId, cx: rect.left + rect.width / 2, cy: rect.top + rect.height / 2 };
            e.currentTarget.setPointerCapture?.(e.pointerId);
          }}
          onPointerMove={(e) => {
            if (!thumbRef.current.active || thumbRef.current.pointerId !== e.pointerId) return;
            e.stopPropagation();
            const dx = (e.clientX - thumbRef.current.cx) / 42;
            const dy = (e.clientY - thumbRef.current.cy) / 42;
            const len = Math.hypot(dx, dy);
            const nx = len > 1 ? dx / len : dx;
            const ny = len > 1 ? dy / len : dy;
            joyVecRef.current = { x: nx, z: ny };
            setThumbVisual({ x: nx * 26, y: ny * 26 });
          }}
          onPointerUp={(e) => {
            if (thumbRef.current.pointerId !== e.pointerId) return;
            e.stopPropagation();
            thumbRef.current.active = false;
            thumbRef.current.pointerId = -1;
            joyVecRef.current = { x: 0, z: 0 };
            setThumbVisual({ x: 0, y: 0 });
          }}
          onPointerCancel={() => {
            thumbRef.current.active = false;
            thumbRef.current.pointerId = -1;
            joyVecRef.current = { x: 0, z: 0 };
            setThumbVisual({ x: 0, y: 0 });
          }}
          style={{
            position: 'absolute',
            left: 16,
            bottom: 16,
            width: 108,
            height: 108,
            borderRadius: '50%',
            background: 'rgba(12, 12, 26, 0.62)',
            border: '2px solid rgba(245, 197, 66, 0.6)',
            display: 'grid',
            placeItems: 'center',
            touchAction: 'none',
            userSelect: 'none',
            zIndex: 14,
          }}
        >
          <div
            style={{
              width: 44,
              height: 44,
              borderRadius: '50%',
              background: 'rgba(245, 197, 66, 0.38)',
              border: '2px solid #f5c542',
              fontSize: '0.62rem',
              display: 'grid',
              placeItems: 'center',
              fontWeight: 800,
              transform: `translate(${thumbVisual.x}px, ${thumbVisual.y}px)`,
              pointerEvents: 'none',
            }}
          >
            WALK
          </div>
        </div>
      </div>

      {/* Quick Studio Room Walk-To & Direct Interaction Strip */}
      <div className="cq-card" style={{ marginTop: 12, padding: 14 }}>
        <div style={{ fontSize: '0.8rem', fontWeight: 800, color: 'var(--gold-400)', marginBottom: 8, display: 'flex', alignItems: 'center', gap: 6 }}>
          <Music size={14} /> Studio Rooms — Tap to Walk Over &amp; Interact
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(195px, 1fr))', gap: 8 }}>
          {STUDIO_STATIONS.map((st) => (
            <button
              key={st.id}
              type="button"
              onClick={() => walkToStation(st)}
              style={{
                padding: '10px 12px',
                borderRadius: 11,
                textAlign: 'left',
                background: nearbyStation?.id === st.id ? 'rgba(245,197,66,0.14)' : 'rgba(255,255,255,0.03)',
                border: `1px solid ${st.accentHex}77`,
              }}
            >
              <div style={{ fontWeight: 800, fontSize: '0.8rem', color: st.accentHex }}>{st.roomName}</div>
              <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', marginTop: 2 }}>{st.label}</div>
            </button>
          ))}
        </div>
      </div>
    </section>
  );
};
