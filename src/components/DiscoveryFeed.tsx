import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Heart,
  MessageCircle,
  Share2,
  ShieldCheck,
  UserPlus,
  UserCheck,
  Sparkles,
  Flame,
  ExternalLink,
  Plus,
  Send,
  X,
  Volume2,
  VolumeX,
  Play,
  Film,
  Camera,
  RotateCcw,
  Gauge,
  Bookmark,
  Search,
  Users,
} from 'lucide-react';
import {
  AdPlacement,
  AdSettings,
  BusinessCampaign,
  CHALLENGE_CATEGORIES,
  CommentItem,
  PublicProfile,
  Submission,
} from '../types';
import { formatBytes } from '../utils/imageCompress';
import { formatDuration } from '../utils/videoProcess';
import {
  buildVideoStreamUrl,
  cacheWatchedVideo,
  getCachedWatchedVideoUrl,
  preloadVideoHead,
  resolveAdaptiveQuality,
  setQualityMode,
  VideoQualityMode,
} from '../utils/videoFeedCache';
import { ConsentChoice } from '../utils/adNetwork';
import { PostActionMenu } from './PostMenuModals';
import { SponsoredAdCard } from './SponsoredAdCard';

interface VerticalVideoPlayerProps {
  submission: Submission;
  isActive: boolean;
  isNearby: boolean;
  muted: boolean;
  qualityMode: VideoQualityMode;
  onCycleQuality: () => void;
  onToggleMute: () => void;
  onActiveReady: () => void;
}

const VerticalVideoPlayer: React.FC<VerticalVideoPlayerProps> = ({
  submission,
  isActive,
  isNearby,
  muted,
  qualityMode,
  onCycleQuality,
  onToggleMute,
  onActiveReady,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const progressBarRef = useRef<HTMLDivElement | null>(null);
  const stallTimerRef = useRef<number | null>(null);
  const readyFiredRef = useRef(false);

  const [paused, setPaused] = useState(true);
  const [hasFirstFrame, setHasFirstFrame] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [adaptiveOverrideSd, setAdaptiveOverrideSd] = useState(false);

  const resolvedQuality = useMemo(() => {
    if (adaptiveOverrideSd && qualityMode === 'auto' && submission.hasSdVariant) return 'sd';
    return resolveAdaptiveQuality(qualityMode);
  }, [adaptiveOverrideSd, qualityMode, submission.hasSdVariant]);

  const streamUrl = useMemo(() => {
    const base = buildVideoStreamUrl(submission.videoUrl || '', resolvedQuality, submission.hasSdVariant);
    return getCachedWatchedVideoUrl(base) || base;
  }, [submission.videoUrl, resolvedQuality, submission.hasSdVariant]);

  // Keep muted state synced without recreating element
  useEffect(() => {
    const el = videoRef.current;
    if (el) el.muted = muted;
  }, [muted]);

  // Play currently visible video immediately; pause any non-active video cleanly
  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    if (isActive) {
      el.muted = muted;
      el.play()
        .then(() => {
          setPaused(false);
          if (!readyFiredRef.current) {
            readyFiredRef.current = true;
            onActiveReady();
          }
        })
        .catch(() => {
          setPaused(true);
        });
    } else {
      el.pause();
      setPaused(true);
      setBuffering(false);
      if (stallTimerRef.current) {
        window.clearTimeout(stallTimerRef.current);
        stallTimerRef.current = null;
      }
    }
  }, [isActive, streamUrl]);

  // Clean up timers on unmount
  useEffect(() => {
    return () => {
      if (stallTimerRef.current) window.clearTimeout(stallTimerRef.current);
    };
  }, []);

  const togglePlay = () => {
    const el = videoRef.current;
    if (!el) return;
    if (el.paused) {
      el.play().then(() => setPaused(false)).catch(() => {});
    } else {
      el.pause();
      setPaused(true);
    }
  };

  const handleWaiting = () => {
    if (!isActive) return;
    setBuffering(true);
    // Adaptive downgrade: if HD stalls >1.8s on auto mode and an SD variant exists, switch smoothly!
    if (qualityMode === 'auto' && resolvedQuality === 'hd' && submission.hasSdVariant && !adaptiveOverrideSd) {
      if (stallTimerRef.current) window.clearTimeout(stallTimerRef.current);
      stallTimerRef.current = window.setTimeout(() => {
        const el = videoRef.current;
        const resumeAt = el?.currentTime || 0;
        setAdaptiveOverrideSd(true);
        window.setTimeout(() => {
          if (videoRef.current && resumeAt > 0.2) {
            try {
              videoRef.current.currentTime = resumeAt;
            } catch {
              // ignore seek before ready
            }
          }
        }, 120);
      }, 1800);
    }
  };

  const handlePlaying = () => {
    setPaused(false);
    setHasFirstFrame(true);
    setBuffering(false);
    setLoadError(false);
    if (stallTimerRef.current) {
      window.clearTimeout(stallTimerRef.current);
      stallTimerRef.current = null;
    }
    if (isActive && !readyFiredRef.current) {
      readyFiredRef.current = true;
      onActiveReady();
    }
    // Warm watched-video cache in background for instant replay
    if (submission.videoUrl) {
      const url = buildVideoStreamUrl(submission.videoUrl, resolvedQuality, submission.hasSdVariant);
      void cacheWatchedVideo(url);
    }
  };

  // Far-away cards render ONLY their lightweight thumbnail poster — zero video decoders or network calls!
  if (!isNearby) {
    return (
      <div style={{ position: 'relative', width: '100%', height: '100%', background: '#05050b' }}>
        {submission.posterDataUrl ? (
          <img
            src={submission.posterDataUrl}
            alt={submission.caption}
            loading="lazy"
            decoding="async"
            className="cq-reel-img"
          />
        ) : (
          <div style={{ width: '100%', height: '100%', display: 'grid', placeItems: 'center', color: 'var(--text-muted)' }}>
            <Film size={32} />
          </div>
        )}
      </div>
    );
  }

  return (
    <div style={{ position: 'relative', width: '100%', height: '100%', background: '#040409' }}>
      {/* Instant thumbnail overlay displayed immediately until first video frame renders */}
      {submission.posterDataUrl && (
        <img
          src={submission.posterDataUrl}
          alt=""
          aria-hidden="true"
          decoding="async"
          className="cq-reel-img"
          style={{
            position: 'absolute',
            inset: 0,
            opacity: hasFirstFrame ? 0 : 1,
            transition: 'opacity 0.18s ease-out',
            pointerEvents: 'none',
            zIndex: 1,
          }}
        />
      )}

      <video
        ref={videoRef}
        src={streamUrl}
        poster={submission.posterDataUrl || undefined}
        playsInline
        webkit-playsinline="true"
        x-webkit-airplay="allow"
        loop
        muted={muted}
        preload={isActive ? 'auto' : 'metadata'}
        className="cq-reel-img"
        style={{ position: 'relative', zIndex: 2 }}
        onClick={togglePlay}
        onLoadedData={() => setHasFirstFrame(true)}
        onCanPlay={() => {
          setHasFirstFrame(true);
          setBuffering(false);
          if (isActive && !readyFiredRef.current) {
            readyFiredRef.current = true;
            onActiveReady();
          }
        }}
        onPlaying={handlePlaying}
        onWaiting={handleWaiting}
        onPause={() => setPaused(true)}
        onTimeUpdate={(e) => {
          // Direct DOM transform avoids React re-renders 4x/sec -> silky 60 FPS on iPhone!
          const v = e.currentTarget;
          if (progressBarRef.current && v.duration && Number.isFinite(v.duration)) {
            const frac = Math.min(1, Math.max(0, v.currentTime / v.duration));
            progressBarRef.current.style.transform = `scaleX(${frac})`;
          }
        }}
        onError={() => {
          setBuffering(false);
          setLoadError(true);
        }}
      />

      {buffering && isActive && !loadError && (
        <div
          aria-label="Buffering video"
          style={{
            position: 'absolute',
            left: '50%',
            top: '46%',
            transform: 'translate(-50%, -50%)',
            padding: '8px 14px',
            borderRadius: 999,
            background: 'rgba(6, 6, 14, 0.72)',
            border: '1px solid rgba(0, 229, 255, 0.45)',
            fontSize: '0.76rem',
            fontWeight: 700,
            color: 'var(--blue-400)',
            zIndex: 4,
            pointerEvents: 'none',
          }}
        >
          Buffering...
        </div>
      )}

      {paused && !buffering && !loadError && (
        <button
          type="button"
          onClick={togglePlay}
          aria-label="Play video"
          style={{
            position: 'absolute',
            left: '50%',
            top: '46%',
            transform: 'translate(-50%, -50%)',
            width: 66,
            height: 66,
            borderRadius: '50%',
            display: 'grid',
            placeItems: 'center',
            background: 'rgba(12, 12, 26, 0.72)',
            border: '2px solid rgba(0, 229, 255, 0.75)',
            boxShadow: '0 0 28px rgba(0, 229, 255, 0.45)',
            color: '#fff',
            zIndex: 4,
          }}
        >
          <Play size={28} fill="#fff" style={{ marginLeft: 3 }} />
        </button>
      )}

      {loadError && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 10,
            background: 'rgba(6, 6, 12, 0.88)',
            zIndex: 5,
            padding: 20,
            textAlign: 'center',
          }}
        >
          <p style={{ fontSize: '0.86rem', color: 'var(--text-secondary)' }}>Could not buffer video stream.</p>
          <button
            type="button"
            className="btn-ghost"
            onClick={() => {
              setLoadError(false);
              videoRef.current?.load();
              videoRef.current?.play().catch(() => {});
            }}
          >
            <RotateCcw size={14} /> Retry Playback
          </button>
        </div>
      )}

      {/* Adaptive Quality Badge + Duration + Mute/Unmute HUD */}
      <div
        style={{
          position: 'absolute',
          top: 52,
          right: 12,
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          zIndex: 5,
        }}
      >
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setAdaptiveOverrideSd(false);
            onCycleQuality();
          }}
          title="Switch streaming quality (Auto / 720p HD / 480p Fast)"
          className="cq-pill muted"
          style={{
            background: 'rgba(6,6,14,0.78)',
            backdropFilter: 'blur(8px)',
            cursor: 'pointer',
            borderColor: resolvedQuality === 'hd' ? 'rgba(0,229,255,0.45)' : 'rgba(245,197,66,0.45)',
            color: resolvedQuality === 'hd' ? '#a5f3fc' : '#fef08a',
          }}
        >
          <Gauge size={11} />
          {qualityMode === 'auto'
            ? `AUTO ${resolvedQuality === 'hd' ? '720p' : '480p'}`
            : resolvedQuality === 'hd'
            ? '720p HD'
            : '480p Fast'}
        </button>

        {submission.videoDurationSec ? (
          <span className="cq-pill muted" style={{ background: 'rgba(6,6,14,0.78)', backdropFilter: 'blur(8px)' }}>
            <Film size={11} /> {formatDuration(submission.videoDurationSec)}
          </span>
        ) : null}

        <button
          type="button"
          aria-label={muted ? 'Unmute video' : 'Mute video'}
          onClick={(e) => {
            e.stopPropagation();
            onToggleMute();
          }}
          style={{
            width: 34,
            height: 34,
            borderRadius: '50%',
            display: 'grid',
            placeItems: 'center',
            background: muted ? 'rgba(12,12,24,0.8)' : 'rgba(0,229,255,0.22)',
            border: muted ? '1px solid rgba(255,255,255,0.2)' : '1px solid var(--blue-400)',
            color: '#fff',
          }}
        >
          {muted ? <VolumeX size={16} /> : <Volume2 size={16} color="#00e5ff" />}
        </button>
      </div>

      {/* GPU-composited scaleX progress bar (zero React re-renders during playback!) */}
      <div
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: 0,
          height: 3,
          background: 'rgba(255,255,255,0.16)',
          zIndex: 6,
        }}
      >
        <div
          ref={progressBarRef}
          style={{
            width: '100%',
            height: '100%',
            transformOrigin: 'left center',
            transform: 'scaleX(0)',
            willChange: 'transform',
            background: 'linear-gradient(90deg, var(--purple-500), var(--blue-400), var(--gold-400))',
          }}
        />
      </div>
    </div>
  );
};

interface DiscoveryFeedProps {
  submissions: Submission[];
  profiles: PublicProfile[];
  commentsBySubmission: Record<string, CommentItem[]>;
  likedIds: Set<string>;
  bookmarkedIds: Set<string>;
  votedSubmissionIds: Set<string>;
  followingIds: Set<string>;
  ads: AdPlacement[];
  adSettings: AdSettings;
  businessCampaigns: BusinessCampaign[];
  consent: ConsentChoice;
  hiddenAdIds: Set<string>;
  currentUserId?: string;
  currentProfile?: PublicProfile | null;
  isAdmin?: boolean;
  onLike: (submissionId: string) => Promise<void>;
  onToggleBookmark: (submission: Submission) => Promise<void>;
  onVote: (submissionId: string, dwellMs: number) => Promise<void>;
  onComment: (submissionId: string, body: string) => Promise<void>;
  onShare: (submission: Submission) => Promise<void>;
  onFollow: (targetUid: string) => Promise<void>;
  onEditCaption: (submission: Submission) => void;
  onDeletePost: (submission: Submission) => void;
  onSelectProfile: (uid: string) => void;
  onOpenUserSearch: () => void;
  onReport: (targetType: 'submission' | 'comment', targetId: string, targetAuthorId: string) => void;
  onOpenSubmitModal: (mode?: 'video' | 'photo') => void;
  onAdClick: (ad: AdPlacement) => void;
  onHideAd: (adKey: string) => void;
  onReportAd: (adKey: string, label: string) => void;
  onOpenPrivacy: () => void;
  onOpenBusinessPortal: () => void;
}

export const DiscoveryFeed: React.FC<DiscoveryFeedProps> = ({
  submissions,
  profiles,
  commentsBySubmission,
  likedIds,
  bookmarkedIds,
  votedSubmissionIds,
  followingIds,
  ads,
  adSettings,
  businessCampaigns,
  consent,
  hiddenAdIds,
  currentUserId,
  isAdmin = false,
  onLike,
  onToggleBookmark,
  onVote,
  onComment,
  onShare,
  onFollow,
  onEditCaption,
  onDeletePost,
  onSelectProfile,
  onOpenUserSearch,
  onReport,
  onOpenSubmitModal,
  onAdClick,
  onHideAd,
  onReportAd,
  onOpenPrivacy,
  onOpenBusinessPortal,
}) => {
  const [feedScope, setFeedScope] = useState<'for_you' | 'following'>('for_you');
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [mediaFilter, setMediaFilter] = useState<'all' | 'video' | 'photo' | 'saved'>('all');
  const [globalMuted, setGlobalMuted] = useState<boolean>(true);
  const [qualityMode, setLocalQualityMode] = useState<VideoQualityMode>('auto');
  const [activeIndex, setActiveIndex] = useState<number>(0);
  const [activeVideoReady, setActiveVideoReady] = useState<boolean>(false);
  const [activeCommentSub, setActiveCommentSub] = useState<Submission | null>(null);
  const [commentText, setCommentText] = useState('');
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const mountTimeRef = useRef<number>(Date.now());
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const cardRefs = useRef<Map<number, HTMLElement>>(new Map());

  const handleToUid = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of profiles) {
      if (p.handle) map.set(p.handle.toLowerCase(), p.uid);
    }
    return map;
  }, [profiles]);

  const renderWithMentions = (text: string) => {
    const parts = text.split(/(@[a-zA-Z0-9_]{3,24})/g);
    return parts.map((part, i) => {
      if (part.startsWith('@')) {
        const uid = handleToUid.get(part.slice(1).toLowerCase());
        if (uid) {
          return (
            <button
              key={i}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onSelectProfile(uid);
              }}
              style={{ color: 'var(--blue-400)', fontWeight: 700, display: 'inline' }}
            >
              {part}
            </button>
          );
        }
      }
      return <React.Fragment key={i}>{part}</React.Fragment>;
    });
  };

  const filtered = useMemo(() => {
    const list = submissions.filter((s) => {
      if (s.status !== 'active') return false;
      if (feedScope === 'following' && !followingIds.has(s.authorId)) return false;
      if (selectedCategory !== 'All' && s.category !== selectedCategory) return false;
      if (mediaFilter === 'saved' && !bookmarkedIds.has(s.id)) return false;
      if ((mediaFilter === 'video' || mediaFilter === 'photo') && s.mediaType !== mediaFilter) return false;
      return true;
    });

    if (feedScope === 'for_you') {
      // Fresh + engagement discovery blend while keeping brand-new drops right at the top
      return [...list].sort((a, b) => {
        const ageA = Date.now() - new Date(a.createdAt || 0).getTime();
        const ageB = Date.now() - new Date(b.createdAt || 0).getTime();
        // Keep posts from the last 12 hours strictly newest-first so uploads appear immediately at #1
        const freshA = ageA < 12 * 3600 * 1000;
        const freshB = ageB < 12 * 3600 * 1000;
        if (freshA || freshB) {
          return (b.createdAt || '').localeCompare(a.createdAt || '');
        }
        const scoreA = (a.likeCount || 0) * 2 + (a.voteCount || 0) * 3 + (a.commentCount || 0) * 2;
        const scoreB = (b.likeCount || 0) * 2 + (b.voteCount || 0) * 3 + (b.commentCount || 0) * 2;
        if (scoreB !== scoreA) return scoreB - scoreA;
        return (b.createdAt || '').localeCompare(a.createdAt || '');
      });
    }

    return list;
  }, [submissions, feedScope, followingIds, selectedCategory, mediaFilter, bookmarkedIds]);

  useEffect(() => {
    mountTimeRef.current = Date.now();
    setActiveIndex(0);
    setActiveVideoReady(false);
    scrollerRef.current?.scrollTo({ top: 0 });
  }, [feedScope, selectedCategory, mediaFilter]);

  // Single IntersectionObserver on the feed tracks which reel card is currently visible
  useEffect(() => {
    const root = scrollerRef.current;
    if (!root || typeof IntersectionObserver === 'undefined' || filtered.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        let bestIdx = -1;
        let bestRatio = 0;
        for (const entry of entries) {
          if (entry.isIntersecting && entry.intersectionRatio > bestRatio) {
            const idx = Number((entry.target as HTMLElement).dataset.reelIndex);
            if (Number.isInteger(idx)) {
              bestRatio = entry.intersectionRatio;
              bestIdx = idx;
            }
          }
        }
        if (bestIdx >= 0 && bestRatio >= 0.55) {
          setActiveIndex((prev) => {
            if (prev !== bestIdx) setActiveVideoReady(false);
            return bestIdx;
          });
        }
      },
      { root, threshold: [0.55, 0.8] }
    );

    cardRefs.current.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [filtered]);

  // Preload the next 2 videos ONLY after currently visible video starts (or 380ms fallback)
  useEffect(() => {
    if (filtered.length <= 1) return;
    const currentItem = filtered[activeIndex];
    const shouldWaitForActive = currentItem?.mediaType === 'video' && !activeVideoReady;
    const delayMs = shouldWaitForActive ? 380 : 40;

    const timer = window.setTimeout(() => {
      const q = resolveAdaptiveQuality(qualityMode);
      const nextCandidates = [filtered[activeIndex + 1], filtered[activeIndex + 2]].filter(Boolean);
      for (const nextSub of nextCandidates) {
        if (nextSub.mediaType === 'video' && nextSub.videoUrl) {
          const url = buildVideoStreamUrl(nextSub.videoUrl, q, nextSub.hasSdVariant);
          void preloadVideoHead(url);
        }
      }
    }, delayMs);

    return () => window.clearTimeout(timer);
  }, [activeIndex, activeVideoReady, filtered, qualityMode]);

  const cycleQuality = () => {
    setLocalQualityMode((prev) => {
      const next: VideoQualityMode = prev === 'auto' ? 'hd' : prev === 'hd' ? 'sd' : 'auto';
      setQualityMode(next);
      return next;
    });
  };

  const feedAds = ads.filter((a) => a.active && a.placement === 'feed');

  const handleSendComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCommentSub || !commentText.trim()) return;
    setBusyKey(`comment-${activeCommentSub.id}`);
    try {
      await onComment(activeCommentSub.id, commentText.trim());
      setCommentText('');
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <section aria-label="Vertical Video & Photo Discovery Feed">
      <div className="cq-page-header">
        <div>
          <h1 className="cq-h1">Discovery Feed</h1>
          <p className="cq-subtitle">
            Swipe short videos &amp; photos from creators you follow or explore new talent in For You.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button id="feed-search-creators-btn" className="btn-ghost" onClick={onOpenUserSearch}>
            <Search size={15} /> Find Creators
          </button>
          <button id="feed-drop-video-btn" className="btn-gold" onClick={() => onOpenSubmitModal('video')}>
            <Film size={16} /> Upload Video
          </button>
          <button id="feed-drop-entry-btn" className="btn-glow" onClick={() => onOpenSubmitModal('photo')}>
            <Plus size={16} /> Drop Photo
          </button>
        </div>
      </div>

      {/* For You / Following Primary Feed Switcher */}
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 14 }}>
        <div className="cq-feed-tabs" role="tablist" aria-label="Feed Scope">
          <button
            id="feed-tab-foryou"
            type="button"
            role="tab"
            aria-selected={feedScope === 'for_you'}
            className={`cq-feed-tab ${feedScope === 'for_you' ? 'active' : ''}`}
            onClick={() => setFeedScope('for_you')}
          >
            <Sparkles size={15} /> For You
          </button>
          <button
            id="feed-tab-following"
            type="button"
            role="tab"
            aria-selected={feedScope === 'following'}
            className={`cq-feed-tab ${feedScope === 'following' ? 'active' : ''}`}
            onClick={() => setFeedScope('following')}
          >
            <Users size={15} /> Following ({followingIds.size})
          </button>
        </div>

        {/* Media Type & Bookmarks Switcher */}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className={`cq-chip ${mediaFilter === 'all' ? 'active' : ''}`} onClick={() => setMediaFilter('all')}>
            All Drops
          </button>
          <button className={`cq-chip ${mediaFilter === 'video' ? 'active' : ''}`} onClick={() => setMediaFilter('video')}>
            Short Videos
          </button>
          <button className={`cq-chip ${mediaFilter === 'photo' ? 'active' : ''}`} onClick={() => setMediaFilter('photo')}>
            Photos
          </button>
          <button className={`cq-chip ${mediaFilter === 'saved' ? 'active' : ''}`} onClick={() => setMediaFilter('saved')}>
            <Bookmark size={12} style={{ marginRight: 4, verticalAlign: 'middle' }} />
            Saved ({bookmarkedIds.size})
          </button>
        </div>
      </div>

      <div className="cq-chip-row" role="tablist" aria-label="Filter by category">
        <button
          className={`cq-chip ${selectedCategory === 'All' ? 'active' : ''}`}
          onClick={() => setSelectedCategory('All')}
        >
          All Categories
        </button>
        {CHALLENGE_CATEGORIES.map((cat) => (
          <button
            key={cat}
            className={`cq-chip ${selectedCategory === cat ? 'active' : ''}`}
            onClick={() => setSelectedCategory(cat)}
          >
            {cat}
          </button>
        ))}
      </div>

      <div className="cq-feed-layout">
        <div>
          {filtered.length === 0 ? (
            <div className="cq-empty">
              {feedScope === 'following' ? (
                <>
                  <Users size={34} color="#a855f7" />
                  <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.3rem' }}>
                    {followingIds.size === 0
                      ? 'Your Following Feed Is Empty'
                      : 'No Posts From Followed Creators Here'}
                  </h2>
                  <p style={{ color: 'var(--text-secondary)', maxWidth: 390, fontSize: '0.9rem' }}>
                    {followingIds.size === 0
                      ? 'Search for creators or explore the For You tab and tap Follow to build your personal Following feed.'
                      : 'The creators you follow have not posted in this filter yet. Switch back to For You or follow more creators!'}
                  </p>
                  <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', justifyContent: 'center' }}>
                    <button className="btn-glow" onClick={onOpenUserSearch}>
                      <Search size={15} /> Find Creators
                    </button>
                    <button className="btn-ghost" onClick={() => setFeedScope('for_you')}>
                      <Sparkles size={15} /> Switch to For You
                    </button>
                  </div>
                </>
              ) : mediaFilter === 'saved' ? (
                <>
                  <Bookmark size={34} color="#f5c542" />
                  <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.3rem' }}>No Saved Bookmarks Yet</h2>
                  <p style={{ color: 'var(--text-secondary)', maxWidth: 390, fontSize: '0.9rem' }}>
                    Tap the Bookmark icon on any video or photo to save your favorite drops for instant replay.
                  </p>
                  <button className="btn-glow" onClick={() => setMediaFilter('all')}>
                    Browse All Drops
                  </button>
                </>
              ) : (
                <>
                  <Sparkles size={34} color="#00e5ff" />
                  <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.3rem' }}>
                    {selectedCategory === 'All'
                      ? 'The Arena Awaits Its First Drop'
                      : `No entries in ${selectedCategory} yet`}
                  </h2>
                  <p style={{ color: 'var(--text-secondary)', maxWidth: 390, fontSize: '0.9rem' }}>
                    Record a 5s–3m freestyle rap, dance, or comedy video right from your phone camera—or drop a photo entry to claim your First Drop badge.
                  </p>
                  <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', justifyContent: 'center' }}>
                    <button className="btn-gold" onClick={() => onOpenSubmitModal('video')}>
                      <Film size={16} /> Record / Upload Video
                    </button>
                    <button className="btn-glow" onClick={() => onOpenSubmitModal('photo')}>
                      <Flame size={16} /> Upload Photo
                    </button>
                  </div>
                </>
              )}
            </div>
          ) : (
            <div ref={scrollerRef} className="cq-vertical-scroller">
              {(() => {
                const interval = Math.min(10, Math.max(6, adSettings.feedAdInterval || 7));
                const feedCampaigns = businessCampaigns.filter(
                  (c) => (c.placement === 'feed' || c.placement === 'video_interstitial') && !hiddenAdIds.has(c.id)
                );
                const videoCampaigns = businessCampaigns.filter(
                  (c) => c.placement === 'video_interstitial' && !hiddenAdIds.has(c.id)
                );
                return filtered.map((sub, idx) => {
                  const isLiked = likedIds.has(sub.id);
                  const isBookmarked = bookmarkedIds.has(sub.id);
                  const isVoted = votedSubmissionIds.has(sub.id);
                  const isFollowing = followingIds.has(sub.authorId);
                  const isOwn = currentUserId === sub.authorId;
                  const canManage = isOwn || isAdmin;
                  const isVideo = sub.mediaType === 'video' && Boolean(sub.videoUrl);
                  const isActive = idx === activeIndex;
                  // Only mount live <video> elements for active, previous 1, and next 2 cards!
                  const isNearby = idx >= activeIndex - 1 && idx <= activeIndex + 2;

                  // Interleave a clearly labeled Sponsored ad every 6-10 posts (capped at 6 per feed to prevent excessive ads)
                  const adNumber = (idx + 1) / interval;
                  const isAdBoundary = (idx + 1) % interval === 0 && adNumber <= 6;
                  const isVideoSlot = mediaFilter === 'video' || isVideo;
                  const slotEnabled = isVideoSlot ? adSettings.enableVideoAds : adSettings.enableFeedAds;
                  const slotKey = `cq-feed-slot-${isVideoSlot ? 'vid' : 'nat'}-${adNumber}`;
                  const pool = isVideoSlot && videoCampaigns.length > 0 ? videoCampaigns : feedCampaigns;
                  const pickedCampaign = pool.length > 0 ? pool[(adNumber - 1) % pool.length] : null;
                  const showInterleavedAd =
                    isAdBoundary &&
                    slotEnabled &&
                    !hiddenAdIds.has(pickedCampaign?.id || slotKey);

                  return (
                    <React.Fragment key={sub.id}>
                      <article
                        data-reel-index={idx}
                        ref={(el) => {
                          if (el) cardRefs.current.set(idx, el);
                          else cardRefs.current.delete(idx);
                        }}
                        className="cq-reel-card"
                      >
                        {isVideo ? (
                          <VerticalVideoPlayer
                            submission={sub}
                            isActive={isActive}
                            isNearby={isNearby}
                            muted={globalMuted}
                            qualityMode={qualityMode}
                            onCycleQuality={cycleQuality}
                            onToggleMute={() => setGlobalMuted((m) => !m)}
                            onActiveReady={() => setActiveVideoReady(true)}
                          />
                        ) : (
                          <img
                            src={sub.mediaDataUrl}
                            alt={sub.caption}
                            loading={isNearby ? 'eager' : 'lazy'}
                            decoding="async"
                            className="cq-reel-img"
                          />
                        )}
                        <div className="cq-reel-gradient" />

                        {/* Top Pills + Three-Dot Menu on Every Uploaded Picture & Video */}
                        <div className="cq-reel-top" style={{ zIndex: 12 }}>
                          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', minWidth: 0 }}>
                            <span className="cq-pill purple">{sub.category}</span>
                            <span
                              className="cq-pill blue"
                              style={{ maxWidth: 190, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                            >
                              {sub.challengeTitle}
                            </span>
                          </div>
                          <PostActionMenu
                            submission={sub}
                            canManage={canManage}
                            isBookmarked={isBookmarked}
                            onEditCaption={onEditCaption}
                            onDeletePost={onDeletePost}
                            onShare={onShare}
                            onToggleBookmark={onToggleBookmark}
                            onReport={(s) => onReport('submission', s.id, s.authorId)}
                          />
                        </div>

                        {/* Right Vertical Action Rail (Likes, Votes, Comments, Bookmark, Share) */}
                        <div className="cq-reel-rail" style={{ zIndex: 5 }}>
                          <button
                            className={`cq-rail-btn ${isLiked ? 'active-like' : ''}`}
                            aria-label="Like entry"
                            disabled={busyKey === `like-${sub.id}`}
                            onClick={async () => {
                              setBusyKey(`like-${sub.id}`);
                              try {
                                await onLike(sub.id);
                              } finally {
                                setBusyKey(null);
                              }
                            }}
                          >
                            <span className="cq-rail-circle">
                              <Heart size={20} fill={isLiked ? '#ff4d6d' : 'none'} />
                            </span>
                            <span>{sub.likeCount || 0}</span>
                          </button>

                          <button
                            className={`cq-rail-btn ${isVoted ? 'active-vote' : ''}`}
                            aria-label="Verified community vote"
                            title={isOwn ? 'Cannot vote on your own entry' : 'Verified Anti-Bot Vote (+10 XP)'}
                            disabled={busyKey === `vote-${sub.id}` || isOwn || isVoted}
                            onClick={async () => {
                              setBusyKey(`vote-${sub.id}`);
                              try {
                                await onVote(sub.id, Math.max(1500, Date.now() - mountTimeRef.current));
                              } finally {
                                setBusyKey(null);
                              }
                            }}
                          >
                            <span className="cq-rail-circle">
                              <ShieldCheck size={20} />
                            </span>
                            <span>{sub.voteCount || 0}</span>
                          </button>

                          <button
                            className="cq-rail-btn"
                            aria-label="Open comments"
                            onClick={() => setActiveCommentSub(sub)}
                          >
                            <span className="cq-rail-circle">
                              <MessageCircle size={20} />
                            </span>
                            <span>{sub.commentCount || 0}</span>
                          </button>

                          <button
                            className={`cq-rail-btn ${isBookmarked ? 'active-bookmark' : ''}`}
                            aria-label={isBookmarked ? 'Remove bookmark' : 'Save bookmark'}
                            disabled={busyKey === `bm-${sub.id}`}
                            onClick={async () => {
                              setBusyKey(`bm-${sub.id}`);
                              try {
                                await onToggleBookmark(sub);
                              } finally {
                                setBusyKey(null);
                              }
                            }}
                          >
                            <span className="cq-rail-circle">
                              <Bookmark size={19} fill={isBookmarked ? '#f5c542' : 'none'} />
                            </span>
                            <span>{isBookmarked ? 'Saved' : 'Save'}</span>
                          </button>

                          <button
                            className="cq-rail-btn"
                            aria-label="Share entry"
                            onClick={() => onShare(sub)}
                          >
                            <span className="cq-rail-circle">
                              <Share2 size={19} />
                            </span>
                            <span>{sub.shareCount || 0}</span>
                          </button>
                        </div>

                        {/* Bottom Creator Profile Row (Clickable Avatar & Handle + Instant Follow/Unfollow) */}
                        <div className="cq-reel-bottom" style={{ zIndex: 4 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                            <button
                              type="button"
                              onClick={() => onSelectProfile(sub.authorId)}
                              style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, textAlign: 'left' }}
                            >
                              {sub.authorAvatar ? (
                                <img src={sub.authorAvatar} alt={sub.authorName} className="cq-avatar" />
                              ) : (
                                <div className="cq-avatar">{(sub.authorName || 'C')[0].toUpperCase()}</div>
                              )}
                              <div style={{ minWidth: 0 }}>
                                <div style={{ fontWeight: 800, fontSize: '0.96rem', color: '#fff' }}>{sub.authorName}</div>
                                <div style={{ fontSize: '0.78rem', color: 'var(--blue-400)' }}>@{sub.authorHandle}</div>
                              </div>
                            </button>
                            {!isOwn && (
                              <button
                                type="button"
                                className={isFollowing ? 'btn-ghost' : 'btn-glow'}
                                style={{ padding: '5px 11px', fontSize: '0.76rem', marginLeft: 'auto', flexShrink: 0 }}
                                disabled={busyKey === `follow-${sub.authorId}`}
                                onClick={async () => {
                                  setBusyKey(`follow-${sub.authorId}`);
                                  try {
                                    await onFollow(sub.authorId);
                                  } finally {
                                    setBusyKey(null);
                                  }
                                }}
                              >
                                {isFollowing ? <UserCheck size={14} /> : <UserPlus size={14} />}
                                {isFollowing ? 'Following' : 'Follow'}
                              </button>
                            )}
                          </div>
                          <p style={{ fontSize: '0.9rem', lineHeight: 1.45, color: '#eef2ff' }}>
                            {renderWithMentions(sub.caption)}
                          </p>
                          <div style={{ display: 'flex', gap: 10, fontSize: '0.74rem', color: 'var(--text-secondary)', alignItems: 'center' }}>
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                              {isVideo ? <Film size={12} color="#f5c542" /> : <Camera size={12} color="#00e5ff" />}
                              {isVideo ? 'Video Drop' : 'Photo Drop'}
                            </span>
                            {sub.compressedBytes ? <span>{formatBytes(sub.compressedBytes)}</span> : null}
                            <span>• {new Date(sub.createdAt).toLocaleDateString()}</span>
                          </div>
                        </div>
                      </article>

                      {showInterleavedAd && (
                        <SponsoredAdCard
                          variant={isVideoSlot ? 'video_interstitial' : 'feed_reel'}
                          adSettings={adSettings}
                          consent={consent}
                          campaign={pickedCampaign}
                          slotKey={slotKey}
                          onHideAd={onHideAd}
                          onReportAd={onReportAd}
                          onOpenPrivacy={onOpenPrivacy}
                          onOpenBusinessPortal={onOpenBusinessPortal}
                        />
                      )}
                    </React.Fragment>
                  );
                });
              })()}
            </div>
          )}
        </div>

        {/* Right Companion Rail */}
        <aside style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="cq-card">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
              <ShieldCheck size={18} color="#f5c542" />
              <h3 style={{ fontFamily: 'var(--font-display)', fontSize: '1.05rem' }}>100% Free &amp; Fair Play</h3>
            </div>
            <p style={{ fontSize: '0.84rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
              Unlimited uploads, free direct messaging, following, and anti-bot verified community voting — with zero subscriptions or paywalls.
            </p>
            <div style={{ marginTop: 12, paddingTop: 10, borderTop: '1px solid rgba(255,255,255,0.08)', fontSize: '0.78rem', color: 'var(--gold-400)' }}>
              XP &amp; leaderboard points carry no monetary value.
            </div>
          </div>

          {adSettings.enableSidebarAds && !hiddenAdIds.has('cq-sidebar-companion') && (
            <SponsoredAdCard
              variant="sidebar"
              adSettings={adSettings}
              consent={consent}
              campaign={
                businessCampaigns.find((c) => c.placement === 'sidebar' && !hiddenAdIds.has(c.id)) ||
                businessCampaigns.find((c) => !hiddenAdIds.has(c.id)) ||
                null
              }
              slotKey="cq-sidebar-companion"
              onHideAd={onHideAd}
              onReportAd={onReportAd}
              onOpenPrivacy={onOpenPrivacy}
              onOpenBusinessPortal={onOpenBusinessPortal}
            />
          )}

          <div className="cq-card">
            <span className="cq-pill gold" style={{ marginBottom: 10 }}>Video &amp; Photo Studio</span>
            <h3 style={{ fontFamily: 'var(--font-display)', fontSize: '1.05rem', marginBottom: 6 }}>
              Instant Adaptive Video Streaming
            </h3>
            <p style={{ fontSize: '0.84rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
              Record directly from your iPhone or Android camera or upload MP4/MOV clips (5s–3m, up to 100 MB). Videos stream progressively with automatic 720p/480p quality adaptation and next-video preloading.
            </p>
          </div>

          {feedAds.map((ad) => (
            <div key={ad.id} className="cq-card" style={{ borderColor: 'rgba(245, 197, 66, 0.42)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                <span className="cq-pill gold">Sponsored</span>
                <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>{ad.sponsorName}</span>
              </div>
              <h4 style={{ fontFamily: 'var(--font-display)', fontSize: '1.02rem', marginBottom: 6 }}>{ad.title}</h4>
              <p style={{ fontSize: '0.84rem', color: 'var(--text-secondary)', marginBottom: 12 }}>{ad.body}</p>
              <a
                href={ad.targetUrl}
                target="_blank"
                rel="noopener noreferrer sponsored"
                className="btn-gold"
                style={{ width: '100%' }}
                onClick={() => onAdClick(ad)}
              >
                {ad.ctaText} <ExternalLink size={14} />
              </a>
            </div>
          ))}
        </aside>
      </div>

      {/* Comments Drawer Modal */}
      {activeCommentSub && (
        <div className="cq-modal-backdrop" onClick={() => setActiveCommentSub(null)}>
          <div className="cq-modal" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
              <div>
                <h3 style={{ fontFamily: 'var(--font-display)', fontSize: '1.15rem' }}>
                  Comments on @{activeCommentSub.authorHandle}&apos;s drop
                </h3>
                <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                  {activeCommentSub.challengeTitle} • Tag creators with @handle
                </p>
              </div>
              <button className="btn-ghost" onClick={() => setActiveCommentSub(null)} aria-label="Close comments">
                <X size={16} />
              </button>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, maxHeight: 300, overflowY: 'auto', marginBottom: 14 }}>
              {(commentsBySubmission[activeCommentSub.id] || []).length === 0 ? (
                <p style={{ color: 'var(--text-muted)', fontSize: '0.86rem', padding: '16px 0' }}>
                  No comments yet. Drop the first reaction (+5 XP)!
                </p>
              ) : (
                (commentsBySubmission[activeCommentSub.id] || []).map((c) => (
                  <div
                    key={c.id}
                    style={{
                      padding: 10,
                      borderRadius: 10,
                      background: 'rgba(255,255,255,0.04)',
                      border: '1px solid rgba(255,255,255,0.08)',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveCommentSub(null);
                          onSelectProfile(c.authorId);
                        }}
                        style={{ fontWeight: 700, fontSize: '0.84rem', textAlign: 'left' }}
                      >
                        {c.authorName}{' '}
                        <span style={{ color: 'var(--blue-400)', fontWeight: 500 }}>@{c.authorHandle}</span>
                      </button>
                      <button
                        style={{ color: 'var(--text-muted)', fontSize: '0.72rem' }}
                        onClick={() => onReport('comment', c.id, c.authorId)}
                      >
                        Report
                      </button>
                    </div>
                    <p style={{ fontSize: '0.86rem', color: 'var(--text-primary)' }}>{renderWithMentions(c.body)}</p>
                  </div>
                ))
              )}
            </div>

            <form onSubmit={handleSendComment} style={{ display: 'flex', gap: 8 }}>
              <input
                className="cq-input"
                placeholder="Write a hype comment or @mention..."
                maxLength={300}
                value={commentText}
                onChange={(e) => setCommentText(e.target.value)}
              />
              <button
                type="submit"
                className="btn-glow"
                disabled={!commentText.trim() || busyKey === `comment-${activeCommentSub.id}`}
              >
                <Send size={15} />
              </button>
            </form>
          </div>
        </div>
      )}
    </section>
  );
};
