import React, { useState } from 'react';
import { Users, Plus, Trophy, LogOut, UserPlus, X } from 'lucide-react';
import { CHALLENGE_CATEGORIES, ChallengeCategory, Team } from '../types';

interface TeamsViewProps {
  teams: Team[];
  currentUserId?: string;
  onCreateTeam: (payload: {
    name: string;
    tag: string;
    category: ChallengeCategory;
    motto: string;
  }) => Promise<void>;
  onJoinTeam: (teamId: string) => Promise<void>;
  onLeaveTeam: (teamId: string) => Promise<void>;
}

export const TeamsView: React.FC<TeamsViewProps> = ({
  teams,
  currentUserId,
  onCreateTeam,
  onJoinTeam,
  onLeaveTeam,
}) => {
  const [showCreate, setShowCreate] = useState(false);
  const [name, setName] = useState('');
  const [tag, setTag] = useState('');
  const [category, setCategory] = useState<ChallengeCategory>('Gaming');
  const [motto, setMotto] = useState('');
  const [busy, setBusy] = useState(false);

  const sortedTeams = [...teams].sort((a, b) => (b.teamXp || 0) - (a.teamXp || 0));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await onCreateTeam({ name, tag, category, motto });
      setName('');
      setTag('');
      setMotto('');
      setShowCreate(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label="Multiplayer Team Challenges">
      <div className="cq-page-header">
        <div>
          <h1 className="cq-h1">Multiplayer Squads</h1>
          <p className="cq-subtitle">
            Form a 5-player creative squad. Every challenge entry submitted under your squad stacks collective Team XP.
          </p>
        </div>
        <button id="create-team-btn" className="btn-glow" onClick={() => setShowCreate(true)}>
          <Plus size={17} /> Create Squad
        </button>
      </div>

      {sortedTeams.length === 0 ? (
        <div className="cq-empty">
          <Users size={36} color="#00e5ff" />
          <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.3rem' }}>No Squads Formed Yet</h2>
          <p style={{ color: 'var(--text-secondary)', maxWidth: 420, fontSize: '0.9rem' }}>
            Create the first CloutQuest squad (+120 XP &amp; Squad Player badge), invite friends to join, and climb the Team Leaderboard together.
          </p>
          <button className="btn-glow" onClick={() => setShowCreate(true)}>
            <Users size={16} /> Launch First Squad
          </button>
        </div>
      ) : (
        <div className="cq-grid-3">
          {sortedTeams.map((team, idx) => {
            const isMember = Boolean(currentUserId && team.memberIds?.includes(currentUserId));
            const isFull = (team.memberIds?.length || 0) >= (team.maxMembers || 5);
            return (
              <article key={team.id} className="cq-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span className="cq-pill gold">#{idx + 1} [{team.tag}]</span>
                  <span className="cq-pill purple">{team.category}</span>
                </div>

                <div>
                  <h3 style={{ fontFamily: 'var(--font-display)', fontSize: '1.2rem' }}>{team.name}</h3>
                  {team.motto && (
                    <p style={{ fontSize: '0.84rem', color: 'var(--text-secondary)', marginTop: 4 }}>{team.motto}</p>
                  )}
                </div>

                <div style={{ display: 'flex', gap: 14, fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                  <span style={{ color: 'var(--gold-400)', fontWeight: 800, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    <Trophy size={14} /> {team.teamXp || 0} Team XP
                  </span>
                  <span>{team.submissionsCount || 0} drops</span>
                  <span>{team.memberIds?.length || 0}/{team.maxMembers || 5} players</span>
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {(team.memberNames || []).map((m, i) => (
                    <span key={`${team.id}-m-${i}`} className="cq-pill muted">
                      {i === 0 ? `★ ${m}` : m}
                    </span>
                  ))}
                </div>

                <div style={{ marginTop: 'auto', paddingTop: 10, borderTop: '1px solid rgba(255,255,255,0.08)' }}>
                  {isMember ? (
                    <button className="btn-ghost" style={{ width: '100%' }} onClick={() => onLeaveTeam(team.id)}>
                      <LogOut size={14} /> Leave Squad
                    </button>
                  ) : (
                    <button
                      className="btn-glow"
                      style={{ width: '100%' }}
                      disabled={isFull}
                      onClick={() => onJoinTeam(team.id)}
                    >
                      <UserPlus size={14} /> {isFull ? 'Squad Full (5/5)' : 'Join Squad (+80 XP)'}
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {showCreate && (
        <div className="cq-modal-backdrop" onClick={() => setShowCreate(false)}>
          <div className="cq-modal" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
              <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.25rem' }}>Create Multiplayer Squad</h2>
              <button className="btn-ghost" onClick={() => setShowCreate(false)}><X size={16} /></button>
            </div>
            <form onSubmit={handleSubmit}>
              <div className="cq-field">
                <label className="cq-label">Squad Name</label>
                <input
                  className="cq-input"
                  required
                  minLength={3}
                  maxLength={50}
                  placeholder="e.g., Neon Cypher Collective"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>
              <div className="cq-grid-2" style={{ gap: 12 }}>
                <div className="cq-field">
                  <label className="cq-label">Squad Tag (2-6 chars)</label>
                  <input
                    className="cq-input"
                    required
                    minLength={2}
                    maxLength={6}
                    placeholder="NEON"
                    value={tag}
                    onChange={(e) => setTag(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
                  />
                </div>
                <div className="cq-field">
                  <label className="cq-label">Primary Category</label>
                  <select
                    className="cq-select"
                    value={category}
                    onChange={(e) => setCategory(e.target.value as ChallengeCategory)}
                  >
                    {CHALLENGE_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                </div>
              </div>
              <div className="cq-field">
                <label className="cq-label">Squad Motto</label>
                <input
                  className="cq-input"
                  maxLength={140}
                  placeholder="Every drop counts. Built for the podium."
                  value={motto}
                  onChange={(e) => setMotto(e.target.value)}
                />
              </div>
              <button type="submit" className="btn-glow" style={{ width: '100%' }} disabled={busy}>
                {busy ? 'Creating...' : 'Create Squad (+120 XP)'}
              </button>
            </form>
          </div>
        </div>
      )}
    </section>
  );
};
