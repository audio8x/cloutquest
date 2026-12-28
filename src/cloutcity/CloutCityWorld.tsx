import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import {
  Mic,
  MicOff,
  Volume2,
  VolumeX,
  Phone,
  PhoneOff,
  Users,
  MapPin,
  Coins,
  Sparkles,
  Home,
  ShieldAlert,
  Ban,
  Flag,
  Radio,
  LogIn,
  Hand,
  Zap,
  ShoppingBag,
  Disc3,
} from 'lucide-react';
import { PublicProfile, Team } from '../types';
import { apiRequest } from '../utils/api';
import {
  AvatarConfig,
  CityBuildingDef,
  CloutCityPlayerProfile,
  RemotePlayerState,
  VoiceMode,
  VoicePeerState,
  VoiceScope,
} from './types';
import { CATALOG_STATS, CLOUT_CITY_BUILDINGS } from './catalog';
import { animateAvatarRig, ArticulatedAvatarRig, buildArticulatedAvatar } from './avatarBuilder';
import { CloutCityRealtimeEngine, IncomingCallPayload } from './voiceEngine';
import { loadCloutCityProfile, saveCloutCityProfile } from './storage';
import { CharacterCreatorStudio } from './CharacterCreatorStudio';
import { StoreAndWardrobeModal } from './StoreAndWardrobeModal';
import { CloutRecordsInterior3D, StudioStationTarget } from './CloutRecordsInterior3D';

interface CloutCityWorldProps {
  currentUserId?: string;
  currentProfile: PublicProfile | null;
  myTeams: Team[];
  onSignIn: () => void;
  onNotify: (msg: string, isError?: boolean) => void;
  onReportVoiceUser: (targetUid: string, targetName: string) => void;
  onOpenCloutRecords?: (section: StudioStationTarget) => void;
}

interface RemoteRigEntry {
  rig: ArticulatedAvatarRig;
  configHash: string;
  lowDetail: boolean;
  targetX: number;
  targetZ: number;
  targetRotY: number;
  moving: boolean;
  emote: '' | 'wave' | 'hype';
  speaking: boolean;
}

function makeBuildingSignSprite(title: string, subtitle: string, accentHex: string): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = 'rgba(7, 7, 18, 0.9)';
    ctx.strokeStyle = accentHex;
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.roundRect(8, 8, 496, 112, 22);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 34px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(title, 256, 58);

    ctx.fillStyle = accentHex;
    ctx.font = 'bold 19px sans-serif';
    ctx.fillText(subtitle.slice(0, 44), 256, 96);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true }));
  sprite.scale.set(8.2, 2.05, 1);
  return sprite;
}

export const CloutCityWorld: React.FC<CloutCityWorldProps> = ({
  currentUserId,
  currentProfile,
  myTeams,
  onSignIn,
  onNotify,
  onReportVoiceUser,
  onOpenCloutRecords,
}) => {
  const [cityProfile, setCityProfile] = useState<CloutCityPlayerProfile | null>(null);
  const [loadingProfile, setLoadingProfile] = useState(true);
  const [showStudio, setShowStudio] = useState(false);
  const [insideCloutRecords, setInsideCloutRecords] = useState(false);
  const [activeBuilding, setActiveBuilding] = useState<CityBuildingDef | null>(null);
  const [nearbyBuilding, setNearbyBuilding] = useState<CityBuildingDef | null>(null);
  const [showCityMap, setShowCityMap] = useState(false);
  const [showVoiceDrawer, setShowVoiceDrawer] = useState(false);
  const [showVoiceConsentModal, setShowVoiceConsentModal] = useState(false);
  const [ageCheckbox, setAgeCheckbox] = useState(false);

  // Realtime multiplayer & voice state
  const [netStatus, setNetStatus] = useState<'connecting' | 'connected' | 'disconnected'>('disconnected');
  const [remotePlayers, setRemotePlayers] = useState<RemotePlayerState[]>([]);
  const [voicePeers, setVoicePeers] = useState<VoicePeerState[]>([]);
  const [voiceMode, setVoiceMode] = useState<VoiceMode>('off');
  const [voiceScope, setVoiceScope] = useState<VoiceScope>('proximity');
  const [crewRoom, setCrewRoom] = useState<string>('');
  const [pttHeld, setPttHeld] = useState(false);
  const [localSpeaking, setLocalSpeaking] = useState(false);
  const [localMicLevel, setLocalMicLevel] = useState(0);
  const [incomingCall, setIncomingCall] = useState<IncomingCallPayload | null>(null);
  const [activeCall, setActiveCall] = useState<{ uid: string; name: string } | null>(null);

  // 3D World Refs
  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const localRigRef = useRef<ArticulatedAvatarRig | null>(null);
  const remoteRigsRef = useRef<Map<string, RemoteRigEntry>>(new Map());
  const engineRef = useRef<CloutCityRealtimeEngine | null>(null);

  const playerPosRef = useRef({ x: 0, y: 0, z: 6, rotY: Math.PI });
  const cameraYawRef = useRef(0);
  const keysRef = useRef<Set<string>>(new Set());
  const joyVecRef = useRef({ x: 0, z: 0 });
  const emoteRef = useRef<'' | 'wave' | 'hype'>('');
  const localSpeakingRef = useRef(false);
  const avatarCfgRef = useRef<AvatarConfig | null>(null);
  const orbitDragRef = useRef<{ active: boolean; lastX: number }>({ active: false, lastX: 0 });
  const thumbRef = useRef<{ active: boolean; cx: number; cy: number }>({ active: false, cx: 0, cy: 0 });

  useEffect(() => {
    localSpeakingRef.current = localSpeaking;
  }, [localSpeaking]);

  useEffect(() => {
    if (cityProfile?.avatarConfig) {
      avatarCfgRef.current = cityProfile.avatarConfig;
    }
  }, [cityProfile?.avatarConfig]);

  // Load player's persistent Clout City profile & auto-open full-screen Studio on first entry!
  useEffect(() => {
    if (!currentUserId) {
      setCityProfile(null);
      setLoadingProfile(false);
      return;
    }
    setLoadingProfile(true);
    void loadCloutCityProfile(currentUserId).then((loaded) => {
      setCityProfile(loaded);
      setLoadingProfile(false);
      if (!loaded.hasCreatedCharacter) {
        setShowStudio(true);
      }
    });
  }, [currentUserId]);

  const ownedSet = useMemo(() => new Set(cityProfile?.ownedItems || []), [cityProfile?.ownedItems]);

  const persistProfile = useCallback(async (next: CloutCityPlayerProfile) => {
    setCityProfile(next);
    const saved = await saveCloutCityProfile(next);
    setCityProfile(saved);
    return saved;
  }, []);

  // Connect real-time multiplayer + WebRTC voice signaling engine
  useEffect(() => {
    if (!currentUserId || !cityProfile) return;
    const engine = new CloutCityRealtimeEngine({
      onPlayersChange: (players) => setRemotePlayers(players),
      onVoicePeersChange: (peers) => setVoicePeers(peers),
      onLocalSpeakingChange: (sp, lvl) => {
        setLocalSpeaking(sp);
        setLocalMicLevel(lvl);
      },
      onConnectionChange: (st) => setNetStatus(st),
      onIncomingCall: (c) => setIncomingCall(c),
      onActiveCallChange: (partner) => setActiveCall(partner),
      onError: (msg) => onNotify(msg, true),
    });
    engineRef.current = engine;

    void engine.connect({
      uid: currentUserId,
      displayName: currentProfile?.displayName || 'Challenger',
      handle: currentProfile?.handle || 'player',
      level: currentProfile?.level || 1,
      avatarConfig: cityProfile.avatarConfig,
      blockedUids: cityProfile.blockedUids,
    });

    return () => {
      engine.destroy();
      engineRef.current = null;
    };
  }, [currentUserId, Boolean(cityProfile)]);

  // Keep blocked users synced into voice engine
  useEffect(() => {
    if (cityProfile && engineRef.current) {
      engineRef.current.setBlockedUids(cityProfile.blockedUids);
    }
  }, [cityProfile?.blockedUids]);

  // Build & run the 3D Clout City World scene
  useEffect(() => {
    const container = canvasMountRef.current;
    if (!container || !cityProfile || insideCloutRecords) return;

    const width = container.clientWidth || 800;
    const height = container.clientHeight || 540;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#060612');
    scene.fog = new THREE.FogExp2('#080818', 0.014);
    sceneRef.current = scene;

    const camera = new THREE.PerspectiveCamera(56, width / height, 0.2, 160);
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    } catch {
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    // City Neon Night Lighting
    scene.add(new THREE.AmbientLight('#b4c6fc', 0.72));
    const moon = new THREE.DirectionalLight('#e0e7ff', 1.2);
    moon.position.set(18, 34, 22);
    scene.add(moon);

    const plazaGlow = new THREE.PointLight('#a855f7', 3.5, 42);
    plazaGlow.position.set(0, 8, 0);
    scene.add(plazaGlow);

    // Ground & Neon Boulevard Grid
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(130, 130),
      new THREE.MeshStandardMaterial({ color: '#0c0c18', roughness: 0.88, metalness: 0.12 })
    );
    ground.rotation.x = -Math.PI / 2;
    scene.add(ground);

    const grid = new THREE.GridHelper(110, 44, '#a855f7', '#1e1b4b');
    grid.position.y = 0.015;
    scene.add(grid);

    // Central CloutQuest Plaza Hologram Fountain
    const plazaPad = new THREE.Mesh(
      new THREE.CylinderGeometry(5.5, 6.0, 0.24, 32),
      new THREE.MeshStandardMaterial({ color: '#14142b', roughness: 0.4, metalness: 0.6 })
    );
    plazaPad.position.y = 0.12;
    scene.add(plazaPad);

    const plazaRing = new THREE.Mesh(
      new THREE.TorusGeometry(5.6, 0.08, 10, 48),
      new THREE.MeshStandardMaterial({ color: '#00e5ff', emissive: '#00e5ff', emissiveIntensity: 1.6 })
    );
    plazaRing.rotation.x = Math.PI / 2;
    plazaRing.position.y = 0.25;
    scene.add(plazaRing);

    const monument = new THREE.Mesh(
      new THREE.OctahedronGeometry(1.35, 0),
      new THREE.MeshStandardMaterial({
        color: '#f5c542',
        emissive: '#a855f7',
        emissiveIntensity: 0.75,
        metalness: 0.9,
        roughness: 0.15,
      })
    );
    monument.position.set(0, 2.7, 0);
    scene.add(monument);

    // Build all 9 Interactive Clout City Businesses & Apartment!
    const doorPortals: THREE.Mesh[] = [];
    for (const b of CLOUT_CITY_BUILDINGS) {
      const bodyMat = new THREE.MeshStandardMaterial({ color: '#131326', roughness: 0.55, metalness: 0.35 });
      const bMesh = new THREE.Mesh(new THREE.BoxGeometry(b.width, b.height, b.depth), bodyMat);
      bMesh.position.set(b.x, b.height / 2, b.z);
      scene.add(bMesh);

      // Glowing Roof Neon Trim
      const trimMat = new THREE.MeshStandardMaterial({
        color: b.accentHex,
        emissive: b.accentHex,
        emissiveIntensity: 1.6,
      });
      const roofTrim = new THREE.Mesh(new THREE.BoxGeometry(b.width + 0.25, 0.22, b.depth + 0.25), trimMat);
      roofTrim.position.set(b.x, b.height + 0.05, b.z);
      scene.add(roofTrim);

      // Illuminated Glass Storefront Door Facing Plaza
      const doorFaceZ = b.doorZ > b.z ? b.z + b.depth / 2 + 0.04 : b.z - b.depth / 2 - 0.04;
      const glass = new THREE.Mesh(
        new THREE.PlaneGeometry(3.4, 3.6),
        new THREE.MeshStandardMaterial({
          color: b.accentHex,
          emissive: b.accentHex,
          emissiveIntensity: 0.65,
          transparent: true,
          opacity: 0.72,
          side: THREE.DoubleSide,
        })
      );
      glass.position.set(b.doorX, 1.85, doorFaceZ);
      scene.add(glass);

      // Pulsing Walk-In Entry Portal Ring on Ground
      const portal = new THREE.Mesh(
        new THREE.TorusGeometry(1.55, 0.09, 10, 32),
        trimMat
      );
      portal.rotation.x = Math.PI / 2;
      portal.position.set(b.doorX, 0.08, b.doorZ);
      scene.add(portal);
      doorPortals.push(portal);

      // Readable Neon Building Sign
      const sign = makeBuildingSignSprite(b.name, b.subtitle, b.accentHex);
      sign.position.set(b.x, b.height + 1.8, b.z);
      scene.add(sign);
    }

    // Background Neon Skyline Silhouette Towers
    const towerCoords = [
      [-48, -42, 26], [-24, -46, 34], [0, -48, 42], [26, -45, 31], [48, -40, 28],
      [-52, 0, 24], [52, 0, 27], [-46, 44, 30], [46, 44, 33],
    ];
    const towerMat = new THREE.MeshStandardMaterial({ color: '#0c0c1b', roughness: 0.7, metalness: 0.3 });
    for (const [tx, tz, th] of towerCoords) {
      const tMesh = new THREE.Mesh(new THREE.BoxGeometry(9, th, 9), towerMat);
      tMesh.position.set(tx, th / 2, tz);
      scene.add(tMesh);
    }

    // Local Player Articulated Avatar
    const localRig = buildArticulatedAvatar(cityProfile.avatarConfig, {
      displayName: currentProfile?.displayName || 'You',
      level: currentProfile?.level || 1,
      showNameplate: true,
      lowDetail: false,
    });
    localRig.root.position.set(playerPosRef.current.x, 0, playerPosRef.current.z);
    localRig.root.rotation.y = playerPosRef.current.rotY;
    scene.add(localRig.root);
    localRigRef.current = localRig;

    const clock = new THREE.Clock();
    let lastNetSend = 0;
    let lastNearbyId = '';
    let animId = 0;

    const animate = () => {
      animId = window.requestAnimationFrame(animate);
      const dt = Math.min(0.05, clock.getDelta());
      const elapsed = clock.getElapsedTime();

      monument.rotation.y = elapsed * 0.7;
      monument.position.y = 2.6 + Math.sin(elapsed * 2) * 0.22;

      for (const p of doorPortals) {
        const s = 1 + Math.sin(elapsed * 3.2) * 0.05;
        p.scale.set(s, s, 1);
      }

      // Compute movement vector from WASD/Arrows + Mobile Thumbstick
      let inputX = joyVecRef.current.x;
      let inputZ = joyVecRef.current.z;
      const keys = keysRef.current;
      if (keys.has('KeyW') || keys.has('ArrowUp')) inputZ -= 1;
      if (keys.has('KeyS') || keys.has('ArrowDown')) inputZ += 1;
      if (keys.has('KeyA') || keys.has('ArrowLeft')) inputX -= 1;
      if (keys.has('KeyD') || keys.has('ArrowRight')) inputX += 1;

      const mag = Math.hypot(inputX, inputZ);
      const moving = mag > 0.08;
      if (moving) {
        const nx = inputX / Math.max(1, mag);
        const nz = inputZ / Math.max(1, mag);
        // Rotate movement relative to camera yaw
        const sinY = Math.sin(cameraYawRef.current);
        const cosY = Math.cos(cameraYawRef.current);
        const worldDx = nx * cosY + nz * sinY;
        const worldDz = -nx * sinY + nz * cosY;

        const speed = 7.4;
        const nextX = Math.max(-42, Math.min(42, playerPosRef.current.x + worldDx * speed * dt));
        const nextZ = Math.max(-34, Math.min(38, playerPosRef.current.z + worldDz * speed * dt));

        // Simple AABB building collision so players walk cleanly around storefronts
        let blocked = false;
        for (const b of CLOUT_CITY_BUILDINGS) {
          if (
            nextX > b.x - b.width / 2 - 0.55 &&
            nextX < b.x + b.width / 2 + 0.55 &&
            nextZ > b.z - b.depth / 2 - 0.55 &&
            nextZ < b.z + b.depth / 2 + 0.55
          ) {
            blocked = true;
            break;
          }
        }
        if (!blocked) {
          playerPosRef.current.x = nextX;
          playerPosRef.current.z = nextZ;
        }
        playerPosRef.current.rotY = Math.atan2(worldDx, worldDz);
        emoteRef.current = '';
      }

      // Update local avatar transform & shared skeleton animation
      if (localRigRef.current) {
        localRigRef.current.root.position.set(playerPosRef.current.x, 0, playerPosRef.current.z);
        localRigRef.current.root.rotation.y = playerPosRef.current.rotY;
        animateAvatarRig(localRigRef.current, elapsed, {
          moving,
          emote: emoteRef.current,
          speaking: localSpeakingRef.current,
        });
      }

      // Detect walk-in proximity to any store/apartment portal
      let closestB: CityBuildingDef | null = null;
      let closestDist = 3.2;
      for (const b of CLOUT_CITY_BUILDINGS) {
        const d = Math.hypot(playerPosRef.current.x - b.doorX, playerPosRef.current.z - b.doorZ);
        if (d < closestDist) {
          closestDist = d;
          closestB = b;
        }
      }
      const nextId = closestB?.id || '';
      if (nextId !== lastNearbyId) {
        lastNearbyId = nextId;
        setNearbyBuilding(closestB);
      }

      // Smoothly interpolate & animate all multiplayer remote avatars
      for (const entry of remoteRigsRef.current.values()) {
        const pos = entry.rig.root.position;
        pos.x += (entry.targetX - pos.x) * Math.min(1, dt * 10);
        pos.z += (entry.targetZ - pos.z) * Math.min(1, dt * 10);
        entry.rig.root.rotation.y = entry.targetRotY;
        animateAvatarRig(entry.rig, elapsed, {
          moving: entry.moving,
          emote: entry.emote,
          speaking: entry.speaking,
        });
      }

      // Broadcast player state at ~15 Hz
      if (elapsed - lastNetSend > 0.066) {
        lastNetSend = elapsed;
        engineRef.current?.sendPlayerState({
          x: playerPosRef.current.x,
          y: 0,
          z: playerPosRef.current.z,
          rotY: playerPosRef.current.rotY,
          moving,
          emote: emoteRef.current,
        });
      }

      // Smooth 3rd-person follow camera
      const camDist = 6.4;
      const desiredCamX = playerPosRef.current.x + Math.sin(cameraYawRef.current) * camDist;
      const desiredCamZ = playerPosRef.current.z + Math.cos(cameraYawRef.current) * camDist;
      camera.position.x += (desiredCamX - camera.position.x) * 0.14;
      camera.position.z += (desiredCamZ - camera.position.z) * 0.14;
      camera.position.y += (3.6 - camera.position.y) * 0.14;
      camera.lookAt(playerPosRef.current.x, 1.55, playerPosRef.current.z);

      renderer.render(scene, camera);
    };
    animate();

    const ro = new ResizeObserver(() => {
      const nw = container.clientWidth || 800;
      const nh = container.clientHeight || 540;
      camera.aspect = nw / nh;
      camera.updateProjectionMatrix();
      renderer.setSize(nw, nh);
    });
    ro.observe(container);

    return () => {
      window.cancelAnimationFrame(animId);
      ro.disconnect();
      if (localRigRef.current) {
        scene.remove(localRigRef.current.root);
        localRigRef.current.dispose();
        localRigRef.current = null;
      }
      for (const entry of remoteRigsRef.current.values()) {
        scene.remove(entry.rig.root);
        entry.rig.dispose();
      }
      remoteRigsRef.current.clear();
      renderer.dispose();
    };
  }, [Boolean(cityProfile), insideCloutRecords]);

  // Hot-swap local 3D avatar mesh whenever customization/outfit changes (loads ONLY equipped items!)
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene || !cityProfile) return;
    if (localRigRef.current) {
      scene.remove(localRigRef.current.root);
      localRigRef.current.dispose();
    }
    const nextRig = buildArticulatedAvatar(cityProfile.avatarConfig, {
      displayName: currentProfile?.displayName || 'You',
      level: currentProfile?.level || 1,
      showNameplate: true,
      lowDetail: false,
    });
    nextRig.root.position.set(playerPosRef.current.x, 0, playerPosRef.current.z);
    nextRig.root.rotation.y = playerPosRef.current.rotY;
    scene.add(nextRig.root);
    localRigRef.current = nextRig;

    // Broadcast updated outfit immediately to other players!
    engineRef.current?.sendPlayerState({
      x: playerPosRef.current.x,
      y: 0,
      z: playerPosRef.current.z,
      rotY: playerPosRef.current.rotY,
      moving: false,
      emote: emoteRef.current,
      avatarConfig: cityProfile.avatarConfig,
    });
  }, [cityProfile?.avatarConfig, currentProfile?.displayName, currentProfile?.level]);

  // Sync deduplicated remote multiplayer avatars + LOD switching
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    const voiceSpeakMap = new Map(voicePeers.map((v) => [v.uid, v.speaking]));
    const activeUids = new Set<string>();

    for (const p of remotePlayers) {
      activeUids.add(p.uid);
      const dist = Math.hypot(p.x - playerPosRef.current.x, p.z - playerPosRef.current.z);
      const lowDetail = dist > 28;
      const hash = JSON.stringify(p.avatarConfig || {});
      const speaking = Boolean(voiceSpeakMap.get(p.uid) || p.speaking);
      const existing = remoteRigsRef.current.get(p.uid);

      if (!existing || existing.configHash !== hash || existing.lowDetail !== lowDetail) {
        if (existing) {
          scene.remove(existing.rig.root);
          existing.rig.dispose();
        }
        const rig = buildArticulatedAvatar(p.avatarConfig, {
          displayName: p.displayName,
          level: p.level,
          showNameplate: true,
          lowDetail,
        });
        rig.root.position.set(p.x, 0, p.z);
        rig.root.rotation.y = p.rotY;
        scene.add(rig.root);
        remoteRigsRef.current.set(p.uid, {
          rig,
          configHash: hash,
          lowDetail,
          targetX: p.x,
          targetZ: p.z,
          targetRotY: p.rotY,
          moving: p.moving,
          emote: p.emote,
          speaking,
        });
      } else {
        existing.targetX = p.x;
        existing.targetZ = p.z;
        existing.targetRotY = p.rotY;
        existing.moving = p.moving;
        existing.emote = p.emote;
        existing.speaking = speaking;
      }
    }

    for (const [uid, entry] of Array.from(remoteRigsRef.current.entries())) {
      if (!activeUids.has(uid)) {
        scene.remove(entry.rig.root);
        entry.rig.dispose();
        remoteRigsRef.current.delete(uid);
      }
    }
  }, [remotePlayers, voicePeers]);

  // Keyboard controls (WASD/Arrows + Spacebar Push-to-Talk + E to enter store)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      keysRef.current.add(e.code);
      if (e.code === 'Space' && voiceMode === 'push_to_talk') {
        e.preventDefault();
        setPttHeld(true);
        engineRef.current?.setPushToTalkPressed(true);
      }
      if (e.code === 'KeyE' && nearbyBuilding && !activeBuilding && !showStudio && !insideCloutRecords) {
        if (nearbyBuilding.id === 'clout_records') {
          setInsideCloutRecords(true);
        } else {
          setActiveBuilding(nearbyBuilding);
        }
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      keysRef.current.delete(e.code);
      if (e.code === 'Space' && voiceMode === 'push_to_talk') {
        setPttHeld(false);
        engineRef.current?.setPushToTalkPressed(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [voiceMode, nearbyBuilding, activeBuilding, showStudio, insideCloutRecords]);

  // ================== ACTIONS: PURCHASES, OUTFITS, VOICE SAFETY ==================

  const handleSaveCharacterStudio = async (nextConfig: AvatarConfig) => {
    if (!cityProfile) return;
    await persistProfile({
      ...cityProfile,
      hasCreatedCharacter: true,
      avatarConfig: nextConfig,
    });
    setShowStudio(false);
    onNotify('Character saved to your CloutQuest account! Welcome to Clout City.');
  };

  const handleEquipConfig = async (nextConfig: AvatarConfig) => {
    if (!cityProfile) return;
    await persistProfile({ ...cityProfile, avatarConfig: nextConfig });
    onNotify('Look updated!');
  };

  const handlePurchaseItem = async (
    itemId: string,
    priceCoins: number,
    label: string,
    applyFn: (c: AvatarConfig) => AvatarConfig
  ) => {
    if (!cityProfile) return;
    if (cityProfile.cloutCoins < priceCoins) {
      onNotify(`Need ${priceCoins} CloutCoins to buy "${label}". Earn free CloutCoins via daily challenges & streaks!`, true);
      return;
    }
    try {
      // Server-side validation of cosmetic purchase (zero pay-to-win)
      await apiRequest('/api/clout-city/purchase', {
        method: 'POST',
        body: { itemId, priceCoins, currentBalance: cityProfile.cloutCoins },
      });
      const nextConfig = applyFn(cityProfile.avatarConfig);
      await persistProfile({
        ...cityProfile,
        cloutCoins: Math.max(0, cityProfile.cloutCoins - priceCoins),
        ownedItems: Array.from(new Set([...cityProfile.ownedItems, itemId])),
        avatarConfig: nextConfig,
      });
      onNotify(`Purchased & equipped "${label}" for ${priceCoins} CloutCoins!`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Purchase failed.', true);
    }
  };

  const handleRewardedUnlockItem = async (
    itemId: string,
    label: string,
    applyFn: (c: AvatarConfig) => AvatarConfig
  ) => {
    if (!cityProfile) return;
    const nextConfig = applyFn(cityProfile.avatarConfig);
    await persistProfile({
      ...cityProfile,
      ownedItems: Array.from(new Set([...cityProfile.ownedItems, itemId])),
      avatarConfig: nextConfig,
    });
    onNotify(`Unlocked & equipped "${label}" via voluntary cosmetic reward!`);
  };

  const handleSaveOutfit = async (name: string, cfg: AvatarConfig) => {
    if (!cityProfile) return;
    const outfit = {
      id: `fit_${Date.now()}`,
      name,
      equipped: cfg.equipped,
      customColors: cfg.customColors,
      hairId: cfg.hairId,
      createdAt: new Date().toISOString(),
    };
    await persistProfile({
      ...cityProfile,
      savedOutfits: [outfit, ...cityProfile.savedOutfits].slice(0, 20),
    });
    onNotify(`Saved outfit "${name}" to your Apartment Wardrobe!`);
  };

  const handleDeleteOutfit = async (outfitId: string) => {
    if (!cityProfile) return;
    await persistProfile({
      ...cityProfile,
      savedOutfits: cityProfile.savedOutfits.filter((o) => o.id !== outfitId),
    });
    onNotify('Saved outfit removed.');
  };

  const handleActivateVoice = async (mode: 'push_to_talk' | 'open_mic') => {
    if (!cityProfile) return;
    if (!cityProfile.ageConfirmed) {
      setShowVoiceConsentModal(true);
      return;
    }
    const ok = await engineRef.current?.enableVoice(mode);
    if (ok) {
      setVoiceMode(mode);
      if (!cityProfile.voiceOptIn) {
        await persistProfile({ ...cityProfile, voiceOptIn: true });
      }
      onNotify(
        mode === 'push_to_talk'
          ? 'Proximity Voice Active (Push-to-Talk: Hold Space or Hold Mic button).'
          : 'Proximity Voice Active (Open Mic).'
      );
    }
  };

  const handleConfirmVoiceSafety = async () => {
    if (!cityProfile || !ageCheckbox) return;
    setShowVoiceConsentModal(false);
    await persistProfile({ ...cityProfile, ageConfirmed: true, voiceOptIn: true });
    const ok = await engineRef.current?.enableVoice('push_to_talk');
    if (ok) {
      setVoiceMode('push_to_talk');
      onNotify('Real-time spatial voice enabled! Hold Space or Hold-to-Talk to speak.');
    }
  };

  const handleBlockPlayer = async (uid: string, name: string) => {
    if (!cityProfile) return;
    const nextBlocked = Array.from(new Set([...cityProfile.blockedUids, uid]));
    await persistProfile({ ...cityProfile, blockedUids: nextBlocked });
    engineRef.current?.setBlockedUids(nextBlocked);
    onNotify(`Blocked ${name}. They can no longer hear you or call you.`);
  };

  const fastTravelTo = (b: CityBuildingDef) => {
    playerPosRef.current.x = b.doorX;
    playerPosRef.current.z = b.doorZ;
    setShowCityMap(false);
    setNearbyBuilding(b);
    if (b.id === 'clout_records') {
      setInsideCloutRecords(true);
    } else {
      setActiveBuilding(b);
    }
  };

  if (!currentUserId) {
    return (
      <section className="cq-empty">
        <Sparkles size={38} color="#f5c542" />
        <h1 className="cq-h1" style={{ fontSize: '1.55rem' }}>Welcome to Clout City 3D</h1>
        <p style={{ color: 'var(--text-secondary)', maxWidth: 480 }}>
          Sign in with Google to create your realistic 3D character ({CATALOG_STATS.totalHairVariations} hairstyles,{' '}
          {CATALOG_STATS.totalClothingVariations.toLocaleString()} clothing &amp; accessory items), explore 8 walk-in stores, record music inside <strong>Clout Records AI Studio</strong>, and talk with nearby players using real-time 3D spatial voice chat.
        </p>
        <button className="btn-glow" onClick={onSignIn}>
          <LogIn size={16} /> Sign in with Google to Enter Clout City
        </button>
      </section>
    );
  }

  if (loadingProfile || !cityProfile) {
    return (
      <section className="cq-card" style={{ padding: 32, textAlign: 'center', color: 'var(--text-secondary)' }}>
        Loading your Clout City character &amp; wardrobe...
      </section>
    );
  }

  if (insideCloutRecords) {
    return (
      <CloutRecordsInterior3D
        avatarConfig={cityProfile.avatarConfig}
        displayName={currentProfile?.displayName || 'You'}
        level={currentProfile?.level || 1}
        onExitToCity={() => setInsideCloutRecords(false)}
        onOpenStudioInterface={(section) => {
          if (onOpenCloutRecords) {
            onOpenCloutRecords(section);
          }
        }}
      />
    );
  }

  return (
    <section aria-label="Clout City 3D Multiplayer World" style={{ position: 'relative' }}>
      {/* Full-Screen Character Creation Studio (auto-opens on first entry!) */}
      {showStudio && (
        <CharacterCreatorStudio
          initialConfig={cityProfile.avatarConfig}
          ownedItems={ownedSet}
          isFirstTime={!cityProfile.hasCreatedCharacter}
          onSaveAndEnter={handleSaveCharacterStudio}
          onCancel={cityProfile.hasCreatedCharacter ? () => setShowStudio(false) : undefined}
        />
      )}

      {/* Top Clout City HUD Strip */}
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
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span className="cq-pill purple">CLOUT CITY 3D</span>
          <span className={`cq-pill ${netStatus === 'connected' ? 'blue' : 'muted'}`}>
            <Radio size={12} /> {netStatus === 'connected' ? `${remotePlayers.length + 1} Online` : 'Connecting...'}
          </span>
          <span className="cq-pill gold">
            <Coins size={12} /> {cityProfile.cloutCoins.toLocaleString()} CC
          </span>
        </div>

        <div style={{ display: 'flex', gap: 7, flexWrap: 'wrap' }}>
          <button
            type="button"
            id="city-enter-clout-records-btn"
            className="btn-gold"
            style={{ padding: '6px 11px', fontSize: '0.76rem' }}
            onClick={() => setInsideCloutRecords(true)}
          >
            <Disc3 size={14} /> Clout Records
          </button>
          <button type="button" className="btn-ghost" style={{ padding: '6px 10px', fontSize: '0.76rem' }} onClick={() => setShowCityMap((v) => !v)}>
            <MapPin size={14} color="#00e5ff" /> Stores &amp; Map
          </button>
          <button
            type="button"
            className="btn-ghost"
            style={{ padding: '6px 10px', fontSize: '0.76rem' }}
            onClick={() => {
              const apt = CLOUT_CITY_BUILDINGS.find((b) => b.id === 'apartment');
              if (apt) setActiveBuilding(apt);
            }}
          >
            <Home size={14} color="#a855f7" /> Wardrobe
          </button>
          <button type="button" className="btn-ghost" style={{ padding: '6px 10px', fontSize: '0.76rem' }} onClick={() => setShowStudio(true)}>
            <Sparkles size={14} color="#f5c542" /> Studio
          </button>
          <button
            type="button"
            id="city-voice-btn"
            className={voiceMode !== 'off' ? 'btn-glow' : 'btn-gold'}
            style={{ padding: '6px 11px', fontSize: '0.76rem' }}
            onClick={() => {
              if (voiceMode === 'off' && !cityProfile.ageConfirmed) {
                setShowVoiceConsentModal(true);
              } else {
                setShowVoiceDrawer((v) => !v);
              }
            }}
          >
            {voiceMode !== 'off' ? <Mic size={14} /> : <MicOff size={14} />}
            Voice ({voiceMode === 'off' ? 'Off' : voiceScope === 'crew' ? 'Crew' : voiceScope === 'private_call' ? 'Call' : 'Spatial'})
          </button>
        </div>
      </div>

      {/* Incoming Friend Voice Call Banner */}
      {incomingCall && (
        <div
          style={{
            marginBottom: 10,
            padding: '12px 16px',
            borderRadius: 14,
            background: 'rgba(0, 229, 255, 0.16)',
            border: '1px solid #00e5ff',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 10,
            flexWrap: 'wrap',
          }}
        >
          <div style={{ fontWeight: 800, fontSize: '0.9rem' }}>
            Incoming Private Voice Call from {incomingCall.fromName} (@{incomingCall.fromHandle})
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              className="btn-glow"
              onClick={async () => {
                if (voiceMode === 'off') await handleActivateVoice('open_mic');
                engineRef.current?.acceptPrivateCall(incomingCall);
                setVoiceScope('private_call');
              }}
            >
              <Phone size={14} /> Accept
            </button>
            <button type="button" className="btn-danger" onClick={() => engineRef.current?.declinePrivateCall(incomingCall)}>
              <PhoneOff size={14} /> Decline
            </button>
          </div>
        </div>
      )}

      {/* 3D Interactive Canvas Container */}
      <div
        style={{
          position: 'relative',
          width: '100%',
          height: '66vh',
          minHeight: 440,
          borderRadius: 18,
          overflow: 'hidden',
          border: '1px solid rgba(168, 85, 247, 0.4)',
          background: '#060612',
        }}
      >
        <div
          ref={canvasMountRef}
          onPointerDown={(e) => {
            orbitDragRef.current = { active: true, lastX: e.clientX };
          }}
          onPointerMove={(e) => {
            if (!orbitDragRef.current.active) return;
            const dx = e.clientX - orbitDragRef.current.lastX;
            orbitDragRef.current.lastX = e.clientX;
            cameraYawRef.current -= dx * 0.008;
          }}
          onPointerUp={() => {
            orbitDragRef.current.active = false;
          }}
          onPointerCancel={() => {
            orbitDragRef.current.active = false;
          }}
          style={{ width: '100%', height: '100%', touchAction: 'none', cursor: 'grab' }}
        />

        {/* Walk-In Store Prompt (Appears automatically at any store door!) */}
        {nearbyBuilding && !activeBuilding && (
          <div
            style={{
              position: 'absolute',
              top: 16,
              left: '50%',
              transform: 'translateX(-50%)',
              zIndex: 15,
            }}
          >
            <button
              type="button"
              className="btn-gold"
              style={{ boxShadow: '0 0 28px rgba(245, 197, 66, 0.55)', padding: '10px 18px' }}
              onClick={() => {
                if (nearbyBuilding.id === 'clout_records') {
                  setInsideCloutRecords(true);
                } else {
                  setActiveBuilding(nearbyBuilding);
                }
              }}
            >
              {nearbyBuilding.id === 'clout_records' ? <Disc3 size={16} /> : <ShoppingBag size={16} />} Enter {nearbyBuilding.name} (E)
            </button>
          </div>
        )}

        {/* Active Call Pill */}
        {activeCall && (
          <div
            style={{
              position: 'absolute',
              top: 14,
              right: 14,
              zIndex: 16,
              padding: '8px 12px',
              borderRadius: 999,
              background: 'rgba(6, 6, 16, 0.9)',
              border: '1px solid #00e5ff',
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              fontSize: '0.78rem',
            }}
          >
            <Phone size={14} color="#00e5ff" />
            <span>In Call: {activeCall.name}</span>
            <button
              type="button"
              className="btn-danger"
              style={{ padding: '4px 8px', fontSize: '0.7rem' }}
              onClick={() => {
                engineRef.current?.hangupPrivateCall();
                setVoiceScope('proximity');
              }}
            >
              Hang Up
            </button>
          </div>
        )}

        {/* Mobile Virtual Thumbstick (Bottom Left) */}
        <div
          aria-label="Movement thumbstick"
          onPointerDown={(e) => {
            e.stopPropagation();
            const rect = e.currentTarget.getBoundingClientRect();
            thumbRef.current = { active: true, cx: rect.left + rect.width / 2, cy: rect.top + rect.height / 2 };
            e.currentTarget.setPointerCapture?.(e.pointerId);
          }}
          onPointerMove={(e) => {
            if (!thumbRef.current.active) return;
            e.stopPropagation();
            const dx = (e.clientX - thumbRef.current.cx) / 42;
            const dy = (e.clientY - thumbRef.current.cy) / 42;
            const len = Math.hypot(dx, dy);
            joyVecRef.current = {
              x: len > 1 ? dx / len : dx,
              z: len > 1 ? dy / len : dy,
            };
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
            width: 96,
            height: 96,
            borderRadius: '50%',
            background: 'rgba(12, 12, 26, 0.62)',
            border: '2px solid rgba(168, 85, 247, 0.55)',
            display: 'grid',
            placeItems: 'center',
            touchAction: 'none',
            userSelect: 'none',
            zIndex: 14,
          }}
        >
          <div style={{ width: 38, height: 38, borderRadius: '50%', background: 'rgba(0, 229, 255, 0.35)', border: '1px solid #00e5ff', fontSize: '0.62rem', display: 'grid', placeItems: 'center', fontWeight: 800, color: '#fff' }}>
            MOVE
          </div>
        </div>

        {/* Bottom-Right Emotes & Push-To-Talk Hold Button */}
        <div style={{ position: 'absolute', right: 16, bottom: 16, display: 'flex', gap: 8, alignItems: 'center', zIndex: 14 }}>
          <button
            type="button"
            className="btn-ghost"
            style={{ padding: '9px 11px', background: 'rgba(8,8,18,0.82)' }}
            title="Wave Emote"
            onClick={() => {
              emoteRef.current = emoteRef.current === 'wave' ? '' : 'wave';
            }}
          >
            <Hand size={16} color="#00e5ff" />
          </button>
          <button
            type="button"
            className="btn-ghost"
            style={{ padding: '9px 11px', background: 'rgba(8,8,18,0.82)' }}
            title="Hype Emote"
            onClick={() => {
              emoteRef.current = emoteRef.current === 'hype' ? '' : 'hype';
            }}
          >
            <Zap size={16} color="#f5c542" />
          </button>

          {voiceMode === 'push_to_talk' ? (
            <button
              type="button"
              className={pttHeld ? 'btn-gold' : 'btn-glow'}
              style={{ padding: '12px 16px', userSelect: 'none', touchAction: 'none' }}
              onPointerDown={(e) => {
                e.stopPropagation();
                setPttHeld(true);
                engineRef.current?.setPushToTalkPressed(true);
              }}
              onPointerUp={(e) => {
                e.stopPropagation();
                setPttHeld(false);
                engineRef.current?.setPushToTalkPressed(false);
              }}
              onPointerLeave={() => {
                setPttHeld(false);
                engineRef.current?.setPushToTalkPressed(false);
              }}
            >
              <Mic size={16} /> {pttHeld ? 'Speaking...' : 'Hold to Talk'}
            </button>
          ) : voiceMode === 'open_mic' ? (
            <button
              type="button"
              className="btn-gold"
              style={{ padding: '10px 14px' }}
              onClick={() => {
                engineRef.current?.setVoiceMode('push_to_talk');
                setVoiceMode('push_to_talk');
              }}
            >
              <Mic size={16} /> Open Mic {localSpeaking ? '• LIVE' : ''}
            </button>
          ) : (
            <button
              type="button"
              className="btn-ghost"
              style={{ padding: '10px 14px', background: 'rgba(8,8,18,0.82)' }}
              onClick={() => setShowVoiceConsentModal(true)}
            >
              <MicOff size={15} /> Join Voice
            </button>
          )}
        </div>

        {/* Controls Hint Top-Left */}
        <div style={{ position: 'absolute', top: 12, left: 12, padding: '5px 10px', borderRadius: 999, background: 'rgba(6,6,14,0.75)', fontSize: '0.72rem', color: 'var(--text-secondary)', pointerEvents: 'none' }}>
          WASD / Thumbstick to walk • Drag to rotate camera • Walk into glowing storefronts
        </div>
      </div>

      {/* Quick Fast-Travel Stores & Businesses Bar */}
      {showCityMap && (
        <div className="cq-card" style={{ marginTop: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
            <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.1rem' }}>
              Clout City Interactive Locations (Clout Records Studio, 8 Stores &amp; Apartment)
            </h2>
            <button type="button" className="btn-ghost" style={{ padding: '4px 9px', fontSize: '0.75rem' }} onClick={() => setShowCityMap(false)}>
              Close
            </button>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(215px, 1fr))', gap: 8 }}>
            {CLOUT_CITY_BUILDINGS.map((b) => (
              <button
                key={b.id}
                type="button"
                onClick={() => fastTravelTo(b)}
                style={{
                  padding: 11,
                  borderRadius: 12,
                  textAlign: 'left',
                  background: 'rgba(255,255,255,0.03)',
                  border: `1px solid ${b.accentHex}66`,
                }}
              >
                <div style={{ fontWeight: 800, fontSize: '0.86rem', color: b.accentHex }}>{b.name}</div>
                <div style={{ fontSize: '0.73rem', color: 'var(--text-secondary)', marginTop: 2 }}>{b.subtitle}</div>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Real-Time WebRTC Voice Chat, Crew Channels & Player Safety Panel */}
      {showVoiceDrawer && (
        <div className="cq-card" style={{ marginTop: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
            <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.12rem', display: 'flex', alignItems: 'center', gap: 8 }}>
              <Volume2 size={18} color="#00e5ff" /> Spatial Proximity &amp; Crew Voice Chat (WebRTC)
            </h2>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <button
                type="button"
                className={voiceMode === 'push_to_talk' ? 'btn-glow' : 'btn-ghost'}
                style={{ padding: '6px 10px', fontSize: '0.76rem' }}
                onClick={() => void handleActivateVoice('push_to_talk')}
              >
                Push-to-Talk
              </button>
              <button
                type="button"
                className={voiceMode === 'open_mic' ? 'btn-gold' : 'btn-ghost'}
                style={{ padding: '6px 10px', fontSize: '0.76rem' }}
                onClick={() => void handleActivateVoice('open_mic')}
              >
                Open Mic
              </button>
              <button
                type="button"
                className="btn-danger"
                style={{ padding: '6px 10px', fontSize: '0.76rem' }}
                onClick={() => {
                  engineRef.current?.disableVoice();
                  setVoiceMode('off');
                }}
              >
                Leave Voice
              </button>
            </div>
          </div>

          {/* Local Mic Level Bar */}
          {voiceMode !== 'off' && (
            <div style={{ marginBottom: 12 }}>
              <div style={{ fontSize: '0.74rem', color: 'var(--text-secondary)', marginBottom: 4 }}>
                Your Microphone Input ({localSpeaking ? 'Transmitting Live Audio' : voiceMode === 'push_to_talk' ? 'Hold Space or Hold-to-Talk' : 'Listening...'})
              </div>
              <div style={{ height: 7, borderRadius: 999, background: 'rgba(255,255,255,0.08)', overflow: 'hidden' }}>
                <div style={{ width: `${Math.round(localMicLevel * 100)}%`, height: '100%', background: 'linear-gradient(90deg, #00e5ff, #a855f7)', transition: 'width 0.08s linear' }} />
              </div>
            </div>
          )}

          {/* Voice Scope Selector: Proximity vs Private Crew Channel */}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 12 }}>
            <button
              type="button"
              className={`cq-chip ${voiceScope === 'proximity' ? 'active' : ''}`}
              onClick={() => {
                setVoiceScope('proximity');
                engineRef.current?.setVoiceScope('proximity');
              }}
            >
              3D Proximity Audio
            </button>
            <button
              type="button"
              className={`cq-chip ${voiceScope === 'crew' ? 'active' : ''}`}
              onClick={() => {
                const defaultCrew = crewRoom || myTeams[0]?.id || 'clout-crew-1';
                setCrewRoom(defaultCrew);
                setVoiceScope('crew');
                engineRef.current?.setVoiceScope('crew', defaultCrew);
              }}
            >
              <Users size={12} style={{ marginRight: 4, verticalAlign: 'middle' }} /> Private Crew Channel
            </button>
            {voiceScope === 'crew' && (
              <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <input
                  className="cq-input"
                  style={{ width: 170, padding: '5px 10px', fontSize: '0.78rem' }}
                  placeholder="Crew room code..."
                  value={crewRoom}
                  onChange={(e) => {
                    setCrewRoom(e.target.value);
                    engineRef.current?.setVoiceScope('crew', e.target.value);
                  }}
                />
                {myTeams.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    className="btn-ghost"
                    style={{ padding: '5px 8px', fontSize: '0.72rem' }}
                    onClick={() => {
                      setCrewRoom(t.id);
                      engineRef.current?.setVoiceScope('crew', t.id);
                    }}
                  >
                    [{t.tag}]
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Nearby & Connected Players with Individual Volume, Mute, Friend Call, Block & Report */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {remotePlayers.length === 0 ? (
              <p style={{ fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
                No other players are currently in Clout City right now. Open Clout City on a second phone or browser window to test live 3D spatial proximity audio!
              </p>
            ) : (
              remotePlayers.map((rp) => {
                const peer = voicePeers.find((v) => v.uid === rp.uid);
                const dist = Math.hypot(rp.x - playerPosRef.current.x, rp.z - playerPosRef.current.z);
                return (
                  <div
                    key={rp.uid}
                    style={{
                      padding: 10,
                      borderRadius: 12,
                      background: 'rgba(255,255,255,0.03)',
                      border: peer?.speaking ? '1px solid #00e5ff' : '1px solid rgba(255,255,255,0.08)',
                      display: 'flex',
                      flexWrap: 'wrap',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 10,
                    }}
                  >
                    <div>
                      <div style={{ fontWeight: 800, fontSize: '0.88rem', display: 'flex', alignItems: 'center', gap: 6 }}>
                        <span>{rp.displayName}</span>
                        <span style={{ fontSize: '0.74rem', color: 'var(--blue-400)' }}>@{rp.handle}</span>
                        {peer?.speaking && <span className="cq-pill blue" style={{ fontSize: '0.64rem' }}>SPEAKING</span>}
                      </div>
                      <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>
                        Distance: {dist.toFixed(1)}m • WebRTC: {peer?.connectionState || (voiceMode === 'off' ? 'voice off' : 'out of range')}
                      </div>
                    </div>

                    <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                      {peer && (
                        <>
                          <input
                            type="range"
                            min={0}
                            max={1.5}
                            step={0.05}
                            value={peer.volume}
                            aria-label={`Volume for ${rp.displayName}`}
                            onChange={(e) => engineRef.current?.setPeerVolume(rp.uid, Number(e.target.value))}
                            style={{ width: 84, accentColor: '#00e5ff' }}
                          />
                          <button
                            type="button"
                            className="btn-ghost"
                            style={{ padding: '5px 8px', fontSize: '0.72rem' }}
                            onClick={() => engineRef.current?.togglePeerMute(rp.uid)}
                          >
                            {peer.mutedByMe ? <VolumeX size={13} color="#ff4d6d" /> : <Volume2 size={13} />}
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        className="btn-glow"
                        style={{ padding: '5px 9px', fontSize: '0.72rem' }}
                        onClick={async () => {
                          if (voiceMode === 'off') await handleActivateVoice('open_mic');
                          engineRef.current?.startPrivateCall(rp.uid, rp.displayName);
                          setVoiceScope('private_call');
                          onNotify(`Calling ${rp.displayName}...`);
                        }}
                      >
                        <Phone size={12} /> Call
                      </button>
                      <button
                        type="button"
                        className="btn-ghost"
                        style={{ padding: '5px 8px', fontSize: '0.72rem' }}
                        title="Report voice abuse"
                        onClick={() => onReportVoiceUser(rp.uid, rp.displayName)}
                      >
                        <Flag size={12} />
                      </button>
                      <button
                        type="button"
                        className="btn-danger"
                        style={{ padding: '5px 8px', fontSize: '0.72rem' }}
                        title="Block player"
                        onClick={() => void handleBlockPlayer(rp.uid, rp.displayName)}
                      >
                        <Ban size={12} />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* Voice Opt-In & Age-Appropriate Safety Gate Modal */}
      {showVoiceConsentModal && (
        <div className="cq-modal-backdrop" onClick={() => setShowVoiceConsentModal(false)}>
          <div className="cq-modal" style={{ maxWidth: 480 }} onClick={(e) => e.stopPropagation()}>
            <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.22rem', display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
              <ShieldAlert size={19} color="#00e5ff" /> Opt-In Spatial Voice Safety
            </h2>
            <p style={{ fontSize: '0.84rem', color: 'var(--text-secondary)', lineHeight: 1.55, marginBottom: 12 }}>
              Clout City voice chat uses live WebRTC peer-to-peer spatial audio. Voice chat is strictly <strong>opt-in</strong>—you can switch between Push-to-Talk, Open Mic, mute individuals, or block &amp; report players at any time.
            </p>
            <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start', fontSize: '0.82rem', marginBottom: 16, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={ageCheckbox}
                onChange={(e) => setAgeCheckbox(e.target.checked)}
                style={{ marginTop: 3 }}
              />
              <span>
                I confirm I meet the age requirement (13+) for live voice chat and agree to follow CloutQuest community safety rules (no harassment, hate speech, or spam).
              </span>
            </label>
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                id="confirm-voice-optin-btn"
                className="btn-glow"
                style={{ flex: 1 }}
                disabled={!ageCheckbox}
                onClick={handleConfirmVoiceSafety}
              >
                <Mic size={15} /> Enable Spatial Voice (Push-to-Talk)
              </button>
              <button type="button" className="btn-ghost" onClick={() => setShowVoiceConsentModal(false)}>
                Not Now
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Walk-In Business Store OR Apartment Wardrobe Modal */}
      {activeBuilding && (
        <StoreAndWardrobeModal
          building={activeBuilding}
          avatarConfig={cityProfile.avatarConfig}
          ownedItems={ownedSet}
          savedOutfits={cityProfile.savedOutfits}
          cloutCoins={cityProfile.cloutCoins}
          onClose={() => setActiveBuilding(null)}
          onEquipConfig={handleEquipConfig}
          onPurchaseItem={handlePurchaseItem}
          onRewardedUnlockItem={handleRewardedUnlockItem}
          onSaveOutfit={handleSaveOutfit}
          onDeleteOutfit={handleDeleteOutfit}
          onOpenFullStudio={() => setShowStudio(true)}
        />
      )}
    </section>
  );
};
