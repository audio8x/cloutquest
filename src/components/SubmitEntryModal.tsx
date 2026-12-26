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
} from 'lucide-react';
import { Challenge, Team } from '../types';
import { compressImageFile, formatBytes } from '../utils/imageCompress';
import {
  formatDuration,
  MAX_VIDEO_DURATION_SEC,
  MIN_VIDEO_DURATION_SEC,
  processAndCompressVideo,
  ProcessedVideo,
  VIDEO_CHUNK_SIZE,
} from '../utils/videoProcess';
import { auth } from '../firebase';
import { apiRequest } from '../utils/api';

interface SubmitEntryModalProps {
  challenges: Challenge[];
  myTeams: Team[];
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
  onVideoPublished: (xpEarned: number) => void;
}

export const SubmitEntryModal: React.FC<SubmitEntryModalProps> = ({
  challenges,
  myTeams,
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

  // Video state
  const [processedVideo, setProcessedVideo] = useState<ProcessedVideo | null>(null);
  const [videoPreviewUrl, setVideoPreviewUrl] = useState('');
  const [processingPct, setProcessingPct] = useState<number>(0);
  const [uploadPct, setUploadPct] = useState<number>(0);
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [busy, setBusy] = useState(false);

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
    };
  }, []);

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

  const clearVideo = () => {
    if (videoPreviewUrl) URL.revokeObjectURL(videoPreviewUrl);
    setVideoPreviewUrl('');
    setProcessedVideo(null);
    setProcessingPct(0);
    setUploadPct(0);
    setStatusMsg('');
    setErrorMsg('');
  };

  const handlePhotoPick = async (file?: File) => {
    if (!file) return;
    setErrorMsg('');
    setStatusMsg('Compressing photo...');
    try {
      const res = await compressImageFile(file);
      setPhotoDataUrl(res.dataUrl);
      setPhotoOrigBytes(res.originalBytes);
      setPhotoCompBytes(res.compressedBytes);
      const savedPct = Math.max(0, Math.round((1 - res.compressedBytes / Math.max(1, res.originalBytes)) * 100));
      setStatusMsg(`Optimized: ${formatBytes(res.originalBytes)} → ${formatBytes(res.compressedBytes)} (${savedPct}% smaller)`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Image compression failed.');
      setStatusMsg('');
      setPhotoDataUrl('');
    }
  };

  const handleVideoPick = async (file?: File) => {
    if (!file) return;
    clearVideo();
    setBusy(true);
    setErrorMsg('');
    try {
      const processed = await processAndCompressVideo(file, (pct, stage) => {
        setProcessingPct(pct);
        setStatusMsg(stage);
      });
      const previewUrl = URL.createObjectURL(processed.blob);
      setProcessedVideo(processed);
      setVideoPreviewUrl(previewUrl);
      const ratioNote = processed.wasCompressed
        ? `Compressed ${formatBytes(processed.originalBytes)} → ${formatBytes(processed.compressedBytes)}`
        : `Ready (${formatBytes(processed.compressedBytes)})`;
      setStatusMsg(`${formatDuration(processed.durationSec)} • ${ratioNote}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not process video.');
      setStatusMsg('');
    } finally {
      setBusy(false);
    }
  };

  const startLiveCamera = async (facing: 'user' | 'environment' = facingMode) => {
    setErrorMsg('');
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setErrorMsg('Use "Record with Camera" above to record directly with your native phone camera.');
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
      setErrorMsg('Your browser prefers native camera capture. Tap "Record with Camera" above for MP4/MOV recording.');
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
      setErrorMsg('Camera or microphone permission was denied. You can still tap "Record with Camera" or upload from your camera roll.');
    }
  };

  const beginLiveRecording = () => {
    if (!streamRef.current) return;
    const supportedMime = ['video/mp4;codecs=avc1,mp4a', 'video/mp4'].find((m) => MediaRecorder.isTypeSupported(m)) || 'video/mp4';
    recChunksRef.current = [];
    const recorder = new MediaRecorder(streamRef.current, {
      mimeType: supportedMime,
      videoBitsPerSecond: 850_000,
      audioBitsPerSecond: 64_000,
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

  const uploadVideoInChunks = async (video: ProcessedVideo) => {
    if (!(await onEnsureSignedIn())) return;
    if (!auth.currentUser) throw new Error('Please sign in with Google to publish.');

    setUploadPct(2);
    setStatusMsg('Initializing secure cloud upload...');
    const initRes = await apiRequest<{ uploadId: string; chunkSize: number; chunkCount: number }>(
      '/api/uploads/video/init',
      {
        method: 'POST',
        body: {
          challengeId,
          caption: caption.trim(),
          mimeType: video.mimeType,
          totalBytes: video.blob.size,
          originalBytes: video.originalBytes,
          durationSec: Number(video.durationSec.toFixed(1)),
          posterDataUrl: video.posterDataUrl,
          teamId: teamId || '',
        },
      }
    );

    const { uploadId, chunkSize = VIDEO_CHUNK_SIZE, chunkCount } = initRes;
    const token = await auth.currentUser.getIdToken();

    for (let i = 0; i < chunkCount; i++) {
      const start = i * chunkSize;
      const end = Math.min(video.blob.size, start + chunkSize);
      const slice = video.blob.slice(start, end);
      setStatusMsg(`Uploading chunk ${i + 1} of ${chunkCount}...`);

      let uploaded = false;
      let lastErr = 'Chunk upload failed.';
      for (let attempt = 0; attempt < 2 && !uploaded; attempt++) {
        const res = await fetch(`/api/uploads/video/${uploadId}/chunk/${i}`, {
          method: 'PUT',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/octet-stream',
          },
          body: slice,
        });
        if (res.ok) {
          uploaded = true;
        } else {
          const data = await res.json().catch(() => ({}));
          lastErr = (data as { error?: string })?.error || `Upload interrupted on part ${i + 1}`;
        }
      }
      if (!uploaded) {
        throw new Error(lastErr);
      }
      const pct = Math.min(95, Math.round(((i + 1) / chunkCount) * 92) + 3);
      setUploadPct(pct);
    }

    setStatusMsg('Finalizing video and awarding XP...');
    const completeRes = await apiRequest<{ xpEarned: number }>(`/api/uploads/video/${uploadId}/complete`, {
      method: 'POST',
    });
    setUploadPct(100);
    onVideoPublished(completeRes.xpEarned);
    onClose();
  };

  const handleForm = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    if (!challengeId) {
      setErrorMsg('Please select an active challenge.');
      return;
    }
    if (caption.trim().length < 2) {
      setErrorMsg('Add a short caption (at least 2 characters).');
      return;
    }

    setBusy(true);
    try {
      if (mode === 'photo') {
        if (!photoDataUrl) {
          setErrorMsg('Please select a photo first.');
          return;
        }
        await onSubmitPhoto({
          challengeId,
          caption: caption.trim(),
          mediaDataUrl: photoDataUrl,
          originalBytes: photoOrigBytes,
          compressedBytes: photoCompBytes,
          teamId: teamId || undefined,
        });
        onClose();
      } else {
        if (!processedVideo) {
          setErrorMsg('Please record or upload a video (5s – 3m, MP4 or MOV) first.');
          return;
        }
        await uploadVideoInChunks(processedVideo);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Upload failed. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="cq-modal-backdrop" onClick={() => !busy && onClose()}>
      <div className="cq-modal" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
          <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.3rem' }}>Drop Challenge Entry</h2>
          <button className="btn-ghost" onClick={onClose} disabled={busy} aria-label="Close upload modal">
            <X size={16} />
          </button>
        </div>

        {/* Unlocked Video & Photo Switcher */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 16 }}>
          <button
            type="button"
            id="mode-video-btn"
            className={mode === 'video' ? 'btn-glow' : 'btn-ghost'}
            style={{ padding: '10px 12px', fontSize: '0.84rem' }}
            disabled={busy}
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
            disabled={busy}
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
            <div className="cq-field">
              <label className="cq-label" htmlFor="entry-challenge">Select Challenge</label>
              <select
                id="entry-challenge"
                className="cq-select"
                value={challengeId}
                disabled={busy}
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
                <select id="entry-team" className="cq-select" value={teamId} disabled={busy} onChange={(e) => setTeamId(e.target.value)}>
                  <option value="">Solo Entry</option>
                  {myTeams.map((t) => (
                    <option key={t.id} value={t.id}>[{t.tag}] {t.name}</option>
                  ))}
                </select>
              </div>
            )}

            {mode === 'video' ? (
              <div className="cq-field">
                <label className="cq-label">Video Clip (MP4 / MOV • 5s to 3 min • Auto-Optimized)</label>

                {!liveRecOpen ? (
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                    {/* Native iPhone / Android Camera Recording */}
                    <label className="btn-gold" style={{ cursor: busy ? 'not-allowed' : 'pointer', padding: '11px 10px', fontSize: '0.8rem', textAlign: 'center' }}>
                      <Video size={15} /> Record Camera
                      <input
                        id="video-camera-input"
                        type="file"
                        accept="video/mp4,video/quicktime,video/*"
                        capture="environment"
                        disabled={busy}
                        style={{ display: 'none' }}
                        onChange={(e) => handleVideoPick(e.target.files?.[0])}
                      />
                    </label>

                    {/* Camera Roll / Gallery Upload */}
                    <label className="btn-ghost" style={{ cursor: busy ? 'not-allowed' : 'pointer', padding: '11px 10px', fontSize: '0.8rem', textAlign: 'center' }}>
                      <Upload size={15} /> Camera Roll
                      <input
                        id="video-roll-input"
                        type="file"
                        accept="video/mp4,video/quicktime,.mp4,.mov"
                        disabled={busy}
                        style={{ display: 'none' }}
                        onChange={(e) => handleVideoPick(e.target.files?.[0])}
                      />
                    </label>
                  </div>
                ) : (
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

                {!liveRecOpen && !videoPreviewUrl && (
                  <button
                    type="button"
                    className="btn-ghost"
                    style={{ marginTop: 6, fontSize: '0.78rem', padding: '7px 10px' }}
                    disabled={busy}
                    onClick={() => startLiveCamera()}
                  >
                    <Camera size={14} /> Or Open In-App Live Studio Recorder
                  </button>
                )}

                {/* Progress Bar (Compression or Cloud Upload) */}
                {(processingPct > 0 && processingPct < 100) || (uploadPct > 0 && uploadPct <= 100) ? (
                  <div style={{ marginTop: 10 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.78rem', marginBottom: 4 }}>
                      <span style={{ color: 'var(--blue-400)', fontWeight: 700 }}>{statusMsg}</span>
                      <span style={{ color: 'var(--gold-400)', fontWeight: 700 }}>
                        {uploadPct > 0 ? `${uploadPct}%` : `${processingPct}%`}
                      </span>
                    </div>
                    <div className="cq-xp-track">
                      <div className="cq-xp-fill" style={{ width: `${uploadPct > 0 ? uploadPct : processingPct}%` }} />
                    </div>
                  </div>
                ) : (
                  statusMsg && (
                    <span style={{ fontSize: '0.78rem', color: 'var(--blue-400)', display: 'inline-flex', alignItems: 'center', gap: 5, marginTop: 6 }}>
                      <CheckCircle2 size={14} /> {statusMsg}
                    </span>
                  )
                )}

                {/* Video Preview Before Publishing */}
                {videoPreviewUrl && processedVideo && (
                  <div style={{ marginTop: 10, position: 'relative' }}>
                    <video
                      src={videoPreviewUrl}
                      poster={processedVideo.posterDataUrl || undefined}
                      controls
                      playsInline
                      preload="metadata"
                      style={{
                        width: '100%',
                        maxHeight: 280,
                        borderRadius: 14,
                        background: '#000',
                        border: '1px solid rgba(0, 229, 255, 0.35)',
                      }}
                    />
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 6 }}>
                      <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                        Preview ready • {processedVideo.extension.toUpperCase()} • {formatDuration(processedVideo.durationSec)}
                      </span>
                      <button
                        type="button"
                        className="btn-ghost"
                        style={{ padding: '4px 9px', fontSize: '0.74rem' }}
                        disabled={busy}
                        onClick={clearVideo}
                      >
                        Change Video
                      </button>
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
                    disabled={busy}
                    style={{ display: 'none' }}
                    onChange={(e) => handlePhotoPick(e.target.files?.[0])}
                  />
                </label>
                {statusMsg && <span style={{ fontSize: '0.78rem', color: 'var(--blue-400)' }}>{statusMsg}</span>}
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

            <div className="cq-field">
              <label className="cq-label" htmlFor="entry-caption">Caption</label>
              <textarea
                id="entry-caption"
                className="cq-textarea"
                rows={2}
                required
                minLength={2}
                maxLength={280}
                disabled={busy}
                placeholder={mode === 'video' ? 'Drop your punchline, freestyle bars, or skit title...' : 'Tell the crowd the story behind your shot...'}
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
              />
            </div>

            <button
              id="publish-entry-btn"
              type="submit"
              className="btn-glow"
              style={{ width: '100%' }}
              disabled={busy || (mode === 'video' ? !processedVideo : !photoDataUrl)}
            >
              {busy
                ? uploadPct > 0
                  ? `Uploading Video (${uploadPct}%)...`
                  : 'Processing Media...'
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
