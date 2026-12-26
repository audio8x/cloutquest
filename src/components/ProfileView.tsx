import React, { useState } from 'react';
import {
  Flame,
  Award,
  Copy,
  Check,
  Upload,
  Sparkles,
  Lock,
  Save,
  Share2,
  UserCheck,
} from 'lucide-react';
import {
  BADGE_CATALOG,
  CHALLENGE_CATEGORIES,
  PublicProfile,
  Submission,
  UserAccount,
  xpProgressForLevel,
} from '../types';
import { compressImageFile, formatBytes } from '../utils/imageCompress';

interface ProfileViewProps {
  account: UserAccount | null;
  profile: PublicProfile | null;
  mySubmissions: Submission[];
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
  mySubmissions,
  onSignIn,
  onClaimStreak,
  onUpdateProfile,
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

  if (!profile || !account) {
    return (
      <section className="cq-empty">
        <UserCheck size={36} color="#a855f7" />
        <h1 className="cq-h1" style={{ fontSize: '1.45rem' }}>Your CloutQuest Profile</h1>
        <p style={{ color: 'var(--text-secondary)', maxWidth: 420 }}>
          Sign in with Google to customize your profile, claim daily login streaks, collect achievement badges, and invite friends for bonus XP.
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
        className={`cq-card banner-${profile.bannerTheme || 'obsidian-purple'}`}
        style={{ padding: 24, marginBottom: 18, borderColor: 'rgba(168, 85, 247, 0.45)' }}
      >
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 16 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
            {profile.avatarUrl ? (
              <img src={profile.avatarUrl} alt={profile.displayName} className="cq-avatar" style={{ width: 72, height: 72 }} />
            ) : (
              <div className="cq-avatar" style={{ width: 72, height: 72, fontSize: '1.6rem' }}>
                {(profile.displayName || 'C')[0].toUpperCase()}
              </div>
            )}
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <h1 className="cq-h1" style={{ fontSize: '1.55rem' }}>{profile.displayName}</h1>
                <span className="cq-pill gold">LVL {profile.level}</span>
                {account.role !== 'user' && <span className="cq-pill blue">{account.role.toUpperCase()}</span>}
              </div>
              <div style={{ color: 'var(--blue-400)', fontWeight: 700, fontSize: '0.88rem' }}>
                @{profile.handle} • {profile.rankTitle}
              </div>
              <p style={{ color: '#e2e8f0', fontSize: '0.88rem', marginTop: 6, maxWidth: 520 }}>{profile.bio}</p>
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
              Customize Profile
            </button>
          </div>
        </div>

        {/* Animated XP Bar */}
        <div style={{ marginTop: 18 }}>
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
          <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.15rem', marginBottom: 14 }}>Customize Profile</h2>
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
            <label className="cq-label">Bio</label>
            <textarea className="cq-textarea" rows={2} maxLength={240} value={bio} onChange={(e) => setBio(e.target.value)} />
          </div>
          <div className="cq-field">
            <label className="cq-label">Profile Avatar Photo (Optional)</label>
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

      <div className="cq-grid-2" style={{ marginBottom: 18 }}>
        {/* Collectible Badges & Achievements */}
        <div className="cq-card">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
            <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.15rem', display: 'flex', alignItems: 'center', gap: 8 }}>
              <Award size={18} color="#f5c542" /> Collectible Badges ({profile.badges?.length || 0}/{Object.keys(BADGE_CATALOG).length})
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

        {/* Friend Invitations + CloutQuest Pro Preview */}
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
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.12rem', display: 'flex', alignItems: 'center', gap: 7 }}>
                <Sparkles size={17} color="#f5c542" /> CloutQuest Pro ($4.99/mo)
              </h2>
              <span className="cq-pill muted"><Lock size={11} /> Disabled</span>
            </div>
            <ul style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', paddingLeft: 18, lineHeight: 1.65, marginBottom: 12 }}>
              <li>Animated holographic profile auras &amp; gold nameplate frames</li>
              <li>Optional ad-free discovery feed toggle</li>
              <li>Extended creator engagement exports</li>
              <li>Core gameplay, challenges, battles, and XP stay 100% free</li>
            </ul>
            <button className="btn-gold" disabled style={{ width: '100%' }}>
              <Lock size={14} /> Billing Disabled Until Payments Are Configured
            </button>
          </div>
        </div>
      </div>

      {/* User's Entries */}
      <div className="cq-card">
        <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.15rem', marginBottom: 12 }}>
          Your Published Entries ({mySubmissions.length})
        </h2>
        {mySubmissions.length === 0 ? (
          <p style={{ color: 'var(--text-secondary)', fontSize: '0.88rem' }}>
            You haven&apos;t uploaded a challenge entry yet. Enter any challenge to showcase your work here.
          </p>
        ) : (
          <div className="cq-grid-3">
            {mySubmissions.map((s) => (
              <div key={s.id} style={{ borderRadius: 14, overflow: 'hidden', border: '1px solid rgba(255,255,255,0.1)', background: '#0a0a14' }}>
                {s.mediaType === 'video' && s.videoUrl ? (
                  <video
                    src={s.videoUrl}
                    poster={s.posterDataUrl || undefined}
                    controls
                    playsInline
                    preload="metadata"
                    style={{ width: '100%', height: 220, objectFit: 'cover', background: '#000' }}
                  />
                ) : (
                  <img src={s.mediaDataUrl} alt={s.caption} style={{ width: '100%', height: 190, objectFit: 'cover' }} />
                )}
                <div style={{ padding: 12 }}>
                  <span className="cq-pill purple">{s.category}</span>
                  <div style={{ fontWeight: 700, marginTop: 6, fontSize: '0.9rem' }}>{s.challengeTitle}</div>
                  <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginTop: 4 }}>{s.caption}</p>
                  <div style={{ fontSize: '0.75rem', color: 'var(--blue-400)', marginTop: 8 }}>
                    {s.likeCount} likes • {s.voteCount} votes • {s.commentCount} comments
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
};
