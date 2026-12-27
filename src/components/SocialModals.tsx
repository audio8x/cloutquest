import React, { useMemo, useState } from 'react';
import {
  Search,
  X,
  UserPlus,
  UserCheck,
  Users,
  Award,
  Flame,
  Swords,
  Heart,
  Film,
  Camera,
  Trophy,
  Send,
  MessageSquare,
  Sparkles,
} from 'lucide-react';
import {
  BADGE_CATALOG,
  Battle,
  Challenge,
  PublicProfile,
  Submission,
  Team,
  UserCosmetics,
} from '../types';
import { formatDuration } from '../utils/videoProcess';
import { getCosmeticById } from '../utils/adNetwork';
import { PostActionMenu } from './PostMenuModals';

interface UserSearchModalProps {
  profiles: PublicProfile[];
  followingIds: Set<string>;
  followerCounts: Record<string, number>;
  currentUserId?: string;
  onClose: () => void;
  onFollow: (targetUid: string) => Promise<void>;
  onSelectProfile: (uid: string) => void;
}

export const UserSearchModal: React.FC<UserSearchModalProps> = ({
  profiles,
  followingIds,
  followerCounts,
  currentUserId,
  onClose,
  onFollow,
  onSelectProfile,
}) => {
  const [queryText, setQueryText] = useState('');
  const [busyUid, setBusyUid] = useState<string | null>(null);

  const results = useMemo(() => {
    const q = queryText.trim().toLowerCase().replace(/^@/, '');
    const sorted = [...profiles].sort((a, b) => (b.xp || 0) - (a.xp || 0));
    if (!q) return sorted.slice(0, 30);
    return sorted.filter(
      (p) =>
        (p.displayName || '').toLowerCase().includes(q) ||
        (p.handle || '').toLowerCase().includes(q) ||
        (p.bio || '').toLowerCase().includes(q)
    );
  }, [profiles, queryText]);

  return (
    <div className="cq-modal-backdrop" onClick={onClose}>
      <div className="cq-modal" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
          <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.22rem', display: 'flex', alignItems: 'center', gap: 8 }}>
            <Search size={18} color="#00e5ff" /> Find Creators
          </h2>
          <button type="button" className="btn-ghost" onClick={onClose} aria-label="Close search">
            <X size={16} />
          </button>
        </div>

        <div style={{ position: 'relative', marginBottom: 14 }}>
          <input
            id="creator-search-input"
            className="cq-input"
            autoFocus
            placeholder="Search by username, @handle, or bio..."
            value={queryText}
            onChange={(e) => setQueryText(e.target.value)}
          />
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 390, overflowY: 'auto' }}>
          {results.length === 0 ? (
            <p style={{ color: 'var(--text-secondary)', fontSize: '0.88rem', padding: '18px 0', textAlign: 'center' }}>
              No creators matched &ldquo;{queryText}&rdquo;.
            </p>
          ) : (
            results.map((p) => {
              const isOwn = currentUserId === p.uid;
              const isFollowing = followingIds.has(p.uid);
              const fCount = followerCounts[p.uid] ?? p.followersCount ?? 0;
              return (
                <div
                  key={p.uid}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                    padding: 10,
                    borderRadius: 12,
                    background: 'rgba(255,255,255,0.04)',
                    border: '1px solid rgba(255,255,255,0.08)',
                  }}
                >
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onSelectProfile(p.uid);
                    }}
                    style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, textAlign: 'left', flex: 1 }}
                  >
                    {p.avatarUrl ? (
                      <img src={p.avatarUrl} alt={p.displayName} className="cq-avatar" />
                    ) : (
                      <div className="cq-avatar">{(p.displayName || 'C')[0].toUpperCase()}</div>
                    )}
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 800, fontSize: '0.9rem', display: 'flex', alignItems: 'center', gap: 6 }}>
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {p.displayName}
                        </span>
                        <span className="cq-pill purple" style={{ fontSize: '0.64rem', padding: '2px 7px' }}>
                          LVL {p.level || 1}
                        </span>
                      </div>
                      <div style={{ fontSize: '0.76rem', color: 'var(--blue-400)' }}>
                        @{p.handle} • {fCount} {fCount === 1 ? 'follower' : 'followers'}
                      </div>
                    </div>
                  </button>

                  {!isOwn && (
                    <button
                      type="button"
                      className={isFollowing ? 'btn-ghost' : 'btn-glow'}
                      style={{ padding: '6px 11px', fontSize: '0.76rem', flexShrink: 0 }}
                      disabled={busyUid === p.uid}
                      onClick={async () => {
                        setBusyUid(p.uid);
                        try {
                          await onFollow(p.uid);
                        } finally {
                          setBusyUid(null);
                        }
                      }}
                    >
                      {isFollowing ? <UserCheck size={14} /> : <UserPlus size={14} />}
                      {isFollowing ? 'Following' : 'Follow'}
                    </button>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};

interface FollowListModalProps {
  targetProfile: PublicProfile;
  initialTab: 'followers' | 'following';
  followers: PublicProfile[];
  following: PublicProfile[];
  myFollowingIds: Set<string>;
  currentUserId?: string;
  onClose: () => void;
  onFollow: (targetUid: string) => Promise<void>;
  onSelectProfile: (uid: string) => void;
}

export const FollowListModal: React.FC<FollowListModalProps> = ({
  targetProfile,
  initialTab,
  followers,
  following,
  myFollowingIds,
  currentUserId,
  onClose,
  onFollow,
  onSelectProfile,
}) => {
  const [tab, setTab] = useState<'followers' | 'following'>(initialTab);
  const [busyUid, setBusyUid] = useState<string | null>(null);
  const list = tab === 'followers' ? followers : following;

  return (
    <div className="cq-modal-backdrop" onClick={onClose}>
      <div className="cq-modal" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
          <div>
            <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.18rem', display: 'flex', alignItems: 'center', gap: 8 }}>
              <Users size={18} color="#a855f7" /> @{targetProfile.handle}
            </h2>
          </div>
          <button type="button" className="btn-ghost" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 14 }}>
          <button
            type="button"
            className={tab === 'followers' ? 'btn-glow' : 'btn-ghost'}
            style={{ padding: '8px 10px', fontSize: '0.84rem' }}
            onClick={() => setTab('followers')}
          >
            Followers ({followers.length})
          </button>
          <button
            type="button"
            className={tab === 'following' ? 'btn-glow' : 'btn-ghost'}
            style={{ padding: '8px 10px', fontSize: '0.84rem' }}
            onClick={() => setTab('following')}
          >
            Following ({following.length})
          </button>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 360, overflowY: 'auto' }}>
          {list.length === 0 ? (
            <p style={{ color: 'var(--text-secondary)', fontSize: '0.86rem', textAlign: 'center', padding: '24px 0' }}>
              {tab === 'followers' ? 'No followers yet.' : 'Not following any creators yet.'}
            </p>
          ) : (
            list.map((u) => {
              const isOwn = currentUserId === u.uid;
              const isFollowing = myFollowingIds.has(u.uid);
              return (
                <div
                  key={u.uid}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                    padding: 10,
                    borderRadius: 12,
                    background: 'rgba(255,255,255,0.04)',
                    border: '1px solid rgba(255,255,255,0.08)',
                  }}
                >
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onSelectProfile(u.uid);
                    }}
                    style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, textAlign: 'left', flex: 1 }}
                  >
                    {u.avatarUrl ? (
                      <img src={u.avatarUrl} alt={u.displayName} className="cq-avatar" />
                    ) : (
                      <div className="cq-avatar">{(u.displayName || 'C')[0].toUpperCase()}</div>
                    )}
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 700, fontSize: '0.88rem' }}>{u.displayName}</div>
                      <div style={{ fontSize: '0.76rem', color: 'var(--blue-400)' }}>
                        @{u.handle} • LVL {u.level || 1}
                      </div>
                    </div>
                  </button>

                  {!isOwn && (
                    <button
                      type="button"
                      className={isFollowing ? 'btn-ghost' : 'btn-glow'}
                      style={{ padding: '6px 11px', fontSize: '0.76rem', flexShrink: 0 }}
                      disabled={busyUid === u.uid}
                      onClick={async () => {
                        setBusyUid(u.uid);
                        try {
                          await onFollow(u.uid);
                        } finally {
                          setBusyUid(null);
                        }
                      }}
                    >
                      {isFollowing ? <UserCheck size={14} /> : <UserPlus size={14} />}
                      {isFollowing ? 'Following' : 'Follow'}
                    </button>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};

interface CreatorProfileModalProps {
  creator: PublicProfile;
  cosmetics?: UserCosmetics | null;
  globalRank: number;
  posts: Submission[];
  followersCount: number;
  followingCount: number;
  totalLikes: number;
  isFollowing: boolean;
  isOwnProfile: boolean;
  isAdmin: boolean;
  bookmarkedIds: Set<string>;
  challenges: Challenge[];
  battles: Battle[];
  teams: Team[];
  onClose: () => void;
  onFollow: (targetUid: string) => Promise<void>;
  onOpenFollowList: (uid: string, tab: 'followers' | 'following') => void;
  onMessageUser: (uid: string) => void;
  onSendGameInvite: (targetProfile: PublicProfile, gameLabel: string, targetTab: string) => Promise<void>;
  onEditCaption: (sub: Submission) => void;
  onDeletePost: (sub: Submission) => void;
  onShare: (sub: Submission) => void;
  onToggleBookmark: (sub: Submission) => void;
  onReport: (sub: Submission) => void;
}

export const CreatorProfileModal: React.FC<CreatorProfileModalProps> = ({
  creator,
  cosmetics,
  globalRank,
  posts,
  followersCount,
  followingCount,
  totalLikes,
  isFollowing,
  isOwnProfile,
  isAdmin,
  bookmarkedIds,
  challenges,
  battles,
  teams,
  onClose,
  onFollow,
  onOpenFollowList,
  onMessageUser,
  onSendGameInvite,
  onEditCaption,
  onDeletePost,
  onShare,
  onToggleBookmark,
  onReport,
}) => {
  const [followBusy, setFollowBusy] = useState(false);
  const [showInviteBox, setShowInviteBox] = useState(false);
  const [inviteChoice, setInviteChoice] = useState('battle');
  const [sendingInvite, setSendingInvite] = useState(false);
  const [mediaTab, setMediaTab] = useState<'all' | 'video' | 'photo'>('all');

  const equippedFrame = getCosmeticById(cosmetics?.equippedFrame);
  const equippedBadge = getCosmeticById(cosmetics?.equippedBadge);
  const equippedAura = getCosmeticById(cosmetics?.equippedAura);

  const filteredPosts = useMemo(
    () => posts.filter((p) => (mediaTab === 'all' ? true : p.mediaType === mediaTab)),
    [posts, mediaTab]
  );

  const inviteOptions = useMemo(() => {
    const opts: { value: string; label: string; tab: string }[] = [
      { value: 'battle', label: '1v1 Creator Battle Arena', tab: 'battles' },
    ];
    for (const c of challenges.slice(0, 4)) {
      opts.push({ value: `challenge:${c.id}`, label: `Challenge: ${c.title}`, tab: 'challenges' });
    }
    for (const b of battles.filter((x) => x.status === 'open').slice(0, 3)) {
      opts.push({ value: `openbattle:${b.id}`, label: `Open 1v1: ${b.title}`, tab: 'battles' });
    }
    for (const t of teams.slice(0, 3)) {
      opts.push({ value: `team:${t.id}`, label: `Squad: [${t.tag}] ${t.name}`, tab: 'teams' });
    }
    return opts;
  }, [challenges, battles, teams]);

  const handleInviteSend = async () => {
    const picked = inviteOptions.find((o) => o.value === inviteChoice) || inviteOptions[0];
    setSendingInvite(true);
    try {
      await onSendGameInvite(creator, picked.label, picked.tab);
      setShowInviteBox(false);
    } finally {
      setSendingInvite(false);
    }
  };

  return (
    <div className="cq-modal-backdrop" onClick={onClose}>
      <div className="cq-modal" style={{ maxWidth: 680 }} onClick={(e) => e.stopPropagation()}>
        <div
          className={`banner-${creator.bannerTheme || 'obsidian-purple'} ${equippedAura?.cssClass || ''}`}
          style={{ borderRadius: 16, padding: 18, marginBottom: 16, border: '1px solid rgba(168,85,247,0.4)' }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
              {creator.avatarUrl ? (
                <img
                  src={creator.avatarUrl}
                  alt={creator.displayName}
                  className={`cq-avatar ${equippedFrame?.cssClass || ''}`}
                  style={{ width: 64, height: 64 }}
                />
              ) : (
                <div
                  className={`cq-avatar ${equippedFrame?.cssClass || ''}`}
                  style={{ width: 64, height: 64, fontSize: '1.45rem' }}
                >
                  {(creator.displayName || 'C')[0].toUpperCase()}
                </div>
              )}
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.35rem' }}>{creator.displayName}</h2>
                  <span className="cq-pill gold">LVL {creator.level || 1}</span>
                  {equippedBadge && (
                    <span className={`cq-pill ${equippedBadge.tier} ${equippedBadge.cssClass}`}>
                      <Sparkles size={11} /> {equippedBadge.name}
                    </span>
                  )}
                  {globalRank > 0 && (
                    <span className="cq-pill blue">
                      <Trophy size={11} /> #{globalRank}
                    </span>
                  )}
                </div>
                <div style={{ color: 'var(--blue-400)', fontSize: '0.84rem', fontWeight: 700 }}>
                  @{creator.handle} • {creator.rankTitle || 'Contender'}
                </div>
                {creator.bio && (
                  <p style={{ fontSize: '0.84rem', color: '#eef2ff', marginTop: 6 }}>{creator.bio}</p>
                )}
              </div>
            </div>
            <button type="button" className="btn-ghost" onClick={onClose} aria-label="Close creator profile">
              <X size={16} />
            </button>
          </div>

          {/* Clickable Followers / Following / Total Likes / Posts Stats */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 8, marginTop: 14 }}>
            <div className="cq-mini-stat">
              <div className="cq-mini-stat-val">{posts.length}</div>
              <div className="cq-mini-stat-lbl">Posts</div>
            </div>
            <button
              type="button"
              className="cq-mini-stat clickable"
              onClick={() => onOpenFollowList(creator.uid, 'followers')}
            >
              <div className="cq-mini-stat-val">{followersCount}</div>
              <div className="cq-mini-stat-lbl">Followers</div>
            </button>
            <button
              type="button"
              className="cq-mini-stat clickable"
              onClick={() => onOpenFollowList(creator.uid, 'following')}
            >
              <div className="cq-mini-stat-val">{followingCount}</div>
              <div className="cq-mini-stat-lbl">Following</div>
            </button>
            <div className="cq-mini-stat">
              <div className="cq-mini-stat-val">{totalLikes}</div>
              <div className="cq-mini-stat-lbl">Total Likes</div>
            </div>
          </div>

          {!isOwnProfile && (
            <div style={{ display: 'flex', gap: 8, marginTop: 14, flexWrap: 'wrap' }}>
              <button
                type="button"
                className={isFollowing ? 'btn-ghost' : 'btn-glow'}
                disabled={followBusy}
                onClick={async () => {
                  setFollowBusy(true);
                  try {
                    await onFollow(creator.uid);
                  } finally {
                    setFollowBusy(false);
                  }
                }}
              >
                {isFollowing ? <UserCheck size={15} /> : <UserPlus size={15} />}
                {isFollowing ? 'Following' : 'Follow'}
              </button>
              <button
                type="button"
                className="btn-ghost"
                onClick={() => {
                  onClose();
                  onMessageUser(creator.uid);
                }}
              >
                <MessageSquare size={15} /> Message
              </button>
              <button
                type="button"
                className="btn-gold"
                onClick={() => setShowInviteBox((v) => !v)}
              >
                <Swords size={15} /> Invite to Game
              </button>
            </div>
          )}

          {showInviteBox && !isOwnProfile && (
            <div
              style={{
                marginTop: 12,
                padding: 12,
                borderRadius: 12,
                background: 'rgba(8,8,18,0.82)',
                border: '1px solid rgba(245,197,66,0.4)',
                display: 'flex',
                flexWrap: 'wrap',
                gap: 8,
                alignItems: 'center',
              }}
            >
              <select
                className="cq-select"
                style={{ flex: 1, minWidth: 200 }}
                value={inviteChoice}
                onChange={(e) => setInviteChoice(e.target.value)}
              >
                {inviteOptions.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <button type="button" className="btn-glow" disabled={sendingInvite} onClick={handleInviteSend}>
                <Send size={14} /> {sendingInvite ? 'Sending...' : 'Send Invite'}
              </button>
            </div>
          )}
        </div>

        {/* CloutQuest Game Achievements & Rankings */}
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 8,
            marginBottom: 14,
            padding: 12,
            borderRadius: 12,
            background: 'rgba(255,255,255,0.03)',
            border: '1px solid rgba(255,255,255,0.08)',
          }}
        >
          <span className="cq-pill gold">
            <Trophy size={11} /> {(creator.xp || 0).toLocaleString()} XP
          </span>
          <span className="cq-pill purple">
            <Flame size={11} /> {creator.streakCount || 0}d Streak
          </span>
          <span className="cq-pill blue">
            <Swords size={11} /> {creator.battleWins || 0}W / {creator.battleLosses || 0}L
          </span>
          {(creator.badges || []).slice(0, 5).map((bId) => {
            const b = BADGE_CATALOG[bId];
            if (!b) return null;
            return (
              <span key={bId} className={`cq-pill ${b.tier}`}>
                <Award size={11} /> {b.label}
              </span>
            );
          })}
        </div>

        {/* Uploaded Media Grid */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
          <h3 style={{ fontFamily: 'var(--font-display)', fontSize: '1.05rem' }}>
            Uploaded Media ({filteredPosts.length})
          </h3>
          <div style={{ display: 'flex', gap: 6 }}>
            <button className={`cq-chip ${mediaTab === 'all' ? 'active' : ''}`} onClick={() => setMediaTab('all')}>All</button>
            <button className={`cq-chip ${mediaTab === 'video' ? 'active' : ''}`} onClick={() => setMediaTab('video')}>Videos</button>
            <button className={`cq-chip ${mediaTab === 'photo' ? 'active' : ''}`} onClick={() => setMediaTab('photo')}>Photos</button>
          </div>
        </div>

        {filteredPosts.length === 0 ? (
          <p style={{ color: 'var(--text-secondary)', fontSize: '0.86rem', textAlign: 'center', padding: '24px 0' }}>
            No uploads in this tab yet.
          </p>
        ) : (
          <div className="cq-media-grid">
            {filteredPosts.map((s) => {
              const canManage = isOwnProfile || isAdmin;
              return (
                <div key={s.id} className="cq-media-tile">
                  <div style={{ position: 'relative', aspectRatio: '3 / 4', background: '#05050b' }}>
                    {s.mediaType === 'video' && s.videoUrl ? (
                      <video
                        src={s.videoUrl}
                        poster={s.posterDataUrl || undefined}
                        controls
                        playsInline
                        preload="metadata"
                        style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                      />
                    ) : (
                      <img src={s.mediaDataUrl} alt={s.caption} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                    )}
                    <div style={{ position: 'absolute', top: 8, right: 8, zIndex: 10 }}>
                      <PostActionMenu
                        submission={s}
                        canManage={canManage}
                        isBookmarked={bookmarkedIds.has(s.id)}
                        compact
                        onEditCaption={onEditCaption}
                        onDeletePost={onDeletePost}
                        onShare={onShare}
                        onToggleBookmark={onToggleBookmark}
                        onReport={onReport}
                      />
                    </div>
                    <div style={{ position: 'absolute', bottom: 8, left: 8, display: 'flex', gap: 5 }}>
                      <span className="cq-pill muted" style={{ background: 'rgba(6,6,14,0.8)', fontSize: '0.66rem' }}>
                        {s.mediaType === 'video' ? <Film size={10} /> : <Camera size={10} />}
                        {s.mediaType === 'video' && s.videoDurationSec ? formatDuration(s.videoDurationSec) : s.mediaType}
                      </span>
                    </div>
                  </div>
                  <div style={{ padding: 9 }}>
                    <div style={{ fontSize: '0.78rem', fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {s.caption}
                    </div>
                    <div style={{ fontSize: '0.72rem', color: 'var(--blue-400)', marginTop: 4, display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                        <Heart size={11} /> {s.likeCount || 0}
                      </span>
                      <span>{s.voteCount || 0} votes</span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
