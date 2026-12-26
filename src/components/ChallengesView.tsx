import React, { useState } from 'react';
import { Flame, Plus, Clock, Zap, Award, Sparkles, X, ExternalLink } from 'lucide-react';
import { AdPlacement, CHALLENGE_CATEGORIES, Challenge, ChallengeCategory } from '../types';

interface ChallengesViewProps {
  challenges: Challenge[];
  ads: AdPlacement[];
  isAdmin: boolean;
  onEnterChallenge: (challenge: Challenge) => void;
  onCreateChallenge: (payload: {
    title: string;
    description: string;
    category: ChallengeCategory;
    type: 'daily' | 'weekly' | 'community' | 'sponsored';
    sponsorName?: string;
    durationDays: number;
  }) => Promise<void>;
  onAdClick: (ad: AdPlacement) => void;
}

export const ChallengesView: React.FC<ChallengesViewProps> = ({
  challenges,
  ads,
  isAdmin,
  onEnterChallenge,
  onCreateChallenge,
  onAdClick,
}) => {
  const [typeFilter, setTypeFilter] = useState<'all' | 'daily' | 'weekly' | 'community' | 'sponsored'>('all');
  const [catFilter, setCatFilter] = useState<string>('All');
  const [showCreate, setShowCreate] = useState(false);

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState<ChallengeCategory>('Music');
  const [type, setType] = useState<'daily' | 'weekly' | 'community' | 'sponsored'>('community');
  const [sponsorName, setSponsorName] = useState('');
  const [durationDays, setDurationDays] = useState(7);
  const [submitting, setSubmitting] = useState(false);

  const activeChallenges = challenges.filter((c) => {
    if (c.status !== 'active') return false;
    if (typeFilter !== 'all' && c.type !== typeFilter) return false;
    if (catFilter !== 'All' && c.category !== catFilter) return false;
    return true;
  });

  const challengeAds = ads.filter((a) => a.active && a.placement === 'challenges');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await onCreateChallenge({
        title,
        description,
        category,
        type,
        sponsorName: type === 'sponsored' ? sponsorName : undefined,
        durationDays,
      });
      setTitle('');
      setDescription('');
      setSponsorName('');
      setShowCreate(false);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section aria-label="Challenges Arena">
      <div className="cq-page-header">
        <div>
          <h1 className="cq-h1">Creative Challenges</h1>
          <p className="cq-subtitle">
            Complete Daily, Weekly, Community, and Sponsored short video &amp; photo challenges across 9 creative categories to earn XP.
          </p>
        </div>
        <button id="create-challenge-btn" className="btn-glow" onClick={() => setShowCreate(true)}>
          <Plus size={17} /> Create Challenge
        </button>
      </div>

      {/* Type filter tabs */}
      <div className="cq-chip-row">
        {(['all', 'daily', 'weekly', 'community', 'sponsored'] as const).map((t) => (
          <button
            key={t}
            className={`cq-chip ${typeFilter === t ? 'active' : ''}`}
            onClick={() => setTypeFilter(t)}
          >
            {t === 'all' ? 'All Quests' : `${t[0].toUpperCase()}${t.slice(1)}`}
          </button>
        ))}
      </div>

      {/* Category chips */}
      <div className="cq-chip-row">
        <button className={`cq-chip ${catFilter === 'All' ? 'active' : ''}`} onClick={() => setCatFilter('All')}>
          All 9 Categories
        </button>
        {CHALLENGE_CATEGORIES.map((cat) => (
          <button
            key={cat}
            className={`cq-chip ${catFilter === cat ? 'active' : ''}`}
            onClick={() => setCatFilter(cat)}
          >
            {cat}
          </button>
        ))}
      </div>

      {challengeAds.length > 0 && (
        <div className="cq-grid-2" style={{ marginBottom: 18 }}>
          {challengeAds.map((ad) => (
            <div key={ad.id} className="cq-card" style={{ borderColor: 'rgba(245, 197, 66, 0.45)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
                <span className="cq-pill gold">Sponsored Spotlight</span>
                <span style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>{ad.sponsorName}</span>
              </div>
              <h3 style={{ fontFamily: 'var(--font-display)', fontSize: '1.05rem', marginBottom: 4 }}>{ad.title}</h3>
              <p style={{ fontSize: '0.84rem', color: 'var(--text-secondary)', marginBottom: 10 }}>{ad.body}</p>
              <a
                href={ad.targetUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn-gold"
                onClick={() => onAdClick(ad)}
              >
                {ad.ctaText} <ExternalLink size={14} />
              </a>
            </div>
          ))}
        </div>
      )}

      {activeChallenges.length === 0 ? (
        <div className="cq-empty">
          <Sparkles size={34} color="#a855f7" />
          <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.25rem' }}>No Active Challenges Here Yet</h2>
          <p style={{ color: 'var(--text-secondary)', maxWidth: 420, fontSize: '0.9rem' }}>
            Launch a community challenge yourself (+150 XP &amp; Challenge Architect badge){isAdmin ? ' or publish the official 9-category launch pack from your Admin Dashboard' : ''}!
          </p>
          <button className="btn-glow" onClick={() => setShowCreate(true)}>
            <Plus size={16} /> Launch First Challenge
          </button>
        </div>
      ) : (
        <div className="cq-grid-3">
          {activeChallenges.map((c) => {
            const daysLeft = Math.max(0, Math.ceil((new Date(c.expiresAt).getTime() - Date.now()) / 86_400_000));
            return (
              <article key={c.id} className="cq-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <span className={`cq-pill ${c.type === 'daily' ? 'gold' : c.type === 'weekly' ? 'blue' : c.type === 'sponsored' ? 'gold' : 'purple'}`}>
                    {c.type === 'sponsored' ? `Sponsored • ${c.sponsorName || 'Partner'}` : c.type}
                  </span>
                  <span className="cq-pill muted">{c.category}</span>
                </div>

                <div>
                  <h3 style={{ fontFamily: 'var(--font-display)', fontSize: '1.16rem', marginBottom: 6 }}>{c.title}</h3>
                  <p style={{ fontSize: '0.86rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>{c.description}</p>
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, fontSize: '0.78rem', color: 'var(--text-secondary)', marginTop: 'auto' }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: 'var(--gold-400)', fontWeight: 700 }}>
                    <Zap size={14} /> +{c.xpReward} XP
                  </span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    <Award size={14} /> {c.entriesCount || 0} entries
                  </span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    <Clock size={14} /> {daysLeft > 0 ? `${daysLeft}d left` : 'Ending soon'}
                  </span>
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: 10, borderTop: '1px solid rgba(255,255,255,0.07)' }}>
                  <span style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>by @{c.creatorHandle}</span>
                  <button className="btn-glow" style={{ padding: '8px 14px', fontSize: '0.82rem' }} onClick={() => onEnterChallenge(c)}>
                    <Flame size={14} /> Enter Quest
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Create Challenge Modal */}
      {showCreate && (
        <div className="cq-modal-backdrop" onClick={() => setShowCreate(false)}>
          <div className="cq-modal" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
              <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.3rem' }}>Create a Challenge</h2>
              <button className="btn-ghost" onClick={() => setShowCreate(false)}>
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleSubmit}>
              <div className="cq-field">
                <label className="cq-label" htmlFor="ch-title">Challenge Title</label>
                <input
                  id="ch-title"
                  className="cq-input"
                  required
                  minLength={4}
                  maxLength={100}
                  placeholder="e.g., Neon Night Fit Check"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </div>

              <div className="cq-grid-2" style={{ gap: 12 }}>
                <div className="cq-field">
                  <label className="cq-label" htmlFor="ch-cat">Category</label>
                  <select
                    id="ch-cat"
                    className="cq-select"
                    value={category}
                    onChange={(e) => setCategory(e.target.value as ChallengeCategory)}
                  >
                    {CHALLENGE_CATEGORIES.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>

                <div className="cq-field">
                  <label className="cq-label" htmlFor="ch-type">Challenge Type</label>
                  <select
                    id="ch-type"
                    className="cq-select"
                    value={type}
                    onChange={(e) => setType(e.target.value as 'daily' | 'weekly' | 'community' | 'sponsored')}
                  >
                    <option value="community">Community (+100 XP)</option>
                    {isAdmin && <option value="daily">Official Daily (+120 XP)</option>}
                    {isAdmin && <option value="weekly">Official Weekly (+200 XP)</option>}
                    <option value="sponsored">
                      {isAdmin ? 'Sponsored Challenge (+250 XP)' : 'Request Sponsored Challenge (Admin Approval)'}
                    </option>
                  </select>
                </div>
              </div>

              {type === 'sponsored' && (
                <div className="cq-field">
                  <label className="cq-label" htmlFor="ch-sponsor">Sponsor / Brand Name</label>
                  <input
                    id="ch-sponsor"
                    className="cq-input"
                    maxLength={80}
                    placeholder="Brand or partner name (no payment charged yet)"
                    value={sponsorName}
                    onChange={(e) => setSponsorName(e.target.value)}
                  />
                </div>
              )}

              <div className="cq-field">
                <label className="cq-label" htmlFor="ch-days">Duration (Days)</label>
                <input
                  id="ch-days"
                  type="number"
                  min={1}
                  max={30}
                  className="cq-input"
                  value={durationDays}
                  onChange={(e) => setDurationDays(Number(e.target.value))}
                />
              </div>

              <div className="cq-field">
                <label className="cq-label" htmlFor="ch-desc">Rules &amp; Prompt</label>
                <textarea
                  id="ch-desc"
                  className="cq-textarea"
                  rows={3}
                  required
                  minLength={10}
                  maxLength={600}
                  placeholder="Describe what creators should photograph and how the community should judge entries."
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </div>

              <button type="submit" className="btn-glow" style={{ width: '100%' }} disabled={submitting}>
                {submitting
                  ? 'Publishing...'
                  : type === 'sponsored' && !isAdmin
                  ? 'Submit for Owner Approval'
                  : 'Publish Challenge (+150 XP)'}
              </button>
            </form>
          </div>
        </div>
      )}
    </section>
  );
};
