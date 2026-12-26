import React, { useEffect, useRef, useState } from 'react';
import {
  Heart,
  MessageCircle,
  Share2,
  ShieldCheck,
  Flag,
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
} from 'lucide-react';
import {
  AdPlacement,
  CHALLENGE_CATEGORIES,
  CommentItem,
  PublicProfile,
  Submission,
} from '../types';
import { formatBytes } from '../utils/imageCompress';
import { formatDuration } from '../utils/videoProcess';

interface VerticalVideoPlayerProps {
  src: string;
  poster?: string;
  durationSec?: number;
  muted: boolean;
  onToggleMute: () => void;
}

const VerticalVideoPlayer: React.FC<VerticalVideoPlayerProps> = ({
  src,
  poster,
  durationSec,
  muted,
  onToggleMute,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [paused, setPaused] = useState(true);
  const [progress, setProgress] = useState(0);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    el.muted = muted;
  }, [muted]);

  useEffect(() => {
    const el = videoRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting && entry.intersectionRatio >= 0.6) {
            el.play().then(() => setPaused(false)).catch(() => setPaused(true));
          } else {
            el.pause();
            setPaused(true);
          }
        }
      },
      { threshold: [0.25, 0.65] }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [src]);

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

  return (
    <div style={{ position: 'relative', width: '100%', height: '100%', background: '#040409' }}>
      <video
        ref={videoRef}
        src={src}
        poster={poster || undefined}
        playsInline
        loop
        muted={muted}
        preload="metadata"
        className="cq-reel-img"
        onClick={togglePlay}
        onPlay={() => setPaused(false)}
        onPause={() => setPaused(true)}
        onTimeUpdate={(e) => {
          const v = e.currentTarget;
          if (v.duration && Number.isFinite(v.duration)) {
            setProgress(Math.min(100, (v.currentTime / v.duration) * 100));
          }
        }}
        onError={() => setLoadError(true)}
      />

      {paused && !loadError && (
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

      {/* Mute / Unmute + Duration HUD */}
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
        {durationSec ? (
          <span className="cq-pill muted" style={{ background: 'rgba(6,6,14,0.75)', backdropFilter: 'blur(8px)' }}>
            <Film size={11} /> {formatDuration(durationSec)}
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

      {/* Slim TikTok-style playback progress bar */}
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
          style={{
            width: `${progress}%`,
            height: '100%',
            background: 'linear-gradient(90deg, var(--purple-500), var(--blue-400), var(--gold-400))',
            transition: 'width 0.15s linear',
          }}
        />
      </div>
    </div>
  );
};

interface DiscoveryFeedProps {
  submissions: Submission[];
  commentsBySubmission: Record<string, CommentItem[]>;
  likedIds: Set<string>;
  votedSubmissionIds: Set<string>;
  followingIds: Set<string>;
  ads: AdPlacement[];
  currentUserId?: string;
  currentProfile?: PublicProfile | null;
  onLike: (submissionId: string) => Promise<void>;
  onVote: (submissionId: string, dwellMs: number) => Promise<void>;
  onComment: (submissionId: string, body: string) => Promise<void>;
  onShare: (submission: Submission) => Promise<void>;
  onFollow: (targetUid: string) => Promise<void>;
  onReport: (targetType: 'submission' | 'comment', targetId: string, targetAuthorId: string) => void;
  onOpenSubmitModal: (mode?: 'video' | 'photo') => void;
  onAdClick: (ad: AdPlacement) => void;
}

export const DiscoveryFeed: React.FC<DiscoveryFeedProps> = ({
  submissions,
  commentsBySubmission,
  likedIds,
  votedSubmissionIds,
  followingIds,
  ads,
  currentUserId,
  onLike,
  onVote,
  onComment,
  onShare,
  onFollow,
  onReport,
  onOpenSubmitModal,
  onAdClick,
}) => {
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [mediaFilter, setMediaFilter] = useState<'all' | 'video' | 'photo'>('all');
  const [globalMuted, setGlobalMuted] = useState<boolean>(true);
  const [activeCommentSub, setActiveCommentSub] = useState<Submission | null>(null);
  const [commentText, setCommentText] = useState('');
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const mountTimeRef = useRef<number>(Date.now());

  useEffect(() => {
    mountTimeRef.current = Date.now();
  }, [selectedCategory, mediaFilter]);

  const filtered = submissions.filter((s) => {
    if (s.status !== 'active') return false;
    if (selectedCategory !== 'All' && s.category !== selectedCategory) return false;
    if (mediaFilter !== 'all' && s.mediaType !== mediaFilter) return false;
    return true;
  });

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
            Vertical video &amp; photo arena. Swipe freestyle rap, dance, comedy, and creative challenge drops, then cast verified votes.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button id="feed-drop-video-btn" className="btn-gold" onClick={() => onOpenSubmitModal('video')}>
            <Film size={16} /> Upload Video
          </button>
          <button id="feed-drop-entry-btn" className="btn-glow" onClick={() => onOpenSubmitModal('photo')}>
            <Plus size={16} /> Drop Photo
          </button>
        </div>
      </div>

      {/* Media Type Switcher */}
      <div style={{ display: 'flex', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
        <button className={`cq-chip ${mediaFilter === 'all' ? 'active' : ''}`} onClick={() => setMediaFilter('all')}>
          All Drops
        </button>
        <button className={`cq-chip ${mediaFilter === 'video' ? 'active' : ''}`} onClick={() => setMediaFilter('video')}>
          Short Videos
        </button>
        <button className={`cq-chip ${mediaFilter === 'photo' ? 'active' : ''}`} onClick={() => setMediaFilter('photo')}>
          Photo Challenges
        </button>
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
            </div>
          ) : (
            <div className="cq-vertical-scroller">
              {filtered.map((sub) => {
                const isLiked = likedIds.has(sub.id);
                const isVoted = votedSubmissionIds.has(sub.id);
                const isFollowing = followingIds.has(sub.authorId);
                const isOwn = currentUserId === sub.authorId;
                const isVideo = sub.mediaType === 'video' && Boolean(sub.videoUrl);

                return (
                  <article key={sub.id} className="cq-reel-card">
                    {isVideo ? (
                      <VerticalVideoPlayer
                        src={sub.videoUrl!}
                        poster={sub.posterDataUrl}
                        durationSec={sub.videoDurationSec}
                        muted={globalMuted}
                        onToggleMute={() => setGlobalMuted((m) => !m)}
                      />
                    ) : (
                      <img src={sub.mediaDataUrl} alt={sub.caption} className="cq-reel-img" />
                    )}
                    <div className="cq-reel-gradient" />

                    <div className="cq-reel-top" style={{ zIndex: 4 }}>
                      <span className="cq-pill purple">{sub.category}</span>
                      <span className="cq-pill blue">{sub.challengeTitle}</span>
                    </div>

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
                        className="cq-rail-btn"
                        aria-label="Share entry"
                        onClick={() => onShare(sub)}
                      >
                        <span className="cq-rail-circle">
                          <Share2 size={19} />
                        </span>
                        <span>{sub.shareCount || 0}</span>
                      </button>

                      <button
                        className="cq-rail-btn"
                        aria-label="Report content"
                        onClick={() => onReport('submission', sub.id, sub.authorId)}
                      >
                        <span className="cq-rail-circle">
                          <Flag size={17} />
                        </span>
                      </button>
                    </div>

                    <div className="cq-reel-bottom" style={{ zIndex: 4 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        {sub.authorAvatar ? (
                          <img src={sub.authorAvatar} alt={sub.authorName} className="cq-avatar" />
                        ) : (
                          <div className="cq-avatar">{(sub.authorName || 'C')[0].toUpperCase()}</div>
                        )}
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontWeight: 800, fontSize: '0.96rem' }}>{sub.authorName}</div>
                          <div style={{ fontSize: '0.78rem', color: 'var(--blue-400)' }}>@{sub.authorHandle}</div>
                        </div>
                        {!isOwn && (
                          <button
                            className="btn-ghost"
                            style={{ padding: '5px 10px', fontSize: '0.76rem', marginLeft: 'auto' }}
                            onClick={() => onFollow(sub.authorId)}
                          >
                            {isFollowing ? <UserCheck size={14} /> : <UserPlus size={14} />}
                            {isFollowing ? 'Following' : 'Follow'}
                          </button>
                        )}
                      </div>
                      <p style={{ fontSize: '0.9rem', lineHeight: 1.45, color: '#eef2ff' }}>{sub.caption}</p>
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
                );
              })}
            </div>
          )}
        </div>

        {/* Right Companion Rail */}
        <aside style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="cq-card">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
              <ShieldCheck size={18} color="#f5c542" />
              <h3 style={{ fontFamily: 'var(--font-display)', fontSize: '1.05rem' }}>Fair Play &amp; Anti-Bot Voting</h3>
            </div>
            <p style={{ fontSize: '0.84rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
              Every vote is server-verified with signed account identity, one-vote-per-entry locking, self-vote blocking, and sliding-window rate limits.
            </p>
            <div style={{ marginTop: 12, paddingTop: 10, borderTop: '1px solid rgba(255,255,255,0.08)', fontSize: '0.78rem', color: 'var(--gold-400)' }}>
              All core features are 100% free. XP &amp; leaderboard points carry no monetary value.
            </div>
          </div>

          <div className="cq-card">
            <span className="cq-pill gold" style={{ marginBottom: 10 }}>Video &amp; Photo Studio</span>
            <h3 style={{ fontFamily: 'var(--font-display)', fontSize: '1.05rem', marginBottom: 6 }}>
              Short Video Challenges Are Live
            </h3>
            <p style={{ fontSize: '0.84rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
              Record directly from your iPhone or Android camera or upload MP4/MOV clips (5 seconds to 3 minutes) with automatic optimization and smooth vertical streaming.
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
                rel="noopener noreferrer"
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
                <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>{activeCommentSub.challengeTitle}</p>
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
                      <span style={{ fontWeight: 700, fontSize: '0.84rem' }}>
                        {c.authorName} <span style={{ color: 'var(--blue-400)', fontWeight: 500 }}>@{c.authorHandle}</span>
                      </span>
                      <button
                        style={{ color: 'var(--text-muted)', fontSize: '0.72rem' }}
                        onClick={() => onReport('comment', c.id, c.authorId)}
                      >
                        Report
                      </button>
                    </div>
                    <p style={{ fontSize: '0.86rem', color: 'var(--text-primary)' }}>{c.body}</p>
                  </div>
                ))
              )}
            </div>

            <form onSubmit={handleSendComment} style={{ display: 'flex', gap: 8 }}>
              <input
                className="cq-input"
                placeholder="Write a hype comment..."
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
