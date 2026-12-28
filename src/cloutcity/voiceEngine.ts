import { auth } from '../firebase';
import { AvatarConfig, RemotePlayerState, VoiceMode, VoicePeerState, VoiceScope } from './types';

export interface IncomingCallPayload {
  fromUid: string;
  fromName: string;
  fromHandle: string;
}

interface PeerRuntime {
  uid: string;
  pc: RTCPeerConnection;
  remoteStream?: MediaStream;
  audioEl?: HTMLAudioElement;
  sourceNode?: MediaStreamAudioSourceNode;
  gainNode?: GainNode;
  pannerNode?: PannerNode;
  analyser?: AnalyserNode;
  volume: number;
  mutedByMe: boolean;
  speaking: boolean;
  audioLevel: number;
  makingOffer: boolean;
}

export interface CloutCityNetCallbacks {
  onPlayersChange: (players: RemotePlayerState[]) => void;
  onVoicePeersChange: (peers: VoicePeerState[]) => void;
  onLocalSpeakingChange: (speaking: boolean, level: number) => void;
  onConnectionChange: (status: 'connecting' | 'connected' | 'disconnected') => void;
  onIncomingCall: (call: IncomingCallPayload | null) => void;
  onActiveCallChange: (partner: { uid: string; name: string } | null) => void;
  onError: (msg: string) => void;
}

const DEFAULT_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
];

const PROXIMITY_CONNECT_RADIUS = 28; // meters
const PROXIMITY_FULL_VOLUME_DIST = 3.5;
const PROXIMITY_SILENT_DIST = 26;

export class CloutCityRealtimeEngine {
  private ws: WebSocket | null = null;
  private reconnectTimer: number | null = null;
  private destroyed = false;
  private myUid = '';
  private myDisplayName = '';
  private myHandle = '';
  private myLevel = 1;

  private iceServers: RTCIceServer[] = DEFAULT_ICE_SERVERS;
  private remotePlayers = new Map<string, RemotePlayerState>();
  private peers = new Map<string, PeerRuntime>();
  private blockedUids = new Set<string>();

  private audioCtx: AudioContext | null = null;
  private localStream: MediaStream | null = null;
  private localAnalyser: AnalyserNode | null = null;
  private localSpeaking = false;

  private voiceOptIn = false;
  private voiceMode: VoiceMode = 'off';
  private pttPressed = false;
  private voiceScope: VoiceScope = 'proximity';
  private crewChannel = '';
  private activeCallPartner: { uid: string; name: string } | null = null;

  private myPos = { x: 0, y: 0, z: 6, rotY: 0 };
  private meterInterval: number | null = null;
  private callbacks: CloutCityNetCallbacks;

  constructor(callbacks: CloutCityNetCallbacks) {
    this.callbacks = callbacks;
  }

  public async connect(identity: {
    uid: string;
    displayName: string;
    handle: string;
    level: number;
    avatarConfig: AvatarConfig;
    blockedUids: string[];
  }) {
    this.myUid = String(identity.uid || '').trim();
    this.myDisplayName = identity.displayName;
    this.myHandle = identity.handle;
    this.myLevel = identity.level;
    this.blockedUids = new Set(identity.blockedUids);

    // Fetch ICE / optional TURN server config from backend
    try {
      const r = await fetch('/api/clout-city/rtc-config');
      if (r.ok) {
        const d = await r.json();
        if (Array.isArray(d.iceServers) && d.iceServers.length > 0) {
          this.iceServers = d.iceServers;
        }
      }
    } catch {
      // Fallback to default Google STUN servers
    }

    await this.openWebSocket(identity.avatarConfig);

    if (this.meterInterval) window.clearInterval(this.meterInterval);
    this.meterInterval = window.setInterval(() => this.tickAudioAndSpatial(), 120);
  }

  private async openWebSocket(initialAvatar: AvatarConfig) {
    if (this.destroyed) return;
    if (this.reconnectTimer) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      try {
        this.ws.onclose = null;
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
    this.callbacks.onConnectionChange('connecting');

    let token = '';
    try {
      if (auth.currentUser) token = await auth.currentUser.getIdToken();
    } catch {
      // allow guest read-only fallback if unauthenticated
    }

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${proto}//${window.location.host}/ws/clout-city`;
    const ws = new WebSocket(wsUrl);
    this.ws = ws;

    ws.onopen = () => {
      if (this.destroyed || this.ws !== ws) {
        ws.close();
        return;
      }
      this.callbacks.onConnectionChange('connected');
      this.sendWs({
        type: 'join',
        token,
        uid: this.myUid,
        displayName: this.myDisplayName,
        handle: this.myHandle,
        level: this.myLevel,
        x: this.myPos.x,
        y: this.myPos.y,
        z: this.myPos.z,
        rotY: this.myPos.rotY,
        crewChannel: this.crewChannel,
        avatarConfig: initialAvatar,
      });
    };

    ws.onmessage = (evt) => {
      if (this.ws !== ws) return;
      try {
        const msg = JSON.parse(String(evt.data));
        this.handleWsMessage(msg);
      } catch {
        // ignore malformed frames
      }
    };

    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.callbacks.onConnectionChange('disconnected');
      this.remotePlayers.clear();
      this.emitPlayers();
      if (!this.destroyed) {
        this.reconnectTimer = window.setTimeout(() => {
          void this.openWebSocket(initialAvatar);
        }, 3000);
      }
    };

    ws.onerror = () => {
      ws.close();
    };
  }

  private sendWs(payload: Record<string, unknown>) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  public sendPlayerState(state: {
    x: number;
    y: number;
    z: number;
    rotY: number;
    moving: boolean;
    running?: boolean;
    jumping?: boolean;
    emote: '' | 'wave' | 'hype';
    avatarConfig?: AvatarConfig;
  }) {
    this.myPos = { x: state.x, y: state.y, z: state.z, rotY: state.rotY };
    this.sendWs({
      type: 'state',
      x: Number(state.x.toFixed(2)),
      y: Number(state.y.toFixed(2)),
      z: Number(state.z.toFixed(2)),
      rotY: Number(state.rotY.toFixed(3)),
      moving: state.moving,
      running: Boolean(state.running),
      jumping: Boolean(state.jumping),
      emote: state.emote,
      speaking: this.localSpeaking,
      crewChannel: this.crewChannel,
      ...(state.avatarConfig ? { avatarConfig: state.avatarConfig } : {}),
    });
  }

  // ================== VOICE PERMISSIONS, MODES & SAFETY ==================

  public async enableVoice(mode: 'push_to_talk' | 'open_mic'): Promise<boolean> {
    try {
      // Unlock AudioContext directly inside user gesture (critical for iPhone Safari!)
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!this.audioCtx) {
        this.audioCtx = new AudioCtx();
      }
      if (this.audioCtx.state === 'suspended') {
        await this.audioCtx.resume();
      }

      if (!this.localStream) {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error('Microphone API requires HTTPS on a supported browser.');
        }
        this.localStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
          video: false,
        });

        const src = this.audioCtx.createMediaStreamSource(this.localStream);
        const analyser = this.audioCtx.createAnalyser();
        analyser.fftSize = 256;
        src.connect(analyser);
        this.localAnalyser = analyser;
      }

      this.voiceOptIn = true;
      this.voiceMode = mode;
      this.updateMicTrackEnabled();

      // Attach local audio track to any existing peer connections & renegotiate
      for (const peer of this.peers.values()) {
        this.attachLocalTracksToPeer(peer);
      }
      this.reconcileVoicePeers();
      return true;
    } catch (err) {
      this.callbacks.onError(
        err instanceof Error
          ? err.message
          : 'Microphone access was denied. Enable microphone permission in your browser settings to use voice chat.'
      );
      return false;
    }
  }

  public disableVoice() {
    this.voiceOptIn = false;
    this.voiceMode = 'off';
    this.pttPressed = false;
    this.localSpeaking = false;
    this.callbacks.onLocalSpeakingChange(false, 0);

    if (this.localStream) {
      this.localStream.getTracks().forEach((t) => t.stop());
      this.localStream = null;
    }
    this.localAnalyser = null;

    for (const uid of Array.from(this.peers.keys())) {
      this.closePeer(uid);
    }
    this.emitVoicePeers();
  }

  public setVoiceMode(mode: VoiceMode) {
    if (mode === 'off') {
      this.disableVoice();
      return;
    }
    this.voiceMode = mode;
    this.updateMicTrackEnabled();
  }

  public setPushToTalkPressed(pressed: boolean) {
    this.pttPressed = pressed;
    this.updateMicTrackEnabled();
  }

  public setVoiceScope(scope: VoiceScope, crewChannel = '') {
    this.voiceScope = scope;
    this.crewChannel = scope === 'crew' ? crewChannel.trim().slice(0, 40) : '';
    if (scope !== 'private_call' && this.activeCallPartner) {
      this.hangupPrivateCall();
    }
    this.reconcileVoicePeers();
  }

  public setBlockedUids(uids: string[]) {
    this.blockedUids = new Set(uids);
    for (const uid of this.blockedUids) {
      this.closePeer(uid);
      if (this.activeCallPartner?.uid === uid) {
        this.activeCallPartner = null;
        this.callbacks.onActiveCallChange(null);
      }
    }
    this.emitPlayers();
    this.emitVoicePeers();
  }

  public setPeerVolume(uid: string, volume: number) {
    const p = this.peers.get(uid);
    if (p) {
      p.volume = Math.min(1.5, Math.max(0, volume));
      this.emitVoicePeers();
    }
  }

  public togglePeerMute(uid: string) {
    const p = this.peers.get(uid);
    if (p) {
      p.mutedByMe = !p.mutedByMe;
      this.emitVoicePeers();
    }
  }

  // ================== PRIVATE FRIEND VOICE CALLS ==================

  public startPrivateCall(targetUid: string, targetName: string) {
    if (this.blockedUids.has(targetUid)) return;
    this.activeCallPartner = { uid: targetUid, name: targetName };
    this.voiceScope = 'private_call';
    this.callbacks.onActiveCallChange(this.activeCallPartner);
    this.sendWs({
      type: 'call_invite',
      targetUid,
      fromName: this.myDisplayName,
      fromHandle: this.myHandle,
    });
    this.reconcileVoicePeers();
  }

  public acceptPrivateCall(call: IncomingCallPayload) {
    if (this.blockedUids.has(call.fromUid)) return;
    this.activeCallPartner = { uid: call.fromUid, name: call.fromName };
    this.voiceScope = 'private_call';
    this.callbacks.onIncomingCall(null);
    this.callbacks.onActiveCallChange(this.activeCallPartner);
    this.sendWs({ type: 'call_accept', targetUid: call.fromUid });
    this.reconcileVoicePeers();
  }

  public declinePrivateCall(call: IncomingCallPayload) {
    this.callbacks.onIncomingCall(null);
    this.sendWs({ type: 'call_decline', targetUid: call.fromUid });
  }

  public hangupPrivateCall() {
    if (this.activeCallPartner) {
      this.sendWs({ type: 'call_hangup', targetUid: this.activeCallPartner.uid });
      this.closePeer(this.activeCallPartner.uid);
      this.activeCallPartner = null;
      this.callbacks.onActiveCallChange(null);
    }
    if (this.voiceScope === 'private_call') {
      this.voiceScope = 'proximity';
    }
    this.reconcileVoicePeers();
  }

  private updateMicTrackEnabled() {
    if (!this.localStream) return;
    const enabled =
      this.voiceOptIn &&
      (this.voiceMode === 'open_mic' || (this.voiceMode === 'push_to_talk' && this.pttPressed));
    for (const track of this.localStream.getAudioTracks()) {
      track.enabled = enabled;
    }
    if (!enabled && this.localSpeaking) {
      this.localSpeaking = false;
      this.callbacks.onLocalSpeakingChange(false, 0);
    }
  }

  // ================== WEBSOCKET SIGNALING & MULTIPLAYER SYNC ==================

  private handleWsMessage(msg: Record<string, unknown>) {
    const type = String(msg.type || '');
    if (type === 'world_snapshot' && Array.isArray(msg.players)) {
      this.remotePlayers.clear();
      for (const raw of msg.players as RemotePlayerState[]) {
        if (raw.uid && raw.uid !== this.myUid) {
          this.remotePlayers.set(raw.uid, { ...raw, lastSeenMs: Date.now() });
        }
      }
      this.emitPlayers();
      this.reconcileVoicePeers();
      return;
    }

    if (type === 'player_update' && msg.player) {
      const p = msg.player as RemotePlayerState;
      if (p.uid && p.uid !== this.myUid) {
        this.remotePlayers.set(p.uid, { ...p, lastSeenMs: Date.now() });
        this.emitPlayers();
        this.reconcileVoicePeers();
      }
      return;
    }

    if (type === 'player_leave' && msg.uid) {
      const uid = String(msg.uid);
      this.remotePlayers.delete(uid);
      this.closePeer(uid);
      this.emitPlayers();
      this.emitVoicePeers();
      return;
    }

    // WebRTC SDP & ICE Signaling
    if (type === 'rtc_signal' && msg.fromUid && msg.signal) {
      const fromUid = String(msg.fromUid);
      if (this.blockedUids.has(fromUid) || !this.voiceOptIn) return;
      void this.handleRtcSignal(fromUid, msg.signal as { sdp?: RTCSessionDescriptionInit; candidate?: RTCIceCandidateInit });
      return;
    }

    // Private friend call signaling
    if (type === 'call_invite' && msg.fromUid) {
      const fromUid = String(msg.fromUid);
      if (this.blockedUids.has(fromUid)) return;
      this.callbacks.onIncomingCall({
        fromUid,
        fromName: String(msg.fromName || 'Friend'),
        fromHandle: String(msg.fromHandle || 'player'),
      });
      return;
    }

    if (type === 'call_accept' && msg.fromUid) {
      const fromUid = String(msg.fromUid);
      if (this.activeCallPartner?.uid === fromUid) {
        this.reconcileVoicePeers();
      }
      return;
    }

    if ((type === 'call_decline' || type === 'call_hangup') && msg.fromUid) {
      const fromUid = String(msg.fromUid);
      if (this.activeCallPartner?.uid === fromUid) {
        this.closePeer(fromUid);
        this.activeCallPartner = null;
        this.voiceScope = 'proximity';
        this.callbacks.onActiveCallChange(null);
      }
    }
  }

  private shouldConnectVoiceTo(remote: RemotePlayerState): boolean {
    if (!this.voiceOptIn || this.blockedUids.has(remote.uid)) return false;
    if (this.voiceScope === 'private_call') {
      return this.activeCallPartner?.uid === remote.uid;
    }
    if (this.voiceScope === 'crew') {
      return Boolean(this.crewChannel) && remote.crewChannel === this.crewChannel;
    }
    const dist = Math.hypot(remote.x - this.myPos.x, remote.z - this.myPos.z);
    return dist <= PROXIMITY_CONNECT_RADIUS;
  }

  private reconcileVoicePeers() {
    if (!this.voiceOptIn) return;
    const desired = new Set<string>();

    for (const remote of this.remotePlayers.values()) {
      if (this.shouldConnectVoiceTo(remote)) {
        desired.add(remote.uid);
        if (!this.peers.has(remote.uid)) {
          // Deterministic polite/impolite initiator prevents SDP glare!
          const isInitiator = this.myUid < remote.uid;
          void this.createPeer(remote.uid, isInitiator);
        }
      }
    }

    // Also allow direct friend call even if remote player is across the map
    if (this.voiceScope === 'private_call' && this.activeCallPartner) {
      const uid = this.activeCallPartner.uid;
      desired.add(uid);
      if (!this.peers.has(uid)) {
        const isInitiator = this.myUid < uid;
        void this.createPeer(uid, isInitiator);
      }
    }

    for (const existingUid of Array.from(this.peers.keys())) {
      if (!desired.has(existingUid)) {
        this.closePeer(existingUid);
      }
    }
    this.emitVoicePeers();
  }

  private attachLocalTracksToPeer(peer: PeerRuntime) {
    if (!this.localStream) return;
    const senders = peer.pc.getSenders();
    for (const track of this.localStream.getAudioTracks()) {
      const exists = senders.some((s) => s.track && s.track.id === track.id);
      if (!exists) {
        peer.pc.addTrack(track, this.localStream);
      }
    }
  }

  private async createPeer(targetUid: string, isInitiator: boolean): Promise<PeerRuntime> {
    const pc = new RTCPeerConnection({ iceServers: this.iceServers });
    const runtime: PeerRuntime = {
      uid: targetUid,
      pc,
      volume: 1.0,
      mutedByMe: false,
      speaking: false,
      audioLevel: 0,
      makingOffer: false,
    };
    this.peers.set(targetUid, runtime);

    this.attachLocalTracksToPeer(runtime);

    pc.onicecandidate = (evt) => {
      if (evt.candidate) {
        this.sendWs({
          type: 'rtc_signal',
          targetUid,
          signal: { candidate: evt.candidate.toJSON() },
        });
      }
    };

    pc.onconnectionstatechange = () => {
      this.emitVoicePeers();
      if (pc.connectionState === 'failed') {
        pc.restartIce?.();
      }
    };

    pc.ontrack = (evt) => {
      const stream = evt.streams[0] || new MediaStream([evt.track]);
      runtime.remoteStream = stream;
      this.setupSpatialAudioForPeer(runtime, stream);
      this.emitVoicePeers();
    };

    if (isInitiator) {
      try {
        runtime.makingOffer = true;
        const offer = await pc.createOffer({ offerToReceiveAudio: true });
        await pc.setLocalDescription(offer);
        this.sendWs({
          type: 'rtc_signal',
          targetUid,
          signal: { sdp: pc.localDescription },
        });
      } catch {
        // ignore transient negotiation errors
      } finally {
        runtime.makingOffer = false;
      }
    }
    return runtime;
  }

  private async handleRtcSignal(
    fromUid: string,
    signal: { sdp?: RTCSessionDescriptionInit; candidate?: RTCIceCandidateInit }
  ) {
    let runtime = this.peers.get(fromUid);
    if (!runtime) {
      runtime = await this.createPeer(fromUid, false);
    }
    const { pc } = runtime;
    try {
      if (signal.sdp) {
        const isPolite = this.myUid > fromUid;
        const offerCollision = signal.sdp.type === 'offer' && (runtime.makingOffer || pc.signalingState !== 'stable');
        if (offerCollision && !isPolite) return;

        await pc.setRemoteDescription(new RTCSessionDescription(signal.sdp));
        if (signal.sdp.type === 'offer') {
          this.attachLocalTracksToPeer(runtime);
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          this.sendWs({
            type: 'rtc_signal',
            targetUid: fromUid,
            signal: { sdp: pc.localDescription },
          });
        }
      } else if (signal.candidate) {
        await pc.addIceCandidate(new RTCIceCandidate(signal.candidate));
      }
    } catch {
      // ignore out-of-order ICE candidates
    }
  }

  private setupSpatialAudioForPeer(runtime: PeerRuntime, stream: MediaStream) {
    // Hidden <audio> element ensures Chrome & iPhone Safari activate the WebRTC audio track cleanly
    if (!runtime.audioEl) {
      const el = document.createElement('audio');
      el.autoplay = true;
      el.setAttribute('playsinline', 'true');
      el.muted = true; // Web Audio graph handles spatialized output so there's zero double echo!
      el.srcObject = stream;
      el.play().catch(() => {});
      runtime.audioEl = el;
    }

    if (!this.audioCtx) return;
    if (this.audioCtx.state === 'suspended') {
      void this.audioCtx.resume();
    }

    try {
      const source = this.audioCtx.createMediaStreamSource(stream);
      const analyser = this.audioCtx.createAnalyser();
      analyser.fftSize = 256;

      const gain = this.audioCtx.createGain();
      gain.gain.value = 0.85;

      const panner = this.audioCtx.createPanner();
      panner.panningModel = 'HRTF';
      panner.distanceModel = 'linear';
      panner.refDistance = PROXIMITY_FULL_VOLUME_DIST;
      panner.maxDistance = PROXIMITY_SILENT_DIST;
      panner.rolloffFactor = 1.0;

      source.connect(analyser);
      analyser.connect(gain);
      gain.connect(panner);
      panner.connect(this.audioCtx.destination);

      runtime.sourceNode = source;
      runtime.analyser = analyser;
      runtime.gainNode = gain;
      runtime.pannerNode = panner;
    } catch {
      // Fallback: unmute HTML audio element directly if Web Audio PannerNode fails
      if (runtime.audioEl) runtime.audioEl.muted = false;
    }
  }

  private closePeer(uid: string) {
    const p = this.peers.get(uid);
    if (!p) return;
    try {
      p.sourceNode?.disconnect();
      p.gainNode?.disconnect();
      p.pannerNode?.disconnect();
      if (p.audioEl) {
        p.audioEl.pause();
        p.audioEl.srcObject = null;
      }
      p.pc.close();
    } catch {
      // ignore cleanup errors
    }
    this.peers.delete(uid);
  }

  private tickAudioAndSpatial() {
    // 1. Update Web Audio listener 3D position & forward facing direction
    if (this.audioCtx && this.audioCtx.listener) {
      const L = this.audioCtx.listener;
      const now = this.audioCtx.currentTime;
      const fx = Math.sin(this.myPos.rotY);
      const fz = Math.cos(this.myPos.rotY);
      if (L.positionX) {
        L.positionX.setTargetAtTime(this.myPos.x, now, 0.05);
        L.positionY.setTargetAtTime(this.myPos.y + 1.6, now, 0.05);
        L.positionZ.setTargetAtTime(this.myPos.z, now, 0.05);
        L.forwardX.setTargetAtTime(fx, now, 0.05);
        L.forwardY.setTargetAtTime(0, now, 0.05);
        L.forwardZ.setTargetAtTime(fz, now, 0.05);
        L.upX.setTargetAtTime(0, now, 0.05);
        L.upY.setTargetAtTime(1, now, 0.05);
        L.upZ.setTargetAtTime(0, now, 0.05);
      }
    }

    // 2. Local mic RMS voice activity detection
    if (this.localAnalyser && this.voiceOptIn) {
      const enabled =
        this.voiceMode === 'open_mic' || (this.voiceMode === 'push_to_talk' && this.pttPressed);
      if (enabled) {
        const data = new Uint8Array(this.localAnalyser.frequencyBinCount);
        this.localAnalyser.getByteTimeDomainData(data);
        let sumSq = 0;
        for (let i = 0; i < data.length; i++) {
          const v = (data[i] - 128) / 128;
          sumSq += v * v;
        }
        const rms = Math.sqrt(sumSq / data.length);
        const speakingNow = rms > 0.028;
        this.localSpeaking = speakingNow;
        this.callbacks.onLocalSpeakingChange(speakingNow, Math.min(1, rms * 6));
      } else {
        this.localSpeaking = false;
        this.callbacks.onLocalSpeakingChange(false, 0);
      }
    }

    // 3. Update spatial position, distance attenuation & remote speaking indicators
    let peerStateChanged = false;
    for (const peer of this.peers.values()) {
      const remote = this.remotePlayers.get(peer.uid);
      const dist = remote ? Math.hypot(remote.x - this.myPos.x, remote.z - this.myPos.z) : 0;

      if (peer.pannerNode && this.audioCtx && remote) {
        const now = this.audioCtx.currentTime;
        if (this.voiceScope === 'proximity') {
          peer.pannerNode.positionX.setTargetAtTime(remote.x, now, 0.06);
          peer.pannerNode.positionY.setTargetAtTime(remote.y + 1.6, now, 0.06);
          peer.pannerNode.positionZ.setTargetAtTime(remote.z, now, 0.06);
        } else {
          // Crew / private call: center clearly at listener position regardless of distance!
          peer.pannerNode.positionX.setTargetAtTime(this.myPos.x, now, 0.06);
          peer.pannerNode.positionY.setTargetAtTime(this.myPos.y + 1.6, now, 0.06);
          peer.pannerNode.positionZ.setTargetAtTime(this.myPos.z, now, 0.06);
        }
      }

      if (peer.gainNode && this.audioCtx) {
        let spatialFactor = 1.0;
        if (this.voiceScope === 'proximity') {
          if (dist >= PROXIMITY_SILENT_DIST) spatialFactor = 0;
          else if (dist > PROXIMITY_FULL_VOLUME_DIST) {
            spatialFactor =
              1 - (dist - PROXIMITY_FULL_VOLUME_DIST) / (PROXIMITY_SILENT_DIST - PROXIMITY_FULL_VOLUME_DIST);
          }
        }
        const targetGain = peer.mutedByMe || this.blockedUids.has(peer.uid) ? 0 : peer.volume * spatialFactor;
        peer.gainNode.gain.setTargetAtTime(targetGain, this.audioCtx.currentTime, 0.06);
      }

      if (peer.analyser) {
        const buf = new Uint8Array(peer.analyser.frequencyBinCount);
        peer.analyser.getByteTimeDomainData(buf);
        let sq = 0;
        for (let i = 0; i < buf.length; i++) {
          const v = (buf[i] - 128) / 128;
          sq += v * v;
        }
        const rms = Math.sqrt(sq / buf.length);
        const wasSpeaking = peer.speaking;
        peer.speaking = rms > 0.025 && !peer.mutedByMe;
        peer.audioLevel = Math.min(1, rms * 6);
        if (wasSpeaking !== peer.speaking) peerStateChanged = true;
      }
    }

    // Reap stale remote players that stopped sending updates (>22s) so ghost avatars never linger!
    const nowMs = Date.now();
    let prunedStale = false;
    for (const [uid, rp] of Array.from(this.remotePlayers.entries())) {
      if (uid === this.myUid || nowMs - (rp.lastSeenMs || 0) > 22_000) {
        this.remotePlayers.delete(uid);
        this.closePeer(uid);
        prunedStale = true;
      }
    }
    if (prunedStale) {
      this.emitPlayers();
      peerStateChanged = true;
    }

    if (peerStateChanged) {
      this.emitVoicePeers();
    }
  }

  private emitPlayers() {
    const visible = Array.from(this.remotePlayers.values()).filter(
      (p) => p.uid && p.uid.trim() !== this.myUid && !this.blockedUids.has(p.uid)
    );
    this.callbacks.onPlayersChange(visible);
  }

  private emitVoicePeers() {
    const list: VoicePeerState[] = [];
    for (const peer of this.peers.values()) {
      const remote = this.remotePlayers.get(peer.uid);
      const dist = remote ? Math.hypot(remote.x - this.myPos.x, remote.z - this.myPos.z) : 0;
      list.push({
        uid: peer.uid,
        displayName: remote?.displayName || this.activeCallPartner?.name || 'Player',
        handle: remote?.handle || 'player',
        connectionState: peer.pc.connectionState || 'connecting',
        speaking: peer.speaking || Boolean(remote?.speaking),
        distance: Number(dist.toFixed(1)),
        volume: peer.volume,
        mutedByMe: peer.mutedByMe,
        audioLevel: peer.audioLevel,
      });
    }
    this.callbacks.onVoicePeersChange(list);
  }

  public destroy() {
    this.destroyed = true;
    if (this.reconnectTimer) window.clearTimeout(this.reconnectTimer);
    if (this.meterInterval) window.clearInterval(this.meterInterval);
    this.disableVoice();
    this.ws?.close();
    this.ws = null;
    if (this.audioCtx) {
      void this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
    }
  }
}
