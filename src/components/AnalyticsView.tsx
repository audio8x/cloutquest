import React from 'react';
import { BarChart3, Heart, ShieldCheck, Swords, Users, Zap, Lock } from 'lucide-react';
import { PublicProfile, Submission } from '../types';

interface AnalyticsViewProps {
  profile: PublicProfile | null;
  submissions: Submission[];
  onSignIn: () => void;
}

export const AnalyticsView: React.FC<AnalyticsViewProps> = ({ profile, submissions, onSignIn }) => {
  if (!profile) {
    return (
      <section className="cq-empty">
        <BarChart3 size={36} color="#00e5ff" />
        <h1 className="cq-h1" style={{ fontSize: '1.4rem' }}>Creator Analytics</h1>
        <p style={{ color: 'var(--text-secondary)', maxWidth: 420 }}>
          Sign in with Google to track your real challenge entries, verified votes, likes, battle win rate, and category performance.
        </p>
        <button className="btn-glow" onClick={onSignIn}>Sign in with Google</button>
      </section>
    );
  }

  const mySubs = submissions.filter((s) => s.authorId === profile.uid);
  const totalLikes = mySubs.reduce((acc, s) => acc + (s.likeCount || 0), 0);
  const totalVotes = mySubs.reduce((acc, s) => acc + (s.voteCount || 0), 0);
  const totalComments = mySubs.reduce((acc, s) => acc + (s.commentCount || 0), 0);
  const totalShares = mySubs.reduce((acc, s) => acc + (s.shareCount || 0), 0);

  const byCategory = mySubs.reduce<Record<string, { entries: number; engagement: number }>>((acc, s) => {
    const prev = acc[s.category] || { entries: 0, engagement: 0 };
    acc[s.category] = {
      entries: prev.entries + 1,
      engagement: prev.engagement + (s.likeCount || 0) + (s.voteCount || 0) * 2 + (s.commentCount || 0),
    };
    return acc;
  }, {});

  const categoryRows = Object.entries(byCategory).sort((a, b) => b[1].engagement - a[1].engagement);
  const maxEng = Math.max(1, ...categoryRows.map(([, v]) => v.engagement));

  return (
    <section aria-label="Creator Analytics">
      <div className="cq-page-header">
        <div>
          <h1 className="cq-h1">Creator Analytics</h1>
          <p className="cq-subtitle">
            100% live performance telemetry for @{profile.handle}. Every metric reflects verified player activity.
          </p>
        </div>
        <span className="cq-pill blue">Live Account Stats</span>
      </div>

      <div className="cq-stats-grid" style={{ marginBottom: 20 }}>
        <div className="cq-stat-box">
          <div style={{ color: 'var(--text-secondary)', fontSize: '0.78rem', display: 'flex', alignItems: 'center', gap: 6 }}>
            <Zap size={14} color="#f5c542" /> Total XP
          </div>
          <div className="cq-stat-val" style={{ color: 'var(--gold-400)' }}>{(profile.xp || 0).toLocaleString()}</div>
          <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>Level {profile.level} • {profile.rankTitle}</div>
        </div>

        <div className="cq-stat-box">
          <div style={{ color: 'var(--text-secondary)', fontSize: '0.78rem', display: 'flex', alignItems: 'center', gap: 6 }}>
            <ShieldCheck size={14} color="#00e5ff" /> Verified Votes
          </div>
          <div className="cq-stat-val">{totalVotes}</div>
          <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>{profile.votesCastCount || 0} votes cast by you</div>
        </div>

        <div className="cq-stat-box">
          <div style={{ color: 'var(--text-secondary)', fontSize: '0.78rem', display: 'flex', alignItems: 'center', gap: 6 }}>
            <Heart size={14} color="#ff4d6d" /> Likes &amp; Comments
          </div>
          <div className="cq-stat-val">{totalLikes + totalComments}</div>
          <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>{totalLikes} likes • {totalComments} comments • {totalShares} shares</div>
        </div>

        <div className="cq-stat-box">
          <div style={{ color: 'var(--text-secondary)', fontSize: '0.78rem', display: 'flex', alignItems: 'center', gap: 6 }}>
            <Swords size={14} color="#a855f7" /> Battle Record
          </div>
          <div className="cq-stat-val">{profile.battleWins || 0}W - {profile.battleLosses || 0}L</div>
          <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>1v1 Creator Battles</div>
        </div>

        <div className="cq-stat-box">
          <div style={{ color: 'var(--text-secondary)', fontSize: '0.78rem', display: 'flex', alignItems: 'center', gap: 6 }}>
            <Users size={14} color="#00e5ff" /> Followers
          </div>
          <div className="cq-stat-val">{profile.followersCount || 0}</div>
          <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>Following {profile.followingCount || 0}</div>
        </div>
      </div>

      <div className="cq-grid-2">
        <div className="cq-card">
          <h3 style={{ fontFamily: 'var(--font-display)', fontSize: '1.1rem', marginBottom: 14 }}>
            Engagement by Category
          </h3>
          {categoryRows.length === 0 ? (
            <p style={{ color: 'var(--text-secondary)', fontSize: '0.88rem' }}>
              Publish your first challenge submission to unlock category engagement breakdowns.
            </p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {categoryRows.map(([cat, stat]) => (
                <div key={cat}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.84rem', marginBottom: 4 }}>
                    <span style={{ fontWeight: 700 }}>{cat} ({stat.entries} drops)</span>
                    <span style={{ color: 'var(--blue-400)' }}>{stat.engagement} score</span>
                  </div>
                  <div className="cq-xp-track">
                    <div className="cq-xp-fill" style={{ width: `${Math.round((stat.engagement / maxEng) * 100)}%` }} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="cq-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <h3 style={{ fontFamily: 'var(--font-display)', fontSize: '1.1rem' }}>Promoted Posts &amp; Creator Boosts</h3>
            <span className="cq-pill muted"><Lock size={11} /> Payments Disabled</span>
          </div>
          <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', lineHeight: 1.5, marginBottom: 14 }}>
            Optional promoted post placement and sponsored analytics exports will unlock once payment processing is configured. Core analytics remain free forever.
          </p>
          <button className="btn-ghost" disabled style={{ width: '100%' }}>
            <Lock size={14} /> Promote a Submission (Disabled Until Billing Configured)
          </button>
        </div>
      </div>
    </section>
  );
};
