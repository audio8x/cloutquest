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
  Sun,
  Moon,
  Sunset,
  SlidersHorizontal,
  LifeBuoy,
  ArrowUp,
  Footprints,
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
import {
  detectDeviceGraphicsTier,
  getGraphicsSettings,
  GraphicsQualityPreset,
  ResolvedGraphicsTier,
} from './cityAssets';
import {
  buildCloutCityEnvironment,
  clampCameraAgainstColliders,
  resolveBuildingExitSpawn,
  resolveSlideMovement,
  TimeOfDayMode,
  validateAndResolveSpawn,
  WorldCollider,
} from './cityWorldBuilder';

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
  targetY: number;
  targetZ: number;
  targetRotY: number;
  moving: boolean;
  running: boolean;
  jumping: boolean;
  emote: '' | 'wave' | 'hype';
  speaking: boolean;
}

function normalizeAngleDelta(from: number, to: number): number {
  let d = (to - from) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function purgeExistingLocalAvatars(scene: THREE.Scene) {
  const stale: THREE.Object3D[] = [];
  for (const child of scene.children) {
    if (child.userData?.entityType === 'local_player') {
      stale.push(child);
    }
  }
  for (const obj of stale) {
    scene.remove(obj);
  }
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
  const [showGraphicsBar, setShowGraphicsBar] = useState(false);
  const [showVoiceConsentModal, setShowVoiceConsentModal] = useState(false);
  const [ageCheckbox, setAgeCheckbox] = useState(false);

  // Graphics Quality, Time of Day & Performance State
  const [graphicsPreset, setGraphicsPreset] = useState<GraphicsQualityPreset>('auto');
  const [autoTierOverride, setAutoTierOverride] = useState<ResolvedGraphicsTier>(() => detectDeviceGraphicsTier());
  const [timeOfDayMode, setTimeOfDayMode] = useState<TimeOfDayMode>('sunset');
  const [fpsReadout, setFpsReadout] = useState<number>(60);
  const [sprintToggle, setSprintToggle] = useState(false);
  const [thumbVisual, setThumbVisual] = useState({ x: 0, y: 0 });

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

  // 3D World & Physics Refs
  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const collidersRef = useRef<WorldCollider[]>([]);
  const localRigRef = useRef<ArticulatedAvatarRig | null>(null);
  const remoteRigsRef = useRef<Map<string, RemoteRigEntry>>(new Map());
  const engineRef = useRef<CloutCityRealtimeEngine | null>(null);

  // Validated Outdoor Sidewalk Spawn Ref (never inside a building or fountain!)
  const playerPosRef = useRef({ x: 0, y: 0, z: 9.2, rotY: Math.PI, vy: 0, grounded: true });
  const cameraOrbitRef = useRef({ yaw: 0, pitch: 0.24 });
  const keysRef = useRef<Set<string>>(new Set());
  const joyVecRef = useRef({ x: 0, z: 0 });
  const sprintToggleRef = useRef(false);
  const jumpRequestRef = useRef(false);
  const emoteRef = useRef<'' | 'wave' | 'hype'>('');
  const localSpeakingRef = useRef(false);
  const timeOfDayRef = useRef<TimeOfDayMode>('sunset');
  const dayClockRef = useRef<number>(0.735); // Start at GTA 6 golden sunset!
  const cityProfileRef = useRef<CloutCityPlayerProfile | null>(null);
  const orbitDragRef = useRef<{ active: boolean; pointerId: number; lastX: number; lastY: number }>({
    active: false,
    pointerId: -1,
    lastX: 0,
    lastY: 0,
  });
  const thumbRef = useRef<{ active: boolean; pointerId: number; cx: number; cy: number }>({
    active: false,
    pointerId: -1,
    cx: 0,
    cy: 0,
  });

  const resolvedGfx = useMemo(
    () => getGraphicsSettings(graphicsPreset, autoTierOverride),
    [graphicsPreset, autoTierOverride]
  );

  useEffect(() => {
    localSpeakingRef.current = localSpeaking;
  }, [localSpeaking]);

  useEffect(() => {
    sprintToggleRef.current = sprintToggle;
  }, [sprintToggle]);

  useEffect(() => {
    timeOfDayRef.current = timeOfDayMode;
  }, [timeOfDayMode]);

  useEffect(() => {
    cityProfileRef.current = cityProfile;
  }, [cityProfile]);

  // Load persistent Clout City profile, saved graphics preset & safe spawn coordinates!
  useEffect(() => {
    if (!currentUserId) {
      setCityProfile(null);
      setLoadingProfile(false);
      return;
    }
    setLoadingProfile(true);
    void loadCloutCityProfile(currentUserId).then((loaded) => {
      setCityProfile(loaded);
      if (loaded.graphicsQuality) {
        setGraphicsPreset(loaded.graphicsQuality);
      }
      if (loaded.lastSafePos) {
        playerPosRef.current.x = loaded.lastSafePos.x;
        playerPosRef.current.z = loaded.lastSafePos.z;
        playerPosRef.current.rotY = loaded.lastSafePos.rotY;
        playerPosRef.current.y = 0;
        playerPosRef.current.vy = 0;
        playerPosRef.current.grounded = true;
      }
      setLoadingProfile(false);
      if (!loaded.hasCreatedCharacter) {
        setShowStudio(true);
      }
    });
  }, [currentUserId]);

  const ownedSet = useMemo(() => new Set(cityProfile?.ownedItems || []), [cityProfile?.ownedItems]);

  const persistProfile = useCallback(async (next: CloutCityPlayerProfile) => {
    setCityProfile(next);
    cityProfileRef.current = next;
    const saved = await saveCloutCityProfile(next);
    setCityProfile(saved);
    cityProfileRef.current = saved;
    return saved;
  }, []);

  // Connect real-time multiplayer + WebRTC voice signaling engine (strictly 1 socket per uid!)
  useEffect(() => {
    if (!currentUserId || !cityProfile) return;
    const cleanUid = currentUserId.trim();
    const engine = new CloutCityRealtimeEngine({
      onPlayersChange: (players) => {
        // Double-guard: NEVER allow local player uid into remotePlayers!
        setRemotePlayers(players.filter((p) => p.uid && p.uid.trim() !== cleanUid));
      },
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
      uid: cleanUid,
      displayName: currentProfile?.displayName || 'Challenger',
      handle: currentProfile?.handle || 'player',
      level: currentProfile?.level || 1,
      avatarConfig: cityProfile.avatarConfig,
      blockedUids: cityProfile.blockedUids,
    });

    return () => {
      engine.destroy();
      engineRef.current = null;
      setRemotePlayers([]);
    };
  }, [currentUserId, Boolean(cityProfile)]);

  // Keep blocked users synced into voice engine
  useEffect(() => {
    if (cityProfile && engineRef.current) {
      engineRef.current.setBlockedUids(cityProfile.blockedUids);
    }
  }, [cityProfile?.blockedUids]);

  // Build & run the upgraded GTA-style 3D Clout City World scene!
  useEffect(() => {
    const container = canvasMountRef.current;
    if (!container || !cityProfile || insideCloutRecords) return;

    const width = container.clientWidth || 840;
    const height = container.clientHeight || 540;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#1a1834');
    scene.fog = new THREE.FogExp2('#2b1e48', resolvedGfx.fogDensity);
    sceneRef.current = scene;

    const camera = new THREE.PerspectiveCamera(56, width / height, 0.2, resolvedGfx.drawDistance);
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: resolvedGfx.antialias,
        powerPreference: 'high-performance',
      });
    } catch {
      return;
    }
    renderer.setPixelRatio(resolvedGfx.pixelRatio);
    renderer.setSize(width, height);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    renderer.shadowMap.enabled = resolvedGfx.shadowsEnabled;
    if (resolvedGfx.shadowsEnabled) {
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    }
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    // 1. Build entire urban world & register ALL solid colliders FIRST before spawning character!
    const world = buildCloutCityEnvironment(scene, resolvedGfx);
    collidersRef.current = world.colliders;

    // 2. Validate spawn point against ALL buildings, fountain, trees & cars so player NEVER spawns stuck!
    const safeSpawn = validateAndResolveSpawn(
      playerPosRef.current.x,
      playerPosRef.current.z,
      playerPosRef.current.rotY,
      world.colliders
    );
    playerPosRef.current.x = safeSpawn.x;
    playerPosRef.current.y = 0;
    playerPosRef.current.z = safeSpawn.z;
    playerPosRef.current.rotY = safeSpawn.rotY;
    playerPosRef.current.vy = 0;
    playerPosRef.current.grounded = true;

    // 3. Spawn strictly ONE locally controlled character (purge any stale local meshes first!)
    purgeExistingLocalAvatars(scene);
    const initialCfg = cityProfileRef.current?.avatarConfig || cityProfile.avatarConfig;
    const localRig = buildArticulatedAvatar(initialCfg, {
      displayName: currentProfile?.displayName || 'You',
      level: currentProfile?.level || 1,
      showNameplate: true,
      lowDetail: false,
    });
    localRig.root.userData.entityType = 'local_player';
    localRig.root.position.set(playerPosRef.current.x, 0, playerPosRef.current.z);
    localRig.root.rotation.y = playerPosRef.current.rotY;
    scene.add(localRig.root);
    localRigRef.current = localRig;

    // Position camera cleanly behind player immediately on frame 0
    const initCam = clampCameraAgainstColliders(
      playerPosRef.current.x,
      1.65,
      playerPosRef.current.z,
      playerPosRef.current.x + Math.sin(cameraOrbitRef.current.yaw) * 6.2,
      3.4,
      playerPosRef.current.z + Math.cos(cameraOrbitRef.current.yaw) * 6.2,
      world.colliders
    );
    camera.position.set(initCam.x, initCam.y, initCam.z);
    camera.lookAt(playerPosRef.current.x, 1.55, playerPosRef.current.z);

    const clock = new THREE.Clock();
    let lastNetSend = 0;
    let lastSavePosSec = 0;
    let lastNearbyId = '';
    let animId = 0;
    let fpsFrames = 0;
    let fpsAccum = 0;
    let lowFpsStreak = 0;

    const animate = () => {
      animId = window.requestAnimationFrame(animate);
      const dt = Math.min(0.05, clock.getDelta());
      const elapsed = clock.getElapsedTime();

      // Live FPS tracker + Auto-Graphics adaptation for mobile 30-60 FPS stability!
      fpsFrames++;
      fpsAccum += dt;
      if (fpsAccum >= 1.0) {
        const currentFps = Math.round(fpsFrames / fpsAccum);
        setFpsReadout(currentFps);
        fpsFrames = 0;
        fpsAccum = 0;
        if (graphicsPreset === 'auto') {
          if (currentFps < 23) {
            lowFpsStreak++;
            if (lowFpsStreak >= 3) {
              lowFpsStreak = 0;
              setAutoTierOverride((prev) =>
                prev === 'ultra' ? 'high' : prev === 'high' ? 'medium' : 'low'
              );
            }
          } else {
            lowFpsStreak = 0;
          }
        }
      }

      // Dynamic Day & Night Cycle
      const todMode = timeOfDayRef.current;
      if (todMode === 'auto') {
        dayClockRef.current = (dayClockRef.current + dt / 180) % 1; // 3-minute smooth full day/night cycle
      } else if (todMode === 'dawn') {
        dayClockRef.current = 0.27;
      } else if (todMode === 'day') {
        dayClockRef.current = 0.48;
      } else if (todMode === 'sunset') {
        dayClockRef.current = 0.735;
      } else {
        dayClockRef.current = 0.96;
      }

      world.updateEnvironment(
        elapsed,
        dayClockRef.current,
        playerPosRef.current.x,
        playerPosRef.current.z,
        resolvedGfx.chunkRadius
      );

      // Compute smooth walk/run movement vector from WASD/Arrows + Responsive Mobile Thumbstick
      let inputX = joyVecRef.current.x;
      let inputZ = joyVecRef.current.z;
      const keys = keysRef.current;
      if (keys.has('KeyW') || keys.has('ArrowUp')) inputZ -= 1;
      if (keys.has('KeyS') || keys.has('ArrowDown')) inputZ += 1;
      if (keys.has('KeyA') || keys.has('ArrowLeft')) inputX -= 1;
      if (keys.has('KeyD') || keys.has('ArrowRight')) inputX += 1;

      const mag = Math.hypot(inputX, inputZ);
      const moving = mag > 0.06;
      const isRunning = moving && (sprintToggleRef.current || keys.has('ShiftLeft') || keys.has('ShiftRight') || mag > 0.92);

      if (moving) {
        const clampedMag = Math.min(1, mag);
        const nx = (inputX / Math.max(0.001, mag)) * clampedMag;
        const nz = (inputZ / Math.max(0.001, mag)) * clampedMag;

        const sinY = Math.sin(cameraOrbitRef.current.yaw);
        const cosY = Math.cos(cameraOrbitRef.current.yaw);
        const worldDx = nx * cosY + nz * sinY;
        const worldDz = -nx * sinY + nz * cosY;

        const speed = isRunning ? 10.6 : 6.4;
        const proposedX = playerPosRef.current.x + worldDx * speed * dt;
        const proposedZ = playerPosRef.current.z + worldDz * speed * dt;

        // Smooth axis-sliding collision against ALL buildings, fountain, cars, trees & poles!
        const slid = resolveSlideMovement(
          playerPosRef.current.x,
          playerPosRef.current.z,
          proposedX,
          proposedZ,
          0.55,
          world.colliders
        );
        playerPosRef.current.x = slid.x;
        playerPosRef.current.z = slid.z;

        // Smooth responsive character turning (zero snappy flicker!)
        const targetRot = Math.atan2(worldDx, worldDz);
        const deltaAngle = normalizeAngleDelta(playerPosRef.current.rotY, targetRot);
        playerPosRef.current.rotY += deltaAngle * Math.min(1, dt * 14);
        emoteRef.current = '';
      }

      // Natural Jump Physics & Hard Ground Floor Clamp (NEVER falls through the map!)
      if (jumpRequestRef.current && playerPosRef.current.grounded) {
        playerPosRef.current.vy = 7.4;
        playerPosRef.current.grounded = false;
      }
      jumpRequestRef.current = false;

      if (!playerPosRef.current.grounded || playerPosRef.current.y > 0) {
        playerPosRef.current.vy -= 21.5 * dt;
        playerPosRef.current.y += playerPosRef.current.vy * dt;
        if (playerPosRef.current.y <= 0) {
          playerPosRef.current.y = 0;
          playerPosRef.current.vy = 0;
          playerPosRef.current.grounded = true;
        }
      }
      // Safety floor guard
      if (!Number.isFinite(playerPosRef.current.y) || playerPosRef.current.y < 0) {
        playerPosRef.current.y = 0;
        playerPosRef.current.vy = 0;
        playerPosRef.current.grounded = true;
      }

      const jumping = !playerPosRef.current.grounded;

      // Update single local avatar transform & skeletal animation (idle / walk / run / jump)
      if (localRigRef.current) {
        localRigRef.current.root.position.set(
          playerPosRef.current.x,
          playerPosRef.current.y,
          playerPosRef.current.z
        );
        localRigRef.current.root.rotation.y = playerPosRef.current.rotY;
        animateAvatarRig(localRigRef.current, elapsed, {
          moving,
          running: isRunning,
          jumping,
          verticalVel: playerPosRef.current.vy,
          emote: emoteRef.current,
          speaking: localSpeakingRef.current,
        });
      }

      // Detect walk-in proximity to any store/apartment/Clout Records entrance portal
      let closestB: CityBuildingDef | null = null;
      let closestDist = 3.5;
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

      // Smoothly interpolate & animate deduplicated multiplayer remote avatars
      for (const entry of remoteRigsRef.current.values()) {
        const pos = entry.rig.root.position;
        pos.x += (entry.targetX - pos.x) * Math.min(1, dt * 12);
        pos.y += (entry.targetY - pos.y) * Math.min(1, dt * 14);
        pos.z += (entry.targetZ - pos.z) * Math.min(1, dt * 12);
        const dAng = normalizeAngleDelta(entry.rig.root.rotation.y, entry.targetRotY);
        entry.rig.root.rotation.y += dAng * Math.min(1, dt * 12);
        animateAvatarRig(entry.rig, elapsed, {
          moving: entry.moving,
          running: entry.running,
          jumping: entry.jumping,
          emote: entry.emote,
          speaking: entry.speaking,
        });
      }

      // Broadcast player state at ~15 Hz
      if (elapsed - lastNetSend > 0.066) {
        lastNetSend = elapsed;
        engineRef.current?.sendPlayerState({
          x: playerPosRef.current.x,
          y: playerPosRef.current.y,
          z: playerPosRef.current.z,
          rotY: playerPosRef.current.rotY,
          moving,
          running: isRunning,
          jumping,
          emote: emoteRef.current,
        });
      }

      // Periodically persist verified safe outdoor coordinates every 10s so refresh restores location safely!
      if (elapsed - lastSavePosSec > 10 && playerPosRef.current.grounded && cityProfileRef.current) {
        lastSavePosSec = elapsed;
        const curProf = cityProfileRef.current;
        const safeCheck = validateAndResolveSpawn(
          playerPosRef.current.x,
          playerPosRef.current.z,
          playerPosRef.current.rotY,
          world.colliders
        );
        if (!safeCheck.relocated) {
          void saveCloutCityProfile({
            ...curProf,
            lastSafePos: {
              x: Number(playerPosRef.current.x.toFixed(2)),
              z: Number(playerPosRef.current.z.toFixed(2)),
              rotY: Number(playerPosRef.current.rotY.toFixed(2)),
            },
          });
        }
      }

      // Smooth Collision-Clamped 3rd-Person Orbit Camera (NEVER clips inside walls!)
      const camDist = 6.2;
      const pitch = cameraOrbitRef.current.pitch;
      const horizDist = Math.cos(pitch) * camDist;
      const desiredCamX = playerPosRef.current.x + Math.sin(cameraOrbitRef.current.yaw) * horizDist;
      const desiredCamZ = playerPosRef.current.z + Math.cos(cameraOrbitRef.current.yaw) * horizDist;
      const desiredCamY = playerPosRef.current.y + 1.85 + Math.sin(pitch) * camDist;

      const clampedCam = clampCameraAgainstColliders(
        playerPosRef.current.x,
        playerPosRef.current.y + 1.65,
        playerPosRef.current.z,
        desiredCamX,
        desiredCamY,
        desiredCamZ,
        world.colliders
      );

      camera.position.x += (clampedCam.x - camera.position.x) * Math.min(1, dt * 12);
      camera.position.y += (clampedCam.y - camera.position.y) * Math.min(1, dt * 12);
      camera.position.z += (clampedCam.z - camera.position.z) * Math.min(1, dt * 12);
      camera.lookAt(playerPosRef.current.x, playerPosRef.current.y + 1.55, playerPosRef.current.z);

      renderer.render(scene, camera);
    };
    animate();

    const ro = new ResizeObserver(() => {
      const nw = container.clientWidth || 840;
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
      purgeExistingLocalAvatars(scene);
      for (const entry of remoteRigsRef.current.values()) {
        scene.remove(entry.rig.root);
        entry.rig.dispose();
      }
      remoteRigsRef.current.clear();
      world.dispose();
      sceneRef.current = null;
      renderer.dispose();
    };
  }, [Boolean(cityProfile), insideCloutRecords, resolvedGfx]);

  // Hot-swap single local 3D avatar mesh whenever customization/outfit changes (strictly purges old mesh first!)
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene || !cityProfile || insideCloutRecords) return;
    if (localRigRef.current) {
      scene.remove(localRigRef.current.root);
      localRigRef.current.dispose();
      localRigRef.current = null;
    }
    purgeExistingLocalAvatars(scene);

    const nextRig = buildArticulatedAvatar(cityProfile.avatarConfig, {
      displayName: currentProfile?.displayName || 'You',
      level: currentProfile?.level || 1,
      showNameplate: true,
      lowDetail: false,
    });
    nextRig.root.userData.entityType = 'local_player';
    nextRig.root.position.set(playerPosRef.current.x, playerPosRef.current.y, playerPosRef.current.z);
    nextRig.root.rotation.y = playerPosRef.current.rotY;
    scene.add(nextRig.root);
    localRigRef.current = nextRig;

    // Broadcast updated outfit immediately to multiplayer peers!
    engineRef.current?.sendPlayerState({
      x: playerPosRef.current.x,
      y: playerPosRef.current.y,
      z: playerPosRef.current.z,
      rotY: playerPosRef.current.rotY,
      moving: false,
      emote: emoteRef.current,
      avatarConfig: cityProfile.avatarConfig,
    });
  }, [cityProfile?.avatarConfig, currentProfile?.displayName, currentProfile?.level, insideCloutRecords]);

  // Sync deduplicated remote multiplayer avatars + distance LOD switching (NEVER spawns local user!)
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene || insideCloutRecords) return;
    const myCleanUid = String(currentUserId || '').trim();
    const voiceSpeakMap = new Map(voicePeers.map((v) => [v.uid, v.speaking]));
    const activeUids = new Set<string>();

    for (const p of remotePlayers) {
      const uid = String(p.uid || '').trim();
      if (!uid || uid === myCleanUid) continue; // Strict anti-duplicate guard!
      activeUids.add(uid);

      const dist = Math.hypot(p.x - playerPosRef.current.x, p.z - playerPosRef.current.z);
      const lowDetail = dist > 26 || resolvedGfx.tier === 'low';
      const hash = JSON.stringify(p.avatarConfig || {});
      const speaking = Boolean(voiceSpeakMap.get(uid) || p.speaking);
      const existing = remoteRigsRef.current.get(uid);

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
        rig.root.userData.entityType = 'remote_player';
        rig.root.position.set(p.x, Math.max(0, p.y || 0), p.z);
        rig.root.rotation.y = p.rotY;
        scene.add(rig.root);
        remoteRigsRef.current.set(uid, {
          rig,
          configHash: hash,
          lowDetail,
          targetX: p.x,
          targetY: Math.max(0, p.y || 0),
          targetZ: p.z,
          targetRotY: p.rotY,
          moving: p.moving,
          running: Boolean(p.running),
          jumping: Boolean(p.jumping),
          emote: p.emote,
          speaking,
        });
      } else {
        existing.targetX = p.x;
        existing.targetY = Math.max(0, p.y || 0);
        existing.targetZ = p.z;
        existing.targetRotY = p.rotY;
        existing.moving = p.moving;
        existing.running = Boolean(p.running);
        existing.jumping = Boolean(p.jumping);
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
  }, [remotePlayers, voicePeers, currentUserId, insideCloutRecords, resolvedGfx.tier]);

  // Keyboard controls (WASD/Arrows + Shift Run + Space/J Jump + V/Space PTT + E Enter Building)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      keysRef.current.add(e.code);

      if (e.code === 'Space') {
        if (voiceMode === 'push_to_talk') {
          e.preventDefault();
          setPttHeld(true);
          engineRef.current?.setPushToTalkPressed(true);
        } else if (!activeBuilding && !showStudio && !insideCloutRecords) {
          e.preventDefault();
          jumpRequestRef.current = true;
        }
      }
      if (e.code === 'KeyJ' && !activeBuilding && !showStudio && !insideCloutRecords) {
        jumpRequestRef.current = true;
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

  // ================== ACTIONS: UNSTUCK, BUILDING EXIT, PURCHASES, OUTFITS, VOICE ==================

  const handleUnstuckTeleport = () => {
    const safe = validateAndResolveSpawn(undefined, undefined, Math.PI, collidersRef.current);
    playerPosRef.current.x = safe.x;
    playerPosRef.current.y = 0;
    playerPosRef.current.z = safe.z;
    playerPosRef.current.rotY = safe.rotY;
    playerPosRef.current.vy = 0;
    playerPosRef.current.grounded = true;
    onNotify(`Teleported safely to ${safe.label}!`);
  };

  const placePlayerOutsideBuilding = (building: CityBuildingDef | null) => {
    if (!building) return;
    const exit = resolveBuildingExitSpawn(building, collidersRef.current);
    playerPosRef.current.x = exit.x;
    playerPosRef.current.y = 0;
    playerPosRef.current.z = exit.z;
    playerPosRef.current.rotY = exit.rotY;
    playerPosRef.current.vy = 0;
    playerPosRef.current.grounded = true;
    // Rotate camera behind player facing outward from the door!
    cameraOrbitRef.current.yaw = exit.rotY + Math.PI;
  };

  const handleCloseBuildingModal = () => {
    const exiting = activeBuilding;
    setActiveBuilding(null);
    if (exiting) {
      placePlayerOutsideBuilding(exiting);
    }
  };

  const handleExitCloutRecords3D = () => {
    const recordsBldg = CLOUT_CITY_BUILDINGS.find((b) => b.id === 'clout_records') || null;
    if (recordsBldg) {
      const exit = resolveBuildingExitSpawn(recordsBldg, collidersRef.current);
      playerPosRef.current.x = exit.x;
      playerPosRef.current.y = 0;
      playerPosRef.current.z = exit.z;
      playerPosRef.current.rotY = exit.rotY;
      playerPosRef.current.vy = 0;
      playerPosRef.current.grounded = true;
      cameraOrbitRef.current.yaw = exit.rotY + Math.PI;
    }
    setInsideCloutRecords(false);
  };

  const handleChangeGraphicsPreset = (nextPreset: GraphicsQualityPreset) => {
    setGraphicsPreset(nextPreset);
    if (nextPreset === 'auto') {
      setAutoTierOverride(detectDeviceGraphicsTier());
    }
    if (cityProfileRef.current) {
      void persistProfile({ ...cityProfileRef.current, graphicsQuality: nextPreset });
    }
  };

  const handleSaveCharacterStudio = async (nextConfig: AvatarConfig) => {
    const cur = cityProfileRef.current;
    if (!cur) return;
    await persistProfile({
      ...cur,
      hasCreatedCharacter: true,
      avatarConfig: nextConfig,
    });
    setShowStudio(false);
    onNotify('Character saved to your CloutQuest account! Welcome to Clout City.');
  };

  const handleEquipConfig = async (nextConfig: AvatarConfig) => {
    const cur = cityProfileRef.current;
    if (!cur) return;
    await persistProfile({ ...cur, avatarConfig: nextConfig });
    onNotify('Equipped & saved to your character!');
  };

  const handlePurchaseItem = async (
    itemId: string,
    priceCoins: number,
    label: string,
    applyFn: (c: AvatarConfig) => AvatarConfig
  ) => {
    const cur = cityProfileRef.current;
    if (!cur) return;
    if (cur.ownedItems.includes(itemId)) {
      const nextConfig = applyFn(cur.avatarConfig);
      await persistProfile({ ...cur, avatarConfig: nextConfig });
      onNotify(`Equipped "${label}" from your inventory!`);
      return;
    }
    if (cur.cloutCoins < priceCoins) {
      onNotify(`Need ${priceCoins} CloutCoins to buy "${label}". Earn free CloutCoins via daily challenges & streaks!`, true);
      return;
    }
    try {
      const res = await apiRequest<{ newBalance?: number; ownedItems?: string[] }>('/api/clout-city/purchase', {
        method: 'POST',
        body: { itemId, priceCoins, currentBalance: cur.cloutCoins },
      });
      const latest = cityProfileRef.current || cur;
      const nextConfig = applyFn(latest.avatarConfig);
      const nextBalance = Number.isFinite(Number(res.newBalance))
        ? Math.max(0, Number(res.newBalance))
        : Math.max(0, latest.cloutCoins - priceCoins);
      const nextOwned = Array.from(
        new Set([...latest.ownedItems, ...(Array.isArray(res.ownedItems) ? res.ownedItems : []), itemId])
      );
      await persistProfile({
        ...latest,
        cloutCoins: nextBalance,
        ownedItems: nextOwned,
        avatarConfig: nextConfig,
      });
      onNotify(`Purchased & equipped "${label}" for ${priceCoins} CloutCoins! Added to Wardrobe Inventory.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Purchase failed.', true);
    }
  };

  const handleRewardedUnlockItem = async (
    itemId: string,
    label: string,
    applyFn: (c: AvatarConfig) => AvatarConfig
  ) => {
    const cur = cityProfileRef.current;
    if (!cur) return;
    const nextConfig = applyFn(cur.avatarConfig);
    await persistProfile({
      ...cur,
      ownedItems: Array.from(new Set([...cur.ownedItems, itemId])),
      avatarConfig: nextConfig,
    });
    onNotify(`Unlocked & equipped "${label}" via voluntary cosmetic reward!`);
  };

  const handleSaveOutfit = async (name: string, cfg: AvatarConfig) => {
    const cur = cityProfileRef.current;
    if (!cur) return;
    const outfit = {
      id: `fit_${Date.now()}`,
      name,
      equipped: cfg.equipped,
      customColors: cfg.customColors,
      hairId: cfg.hairId,
      createdAt: new Date().toISOString(),
    };
    await persistProfile({
      ...cur,
      savedOutfits: [outfit, ...cur.savedOutfits].slice(0, 20),
    });
    onNotify(`Saved outfit "${name}" to your Apartment Wardrobe!`);
  };

  const handleDeleteOutfit = async (outfitId: string) => {
    const cur = cityProfileRef.current;
    if (!cur) return;
    await persistProfile({
      ...cur,
      savedOutfits: cur.savedOutfits.filter((o) => o.id !== outfitId),
    });
    onNotify('Saved outfit removed.');
  };

  const handleActivateVoice = async (mode: 'push_to_talk' | 'open_mic') => {
    const cur = cityProfileRef.current;
    if (!cur) return;
    if (!cur.ageConfirmed) {
      setShowVoiceConsentModal(true);
      return;
    }
    const ok = await engineRef.current?.enableVoice(mode);
    if (ok) {
      setVoiceMode(mode);
      if (!cur.voiceOptIn) {
        await persistProfile({ ...cur, voiceOptIn: true });
      }
      onNotify(
        mode === 'push_to_talk'
          ? 'Proximity Voice Active (Push-to-Talk: Hold Space or Hold Mic button).'
          : 'Proximity Voice Active (Open Mic).'
      );
    }
  };

  const handleConfirmVoiceSafety = async () => {
    const cur = cityProfileRef.current;
    if (!cur || !ageCheckbox) return;
    setShowVoiceConsentModal(false);
    await persistProfile({ ...cur, ageConfirmed: true, voiceOptIn: true });
    const ok = await engineRef.current?.enableVoice('push_to_talk');
    if (ok) {
      setVoiceMode('push_to_talk');
      onNotify('Real-time spatial voice enabled! Hold Space or Hold-to-Talk to speak.');
    }
  };

  const handleBlockPlayer = async (uid: string, name: string) => {
    const cur = cityProfileRef.current;
    if (!cur) return;
    const nextBlocked = Array.from(new Set([...cur.blockedUids, uid]));
    await persistProfile({ ...cur, blockedUids: nextBlocked });
    engineRef.current?.setBlockedUids(nextBlocked);
    onNotify(`Blocked ${name}. They can no longer hear you or call you.`);
  };

  const fastTravelTo = (b: CityBuildingDef) => {
    const exit = resolveBuildingExitSpawn(b, collidersRef.current);
    playerPosRef.current.x = exit.x;
    playerPosRef.current.y = 0;
    playerPosRef.current.z = exit.z;
    playerPosRef.current.rotY = exit.rotY + Math.PI;
    playerPosRef.current.vy = 0;
    playerPosRef.current.grounded = true;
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
        <p style={{ color: 'var(--text-secondary)', maxWidth: 500 }}>
          Sign in with Google to explore our upgraded realistic coastal metropolis ({CATALOG_STATS.totalHairVariations} hairstyles,{' '}
          {CATALOG_STATS.totalClothingVariations.toLocaleString()} clothing &amp; accessory items), record hit tracks inside{' '}
          <strong>Clout Records AI Studio</strong>, and hang out with friends using real-time 3D spatial voice chat.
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
        Loading your Clout City character, inventory &amp; coastal skyline...
      </section>
    );
  }

  if (insideCloutRecords) {
    return (
      <CloutRecordsInterior3D
        avatarConfig={cityProfile.avatarConfig}
        displayName={currentProfile?.displayName || 'You'}
        level={currentProfile?.level || 1}
        onExitToCity={handleExitCloutRecords3D}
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
          marginBottom: 10,
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 8,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
          <span className="cq-pill purple">CLOUT CITY HD</span>
          <span className={`cq-pill ${netStatus === 'connected' ? 'blue' : 'muted'}`}>
            <Radio size={12} /> {netStatus === 'connected' ? `${remotePlayers.length + 1} Online` : 'Connecting...'}
          </span>
          <span className="cq-pill gold">
            <Coins size={12} /> {cityProfile.cloutCoins.toLocaleString()} CC
          </span>
          <span className="cq-pill muted" style={{ fontSize: '0.68rem' }}>
            {resolvedGfx.tier.toUpperCase()} • {fpsReadout} FPS
          </span>
        </div>

        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button
            type="button"
            id="city-enter-clout-records-btn"
            className="btn-gold"
            style={{ padding: '7px 11px', fontSize: '0.76rem' }}
            onClick={() => setInsideCloutRecords(true)}
          >
            <Disc3 size={14} /> Clout Records
          </button>
          <button type="button" className="btn-ghost" style={{ padding: '7px 10px', fontSize: '0.76rem' }} onClick={() => setShowCityMap((v) => !v)}>
            <MapPin size={14} color="#00e5ff" /> Map
          </button>
          <button
            type="button"
            className="btn-ghost"
            style={{ padding: '7px 10px', fontSize: '0.76rem' }}
            onClick={() => {
              const apt = CLOUT_CITY_BUILDINGS.find((b) => b.id === 'apartment');
              if (apt) setActiveBuilding(apt);
            }}
          >
            <Home size={14} color="#a855f7" /> Wardrobe
          </button>
          <button type="button" className="btn-ghost" style={{ padding: '7px 10px', fontSize: '0.76rem' }} onClick={() => setShowStudio(true)}>
            <Sparkles size={14} color="#f5c542" /> Avatar
          </button>
          <button
            type="button"
            id="city-unstuck-btn"
            className="btn-ghost"
            style={{ padding: '7px 10px', fontSize: '0.76rem' }}
            title="Teleport to nearest safe outdoor sidewalk"
            onClick={handleUnstuckTeleport}
          >
            <LifeBuoy size={14} color="#22c55e" /> Unstuck
          </button>
          <button
            type="button"
            id="city-graphics-btn"
            className={showGraphicsBar ? 'btn-glow' : 'btn-ghost'}
            style={{ padding: '7px 10px', fontSize: '0.76rem' }}
            onClick={() => setShowGraphicsBar((v) => !v)}
          >
            <SlidersHorizontal size={14} /> GFX &amp; Sky
          </button>
          <button
            type="button"
            id="city-voice-btn"
            className={voiceMode !== 'off' ? 'btn-glow' : 'btn-gold'}
            style={{ padding: '7px 11px', fontSize: '0.76rem' }}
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

      {/* Graphics Quality (Auto / Low / Medium / High / Ultra) & Day/Night Sky Control Bar */}
      {showGraphicsBar && (
        <div
          className="cq-card"
          style={{
            padding: 12,
            marginBottom: 10,
            display: 'flex',
            flexWrap: 'wrap',
            gap: 14,
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            <span style={{ fontSize: '0.76rem', fontWeight: 700, color: 'var(--text-secondary)', marginRight: 4 }}>
              Graphics Quality:
            </span>
            {(['auto', 'low', 'medium', 'high', 'ultra'] as GraphicsQualityPreset[]).map((q) => (
              <button
                key={q}
                type="button"
                className={`cq-chip ${graphicsPreset === q ? 'active' : ''}`}
                style={{ fontSize: '0.72rem', padding: '5px 10px' }}
                onClick={() => handleChangeGraphicsPreset(q)}
              >
                {q === 'auto' ? `Auto (${autoTierOverride.toUpperCase()})` : q.toUpperCase()}
              </button>
            ))}
          </div>

          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            <span style={{ fontSize: '0.76rem', fontWeight: 700, color: 'var(--text-secondary)', marginRight: 4 }}>
              Time of Day:
            </span>
            {([
              { id: 'sunset', label: 'Sunset', icon: <Sunset size={12} /> },
              { id: 'day', label: 'Day', icon: <Sun size={12} /> },
              { id: 'night', label: 'Night', icon: <Moon size={12} /> },
              { id: 'dawn', label: 'Dawn', icon: <Sun size={12} /> },
              { id: 'auto', label: 'Live Cycle', icon: <Sparkles size={12} /> },
            ] as const).map((t) => (
              <button
                key={t.id}
                type="button"
                className={`cq-chip ${timeOfDayMode === t.id ? 'active' : ''}`}
                style={{ fontSize: '0.72rem', padding: '5px 10px', display: 'inline-flex', alignItems: 'center', gap: 4 }}
                onClick={() => setTimeOfDayMode(t.id)}
              >
                {t.icon} {t.label}
              </button>
            ))}
          </div>
        </div>
      )}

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

      {/* 3D Interactive Canvas Container (Mobile Zoom & Scroll Locked!) */}
      <div
        style={{
          position: 'relative',
          width: '100%',
          height: '68vh',
          minHeight: 450,
          borderRadius: 18,
          overflow: 'hidden',
          border: '1px solid rgba(168, 85, 247, 0.45)',
          background: '#121024',
          touchAction: 'none',
          overscrollBehavior: 'none',
          userSelect: 'none',
          WebkitUserSelect: 'none',
        }}
      >
        <div
          ref={canvasMountRef}
          onPointerDown={(e) => {
            if (orbitDragRef.current.active) return;
            orbitDragRef.current = { active: true, pointerId: e.pointerId, lastX: e.clientX, lastY: e.clientY };
            e.currentTarget.setPointerCapture?.(e.pointerId);
          }}
          onPointerMove={(e) => {
            if (!orbitDragRef.current.active || orbitDragRef.current.pointerId !== e.pointerId) return;
            const dx = e.clientX - orbitDragRef.current.lastX;
            const dy = e.clientY - orbitDragRef.current.lastY;
            orbitDragRef.current.lastX = e.clientX;
            orbitDragRef.current.lastY = e.clientY;
            cameraOrbitRef.current.yaw -= dx * 0.0075;
            cameraOrbitRef.current.pitch = Math.max(0.06, Math.min(0.62, cameraOrbitRef.current.pitch + dy * 0.0045));
          }}
          onPointerUp={(e) => {
            if (orbitDragRef.current.pointerId === e.pointerId) {
              orbitDragRef.current.active = false;
              orbitDragRef.current.pointerId = -1;
            }
          }}
          onPointerCancel={() => {
            orbitDragRef.current.active = false;
            orbitDragRef.current.pointerId = -1;
          }}
          style={{ width: '100%', height: '100%', touchAction: 'none', cursor: 'grab' }}
        />

        {/* Walk-In Store / Clout Records Prompt */}
        {nearbyBuilding && !activeBuilding && (
          <div
            style={{
              position: 'absolute',
              top: 46,
              left: '50%',
              transform: 'translateX(-50%)',
              zIndex: 15,
              width: 'max-content',
              maxWidth: '90%',
            }}
          >
            <button
              type="button"
              className="btn-gold"
              style={{ boxShadow: '0 0 28px rgba(245, 197, 66, 0.58)', padding: '11px 18px', fontSize: '0.86rem' }}
              onClick={() => {
                if (nearbyBuilding.id === 'clout_records') {
                  setInsideCloutRecords(true);
                } else {
                  setActiveBuilding(nearbyBuilding);
                }
              }}
            >
              {nearbyBuilding.id === 'clout_records' ? <Disc3 size={17} /> : <ShoppingBag size={17} />}
              Enter {nearbyBuilding.name} (E)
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

        {/* Responsive Mobile Virtual Thumbstick (Bottom Left — Large Ergonomic Touch Target) */}
        <div
          aria-label="Movement thumbstick"
          onPointerDown={(e) => {
            e.stopPropagation();
            const rect = e.currentTarget.getBoundingClientRect();
            const cx = rect.left + rect.width / 2;
            const cy = rect.top + rect.height / 2;
            thumbRef.current = { active: true, pointerId: e.pointerId, cx, cy };
            e.currentTarget.setPointerCapture?.(e.pointerId);
          }}
          onPointerMove={(e) => {
            if (!thumbRef.current.active || thumbRef.current.pointerId !== e.pointerId) return;
            e.stopPropagation();
            const maxR = 44;
            const dx = (e.clientX - thumbRef.current.cx) / maxR;
            const dy = (e.clientY - thumbRef.current.cy) / maxR;
            const len = Math.hypot(dx, dy);
            const nx = len > 1 ? dx / len : dx;
            const ny = len > 1 ? dy / len : dy;
            joyVecRef.current = { x: nx, z: ny };
            setThumbVisual({ x: nx * 28, y: ny * 28 });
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
            width: 112,
            height: 112,
            borderRadius: '50%',
            background: 'rgba(10, 12, 24, 0.56)',
            border: '2px solid rgba(0, 229, 255, 0.55)',
            display: 'grid',
            placeItems: 'center',
            touchAction: 'none',
            userSelect: 'none',
            zIndex: 14,
          }}
        >
          <div
            style={{
              width: 46,
              height: 46,
              borderRadius: '50%',
              background: 'rgba(0, 229, 255, 0.42)',
              border: '2px solid #00e5ff',
              fontSize: '0.64rem',
              display: 'grid',
              placeItems: 'center',
              fontWeight: 800,
              color: '#fff',
              transform: `translate(${thumbVisual.x}px, ${thumbVisual.y}px)`,
              pointerEvents: 'none',
            }}
          >
            MOVE
          </div>
        </div>

        {/* Bottom-Right Mobile-Friendly Action Pad (Run, Jump, Emotes, Voice PTT) */}
        <div style={{ position: 'absolute', right: 14, bottom: 16, display: 'flex', flexDirection: 'column', gap: 8, alignItems: 'flex-end', zIndex: 14 }}>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              className={sprintToggle ? 'btn-gold' : 'btn-ghost'}
              style={{ minWidth: 48, minHeight: 44, padding: '8px 12px', background: sprintToggle ? undefined : 'rgba(8,8,18,0.82)', fontSize: '0.76rem' }}
              title="Toggle Sprint / Run (Shift)"
              onClick={() => setSprintToggle((v) => !v)}
            >
              <Footprints size={16} /> {sprintToggle ? 'RUN' : 'Walk'}
            </button>
            <button
              type="button"
              className="btn-glow"
              style={{ minWidth: 48, minHeight: 44, padding: '8px 13px', fontSize: '0.76rem' }}
              title="Jump (Space)"
              onPointerDown={(e) => {
                e.stopPropagation();
                jumpRequestRef.current = true;
              }}
            >
              <ArrowUp size={16} /> Jump
            </button>
          </div>

          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <button
              type="button"
              className="btn-ghost"
              style={{ minWidth: 44, minHeight: 44, padding: '9px 11px', background: 'rgba(8,8,18,0.82)' }}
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
              style={{ minWidth: 44, minHeight: 44, padding: '9px 11px', background: 'rgba(8,8,18,0.82)' }}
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
                style={{ minHeight: 44, padding: '10px 15px', userSelect: 'none', touchAction: 'none' }}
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
                style={{ minHeight: 44, padding: '10px 14px' }}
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
                style={{ minHeight: 44, padding: '10px 14px', background: 'rgba(8,8,18,0.82)' }}
                onClick={() => setShowVoiceConsentModal(true)}
              >
                <MicOff size={15} /> Voice
              </button>
            )}
          </div>
        </div>

        {/* Controls Hint Top-Left */}
        <div
          style={{
            position: 'absolute',
            top: 10,
            left: 10,
            padding: '5px 11px',
            borderRadius: 999,
            background: 'rgba(6,8,18,0.78)',
            fontSize: '0.71rem',
            color: 'var(--text-secondary)',
            pointerEvents: 'none',
          }}
        >
          WASD/Stick move • Shift Run • Space Jump • Swipe to orbit camera • Walk into storefronts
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

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {remotePlayers.length === 0 ? (
              <p style={{ fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
                No other players are currently in Clout City right now. Open Clout City on a second device to test live 3D multiplayer &amp; spatial proximity audio!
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
          onClose={handleCloseBuildingModal}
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
