import React, { useEffect, useRef, useState } from 'react';
import {
  Download,
  Globe,
  Lock,
  Pause,
  Play,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import { SongVersionArtifact } from './types';
import { WaveformCanvas } from './WaveformCanvas';

interface SongVersionCardProps {
  songTitle: string;
  version: SongVersionArtifact;
  isPublishedVersion: boolean;
  regenerating: boolean;
  onPlayStarted?: () => void;
  onRegenerate?: () => void;
  onPublishVersion?: () => void;
  onSavePrivate?: () => void;
}

export const SongVersionCard: React.FC<SongVersionCardProps> = ({
  songTitle,
  version,
  isPublishedVersion,
  regenerating,
  onPlayStarted,
  onRegenerate,
  onPublishVersion,
  onSavePrivate,
}) => {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [currentSec, setCurrentSec] = useState(0);
  const [activeStem, setActiveStem] = useState<'mix' | 'vocals' | 'instrumental'>('mix');

  const activeUrl =
    activeStem === 'vocals'
      ? version.vocalsMp3Url
      : activeStem === 'instrumental'
      ? version.instrumentalMp3Url
      : version.mixMp3Url;

  const [playError, setPlayError] = useState('');

  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    el.pause();
    el.load();
    setPlaying(false);
    setProgress(0);
    setCurrentSec(0);
    setPlayError('');
  }, [activeUrl]);

  const togglePlay = async () => {
    const el = audioRef.current;
    if (!el) return;
    if (el.paused) {
      setPlayError('');
      try {
        await el.play();
        setPlaying(true);
        onPlayStarted?.();
      } catch (err) {
        setPlaying(false);
        setPlayError(err instanceof Error ? err.message : 'Tap again to start playback.');
      }
    } else {
      el.pause();
      setPlaying(false);
    }
  };

  const handleSeek = (ratio: number) => {
    const el = audioRef.current;
    if (!el || !el.duration || !Number.isFinite(el.duration)) return;
    el.currentTime = ratio * el.duration;
    setProgress(ratio);
  };

  const accentHex =
    version.versionIndex === 1 ? '#00e5ff' : version.versionIndex === 2 ? '#a855f7' : '#f43f5e';

  const makeDownloadHref = (url: string) => {
    const sep = url.includes('?') ? '&' : '?';
    return `${url}${sep}download=1`;
  };

  const safeSlug = songTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'track';

  return (
    <div
      className="cq-card"
      style={{
        padding: 14,
        borderColor: isPublishedVersion ? '#22c55e' : `${accentHex}55`,
        display: 'flex',
        flexDirection: 'column',
        gap: 11,
      }}
    >
      {/* Cover Art + Metadata Header */}
      <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
        <img
          src={version.coverArtDataUrl}
          alt={`${songTitle} Version ${version.versionIndex} cover artwork`}
          style={{
            width: 82,
            height: 82,
            borderRadius: 12,
            objectFit: 'cover',
            flexShrink: 0,
            border: `1px solid ${accentHex}88`,
          }}
        />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginBottom: 4 }}>
            <span className="cq-pill" style={{ background: `${accentHex}22`, color: accentHex, border: `1px solid ${accentHex}66`, fontSize: '0.68rem' }}>
              Version {version.versionIndex} • {version.versionLabel}
            </span>
            {isPublishedVersion && (
              <span className="cq-pill" style={{ background: 'rgba(34,197,94,0.18)', color: '#22c55e', fontSize: '0.66rem' }}>
                <Globe size={11} /> Published
              </span>
            )}
          </div>
          <div style={{ fontWeight: 800, fontSize: '0.96rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {songTitle}
          </div>
          <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: 2 }}>
            {version.bpm} BPM • {version.musicalKey} {version.musicalScale} • {version.durationSec.toFixed(1)}s
          </div>
          <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', marginTop: 2 }}>
            {version.productionStyle}
          </div>
        </div>
      </div>

      {/* Applied Real AI Vocal & Mastering Telemetry Badges */}
      {version.dspSummary && (
        <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', fontSize: '0.66rem', color: 'var(--text-secondary)' }}>
          <span className="cq-pill muted" style={{ fontSize: '0.64rem', padding: '2px 7px' }}>
            AutoTune {version.dspSummary.autotuneIntensity}% • {version.dspSummary.retuneSpeedMs}ms
            {version.dspSummary.humanize != null ? ` • Hum ${version.dspSummary.humanize}%` : ''}
          </span>
          {version.dspSummary.presetApplied && (
            <span className="cq-pill muted" style={{ fontSize: '0.64rem', padding: '2px 7px' }}>
              Preset: {version.dspSummary.presetApplied}
            </span>
          )}
          <span className="cq-pill muted" style={{ fontSize: '0.64rem', padding: '2px 7px' }}>
            {version.dspSummary.reverbPreset.replace('_', ' ')} • {version.dspSummary.delayMs}
          </span>
          <span className="cq-pill muted" style={{ fontSize: '0.64rem', padding: '2px 7px' }}>
            48kHz 24-bit WAV • {version.dspSummary.targetMasterLufs} LUFS
          </span>
          {version.dspSummary.flowStyle && (
            <span className="cq-pill muted" style={{ fontSize: '0.64rem', padding: '2px 7px', color: accentHex }}>
              {version.dspSummary.flowStyle}
            </span>
          )}
        </div>
      )}

      {/* Stem Preview Switcher (Full Master vs Isolated Vocals vs Isolated Instrumental) */}
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', gap: 5 }}>
          {(['mix', 'vocals', 'instrumental'] as const).map((st) => (
            <button
              key={st}
              type="button"
              className={`cq-chip ${activeStem === st ? 'active' : ''}`}
              style={{ fontSize: '0.7rem', padding: '4px 9px' }}
              onClick={() => setActiveStem(st)}
            >
              {st === 'mix' ? 'Full Master' : st === 'vocals' ? 'Isolated Vocals' : 'Instrumental'}
            </button>
          ))}
        </div>
        <span style={{ fontSize: '0.68rem', color: 'var(--text-muted)' }}>
          <Sparkles size={11} style={{ verticalAlign: 'middle', marginRight: 3 }} />
          {version.providerEngine}
        </span>
      </div>

      {/* Interactive Waveform + Play/Pause */}
      <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
        <button
          type="button"
          className="btn-glow"
          style={{ width: 42, height: 42, padding: 0, borderRadius: '50%', flexShrink: 0 }}
          aria-label={playing ? 'Pause preview' : 'Play preview'}
          onClick={() => void togglePlay()}
        >
          {playing ? <Pause size={17} /> : <Play size={17} style={{ marginLeft: 2 }} />}
        </button>
        <div style={{ flex: 1, minWidth: 0 }}>
          <WaveformCanvas
            peaks={version.waveformPeaks}
            progress={progress}
            accentHex={accentHex}
            height={48}
            onSeek={handleSeek}
          />
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.68rem', color: 'var(--text-muted)', marginTop: 3 }}>
            <span>{currentSec.toFixed(1)}s</span>
            <span>{version.durationSec.toFixed(1)}s</span>
          </div>
        </div>
      </div>

      {playError && (
        <div style={{ fontSize: '0.72rem', color: '#ff4d6d' }}>{playError}</div>
      )}

      <audio
        ref={audioRef}
        src={activeUrl}
        preload="metadata"
        playsInline
        onTimeUpdate={(e) => {
          const el = e.currentTarget;
          setCurrentSec(el.currentTime || 0);
          if (el.duration && Number.isFinite(el.duration)) {
            setProgress(el.currentTime / el.duration);
          }
        }}
        onEnded={() => {
          setPlaying(false);
          setProgress(0);
          setCurrentSec(0);
        }}
      />

      {/* Download Links (320 kbps MP3, 24-bit WAV, Isolated Vocals, Isolated Instrumental — native anchors for iPhone Safari!) */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        <a
          href={makeDownloadHref(version.mixMp3Url)}
          download={`${safeSlug}-v${version.versionIndex}.mp3`}
          className="btn-gold"
          style={{ padding: '6px 10px', fontSize: '0.73rem', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 5 }}
        >
          <Download size={13} /> MP3 320k
        </a>
        <a
          href={makeDownloadHref(version.mixWavUrl)}
          download={`${safeSlug}-v${version.versionIndex}.wav`}
          className="btn-ghost"
          style={{ padding: '6px 10px', fontSize: '0.73rem', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 5 }}
        >
          <Download size={13} /> WAV 24-bit
        </a>
        {version.stemsSupported && (
          <>
            <a
              href={makeDownloadHref(version.vocalsWavUrl)}
              download={`${safeSlug}-v${version.versionIndex}-vocals.wav`}
              className="btn-ghost"
              style={{ padding: '6px 9px', fontSize: '0.72rem', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 5 }}
            >
              <Download size={12} /> Vocals Stem
            </a>
            <a
              href={makeDownloadHref(version.instrumentalWavUrl)}
              download={`${safeSlug}-v${version.versionIndex}-beat.wav`}
              className="btn-ghost"
              style={{ padding: '6px 9px', fontSize: '0.72rem', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 5 }}
            >
              <Download size={12} /> Beat Stem
            </a>
          </>
        )}
      </div>

      {/* Actions: Regenerate, Save Privately, Publish to CloutQuest */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 7, paddingTop: 8, borderTop: '1px solid rgba(255,255,255,0.08)' }}>
        {onRegenerate && (
          <button
            type="button"
            className="btn-ghost"
            style={{ padding: '6px 10px', fontSize: '0.73rem' }}
            disabled={regenerating}
            onClick={onRegenerate}
          >
            <RefreshCw size={13} className={regenerating ? 'spin' : ''} /> {regenerating ? 'Regenerating...' : 'Regenerate Version'}
          </button>
        )}
        {onSavePrivate && (
          <button
            type="button"
            className="btn-ghost"
            style={{ padding: '6px 10px', fontSize: '0.73rem' }}
            onClick={onSavePrivate}
          >
            <Lock size={13} /> Save Private
          </button>
        )}
        {onPublishVersion && (
          <button
            type="button"
            className="btn-glow"
            style={{ padding: '6px 11px', fontSize: '0.73rem', marginLeft: 'auto' }}
            onClick={onPublishVersion}
          >
            <Globe size={13} /> {isPublishedVersion ? 'Published on CloutQuest' : 'Publish to CloutQuest'}
          </button>
        )}
      </div>
    </div>
  );
};
