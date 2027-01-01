export const MUSIC_GENRES = [
  'Melodic rap',
  'Trap',
  'Rage',
  'Hip-hop',
  'Drill',
  'R&B',
  'Pop',
  'Afrobeat',
  'Jersey club',
  'Reggaeton',
  'Dancehall',
  'Rock',
  'EDM',
  'Soul',
  'Alternative',
] as const;

export type MusicGenre = (typeof MUSIC_GENRES)[number];

export const SONG_MOODS = [
  'Hype & Triumphant',
  'Dark & Menacing',
  'Emotional & Melancholic',
  'Smooth & Romantic',
  'Dreamy & Atmospheric',
  'Aggressive & Raw',
  'Summer Party',
  'Late-Night Drive',
  'Uplifting & Anthemic',
] as const;

export type SongMood = (typeof SONG_MOODS)[number];

export const VOCAL_STYLES = [
  'Melodic Flow',
  'Fast Cadence / Double-Time',
  'Laid-Back Pocket',
  'Aggressive Delivery',
  'Silky Croon / Falsetto',
  'Anthemic Belt',
  'Whisper / Airy',
  'Chant / Crowd Hook',
] as const;

export type VocalStyle = (typeof VOCAL_STYLES)[number];

export const MUSICAL_KEYS = [
  'C',
  'C#',
  'D',
  'D#',
  'E',
  'F',
  'F#',
  'G',
  'G#',
  'A',
  'A#',
  'B',
] as const;

export type MusicalKey = (typeof MUSICAL_KEYS)[number];
export type MusicalScale = 'minor' | 'major';

export const VOCAL_PRESET_IDS = [
  'melodic_rap',
  'clean_studio',
  'rage_vocals',
  'smooth_rnb',
  'trap_flow',
  'aggressive_drill',
  'heavy_autotune',
  'emotional_rap',
  'dreamy_vocals',
  'deep_vocals',
  'radio_ready',
] as const;

export type VocalPresetId = (typeof VOCAL_PRESET_IDS)[number];

export type MicHardwareProfileId =
  | 'iphone_mic'
  | 'wired_headphones'
  | 'usbc_headphones'
  | 'external_mic';

export interface VocalFxSettings {
  autotuneIntensity: number; // 0..100 (pitch correction strength)
  retuneSpeedMs: number; // 0..120 (ms glide speed; lower = tighter musical snap)
  humanize?: number; // 0..100 (preserves natural vibrato, onset scoop & expression)
  vocalEnergy?: number; // 0..100
  melodyComplexity?: number; // 0..100
  vocalClarity?: number; // 0..100
  harmonyIntensity?: number; // 0..100
  noiseReduction: number; // 0..100
  eqLowDb: number; // -8..8
  eqMidDb: number; // -8..8
  eqHighDb: number; // -8..8
  compression: number; // 0..100
  deEsser: number; // 0..100
  saturation?: number; // 0..100 analog warmth / controlled distortion
  reverbMix: number; // 0..100
  delayMix: number; // 0..100
  vocalDoubling: number; // 0..100
  harmoniesMix: number; // 0..100
  stereoWidth: number; // 0..100
  pitchShiftSemitones: number; // -6..6
  vocalVolume?: number; // 10..160 (%)
  instrumentalVolume?: number; // 10..160 (%)
  autoAiMix: boolean;
}

export interface VocalPresetDef {
  id: VocalPresetId;
  name: string;
  tagline: string;
  tier: 'free' | 'pro';
  accentHex: string;
  defaults: VocalFxSettings;
}

export interface MicHardwareProfileDef {
  id: MicHardwareProfileId;
  name: string;
  description: string;
  echoCancellation: boolean;
  noiseSuppression: boolean;
  autoGainControl: boolean;
  recommendedLatencyCompMs: number;
  inputGainTrim: number;
}

export interface VocalAnalysisReport {
  detectedKey: MusicalKey;
  detectedScale: MusicalScale;
  keyConfidence: number; // 0..1
  medianPitchHz: number;
  minPitchHz?: number;
  maxPitchHz?: number;
  registerLabel?: string;
  voicedRatio: number; // 0..1
  peakDb: number;
  rmsDb: number;
  durationSec: number;
  sampleRate: number;
  trimmedLeadingSec?: number;
  syncDelayMs?: number;
  rawReferenceReusedAsOutput?: boolean;
}

export interface InstrumentalAnalysisReport {
  detectedKey: MusicalKey;
  detectedScale: MusicalScale;
  keyConfidence: number;
  detectedBpm: number;
  bpmConfidence: number;
  firstBeatSec: number;
  rmsDb: number;
  durationSec: number;
}

export interface SongSectionSpan {
  type: 'intro' | 'verse' | 'pre_chorus' | 'chorus' | 'hook' | 'bridge' | 'outro';
  label: string;
  startSec: number;
  endSec: number;
  wordCount: number;
  energyScore: number;
}

export interface SongStructureReport {
  sections: SongSectionSpan[];
  hasChorusOrHook: boolean;
  totalWordCount: number;
}

export interface VersionDspSummary {
  autotuneIntensity: number;
  retuneSpeedMs: number;
  humanize?: number;
  presetApplied?: string;
  vocalEnergy?: number;
  melodyComplexity?: number;
  vocalClarity?: number;
  harmonyIntensity?: number;
  meanPitchCorrectionCents?: number;
  saturation?: number;
  reverbPreset: string;
  reverbWet: number;
  delayMs: string;
  delayWet: number;
  stereoSideLevel: number;
  genreProfile: string;
  flowStyle?: string;
  melodySample?: number[];
  linesPerformed?: number;
  aiModelStack?: string;
  harmonyVoices?: number;
  vocalBalanceTrimDb: number;
  instrumentalTrimDb?: number;
  targetMasterLufs: number;
  masterPeakDb?: number;
  masterActiveRmsDb?: number;
  syncDelayMs?: number;
  rawReferenceReused?: boolean;
  wavFormat?: string;
  mp3Format?: string;
}

export interface FfmpegLiveProgress {
  active: boolean;
  versionIndex?: number;
  stepLabel?: string;
  percent?: number;
  stepPercent?: number;
  outTimeSec?: number;
  totalSec?: number;
  speed?: string;
}

export interface SongVersionArtifact {
  versionIndex: 1 | 2 | 3;
  versionLabel: string;
  productionStyle: string;
  arrangementNotes: string;
  bpm: number;
  musicalKey: MusicalKey;
  musicalScale: MusicalScale;
  durationSec: number;
  coverArtDataUrl: string;
  waveformPeaks: number[];
  mixMp3Url: string;
  mixWavUrl: string;
  vocalsMp3Url: string;
  vocalsWavUrl: string;
  instrumentalMp3Url: string;
  instrumentalWavUrl: string;
  stemsSupported: boolean;
  providerEngine: string;
  dspSummary?: VersionDspSummary;
  generatedAt: string;
}

export interface StudioSongRecord {
  id: string;
  ownerUid: string;
  ownerName: string;
  ownerHandle: string;
  ownerAvatar?: string;
  title: string;
  lyrics: string;
  genre: MusicGenre;
  mood: SongMood;
  bpm: number;
  musicalKey: MusicalKey;
  musicalScale: MusicalScale;
  vocalStyle: VocalStyle;
  presetId: VocalPresetId;
  fxSettings: VocalFxSettings;
  vocalAnalysis: VocalAnalysisReport;
  instrumentalAnalysis?: InstrumentalAnalysisReport;
  songStructure?: SongStructureReport;
  versions: SongVersionArtifact[];
  publishedVersionIndex: 1 | 2 | 3 | null;
  visibility: 'private' | 'published';
  promoted?: boolean;
  albumId?: string;
  playsCount: number;
  likesCount: number;
  commentsCount: number;
  createdAt: string;
  updatedAt: string;
}

export type GenerationMode = 'quick_preview' | 'fast_single' | 'studio_triple';

export interface GenerationJobStatus {
  jobId: string;
  ownerUid: string;
  title?: string;
  generationMode?: GenerationMode;
  targetVersionsCount?: number;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
  stage:
    | 'queued'
    | 'analyzing_vocals'
    | 'analyzing_audio'
    | 'analyzing_voice'
    | 'generating_vocals'
    | 'pitch_correction'
    | 'generating_version_1'
    | 'generating_version_2'
    | 'generating_version_3'
    | 'mastering_exports'
    | 'completed'
    | 'cancelled'
    | 'failed';
  progress: number; // 0..100
  progressSeq?: number;
  completedVersions?: number;
  savedVocalVersions?: number[];
  canRetryMastering?: boolean;
  canResume?: boolean;
  ffmpegProgress?: FfmpegLiveProgress | null;
  stageTimings?: Record<string, unknown>;
  message: string;
  logs: string[];
  songId?: string;
  song?: StudioSongRecord;
  error?: string;
  startedAt?: string;
  elapsedSec?: number;
  estimatedRemainingSec?: number;
  createdAt: string;
  updatedAt: string;
}

export interface VoiceProfileRecord {
  uid: string;
  displayName: string;
  consentGranted: boolean;
  consentTimestamp: string;
  consentStatement: string;
  provider: 'elevenlabs' | 'authorized_dsp';
  providerVoiceId?: string;
  sampleDurationSec: number;
  status: 'active' | 'deleted';
  createdAt: string;
  updatedAt: string;
}

export interface MusicAlbumRecord {
  id: string;
  ownerUid: string;
  ownerName: string;
  ownerHandle: string;
  title: string;
  description: string;
  genre: MusicGenre;
  coverArtDataUrl: string;
  songIds: string[];
  createdAt: string;
}

export interface MusicCompetitionRecord {
  id: string;
  title: string;
  description: string;
  genre: MusicGenre | 'All Genres';
  sponsored: boolean;
  sponsorName?: string;
  prizeLabel: string;
  status: 'open' | 'voting' | 'completed';
  endsAt: string;
  entries: {
    id: string;
    songId: string;
    versionIndex: 1 | 2 | 3;
    songTitle: string;
    artistUid: string;
    artistName: string;
    artistHandle: string;
    audioUrl: string;
    coverArtDataUrl: string;
    votes: number;
    voterUids: string[];
    submittedAt: string;
  }[];
  createdAt: string;
}

export interface ArtistCollaborationRecord {
  id: string;
  creatorUid: string;
  creatorName: string;
  creatorHandle: string;
  targetUid?: string;
  targetHandle?: string;
  songId?: string;
  title: string;
  genre: MusicGenre;
  bpm: number;
  musicalKey: MusicalKey;
  neededRole: 'Verse Feature' | 'Chorus / Hook' | 'Producer / Beat' | 'Harmonies & Ad-Libs';
  notes: string;
  status: 'open' | 'accepted' | 'completed';
  collaboratorUid?: string;
  collaboratorName?: string;
  collaboratorHandle?: string;
  createdAt: string;
}

export interface VirtualConcertRecord {
  id: string;
  hostUid: string;
  hostName: string;
  hostHandle: string;
  title: string;
  venue: 'Clout Records Main Stage' | 'Clout City Rooftop Arena' | 'VIP Listening Hall';
  genre: MusicGenre;
  featuredSongId: string;
  featuredSongTitle: string;
  featuredAudioUrl: string;
  featuredCoverUrl: string;
  status: 'live' | 'scheduled' | 'ended';
  startsAt: string;
  attendeeUids: string[];
  hypeCount: number;
  createdAt: string;
}

export interface StudioSongComment {
  id: string;
  songId: string;
  authorUid: string;
  authorName: string;
  authorHandle: string;
  body: string;
  createdAt: string;
}

export interface RecordsWalletState {
  uid: string;
  aiCredits: number;
  freeDailyUsed: number;
  freeDailyLimit: number;
  rewardedAdsWatchedToday: number;
  rewardedAdsDailyCap: number;
  subscriptionTier: 'free' | 'artist_pro' | 'label_vip';
  unlockedPresets: VocalPresetId[];
  unlockedStudios: string[];
  stripeConfigured: boolean;
  updatedAt: string;
}

export interface RecordsProviderStatus {
  audioMastering: {
    engine: string;
    available: boolean;
    mp3Supported: boolean;
    wavSupported: boolean;
    wavBitDepth?: number;
    sampleRate?: number;
    rubberbandSupported: boolean;
    convolutionReverbSupported?: boolean;
    sidechainSupported?: boolean;
  };
  aiVocalGeneration?: {
    available: boolean;
    running: boolean;
    endpoint: string;
    device: string;
    cudaAvailable: boolean;
    gpuName: string | null;
    models: Record<string, string>;
    missingRequirements: string[];
  };
  musicGeneration: {
    activeProvider: string;
    configuredExternalProviders: string[];
    commercialUseReady: boolean;
    fallbackActive: boolean;
    missingExternalDependencies?: string[];
  };
  voiceSynthesis: {
    activeProvider: string;
    voiceCloningAvailable: boolean;
    consentRequired: boolean;
    impersonationBlocked: boolean;
  };
}

export interface DawTrackItem {
  id: string;
  name: string;
  role: 'instrumental' | 'lead_vocal' | 'adlib' | 'harmony';
  color: string;
  volume: number; // 0..1.5
  pan: number; // -1..1
  muted: boolean;
  solo: boolean;
  trimStartSec: number;
  trimEndSec: number; // 0 = full duration
  durationSec: number;
  waveform: number[];
  audioBlob?: Blob;
  audioBuffer?: AudioBuffer;
  objectUrl?: string;
}
