import React, { useEffect, useRef, useState } from 'react';
import {
  Download,
  Headphones,
  Mic,
  Pause,
  Play,
  Redo2,
  Scissors,
  Send,
  Square,
  Trash2,
  Undo2,
  Upload,
  Volume2,
  VolumeX,
  Activity,
} from 'lucide-react';
import {
  DawTrackItem,
  MicHardwareProfileId,
  MusicalKey,
  MusicalScale,
  MUSICAL_KEYS,
  VocalFxSettings,
} from './types';
import { cloneFxDefaults, MIC_HARDWARE_PROFILES } from './constants';
import {
  CloutStudioAudioEngine,
  extractWaveformPeaks,
  frequencyToNoteInfo,
} from './audioEngine';
import { WaveformCanvas } from './WaveformCanvas';

interface MultitrackStudioProps {
  bpm: number;
  musicalKey: MusicalKey;
  musicalScale: MusicalScale;
  onChangeBpm: (bpm: number) => void;
  onChangeKey: (k: MusicalKey, s: MusicalScale) => void;
  onSendToAiCreator: (payload: { vocalBlob?: Blob; beatBlob?: Blob; vocalName?: string; beatName?: string }) => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

function makeInitialTracks(): DawTrackItem[] {
  return [
    {
      id: 'trk_inst',
      name: 'Instrumental / Beat',
      role: 'instrumental',
      color: '#f5c542',
      volume: 0.85,
      pan: 0,
      muted: false,
      solo: false,
      trimStartSec: 0,
      trimEndSec: 0,
      durationSec: 0,
      waveform: [],
    },
    {
      id: 'trk_lead',
      name: 'Lead Vocal',
      role: 'lead_vocal',
      color: '#00e5ff',
      volume: 1.0,
      pan: 0,
      muted: false,
      solo: false,
      trimStartSec: 0,
      trimEndSec: 0,
      durationSec: 0,
      waveform: [],
    },
    {
      id: 'trk_adlib',
      name: 'Ad-Libs',
      role: 'adlib',
      color: '#a855f7',
      volume: 0.78,
      pan: -0.25,
      muted: false,
      solo: false,
      trimStartSec: 0,
      trimEndSec: 0,
      durationSec: 0,
      waveform: [],
    },
    {
      id: 'trk_harmony',
      name: 'Harmonies / Doubles',
      role: 'harmony',
      color: '#ec4899',
      volume: 0.72,
      pan: 0.25,
      muted: false,
      solo: false,
      trimStartSec: 0,
      trimEndSec: 0,
      durationSec: 0,
      waveform: [],
    },
  ];
}

export const MultitrackStudio: React.FC<MultitrackStudioProps> = ({
  bpm,
  musicalKey,
  musicalScale,
  onChangeBpm,
  onChangeKey,
  onSendToAiCreator,
  onNotify,
}) => {
  const [tracks, setTracks] = useState<DawTrackItem[]>(makeInitialTracks);
  const [undoStack, setUndoStack] = useState<DawTrackItem[][]>([]);
  const [redoStack, setRedoStack] = useState<DawTrackItem[][]>([]);
  const [armedTrackId, setArmedTrackId] = useState<string>('trk_lead');

  const [hardwareProfile, setHardwareProfile] = useState<MicHardwareProfileId>('iphone_mic');
  const [monitorEnabled, setMonitorEnabled] = useState(false);
  const [monitorVolume, setMonitorVolume] = useState(0.75);
  const [latencyMs, setLatencyMs] = useState(MIC_HARDWARE_PROFILES.iphone_mic.recommendedLatencyCompMs);
  const [metronomeOn, setMetronomeOn] = useState(false);
  const [metroBeat, setMetroBeat] = useState(-1);
  const [fx] = useState<VocalFxSettings>(() => cloneFxDefaults('clean_studio'));

  const [isRecording, setIsRecording] = useState(false);
  const [isRecPaused, setIsRecPaused] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playProgress, setPlayProgress] = useState(0);
  const [micLevel, setMicLevel] = useState(0);
  const [liveNote, setLiveNote] = useState<string>('—');
  const [mixingDown, setMixingDown] = useState(false);

  const engineRef = useRef<CloutStudioAudioEngine | null>(null);
  const activePlaySourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const playAnimRef = useRef<number>(0);

  useEffect(() => {
    const eng = new CloutStudioAudioEngine({
      onMeter: (rms, _peak, pitchHz) => {
        setMicLevel(Math.min(1, rms * 5.2));
        const info = frequencyToNoteInfo(pitchHz);
        setLiveNote(info ? `${info.label} (${info.cents >= 0 ? '+' : ''}${info.cents}c)` : '—');
      },
      onError: (msg) => onNotify(msg, true),
    });
    engineRef.current = eng;
    return () => {
      stopPlayback();
      eng.destroy();
      engineRef.current = null;
    };
  }, []);

  useEffect(() => {
    engineRef.current?.setMonitoring(monitorEnabled, monitorVolume, latencyMs);
  }, [monitorEnabled, monitorVolume, latencyMs]);

  useEffect(() => {
    if (metronomeOn) {
      engineRef.current?.startMetronome(bpm, (b) => setMetroBeat(b));
    } else {
      engineRef.current?.stopMetronome();
      setMetroBeat(-1);
    }
  }, [metronomeOn, bpm]);

  const commitTracks = (updater: (prev: DawTrackItem[]) => DawTrackItem[]) => {
    setTracks((prev) => {
      const next = updater(prev);
      setUndoStack((u) => [...u.slice(-19), prev]);
      setRedoStack([]);
      return next;
    });
  };

  const handleUndo = () => {
    if (undoStack.length === 0) return;
    const prevState = undoStack[undoStack.length - 1];
    setUndoStack((u) => u.slice(0, -1));
    setRedoStack((r) => [...r, tracks]);
    setTracks(prevState);
  };

  const handleRedo = () => {
    if (redoStack.length === 0) return;
    const nextState = redoStack[redoStack.length - 1];
    setRedoStack((r) => r.slice(0, -1));
    setUndoStack((u) => [...u, tracks]);
    setTracks(nextState);
  };

  const stopPlayback = () => {
    for (const s of activePlaySourcesRef.current) {
      try {
        s.stop();
      } catch {
        // ignore
      }
    }
    activePlaySourcesRef.current = [];
    if (playAnimRef.current) {
      window.cancelAnimationFrame(playAnimRef.current);
      playAnimRef.current = 0;
    }
    setIsPlaying(false);
    setPlayProgress(0);
  };

  const startPlayback = () => {
    stopPlayback();
    const eng = engineRef.current;
    if (!eng) return;
    const ctx = eng.getAudioContext();
    const anySolo = tracks.some((t) => t.solo && t.audioBuffer);
    const audible = tracks.filter((t) => t.audioBuffer && (anySolo ? t.solo : !t.muted));
    if (audible.length === 0) {
      onNotify('Record a vocal or import a beat first to play back.', true);
      return;
    }

    let maxDur = 0;
    const now = ctx.currentTime + 0.04;
    const sources: AudioBufferSourceNode[] = [];

    for (const t of audible) {
      const start = Math.max(0, t.trimStartSec);
      const end = t.trimEndSec > start ? Math.min(t.audioBuffer!.duration, t.trimEndSec) : t.audioBuffer!.duration;
      const dur = Math.max(0.1, end - start);
      if (dur > maxDur) maxDur = dur;

      const src = ctx.createBufferSource();
      src.buffer = t.audioBuffer!;
      const gain = ctx.createGain();
      gain.gain.value = t.volume;
      if (typeof ctx.createStereoPanner === 'function') {
        const panner = ctx.createStereoPanner();
        panner.pan.value = t.pan;
        src.connect(gain);
        gain.connect(panner);
        panner.connect(ctx.destination);
      } else {
        src.connect(gain);
        gain.connect(ctx.destination);
      }
      src.start(now, start, dur);
      sources.push(src);
    }

    activePlaySourcesRef.current = sources;
    setIsPlaying(true);

    const startedMs = performance.now();
    const tick = () => {
      const elapsedSec = (performance.now() - startedMs) / 1000;
      const ratio = Math.min(1, elapsedSec / Math.max(0.1, maxDur));
      setPlayProgress(ratio);
      if (ratio >= 1) {
        stopPlayback();
      } else {
        playAnimRef.current = window.requestAnimationFrame(tick);
      }
    };
    playAnimRef.current = window.requestAnimationFrame(tick);
  };

  const handleStartRecord = async () => {
    const eng = engineRef.current;
    if (!eng) return;
    const ok = await eng.initMicrophone(hardwareProfile, fx, monitorEnabled, monitorVolume, latencyMs);
    if (!ok) return;

    // Play existing unmuted tracks (like the beat!) while overdubbing vocals
    const hasBacking = tracks.some((t) => t.id !== armedTrackId && t.audioBuffer && !t.muted);
    if (hasBacking) {
      startPlayback();
    }

    eng.startRecording();
    setIsRecording(true);
    setIsRecPaused(false);
    const targetName = tracks.find((t) => t.id === armedTrackId)?.name || 'Track';
    onNotify(`Recording live onto "${targetName}"...`);
  };

  const handleTogglePauseRecord = () => {
    if (!isRecording) return;
    if (isRecPaused) {
      engineRef.current?.resumeRecording();
      setIsRecPaused(false);
    } else {
      engineRef.current?.pauseRecording();
      setIsRecPaused(true);
    }
  };

  const handleStopRecord = async () => {
    if (!isRecording) return;
    stopPlayback();
    try {
      const result = await engineRef.current!.stopRecording();
      setIsRecording(false);
      setIsRecPaused(false);
      engineRef.current?.stopMicrophone();

      const objectUrl = URL.createObjectURL(result.blob);
      commitTracks((prev) =>
        prev.map((t) =>
          t.id === armedTrackId
            ? {
                ...t,
                audioBlob: result.blob,
                audioBuffer: result.buffer || undefined,
                objectUrl,
                durationSec: Number(result.durationSec.toFixed(2)),
                trimStartSec: 0,
                trimEndSec: Number(result.durationSec.toFixed(2)),
                waveform: result.waveform,
              }
            : t
        )
      );
      onNotify(`Captured ${result.durationSec.toFixed(1)}s take cleanly!`);
    } catch (err) {
      setIsRecording(false);
      setIsRecPaused(false);
      onNotify(err instanceof Error ? err.message : 'Recording failed.', true);
    }
  };

  const handleImportFile = async (trackId: string, file: File | null) => {
    if (!file || !engineRef.current) return;
    try {
      const buffer = await engineRef.current.decodeAudioBlob(file);
      const waveform = extractWaveformPeaks(buffer, 96);
      const objectUrl = URL.createObjectURL(file);
      commitTracks((prev) =>
        prev.map((t) =>
          t.id === trackId
            ? {
                ...t,
                audioBlob: file,
                audioBuffer: buffer,
                objectUrl,
                durationSec: Number(buffer.duration.toFixed(2)),
                trimStartSec: 0,
                trimEndSec: Number(buffer.duration.toFixed(2)),
                waveform,
              }
            : t
        )
      );
      onNotify(`Imported "${file.name}" (${buffer.duration.toFixed(1)}s)`);
    } catch {
      onNotify('Could not decode audio file. Please upload MP3, WAV, M4A, or WebM.', true);
    }
  };

  const handleExportWavMixdown = async () => {
    if (!engineRef.current) return;
    setMixingDown(true);
    try {
      const { blob, durationSec } = await engineRef.current.renderMultitrackMixdown(tracks);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `clout-records-daw-mixdown-${Date.now()}.wav`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 5000);
      onNotify(`Exported ${durationSec.toFixed(1)}s 44.1kHz stereo WAV mixdown!`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Mixdown export failed.', true);
    } finally {
      setMixingDown(false);
    }
  };

  const handleSendTracksToCreator = async () => {
    if (!engineRef.current) return;
    const vocalTracks = tracks.filter((t) => t.role !== 'instrumental' && t.audioBuffer && !t.muted);
    const instTrack = tracks.find((t) => t.role === 'instrumental' && t.audioBlob);

    if (vocalTracks.length === 0) {
      onNotify('Record or import at least one vocal track before sending to the AI Song Creator.', true);
      return;
    }

    try {
      // Bounce vocal tracks (Lead + Ad-Lib + Harmony) together into a crisp single vocal stem WAV!
      const { blob: vocalStemBlob } = await engineRef.current.renderMultitrackMixdown(vocalTracks);
      onSendToAiCreator({
        vocalBlob: vocalStemBlob,
        vocalName: `DAW Vocal Mix (${vocalTracks.length} track${vocalTracks.length > 1 ? 's' : ''})`,
        beatBlob: instTrack?.audioBlob,
        beatName: instTrack?.audioBlob ? 'Imported DAW Beat' : undefined,
      });
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not bounce vocal tracks.', true);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Transport, BPM/Key, Metronome & Undo/Redo Bar */}
      <div className="cq-card" style={{ padding: 14 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            {!isRecording ? (
              <button type="button" className="btn-danger" style={{ padding: '9px 14px' }} onClick={() => void handleStartRecord()}>
                <Mic size={15} /> Record Armed Track
              </button>
            ) : (
              <>
                <button type="button" className="btn-gold" style={{ padding: '9px 14px' }} onClick={handleTogglePauseRecord}>
                  <Pause size={15} /> {isRecPaused ? 'Resume' : 'Pause'}
                </button>
                <button type="button" className="btn-danger" style={{ padding: '9px 14px' }} onClick={() => void handleStopRecord()}>
                  <Square size={15} /> Stop &amp; Save Take
                </button>
              </>
            )}

            {!isPlaying ? (
              <button type="button" className="btn-glow" style={{ padding: '9px 14px' }} onClick={startPlayback}>
                <Play size={15} /> Play All
              </button>
            ) : (
              <button type="button" className="btn-ghost" style={{ padding: '9px 14px' }} onClick={stopPlayback}>
                <Square size={15} /> Stop
              </button>
            )}

            <button
              type="button"
              className="btn-ghost"
              style={{ padding: '8px 10px' }}
              disabled={undoStack.length === 0}
              title="Undo"
              onClick={handleUndo}
            >
              <Undo2 size={15} />
            </button>
            <button
              type="button"
              className="btn-ghost"
              style={{ padding: '8px 10px' }}
              disabled={redoStack.length === 0}
              title="Redo"
              onClick={handleRedo}
            >
              <Redo2 size={15} />
            </button>
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <label style={{ fontSize: '0.76rem', color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: 5 }}>
              BPM
              <input
                type="number"
                min={60}
                max={200}
                value={bpm}
                onChange={(e) => onChangeBpm(Math.max(60, Math.min(200, Number(e.target.value) || 128)))}
                className="cq-input"
                style={{ width: 68, padding: '5px 8px', fontSize: '0.8rem' }}
              />
            </label>

            <select
              className="cq-select"
              style={{ width: 72, padding: '5px 8px', fontSize: '0.8rem' }}
              value={musicalKey}
              onChange={(e) => onChangeKey(e.target.value as MusicalKey, musicalScale)}
            >
              {MUSICAL_KEYS.map((k) => (
                <option key={k} value={k}>{k}</option>
              ))}
            </select>

            <select
              className="cq-select"
              style={{ width: 90, padding: '5px 8px', fontSize: '0.8rem' }}
              value={musicalScale}
              onChange={(e) => onChangeKey(musicalKey, e.target.value as MusicalScale)}
            >
              <option value="minor">Minor</option>
              <option value="major">Major</option>
            </select>

            <button
              type="button"
              className={metronomeOn ? 'btn-gold' : 'btn-ghost'}
              style={{ padding: '6px 11px', fontSize: '0.76rem' }}
              onClick={() => setMetronomeOn((v) => !v)}
            >
              <Activity size={14} /> Metronome {metronomeOn ? `(${metroBeat + 1}/4)` : 'Off'}
            </button>
          </div>
        </div>

        {/* Vocal Monitoring, Hardware Mic Profile & Latency Compensation Strip */}
        <div
          style={{
            marginTop: 12,
            paddingTop: 12,
            borderTop: '1px solid rgba(255,255,255,0.08)',
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
            gap: 10,
            alignItems: 'center',
          }}
        >
          <div>
            <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)', marginBottom: 4 }}>
              Hardware Microphone Optimization
            </div>
            <select
              className="cq-select"
              style={{ fontSize: '0.78rem', padding: '6px 9px' }}
              value={hardwareProfile}
              onChange={(e) => {
                const id = e.target.value as MicHardwareProfileId;
                setHardwareProfile(id);
                setLatencyMs(MIC_HARDWARE_PROFILES[id].recommendedLatencyCompMs);
              }}
            >
              {Object.values(MIC_HARDWARE_PROFILES).map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </div>

          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.72rem', color: 'var(--text-secondary)', marginBottom: 4 }}>
              <span>Vocal Monitoring</span>
              <button
                type="button"
                className={monitorEnabled ? 'cq-pill blue' : 'cq-pill muted'}
                style={{ fontSize: '0.66rem', cursor: 'pointer' }}
                onClick={() => setMonitorEnabled((v) => !v)}
              >
                <Headphones size={11} /> {monitorEnabled ? 'Live Monitor ON' : 'Monitor OFF'}
              </button>
            </div>
            <input
              type="range"
              min={0}
              max={1.2}
              step={0.05}
              value={monitorVolume}
              onChange={(e) => setMonitorVolume(Number(e.target.value))}
              style={{ width: '100%', accentColor: '#00e5ff' }}
            />
          </div>

          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.72rem', color: 'var(--text-secondary)', marginBottom: 4 }}>
              <span>Monitoring Latency Trim</span>
              <span style={{ color: 'var(--gold-400)', fontWeight: 700 }}>{latencyMs} ms</span>
            </div>
            <input
              type="range"
              min={0}
              max={200}
              step={2}
              value={latencyMs}
              onChange={(e) => setLatencyMs(Number(e.target.value))}
              style={{ width: '100%', accentColor: '#f5c542' }}
            />
          </div>

          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.72rem', color: 'var(--text-secondary)', marginBottom: 4 }}>
              <span>AudioWorklet Input &amp; Pitch</span>
              <span style={{ color: '#00e5ff', fontWeight: 700 }}>{liveNote}</span>
            </div>
            <div style={{ height: 10, borderRadius: 999, background: 'rgba(255,255,255,0.08)', overflow: 'hidden' }}>
              <div
                style={{
                  width: `${Math.round(micLevel * 100)}%`,
                  height: '100%',
                  background: 'linear-gradient(90deg, #22c55e, #00e5ff, #f5c542)',
                  transition: 'width 0.06s linear',
                }}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Multitrack Lanes (Instrumental, Lead Vocal, Ad-Lib, Harmony) */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {tracks.map((track) => {
          const isArmed = armedTrackId === track.id;
          return (
            <div
              key={track.id}
              className="cq-card"
              style={{
                padding: 13,
                borderColor: isArmed ? track.color : 'rgba(255,255,255,0.1)',
                boxShadow: isArmed ? `0 0 18px ${track.color}28` : undefined,
              }}
            >
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <span
                    style={{
                      width: 10,
                      height: 10,
                      borderRadius: '50%',
                      background: track.color,
                      boxShadow: `0 0 10px ${track.color}`,
                    }}
                  />
                  <strong style={{ fontSize: '0.9rem' }}>{track.name}</strong>
                  {track.durationSec > 0 && (
                    <span className="cq-pill muted" style={{ fontSize: '0.68rem' }}>
                      {track.durationSec.toFixed(1)}s
                    </span>
                  )}
                  {track.role !== 'instrumental' && (
                    <button
                      type="button"
                      className={isArmed ? 'btn-danger' : 'btn-ghost'}
                      style={{ padding: '4px 9px', fontSize: '0.72rem' }}
                      onClick={() => setArmedTrackId(track.id)}
                    >
                      <Mic size={12} /> {isArmed ? 'Armed for Rec' : 'Arm Track'}
                    </button>
                  )}
                </div>

                <div style={{ display: 'flex', gap: 7, alignItems: 'center', flexWrap: 'wrap' }}>
                  <label
                    className="btn-ghost"
                    style={{ padding: '5px 10px', fontSize: '0.74rem', cursor: 'pointer' }}
                  >
                    <Upload size={12} /> {track.role === 'instrumental' ? 'Import Beat' : 'Import Audio'}
                    <input
                      type="file"
                      accept="audio/*,.wav,.mp3,.m4a,.aac,.ogg,.flac,.webm,audio/wav,audio/x-wav,audio/mpeg,audio/mp4"
                      style={{ display: 'none' }}
                      onChange={(e) => {
                        void handleImportFile(track.id, e.target.files?.[0] || null);
                        e.currentTarget.value = '';
                      }}
                    />
                  </label>

                  <button
                    type="button"
                    className={track.muted ? 'btn-danger' : 'btn-ghost'}
                    style={{ padding: '5px 8px', fontSize: '0.72rem' }}
                    onClick={() =>
                      commitTracks((prev) => prev.map((t) => (t.id === track.id ? { ...t, muted: !t.muted } : t)))
                    }
                  >
                    {track.muted ? <VolumeX size={13} /> : <Volume2 size={13} />} M
                  </button>

                  <button
                    type="button"
                    className={track.solo ? 'btn-gold' : 'btn-ghost'}
                    style={{ padding: '5px 8px', fontSize: '0.72rem' }}
                    onClick={() =>
                      commitTracks((prev) => prev.map((t) => (t.id === track.id ? { ...t, solo: !t.solo } : t)))
                    }
                  >
                    S
                  </button>

                  <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: '0.72rem', color: 'var(--text-secondary)' }}>
                    Vol
                    <input
                      type="range"
                      min={0}
                      max={1.4}
                      step={0.05}
                      value={track.volume}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        setTracks((prev) => prev.map((t) => (t.id === track.id ? { ...t, volume: val } : t)));
                      }}
                      style={{ width: 72, accentColor: track.color }}
                    />
                  </label>

                  {track.audioBlob && (
                    <button
                      type="button"
                      className="btn-ghost"
                      style={{ padding: '5px 8px', fontSize: '0.72rem' }}
                      title="Clear track audio"
                      onClick={() =>
                        commitTracks((prev) =>
                          prev.map((t) =>
                            t.id === track.id
                              ? { ...t, audioBlob: undefined, audioBuffer: undefined, objectUrl: undefined, durationSec: 0, trimStartSec: 0, trimEndSec: 0, waveform: [] }
                              : t
                          )
                        )
                      }
                    >
                      <Trash2 size={13} color="#ff4d6d" />
                    </button>
                  )}
                </div>
              </div>

              {/* Visible Audio Waveform */}
              {track.waveform.length > 0 ? (
                <>
                  <WaveformCanvas peaks={track.waveform} progress={isPlaying ? playProgress : 0} accentHex={track.color} height={52} />
                  {/* Audio Trimming Controls */}
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14, alignItems: 'center', marginTop: 8, fontSize: '0.74rem', color: 'var(--text-secondary)' }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: track.color, fontWeight: 700 }}>
                      <Scissors size={12} /> Trim Region
                    </span>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      Start: {track.trimStartSec.toFixed(1)}s
                      <input
                        type="range"
                        min={0}
                        max={Math.max(0.2, track.durationSec - 0.2)}
                        step={0.1}
                        value={track.trimStartSec}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          setTracks((prev) =>
                            prev.map((t) => (t.id === track.id ? { ...t, trimStartSec: Math.min(v, Math.max(0, (t.trimEndSec || t.durationSec) - 0.2)) } : t))
                          );
                        }}
                        style={{ width: 95, accentColor: track.color }}
                      />
                    </label>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      End: {(track.trimEndSec || track.durationSec).toFixed(1)}s
                      <input
                        type="range"
                        min={0.2}
                        max={Math.max(0.2, track.durationSec)}
                        step={0.1}
                        value={track.trimEndSec || track.durationSec}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          setTracks((prev) =>
                            prev.map((t) => (t.id === track.id ? { ...t, trimEndSec: Math.max(v, t.trimStartSec + 0.2) } : t))
                          );
                        }}
                        style={{ width: 95, accentColor: track.color }}
                      />
                    </label>
                  </div>
                </>
              ) : (
                <div
                  style={{
                    height: 48,
                    borderRadius: 8,
                    border: '1px dashed rgba(255,255,255,0.14)',
                    display: 'grid',
                    placeItems: 'center',
                    fontSize: '0.76rem',
                    color: 'var(--text-muted)',
                  }}
                >
                  {track.role === 'instrumental'
                    ? 'Import a beat (MP3 / WAV / M4A) or let the AI Song Creator generate 3 custom instrumentals'
                    : 'Arm this track and tap "Record Armed Track", or import a vocal recording'}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* DAW Export & Send to AI Song Creator Actions */}
      <div className="cq-card" style={{ padding: 14, display: 'flex', flexWrap: 'wrap', gap: 10, justifyContent: 'space-between', alignItems: 'center' }}>
        <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
          Basic multitrack recording, trimming, mixing &amp; local WAV export are <strong>100% Free</strong>.
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className="btn-ghost" disabled={mixingDown} onClick={() => void handleExportWavMixdown()}>
            <Download size={15} /> {mixingDown ? 'Rendering WAV...' : 'Export Free WAV Mixdown'}
          </button>
          <button type="button" className="btn-gold" onClick={() => void handleSendTracksToCreator()}>
            <Send size={15} /> Send Vocals &amp; Beat to AI Song Creator
          </button>
        </div>
      </div>
    </div>
  );
};
