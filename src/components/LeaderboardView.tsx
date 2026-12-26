import React, { useState } from 'react';
import { Trophy, Flame, Crown, Users, UserPlus, UserCheck } from 'lucide-react';
import { PublicProfile, Team } from '../types';

interface LeaderboardViewProps {
  profiles: PublicProfile[];
  teams: Team[];
  followingIds: Set<string>;
  followerCounts: Record<string, number>;
  currentUserId?: string;
  onFollow: (targetUid: string) => Promise<void>;
  onSelectProfile: (uid: string) => void;
}

export const LeaderboardView: React.FC<LeaderboardViewProps> = ({
  profiles,
  teams,
  followingIds,
  followerCounts,
  currentUserId,
  onFollow,
  onSelectProfile,
}) => {
  const [board, setBoard] = useState<'global' | 'weekly' | 'teams'>('global');

  const rankedProfiles = [...profiles].sort((a, b) =>
    board === 'weekly' ? (b.weeklyXp || 0) - (a.weeklyXp || 0) : (b.xp || 0) - (a.xp || 0)
  );
  const rankedTeams = [...teams].sort((a, b) => (b.teamXp || 0) - (a.teamXp || 0));

  return (
    <section aria-label="Leaderboards">
      <div className="cq-page-header">
        <div>
          <h1 className="cq-h1">Arena Leaderboards</h1>
          <p className="cq-subtitle">
            Live rankings powered exclusively by verified player XP. Points are purely competitive and have no monetary value.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className={`cq-chip ${board === 'global' ? 'active' : ''}`} onClick={() => setBoard('global')}>
            Global All-Time
          </button>
          <button className={`cq-chip ${board === 'weekly' ? 'active' : ''}`} onClick={() => setBoard('weekly')}>
            Weekly Sprint
          </button>
          <button className={`cq-chip ${board === 'teams' ? 'active' : ''}`} onClick={() => setBoard('teams')}>
            Top Squads
          </button>
        </div>
      </div>

      {board === 'teams' ? (
        rankedTeams.length === 0 ? (
          <div className="cq-empty">
            <Users size={34} color="#00e5ff" />
            <h2 style={{ fontFamily: 'var(--font-display)' }}>No Squads Ranked Yet</h2>
            <p style={{ color: 'var(--text-secondary)', fontSize: '0.9rem' }}>
              Create or join a squad to claim #1 on the Multiplayer Team Leaderboard.
            </p>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {rankedTeams.map((t, idx) => (
              <div key={t.id} className="cq-card" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                  <div
                    style={{
                      width: 38,
                      height: 38,
                      borderRadius: 10,
                      display: 'grid',
                      placeItems: 'center',
                      fontFamily: 'var(--font-display)',
                      fontWeight: 700,
                      background: idx === 0 ? 'rgba(245,197,66,0.22)' : 'rgba(168,85,247,0.16)',
                      color: idx === 0 ? 'var(--gold-400)' : 'var(--text-primary)',
                    }}
                  >
                    #{idx + 1}
                  </div>
                  <div>
                    <div style={{ fontWeight: 800 }}>[{t.tag}] {t.name}</div>
                    <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                      {t.category} • {t.memberIds?.length || 0} members • {t.submissionsCount || 0} challenge drops
                    </div>
                  </div>
                </div>
                <div style={{ fontFamily: 'var(--font-display)', fontSize: '1.18rem', fontWeight: 700, color: 'var(--gold-400)' }}>
                  {(t.teamXp || 0).toLocaleString()} XP
                </div>
              </div>
            ))}
          </div>
        )
      ) : rankedProfiles.length === 0 ? (
        <div className="cq-empty">
          <Trophy size={34} color="#f5c542" />
          <h2 style={{ fontFamily: 'var(--font-display)' }}>Leaderboard Ready for Contenders</h2>
          <p style={{ color: 'var(--text-secondary)', fontSize: '0.9rem' }}>
            Sign in to claim your spot at #1 and earn XP from daily streaks, challenges, votes, and 1v1 battles.
          </p>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {rankedProfiles.map((p, idx) => {
            const isOwn = currentUserId === p.uid;
            const isFollowing = followingIds.has(p.uid);
            const score = board === 'weekly' ? p.weeklyXp || 0 : p.xp || 0;
            const followers = followerCounts[p.uid] ?? p.followersCount ?? 0;
            return (
              <div
                key={p.uid}
                className="cq-card"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  borderColor: idx === 0 ? 'rgba(245,197,66,0.55)' : undefined,
                }}
              >
                <button
                  type="button"
                  onClick={() => onSelectProfile(p.uid)}
                  style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0, textAlign: 'left', flex: 1 }}
                >
                  <div
                    style={{
                      width: 36,
                      height: 36,
                      borderRadius: 10,
                      display: 'grid',
                      placeItems: 'center',
                      fontFamily: 'var(--font-display)',
                      fontWeight: 700,
                      flexShrink: 0,
                      background:
                        idx === 0
                          ? 'rgba(245,197,66,0.24)'
                          : idx === 1
                          ? 'rgba(148,163,184,0.22)'
                          : idx === 2
                          ? 'rgba(217,119,6,0.22)'
                          : 'rgba(255,255,255,0.05)',
                      color: idx === 0 ? 'var(--gold-400)' : 'var(--text-primary)',
                    }}
                  >
                    {idx === 0 ? <Crown size={18} /> : `#${idx + 1}`}
                  </div>
                  {p.avatarUrl ? (
                    <img src={p.avatarUrl} alt={p.displayName} className="cq-avatar" />
                  ) : (
                    <div className="cq-avatar">{(p.displayName || 'C')[0].toUpperCase()}</div>
                  )}
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 800, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <span>{p.displayName}</span>
                      <span className="cq-pill purple">LVL {p.level || 1}</span>
                      {p.streakCount > 0 && (
                        <span className="cq-pill gold">
                          <Flame size={11} /> {p.streakCount}d
                        </span>
                      )}
                    </div>
                    <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                      <span style={{ color: 'var(--blue-400)' }}>@{p.handle}</span> • {followers} {followers === 1 ? 'follower' : 'followers'} • {p.battleWins || 0}W/{p.battleLosses || 0}L
                    </div>
                  </div>
                </button>

                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <div style={{ textAlign: 'right' }}>
                    <div style={{ fontFamily: 'var(--font-display)', fontSize: '1.15rem', fontWeight: 700, color: 'var(--blue-400)' }}>
                      {score.toLocaleString()} XP
                    </div>
                    <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                      {p.badges?.length || 0} badges
                    </div>
                  </div>
                  {!isOwn && (
                    <button
                      type="button"
                      className={isFollowing ? 'btn-ghost' : 'btn-glow'}
                      style={{ padding: '7px 11px', fontSize: '0.78rem' }}
                      onClick={() => onFollow(p.uid)}
                    >
                      {isFollowing ? <UserCheck size={14} /> : <UserPlus size={14} />}
                      {isFollowing ? 'Following' : 'Follow'}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};
