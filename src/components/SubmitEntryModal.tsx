import React, { useEffect, useRef, useState } from 'react';
import {
  Upload,
  X,
  Film,
  Camera,
  Video,
  StopCircle,
  RefreshCw,
  AlertCircle,
  CheckCircle2,
  Play,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { auth } from '../firebase';
import { insertSupabaseVideoEntry } from '../supabase';
import { Challenge, PublicProfile, Submission, Team } from '../types';
import { compressImageFile, formatBytes } from '../utils/imageCompress';
import {
  formatDuration,
  inspectVideoQuick,
  MAX_VIDEO_DURATION_SEC,
  MIN_VIDEO_DURATION_SEC,
  VideoMetadata,
} from '../utils/videoProcess';
import { ResumableVideoUploader, UploadProgressState } from '../utils/videoUpload';
import { apiRequest } from '../utils/api';

interface SubmitEntryModalProps {
  challenges: Challenge[];
  myTeams: Team[];
  currentProfile: PublicProfile | null;
  initialChallengeId?: string;
  initialMode?: 'video' | 'photo';
  onClose: () => void;
  onEnsureSignedIn: () => Promise<boolean>;
  onSubmitPhoto: (payload: {
    challengeId: string;
    caption: string;
    mediaDataUrl: string;
    originalBytes: number;
    compressedBytes: number;
    teamId?: string;
  }) => Promise<void>;
  onVideoPublished: (submission: Submission, xpEarned: number) => void;
}

const INITIAL_UPLOAD_STATE: UploadProgressState = {
  phase: 'idle',
  uploadId: null,
  uploadedBytes: 0,
  totalBytes: 0,
  uploadPct: 0,
  processingPct: 0,
  currentChunk: 0,
  totalChunks: 0,
  statusText: '',
  error: null,
};

export const SubmitEntryModal: React.FC<SubmitEntryModalProps> = ({
  challenges,
  myTeams,
  currentProfile,
  initialChallengeId,
  initialMode = 'video',
  onClose,
  onEnsureSignedIn,
  onSubmitPhoto,
  onVideoPublished,
}) => {
  const activeChallenges = challenges.filter((c) => c.status === 'active');
  const [mode, setMode] = useState<'video' | 'photo'>(initialMode);
  const [challengeId, setChallengeId] = useState(initialChallengeId || activeChallenges[0]?.id || '');
  const [caption, setCaption] = useState('');
  const [teamId, setTeamId] = useState('');

  // Photo state
  const [photoDataUrl, setPhotoDataUrl] = useState('');
  const [photoOrigBytes, setPhotoOrigBytes] = useState(0);
  const [photoCompBytes, setPhotoCompBytes] = useState(0);
  const [photoStatus, setPhotoStatus] = useState('');
  const [photoBusy, setPhotoBusy] = useState(false);

  // Video state (uploads in background while user writes caption!)
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [videoMeta, setVideoMeta] = useState<VideoMetadata | null>(null);
  const [videoPreviewUrl, setVideoPreviewUrl] = useState('');
  const [uploadState, setUploadState] = useState<UploadProgressState>(INITIAL_UPLOAD_STATE);
  const [publishing, setPublishing] = useState(false);
  const [queuedAutoPublish, setQueuedAutoPublish] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const uploaderRef = useRef<ResumableVideoUploader>(new ResumableVideoUploader());

  // Optional in-app live camera recorder state
  const [liveRecOpen, setLiveRecOpen] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [recSeconds, setRecSeconds] = useState(0);
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const liveVideoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recChunksRef = useRef<BlobPart[]>([]);
  const recTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (videoPreviewUrl) URL.revokeObjectURL(videoPreviewUrl);
      stopCameraStream();
      // Cancel unfinished upload if modal closes before publishing
      if (uploaderRef.current.getUploadId()) {
        uploaderRef.current.cancel();
      }
    };
  }, []);

  // Auto-publish if the user queued publish while uploading (or already had a caption before selecting video)
  useEffect(() => {
    if (queuedAutoPublish && uploadState.phase === 'ready' && uploadState.uploadId && !publishing) {
      setQueuedAutoPublish(false);
      void publishReadyVideo(uploadState);
    } else if (queuedAutoPublish && (uploadState.phase === 'error' || uploadState.phase === 'cancelled')) {
      setQueuedAutoPublish(false);
    }
  }, [queuedAutoPublish, uploadState, publishing]);

  const stopCameraStream = () => {
    if (recTimerRef.current) {
      window.clearInterval(recTimerRef.current);
      recTimerRef.current = null;
    }
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setIsRecording(false);
    setLiveRecOpen(false);
  };

  const resetVideoUpload = async () => {
    setQueuedAutoPublish(false);
    await uploaderRef.current.cancel();
    uploaderRef.current = new ResumableVideoUploader();
    if (videoPreviewUrl) URL.revokeObjectURL(videoPreviewUrl);
    setVideoPreviewUrl('');
    setVideoFile(null);
    setVideoMeta(null);
    setUploadState(INITIAL_UPLOAD_STATE);
    setErrorMsg('');
  };

  const handlePhotoPick = async (file?: File) => {
    if (!file) return;
    setErrorMsg('');
    setPhotoStatus('Compressing photo...');
    try {
      const res = await compressImageFile(file);
      setPhotoDataUrl(res.dataUrl);
      setPhotoOrigBytes(res.originalBytes);
      setPhotoCompBytes(res.compressedBytes);
      const savedPct = Math.max(0, Math.round((1 - res.compressedBytes / Math.max(1, res.originalBytes)) * 100));
      setPhotoStatus(`Optimized: ${formatBytes(res.originalBytes)} → ${formatBytes(res.compressedBytes)} (${savedPct}% smaller)`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Image compression failed.');
      setPhotoStatus('');
      setPhotoDataUrl('');
    }
  };

  const startBackgroundUpload = async (file: File, meta: VideoMetadata, resume = false) => {
    const signedIn = await onEnsureSignedIn();
    if (!signedIn) {
      setUploadState({
        ...INITIAL_UPLOAD_STATE,
        phase: 'error',
        totalBytes: file.size,
        error: 'Sign in with Google to start uploading your video.',
      });
      return;
    }
    await uploaderRef.current.startOrResume(
      file,
      meta,
      (nextState) => {
        setUploadState(nextState);
        if (nextState.error) setErrorMsg(nextState.error);
      },
      resume
    );
  };

  const handleVideoPick = async (file?: File) => {
    if (!file) return;
    await resetVideoUpload();
    setErrorMsg('');
    try {
      // Fast, non-blocking metadata check (max 4.5s, zero client re-encoding)
      const meta = await inspectVideoQuick(file);
      const previewUrl = URL.createObjectURL(file);
      setVideoFile(file);
      setVideoMeta(meta);
      setVideoPreviewUrl(previewUrl);
      // If user already wrote a caption before picking the video, queue auto-publish automatically!
      if (caption.trim().length >= 2) {
        setQueuedAutoPublish(true);
      }
      // Immediately start direct-to-storage resumable background upload while user writes caption!
      void startBackgroundUpload(file, meta, false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not read selected video.');
    }
  };

  const handleResumeUpload = () => {
    if (!videoFile || !videoMeta) return;
    setErrorMsg('');
    void startBackgroundUpload(videoFile, videoMeta, true);
  };

  const handleCancelUpload = async () => {
    setQueuedAutoPublish(false);
    await uploaderRef.current.cancel();
    uploaderRef.current = new ResumableVideoUploader();
    setUploadState((prev) => ({
      ...prev,
      phase: 'cancelled',
      statusText: 'Upload cancelled. You can retry or choose a different video.',
    }));
  };

  const startLiveCamera = async (facing: 'user' | 'environment' = facingMode) => {
    setErrorMsg('');
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setErrorMsg('Tap "Record Camera" above to record directly with your native iPhone or Android camera.');
      return;
    }
    const supportedMime = ['video/mp4;codecs=avc1,mp4a', 'video/mp4'].find((m) => {
      try {
        return MediaRecorder.isTypeSupported(m);
      } catch {
        return false;
      }
    });
    if (!supportedMime) {
      setErrorMsg('Tap "Record Camera" above to record MP4/MOV video with your native device camera.');
      return;
    }

    try {
      stopCameraStream();
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: facing, width: { ideal: 720 }, height: { ideal: 1280 } },
        audio: true,
      });
      streamRef.current = stream;
      setLiveRecOpen(true);
      window.setTimeout(() => {
        if (liveVideoRef.current) {
          liveVideoRef.current.srcObject = stream;
          liveVideoRef.current.play().catch(() => {});
        }
      }, 60);
    } catch {
      setErrorMsg('Camera or microphone permission was denied. You can still use "Record Camera" or upload from Camera Roll.');
    }
  };

  const beginLiveRecording = () => {
    if (!streamRef.current) return;
    const supportedMime = ['video/mp4;codecs=avc1,mp4a', 'video/mp4'].find((m) => MediaRecorder.isTypeSupported(m)) || 'video/mp4';
    recChunksRef.current = [];
    const recorder = new MediaRecorder(streamRef.current, {
      mimeType: supportedMime,
      videoBitsPerSecond: 1_200_000,
      audioBitsPerSecond: 96_000,
    });
    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) recChunksRef.current.push(ev.data);
    };
    recorder.onstop = async () => {
      const blob = new Blob(recChunksRef.current, { type: 'video/mp4' });
      stopCameraStream();
      const recordedFile = new File([blob], `cloutquest-${Date.now()}.mp4`, { type: 'video/mp4' });
      await handleVideoPick(recordedFile);
    };
    recorderRef.current = recorder;
    setRecSeconds(0);
    setIsRecording(true);
    recorder.start(500);

    recTimerRef.current = window.setInterval(() => {
      setRecSeconds((prev) => {
        const next = prev + 1;
        if (next >= MAX_VIDEO_DURATION_SEC) {
          if (recorderRef.current && recorderRef.current.state === 'recording') {
            recorderRef.current.stop();
          }
        }
        return next;
      });
    }, 1000);
  };

  const stopLiveRecording = () => {
    if (recSeconds < MIN_VIDEO_DURATION_SEC) {
      setErrorMsg(`Keep recording for at least ${MIN_VIDEO_DURATION_SEC} seconds (currently ${recSeconds}s).`);
      return;
    }
    if (recorderRef.current && recorderRef.current.state === 'recording') {
      recorderRef.current.stop();
    }
  };

  const publishReadyVideo = async (readyState: UploadProgressState) => {
    if (!readyState.uploadId || !readyState.videoUrl || !readyState.storagePath) {
      setErrorMsg('Upload is missing storage URL. Tap Resume Upload to finish.');
      return;
    }
    const selectedChallenge = activeChallenges.find((c) => c.id === challengeId) || activeChallenges[0];
    if (!selectedChallenge) {
      setErrorMsg('Please select an active challenge.');
      return;
    }
    const user = auth.currentUser;
    if (!user) {
      setErrorMsg('Please sign in with Google to publish.');
      return;
    }

    setPublishing(true);
    setErrorMsg('');
    try {
      const authorName =
        currentProfile?.displayName ||
        user.displayName ||
        (user.email ? user.email.split('@')[0] : 'Creator');
      const authorHandle =
        currentProfile?.handle ||
        authorName.toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 20) ||
        `player_${user.uid.slice(0, 6).toLowerCase()}`;
      const authorAvatar =
        currentProfile?.avatarUrl ||
        (user.photoURL && user.photoURL.startsWith('https://') ? user.photoURL : '');

      const created = await insertSupabaseVideoEntry({
        id: readyState.uploadId,
        challengeId: selectedChallenge.id,
        challengeTitle: selectedChallenge.title,
        category: selectedChallenge.category,
        authorId: user.uid,
        authorName,
        authorHandle,
        authorAvatar,
        caption: caption.trim(),
        videoUrl: readyState.videoUrl,
        storagePath: readyState.storagePath,
        posterUrl: readyState.posterUrl || '',
        mimeType: readyState.mimeType || videoMeta?.mimeType || 'video/mp4',
        durationSec: readyState.durationSec || videoMeta?.durationSec || 15,
        originalBytes: videoFile?.size || readyState.totalBytes,
        compressedBytes: readyState.finalBytes || readyState.totalBytes,
        teamId: teamId || '',
      });

      // Best-effort XP & challenge entry count credit (non-blocking, never stalls publish!)
      void apiRequest('/api/video-xp-credit', {
        method: 'POST',
        body: { challengeId: selectedChallenge.id, teamId: teamId || '' },
      }).catch(() => {});

      // Clear uploader ref so unmount cleanup does not delete the newly published cloud video
      uploaderRef.current = new ResumableVideoUploader();
      onVideoPublished(created, Number(selectedChallenge.xpReward) || 120);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not publish video.');
    } finally {
      setPublishing(false);
    }
  };

  const handleForm = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    if (!challengeId) {
      setErrorMsg('Please select an active challenge.');
      return;
    }
    if (caption.trim().length < 2) {
      setErrorMsg('Write a caption (at least 2 characters) to publish.');
      return;
    }

    if (mode === 'photo') {
      if (!photoDataUrl) {
        setErrorMsg('Please choose a photo first.');
        return;
      }
      setPhotoBusy(true);
      try {
        await onSubmitPhoto({
          challengeId,
          caption: caption.trim(),
          mediaDataUrl: photoDataUrl,
          originalBytes: photoOrigBytes,
          compressedBytes: photoCompBytes,
          teamId: teamId || undefined,
        });
        onClose();
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Photo upload failed.');
      } finally {
        setPhotoBusy(false);
      }
      return;
    }

    // Video mode
    if (!videoFile) {
      setErrorMsg('Please record or pick an MP4/MOV video (5s – 3m) first.');
      return;
    }

    if (uploadState.phase === 'ready' && uploadState.uploadId) {
      await publishReadyVideo(uploadState);
      return;
    }

    if (uploadState.phase === 'initializing' || uploadState.phase === 'uploading' || uploadState.phase === 'processing') {
      setQueuedAutoPublish(true);
      return;
    }

    if (uploadState.phase === 'error' || uploadState.phase === 'cancelled') {
      setQueuedAutoPublish(true);
      handleResumeUpload();
    }
  };

  const isUploadingOrProcessing =
    uploadState.phase === 'initializing' ||
    uploadState.phase === 'uploading' ||
    uploadState.phase === 'processing';

  const activeBarPct =
    uploadState.phase === 'processing'
      ? uploadState.processingPct
      : uploadState.phase === 'ready'
      ? 100
      : uploadState.uploadPct;

  return (
    <div className="cq-modal-backdrop" onClick={() => !publishing && !photoBusy && onClose()}>
      <div className="cq-modal" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
          <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.3rem' }}>Drop Challenge Entry</h2>
          <button className="btn-ghost" onClick={onClose} disabled={publishing || photoBusy} aria-label="Close upload modal">
            <X size={16} />
          </button>
        </div>

        {/* Short Video & Photo Switcher */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 16 }}>
          <button
            type="button"
            id="mode-video-btn"
            className={mode === 'video' ? 'btn-glow' : 'btn-ghost'}
            style={{ padding: '10px 12px', fontSize: '0.84rem' }}
            disabled={publishing || photoBusy}
            onClick={() => {
              setMode('video');
              setErrorMsg('');
            }}
          >
            <Film size={15} /> Short Video (5s–3m)
          </button>
          <button
            type="button"
            id="mode-photo-btn"
            className={mode === 'photo' ? 'btn-glow' : 'btn-ghost'}
            style={{ padding: '10px 12px', fontSize: '0.84rem' }}
            disabled={publishing || photoBusy}
            onClick={() => {
              stopCameraStream();
              setMode('photo');
              setErrorMsg('');
            }}
          >
            <Camera size={15} /> Photo Challenge
          </button>
        </div>

        {activeChallenges.length === 0 ? (
          <p style={{ color: 'var(--text-secondary)', fontSize: '0.9rem', lineHeight: 1.5 }}>
            There are no active challenges yet. Create a challenge in the Challenges tab first, then submit your video or photo entry!
          </p>
        ) : (
          <form onSubmit={handleForm}>
            {/* Challenge, Squad, and Caption ALWAYS stay unlocked so users can type while videos upload! */}
            <div className="cq-field">
              <label className="cq-label" htmlFor="entry-challenge">Select Challenge</label>
              <select
                id="entry-challenge"
                className="cq-select"
                value={challengeId}
                disabled={publishing || photoBusy}
                onChange={(e) => setChallengeId(e.target.value)}
              >
                {activeChallenges.map((c) => (
                  <option key={c.id} value={c.id}>
                    [{c.category}] {c.title} (+{c.xpReward} XP)
                  </option>
                ))}
              </select>
            </div>

            {myTeams.length > 0 && (
              <div className="cq-field">
                <label className="cq-label" htmlFor="entry-team">Credit Squad XP (Optional)</label>
                <select
                  id="entry-team"
                  className="cq-select"
                  value={teamId}
                  disabled={publishing || photoBusy}
                  onChange={(e) => setTeamId(e.target.value)}
                >
                  <option value="">Solo Entry</option>
                  {myTeams.map((t) => (
                    <option key={t.id} value={t.id}>[{t.tag}] {t.name}</option>
                  ))}
                </select>
              </div>
            )}

            {mode === 'video' ? (
              <div className="cq-field">
                <label className="cq-label">Video Clip (MP4 / MOV / iPhone HEVC • 5s to 3 min • Up to 100 MB)</label>

                {!liveRecOpen && !videoFile && (
                  <>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                      <label className="btn-gold" style={{ cursor: 'pointer', padding: '11px 10px', fontSize: '0.8rem', textAlign: 'center' }}>
                        <Video size={15} /> Record Camera
                        <input
                          id="video-camera-input"
                          type="file"
                          accept="video/mp4,video/quicktime,video/*"
                          capture="environment"
                          style={{ display: 'none' }}
                          onChange={(e) => handleVideoPick(e.target.files?.[0])}
                        />
                      </label>

                      <label className="btn-ghost" style={{ cursor: 'pointer', padding: '11px 10px', fontSize: '0.8rem', textAlign: 'center' }}>
                        <Upload size={15} /> Camera Roll
                        <input
                          id="video-roll-input"
                          type="file"
                          accept="video/mp4,video/quicktime,.mp4,.mov,.m4v"
                          style={{ display: 'none' }}
                          onChange={(e) => handleVideoPick(e.target.files?.[0])}
                        />
                      </label>
                    </div>
                    <button
                      type="button"
                      className="btn-ghost"
                      style={{ marginTop: 6, fontSize: '0.78rem', padding: '7px 10px' }}
                      onClick={() => startLiveCamera()}
                    >
                      <Camera size={14} /> Or Open In-App Live Studio Recorder
                    </button>
                  </>
                )}

                {liveRecOpen && (
                  <div style={{ borderRadius: 14, overflow: 'hidden', border: '1px solid var(--blue-400)', background: '#05050a', padding: 10 }}>
                    <video
                      ref={liveVideoRef}
                      muted
                      playsInline
                      autoPlay
                      style={{ width: '100%', maxHeight: 260, borderRadius: 10, objectFit: 'cover', background: '#000' }}
                    />
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 10, gap: 8 }}>
                      <span className="cq-pill danger">
                        {isRecording ? `REC ${formatDuration(recSeconds)} / 3:00` : 'Camera Ready (min 5s)'}
                      </span>
                      <div style={{ display: 'flex', gap: 6 }}>
                        {!isRecording ? (
                          <>
                            <button
                              type="button"
                              className="btn-ghost"
                              style={{ padding: '7px 10px', fontSize: '0.78rem' }}
                              onClick={() => {
                                const next = facingMode === 'user' ? 'environment' : 'user';
                                setFacingMode(next);
                                startLiveCamera(next);
                              }}
                            >
                              <RefreshCw size={14} /> Flip
                            </button>
                            <button type="button" className="btn-gold" style={{ padding: '7px 12px', fontSize: '0.8rem' }} onClick={beginLiveRecording}>
                              <Play size={14} /> Start REC
                            </button>
                          </>
                        ) : (
                          <button type="button" className="btn-danger" onClick={stopLiveRecording}>
                            <StopCircle size={14} /> Stop ({formatDuration(recSeconds)})
                          </button>
                        )}
                        <button type="button" className="btn-ghost" style={{ padding: '7px 10px' }} onClick={stopCameraStream}>
                          <X size={14} />
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {/* Real Upload & Server Processing Progress Card */}
                {videoFile && (
                  <div
                    style={{
                      marginTop: 8,
                      padding: 12,
                      borderRadius: 14,
                      background: 'rgba(15, 15, 30, 0.85)',
                      border: '1px solid rgba(0, 229, 255, 0.3)',
                    }}
                  >
                    {videoPreviewUrl && (
                      <video
                        src={videoPreviewUrl}
                        poster={uploadState.posterUrl || undefined}
                        controls
                        playsInline
                        preload="metadata"
                        style={{
                          width: '100%',
                          maxHeight: 230,
                          borderRadius: 10,
                          background: '#000',
                          marginBottom: 10,
                        }}
                      />
                    )}

                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                      <span style={{ fontSize: '0.78rem', fontWeight: 700, color: uploadState.phase === 'ready' ? 'var(--success)' : 'var(--blue-400)' }}>
                        {uploadState.phase === 'ready' && <CheckCircle2 size={14} style={{ display: 'inline', marginRight: 5, verticalAlign: 'text-bottom' }} />}
                        {uploadState.statusText || `Selected ${videoFile.name} (${formatBytes(videoFile.size)})`}
                      </span>
                      <span style={{ fontSize: '0.78rem', fontWeight: 800, color: 'var(--gold-400)', flexShrink: 0 }}>
                        {activeBarPct}%
                      </span>
                    </div>

                    <div className="cq-xp-track" style={{ marginBottom: 8 }}>
                      <div className="cq-xp-fill" style={{ width: `${activeBarPct}%` }} />
                    </div>

                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                      <span style={{ fontSize: '0.74rem', color: 'var(--text-secondary)' }}>
                        {uploadState.phase === 'uploading'
                          ? `Part ${uploadState.currentChunk}/${uploadState.totalChunks} • Write your caption below while uploading`
                          : uploadState.phase === 'processing'
                          ? 'Optimizing large video to crisp 720p H.264 MP4...'
                          : uploadState.phase === 'ready'
                          ? `${formatDuration(uploadState.durationSec || videoMeta?.durationSec || 15)} • Cloud Video Ready`
                          : videoMeta?.durationSec
                          ? `${formatDuration(videoMeta.durationSec)} • ${videoMeta.extension.toUpperCase()}`
                          : `${videoMeta?.extension.toUpperCase() || 'VIDEO'} • ${formatBytes(videoFile.size)}`}
                      </span>

                      <div style={{ display: 'flex', gap: 6 }}>
                        {isUploadingOrProcessing && (
                          <button type="button" className="btn-danger" style={{ padding: '5px 10px', fontSize: '0.74rem' }} onClick={handleCancelUpload}>
                            <X size={13} /> Cancel
                          </button>
                        )}
                        {(uploadState.phase === 'error' || uploadState.phase === 'cancelled') && (
                          <button type="button" className="btn-gold" style={{ padding: '5px 10px', fontSize: '0.74rem' }} onClick={handleResumeUpload}>
                            <RotateCcw size={13} /> Resume Upload
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn-ghost"
                          style={{ padding: '5px 9px', fontSize: '0.74rem' }}
                          disabled={publishing}
                          onClick={resetVideoUpload}
                        >
                          <Trash2 size={13} /> Replace
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="cq-field">
                <label className="cq-label">Upload Photo (Auto-Compressed Under 210 KB)</label>
                <label className="btn-ghost" style={{ cursor: 'pointer', justifyContent: 'center', padding: 14 }}>
                  <Upload size={16} /> Choose Photo or Take Picture
                  <input
                    type="file"
                    accept="image/*"
                    disabled={photoBusy}
                    style={{ display: 'none' }}
                    onChange={(e) => handlePhotoPick(e.target.files?.[0])}
                  />
                </label>
                {photoStatus && <span style={{ fontSize: '0.78rem', color: 'var(--blue-400)' }}>{photoStatus}</span>}
                {photoDataUrl && (
                  <img
                    src={photoDataUrl}
                    alt="Entry preview"
                    style={{ width: '100%', maxHeight: 240, objectFit: 'cover', borderRadius: 12, marginTop: 8 }}
                  />
                )}
              </div>
            )}

            {errorMsg && (
              <div
                role="alert"
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 8,
                  padding: '10px 12px',
                  borderRadius: 11,
                  background: 'rgba(255, 77, 109, 0.16)',
                  border: '1px solid rgba(255, 77, 109, 0.5)',
                  color: '#fecdd3',
                  fontSize: '0.82rem',
                  marginBottom: 12,
                }}
              >
                <AlertCircle size={16} style={{ flexShrink: 0, marginTop: 1 }} />
                <span>{errorMsg}</span>
              </div>
            )}

            {/* Caption field is ALWAYS enabled while video uploads in background! */}
            <div className="cq-field">
              <label className="cq-label" htmlFor="entry-caption">
                Caption {isUploadingOrProcessing ? '(Write while uploading!)' : ''}
              </label>
              <textarea
                id="entry-caption"
                className="cq-textarea"
                rows={2}
                required
                minLength={2}
                maxLength={280}
                disabled={publishing || photoBusy}
                placeholder={mode === 'video' ? 'Write your punchline, freestyle bars, or skit title while your video uploads...' : 'Tell the crowd the story behind your shot...'}
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
              />
            </div>

            <button
              id="publish-entry-btn"
              type="submit"
              className="btn-glow"
              style={{ width: '100%' }}
              disabled={
                publishing ||
                photoBusy ||
                (mode === 'video' ? !videoFile : !photoDataUrl)
              }
            >
              {publishing
                ? 'Publishing to Discovery Feed...'
                : photoBusy
                ? 'Publishing Photo...'
                : mode === 'video' && queuedAutoPublish
                ? `Will Publish Automatically (${activeBarPct}%)...`
                : mode === 'video' && isUploadingOrProcessing
                ? `Queue Publish (${uploadState.phase === 'processing' ? `Processing ${activeBarPct}%` : `Uploading ${activeBarPct}%`})`
                : mode === 'video'
                ? 'Publish Video to Discovery Feed'
                : 'Publish Photo to Discovery Feed'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
