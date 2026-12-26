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
} from 'lucide-react';
import {
  AdPlacement,
  CHALLENGE_CATEGORIES,
  CommentItem,
  PublicProfile,
  Submission,
} from '../types';
import { formatBytes } from '../utils/imageCompress';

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
  onOpenSubmitModal: () => void;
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
  const [activeCommentSub, setActiveCommentSub] = useState<Submission | null>(null);
  const [commentText, setCommentText] = useState('');
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const mountTimeRef = useRef<number>(Date.now());

  useEffect(() => {
    mountTimeRef.current = Date.now();
  }, [selectedCategory]);

  const filtered = submissions.filter(
    (s) => s.status === 'active' && (selectedCategory === 'All' || s.category === selectedCategory)
  );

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
    <section aria-label="Vertical Discovery Feed">
      <div className="cq-page-header">
        <div>
          <h1 className="cq-h1">Discovery Feed</h1>
          <p className="cq-subtitle">
            Vertical creator spotlight. Vote with anti-bot protection, spark discussions, and boost rising contenders.
          </p>
        </div>
        <button id="feed-drop-entry-btn" className="btn-glow" onClick={onOpenSubmitModal}>
          <Plus size={17} /> Drop Challenge Entry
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
              <p style={{ color: 'var(--text-secondary)', maxWidth: 380, fontSize: '0.9rem' }}>
                CloutQuest uses 100% real creators—no bots, no synthetic posts. Upload your compressed photo entry to kick off the feed and claim your First Drop badge.
              </p>
              <button className="btn-glow" onClick={onOpenSubmitModal}>
                <Flame size={16} /> Upload First Entry
              </button>
            </div>
          ) : (
            <div className="cq-vertical-scroller">
              {filtered.map((sub) => {
                const isLiked = likedIds.has(sub.id);
                const isVoted = votedSubmissionIds.has(sub.id);
                const isFollowing = followingIds.has(sub.authorId);
                const isOwn = currentUserId === sub.authorId;

                return (
                  <article key={sub.id} className="cq-reel-card">
                    <img src={sub.mediaDataUrl} alt={sub.caption} className="cq-reel-img" />
                    <div className="cq-reel-gradient" />

                    <div className="cq-reel-top">
                      <span className="cq-pill purple">{sub.category}</span>
                      <span className="cq-pill blue">{sub.challengeTitle}</span>
                    </div>

                    <div className="cq-reel-rail">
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

                    <div className="cq-reel-bottom">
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
                      <div style={{ display: 'flex', gap: 10, fontSize: '0.74rem', color: 'var(--text-secondary)' }}>
                        <span>Photo Entry</span>
                        {sub.compressedBytes ? <span>Optimized {formatBytes(sub.compressedBytes)}</span> : null}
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
              <h3 style={{ fontFamily: 'var(--font-display)', fontSize: '1.05rem' }}>Fair Play & Anti-Bot Voting</h3>
            </div>
            <p style={{ fontSize: '0.84rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
              Every vote is server-verified with signed account identity, one-vote-per-entry locking, self-vote blocking, and sliding-window rate limits.
            </p>
            <div style={{ marginTop: 12, paddingTop: 10, borderTop: '1px solid rgba(255,255,255,0.08)', fontSize: '0.78rem', color: 'var(--gold-400)' }}>
              All core features are 100% free. XP &amp; leaderboard points carry no monetary value.
            </div>
          </div>

          <div className="cq-card">
            <span className="cq-pill blue" style={{ marginBottom: 10 }}>Media Roadmap</span>
            <h3 style={{ fontFamily: 'var(--font-display)', fontSize: '1.05rem', marginBottom: 6 }}>
              Photo Challenges Live Now
            </h3>
            <p style={{ fontSize: '0.84rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
              Photos are automatically compressed in your browser before upload to keep load times instant. Short vertical video clips unlock in Phase 2!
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
