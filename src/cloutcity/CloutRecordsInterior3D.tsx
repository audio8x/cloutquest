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
    z: -7.5,
    accentHex: '#ff4d6d',
  },
  {
    id: 'booth_b_mic',
    label: 'VIP Gold Booth B — Condenser Mic',
    actionLabel: 'Use VIP Booth Mic — Open AI Recording Studio (E)',
    target: 'creator',
    roomName: 'VIP Booth B',
    x: 10.5,
    z: -7.5,
    accentHex: '#f5c542',
  },
  {
    id: 'mixing_console',
    label: 'Producer Room — 32-Ch Mixing Console',
    actionLabel: 'Use Mixing Console — Open Multitrack DAW (E)',
    target: 'daw',
    roomName: 'Producer Control Room',
    x: 0,
    z: -6.5,
    accentHex: '#00e5ff',
  },
  {
    id: 'listening_room',
    label: 'Audiophile Listening Room Deck',
    actionLabel: 'Listen to Charts & Clout Records Releases (E)',
    target: 'charts',
    roomName: 'Listening Room',
    x: 10.5,
    z: 6.5,
    accentHex: '#a855f7',
  },
  {
    id: 'artist_lounge',
    label: 'Artist Lounge & Gold Plaques',
    actionLabel: 'Open Artist Hub, Collabs & Charts (E)',
    target: 'charts',
    roomName: 'Artist Lounge',
    x: -10.5,
    z: 6.5,
    accentHex: '#c084fc',
  },
  {
    id: 'concert_stage',
    label: 'Clout Records Live Concert Stage',
    actionLabel: 'Perform at Virtual Concert in Clout City (E)',
    target: 'concerts',
    roomName: 'Live Concert Stage',
    x: 0,
    z: 10.2,
    accentHex: '#22c55e',
  },
];

function makeRoomSign(title: string, accentHex: string, width = 4.4): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 96;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = 'rgba(7, 7, 16, 0.9)';
    ctx.strokeStyle = accentHex;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.roundRect(6, 6, 500, 84, 18);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 30px sans-serif';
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
  const chrome = new THREE.MeshStandardMaterial({ color: '#cbd5e1', metalness: 0.9, roughness: 0.2 });
  const darkMetal = new THREE.MeshStandardMaterial({ color: '#181826', metalness: 0.7, roughness: 0.35 });
  const goldMat = new THREE.MeshStandardMaterial({ color: '#f5c542', metalness: 0.85, roughness: 0.25 });
  const glowMat = new THREE.MeshStandardMaterial({ color: accentHex, emissive: accentHex, emissiveIntensity: 1.5 });

  // Weighted base & pole
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.32, 0.06, 20), darkMetal);
  base.position.y = 0.03;
  g.add(base);

  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 1.48, 12), chrome);
  pole.position.y = 0.77;
  g.add(pole);

  // Shockmount + Studio Condenser Microphone Capsule
  const micBody = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.05, 0.24, 16), darkMetal);
  micBody.position.set(0, 1.56, 0.08);
  g.add(micBody);

  const micGrille = new THREE.Mesh(new THREE.SphereGeometry(0.058, 16, 12), goldMat);
  micGrille.scale.set(1, 1.35, 1);
  micGrille.position.set(0, 1.7, 0.08);
  g.add(micGrille);

  // Pop filter ring
  const popFilter = new THREE.Mesh(
    new THREE.CylinderGeometry(0.11, 0.11, 0.015, 20),
    new THREE.MeshStandardMaterial({ color: '#090910', roughness: 0.9, transparent: true, opacity: 0.85 })
  );
  popFilter.rotation.x = Math.PI / 2;
  popFilter.position.set(0, 1.66, 0.22);
  g.add(popFilter);

  // Studio Headphones resting on side hook of mic stand
  const hpGroup = new THREE.Group();
  const headband = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.018, 10, 20, Math.PI), darkMetal);
  hpGroup.add(headband);
  const cupL = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.04, 14), glowMat);
  cupL.rotation.z = Math.PI / 2;
  cupL.position.set(-0.11, -0.02, 0);
  hpGroup.add(cupL);
  const cupR = cupL.clone();
  cupR.position.x = 0.11;
  hpGroup.add(cupR);
  hpGroup.position.set(0.24, 1.25, 0);
  hpGroup.rotation.y = 0.4;
  g.add(hpGroup);

  // Glowing floor interaction halo
  const halo = new THREE.Mesh(new THREE.TorusGeometry(0.95, 0.05, 10, 32), glowMat);
  halo.rotation.x = Math.PI / 2;
  halo.position.y = 0.04;
  g.add(halo);

  return g;
}

function buildStudioSpeaker(height = 1.65, width = 0.48, accentHex = '#00e5ff'): THREE.Group {
  const g = new THREE.Group();
  const cabMat = new THREE.MeshStandardMaterial({ color: '#11111e', roughness: 0.45, metalness: 0.35 });
  const coneMat = new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.3, metalness: 0.1 });
  const accentMat = new THREE.MeshStandardMaterial({ color: accentHex, emissive: accentHex, emissiveIntensity: 1.2 });

  const cabinet = new THREE.Mesh(new THREE.BoxGeometry(width, height, width * 0.85), cabMat);
  cabinet.position.y = height / 2;
  g.add(cabinet);

  const woofer = new THREE.Mesh(new THREE.CylinderGeometry(width * 0.32, width * 0.26, 0.04, 20), coneMat);
  woofer.rotation.x = Math.PI / 2;
  woofer.position.set(0, height * 0.44, width * 0.43);
  g.add(woofer);

  const tweeter = new THREE.Mesh(new THREE.CylinderGeometry(width * 0.14, width * 0.14, 0.04, 16), accentMat);
  tweeter.rotation.x = Math.PI / 2;
  tweeter.position.set(0, height * 0.76, width * 0.43);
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
  const orbitRef = useRef<{ active: boolean; lastX: number }>({ active: false, lastX: 0 });
  const thumbRef = useRef<{ active: boolean; cx: number; cy: number }>({ active: false, cx: 0, cy: 0 });

  const [nearbyStation, setNearbyStation] = useState<InteractiveStation | null>(null);
  const [currentRoomLabel, setCurrentRoomLabel] = useState('Clout Records Main Lobby');

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const width = container.clientWidth || 840;
    const height = container.clientHeight || 520;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(vipStudioUnlocked ? '#120d08' : '#090915');
    scene.fog = new THREE.FogExp2(vipStudioUnlocked ? '#140f09' : '#0a0a18', 0.02);

    const camera = new THREE.PerspectiveCamera(56, width / height, 0.15, 90);
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    } catch {
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    // Warm Studio Acoustic Lighting
    scene.add(new THREE.AmbientLight('#c7d2fe', 0.85));
    const overhead = new THREE.DirectionalLight('#fff7ed', 1.0);
    overhead.position.set(6, 16, 10);
    scene.add(overhead);

    const boothALight = new THREE.PointLight('#ff4d6d', 2.4, 14);
    boothALight.position.set(-10.5, 4.2, -7.5);
    scene.add(boothALight);

    const boothBLight = new THREE.PointLight('#f5c542', 2.4, 14);
    boothBLight.position.set(10.5, 4.2, -7.5);
    scene.add(boothBLight);

    const controlLight = new THREE.PointLight('#00e5ff', 2.6, 16);
    controlLight.position.set(0, 4.5, -6.5);
    scene.add(controlLight);

    const stageLight = new THREE.PointLight('#a855f7', 2.8, 18);
    stageLight.position.set(0, 5.2, 10.5);
    scene.add(stageLight);

    // Hardwood Studio Floor & Perimeter Walls
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(34, 28),
      new THREE.MeshStandardMaterial({
        color: vipStudioUnlocked ? '#241b12' : '#181422',
        roughness: 0.42,
        metalness: 0.18,
      })
    );
    floor.rotation.x = -Math.PI / 2;
    scene.add(floor);

    // Studio Wall Shell with Acoustic Foam Panels
    const wallMat = new THREE.MeshStandardMaterial({ color: '#111120', roughness: 0.85 });
    const foamMat = new THREE.MeshStandardMaterial({ color: '#1e1b33', roughness: 0.95 });
    const goldMat = new THREE.MeshStandardMaterial({ color: '#f5c542', metalness: 0.85, roughness: 0.25 });
    const glassMat = new THREE.MeshStandardMaterial({
      color: '#38bdf8',
      transparent: true,
      opacity: 0.22,
      roughness: 0.1,
      metalness: 0.4,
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

    // Acoustic wall ribs along back wall
    for (let x = -14; x <= 14; x += 2) {
      const panel = new THREE.Mesh(new THREE.BoxGeometry(1.2, 3.6, 0.14), foamMat);
      panel.position.set(x, 2.5, -13.52);
      scene.add(panel);
    }

    // ---- 1. RECORDING BOOTH A (LEFT NORTH) ----
    const boothAGlass = new THREE.Mesh(new THREE.BoxGeometry(6.8, 4.2, 0.12), glassMat);
    boothAGlass.position.set(-10.5, 2.1, -4.1);
    scene.add(boothAGlass);
    const boothADivider = new THREE.Mesh(new THREE.BoxGeometry(0.14, 4.2, 9.6), glassMat);
    boothADivider.position.set(-7.1, 2.1, -8.9);
    scene.add(boothADivider);

    const micA = buildStudioMicAndHeadphones('#ff4d6d');
    micA.position.set(-10.5, 0, -7.8);
    scene.add(micA);

    const onAirA = makeRoomSign('ON AIR • BOOTH A (MIC)', '#ff4d6d', 4.6);
    onAirA.position.set(-10.5, 4.5, -7.8);
    scene.add(onAirA);

    // ---- 2. RECORDING BOOTH B (RIGHT NORTH — VIP GOLD BOOTH) ----
    const boothBGlass = new THREE.Mesh(new THREE.BoxGeometry(6.8, 4.2, 0.12), glassMat);
    boothBGlass.position.set(10.5, 2.1, -4.1);
    scene.add(boothBGlass);
    const boothBDivider = new THREE.Mesh(new THREE.BoxGeometry(0.14, 4.2, 9.6), glassMat);
    boothBDivider.position.set(7.1, 2.1, -8.9);
    scene.add(boothBDivider);

    const micB = buildStudioMicAndHeadphones('#f5c542');
    micB.position.set(10.5, 0, -7.8);
    scene.add(micB);

    const onAirB = makeRoomSign('VIP GOLD BOOTH B (MIC)', '#f5c542', 4.8);
    onAirB.position.set(10.5, 4.5, -7.8);
    scene.add(onAirB);

    // ---- 3. PRODUCER / CONTROL ROOM (CENTER NORTH) ----
    const deskBase = new THREE.Mesh(
      new THREE.BoxGeometry(5.6, 0.95, 1.9),
      new THREE.MeshStandardMaterial({ color: '#141428', roughness: 0.4, metalness: 0.5 })
    );
    deskBase.position.set(0, 0.48, -9.2);
    scene.add(deskBase);

    // Angled Mixing Console Surface with Glowing Faders & Channel Strips
    const consoleSurface = new THREE.Mesh(
      new THREE.BoxGeometry(4.8, 0.14, 1.3),
      new THREE.MeshStandardMaterial({ color: '#0b0b16', roughness: 0.3, metalness: 0.7 })
    );
    consoleSurface.position.set(0, 1.02, -9.05);
    consoleSurface.rotation.x = 0.22;
    scene.add(consoleSurface);

    for (let i = -8; i <= 8; i++) {
      const faderGlow = new THREE.Mesh(
        new THREE.BoxGeometry(0.08, 0.04, 0.45),
        new THREE.MeshStandardMaterial({
          color: i % 3 === 0 ? '#00e5ff' : i % 3 === 1 ? '#a855f7' : '#f5c542',
          emissive: i % 3 === 0 ? '#00e5ff' : i % 3 === 1 ? '#a855f7' : '#f5c542',
          emissiveIntensity: 1.2,
        })
      );
      faderGlow.position.set(i * 0.25, 1.12, -8.98);
      scene.add(faderGlow);
    }

    // Dual DAW Displays on Producer Desk
    for (const sx of [-1.05, 1.05]) {
      const screen = new THREE.Mesh(
        new THREE.BoxGeometry(1.75, 0.92, 0.08),
        new THREE.MeshStandardMaterial({
          color: '#0f172a',
          emissive: '#00e5ff',
          emissiveIntensity: 0.45,
        })
      );
      screen.position.set(sx, 1.65, -9.85);
      scene.add(screen);
    }

    // Pair of Nearfield Studio Monitor Speakers flanking the Mixing Console
    const monL = buildStudioSpeaker(1.45, 0.45, '#00e5ff');
    monL.position.set(-3.3, 0, -9.4);
    monL.rotation.y = 0.32;
    scene.add(monL);

    const monR = buildStudioSpeaker(1.45, 0.45, '#00e5ff');
    monR.position.set(3.3, 0, -9.4);
    monR.rotation.y = -0.32;
    scene.add(monR);

    const consoleHalo = new THREE.Mesh(
      new THREE.TorusGeometry(1.1, 0.05, 10, 32),
      new THREE.MeshStandardMaterial({ color: '#00e5ff', emissive: '#00e5ff', emissiveIntensity: 1.4 })
    );
    consoleHalo.rotation.x = Math.PI / 2;
    consoleHalo.position.set(0, 0.04, -6.5);
    scene.add(consoleHalo);

    const controlSign = makeRoomSign('PRODUCER ROOM • MIXING CONSOLE', '#00e5ff', 5.2);
    controlSign.position.set(0, 4.5, -9.2);
    scene.add(controlSign);

    // ---- 4. ARTIST LOUNGE (LEFT SOUTH) ----
    const couchMat = new THREE.MeshStandardMaterial({ color: '#4c1d95', roughness: 0.78 });
    const couchSeat = new THREE.Mesh(new THREE.BoxGeometry(4.8, 0.55, 1.45), couchMat);
    couchSeat.position.set(-11.5, 0.3, 8.8);
    scene.add(couchSeat);
    const couchBack = new THREE.Mesh(new THREE.BoxGeometry(4.8, 0.95, 0.32), couchMat);
    couchBack.position.set(-11.5, 0.85, 9.42);
    scene.add(couchBack);
    const couchSide = new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.55, 3.2), couchMat);
    couchSide.position.set(-13.2, 0.3, 7.2);
    scene.add(couchSide);

    const coffeeTable = new THREE.Mesh(
      new THREE.BoxGeometry(2.6, 0.38, 1.25),
      new THREE.MeshStandardMaterial({ color: '#1e293b', metalness: 0.7, roughness: 0.18 })
    );
    coffeeTable.position.set(-10.8, 0.22, 6.8);
    scene.add(coffeeTable);

    // Framed Gold & Platinum Record Plaques on Left Wall
    for (let i = 0; i < 4; i++) {
      const plaque = new THREE.Mesh(
        new THREE.BoxGeometry(0.12, 1.15, 0.92),
        new THREE.MeshStandardMaterial({ color: '#0f172a', roughness: 0.3 })
      );
      plaque.position.set(-16.52, 2.7, 3.2 + i * 1.9);
      scene.add(plaque);
      const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.05, 20), goldMat);
      disc.rotation.z = Math.PI / 2;
      disc.position.set(-16.43, 2.7, 3.2 + i * 1.9);
      scene.add(disc);
    }

    const loungeSign = makeRoomSign('ARTIST LOUNGE • GOLD PLAQUES', '#c084fc', 5.0);
    loungeSign.position.set(-11.5, 4.2, 7.8);
    scene.add(loungeSign);

    // ---- 5. LISTENING ROOM (RIGHT SOUTH) ----
    const towerL = buildStudioSpeaker(2.2, 0.58, '#a855f7');
    towerL.position.set(13.8, 0, 4.2);
    towerL.rotation.y = -Math.PI / 2 - 0.25;
    scene.add(towerL);

    const towerR = buildStudioSpeaker(2.2, 0.58, '#a855f7');
    towerR.position.set(13.8, 0, 8.8);
    towerR.rotation.y = -Math.PI / 2 + 0.25;
    scene.add(towerR);

    const deckStand = new THREE.Mesh(
      new THREE.BoxGeometry(1.4, 0.95, 2.8),
      new THREE.MeshStandardMaterial({ color: '#141428', metalness: 0.5, roughness: 0.35 })
    );
    deckStand.position.set(12.2, 0.48, 6.5);
    scene.add(deckStand);

    const vinylPlatter = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 0.05, 24), goldMat);
    vinylPlatter.position.set(12.2, 0.99, 6.5);
    scene.add(vinylPlatter);

    const listenHalo = new THREE.Mesh(
      new THREE.TorusGeometry(1.05, 0.05, 10, 32),
      new THREE.MeshStandardMaterial({ color: '#a855f7', emissive: '#a855f7', emissiveIntensity: 1.4 })
    );
    listenHalo.rotation.x = Math.PI / 2;
    listenHalo.position.set(10.5, 0.04, 6.5);
    scene.add(listenHalo);

    const listenSign = makeRoomSign('LISTENING ROOM • CHARTS DECK', '#a855f7', 5.0);
    listenSign.position.set(11.6, 4.2, 6.5);
    scene.add(listenSign);

    // ---- 6. LIVE VIRTUAL CONCERT STAGE (CENTER SOUTH) ----
    const stageDeck = new THREE.Mesh(
      new THREE.BoxGeometry(8.2, 0.45, 4.2),
      new THREE.MeshStandardMaterial({ color: '#121226', roughness: 0.35, metalness: 0.6 })
    );
    stageDeck.position.set(0, 0.22, 11.4);
    scene.add(stageDeck);

    const stageTrim = new THREE.Mesh(
      new THREE.BoxGeometry(8.35, 0.09, 4.35),
      new THREE.MeshStandardMaterial({ color: '#22c55e', emissive: '#22c55e', emissiveIntensity: 1.5 })
    );
    stageTrim.position.set(0, 0.44, 11.4);
    scene.add(stageTrim);

    const stageMic = buildStudioMicAndHeadphones('#22c55e');
    stageMic.position.set(0, 0.45, 10.6);
    scene.add(stageMic);

    // Animated stage equalizer bars
    const eqBars: THREE.Mesh[] = [];
    for (let i = -4; i <= 4; i++) {
      const bar = new THREE.Mesh(
        new THREE.BoxGeometry(0.42, 1.4, 0.24),
        new THREE.MeshStandardMaterial({
          color: i % 2 === 0 ? '#00e5ff' : '#a855f7',
          emissive: i % 2 === 0 ? '#00e5ff' : '#a855f7',
          emissiveIntensity: 1.4,
        })
      );
      bar.position.set(i * 0.72, 1.35, 13.15);
      scene.add(bar);
      eqBars.push(bar);
    }

    const stageSign = makeRoomSign('CLOUT CITY LIVE CONCERT STAGE', '#22c55e', 5.4);
    stageSign.position.set(0, 4.6, 11.6);
    scene.add(stageSign);

    // Local Player 3D Avatar inside Studio!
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
        const sy = 0.45 + Math.abs(Math.sin(elapsed * 4.5 + idx * 0.75)) * 1.45;
        bar.scale.y = sy;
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
        playerPosRef.current.x = Math.max(-15.2, Math.min(15.2, playerPosRef.current.x + worldDx * speed * dt));
        playerPosRef.current.z = Math.max(-11.5, Math.min(11.8, playerPosRef.current.z + worldDz * speed * dt));
        playerPosRef.current.rotY = Math.atan2(worldDx, worldDz);
      }

      localRig.root.position.set(playerPosRef.current.x, 0, playerPosRef.current.z);
      localRig.root.rotation.y = playerPosRef.current.rotY;
      animateAvatarRig(localRig, elapsed, { moving, emote: '', speaking: false });

      // Detect nearest interactive microphone / console / stage station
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

      // Smooth 3rd-person indoor follow camera
      const camDist = 5.4;
      const desiredX = playerPosRef.current.x + Math.sin(cameraYawRef.current) * camDist;
      const desiredZ = playerPosRef.current.z + Math.cos(cameraYawRef.current) * camDist;
      camera.position.x += (desiredX - camera.position.x) * 0.15;
      camera.position.z += (desiredZ - camera.position.z) * 0.15;
      camera.position.y += (3.15 - camera.position.y) * 0.15;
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

  // Keyboard walk + E to interact with microphone / console / stage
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
          <button type="button" className="btn-ghost" style={{ padding: '6px 10px', fontSize: '0.78rem' }} onClick={onExitToCity}>
            <ArrowLeft size={14} /> Exit to Clout City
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

      {/* Interactive 3D Recording Studio Viewport */}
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
        }}
      >
        <div
          ref={mountRef}
          onPointerDown={(e) => {
            orbitRef.current = { active: true, lastX: e.clientX };
          }}
          onPointerMove={(e) => {
            if (!orbitRef.current.active) return;
            const dx = e.clientX - orbitRef.current.lastX;
            orbitRef.current.lastX = e.clientX;
            cameraYawRef.current -= dx * 0.008;
          }}
          onPointerUp={() => {
            orbitRef.current.active = false;
          }}
          onPointerCancel={() => {
            orbitRef.current.active = false;
          }}
          style={{ width: '100%', height: '100%', touchAction: 'none', cursor: 'grab' }}
        />

        {/* Top-Left Hint */}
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

        {/* Interactive Station Prompt */}
        {nearbyStation && (
          <div
            style={{
              position: 'absolute',
              top: 48,
              left: '50%',
              transform: 'translateX(-50%)',
              zIndex: 18,
            }}
          >
            <button
              type="button"
              id="studio3d-interact-btn"
              className="btn-gold"
              style={{
                padding: '10px 18px',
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

        {/* Mobile Thumbstick */}
        <div
          aria-label="Studio movement thumbstick"
          onPointerDown={(e) => {
            e.stopPropagation();
            const rect = e.currentTarget.getBoundingClientRect();
            thumbRef.current = { active: true, cx: rect.left + rect.width / 2, cy: rect.top + rect.height / 2 };
            e.currentTarget.setPointerCapture?.(e.pointerId);
          }}
          onPointerMove={(e) => {
            if (!thumbRef.current.active) return;
            e.stopPropagation();
            const dx = (e.clientX - thumbRef.current.cx) / 40;
            const dy = (e.clientY - thumbRef.current.cy) / 40;
            const len = Math.hypot(dx, dy);
            joyVecRef.current = { x: len > 1 ? dx / len : dx, z: len > 1 ? dy / len : dy };
          }}
          onPointerUp={(e) => {
            e.stopPropagation();
            thumbRef.current.active = false;
            joyVecRef.current = { x: 0, z: 0 };
          }}
          onPointerCancel={() => {
            thumbRef.current.active = false;
            joyVecRef.current = { x: 0, z: 0 };
          }}
          style={{
            position: 'absolute',
            left: 16,
            bottom: 16,
            width: 92,
            height: 92,
            borderRadius: '50%',
            background: 'rgba(12, 12, 26, 0.65)',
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
              width: 36,
              height: 36,
              borderRadius: '50%',
              background: 'rgba(245, 197, 66, 0.35)',
              border: '1px solid #f5c542',
              fontSize: '0.62rem',
              display: 'grid',
              placeItems: 'center',
              fontWeight: 800,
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
                padding: '9px 11px',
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
