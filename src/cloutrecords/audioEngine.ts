import { MIC_HARDWARE_PROFILES } from './constants';
import { DawTrackItem, MicHardwareProfileId, MusicalKey, MusicalScale, VocalFxSettings } from './types';

const NOTE_NAMES: MusicalKey[] = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export function frequencyToNoteInfo(hz: number): { note: MusicalKey; octave: number; cents: number; label: string } | null {
  if (!Number.isFinite(hz) || hz < 55 || hz > 1400) return null;
  const midiFloat = 69 + 12 * Math.log2(hz / 440);
  const midiNearest = Math.round(midiFloat);
  const cents = Math.round((midiFloat - midiNearest) * 100);
  const note = NOTE_NAMES[((midiNearest % 12) + 12) % 12];
  const octave = Math.floor(midiNearest / 12) - 1;
  return { note, octave, cents, label: `${note}${octave}` };
}

export function extractWaveformPeaks(buffer: AudioBuffer, bars = 96): number[] {
  const ch = buffer.getChannelData(0);
  const len = ch.length;
  if (len === 0) return Array(bars).fill(0.05);
  const blockSize = Math.max(1, Math.floor(len / bars));
  const peaks: number[] = [];
  let maxPeak = 0.001;
  for (let i = 0; i < bars; i++) {
    const start = i * blockSize;
    const end = Math.min(len, start + blockSize);
    let peak = 0;
    const step = Math.max(1, Math.floor((end - start) / 120));
    for (let j = start; j < end; j += step) {
      const a = Math.abs(ch[j]);
      if (a > peak) peak = a;
    }
    if (peak > maxPeak) maxPeak = peak;
    peaks.push(peak);
  }
  return peaks.map((p) => Math.max(0.04, Math.min(1, Number((p / maxPeak).toFixed(3)))));
}

/**
 * Pure PCM 16-bit WAV encoder (works reliably on iPhone Safari, Android Chrome & Desktop)
 */
export function encodeAudioBufferToWavBlob(buffer: AudioBuffer): Blob {
  const numChannels = Math.min(2, Math.max(1, buffer.numberOfChannels));
  const sampleRate = buffer.sampleRate;
  const length = buffer.length;
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = length * blockAlign;
  const arrayBuffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(arrayBuffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  const channels: Float32Array[] = [];
  for (let c = 0; c < numChannels; c++) {
    channels.push(buffer.getChannelData(c));
  }

  let offset = 44;
  for (let i = 0; i < length; i++) {
    for (let c = 0; c < numChannels; c++) {
      const s = Math.max(-1, Math.min(1, channels[c][i]));
      view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      offset += 2;
    }
  }

  return new Blob([arrayBuffer], { type: 'audio/wav' });
}

export function encodeFloat32ChunksToWavBlob(chunks: Float32Array[], sampleRate: number): Blob {
  let totalLength = 0;
  for (const c of chunks) totalLength += c.length;
  const dataSize = totalLength * 2;
  const arrayBuffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(arrayBuffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (const chunk of chunks) {
    for (let i = 0; i < chunk.length; i++) {
      const s = Math.max(-1, Math.min(1, chunk[i]));
      view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      offset += 2;
    }
  }
  return new Blob([arrayBuffer], { type: 'audio/wav' });
}

export function pickSupportedRecorderMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'audio/mp4;codecs=mp4a.40.2', // iPhone Safari preferred
    'audio/mp4',
    'audio/webm;codecs=opus', // Android Chrome / Desktop preferred
    'audio/webm',
    'audio/ogg;codecs=opus',
  ];
  for (const mime of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(mime)) return mime;
    } catch {
      // continue
    }
  }
  return '';
}

function createStudioReverbImpulse(ctx: BaseAudioContext, seconds = 1.8, decay = 2.6): AudioBuffer {
  const rate = ctx.sampleRate;
  const length = Math.floor(rate * seconds);
  const impulse = ctx.createBuffer(2, length, rate);
  for (let ch = 0; ch < 2; ch++) {
    const data = impulse.getChannelData(ch);
    for (let i = 0; i < length; i++) {
      const t = i / length;
      const env = Math.pow(1 - t, decay);
      // Slight stereo decorrelation + early reflection shimmer
      const early = i < rate * 0.04 ? 1.25 : 1.0;
      data[i] = (Math.random() * 2 - 1) * env * early * 0.45;
    }
  }
  return impulse;
}

export interface StudioMonitorCallbacks {
  onMeter?: (rms: number, peak: number, pitchHz: number) => void;
  onError?: (msg: string) => void;
}

export class CloutStudioAudioEngine {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private monitorGainNode: GainNode | null = null;
  private latencyDelayNode: DelayNode | null = null;
  private eqLow: BiquadFilterNode | null = null;
  private eqMid: BiquadFilterNode | null = null;
  private eqHigh: BiquadFilterNode | null = null;
  private deEsser: BiquadFilterNode | null = null;
  private comp: DynamicsCompressorNode | null = null;
  private reverbSend: GainNode | null = null;
  private delaySend: GainNode | null = null;
  private dryGain: GainNode | null = null;

  private mediaRecorder: MediaRecorder | null = null;
  private recordedChunks: Blob[] = [];
  private pcmChunks: Float32Array[] = [];
  private workletLoaded = false;
  private isRecording = false;
  private isPaused = false;
  private recordStartedAt = 0;

  // Metronome scheduler
  private metroTimer: number | null = null;
  private metroBeat = 0;

  private callbacks: StudioMonitorCallbacks;

  constructor(callbacks: StudioMonitorCallbacks = {}) {
    this.callbacks = callbacks;
  }

  public getAudioContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx({ latencyHint: 'interactive' });
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  public async decodeAudioBlob(blob: Blob): Promise<AudioBuffer> {
    const ctx = this.getAudioContext();
    const arrayBuf = await blob.arrayBuffer();
    return ctx.decodeAudioData(arrayBuf.slice(0));
  }

  public async initMicrophone(
    hardwareProfileId: MicHardwareProfileId,
    fx: VocalFxSettings,
    monitorEnabled: boolean,
    monitorVolume: number,
    latencyMs: number
  ): Promise<boolean> {
    try {
      this.stopMicrophone();
      const profile = MIC_HARDWARE_PROFILES[hardwareProfileId];
      const ctx = this.getAudioContext();
      if (ctx.state === 'suspended') await ctx.resume();

      const constraints: MediaStreamConstraints = {
        audio: {
          echoCancellation: profile.echoCancellation,
          noiseSuppression: profile.noiseSuppression,
          autoGainControl: profile.autoGainControl,
          channelCount: 1,
          sampleRate: { ideal: 44100 },
        },
        video: false,
      };

      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      this.stream = stream;

      const source = ctx.createMediaStreamSource(stream);
      this.sourceNode = source;

      // Build studio Web Audio DSP chain
      const highpass = ctx.createBiquadFilter();
      highpass.type = 'highpass';
      highpass.frequency.value = 82;

      const eqLow = ctx.createBiquadFilter();
      eqLow.type = 'lowshelf';
      eqLow.frequency.value = 180;
      this.eqLow = eqLow;

      const eqMid = ctx.createBiquadFilter();
      eqMid.type = 'peaking';
      eqMid.frequency.value = 2600;
      eqMid.Q.value = 1.1;
      this.eqMid = eqMid;

      const eqHigh = ctx.createBiquadFilter();
      eqHigh.type = 'highshelf';
      eqHigh.frequency.value = 8500;
      this.eqHigh = eqHigh;

      const deEsser = ctx.createBiquadFilter();
      deEsser.type = 'peaking';
      deEsser.frequency.value = 6800;
      deEsser.Q.value = 3.2;
      this.deEsser = deEsser;

      const comp = ctx.createDynamicsCompressor();
      comp.attack.value = 0.008;
      comp.release.value = 0.14;
      this.comp = comp;

      const dryGain = ctx.createGain();
      this.dryGain = dryGain;

      const convolver = ctx.createConvolver();
      convolver.buffer = createStudioReverbImpulse(ctx, 1.7, 2.5);
      const reverbSend = ctx.createGain();
      this.reverbSend = reverbSend;

      const delayNode = ctx.createDelay(1.0);
      delayNode.delayTime.value = 0.24;
      const delayFeedback = ctx.createGain();
      delayFeedback.gain.value = 0.28;
      const delaySend = ctx.createGain();
      this.delaySend = delaySend;

      const latencyDelay = ctx.createDelay(0.5);
      latencyDelay.delayTime.value = Math.max(0, Math.min(0.25, latencyMs / 1000));
      this.latencyDelayNode = latencyDelay;

      const monitorGain = ctx.createGain();
      monitorGain.gain.value = monitorEnabled ? Math.max(0, Math.min(1.2, monitorVolume)) : 0;
      this.monitorGainNode = monitorGain;

      // Load real AudioWorkletProcessor if supported
      let headOut: AudioNode = source;
      if (ctx.audioWorklet) {
        try {
          if (!this.workletLoaded) {
            await ctx.audioWorklet.addModule('/worklets/vocal-processor.js');
            this.workletLoaded = true;
          }
          const worklet = new AudioWorkletNode(ctx, 'clout-vocal-processor');
          worklet.port.postMessage({
            inputGain: profile.inputGainTrim,
            gateThreshold: (fx.noiseReduction / 100) * 0.018,
            capturePcm: false,
          });
          worklet.port.onmessage = (ev) => {
            const msg = ev.data || {};
            if (msg.type === 'meter') {
              this.callbacks.onMeter?.(msg.rms || 0, msg.peak || 0, msg.pitchHz || 0);
            } else if (msg.type === 'pcm' && this.isRecording && !this.isPaused && msg.samples) {
              this.pcmChunks.push(new Float32Array(msg.samples));
            }
          };
          source.connect(worklet);
          headOut = worklet;
          this.workletNode = worklet;
        } catch {
          // Graceful fallback without AudioWorklet
        }
      }

      headOut.connect(highpass);
      highpass.connect(eqLow);
      eqLow.connect(eqMid);
      eqMid.connect(eqHigh);
      eqHigh.connect(deEsser);
      deEsser.connect(comp);

      comp.connect(dryGain);
      dryGain.connect(latencyDelay);

      comp.connect(reverbSend);
      reverbSend.connect(convolver);
      convolver.connect(latencyDelay);

      comp.connect(delaySend);
      delaySend.connect(delayNode);
      delayNode.connect(delayFeedback);
      delayFeedback.connect(delayNode);
      delayNode.connect(latencyDelay);

      latencyDelay.connect(monitorGain);
      monitorGain.connect(ctx.destination);

      this.updateLiveFx(fx);
      return true;
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Microphone access denied. Enable microphone permission in Safari/Chrome Settings.';
      this.callbacks.onError?.(msg);
      return false;
    }
  }

  public updateLiveFx(fx: VocalFxSettings) {
    if (this.eqLow) this.eqLow.gain.value = fx.eqLowDb;
    if (this.eqMid) this.eqMid.gain.value = fx.eqMidDb;
    if (this.eqHigh) this.eqHigh.gain.value = fx.eqHighDb;
    if (this.deEsser) this.deEsser.gain.value = -(fx.deEsser / 100) * 7.5;
    if (this.comp) {
      this.comp.threshold.value = -8 - (fx.compression / 100) * 24;
      this.comp.ratio.value = 1.5 + (fx.compression / 100) * 7;
    }
    if (this.dryGain) this.dryGain.gain.value = 0.92;
    if (this.reverbSend) this.reverbSend.gain.value = (fx.reverbMix / 100) * 0.52;
    if (this.delaySend) this.delaySend.gain.value = (fx.delayMix / 100) * 0.35;
    if (this.workletNode) {
      this.workletNode.port.postMessage({
        gateThreshold: (fx.noiseReduction / 100) * 0.018,
      });
    }
  }

  public setMonitoring(enabled: boolean, volume: number, latencyMs: number) {
    if (this.monitorGainNode) {
      this.monitorGainNode.gain.value = enabled ? Math.max(0, Math.min(1.2, volume)) : 0;
    }
    if (this.latencyDelayNode) {
      this.latencyDelayNode.delayTime.value = Math.max(0, Math.min(0.25, latencyMs / 1000));
    }
  }

  public startRecording(): boolean {
    if (!this.stream) return false;
    this.recordedChunks = [];
    this.pcmChunks = [];
    this.isRecording = true;
    this.isPaused = false;
    this.recordStartedAt = performance.now();

    if (this.workletNode) {
      this.workletNode.port.postMessage({ capturePcm: true });
    }

    if (typeof MediaRecorder !== 'undefined') {
      try {
        const mimeType = pickSupportedRecorderMimeType();
        const mr = mimeType
          ? new MediaRecorder(this.stream, { mimeType, audioBitsPerSecond: 128000 })
          : new MediaRecorder(this.stream);
        mr.ondataavailable = (e) => {
          if (e.data && e.data.size > 0) this.recordedChunks.push(e.data);
        };
        mr.start(250);
        this.mediaRecorder = mr;
      } catch {
        this.mediaRecorder = null;
      }
    }
    return true;
  }

  public pauseRecording() {
    if (!this.isRecording) return;
    this.isPaused = true;
    if (this.mediaRecorder && this.mediaRecorder.state === 'recording' && typeof this.mediaRecorder.pause === 'function') {
      try {
        this.mediaRecorder.pause();
      } catch {
        // ignore on Safari if unsupported
      }
    }
  }

  public resumeRecording() {
    if (!this.isRecording) return;
    this.isPaused = false;
    if (this.mediaRecorder && this.mediaRecorder.state === 'paused' && typeof this.mediaRecorder.resume === 'function') {
      try {
        this.mediaRecorder.resume();
      } catch {
        // ignore
      }
    }
  }

  public async stopRecording(): Promise<{ blob: Blob; durationSec: number; buffer: AudioBuffer | null; waveform: number[] }> {
    this.isRecording = false;
    this.isPaused = false;
    const elapsedSec = Math.max(0.2, (performance.now() - this.recordStartedAt) / 1000);

    if (this.workletNode) {
      this.workletNode.port.postMessage({ capturePcm: false });
    }

    let finalBlob: Blob | null = null;

    if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
      const mr = this.mediaRecorder;
      finalBlob = await new Promise<Blob | null>((resolve) => {
        mr.onstop = () => {
          if (this.recordedChunks.length > 0) {
            resolve(new Blob(this.recordedChunks, { type: mr.mimeType || 'audio/webm' }));
          } else {
            resolve(null);
          }
        };
        try {
          mr.stop();
        } catch {
          resolve(null);
        }
      });
    }
    this.mediaRecorder = null;

    // Prefer lossless AudioWorklet PCM WAV if captured cleanly (guarantees iPhone Safari & server FFmpeg compatibility!)
    if (this.pcmChunks.length > 0) {
      const sr = this.ctx?.sampleRate || 44100;
      const wavBlob = encodeFloat32ChunksToWavBlob(this.pcmChunks, sr);
      if (wavBlob.size > 1000) {
        finalBlob = wavBlob;
      }
    }

    if (!finalBlob || finalBlob.size < 100) {
      throw new Error('No audio was captured. Check microphone permission and speak into your mic.');
    }

    let buffer: AudioBuffer | null = null;
    let waveform: number[] = Array(72).fill(0.15);
    let durationSec = elapsedSec;
    try {
      buffer = await this.decodeAudioBlob(finalBlob);
      durationSec = buffer.duration || elapsedSec;
      waveform = extractWaveformPeaks(buffer, 96);
    } catch {
      // Keep raw blob even if browser decode fails (server FFmpeg decodes all container formats)
    }

    return { blob: finalBlob, durationSec, buffer, waveform };
  }

  public startMetronome(bpm: number, onBeat?: (beatIdx: number) => void) {
    this.stopMetronome();
    const ctx = this.getAudioContext();
    const safeBpm = Math.max(50, Math.min(220, bpm));
    const intervalMs = (60 / safeBpm) * 1000;
    this.metroBeat = 0;

    const triggerClick = () => {
      const now = ctx.currentTime;
      const isDownbeat = this.metroBeat % 4 === 0;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(isDownbeat ? 1280 : 880, now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(isDownbeat ? 0.24 : 0.14, now + 0.004);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.055);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.06);
      onBeat?.(this.metroBeat % 4);
      this.metroBeat++;
    };

    triggerClick();
    this.metroTimer = window.setInterval(triggerClick, intervalMs);
  }

  public stopMetronome() {
    if (this.metroTimer !== null) {
      window.clearInterval(this.metroTimer);
      this.metroTimer = null;
    }
  }

  /**
   * Renders all unmuted multitrack DAW tracks (Instrumental, Lead Vocal, Ad-Lib, Harmony)
   * with trim start/end, volume, pan, and studio mastering into a real 44.1 kHz stereo WAV Blob.
   */
  public async renderMultitrackMixdown(tracks: DawTrackItem[]): Promise<{ blob: Blob; buffer: AudioBuffer; durationSec: number }> {
    const anySolo = tracks.some((t) => t.solo && t.audioBuffer);
    const active = tracks.filter((t) => {
      if (!t.audioBuffer) return false;
      if (anySolo) return t.solo;
      return !t.muted;
    });
    if (active.length === 0) {
      throw new Error('Record or import at least one audible track before mixing down.');
    }

    let maxDuration = 1.0;
    for (const t of active) {
      const start = Math.max(0, t.trimStartSec || 0);
      const end = t.trimEndSec > start ? Math.min(t.audioBuffer!.duration, t.trimEndSec) : t.audioBuffer!.duration;
      const segDur = Math.max(0.2, end - start);
      if (segDur > maxDuration) maxDuration = segDur;
    }

    const sr = 44100;
    const offline = new OfflineAudioContext(2, Math.ceil(maxDuration * sr), sr);
    const masterComp = offline.createDynamicsCompressor();
    masterComp.threshold.value = -10;
    masterComp.ratio.value = 3.5;
    masterComp.connect(offline.destination);

    for (const t of active) {
      const src = offline.createBufferSource();
      src.buffer = t.audioBuffer!;
      const gain = offline.createGain();
      gain.gain.value = Math.max(0, Math.min(1.6, t.volume));

      const start = Math.max(0, t.trimStartSec || 0);
      const end = t.trimEndSec > start ? Math.min(t.audioBuffer!.duration, t.trimEndSec) : t.audioBuffer!.duration;
      const dur = Math.max(0.1, end - start);

      if (typeof offline.createStereoPanner === 'function') {
        const panner = offline.createStereoPanner();
        panner.pan.value = Math.max(-1, Math.min(1, t.pan || 0));
        src.connect(gain);
        gain.connect(panner);
        panner.connect(masterComp);
      } else {
        src.connect(gain);
        gain.connect(masterComp);
      }
      src.start(0, start, dur);
    }

    const rendered = await offline.startRendering();
    const blob = encodeAudioBufferToWavBlob(rendered);
    return { blob, buffer: rendered, durationSec: rendered.duration };
  }

  public stopMicrophone() {
    this.isRecording = false;
    this.isPaused = false;
    if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
      try {
        this.mediaRecorder.stop();
      } catch {
        // ignore
      }
    }
    this.mediaRecorder = null;
    if (this.workletNode) {
      try {
        this.workletNode.disconnect();
      } catch {
        // ignore
      }
      this.workletNode = null;
    }
    if (this.sourceNode) {
      try {
        this.sourceNode.disconnect();
      } catch {
        // ignore
      }
      this.sourceNode = null;
    }
    if (this.stream) {
      for (const track of this.stream.getTracks()) track.stop();
      this.stream = null;
    }
  }

  public destroy() {
    this.stopMetronome();
    this.stopMicrophone();
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}

export function buildScaleNoteSet(rootKey: MusicalKey, scale: MusicalScale): Set<MusicalKey> {
  const rootIdx = NOTE_NAMES.indexOf(rootKey);
  const intervals = scale === 'major' ? [0, 2, 4, 5, 7, 9, 11] : [0, 2, 3, 5, 7, 8, 10];
  return new Set(intervals.map((i) => NOTE_NAMES[(rootIdx + i) % 12]));
}
