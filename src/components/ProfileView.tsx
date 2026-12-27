import React, { useMemo, useState } from 'react';
import {
  Flame,
  Award,
  Copy,
  Check,
  Upload,
  Sparkles,
  Save,
  Share2,
  UserCheck,
  Trophy,
  Heart,
  Film,
  Camera,
  Bookmark,
  Swords,
  Play,
} from 'lucide-react';
import {
  BADGE_CATALOG,
  CHALLENGE_CATEGORIES,
  PublicProfile,
  Submission,
  UserAccount,
  UserCosmetics,
  xpProgressForLevel,
} from '../types';
import { compressImageFile, formatBytes } from '../utils/imageCompress';
import { formatDuration } from '../utils/videoProcess';
import { getCosmeticById } from '../utils/adNetwork';
import { PostActionMenu } from './PostMenuModals';

interface ProfileViewProps {
  account: UserAccount | null;
  profile: PublicProfile | null;
  cosmetics?: UserCosmetics | null;
  rewardedAdsEnabled?: boolean;
  mySubmissions: Submission[];
  bookmarkedSubmissions: Submission[];
  bookmarkedIds: Set<string>;
  followersCount: number;
  followingCount: number;
  totalLikes: number;
  globalRank: number;
  isAdmin: boolean;
  onSignIn: () => void;
  onClaimStreak: () => Promise<void>;
  onUpdateProfile: (payload: {
    displayName: string;
    handle: string;
    bio: string;
    favoriteCategory: string;
    bannerTheme: PublicProfile['bannerTheme'];
    avatarUrl?: string;
  }) => Promise<void>;
  onOpenFollowList: (uid: string, tab: 'followers' | 'following') => void;
  onOpenCosmeticVault: () => void;
  onEditCaption: (sub: Submission) => void;
  onDeletePost: (sub: Submission) => void;
  onShare: (sub: Submission) => void;
  onToggleBookmark: (sub: Submission) => void;
  onSelectProfile: (uid: string) => void;
}

const FREE_THEMES: { id: PublicProfile['bannerTheme']; label: string }[] = [
  { id: 'obsidian-purple', label: 'Obsidian Purple' },
  { id: 'cyber-blue', label: 'Cyber Neon Blue' },
  { id: 'championship-gold', label: 'Championship Gold' },
  { id: 'crimson-pulse', label: 'Crimson Pulse' },
];

export const ProfileView: React.FC<ProfileViewProps> = ({
  account,
  profile,
  cosmetics,
  rewardedAdsEnabled = true,
  mySubmissions,
  bookmarkedSubmissions,
  bookmarkedIds,
  followersCount,
  followingCount,
  totalLikes,
  globalRank,
  isAdmin,
  onSignIn,
  onClaimStreak,
  onUpdateProfile,
  onOpenFollowList,
  onOpenCosmeticVault,
  onEditCaption,
  onDeletePost,
  onShare,
  onToggleBookmark,
  onSelectProfile,
}) => {
  const [editing, setEditing] = useState(false);
  const [displayName, setDisplayName] = useState(profile?.displayName || '');
  const [handle, setHandle] = useState(profile?.handle || '');
  const [bio, setBio] = useState(profile?.bio || '');
  const [favoriteCategory, setFavoriteCategory] = useState(profile?.favoriteCategory || 'Creativity');
  const [bannerTheme, setBannerTheme] = useState<PublicProfile['bannerTheme']>(profile?.bannerTheme || 'obsidian-purple');
  const [avatarUrl, setAvatarUrl] = useState(profile?.avatarUrl || '');
  const [avatarNote, setAvatarNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);
  const [claiming, setClaiming] = useState(false);
  const [gridTab, setGridTab] = useState<'all' | 'video' | 'photo' | 'bookmarks'>('all');

  const equippedFrame = getCosmeticById(cosmetics?.equippedFrame);
  const equippedBadge = getCosmeticById(cosmetics?.equippedBadge);
  const equippedAura = getCosmeticById(cosmetics?.equippedAura);

  const gridItems = useMemo(() => {
    if (gridTab === 'bookmarks') return bookmarkedSubmissions;
    if (gridTab === 'video') return mySubmissions.filter((s) => s.mediaType === 'video');
    if (gridTab === 'photo') return mySubmissions.filter((s) => s.mediaType === 'photo');
    return mySubmissions;
  }, [gridTab, mySubmissions, bookmarkedSubmissions]);

  if (!profile || !account) {
    return (
      <section className="cq-empty">
        <UserCheck size={36} color="#a855f7" />
        <h1 className="cq-h1" style={{ fontSize: '1.45rem' }}>Your CloutQuest Profile</h1>
        <p style={{ color: 'var(--text-secondary)', maxWidth: 420 }}>
          Sign in with Google to customize your profile, build your following, claim daily streaks, collect achievement badges, and manage your uploaded photos &amp; videos — 100% free forever.
        </p>
        <button className="btn-glow" onClick={onSignIn}>Sign in with Google</button>
      </section>
    );
  }

  const startEdit = () => {
    setDisplayName(profile.displayName);
    setHandle(profile.handle);
    setBio(profile.bio);
    setFavoriteCategory(profile.favoriteCategory || 'Creativity');
    setBannerTheme(profile.bannerTheme || 'obsidian-purple');
    setAvatarUrl(profile.avatarUrl || '');
    setAvatarNote('');
    setEditing(true);
  };

  const handleAvatarUpload = async (file?: File) => {
    if (!file) return;
    setAvatarNote('Compressing avatar...');
    try {
      const res = await compressImageFile(file, 360, 140_000);
      setAvatarUrl(res.dataUrl);
      setAvatarNote(`Compressed to ${formatBytes(res.compressedBytes)}`);
    } catch (err) {
      setAvatarNote(err instanceof Error ? err.message : 'Failed to compress avatar.');
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onUpdateProfile({ displayName, handle, bio, favoriteCategory, bannerTheme, avatarUrl });
      setEditing(false);
    } finally {
      setSaving(false);
    }
  };

  const todayUtc = new Date().toISOString().slice(0, 10);
  const claimedToday = account.lastCheckInDate === todayUtc;
  const xpInfo = xpProgressForLevel(profile.xp || 0, profile.level || 1);
  const inviteLink = `${window.location.origin}/?invite=${account.inviteCode}`;

  const copyInvite = async () => {
    try {
      await navigator.clipboard.writeText(inviteLink);
      setCopied(true);
      setTimeout(() => setCopied(false), 2200);
    } catch {
      window.prompt('Copy your invite link:', inviteLink);
    }
  };

  return (
    <section aria-label="User Profile">
      {/* Banner Header */}
      <div
        className={`cq-card banner-${profile.bannerTheme || 'obsidian-purple'} ${equippedAura?.cssClass || ''}`}
        style={{ padding: 24, marginBottom: 18, borderColor: 'rgba(168, 85, 247, 0.45)' }}
      >
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 16 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
            {profile.avatarUrl ? (
              <img
                src={profile.avatarUrl}
                alt={profile.displayName}
                className={`cq-avatar ${equippedFrame?.cssClass || ''}`}
                style={{ width: 76, height: 76 }}
              />
            ) : (
              <div
                className={`cq-avatar ${equippedFrame?.cssClass || ''}`}
                style={{ width: 76, height: 76, fontSize: '1.65rem' }}
              >
                {(profile.displayName || 'C')[0].toUpperCase()}
              </div>
            )}
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <h1 className="cq-h1" style={{ fontSize: '1.55rem' }}>{profile.displayName}</h1>
                <span className="cq-pill gold">LVL {profile.level}</span>
                {equippedBadge && (
                  <span className={`cq-pill ${equippedBadge.tier} ${equippedBadge.cssClass}`}>
                    <Sparkles size={11} /> {equippedBadge.name}
                  </span>
                )}
                {globalRank > 0 && (
                  <span className="cq-pill blue">
                    <Trophy size={11} /> Rank #{globalRank}
                  </span>
                )}
                {account.role !== 'user' && <span className="cq-pill purple">{account.role.toUpperCase()}</span>}
              </div>
              <div style={{ color: 'var(--blue-400)', fontWeight: 700, fontSize: '0.88rem', marginTop: 2 }}>
                @{profile.handle} • {profile.rankTitle}
              </div>
              <p style={{ color: '#e2e8f0', fontSize: '0.88rem', marginTop: 6, maxWidth: 540 }}>{profile.bio}</p>
            </div>
          </div>

          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button
              id="claim-streak-btn"
              className="btn-gold"
              disabled={claimedToday || claiming}
              onClick={async () => {
                setClaiming(true);
                try {
                  await onClaimStreak();
                } finally {
                  setClaiming(false);
                }
              }}
            >
              <Flame size={16} />
              {claimedToday ? `Streak Claimed (${profile.streakCount}d)` : 'Claim Daily Streak (+50 XP)'}
            </button>
            <button id="edit-profile-btn" className="btn-ghost" onClick={startEdit}>
              Edit Profile &amp; Bio
            </button>
          </div>
        </div>

        {/* Social Stats Bar (Posts / Followers / Following / Total Likes / Battle Record) */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))', gap: 10, marginTop: 18 }}>
          <div className="cq-mini-stat">
            <div className="cq-mini-stat-val">{mySubmissions.length}</div>
            <div className="cq-mini-stat-lbl">Posts</div>
          </div>
          <button
            type="button"
            id="profile-followers-btn"
            className="cq-mini-stat clickable"
            onClick={() => onOpenFollowList(profile.uid, 'followers')}
          >
            <div className="cq-mini-stat-val">{followersCount}</div>
            <div className="cq-mini-stat-lbl">Followers</div>
          </button>
          <button
            type="button"
            id="profile-following-btn"
            className="cq-mini-stat clickable"
            onClick={() => onOpenFollowList(profile.uid, 'following')}
          >
            <div className="cq-mini-stat-val">{followingCount}</div>
            <div className="cq-mini-stat-lbl">Following</div>
          </button>
          <div className="cq-mini-stat">
            <div className="cq-mini-stat-val">{totalLikes}</div>
            <div className="cq-mini-stat-lbl">Total Likes</div>
          </div>
          <div className="cq-mini-stat">
            <div className="cq-mini-stat-val" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <Swords size={15} color="#f5c542" /> {profile.battleWins || 0}W/{profile.battleLosses || 0}L
            </div>
            <div className="cq-mini-stat-lbl">1v1 Record</div>
          </div>
        </div>

        {/* Animated XP Bar */}
        <div style={{ marginTop: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem', marginBottom: 6 }}>
            <span style={{ fontWeight: 700 }}>Level {profile.level} Progress</span>
            <span style={{ color: 'var(--gold-400)', fontWeight: 700 }}>
              {profile.xp.toLocaleString()} / {xpInfo.nextXp.toLocaleString()} XP ({xpInfo.pct}%)
            </span>
          </div>
          <div className="cq-xp-track">
            <div className="cq-xp-fill" style={{ width: `${xpInfo.pct}%` }} />
          </div>
        </div>
      </div>

      {/* Edit Profile Panel */}
      {editing && (
        <form onSubmit={handleSave} className="cq-card" style={{ marginBottom: 18 }}>
          <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.15rem', marginBottom: 14 }}>Edit Profile &amp; Bio</h2>
          <div className="cq-grid-2" style={{ gap: 12 }}>
            <div className="cq-field">
              <label className="cq-label">Display Name</label>
              <input className="cq-input" required minLength={2} maxLength={60} value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
            </div>
            <div className="cq-field">
              <label className="cq-label">Handle (@username)</label>
              <input className="cq-input" required minLength={3} maxLength={24} value={handle} onChange={(e) => setHandle(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ''))} />
            </div>
            <div className="cq-field">
              <label className="cq-label">Favorite Category</label>
              <select className="cq-select" value={favoriteCategory} onChange={(e) => setFavoriteCategory(e.target.value)}>
                {CHALLENGE_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <div className="cq-field">
              <label className="cq-label">Free Banner Theme</label>
              <select className="cq-select" value={bannerTheme} onChange={(e) => setBannerTheme(e.target.value as PublicProfile['bannerTheme'])}>
                {FREE_THEMES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
              </select>
            </div>
          </div>
          <div className="cq-field">
            <label className="cq-label">Biography</label>
            <textarea className="cq-textarea" rows={2} maxLength={240} value={bio} onChange={(e) => setBio(e.target.value)} />
          </div>
          <div className="cq-field">
            <label className="cq-label">Profile Picture (Optional)</label>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <label className="btn-ghost" style={{ cursor: 'pointer' }}>
                <Upload size={14} /> Upload Avatar
                <input type="file" accept="image/*" style={{ display: 'none' }} onChange={(e) => handleAvatarUpload(e.target.files?.[0])} />
              </label>
              {avatarNote && <span style={{ fontSize: '0.8rem', color: 'var(--blue-400)' }}>{avatarNote}</span>}
            </div>
          </div>
          <div style={{ display: 'flex', gap: 10 }}>
            <button type="submit" className="btn-glow" disabled={saving}>
              <Save size={15} /> {saving ? 'Saving...' : 'Save Changes'}
            </button>
            <button type="button" className="btn-ghost" onClick={() => setEditing(false)}>Cancel</button>
          </div>
        </form>
      )}

      {/* Uploaded Pictures & Videos Grid + Bookmarks */}
      <div className="cq-card" style={{ marginBottom: 18 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 14 }}>
          <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.18rem' }}>
            {gridTab === 'bookmarks'
              ? `Saved Bookmarks (${bookmarkedSubmissions.length})`
              : `Your Uploads (${mySubmissions.length})`}
          </h2>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button className={`cq-chip ${gridTab === 'all' ? 'active' : ''}`} onClick={() => setGridTab('all')}>
              All ({mySubmissions.length})
            </button>
            <button className={`cq-chip ${gridTab === 'video' ? 'active' : ''}`} onClick={() => setGridTab('video')}>
              <Film size={12} style={{ marginRight: 4, verticalAlign: 'middle' }} />
              Videos
            </button>
            <button className={`cq-chip ${gridTab === 'photo' ? 'active' : ''}`} onClick={() => setGridTab('photo')}>
              <Camera size={12} style={{ marginRight: 4, verticalAlign: 'middle' }} />
              Photos
            </button>
            <button className={`cq-chip ${gridTab === 'bookmarks' ? 'active' : ''}`} onClick={() => setGridTab('bookmarks')}>
              <Bookmark size={12} style={{ marginRight: 4, verticalAlign: 'middle' }} />
              Saved ({bookmarkedSubmissions.length})
            </button>
          </div>
        </div>

        {gridItems.length === 0 ? (
          <p style={{ color: 'var(--text-secondary)', fontSize: '0.88rem', padding: '14px 0' }}>
            {gridTab === 'bookmarks'
              ? 'No bookmarked posts yet. Tap the bookmark icon on any video or photo in the feed to save it here.'
              : 'You have not uploaded any posts in this category yet. Enter a challenge to showcase your work here!'}
          </p>
        ) : (
          <div className="cq-media-grid">
            {gridItems.map((s) => {
              const canManage = s.authorId === profile.uid || isAdmin;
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
                        style={{ width: '100%', height: '100%', objectFit: 'cover', background: '#000' }}
                      />
                    ) : (
                      <img src={s.mediaDataUrl} alt={s.caption} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                    )}

                    {/* Three-dot Menu on Every Uploaded Picture & Video */}
                    <div style={{ position: 'absolute', top: 8, right: 8, zIndex: 12 }}>
                      <PostActionMenu
                        submission={s}
                        canManage={canManage}
                        isBookmarked={bookmarkedIds.has(s.id)}
                        compact
                        onEditCaption={onEditCaption}
                        onDeletePost={onDeletePost}
                        onShare={onShare}
                        onToggleBookmark={onToggleBookmark}
                      />
                    </div>

                    <div style={{ position: 'absolute', bottom: 8, left: 8, display: 'flex', gap: 5 }}>
                      <span className="cq-pill muted" style={{ background: 'rgba(6,6,14,0.82)', fontSize: '0.66rem' }}>
                        {s.mediaType === 'video' ? <Film size={10} /> : <Camera size={10} />}
                        {s.mediaType === 'video' && s.videoDurationSec ? formatDuration(s.videoDurationSec) : s.category}
                      </span>
                    </div>
                  </div>
                  <div style={{ padding: 10 }}>
                    {gridTab === 'bookmarks' && (
                      <button
                        type="button"
                        onClick={() => onSelectProfile(s.authorId)}
                        style={{ fontSize: '0.74rem', color: 'var(--blue-400)', fontWeight: 700, marginBottom: 3, display: 'block' }}
                      >
                        @{s.authorHandle}
                      </button>
                    )}
                    <div style={{ fontWeight: 700, fontSize: '0.84rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {s.challengeTitle}
                    </div>
                    <p style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginTop: 3, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                      {s.caption}
                    </p>
                    <div style={{ fontSize: '0.73rem', color: 'var(--blue-400)', marginTop: 6, display: 'flex', gap: 8, alignItems: 'center' }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                        <Heart size={11} /> {s.likeCount || 0}
                      </span>
                      <span>{s.voteCount || 0} votes</span>
                      <span>{s.commentCount || 0} comments</span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Existing Game Achievements, Rankings & Invites */}
      <div className="cq-grid-2">
        <div className="cq-card">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
            <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.15rem', display: 'flex', alignItems: 'center', gap: 8 }}>
              <Award size={18} color="#f5c542" /> Game Achievements ({profile.badges?.length || 0}/{Object.keys(BADGE_CATALOG).length})
            </h2>
            <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>Best Streak: {profile.longestStreak || 0}d</span>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: 10 }}>
            {Object.values(BADGE_CATALOG).map((badge) => {
              const unlocked = (profile.badges || []).includes(badge.id);
              return (
                <div
                  key={badge.id}
                  style={{
                    padding: 11,
                    borderRadius: 12,
                    background: unlocked ? 'rgba(168,85,247,0.14)' : 'rgba(255,255,255,0.03)',
                    border: unlocked ? '1px solid rgba(245,197,66,0.4)' : '1px solid rgba(255,255,255,0.07)',
                    opacity: unlocked ? 1 : 0.48,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
                    <span className={`cq-pill ${unlocked ? badge.tier : 'muted'}`}>{badge.label}</span>
                  </div>
                  <p style={{ fontSize: '0.74rem', color: 'var(--text-secondary)', marginTop: 4 }}>{badge.description}</p>
                </div>
              );
            })}
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="cq-card">
            <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.12rem', display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
              <Share2 size={17} color="#00e5ff" /> Invite Friends (+100 XP Each)
            </h2>
            <p style={{ fontSize: '0.84rem', color: 'var(--text-secondary)', marginBottom: 10 }}>
              Share your unique link. When a new player signs up through it, you both unlock +100 XP and referral badges.
            </p>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 10 }}>
              <input className="cq-input" readOnly value={inviteLink} aria-label="Your referral invite link" />
              <button className="btn-glow" onClick={copyInvite} style={{ flexShrink: 0 }}>
                {copied ? <Check size={15} /> : <Copy size={15} />}
                {copied ? 'Copied' : 'Copy'}
              </button>
            </div>
            <div style={{ fontSize: '0.78rem', color: 'var(--gold-400)', fontWeight: 700 }}>
              Code: {account.inviteCode} • Friends Recruited: {account.referralCount || 0}
            </div>
          </div>

          <div className="cq-card" style={{ borderColor: 'rgba(245, 197, 66, 0.35)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, gap: 8 }}>
              <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.12rem', display: 'flex', alignItems: 'center', gap: 7 }}>
                <Sparkles size={17} color="#f5c542" /> Voluntary Cosmetic Vault
              </h2>
              <span className="cq-pill blue">100% Free App</span>
            </div>
            <p style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', lineHeight: 1.55, marginBottom: 10 }}>
              CloutQuest has <strong>zero subscriptions, zero paywalls, and zero paid virtual currencies</strong>. All core features — unlimited uploads, free messaging, battles, and profile customization — stay free forever.
            </p>
            <ul style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', paddingLeft: 18, lineHeight: 1.6, marginBottom: 12 }}>
              <li>Voluntarily watch optional rewarded ads to unlock animated avatar frames, badges &amp; profile auras</li>
              <li>Unlocked cosmetics: <strong style={{ color: '#fff' }}>{cosmetics?.unlockedItems?.length || 0} / 8</strong></li>
              <li>Purely cosmetic — zero cash value and never required to play</li>
            </ul>
            <button
              type="button"
              id="open-cosmetic-vault-btn"
              className="btn-gold"
              style={{ width: '100%' }}
              disabled={!rewardedAdsEnabled && (cosmetics?.unlockedItems?.length || 0) === 0}
              onClick={onOpenCosmeticVault}
            >
              <Play size={14} /> Open Voluntary Cosmetic Vault
            </button>
          </div>
        </div>
      </div>
    </section>
  );
};
