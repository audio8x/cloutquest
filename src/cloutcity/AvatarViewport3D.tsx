import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RotateCw, ZoomIn, ZoomOut, User, ScanFace } from 'lucide-react';
import { AvatarConfig } from './types';
import { animateAvatarRig, ArticulatedAvatarRig, buildArticulatedAvatar } from './avatarBuilder';

interface AvatarViewport3DProps {
  config: AvatarConfig;
  height?: number | string;
  initialFocus?: 'full' | 'upper' | 'face';
}

export const AvatarViewport3D: React.FC<AvatarViewport3DProps> = ({
  config,
  height = '100%',
  initialFocus = 'full',
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const rigRef = useRef<ArticulatedAvatarRig | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const yawRef = useRef<number>(0.18);
  const zoomRef = useRef<number>(initialFocus === 'face' ? 1.15 : initialFocus === 'upper' ? 1.9 : 3.05);
  const targetYRef = useRef<number>(initialFocus === 'face' ? 1.62 : initialFocus === 'upper' ? 1.38 : 1.02);
  const autoSpinRef = useRef<boolean>(false);
  const draggingRef = useRef<boolean>(false);
  const lastXRef = useRef<number>(0);

  const [autoSpin, setAutoSpin] = useState(false);
  const [focusMode, setFocusMode] = useState<'full' | 'upper' | 'face'>(initialFocus);

  useEffect(() => {
    autoSpinRef.current = autoSpin;
  }, [autoSpin]);

  const applyFocus = (mode: 'full' | 'upper' | 'face') => {
    setFocusMode(mode);
    if (mode === 'face') {
      zoomRef.current = 1.12;
      targetYRef.current = 1.62;
    } else if (mode === 'upper') {
      zoomRef.current = 1.88;
      targetYRef.current = 1.36;
    } else {
      zoomRef.current = 3.05;
      targetYRef.current = 1.02;
    }
  };

  // Initialize Three.js Studio Stage once
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const width = container.clientWidth || 360;
    const h = container.clientHeight || 420;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#070712');
    sceneRef.current = scene;

    const camera = new THREE.PerspectiveCamera(38, width / h, 0.1, 40);
    camera.position.set(0, targetYRef.current, zoomRef.current);

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    } catch {
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, h);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    // Three-point neon studio lighting
    const ambient = new THREE.AmbientLight('#c7d2fe', 0.85);
    scene.add(ambient);

    const keyLight = new THREE.DirectionalLight('#fff7ed', 1.65);
    keyLight.position.set(2.8, 4.2, 3.6);
    scene.add(keyLight);

    const purpleRim = new THREE.PointLight('#a855f7', 2.4, 10);
    purpleRim.position.set(-2.4, 2.2, -2.0);
    scene.add(purpleRim);

    const cyanFill = new THREE.PointLight('#00e5ff', 1.9, 10);
    cyanFill.position.set(2.4, 1.8, -1.6);
    scene.add(cyanFill);

    // Glowing Turntable Pedestal
    const pedestal = new THREE.Mesh(
      new THREE.CylinderGeometry(0.86, 0.96, 0.12, 36),
      new THREE.MeshStandardMaterial({ color: '#111124', roughness: 0.35, metalness: 0.65 })
    );
    pedestal.position.y = -0.06;
    scene.add(pedestal);

    const neonRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.88, 0.018, 10, 48),
      new THREE.MeshStandardMaterial({
        color: '#a855f7',
        emissive: '#a855f7',
        emissiveIntensity: 1.5,
      })
    );
    neonRing.rotation.x = Math.PI / 2;
    neonRing.position.y = 0.01;
    scene.add(neonRing);

    const goldRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.72, 0.008, 8, 40),
      new THREE.MeshStandardMaterial({
        color: '#f5c542',
        emissive: '#f5c542',
        emissiveIntensity: 1.1,
      })
    );
    goldRing.rotation.x = Math.PI / 2;
    goldRing.position.y = 0.015;
    scene.add(goldRing);

    const clock = new THREE.Clock();
    let animId = 0;

    const animate = () => {
      animId = window.requestAnimationFrame(animate);
      const t = clock.getElapsedTime();
      if (autoSpinRef.current && !draggingRef.current) {
        yawRef.current += 0.01;
      }
      if (rigRef.current) {
        rigRef.current.root.rotation.y += (yawRef.current - rigRef.current.root.rotation.y) * 0.18;
        animateAvatarRig(rigRef.current, t, { moving: false });
      }
      camera.position.z += (zoomRef.current - camera.position.z) * 0.14;
      camera.position.y += (targetYRef.current + 0.08 - camera.position.y) * 0.14;
      camera.lookAt(0, targetYRef.current, 0);
      renderer.render(scene, camera);
    };
    animate();

    const ro = new ResizeObserver(() => {
      const nw = container.clientWidth || 360;
      const nh = container.clientHeight || 420;
      camera.aspect = nw / nh;
      camera.updateProjectionMatrix();
      renderer.setSize(nw, nh);
    });
    ro.observe(container);

    return () => {
      window.cancelAnimationFrame(animId);
      ro.disconnect();
      if (rigRef.current) {
        scene.remove(rigRef.current.root);
        rigRef.current.dispose();
        rigRef.current = null;
      }
      renderer.dispose();
    };
  }, []);

  // Rebuild avatar mesh whenever config changes (only loads equipped items!)
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    if (rigRef.current) {
      scene.remove(rigRef.current.root);
      rigRef.current.dispose();
    }
    const nextRig = buildArticulatedAvatar(config, { showNameplate: false, lowDetail: false });
    nextRig.root.rotation.y = yawRef.current;
    scene.add(nextRig.root);
    rigRef.current = nextRig;
  }, [config]);

  const onPointerDown = (e: React.PointerEvent) => {
    draggingRef.current = true;
    lastXRef.current = e.clientX;
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (!draggingRef.current) return;
    const dx = e.clientX - lastXRef.current;
    lastXRef.current = e.clientX;
    yawRef.current += dx * 0.012;
  };

  const onPointerUp = () => {
    draggingRef.current = false;
  };

  return (
    <div style={{ position: 'relative', width: '100%', height, minHeight: 340, borderRadius: 16, overflow: 'hidden', border: '1px solid rgba(168, 85, 247, 0.35)', background: '#070712' }}>
      <div
        ref={mountRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onWheel={(e) => {
          zoomRef.current = Math.min(4.2, Math.max(0.95, zoomRef.current + e.deltaY * 0.002));
        }}
        style={{ width: '100%', height: '100%', touchAction: 'none', cursor: 'grab' }}
      />

      {/* Camera & 360 Rotation Controls */}
      <div style={{ position: 'absolute', bottom: 12, left: 12, right: 12, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, flexWrap: 'wrap', pointerEvents: 'none' }}>
        <div style={{ display: 'flex', gap: 6, pointerEvents: 'auto' }}>
          <button
            type="button"
            className={focusMode === 'full' ? 'btn-glow' : 'btn-ghost'}
            style={{ padding: '6px 10px', fontSize: '0.74rem' }}
            onClick={() => applyFocus('full')}
          >
            <User size={13} /> Full
          </button>
          <button
            type="button"
            className={focusMode === 'upper' ? 'btn-glow' : 'btn-ghost'}
            style={{ padding: '6px 10px', fontSize: '0.74rem' }}
            onClick={() => applyFocus('upper')}
          >
            Upper
          </button>
          <button
            type="button"
            className={focusMode === 'face' ? 'btn-glow' : 'btn-ghost'}
            style={{ padding: '6px 10px', fontSize: '0.74rem' }}
            onClick={() => applyFocus('face')}
          >
            <ScanFace size={13} /> Face
          </button>
        </div>

        <div style={{ display: 'flex', gap: 6, pointerEvents: 'auto' }}>
          <button
            type="button"
            className="btn-ghost"
            style={{ padding: '6px 9px' }}
            aria-label="Zoom in"
            onClick={() => {
              zoomRef.current = Math.max(0.95, zoomRef.current - 0.35);
            }}
          >
            <ZoomIn size={14} />
          </button>
          <button
            type="button"
            className="btn-ghost"
            style={{ padding: '6px 9px' }}
            aria-label="Zoom out"
            onClick={() => {
              zoomRef.current = Math.min(4.2, zoomRef.current + 0.35);
            }}
          >
            <ZoomOut size={14} />
          </button>
          <button
            type="button"
            className={autoSpin ? 'btn-gold' : 'btn-ghost'}
            style={{ padding: '6px 10px', fontSize: '0.74rem' }}
            onClick={() => setAutoSpin((s) => !s)}
          >
            <RotateCw size={13} /> 360°
          </button>
        </div>
      </div>

      <div style={{ position: 'absolute', top: 10, left: 12, fontSize: '0.72rem', color: 'var(--text-secondary)', background: 'rgba(6,6,14,0.72)', padding: '4px 9px', borderRadius: 999, pointerEvents: 'none' }}>
        Drag to rotate 360° • Scroll / tap to zoom
      </div>
    </div>
  );
};
