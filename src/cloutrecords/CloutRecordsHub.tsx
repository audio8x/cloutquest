import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Coins,
  Disc3,
  Edit3,
  Fingerprint,
  Globe,
  Headphones,
  Layers,
  Lock,
  LogIn,
  Mic,
  Pause,
  Play,
  Plus,
  Radio,
  ShieldCheck,
  Sliders,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import { PublicProfile } from '../types';
import { apiRequest, uploadAudioBlobInChunks } from '../utils/api';
import {
  ArtistCollaborationRecord,
  GenerationJobStatus,
  GenerationMode,
  MicHardwareProfileId,
  MUSIC_GENRES,
  MusicAlbumRecord,
  MusicCompetitionRecord,
  MusicGenre,
  MUSICAL_KEYS,
  MusicalKey,
  MusicalScale,
  RecordsProviderStatus,
  RecordsWalletState,
  SONG_MOODS,
  SongMood,
  StudioSongComment,
  StudioSongRecord,
  VirtualConcertRecord,
  VOCAL_STYLES,
  VocalFxSettings,
  VocalPresetId,
  VocalStyle,
  VoiceProfileRecord,
} from './types';
import {
  cloneFxDefaults,
  GENRE_METADATA,
  MIC_HARDWARE_PROFILES,
  STUDIO_UPGRADE_PACKAGES,
  StudioUpgradePackage,
  VOCAL_PRESETS,
} from './constants';
import {
  CloutStudioAudioEngine,
  extractWaveformPeaks,
  frequencyToNoteInfo,
} from './audioEngine';
import { WaveformCanvas } from './WaveformCanvas';
import { MultitrackStudio } from './MultitrackStudio';
import { SongVersionCard } from './SongVersionCard';
import { CloutRecordsSocial } from './CloutRecordsSocial';

export type CloutRecordsTab = 'creator' | 'daw' | 'library' | 'voice_ai' | 'social' | 'upgrades';

interface CloutRecordsHubProps {
  initialTab?: CloutRecordsTab;
  initialSocialSubTab?: 'charts' | 'competitions' | 'collabs' | 'concerts';
  currentUserId?: string;
  currentProfile: PublicProfile | null;
  followingIds: Set<string>;
  onFollowArtist: (uid: string) => void;
  onSelectProfile: (uid: string) => void;
  onEnterCityStudio3D: () => void;
  onSignIn: () => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

function guessAudioExt(blob: Blob, name = ''): string {
  const lower = name.toLowerCase();
  if (lower.endsWith('.wav') || blob.type.includes('wav')) return 'wav';
  if (lower.endsWith('.mp3') || blob.type.includes('mpeg')) return 'mp3';
  if (lower.endsWith('.m4a') || lower.endsWith('.mp4') || blob.type.includes('mp4')) return 'm4a';
  if (lower.endsWith('.ogg') || blob.type.includes('ogg')) return 'ogg';
  return 'webm';
}

function formatDurationClock(totalSec: number): string {
  const s = Math.max(0, Math.round(totalSec));
  const m = Math.floor(s / 60);
  const rem = String(s % 60).padStart(2, '0');
  return `${m}:${rem}`;
}

export const CloutRecordsHub: React.FC<CloutRecordsHubProps> = ({
  initialTab = 'creator',
  initialSocialSubTab = 'charts',
  currentUserId,
  currentProfile,
  followingIds,
  onFollowArtist,
  onSelectProfile,
  onEnterCityStudio3D,
  onSignIn,
  onNotify,
}) => {
  const [activeTab, setActiveTab] = useState<CloutRecordsTab>(initialTab);
  const [providerStatus, setProviderStatus] = useState<RecordsProviderStatus | null>(null);
  const [wallet, setWallet] = useState<RecordsWalletState | null>(null);
  const [mySongs, setMySongs] = useState<StudioSongRecord[]>([]);
  const [voiceProfile, setVoiceProfile] = useState<VoiceProfileRecord | null>(null);

  // Social / Charts state
  const [trendingSongs, setTrendingSongs] = useState<StudioSongRecord[]>([]);
  const [emergingArtists, setEmergingArtists] = useState<
    { uid: string; displayName: string; handle: string; avatarUrl?: string; songsCount: number; totalPlays: number; totalLikes: number; topGenre: string }[]
  >([]);
  const [popularGenres, setPopularGenres] = useState<{ genre: string; songsCount: number; totalPlays: number; totalLikes: number }[]>([]);
  const [commentsBySong, setCommentsBySong] = useState<Record<string, StudioSongComment[]>>({});
  const [albums, setAlbums] = useState<MusicAlbumRecord[]>([]);
  const [competitions, setCompetitions] = useState<MusicCompetitionRecord[]>([]);
  const [collaborations, setCollaborations] = useState<ArtistCollaborationRecord[]>([]);
  const [concerts, setConcerts] = useState<VirtualConcertRecord[]>([]);

  // ---- 7-STEP AI SONG CREATOR STATE ----
  const [wizardStep, setWizardStep] = useState<1 | 2 | 3 | 4 | 5 | 6 | 7>(1);
  const [songTitle, setSongTitle] = useState(() => {
    try {
      return window.localStorage.getItem('clout_records_draft_title') || '';
    } catch {
      return '';
    }
  });
  const [lyrics, setLyrics] = useState(() => {
    try {
      return window.localStorage.getItem('clout_records_draft_lyrics') || '';
    } catch {
      return '';
    }
  });
  const [genre, setGenre] = useState<MusicGenre>('Melodic rap');
  const [mood, setMood] = useState<SongMood>('Hype & Triumphant');
  const [bpm, setBpm] = useState<number>(138);
  const [musicalKey, setMusicalKey] = useState<MusicalKey>('C');
  const [musicalScale, setMusicalScale] = useState<MusicalScale>('minor');
  const [autoDetectKey, setAutoDetectKey] = useState<boolean>(true);
  const [vocalStyle, setVocalStyle] = useState<VocalStyle>('Melodic Flow');
  const [presetId, setPresetId] = useState<VocalPresetId>('melodic_rap');
  const [generationMode, setGenerationMode] = useState<GenerationMode>('studio_triple');
  const [fx, setFx] = useState<VocalFxSettings>(() => ({
    ...cloneFxDefaults('melodic_rap'),
    vocalEnergy: 74,
    melodyComplexity: 68,
    vocalClarity: 78,
    harmonyIntensity: 48,
    vocalVolume: 100,
    instrumentalVolume: 100,
  }));

  // Step 5 Microphone / Voice Reference Capture State
  const [hardwareProfile, setHardwareProfile] = useState<MicHardwareProfileId>('iphone_mic');
  const [monitorEnabled, setMonitorEnabled] = useState(false);
  const [latencyMs, setLatencyMs] = useState(MIC_HARDWARE_PROFILES.iphone_mic.recommendedLatencyCompMs);
  const [isRecording, setIsRecording] = useState(false);
  const [isRecPaused, setIsRecPaused] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [livePitchLabel, setLivePitchLabel] = useState('—');
  const [vocalBlob, setVocalBlob] = useState<Blob | null>(null);
  const [vocalName, setVocalName] = useState('');
  const [vocalPreviewUrl, setVocalPreviewUrl] = useState('');
  const [vocalWaveform, setVocalWaveform] = useState<number[]>([]);
  const [vocalDurationSec, setVocalDurationSec] = useState(0);
  const [voiceRefConsent, setVoiceRefConsent] = useState(false);
  const [customBeatBlob, setCustomBeatBlob] = useState<Blob | null>(null);
  const [customBeatName, setCustomBeatName] = useState('');

  // Step 7 Background Job & Output Songs State
  const [activeJob, setActiveJob] = useState<GenerationJobStatus | null>(null);
  const [generatedSong, setGeneratedSong] = useState<StudioSongRecord | null>(null);
  const [regeneratingKey, setRegeneratingKey] = useState<string>('');
  const [renameDrafts, setRenameDrafts] = useState<Record<string, string>>({});

  // Albums form
  const [albumTitle, setAlbumTitle] = useState('');
  const [albumDesc, setAlbumDesc] = useState('');
  const [albumGenre, setAlbumGenre] = useState<MusicGenre>('Melodic rap');
  const [albumSelectedSongs, setAlbumSelectedSongs] = useState<string[]>([]);

  // Voice Authorization form
  const [voiceName, setVoiceName] = useState('');
  const [voiceConsentChecked, setVoiceConsentChecked] = useState(false);
  const [voiceSampleBlob, setVoiceSampleBlob] = useState<Blob | null>(null);
  const [voiceSampleName, setVoiceSampleName] = useState('');
  const [voiceRecording, setVoiceRecording] = useState(false);
  const [voiceSaving, setVoiceSaving] = useState(false);

  // Explicit Monetization Authorization Modal
  const [pendingUpgrade, setPendingUpgrade] = useState<StudioUpgradePackage | null>(null);
  const [upgradePayMethod, setUpgradePayMethod] = useState<'clout_coins' | 'stripe'>('clout_coins');
  const [upgradeAuthChecked, setUpgradeAuthChecked] = useState(false);
  const [upgradeProcessing, setUpgradeProcessing] = useState(false);

  const audioEngineRef = useRef<CloutStudioAudioEngine | null>(null);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    const eng = new CloutStudioAudioEngine({
      onMeter: (rms, _peak, pitchHz) => {
        setMicLevel(Math.min(1, rms * 5.0));
        const info = frequencyToNoteInfo(pitchHz);
        setLivePitchLabel(info ? `${info.label} (${info.cents >= 0 ? '+' : ''}${info.cents}c)` : '—');
      },
      onError: (msg) => onNotify(msg, true),
    });
    audioEngineRef.current = eng;
    return () => {
      eng.destroy();
      audioEngineRef.current = null;
    };
  }, []);

  useEffect(() => {
    audioEngineRef.current?.updateLiveFx(fx);
  }, [fx]);

  useEffect(() => {
    audioEngineRef.current?.setMonitoring(monitorEnabled, 0.75, latencyMs);
  }, [monitorEnabled, latencyMs]);

  const refreshAllData = useCallback(async () => {
    const [prov, charts, albs, comps, colls, concs] = await Promise.all([
      apiRequest<RecordsProviderStatus>('/api/records/providers', { requireAuth: false }).catch(() => null),
      apiRequest<{
        trendingSongs: StudioSongRecord[];
        emergingArtists: { uid: string; displayName: string; handle: string; avatarUrl?: string; songsCount: number; totalPlays: number; totalLikes: number; topGenre: string }[];
        popularGenres: { genre: string; songsCount: number; totalPlays: number; totalLikes: number }[];
        commentsBySong: Record<string, StudioSongComment[]>;
      }>('/api/records/charts', { requireAuth: false }).catch(() => null),
      apiRequest<{ albums: MusicAlbumRecord[] }>('/api/records/albums', { requireAuth: false }).catch(() => null),
      apiRequest<{ competitions: MusicCompetitionRecord[] }>('/api/records/competitions', { requireAuth: false }).catch(() => null),
      apiRequest<{ collaborations: ArtistCollaborationRecord[] }>('/api/records/collaborations', { requireAuth: false }).catch(() => null),
      apiRequest<{ concerts: VirtualConcertRecord[] }>('/api/records/concerts', { requireAuth: false }).catch(() => null),
    ]);

    if (prov) setProviderStatus(prov);
    if (charts) {
      setTrendingSongs(charts.trendingSongs || []);
      setEmergingArtists(charts.emergingArtists || []);
      setPopularGenres(charts.popularGenres || []);
      setCommentsBySong(charts.commentsBySong || {});
    }
    if (albs) setAlbums(albs.albums || []);
    if (comps) setCompetitions(comps.competitions || []);
    if (colls) setCollaborations(colls.collaborations || []);
    if (concs) setConcerts(concs.concerts || []);

    if (currentUserId) {
      const [wRes, sRes, vpRes] = await Promise.all([
        apiRequest<{ wallet: RecordsWalletState }>('/api/records/wallet').catch(() => null),
        apiRequest<{ songs: StudioSongRecord[] }>('/api/records/songs').catch(() => null),
        apiRequest<{ voiceProfile: VoiceProfileRecord | null }>('/api/records/voice-profile').catch(() => null),
      ]);
      if (wRes?.wallet) setWallet(wRes.wallet);
      if (sRes?.songs) setMySongs(sRes.songs);
      if (vpRes) setVoiceProfile(vpRes.voiceProfile);
    }
  }, [currentUserId]);

  useEffect(() => {
    void refreshAllData();
  }, [refreshAllData]);

  // Live elapsed timer tick while a generation job is active
  const [elapsedClockSec, setElapsedClockSec] = useState(0);
  useEffect(() => {
    if (!activeJob || !['queued', 'running'].includes(activeJob.status)) return;
    const startMs = Date.parse(activeJob.startedAt || activeJob.createdAt || '') || Date.now();
    const tick = () => setElapsedClockSec(Math.max(0, Math.floor((Date.now() - startMs) / 1000)));
    tick();
    const t = window.setInterval(tick, 1000);
    return () => window.clearInterval(t);
  }, [activeJob?.jobId, activeJob?.status, activeJob?.startedAt, activeJob?.createdAt]);

  // Resume active or retryable background job automatically if the user leaves the studio and comes back
  useEffect(() => {
    if (!currentUserId) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await apiRequest<{ job: GenerationJobStatus | null }>('/api/records/jobs/active').catch(() => null);
        if (cancelled || !res?.job) return;
        const serverJob = res.job;
        if (serverJob.status === 'queued' || serverJob.status === 'running') {
          setActiveJob(serverJob);
          if (serverJob.song) setGeneratedSong(serverJob.song);
          setWizardStep(7);
        } else if (serverJob.status === 'failed' && (serverJob.canRetryMastering || serverJob.canResume)) {
          setActiveJob(serverJob);
          if (serverJob.song) setGeneratedSong(serverJob.song);
          setWizardStep(7);
        } else if (serverJob.status === 'completed' && serverJob.song) {
          const savedJobId = window.localStorage.getItem('clout_records_active_job_id');
          if (savedJobId === serverJob.jobId) {
            setActiveJob(serverJob);
            setGeneratedSong(serverJob.song);
            setWizardStep(7);
            window.localStorage.removeItem('clout_records_active_job_id');
          }
        }
      } catch {
        // ignore
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [currentUserId]);

  const handleCancelGeneration = async () => {
    if (!activeJob || !['queued', 'running'].includes(activeJob.status)) return;
    if (activeJob.jobId === 'uploading') {
      setActiveJob((prev) =>
        prev ? { ...prev, status: 'cancelled', stage: 'cancelled', message: 'Upload cancelled.' } : null
      );
      return;
    }
    try {
      const res = await apiRequest<{ job?: GenerationJobStatus }>(`/api/records/jobs/${activeJob.jobId}/cancel`, {
        method: 'POST',
      });
      if (res.job) setActiveJob(res.job);
      window.localStorage.removeItem('clout_records_active_job_id');
      onNotify('Song generation cancelled.');
      void refreshAllData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to cancel generation.', true);
    }
  };

  const handleRetryMastering = async (jobId: string) => {
    try {
      const res = await apiRequest<{ job?: GenerationJobStatus }>(`/api/records/jobs/${encodeURIComponent(jobId)}/retry-mastering`, {
        method: 'POST',
      });
      if (res.job) {
        setActiveJob(res.job);
        if (res.job.song) setGeneratedSong(res.job.song);
        setWizardStep(7);
      }
      onNotify('Retrying FFmpeg mastering using your saved synthesized AI vocals!');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to retry mastering.', true);
    }
  };

  // Persist title & lyrics drafts so mobile tab refreshes never lose lyrics
  useEffect(() => {
    try {
      if (songTitle) window.localStorage.setItem('clout_records_draft_title', songTitle);
      else window.localStorage.removeItem('clout_records_draft_title');
    } catch {
      // ignore storage quota errors
    }
  }, [songTitle]);

  useEffect(() => {
    try {
      if (lyrics) window.localStorage.setItem('clout_records_draft_lyrics', lyrics);
      else window.localStorage.removeItem('clout_records_draft_lyrics');
    } catch {
      // ignore storage quota errors
    }
  }, [lyrics]);

  // Bounded short-lived long-poll loop (?wait=12&since=<seq>):
  // - Never keeps one single HTTP request open across the entire generation
  // - Streams live AI vocal line updates & real FFmpeg mastering progress smoothly
  // - Survives mobile screen lock / app switching via visibilitychange auto-recovery
  useEffect(() => {
    if (
      !activeJob ||
      activeJob.jobId === 'uploading' ||
      activeJob.jobId === 'failed_init' ||
      activeJob.status === 'completed' ||
      activeJob.status === 'failed' ||
      activeJob.status === 'cancelled'
    ) {
      return;
    }
    const targetJobId = activeJob.jobId;
    try {
      window.localStorage.setItem('clout_records_active_job_id', targetJobId);
    } catch {
      // ignore storage quota errors
    }

    let consecutiveErrors = 0;
    let cancelled = false;
    let lastSeq = Number(activeJob.progressSeq || 0);
    let wakeSleep: (() => void) | null = null;

    const sleepInterruptible = (ms: number) =>
      new Promise<void>((resolve) => {
        const timer = window.setTimeout(() => {
          wakeSleep = null;
          resolve();
        }, ms);
        wakeSleep = () => {
          window.clearTimeout(timer);
          wakeSleep = null;
          resolve();
        };
      });

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        consecutiveErrors = 0;
        wakeSleep?.();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    const runLongPollLoop = async () => {
      while (!cancelled) {
        try {
          const res = await apiRequest<{ job: GenerationJobStatus }>(
            `/api/records/jobs/${encodeURIComponent(targetJobId)}?wait=12&since=${lastSeq}`
          );
          if (cancelled) return;
          consecutiveErrors = 0;
          if (res.job) {
            lastSeq = Number(res.job.progressSeq || lastSeq + 1);
            setActiveJob(res.job);
            if (res.job.song && res.job.song.versions?.length > 0) {
              setGeneratedSong(res.job.song);
            }
            if (res.job.status === 'completed' && res.job.song) {
              window.localStorage.removeItem('clout_records_active_job_id');
              const count = res.job.song.versions?.length || 1;
              onNotify(
                count === 1
                  ? `Your mastered song "${res.job.song.title}" is ready to play & download!`
                  : `${count} genuinely distinct mastered versions of "${res.job.song.title}" are ready to play & download!`
              );
              void refreshAllData();
              return;
            }
            if (res.job.status === 'failed') {
              window.localStorage.removeItem('clout_records_active_job_id');
              onNotify(res.job.error || 'Song generation failed.', true);
              void refreshAllData();
              return;
            }
            if (res.job.status === 'cancelled') {
              window.localStorage.removeItem('clout_records_active_job_id');
              void refreshAllData();
              return;
            }
          }
          // Brief 120ms yield between bounded long-poll cycles
          await sleepInterruptible(120);
        } catch (err) {
          if (cancelled) return;
          const msg = err instanceof Error ? err.message : 'Lost connection to audio mastering server.';
          const lowerMsg = msg.toLowerCase();
          const isFatalLookup = lowerMsg.includes('not found') || lowerMsg.includes('unauthorized') || lowerMsg.includes('401');

          // On mobile browsers, backgrounding/locking suspends fetches — do not fail the job while hidden!
          if (!isFatalLookup && document.visibilityState === 'hidden') {
            await sleepInterruptible(2500);
            continue;
          }

          consecutiveErrors += 1;
          if (isFatalLookup || consecutiveErrors >= 12) {
            setActiveJob((prev) =>
              prev
                ? {
                    ...prev,
                    status: 'failed',
                    stage: 'failed',
                    error: `${msg} Your uploaded vocal, lyrics, and beat are preserved — tap Retry or Resume.`,
                    message: `${msg} Your uploaded vocal, lyrics, and beat are preserved — tap Retry or Resume.`,
                  }
                : null
            );
            onNotify(msg, true);
            return;
          }
          if (consecutiveErrors === 2) {
            setActiveJob((prev) =>
              prev && (prev.status === 'queued' || prev.status === 'running')
                ? { ...prev, message: `Reconnecting to background generation job (${consecutiveErrors}/12)...` }
                : prev
            );
          }
          await sleepInterruptible(Math.min(4000, 1400 + consecutiveErrors * 300));
        }
      }
    };

    void runLongPollLoop();
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      wakeSleep?.();
    };
  }, [activeJob?.jobId, activeJob?.status, refreshAllData]);

  // ---- STEP 5 VOCAL RECORDING HANDLERS ----
  const handleStartVocalRecord = async () => {
    const eng = audioEngineRef.current;
    if (!eng) return;
    const ok = await eng.initMicrophone(hardwareProfile, fx, monitorEnabled, 0.75, latencyMs);
    if (!ok) return;
    eng.startRecording();
    setIsRecording(true);
    setIsRecPaused(false);
    onNotify('Recording live vocals through AudioWorklet...');
  };

  const handlePauseResumeVocal = () => {
    if (!isRecording) return;
    if (isRecPaused) {
      audioEngineRef.current?.resumeRecording();
      setIsRecPaused(false);
    } else {
      audioEngineRef.current?.pauseRecording();
      setIsRecPaused(true);
    }
  };

  const handleStopVocalRecord = async () => {
    if (!isRecording) return;
    try {
      const res = await audioEngineRef.current!.stopRecording();
      setIsRecording(false);
      setIsRecPaused(false);
      audioEngineRef.current?.stopMicrophone();
      setVocalBlob(res.blob);
      setVocalName(`Studio Booth Take (${res.durationSec.toFixed(1)}s)`);
      setVocalDurationSec(res.durationSec);
      setVocalWaveform(res.waveform);
      if (vocalPreviewUrl) URL.revokeObjectURL(vocalPreviewUrl);
      setVocalPreviewUrl(URL.createObjectURL(res.blob));
      onNotify(`Vocal take saved (${res.durationSec.toFixed(1)}s). Ready for AutoTune & AI production!`);
    } catch (err) {
      setIsRecording(false);
      setIsRecPaused(false);
      onNotify(err instanceof Error ? err.message : 'Recording failed.', true);
    }
  };

  const handleImportVocalFile = async (file: File | null) => {
    if (!file || !audioEngineRef.current) return;
    setVocalBlob(file);
    setVocalName(file.name);
    if (vocalPreviewUrl) URL.revokeObjectURL(vocalPreviewUrl);
    setVocalPreviewUrl(URL.createObjectURL(file));
    try {
      const buf = await audioEngineRef.current.decodeAudioBlob(file);
      setVocalDurationSec(buf.duration);
      setVocalWaveform(extractWaveformPeaks(buf, 96));
      onNotify(`Imported vocal "${file.name}" (${buf.duration.toFixed(1)}s)`);
    } catch {
      setVocalWaveform(Array(72).fill(0.28));
      onNotify(`Attached "${file.name}" (server FFmpeg will decode it during mastering).`);
    }
  };

  // ---- STEP 7 LAUNCH REAL BACKGROUND 3-VERSION AI SONG GENERATION ----
  const handleGenerateThreeSongs = async () => {
    if (!currentUserId) return onSignIn();
    if (songTitle.trim().length < 2) {
      setWizardStep(1);
      return onNotify('Step 1: Enter a song title first.', true);
    }
    if (lyrics.trim().length < 8) {
      setWizardStep(2);
      return onNotify('Step 2: Enter original lyrics so the AI can generate new vocal performances.', true);
    }
    if (!vocalBlob) {
      setWizardStep(5);
      return onNotify('Step 5: Record or upload a voice reference recording of your own voice first.', true);
    }
    const consentOk = voiceRefConsent || Boolean(voiceProfile?.consentGranted && voiceProfile?.status === 'active');
    if (!consentOk) {
      setWizardStep(5);
      return onNotify('Step 5: Please confirm voice owner consent before generating AI vocals in your voice.', true);
    }

    try {
      setWizardStep(7);
      setGeneratedSong(null);
      setActiveJob({
        jobId: 'uploading',
        ownerUid: currentUserId,
        status: 'queued',
        stage: 'queued',
        progress: 2,
        message: 'Uploading authorized voice reference & beat to Clout Records AI engine...',
        logs: ['Encoding voice reference & instrumental payload...'],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });

      const vocalExt = guessAudioExt(vocalBlob, vocalName);
      const vocalUploadId = await uploadAudioBlobInChunks(vocalBlob, vocalExt, (done, total) => {
        const pct = Math.min(5, Math.max(2, 2 + Math.round((done / Math.max(1, total)) * 3)));
        const mbDone = (done / (1024 * 1024)).toFixed(1);
        const mbTot = (total / (1024 * 1024)).toFixed(1);
        setActiveJob((prev) =>
          prev
            ? {
                ...prev,
                progress: pct,
                message: `Uploading voice reference (${mbDone} / ${mbTot} MB)...`,
              }
            : prev
        );
      });

      let customBeatUploadId: string | undefined;
      const customBeatExt = customBeatBlob ? guessAudioExt(customBeatBlob, customBeatName) : undefined;
      if (customBeatBlob && customBeatExt) {
        customBeatUploadId = await uploadAudioBlobInChunks(customBeatBlob, customBeatExt, (done, total) => {
          const pct = Math.min(9, Math.max(5, 5 + Math.round((done / Math.max(1, total)) * 4)));
          const mbDone = (done / (1024 * 1024)).toFixed(1);
          const mbTot = (total / (1024 * 1024)).toFixed(1);
          setActiveJob((prev) =>
            prev
              ? {
                  ...prev,
                  progress: pct,
                  message: `Uploading instrumental beat (${mbDone} / ${mbTot} MB)...`,
                }
              : prev
          );
        });
      }

      const res = await apiRequest<{
        jobId: string;
        generationMode?: GenerationMode;
        targetVersionsCount?: number;
        wallet?: RecordsWalletState;
      }>('/api/records/jobs', {
        method: 'POST',
        body: {
          title: songTitle.trim(),
          lyrics: lyrics.trim(),
          genre,
          mood,
          bpm,
          musicalKey,
          musicalScale,
          autoDetectKey,
          vocalStyle,
          presetId,
          generationMode,
          voiceConsentGranted: true,
          fxSettings: fx,
          vocalUploadId,
          vocalFileExt: vocalExt,
          customBeatUploadId,
          customBeatExt,
        },
      });
      if (res.wallet) setWallet(res.wallet);
      const modeTargetCount = res.targetVersionsCount ?? (generationMode === 'studio_triple' ? 3 : 1);
      const initMsg =
        generationMode === 'quick_preview'
          ? 'Analyzing voice reference & generating 15s Quick Preview...'
          : generationMode === 'fast_single'
            ? 'Analyzing voice reference & generating your full mastered AI song...'
            : 'Analyzing voice reference & generating 3 NEW AI vocal songs from your lyrics...';
      setActiveJob({
        jobId: res.jobId,
        ownerUid: currentUserId,
        generationMode: res.generationMode || generationMode,
        targetVersionsCount: modeTargetCount,
        status: 'running',
        stage: 'analyzing_vocals',
        progress: 10,
        message: initMsg,
        logs: ['AI Vocal Generation job started on Clout Records server.'],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to start generation.';
      setActiveJob({
        jobId: 'failed_init',
        ownerUid: currentUserId,
        status: 'failed',
        stage: 'failed',
        progress: 0,
        message: msg,
        error: msg,
        logs: [msg],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
      onNotify(msg, true);
    }
  };

  // ---- SONG ACTIONS (Regenerate, Publish, Save Private, Rename, Delete) ----
  const handleRegenerateVersion = async (songId: string, versionIndex: 1 | 2 | 3) => {
    const key = `${songId}_${versionIndex}`;
    setRegeneratingKey(key);
    try {
      const res = await apiRequest<{ song: StudioSongRecord }>(`/api/records/songs/${songId}/regenerate`, {
        method: 'POST',
        body: { versionIndex },
      });
      if (generatedSong?.id === songId) setGeneratedSong(res.song);
      onNotify(`Regenerated Version ${versionIndex} with a fresh arrangement!`);
      await refreshAllData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not regenerate version.', true);
    } finally {
      setRegeneratingKey('');
    }
  };

  const handleUpdateSong = async (
    songId: string,
    payload: { title?: string; visibility?: 'private' | 'published'; publishedVersionIndex?: 1 | 2 | 3 }
  ) => {
    try {
      const res = await apiRequest<{ song: StudioSongRecord }>(`/api/records/songs/${songId}`, {
        method: 'PATCH',
        body: payload,
      });
      if (generatedSong?.id === songId) setGeneratedSong(res.song);
      if (payload.visibility === 'published') {
        onNotify(`Published "${res.song.title}" directly to CloutQuest Discovery Charts!`);
      } else if (payload.visibility === 'private') {
        onNotify(`Saved "${res.song.title}" privately to your studio vault.`);
      } else if (payload.title) {
        onNotify(`Renamed song to "${res.song.title}".`);
      }
      await refreshAllData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update song.', true);
    }
  };

  const handleDeleteSong = async (songId: string, title: string) => {
    if (!window.confirm(`Permanently delete "${title}" and all MP3/WAV/stem files?`)) return;
    try {
      await apiRequest(`/api/records/songs/${songId}`, { method: 'DELETE' });
      if (generatedSong?.id === songId) setGeneratedSong(null);
      onNotify(`Deleted "${title}".`);
      await refreshAllData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not delete song.', true);
    }
  };

  // ---- AI VOICE AUTHORIZATION HANDLERS ----
  const handleRecordVoiceSampleToggle = async () => {
    const eng = audioEngineRef.current;
    if (!eng) return;
    if (!voiceRecording) {
      const ok = await eng.initMicrophone(hardwareProfile, cloneFxDefaults('clean_studio'), false, 0, 20);
      if (!ok) return;
      eng.startRecording();
      setVoiceRecording(true);
      onNotify('Speak or sing clearly for 5–15 seconds to authorize your own voice...');
    } else {
      try {
        const res = await eng.stopRecording();
        eng.stopMicrophone();
        setVoiceRecording(false);
        setVoiceSampleBlob(res.blob);
        setVoiceSampleName(`Authorized Voice Take (${res.durationSec.toFixed(1)}s)`);
        onNotify(`Voice sample ready (${res.durationSec.toFixed(1)}s).`);
      } catch (err) {
        setVoiceRecording(false);
        onNotify(err instanceof Error ? err.message : 'Voice sample capture failed.', true);
      }
    }
  };

  const handleCreateVoiceProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUserId) return onSignIn();
    if (!voiceConsentChecked) {
      return onNotify('You must check the explicit consent box before creating a voice profile.', true);
    }
    if (!voiceSampleBlob) {
      return onNotify('Record or upload a sample of your own voice first.', true);
    }
    setVoiceSaving(true);
    try {
      const sampleFileExt = guessAudioExt(voiceSampleBlob, voiceSampleName);
      const sampleUploadId = await uploadAudioBlobInChunks(voiceSampleBlob, sampleFileExt);
      const res = await apiRequest<{ voiceProfile: VoiceProfileRecord }>('/api/records/voice-profile', {
        method: 'POST',
        body: {
          displayName: voiceName.trim() || currentProfile?.displayName || 'My Artist Voice',
          consentGranted: true,
          consentStatement: 'I certify this is my own voice and grant Clout Records explicit consent to process it privately.',
          sampleUploadId,
          sampleFileExt,
        },
      });
      setVoiceProfile(res.voiceProfile);
      onNotify('Private authorized AI Voice Profile created!');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Voice profile creation failed.', true);
    } finally {
      setVoiceSaving(false);
    }
  };

  const handleDeleteVoiceProfile = async () => {
    if (!window.confirm('Permanently delete your AI voice profile and wipe all associated voice recordings?')) return;
    try {
      await apiRequest('/api/records/voice-profile', { method: 'DELETE' });
      setVoiceProfile(null);
      setVoiceSampleBlob(null);
      onNotify('AI Voice Profile and all associated recordings permanently deleted.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Delete failed.', true);
    }
  };

  // ---- ALBUMS & MONETIZATION HANDLERS ----
  const handleCreateAlbum = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUserId) return onSignIn();
    try {
      await apiRequest('/api/records/albums', {
        method: 'POST',
        body: { title: albumTitle, description: albumDesc, genre: albumGenre, songIds: albumSelectedSongs },
      });
      setAlbumTitle('');
      setAlbumDesc('');
      setAlbumSelectedSongs([]);
      onNotify('Album created & added to Clout Records!');
      await refreshAllData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Album creation failed.', true);
    }
  };

  const handleClaimRewardedAdCredit = async () => {
    if (!currentUserId) return onSignIn();
    try {
      const res = await apiRequest<{ wallet: RecordsWalletState }>('/api/records/wallet/rewarded-ad', {
        method: 'POST',
      });
      setWallet(res.wallet);
      onNotify('+1 Free AI Song Generation Credit unlocked via voluntary rewarded ad!');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not claim rewarded credit.', true);
    }
  };

  const handleConfirmAuthorizedUpgrade = async () => {
    if (!pendingUpgrade || !upgradeAuthChecked) return;
    setUpgradeProcessing(true);
    try {
      const res = await apiRequest<{ checkoutUrl?: string; wallet?: RecordsWalletState; packageLabel?: string }>(
        '/api/records/wallet/checkout',
        {
          method: 'POST',
          body: {
            packageId: pendingUpgrade.id,
            paymentMethod: upgradePayMethod,
            confirmed: true,
            promoteSongId: mySongs[0]?.id,
          },
        }
      );
      if (res.checkoutUrl) {
        window.location.href = res.checkoutUrl;
        return;
      }
      if (res.wallet) setWallet(res.wallet);
      onNotify(`Authorized & unlocked "${res.packageLabel || pendingUpgrade.name}"!`);
      setPendingUpgrade(null);
      setUpgradeAuthChecked(false);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Checkout failed.', true);
    } finally {
      setUpgradeProcessing(false);
    }
  };

  const freeRemaining = wallet ? Math.max(0, wallet.freeDailyLimit - wallet.freeDailyUsed) : 3;
  const totalAvailableCredits = freeRemaining + (wallet?.aiCredits || 0);

  return (
    <section aria-label="Clout Records AI Recording Studio">
      {/* Studio Hero Header */}
      <div
        className="cq-card"
        style={{
          padding: 18,
          marginBottom: 14,
          background: 'linear-gradient(135deg, rgba(24,14,48,0.96), rgba(10,14,28,0.96))',
          borderColor: 'rgba(245, 197, 66, 0.42)',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12 }}>
          <div>
            <div style={{ display: 'flex', gap: 7, flexWrap: 'wrap', marginBottom: 6 }}>
              <span className="cq-pill gold">
                <Disc3 size={12} /> CLOUT RECORDS AI STUDIO
              </span>
              <span className="cq-pill blue">
                <Sparkles size={12} />{' '}
                {providerStatus?.aiVocalGeneration?.available
                  ? `AI Vocal Engine Ready (Kokoro-82M + OpenVoice v2 FP32 + TD-PSOLA Auto-Tune)`
                  : 'AI Vocal Worker Not Connected'}
              </span>
              {wallet && (
                <span className="cq-pill purple">
                  <Coins size={12} /> {totalAvailableCredits} AI Generations Ready ({freeRemaining} Free Daily + {wallet.aiCredits} Credits)
                </span>
              )}
            </div>
            <h1 className="cq-h1" style={{ fontSize: '1.65rem' }}>
              Clout Records — AI Recording Studio
            </h1>
            <p className="cq-subtitle" style={{ maxWidth: 680 }}>
              Record or upload your voice reference, write original lyrics, select your beat &amp; genre, and generate 3 genuinely new AI-sung/rapped songs in your recognizable voice mastered to 48 kHz 24-bit WAV &amp; 320 kbps MP3.
            </p>
            {providerStatus?.aiVocalGeneration && !providerStatus.aiVocalGeneration.available && (
              <div
                role="alert"
                style={{
                  marginTop: 10,
                  padding: '10px 12px',
                  borderRadius: 10,
                  background: 'rgba(255,77,109,0.14)',
                  border: '1px solid rgba(255,77,109,0.5)',
                  fontSize: '0.78rem',
                  color: '#fecdd3',
                }}
              >
                <strong>AI Vocal Generation Worker Offline:</strong>{' '}
                {(providerStatus.aiVocalGeneration.missingRequirements || []).join(' • ')}
              </div>
            )}
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              id="records-enter-3d-studio-btn"
              className="btn-gold"
              style={{ padding: '9px 14px', fontSize: '0.82rem' }}
              onClick={onEnterCityStudio3D}
            >
              <Globe size={15} /> Walk Inside 3D Studio
            </button>
            {!currentUserId && (
              <button type="button" className="btn-glow" style={{ padding: '9px 14px', fontSize: '0.82rem' }} onClick={onSignIn}>
                <LogIn size={15} /> Sign In to Record
              </button>
            )}
          </div>
        </div>

        {/* Studio Main Tabs */}
        <div style={{ display: 'flex', gap: 7, flexWrap: 'wrap', marginTop: 14 }}>
          <button
            type="button"
            id="records-tab-creator"
            className={`cq-chip ${activeTab === 'creator' ? 'active' : ''}`}
            onClick={() => setActiveTab('creator')}
          >
            <Wand2 size={13} style={{ marginRight: 5, verticalAlign: 'middle' }} /> AI Song Creator (7 Steps)
          </button>
          <button
            type="button"
            id="records-tab-daw"
            className={`cq-chip ${activeTab === 'daw' ? 'active' : ''}`}
            onClick={() => setActiveTab('daw')}
          >
            <Sliders size={13} style={{ marginRight: 5, verticalAlign: 'middle' }} /> Multitrack DAW
          </button>
          <button
            type="button"
            id="records-tab-library"
            className={`cq-chip ${activeTab === 'library' ? 'active' : ''}`}
            onClick={() => setActiveTab('library')}
          >
            <Layers size={13} style={{ marginRight: 5, verticalAlign: 'middle' }} /> My Songs &amp; Albums ({mySongs.length})
          </button>
          <button
            type="button"
            id="records-tab-voice"
            className={`cq-chip ${activeTab === 'voice_ai' ? 'active' : ''}`}
            onClick={() => setActiveTab('voice_ai')}
          >
            <Fingerprint size={13} style={{ marginRight: 5, verticalAlign: 'middle' }} /> AI Voice Auth
          </button>
          <button
            type="button"
            id="records-tab-social"
            className={`cq-chip ${activeTab === 'social' ? 'active' : ''}`}
            onClick={() => setActiveTab('social')}
          >
            <Radio size={13} style={{ marginRight: 5, verticalAlign: 'middle' }} /> Charts, Collabs &amp; Concerts
          </button>
          <button
            type="button"
            id="records-tab-upgrades"
            className={`cq-chip ${activeTab === 'upgrades' ? 'active' : ''}`}
            onClick={() => setActiveTab('upgrades')}
          >
            <Coins size={13} style={{ marginRight: 5, verticalAlign: 'middle' }} /> Credits &amp; Upgrades
          </button>
        </div>
      </div>

      {/* ==================================================================== */}
      {/* TAB 1: 7-STEP AI SONG CREATION STUDIO                                */}
      {/* ==================================================================== */}
      {activeTab === 'creator' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {/* Interactive 7-Step Stepper */}
          <div className="cq-card" style={{ padding: 12, display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            {[
              { n: 1 as const, label: '1. Title' },
              { n: 2 as const, label: '2. Lyrics *' },
              { n: 3 as const, label: '3. Genre (15)' },
              { n: 4 as const, label: '4. Mood & BPM' },
              { n: 5 as const, label: '5. Vocals Mic' },
              { n: 6 as const, label: '6. AutoTune & FX' },
              { n: 7 as const, label: '7. Generate 3 Songs' },
            ].map((s) => (
              <button
                key={s.n}
                type="button"
                className={`cq-chip ${wizardStep === s.n ? 'active' : ''}`}
                style={{ fontSize: '0.74rem' }}
                onClick={() => setWizardStep(s.n)}
              >
                {s.label}
              </button>
            ))}
          </div>

          {/* STEP 1: SONG TITLE */}
          {wizardStep === 1 && (
            <div className="cq-card" style={{ padding: 20 }}>
              <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.25rem', marginBottom: 6 }}>
                Step 1: Enter Your Song Title
              </h2>
              <p style={{ fontSize: '0.84rem', color: 'var(--text-secondary)', marginBottom: 14 }}>
                Name your release. Your title will appear on all 3 generated cover artworks, MP3/WAV exports, and CloutQuest Discovery Charts.
              </p>
              <input
                id="records-song-title-input"
                className="cq-input"
                maxLength={80}
                placeholder="e.g. Midnight in Clout City"
                value={songTitle}
                onChange={(e) => setSongTitle(e.target.value)}
              />
              <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 14 }}>
                <button
                  type="button"
                  className="btn-glow"
                  disabled={songTitle.trim().length < 2}
                  onClick={() => setWizardStep(2)}
                >
                  Next: Original Lyrics →
                </button>
              </div>
            </div>
          )}

          {/* STEP 2: ORIGINAL LYRICS (REQUIRED) */}
          {wizardStep === 2 && (
            <div className="cq-card" style={{ padding: 20 }}>
              <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.25rem', marginBottom: 6 }}>
                Step 2: Enter or Paste Original Lyrics (Required)
              </h2>
              <p style={{ fontSize: '0.84rem', color: 'var(--text-secondary)', marginBottom: 12 }}>
                Original lyrics are required before generating songs so your session is anchored to your real bars, hooks, and song structure.
              </p>
              <textarea
                id="records-lyrics-textarea"
                className="cq-textarea"
                rows={8}
                maxLength={6000}
                placeholder={`[Chorus]\nNeon skyline shining bright inside Clout City tonight...\n\n[Verse 1]\nStepped inside the booth and turned the mic up loud...`}
                value={lyrics}
                onChange={(e) => setLyrics(e.target.value)}
              />
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 12, flexWrap: 'wrap', gap: 8 }}>
                <span style={{ fontSize: '0.76rem', color: lyrics.trim().length >= 8 ? '#22c55e' : 'var(--gold-400)' }}>
                  {lyrics.trim().split(/\s+/).filter(Boolean).length} words • {lyrics.trim().length >= 8 ? 'Lyrics verified ✓' : 'Enter at least 8 characters of lyrics'}
                </span>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button type="button" className="btn-ghost" onClick={() => setWizardStep(1)}>← Back</button>
                  <button
                    type="button"
                    className="btn-glow"
                    disabled={lyrics.trim().length < 8}
                    onClick={() => setWizardStep(3)}
                  >
                    Next: Select Genre →
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* STEP 3: SELECT MUSIC GENRE (ALL 15 GENRES) */}
          {wizardStep === 3 && (
            <div className="cq-card" style={{ padding: 20 }}>
              <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.25rem', marginBottom: 6 }}>
                Step 3: Select Music Genre (15 Studio Genres)
              </h2>
              <p style={{ fontSize: '0.84rem', color: 'var(--text-secondary)', marginBottom: 14 }}>
                All 3 generated versions respect your selected genre while crafting distinct instrumentals, arrangements, and vocal mixes.
              </p>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(175px, 1fr))', gap: 9 }}>
                {MUSIC_GENRES.map((g) => {
                  const meta = GENRE_METADATA[g];
                  const selected = genre === g;
                  return (
                    <button
                      key={g}
                      type="button"
                      onClick={() => {
                        setGenre(g);
                        setBpm(meta.defaultBpm);
                        setMusicalScale(meta.defaultScale);
                      }}
                      style={{
                        padding: 12,
                        borderRadius: 12,
                        textAlign: 'left',
                        background: selected ? `${meta.accentHex}24` : 'rgba(255,255,255,0.03)',
                        border: selected ? `2px solid ${meta.accentHex}` : '1px solid rgba(255,255,255,0.1)',
                      }}
                    >
                      <div style={{ fontWeight: 800, fontSize: '0.9rem', color: selected ? '#fff' : meta.accentHex }}>{g}</div>
                      <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', marginTop: 3 }}>{meta.vibe}</div>
                      <div style={{ fontSize: '0.67rem', color: 'var(--text-muted)', marginTop: 4 }}>Default {meta.defaultBpm} BPM</div>
                    </button>
                  );
                })}
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 14 }}>
                <button type="button" className="btn-ghost" onClick={() => setWizardStep(2)}>← Back</button>
                <button type="button" className="btn-glow" onClick={() => setWizardStep(4)}>Next: Mood, Tempo &amp; Style →</button>
              </div>
            </div>
          )}

          {/* STEP 4: MOOD, TEMPO, KEY & VOCAL STYLE */}
          {wizardStep === 4 && (
            <div className="cq-card" style={{ padding: 20 }}>
              <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.25rem', marginBottom: 12 }}>
                Step 4: Select Mood, Tempo (BPM), Key &amp; Vocal Style
              </h2>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 14 }}>
                <div className="cq-field">
                  <label className="cq-label">Mood / Vibe</label>
                  <select className="cq-select" value={mood} onChange={(e) => setMood(e.target.value as SongMood)}>
                    {SONG_MOODS.map((m) => <option key={m} value={m}>{m}</option>)}
                  </select>
                </div>

                <div className="cq-field">
                  <label className="cq-label">Vocal Delivery Style</label>
                  <select className="cq-select" value={vocalStyle} onChange={(e) => setVocalStyle(e.target.value as VocalStyle)}>
                    {VOCAL_STYLES.map((vs) => <option key={vs} value={vs}>{vs}</option>)}
                  </select>
                </div>

                <div className="cq-field">
                  <label className="cq-label">Tempo: {bpm} BPM</label>
                  <input
                    type="range"
                    min={65}
                    max={180}
                    value={bpm}
                    onChange={(e) => setBpm(Number(e.target.value))}
                    style={{ width: '100%', accentColor: '#00e5ff', marginTop: 6 }}
                  />
                </div>

                <div className="cq-field">
                  <label className="cq-label" style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>Musical Key</span>
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: '0.74rem', cursor: 'pointer' }}>
                      <input type="checkbox" checked={autoDetectKey} onChange={(e) => setAutoDetectKey(e.target.checked)} />
                      Auto-Detect Key
                    </label>
                  </label>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <select
                      className="cq-select"
                      disabled={autoDetectKey}
                      value={musicalKey}
                      onChange={(e) => setMusicalKey(e.target.value as MusicalKey)}
                    >
                      {MUSICAL_KEYS.map((k) => <option key={k} value={k}>{k}</option>)}
                    </select>
                    <select
                      className="cq-select"
                      disabled={autoDetectKey}
                      value={musicalScale}
                      onChange={(e) => setMusicalScale(e.target.value as MusicalScale)}
                    >
                      <option value="minor">Minor</option>
                      <option value="major">Major</option>
                    </select>
                  </div>
                </div>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 14 }}>
                <button type="button" className="btn-ghost" onClick={() => setWizardStep(3)}>← Back</button>
                <button type="button" className="btn-glow" onClick={() => setWizardStep(5)}>Next: Record Vocals →</button>
              </div>
            </div>
          )}

          {/* STEP 5: RECORD VOCALS OR IMPORT VOCAL RECORDING */}
          {wizardStep === 5 && (
            <div className="cq-card" style={{ padding: 20 }}>
              <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.25rem', marginBottom: 6 }}>
                Step 5: Record Your Vocals or Import Vocal Recording
              </h2>
              <p style={{ fontSize: '0.84rem', color: 'var(--text-secondary)', marginBottom: 14 }}>
                Optimized for iPhone microphones, wired headphones, USB-C headphones, and external studio mics using our Web Audio AudioWorklet engine.
              </p>

              {/* Hardware Mic Selector + Monitoring */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 10, marginBottom: 14 }}>
                <div>
                  <label className="cq-label">Microphone Input Profile</label>
                  <select
                    className="cq-select"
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
                  <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', marginTop: 4 }}>
                    {MIC_HARDWARE_PROFILES[hardwareProfile].description}
                  </div>
                </div>

                <div>
                  <label className="cq-label">Live Headphone Monitoring &amp; Latency</label>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 4 }}>
                    <button
                      type="button"
                      className={monitorEnabled ? 'btn-glow' : 'btn-ghost'}
                      style={{ padding: '6px 10px', fontSize: '0.75rem' }}
                      onClick={() => setMonitorEnabled((v) => !v)}
                    >
                      <Headphones size={13} /> {monitorEnabled ? 'Monitor ON' : 'Monitor OFF'}
                    </button>
                    <span style={{ fontSize: '0.74rem', color: 'var(--gold-400)', fontWeight: 700 }}>{latencyMs}ms</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={200}
                    step={2}
                    value={latencyMs}
                    onChange={(e) => setLatencyMs(Number(e.target.value))}
                    style={{ width: '100%', accentColor: '#f5c542', marginTop: 6 }}
                  />
                </div>

                <div>
                  <label className="cq-label">AudioWorklet Live Meter &amp; Tuner</label>
                  <div style={{ fontSize: '0.78rem', color: '#00e5ff', fontWeight: 700, marginBottom: 6 }}>
                    Pitch: {livePitchLabel}
                  </div>
                  <div style={{ height: 11, borderRadius: 999, background: 'rgba(255,255,255,0.08)', overflow: 'hidden' }}>
                    <div
                      style={{
                        width: `${Math.round(micLevel * 100)}%`,
                        height: '100%',
                        background: 'linear-gradient(90deg, #22c55e, #00e5ff, #ff4d6d)',
                        transition: 'width 0.06s linear',
                      }}
                    />
                  </div>
                </div>
              </div>

              {/* Lyrics Teleprompter while Recording! */}
              {lyrics.trim() && (
                <div
                  style={{
                    padding: 12,
                    borderRadius: 12,
                    background: 'rgba(6,6,14,0.68)',
                    border: '1px solid rgba(168,85,247,0.3)',
                    marginBottom: 14,
                    maxHeight: 135,
                    overflowY: 'auto',
                    whiteSpace: 'pre-wrap',
                    fontSize: '0.84rem',
                    lineHeight: 1.55,
                  }}
                >
                  <div style={{ fontSize: '0.68rem', textTransform: 'uppercase', color: 'var(--gold-400)', fontWeight: 800, marginBottom: 4 }}>
                    Booth Lyrics Teleprompter
                  </div>
                  {lyrics}
                </div>
              )}

              {/* Record / Import Buttons */}
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', marginBottom: 14 }}>
                {!isRecording ? (
                  <button
                    type="button"
                    id="records-start-mic-btn"
                    className="btn-danger"
                    style={{ padding: '10px 16px' }}
                    onClick={() => void handleStartVocalRecord()}
                  >
                    <Mic size={16} /> Record Vocals Now
                  </button>
                ) : (
                  <>
                    <button type="button" className="btn-gold" style={{ padding: '10px 15px' }} onClick={handlePauseResumeVocal}>
                      <Pause size={15} /> {isRecPaused ? 'Resume' : 'Pause'}
                    </button>
                    <button type="button" className="btn-danger" style={{ padding: '10px 16px' }} onClick={() => void handleStopVocalRecord()}>
                      <Square size={15} /> Stop &amp; Keep Take
                    </button>
                  </>
                )}

                <label className="btn-ghost" style={{ padding: '10px 14px', cursor: 'pointer' }}>
                  <Upload size={15} /> Import Vocal Recording (WAV/MP3/M4A)
                  <input
                    id="records-import-vocal-input"
                    type="file"
                    accept="audio/*,.wav,.mp3,.m4a,.aac,.ogg,.flac,.webm,audio/wav,audio/x-wav,audio/mpeg,audio/mp4"
                    style={{ display: 'none' }}
                    onChange={(e) => {
                      void handleImportVocalFile(e.target.files?.[0] || null);
                      e.currentTarget.value = '';
                    }}
                  />
                </label>

                <label className="btn-ghost" style={{ padding: '10px 14px', cursor: 'pointer' }}>
                  <Upload size={15} /> {customBeatName ? `Beat: ${customBeatName.slice(0, 18)}` : 'Optional: Import Own Beat'}
                  <input
                    type="file"
                    accept="audio/*,.wav,.mp3,.m4a,.aac,.ogg,.flac,.webm,audio/wav,audio/x-wav,audio/mpeg,audio/mp4"
                    style={{ display: 'none' }}
                    onChange={(e) => {
                      const f = e.target.files?.[0] || null;
                      if (f) {
                        setCustomBeatBlob(f);
                        setCustomBeatName(f.name);
                        onNotify(`Attached beat "${f.name}" — BPM & musical key will be auto-detected for all 3 studio versions!`);
                      }
                      e.currentTarget.value = '';
                    }}
                  />
                </label>
              </div>

              {/* Recorded Voice Reference Preview & Waveform */}
              {vocalBlob && (
                <div style={{ padding: 12, borderRadius: 12, background: 'rgba(0,229,255,0.08)', border: '1px solid rgba(0,229,255,0.35)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                    <strong style={{ fontSize: '0.86rem', color: '#00e5ff' }}>
                      <CheckCircle2 size={14} style={{ verticalAlign: 'middle', marginRight: 5 }} />
                      Voice Reference: {vocalName} ({vocalDurationSec.toFixed(1)}s)
                    </strong>
                    <button
                      type="button"
                      className="btn-ghost"
                      style={{ padding: '4px 8px', fontSize: '0.72rem' }}
                      onClick={() => {
                        setVocalBlob(null);
                        setVocalWaveform([]);
                        setVocalPreviewUrl('');
                      }}
                    >
                      Clear Take
                    </button>
                  </div>
                  <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)', marginBottom: 6 }}>
                    Used strictly as your voice tone &amp; pitch reference — the AI will generate brand-new vocal performances singing/rapping your submitted lyrics.
                  </div>
                  <WaveformCanvas peaks={vocalWaveform} accentHex="#00e5ff" height={44} />
                  {vocalPreviewUrl && (
                    <audio controls playsInline src={vocalPreviewUrl} style={{ width: '100%', height: 34, marginTop: 8 }} />
                  )}
                </div>
              )}

              {/* Explicit Voice Owner Consent (Required before AI voice replication!) */}
              <label
                style={{
                  display: 'flex',
                  gap: 10,
                  alignItems: 'flex-start',
                  fontSize: '0.8rem',
                  cursor: 'pointer',
                  padding: 11,
                  borderRadius: 10,
                  marginTop: 12,
                  background: 'rgba(168,85,247,0.08)',
                  border: '1px solid rgba(168,85,247,0.35)',
                }}
              >
                <input
                  id="records-voice-consent-checkbox"
                  type="checkbox"
                  checked={voiceRefConsent || Boolean(voiceProfile?.consentGranted && voiceProfile?.status === 'active')}
                  onChange={(e) => setVoiceRefConsent(e.target.checked)}
                  style={{ marginTop: 3 }}
                />
                <span>
                  <strong>Voice Owner Consent (Required):</strong> I confirm this recording is strictly my own voice (or I have explicit permission from the voice owner) and I authorize Clout Records AI to replicate this voice to sing/rap my submitted lyrics.
                </span>
              </label>

              <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 14 }}>
                <button type="button" className="btn-ghost" onClick={() => setWizardStep(4)}>← Back</button>
                <button
                  type="button"
                  className="btn-glow"
                  disabled={!vocalBlob || !(voiceRefConsent || Boolean(voiceProfile?.consentGranted && voiceProfile?.status === 'active'))}
                  onClick={() => setWizardStep(6)}
                >
                  Next: Studio Controls &amp; Mix →
                </button>
              </div>
            </div>
          )}

          {/* STEP 6: STUDIO CONTROLS (GENRE, AUTOTUNE, ENERGY, MELODY, CLARITY, HARMONIES, REVERB, DELAY, VOLUMES) */}
          {wizardStep === 6 && (
            <div className="cq-card" style={{ padding: 20 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10, alignItems: 'center', marginBottom: 12 }}>
                <div>
                  <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.25rem' }}>
                    Step 6: AI Vocal Generation &amp; Studio Mix Controls
                  </h2>
                  <p style={{ fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
                    Dial in Genre, Auto-Tune, Vocal Energy, Melody Complexity, Clarity, Harmonies, Reverb, Delay &amp; Mix Volumes.
                  </p>
                </div>
                <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                  <select
                    aria-label="Genre"
                    className="cq-select"
                    style={{ padding: '6px 10px', fontSize: '0.8rem' }}
                    value={genre}
                    onChange={(e) => {
                      const g = e.target.value as MusicGenre;
                      setGenre(g);
                      setBpm(GENRE_METADATA[g].defaultBpm);
                    }}
                  >
                    {MUSIC_GENRES.map((g) => (
                      <option key={g} value={g}>Genre: {g}</option>
                    ))}
                  </select>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: '0.8rem', fontWeight: 700, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={fx.autoAiMix}
                      onChange={(e) => setFx((prev) => ({ ...prev, autoAiMix: e.target.checked }))}
                    />
                    Auto Genre Mastering
                  </label>
                </div>
              </div>

              {/* 10 Vocal Presets Grid */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(175px, 1fr))', gap: 8, marginBottom: 16 }}>
                {VOCAL_PRESETS.map((p) => {
                  const selected = presetId === p.id;
                  const unlocked = p.tier === 'free' || (wallet?.unlockedPresets || []).includes(p.id);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        if (!unlocked) {
                          onNotify(`"${p.name}" is in the Pro Vocal Presets Bundle. Unlock it anytime in Credits & Upgrades!`, true);
                          setActiveTab('upgrades');
                          return;
                        }
                        setPresetId(p.id);
                        setFx((prev) => ({
                          ...p.defaults,
                          vocalEnergy: prev.vocalEnergy ?? 74,
                          melodyComplexity: prev.melodyComplexity ?? 68,
                          vocalClarity: prev.vocalClarity ?? 78,
                          harmonyIntensity: p.defaults.harmoniesMix,
                          vocalVolume: prev.vocalVolume ?? 100,
                          instrumentalVolume: prev.instrumentalVolume ?? 100,
                          autoAiMix: prev.autoAiMix,
                        }));
                      }}
                      style={{
                        padding: 11,
                        borderRadius: 11,
                        textAlign: 'left',
                        background: selected ? `${p.accentHex}24` : 'rgba(255,255,255,0.03)',
                        border: selected ? `2px solid ${p.accentHex}` : '1px solid rgba(255,255,255,0.1)',
                        opacity: unlocked ? 1 : 0.72,
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span style={{ fontWeight: 800, fontSize: '0.84rem', color: p.accentHex }}>{p.name}</span>
                        {!unlocked && <Lock size={12} color="#f5c542" />}
                      </div>
                      <div style={{ fontSize: '0.69rem', color: 'var(--text-secondary)', marginTop: 3 }}>{p.tagline}</div>
                    </button>
                  );
                })}
              </div>

              {/* All Required Studio Controls + Pro Auto-Tune & Mix Sliders */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(195px, 1fr))', gap: 12 }}>
                {[
                  { label: `Auto-Tune Strength (${fx.autotuneIntensity}%)`, key: 'autotuneIntensity' as const, min: 0, max: 100, step: 1, def: 84 },
                  { label: `Retune Speed (${fx.retuneSpeedMs} ms)`, key: 'retuneSpeedMs' as const, min: 2, max: 120, step: 1, def: 12 },
                  { label: `Humanize / Vibrato (${fx.humanize ?? 34}%)`, key: 'humanize' as const, min: 0, max: 100, step: 1, def: 34 },
                  { label: `Vocal Energy (${fx.vocalEnergy ?? 74}%)`, key: 'vocalEnergy' as const, min: 0, max: 100, step: 1, def: 74 },
                  { label: `Melody Complexity (${fx.melodyComplexity ?? 68}%)`, key: 'melodyComplexity' as const, min: 0, max: 100, step: 1, def: 68 },
                  { label: `Vocal Clarity (${fx.vocalClarity ?? 78}%)`, key: 'vocalClarity' as const, min: 0, max: 100, step: 1, def: 78 },
                  { label: `Harmony Intensity (${fx.harmonyIntensity ?? fx.harmoniesMix}%)`, key: 'harmonyIntensity' as const, min: 0, max: 100, step: 1, def: 48 },
                  { label: `Vocal Doubling (${fx.vocalDoubling}%)`, key: 'vocalDoubling' as const, min: 0, max: 100, step: 1, def: 44 },
                  { label: `Reverb (${fx.reverbMix}%)`, key: 'reverbMix' as const, min: 0, max: 100, step: 1, def: 32 },
                  { label: `Delay (${fx.delayMix}%)`, key: 'delayMix' as const, min: 0, max: 100, step: 1, def: 26 },
                  { label: `Vocal Volume (${fx.vocalVolume ?? 100}%)`, key: 'vocalVolume' as const, min: 25, max: 150, step: 1, def: 100 },
                  { label: `Instrumental Volume (${fx.instrumentalVolume ?? 100}%)`, key: 'instrumentalVolume' as const, min: 25, max: 150, step: 1, def: 100 },
                  { label: `Compression (${fx.compression}%)`, key: 'compression' as const, min: 0, max: 100, step: 1, def: 72 },
                  { label: `De-Esser (${fx.deEsser}%)`, key: 'deEsser' as const, min: 0, max: 100, step: 1, def: 58 },
                  { label: `EQ Low (${fx.eqLowDb > 0 ? '+' : ''}${fx.eqLowDb} dB)`, key: 'eqLowDb' as const, min: -6, max: 6, step: 0.5, def: 0 },
                  { label: `EQ Mid (${fx.eqMidDb > 0 ? '+' : ''}${fx.eqMidDb} dB)`, key: 'eqMidDb' as const, min: -6, max: 6, step: 0.5, def: 1.5 },
                  { label: `EQ High / Air (${fx.eqHighDb > 0 ? '+' : ''}${fx.eqHighDb} dB)`, key: 'eqHighDb' as const, min: -6, max: 6, step: 0.5, def: 2.5 },
                ].map((ctrl) => (
                  <label key={ctrl.key} style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: '0.76rem', color: 'var(--text-secondary)' }}>
                    <span>{ctrl.label}</span>
                    <input
                      type="range"
                      min={ctrl.min}
                      max={ctrl.max}
                      step={ctrl.step}
                      value={Number(fx[ctrl.key] ?? ctrl.def)}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        setFx((prev) => ({
                          ...prev,
                          [ctrl.key]: val,
                          ...(ctrl.key === 'harmonyIntensity' ? { harmoniesMix: val } : {}),
                          autoAiMix: false,
                        }));
                      }}
                      style={{ width: '100%', accentColor: '#a855f7' }}
                    />
                  </label>
                ))}
              </div>

              {/* Generation Speed Mode Selector */}
              <div
                style={{
                  marginTop: 18,
                  padding: 14,
                  borderRadius: 12,
                  background: 'rgba(12,16,32,0.72)',
                  border: '1px solid rgba(0,229,255,0.28)',
                }}
              >
                <div style={{ fontSize: '0.78rem', fontWeight: 800, color: '#00e5ff', marginBottom: 8, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                  Choose Generation Mode
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(185px, 1fr))', gap: 9 }}>
                  {[
                    {
                      id: 'quick_preview' as GenerationMode,
                      name: 'Quick Preview',
                      badge: '15s Vocals',
                      desc: 'Generate ~15 seconds of brand-new AI vocals + Auto-Tune to audition your melody fast.',
                      accent: '#22c55e',
                    },
                    {
                      id: 'fast_single' as GenerationMode,
                      name: 'Fast Mode',
                      badge: '1 Full Song',
                      desc: 'Generate 1 complete full-length mastered song (48 kHz 24-bit WAV + 320 kbps MP3).',
                      accent: '#00e5ff',
                    },
                    {
                      id: 'studio_triple' as GenerationMode,
                      name: 'Studio Mode',
                      badge: '3 Full Songs',
                      desc: 'Generate 3 unique full-length songs with distinct flows, harmonies, and studio mixes.',
                      accent: '#f5c542',
                    },
                  ].map((opt) => {
                    const active = generationMode === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        id={`records-mode-${opt.id}`}
                        onClick={() => setGenerationMode(opt.id)}
                        style={{
                          padding: 11,
                          borderRadius: 11,
                          textAlign: 'left',
                          background: active ? `${opt.accent}20` : 'rgba(255,255,255,0.03)',
                          border: active ? `2px solid ${opt.accent}` : '1px solid rgba(255,255,255,0.1)',
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                          <span style={{ fontWeight: 800, fontSize: '0.86rem', color: active ? '#fff' : opt.accent }}>
                            {opt.name}
                          </span>
                          <span
                            style={{
                              fontSize: '0.67rem',
                              fontWeight: 800,
                              padding: '2px 7px',
                              borderRadius: 999,
                              background: `${opt.accent}26`,
                              color: opt.accent,
                            }}
                          >
                            {opt.badge}
                          </span>
                        </div>
                        <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', marginTop: 4, lineHeight: 1.38 }}>
                          {opt.desc}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 16, flexWrap: 'wrap', gap: 8 }}>
                <button type="button" className="btn-ghost" onClick={() => setWizardStep(5)}>← Back</button>
                <button
                  type="button"
                  id="records-generate-3-songs-btn"
                  className="btn-gold"
                  style={{ padding: '11px 20px', fontSize: '0.92rem' }}
                  onClick={() => void handleGenerateThreeSongs()}
                >
                  <Wand2 size={16} />{' '}
                  {generationMode === 'quick_preview'
                    ? 'Generate 15s Quick Preview'
                    : generationMode === 'fast_single'
                      ? 'Generate 1 Full Mastered Song'
                      : 'Generate 3 Unique Mastered Songs'}
                </button>
              </div>
            </div>
          )}

          {/* STEP 7: REAL BACKGROUND JOB PROGRESS + COMPLETED DOWNLOADABLE SONGS */}
          {wizardStep === 7 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              {activeJob && activeJob.status !== 'completed' && (() => {
                const isError = activeJob.status === 'failed';
                const isCancelled = activeJob.status === 'cancelled';
                const isActive = activeJob.status === 'queued' || activeJob.status === 'running';
                const secs = isActive ? Math.max(elapsedClockSec, activeJob.elapsedSec || 0) : (activeJob.elapsedSec || 0);
                const elapsedLabel = formatDurationClock(secs);
                const etaSec = typeof activeJob.estimatedRemainingSec === 'number' ? activeJob.estimatedRemainingSec : null;
                const etaLabel = isActive && etaSec != null && etaSec > 0 ? `~${formatDurationClock(etaSec)}` : null;
                const jobMode = activeJob.generationMode || generationMode;
                const targetCount = activeJob.targetVersionsCount ?? (jobMode === 'studio_triple' ? 3 : 1);
                const stageLabel = String(activeJob.stage || 'running').replace(/_/g, ' ').toUpperCase();
                const uniqueLogs = (activeJob.logs || []).filter((line, idx, arr) => idx === 0 || line !== arr[idx - 1]).slice(-6);
                const ff = activeJob.ffmpegProgress;
                const savedStems = activeJob.savedVocalVersions || [];
                const activeHeading =
                  jobMode === 'quick_preview'
                    ? 'Generating Your 15s Quick Preview...'
                    : targetCount === 1
                      ? 'Generating Your Mastered AI Song...'
                      : 'Generating Your 3 Unique AI Songs...';
                return (
                  <div className="cq-card" style={{ padding: 20, borderColor: isError ? '#ff4d6d' : isCancelled ? '#f5c542' : '#00e5ff' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
                      <div>
                        <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.18rem' }}>
                          {isError ? 'Generation Error' : isCancelled ? 'Generation Cancelled' : activeHeading}
                        </h2>
                        <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)', marginTop: 2 }}>
                          Stage: <strong>{stageLabel}</strong> • Elapsed: <strong>{elapsedLabel}</strong>
                          {etaLabel ? <> • Est. Remaining: <strong style={{ color: '#00e5ff' }}>{etaLabel}</strong></> : null}
                          {typeof activeJob.completedVersions === 'number' && activeJob.completedVersions > 0
                            ? ` • ${activeJob.completedVersions}/${targetCount} ${targetCount === 1 ? 'song' : 'songs'} ready`
                            : ''}
                          {savedStems.length > 0
                            ? ` • Vocals saved: Song ${savedStems.join(', ')}`
                            : ''}
                        </div>
                      </div>
                      <span className="cq-pill blue">{activeJob.progress}%</span>
                    </div>
                    <div style={{ height: 12, borderRadius: 999, background: 'rgba(255,255,255,0.08)', overflow: 'hidden', marginBottom: 10 }}>
                      <div
                        style={{
                          width: `${activeJob.progress}%`,
                          height: '100%',
                          background: isError
                            ? '#ff4d6d'
                            : isCancelled
                            ? '#f5c542'
                            : 'linear-gradient(90deg, #a855f7, #00e5ff, #f5c542)',
                          transition: 'width 0.35s ease',
                        }}
                      />
                    </div>
                    <div style={{ fontSize: '0.86rem', color: isError ? '#ff4d6d' : 'var(--text-primary)', marginBottom: 8 }}>
                      {activeJob.message}
                    </div>
                    {isActive && ff && ff.active && (
                      <div
                        style={{
                          padding: '9px 11px',
                          borderRadius: 10,
                          background: 'rgba(0,229,255,0.08)',
                          border: '1px solid rgba(0,229,255,0.28)',
                          marginBottom: 10,
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.73rem', marginBottom: 5, gap: 8 }}>
                          <span style={{ color: '#00e5ff', fontWeight: 700 }}>
                            FFmpeg Mastering{ff.versionIndex ? ` (Song ${ff.versionIndex})` : ''}: {ff.stepLabel || 'Processing audio'}
                          </span>
                          <span style={{ color: 'var(--text-secondary)', fontWeight: 700 }}>
                            {ff.percent ?? 0}%
                            {ff.totalSec ? ` • ${(ff.outTimeSec ?? 0).toFixed(1)}s / ${ff.totalSec.toFixed(1)}s` : ''}
                            {ff.speed ? ` • ${ff.speed}` : ''}
                          </span>
                        </div>
                        <div style={{ height: 6, borderRadius: 999, background: 'rgba(255,255,255,0.1)', overflow: 'hidden' }}>
                          <div
                            style={{
                              width: `${Math.max(0, Math.min(100, ff.percent ?? 0))}%`,
                              height: '100%',
                              background: 'linear-gradient(90deg, #00e5ff, #22c55e)',
                              transition: 'width 0.25s ease',
                            }}
                          />
                        </div>
                      </div>
                    )}
                    <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)', display: 'flex', flexDirection: 'column', gap: 3 }}>
                      {uniqueLogs.map((line, i) => (
                        <div key={i}>• {line}</div>
                      ))}
                    </div>
                    {(isError || isCancelled) && (vocalBlob || lyrics.trim().length > 0 || customBeatBlob) && (
                      <div
                        style={{
                          marginTop: 10,
                          padding: '8px 11px',
                          borderRadius: 9,
                          background: 'rgba(34,197,94,0.09)',
                          border: '1px solid rgba(34,197,94,0.32)',
                          fontSize: '0.75rem',
                          color: '#86efac',
                        }}
                      >
                        Preserved safely:{' '}
                        {[
                          vocalBlob ? `Voice (${vocalName || 'recording'})` : null,
                          lyrics.trim() ? `Lyrics (${lyrics.trim().split(/\s+/).length} words)` : null,
                          customBeatBlob ? `Beat (${customBeatName || 'custom'})` : null,
                        ]
                          .filter(Boolean)
                          .join(' • ')}
                        . Failed generations never charge credits.
                      </div>
                    )}
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 12 }}>
                      {isActive && (
                        <button type="button" className="btn-danger" onClick={() => void handleCancelGeneration()}>
                          Cancel Generation
                        </button>
                      )}
                      {(isError || isCancelled) && (
                        <>
                          {(activeJob.canRetryMastering || activeJob.canResume) && activeJob.jobId !== 'failed_init' && (
                            <button
                              type="button"
                              className="btn-gold"
                              onClick={() => void handleRetryMastering(activeJob.jobId)}
                            >
                              {activeJob.canRetryMastering
                                ? 'Retry Mastering (Keep Synthesized Vocals)'
                                : 'Resume From Saved Progress'}
                            </button>
                          )}
                          <button
                            type="button"
                            className={activeJob.canRetryMastering || activeJob.canResume ? 'btn-ghost' : 'btn-gold'}
                            onClick={() => void handleGenerateThreeSongs()}
                          >
                            {activeJob.canRetryMastering || activeJob.canResume ? 'Start Fresh Generation' : 'Retry Generation'}
                          </button>
                          <button type="button" className="btn-ghost" onClick={() => setWizardStep(5)}>
                            Back to Vocals &amp; Beat
                          </button>
                          <button type="button" className="btn-ghost" onClick={() => setWizardStep(2)}>
                            Edit Lyrics
                          </button>
                        </>
                      )}
                    </div>
                    {isActive && (
                      <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', marginTop: 8 }}>
                        Synthesized vocals &amp; completed songs are saved immediately — play and download each song as soon as it finishes.
                      </div>
                    )}
                  </div>
                );
              })()}

              {generatedSong && (() => {
                const targetCount = activeJob?.targetVersionsCount ?? (generatedSong.versions.length >= 2 ? 3 : generatedSong.versions.length);
                const stillRunning = activeJob && (activeJob.status === 'queued' || activeJob.status === 'running');
                const badgeText = !stillRunning
                  ? `${generatedSong.versions.length} MASTERED ${generatedSong.versions.length === 1 ? 'SONG' : 'VERSIONS'} READY`
                  : `${generatedSong.versions.length}/${targetCount} MASTERED READY (REMAINING PROCESSING...)`;
                return (
                <>
                  <div className="cq-card" style={{ padding: 16, borderColor: 'rgba(34,197,94,0.45)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                      <div>
                        <span className="cq-pill gold" style={{ marginBottom: 4 }}>
                          {badgeText}
                        </span>
                        <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.3rem' }}>{generatedSong.title}</h2>
                        <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginTop: 2 }}>
                          Genre: {generatedSong.genre} • Locked Key: <strong>{generatedSong.musicalKey} {generatedSong.musicalScale}</strong> • {generatedSong.bpm} BPM
                          {generatedSong.instrumentalAnalysis ? ` (Beat detected: ${generatedSong.instrumentalAnalysis.detectedBpm} BPM, ${generatedSong.instrumentalAnalysis.detectedKey} ${generatedSong.instrumentalAnalysis.detectedScale})` : ` (Vocal median: ${generatedSong.vocalAnalysis.medianPitchHz} Hz)`}
                        </div>
                        {generatedSong.songStructure?.sections && generatedSong.songStructure.sections.length > 0 && (
                          <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', marginTop: 6 }}>
                            {generatedSong.songStructure.sections.map((sec, idx) => (
                              <span
                                key={idx}
                                className="cq-pill muted"
                                style={{
                                  fontSize: '0.65rem',
                                  padding: '2px 7px',
                                  color: sec.type === 'chorus' || sec.type === 'hook' ? '#f5c542' : 'var(--text-secondary)',
                                }}
                              >
                                {sec.label} ({sec.startSec.toFixed(1)}–{sec.endSec.toFixed(1)}s)
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                        <input
                          className="cq-input"
                          style={{ width: 170, padding: '6px 10px', fontSize: '0.8rem' }}
                          placeholder="Rename song..."
                          value={renameDrafts[generatedSong.id] ?? generatedSong.title}
                          onChange={(e) => setRenameDrafts((d) => ({ ...d, [generatedSong.id]: e.target.value }))}
                        />
                        <button
                          type="button"
                          className="btn-ghost"
                          style={{ padding: '7px 10px', fontSize: '0.76rem' }}
                          onClick={() => void handleUpdateSong(generatedSong.id, { title: renameDrafts[generatedSong.id] ?? generatedSong.title })}
                        >
                          <Edit3 size={13} /> Rename
                        </button>
                        <button
                          type="button"
                          className="btn-danger"
                          style={{ padding: '7px 10px', fontSize: '0.76rem' }}
                          onClick={() => void handleDeleteSong(generatedSong.id, generatedSong.title)}
                        >
                          <Trash2 size={13} /> Delete
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Three Completed Downloadable Songs Grid */}
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(305px, 1fr))', gap: 14 }}>
                    {generatedSong.versions.map((ver) => (
                      <SongVersionCard
                        key={ver.versionIndex}
                        songTitle={generatedSong.title}
                        version={ver}
                        isPublishedVersion={generatedSong.visibility === 'published' && generatedSong.publishedVersionIndex === ver.versionIndex}
                        regenerating={regeneratingKey === `${generatedSong.id}_${ver.versionIndex}`}
                        onRegenerate={() => void handleRegenerateVersion(generatedSong.id, ver.versionIndex)}
                        onSavePrivate={() => void handleUpdateSong(generatedSong.id, { visibility: 'private' })}
                        onPublishVersion={() =>
                          void handleUpdateSong(generatedSong.id, {
                            visibility: 'published',
                            publishedVersionIndex: ver.versionIndex,
                          })
                        }
                      />
                    ))}
                  </div>
                </>
                );
              })()}

              {!activeJob && !generatedSong && (
                <div className="cq-card" style={{ padding: 22, textAlign: 'center' }}>
                  <p style={{ color: 'var(--text-secondary)', marginBottom: 14 }}>
                    Complete Steps 1–6 (Title, Original Lyrics, Genre, Mood/Tempo, Vocal Recording, and AutoTune Preset), then choose Quick Preview, Fast Mode, or Studio Mode.
                  </p>
                  <button type="button" className="btn-gold" onClick={() => void handleGenerateThreeSongs()}>
                    <Wand2 size={16} />{' '}
                    {generationMode === 'quick_preview'
                      ? 'Generate 15s Quick Preview Now'
                      : generationMode === 'fast_single'
                        ? 'Generate 1 Full Song Now'
                        : 'Generate 3 Unique Songs Now'}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ==================================================================== */}
      {/* TAB 2: ADVANCED MULTITRACK RECORDING INTERFACE (PRO DAW)             */}
      {/* ==================================================================== */}
      {activeTab === 'daw' && (
        <MultitrackStudio
          bpm={bpm}
          musicalKey={musicalKey}
          musicalScale={musicalScale}
          onChangeBpm={setBpm}
          onChangeKey={(k, s) => {
            setMusicalKey(k);
            setMusicalScale(s);
          }}
          onSendToAiCreator={({ vocalBlob: vBlob, vocalName: vName, beatBlob: bBlob, beatName: bName }) => {
            if (vBlob) {
              setVocalBlob(vBlob);
              setVocalName(vName || 'DAW Vocal Mix');
              setVocalPreviewUrl(URL.createObjectURL(vBlob));
            }
            if (bBlob) {
              setCustomBeatBlob(bBlob);
              setCustomBeatName(bName || 'DAW Beat');
            }
            setActiveTab('creator');
            setWizardStep(songTitle.trim().length < 2 ? 1 : lyrics.trim().length < 8 ? 2 : 6);
            onNotify('Multitrack DAW audio loaded into AI Song Creator!');
          }}
          onNotify={onNotify}
        />
      )}

      {/* ==================================================================== */}
      {/* TAB 3: MY SONGS LIBRARY & ALBUMS                                     */}
      {/* ==================================================================== */}
      {activeTab === 'library' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {!currentUserId ? (
            <div className="cq-card" style={{ padding: 24, textAlign: 'center' }}>
              <p style={{ color: 'var(--text-secondary)', marginBottom: 12 }}>Sign in with Google to view your private &amp; published Clout Records songs and albums.</p>
              <button type="button" className="btn-glow" onClick={onSignIn}>Sign In</button>
            </div>
          ) : (
            <>
              {/* Create Album Form */}
              <form className="cq-card" style={{ padding: 16 }} onSubmit={handleCreateAlbum}>
                <h3 style={{ fontFamily: 'var(--font-display)', fontSize: '1.08rem', marginBottom: 10, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Plus size={16} color="#a855f7" /> Create a Music Album
                </h3>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
                  <input className="cq-input" placeholder="Album title" value={albumTitle} onChange={(e) => setAlbumTitle(e.target.value)} required />
                  <input className="cq-input" placeholder="Short description" value={albumDesc} onChange={(e) => setAlbumDesc(e.target.value)} />
                  <select className="cq-select" value={albumGenre} onChange={(e) => setAlbumGenre(e.target.value as MusicGenre)}>
                    {MUSIC_GENRES.map((g) => <option key={g} value={g}>{g}</option>)}
                  </select>
                </div>
                {mySongs.length > 0 && (
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 10 }}>
                    {mySongs.map((s) => {
                      const picked = albumSelectedSongs.includes(s.id);
                      return (
                        <button
                          key={s.id}
                          type="button"
                          className={`cq-chip ${picked ? 'active' : ''}`}
                          onClick={() =>
                            setAlbumSelectedSongs((prev) => (picked ? prev.filter((x) => x !== s.id) : [...prev, s.id]))
                          }
                        >
                          {picked ? '✓ ' : '+ '} {s.title}
                        </button>
                      );
                    })}
                  </div>
                )}
                <button type="submit" className="btn-glow" style={{ marginTop: 10 }}>
                  <Disc3 size={14} /> Release Album
                </button>
              </form>

              {/* My Songs */}
              {mySongs.length === 0 ? (
                <div className="cq-card" style={{ padding: 24, textAlign: 'center', color: 'var(--text-secondary)' }}>
                  You haven&apos;t generated any songs yet. Head to the <strong>AI Song Creator</strong> tab to produce your first 3 tracks!
                </div>
              ) : (
                mySongs.map((song) => (
                  <div key={song.id} className="cq-card" style={{ padding: 16 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 12 }}>
                      <div>
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                          <strong style={{ fontSize: '1.08rem' }}>{song.title}</strong>
                          <span className="cq-pill purple">{song.genre}</span>
                          <span className={`cq-pill ${song.visibility === 'published' ? 'blue' : 'muted'}`}>
                            {song.visibility === 'published' ? 'Published' : 'Private'}
                          </span>
                        </div>
                        <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: 2 }}>
                          {song.bpm} BPM • {song.musicalKey} {song.musicalScale} • {song.playsCount} plays • {song.likesCount} likes
                        </div>
                      </div>

                      <div style={{ display: 'flex', gap: 7, flexWrap: 'wrap', alignItems: 'center' }}>
                        <input
                          className="cq-input"
                          style={{ width: 155, padding: '5px 8px', fontSize: '0.76rem' }}
                          value={renameDrafts[song.id] ?? song.title}
                          onChange={(e) => setRenameDrafts((d) => ({ ...d, [song.id]: e.target.value }))}
                        />
                        <button
                          type="button"
                          className="btn-ghost"
                          style={{ padding: '5px 9px', fontSize: '0.74rem' }}
                          onClick={() => void handleUpdateSong(song.id, { title: renameDrafts[song.id] ?? song.title })}
                        >
                          <Edit3 size={12} /> Rename
                        </button>
                        <button
                          type="button"
                          className="btn-danger"
                          style={{ padding: '5px 9px', fontSize: '0.74rem' }}
                          onClick={() => void handleDeleteSong(song.id, song.title)}
                        >
                          <Trash2 size={12} /> Delete
                        </button>
                      </div>
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(290px, 1fr))', gap: 12 }}>
                      {song.versions.map((ver) => (
                        <SongVersionCard
                          key={ver.versionIndex}
                          songTitle={song.title}
                          version={ver}
                          isPublishedVersion={song.visibility === 'published' && song.publishedVersionIndex === ver.versionIndex}
                          regenerating={regeneratingKey === `${song.id}_${ver.versionIndex}`}
                          onRegenerate={() => void handleRegenerateVersion(song.id, ver.versionIndex)}
                          onSavePrivate={() => void handleUpdateSong(song.id, { visibility: 'private' })}
                          onPublishVersion={() =>
                            void handleUpdateSong(song.id, {
                              visibility: 'published',
                              publishedVersionIndex: ver.versionIndex,
                            })
                          }
                        />
                      ))}
                    </div>
                  </div>
                ))
              )}
            </>
          )}
        </div>
      )}

      {/* ==================================================================== */}
      {/* TAB 4: AI VOICE AUTHORIZATION & CONSENT                              */}
      {/* ==================================================================== */}
      {activeTab === 'voice_ai' && (
        <div className="cq-card" style={{ padding: 20 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10, marginBottom: 12 }}>
            <div>
              <span className="cq-pill blue" style={{ marginBottom: 6 }}>
                <ShieldCheck size={12} /> STRICT VOICE CONSENT &amp; ANTI-IMPERSONATION
              </span>
              <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.25rem' }}>
                Private AI Voice Authorization Profile
              </h2>
            </div>
            <span className="cq-pill purple">
              Provider: {providerStatus?.voiceSynthesis.voiceCloningAvailable ? 'ElevenLabs Authorized Voice API' : 'Authorized Vocal DSP Mode'}
            </span>
          </div>

          <p style={{ fontSize: '0.84rem', color: 'var(--text-secondary)', lineHeight: 1.55, marginBottom: 14 }}>
            Create a private voice profile using <strong>strictly your own authorized voice recordings</strong>. Unauthorized celebrity voice cloning or impersonation is strictly blocked.{' '}
            {!providerStatus?.voiceSynthesis.voiceCloningAvailable && (
              <>
                External cloud voice synthesis is currently operating in <strong>Authorized Vocal DSP Fallback Mode</strong> — your real recorded performance is pitch-corrected, harmonized, and mastered directly over generated or imported instrumentals without synthetic imitation.
              </>
            )}
          </p>

          {voiceProfile ? (
            <div style={{ padding: 16, borderRadius: 14, background: 'rgba(34,197,94,0.1)', border: '1px solid rgba(34,197,94,0.45)' }}>
              <div style={{ fontWeight: 800, fontSize: '1rem', color: '#22c55e', marginBottom: 4 }}>
                <CheckCircle2 size={16} style={{ verticalAlign: 'middle', marginRight: 6 }} />
                Active Authorized Voice Profile: {voiceProfile.displayName}
              </div>
              <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: 8 }}>
                Mode: {voiceProfile.provider === 'elevenlabs' ? 'ElevenLabs Private Voice' : 'Authorized Vocal DSP Calibration'} • Sample Length: {voiceProfile.sampleDurationSec}s • Consent Signed: {new Date(voiceProfile.consentTimestamp).toLocaleString()}
              </div>
              <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)', marginBottom: 12 }}>
                Statement on record: &ldquo;{voiceProfile.consentStatement}&rdquo;
              </div>
              <button type="button" className="btn-danger" onClick={() => void handleDeleteVoiceProfile()}>
                <Trash2 size={15} /> Permanently Delete Voice Profile &amp; All Recordings
              </button>
            </div>
          ) : (
            <form onSubmit={handleCreateVoiceProfile} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="cq-field">
                <label className="cq-label">Your Artist Voice Profile Name (No Celebrity Names)</label>
                <input
                  className="cq-input"
                  placeholder="e.g. My Official Studio Voice"
                  value={voiceName}
                  onChange={(e) => setVoiceName(e.target.value)}
                  required
                />
              </div>

              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                <button
                  type="button"
                  className={voiceRecording ? 'btn-danger' : 'btn-glow'}
                  onClick={() => void handleRecordVoiceSampleToggle()}
                >
                  {voiceRecording ? <Square size={15} /> : <Mic size={15} />}
                  {voiceRecording ? 'Stop Voice Sample' : 'Record Voice Sample'}
                </button>
                <label className="btn-ghost" style={{ padding: '9px 14px', cursor: 'pointer' }}>
                  <Upload size={14} /> Upload Your Own Voice Sample
                  <input
                    type="file"
                    accept="audio/*,.wav,.mp3,.m4a,.aac,.ogg,.flac,.webm,audio/wav,audio/x-wav,audio/mpeg,audio/mp4"
                    style={{ display: 'none' }}
                    onChange={(e) => {
                      const f = e.target.files?.[0] || null;
                      if (f) {
                        setVoiceSampleBlob(f);
                        setVoiceSampleName(f.name);
                      }
                      e.currentTarget.value = '';
                    }}
                  />
                </label>
                {voiceSampleName && <span className="cq-pill blue">{voiceSampleName}</span>}
              </div>

              <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start', fontSize: '0.82rem', cursor: 'pointer', padding: 12, borderRadius: 10, background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.1)' }}>
                <input
                  type="checkbox"
                  checked={voiceConsentChecked}
                  onChange={(e) => setVoiceConsentChecked(e.target.checked)}
                  style={{ marginTop: 3 }}
                />
                <span>
                  <strong>Explicit Voice Authorization Consent:</strong> I certify that this recording is strictly my own voice (not a celebrity or another person), I consent to private processing by Clout Records, and I understand I can permanently delete my voice profile and recordings at any time.
                </span>
              </label>

              <div>
                <button type="submit" className="btn-gold" disabled={voiceSaving || !voiceConsentChecked || !voiceSampleBlob}>
                  <Fingerprint size={15} /> {voiceSaving ? 'Authorizing Voice Profile...' : 'Create Private Voice Profile'}
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {/* ==================================================================== */}
      {/* TAB 5: MUSIC SOCIAL NETWORK (CHARTS, COMPETITIONS, COLLABS, CONCERTS)*/}
      {/* ==================================================================== */}
      {activeTab === 'social' && (
        <CloutRecordsSocial
          initialSubTab={initialSocialSubTab}
          currentUserId={currentUserId}
          mySongs={mySongs}
          trendingSongs={trendingSongs}
          emergingArtists={emergingArtists}
          popularGenres={popularGenres}
          commentsBySong={commentsBySong}
          albums={albums}
          competitions={competitions}
          collaborations={collaborations}
          concerts={concerts}
          followingIds={followingIds}
          onFollowArtist={onFollowArtist}
          onSelectProfile={onSelectProfile}
          onRefreshAll={refreshAllData}
          onNotify={onNotify}
          onSignIn={onSignIn}
        />
      )}

      {/* ==================================================================== */}
      {/* TAB 6: TRANSPARENT CREDITS & STUDIO UPGRADES (MONETIZATION)          */}
      {/* ==================================================================== */}
      {activeTab === 'upgrades' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="cq-card" style={{ padding: 18 }}>
            <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.22rem', marginBottom: 6 }}>
              Free Recording Studio &amp; Optional AI Generation Credits
            </h2>
            <p style={{ fontSize: '0.84rem', color: 'var(--text-secondary)', lineHeight: 1.55, marginBottom: 12 }}>
              Multitrack recording, vocal editing, standard mixing, and WAV mixdown exports are <strong>always 100% Free</strong>. Every artist also receives <strong>{wallet?.freeDailyLimit || 3} free AI song generations per day</strong> (9 mastered tracks daily). Users are never charged without explicit authorization.
            </p>

            {/* Optional Rewarded Ad for +1 AI Generation Credit */}
            <div
              style={{
                padding: 14,
                borderRadius: 12,
                background: 'rgba(0, 229, 255, 0.08)',
                border: '1px solid rgba(0, 229, 255, 0.35)',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: 10,
              }}
            >
              <div>
                <div style={{ fontWeight: 800, color: '#00e5ff' }}>Optional Rewarded Ad → +1 Free AI Song Generation Credit</div>
                <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }}>
                  100% voluntary — earns 3 additional mastered song versions ({wallet?.rewardedAdsWatchedToday || 0}/{wallet?.rewardedAdsDailyCap || 5} claimed today).
                </div>
              </div>
              <button type="button" className="btn-glow" onClick={() => void handleClaimRewardedAdCredit()}>
                <Play size={14} /> Claim +1 Rewarded Credit
              </button>
            </div>
          </div>

          {/* Upgrade Packages Grid */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 12 }}>
            {STUDIO_UPGRADE_PACKAGES.map((pkg) => (
              <div key={pkg.id} className="cq-card" style={{ padding: 16, borderColor: `${pkg.accentHex}55`, display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span className="cq-pill" style={{ background: `${pkg.accentHex}22`, color: pkg.accentHex, fontSize: '0.68rem' }}>
                    {pkg.category.replace('_', ' ').toUpperCase()}
                  </span>
                  <strong style={{ fontSize: '1.05rem', color: '#fff' }}>${(pkg.priceUsdCents / 100).toFixed(2)}</strong>
                </div>
                <div style={{ fontWeight: 800, fontSize: '1rem' }}>{pkg.name}</div>
                <p style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', lineHeight: 1.45 }}>{pkg.description}</p>
                <ul style={{ listStyle: 'none', display: 'flex', flexDirection: 'column', gap: 4, fontSize: '0.74rem', color: 'var(--text-primary)', margin: '4px 0 8px' }}>
                  {pkg.perks.map((perk) => (
                    <li key={perk}>✓ {perk}</li>
                  ))}
                </ul>
                <button
                  type="button"
                  className="btn-gold"
                  style={{ marginTop: 'auto', width: '100%' }}
                  onClick={() => {
                    if (!currentUserId) return onSignIn();
                    setPendingUpgrade(pkg);
                    setUpgradeAuthChecked(false);
                    setUpgradePayMethod(wallet?.stripeConfigured ? 'stripe' : 'clout_coins');
                  }}
                >
                  Review &amp; Authorize Unlock
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* EXPLICIT PURCHASE AUTHORIZATION MODAL (Never charge without clear user consent!) */}
      {pendingUpgrade && (
        <div className="cq-modal-backdrop" onClick={() => setPendingUpgrade(null)}>
          <div className="cq-modal" style={{ maxWidth: 480 }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.2rem' }}>Confirm Studio Upgrade</h2>
              <button type="button" className="btn-ghost" onClick={() => setPendingUpgrade(null)}><X size={16} /></button>
            </div>
            <div style={{ padding: 12, borderRadius: 11, background: 'rgba(255,255,255,0.04)', marginBottom: 12 }}>
              <div style={{ fontWeight: 800, fontSize: '1rem' }}>{pendingUpgrade.name}</div>
              <div style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', marginTop: 3 }}>{pendingUpgrade.description}</div>
              <div style={{ fontSize: '0.92rem', color: 'var(--gold-400)', fontWeight: 800, marginTop: 6 }}>
                Price: ${(pendingUpgrade.priceUsdCents / 100).toFixed(2)} USD
                {pendingUpgrade.cloutCoinsAlt ? ` (or ${pendingUpgrade.cloutCoinsAlt} CloutCoins / Free Test Unlock)` : ''}
              </div>
            </div>

            <div className="cq-field">
              <label className="cq-label">Authorization Method</label>
              <select className="cq-select" value={upgradePayMethod} onChange={(e) => setUpgradePayMethod(e.target.value as 'clout_coins' | 'stripe')}>
                <option value="clout_coins">CloutCoins / Sandbox Studio Unlock (No Card Charged)</option>
                {wallet?.stripeConfigured && <option value="stripe">Stripe Secure Checkout (Card Payment)</option>}
              </select>
            </div>

            <label style={{ display: 'flex', gap: 9, alignItems: 'flex-start', fontSize: '0.82rem', marginBottom: 14, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={upgradeAuthChecked}
                onChange={(e) => setUpgradeAuthChecked(e.target.checked)}
                style={{ marginTop: 3 }}
              />
              <span>
                I explicitly authorize unlocking <strong>{pendingUpgrade.name}</strong> under the method selected above.
              </span>
            </label>

            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                className="btn-gold"
                style={{ flex: 1 }}
                disabled={!upgradeAuthChecked || upgradeProcessing}
                onClick={() => void handleConfirmAuthorizedUpgrade()}
              >
                {upgradeProcessing ? 'Authorizing...' : 'Authorize & Confirm'}
              </button>
              <button type="button" className="btn-ghost" onClick={() => setPendingUpgrade(null)}>Cancel</button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
