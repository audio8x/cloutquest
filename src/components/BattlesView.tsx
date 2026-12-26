import React, { useRef, useState } from 'react';
import { Swords, ShieldCheck, Crown, Plus, Upload, Flag, X, CheckCircle2 } from 'lucide-react';
import { Battle, CHALLENGE_CATEGORIES, ChallengeCategory } from '../types';
import { compressImageFile, formatBytes } from '../utils/imageCompress';

interface BattlesViewProps {
  battles: Battle[];
  votedBattleIds: Set<string>;
  currentUserId?: string;
  isAdmin: boolean;
  onCreateBattle: (payload: {
    title: string;
    category: ChallengeCategory;
    caption: string;
    mediaDataUrl: string;
  }) => Promise<void>;
  onAcceptBattle: (battleId: string, caption: string, mediaDataUrl: string) => Promise<void>;
  onVoteBattle: (battleId: string, choice: 'challenger' | 'opponent', dwellMs: number) => Promise<void>;
  onResolveBattle: (battleId: string) => Promise<void>;
  onReport: (targetId: string, targetAuthorId: string) => void;
}

export const BattlesView: React.FC<BattlesViewProps> = ({
  battles,
  votedBattleIds,
  currentUserId,
  isAdmin,
  onCreateBattle,
  onAcceptBattle,
  onVoteBattle,
  onResolveBattle,
  onReport,
}) => {
  const [showNew, setShowNew] = useState(false);
  const [acceptingBattle, setAcceptingBattle] = useState<Battle | null>(null);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<ChallengeCategory>('Freestyle Rap');
  const [caption, setCaption] = useState('');
  const [mediaDataUrl, setMediaDataUrl] = useState('');
  const [compressionNote, setCompressionNote] = useState('');
  const [busy, setBusy] = useState(false);
  const mountTimeRef = useRef<number>(Date.now());

  const handlePhotoPick = async (file?: File) => {
    if (!file) return;
    setCompressionNote('Compressing photo...');
    try {
      const result = await compressImageFile(file);
      setMediaDataUrl(result.dataUrl);
      setCompressionNote(`Optimized ${formatBytes(result.originalBytes)} → ${formatBytes(result.compressedBytes)}`);
    } catch (err) {
      setCompressionNote(err instanceof Error ? err.message : 'Compression failed.');
      setMediaDataUrl('');
    }
  };

  const resetModal = () => {
    setTitle('');
    setCaption('');
    setMediaDataUrl('');
    setCompressionNote('');
    setShowNew(false);
    setAcceptingBattle(null);
  };

  const submitNewBattle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mediaDataUrl) return;
    setBusy(true);
    try {
      await onCreateBattle({ title, category, caption, mediaDataUrl });
      resetModal();
    } finally {
      setBusy(false);
    }
  };

  const submitAccept = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!acceptingBattle || !mediaDataUrl) return;
    setBusy(true);
    try {
      await onAcceptBattle(acceptingBattle.id, caption, mediaDataUrl);
      resetModal();
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label="One-on-One Creator Battles">
      <div className="cq-page-header">
        <div>
          <h1 className="cq-h1">1v1 Creator Battles</h1>
          <p className="cq-subtitle">
            Throw down the gauntlet. Two creators go head-to-head, and the community crowns the winner for +250 XP.
          </p>
        </div>
        <button id="start-battle-btn" className="btn-gold" onClick={() => setShowNew(true)}>
          <Plus size={17} /> Start 1v1 Battle
        </button>
      </div>

      {battles.length === 0 ? (
        <div className="cq-empty">
          <Swords size={36} color="#f5c542" />
          <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.3rem' }}>No 1v1 Battles Active Yet</h2>
          <p style={{ color: 'var(--text-secondary)', maxWidth: 400, fontSize: '0.9rem' }}>
            Post an open challenge photo in any category. Another creator accepts, and verified community voting decides who takes the crown!
          </p>
          <button className="btn-gold" onClick={() => setShowNew(true)}>
            <Swords size={16} /> Issue First Challenge
          </button>
        </div>
      ) : (
        <div className="cq-grid-2">
          {battles.map((b) => {
            const totalVotes = (b.challengerVotes || 0) + (b.opponentVotes || 0);
            const leftPct = totalVotes > 0 ? Math.round(((b.challengerVotes || 0) / totalVotes) * 100) : 50;
            const rightPct = 100 - leftPct;
            const isParticipant = currentUserId === b.challengerId || currentUserId === b.opponentId;
            const hasVoted = votedBattleIds.has(b.id);
            const expired = new Date(b.endsAt).getTime() <= Date.now();

            return (
              <article key={b.id} className="cq-card">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <span className={`cq-pill ${b.status === 'active' ? 'gold' : b.status === 'open' ? 'blue' : 'muted'}`}>
                      {b.status === 'open' ? 'Open Slot' : b.status === 'active' ? 'Live Voting' : 'Completed'}
                    </span>
                    <span className="cq-pill purple">{b.category}</span>
                  </div>
                  <span style={{ fontSize: '0.78rem', fontWeight: 800, color: 'var(--gold-400)' }}>+{b.xpPrize} XP Prize</span>
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 10 }}>
                  <h3 style={{ fontFamily: 'var(--font-display)', fontSize: '1.15rem' }}>{b.title}</h3>
                  <button
                    style={{ color: 'var(--text-muted)' }}
                    aria-label="Report battle"
                    onClick={() => onReport(b.id, b.challengerId)}
                  >
                    <Flag size={15} />
                  </button>
                </div>

                <div className="cq-battle-vs">
                  <div className="cq-vs-badge">VS</div>

                  {/* Challenger */}
                  <div className="cq-battle-side">
                    <img src={b.challengerMedia} alt={b.challengerName} />
                    <div style={{ padding: 10 }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                        <span style={{ fontWeight: 700, fontSize: '0.86rem' }}>@{b.challengerHandle}</span>
                        {b.winnerId === b.challengerId && <Crown size={15} color="#f5c542" />}
                      </div>
                      {b.challengerCaption && (
                        <p style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginTop: 4 }}>
                          {b.challengerCaption}
                        </p>
                      )}
                      {b.status === 'active' && (
                        <button
                          className="btn-glow"
                          style={{ width: '100%', marginTop: 10, padding: '8px 10px', fontSize: '0.8rem' }}
                          disabled={isParticipant || hasVoted}
                          onClick={() =>
                            onVoteBattle(b.id, 'challenger', Math.max(1500, Date.now() - mountTimeRef.current))
                          }
                        >
                          <ShieldCheck size={14} /> {hasVoted ? 'Voted' : `Vote Left (${b.challengerVotes || 0})`}
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Opponent */}
                  <div className="cq-battle-side">
                    {b.opponentMedia ? (
                      <>
                        <img src={b.opponentMedia} alt={b.opponentName} />
                        <div style={{ padding: 10 }}>
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                            <span style={{ fontWeight: 700, fontSize: '0.86rem' }}>@{b.opponentHandle}</span>
                            {b.winnerId === b.opponentId && <Crown size={15} color="#f5c542" />}
                          </div>
                          {b.opponentCaption && (
                            <p style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginTop: 4 }}>
                              {b.opponentCaption}
                            </p>
                          )}
                          {b.status === 'active' && (
                            <button
                              className="btn-glow"
                              style={{ width: '100%', marginTop: 10, padding: '8px 10px', fontSize: '0.8rem' }}
                              disabled={isParticipant || hasVoted}
                              onClick={() =>
                                onVoteBattle(b.id, 'opponent', Math.max(1500, Date.now() - mountTimeRef.current))
                              }
                            >
                              <ShieldCheck size={14} /> {hasVoted ? 'Voted' : `Vote Right (${b.opponentVotes || 0})`}
                            </button>
                          )}
                        </div>
                      </>
                    ) : (
                      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 18, textAlign: 'center', gap: 10, minHeight: 280 }}>
                        <Swords size={28} color="#00e5ff" />
                        <div style={{ fontWeight: 700, fontSize: '0.92rem' }}>Awaiting Challenger</div>
                        <p style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                          Drop your counter-entry photo to lock in this 1v1 showdown!
                        </p>
                        <button
                          className="btn-gold"
                          disabled={currentUserId === b.challengerId}
                          onClick={() => setAcceptingBattle(b)}
                        >
                          {currentUserId === b.challengerId ? 'Your Open Battle' : 'Accept Battle'}
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {b.status !== 'open' && (
                  <div>
                    <div className="cq-vote-bar">
                      <div className="cq-vote-left" style={{ width: `${leftPct}%` }} />
                      <div className="cq-vote-right" style={{ width: `${rightPct}%` }} />
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.76rem', color: 'var(--text-secondary)' }}>
                      <span>{leftPct}% ({b.challengerVotes || 0} votes)</span>
                      <span>{totalVotes} total verified votes</span>
                      <span>{rightPct}% ({b.opponentVotes || 0} votes)</span>
                    </div>
                  </div>
                )}

                {b.status === 'active' && (expired || isAdmin) && (
                  <button
                    className="btn-ghost"
                    style={{ width: '100%', marginTop: 12 }}
                    onClick={() => onResolveBattle(b.id)}
                  >
                    <CheckCircle2 size={15} /> Finalize Battle &amp; Crown Winner
                  </button>
                )}
              </article>
            );
          })}
        </div>
      )}

      {/* Start 1v1 Battle Modal */}
      {showNew && (
        <div className="cq-modal-backdrop" onClick={resetModal}>
          <div className="cq-modal" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
              <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.25rem' }}>Launch 1v1 Creator Battle</h2>
              <button className="btn-ghost" onClick={resetModal}><X size={16} /></button>
            </div>
            <form onSubmit={submitNewBattle}>
              <div className="cq-field">
                <label className="cq-label">Battle Title</label>
                <input
                  className="cq-input"
                  required
                  minLength={4}
                  maxLength={100}
                  placeholder="e.g., Best Late-Night Studio Rig"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </div>
              <div className="cq-field">
                <label className="cq-label">Category</label>
                <select
                  className="cq-select"
                  value={category}
                  onChange={(e) => setCategory(e.target.value as ChallengeCategory)}
                >
                  {CHALLENGE_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </div>
              <div className="cq-field">
                <label className="cq-label">Your Entry Photo (Auto-Compressed)</label>
                <label className="btn-ghost" style={{ cursor: 'pointer', justifyContent: 'center' }}>
                  <Upload size={15} /> Choose Photo
                  <input
                    type="file"
                    accept="image/*"
                    style={{ display: 'none' }}
                    onChange={(e) => handlePhotoPick(e.target.files?.[0])}
                  />
                </label>
                {compressionNote && <span style={{ fontSize: '0.78rem', color: 'var(--blue-400)' }}>{compressionNote}</span>}
                {mediaDataUrl && (
                  <img src={mediaDataUrl} alt="Preview" style={{ width: '100%', maxHeight: 200, objectFit: 'cover', borderRadius: 12, marginTop: 8 }} />
                )}
              </div>
              <div className="cq-field">
                <label className="cq-label">Battle Taunt / Caption</label>
                <input
                  className="cq-input"
                  maxLength={220}
                  placeholder="Step up if you can beat this shot..."
                  value={caption}
                  onChange={(e) => setCaption(e.target.value)}
                />
              </div>
              <button type="submit" className="btn-gold" style={{ width: '100%' }} disabled={busy || !mediaDataUrl}>
                {busy ? 'Creating...' : 'Launch Open 1v1 Battle (+75 XP)'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Accept Battle Modal */}
      {acceptingBattle && (
        <div className="cq-modal-backdrop" onClick={resetModal}>
          <div className="cq-modal" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
              <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.2rem' }}>
                Accept Battle vs @{acceptingBattle.challengerHandle}
              </h2>
              <button className="btn-ghost" onClick={resetModal}><X size={16} /></button>
            </div>
            <form onSubmit={submitAccept}>
              <div className="cq-field">
                <label className="cq-label">Your Counter-Entry Photo</label>
                <label className="btn-ghost" style={{ cursor: 'pointer', justifyContent: 'center' }}>
                  <Upload size={15} /> Choose Counter Photo
                  <input
                    type="file"
                    accept="image/*"
                    style={{ display: 'none' }}
                    onChange={(e) => handlePhotoPick(e.target.files?.[0])}
                  />
                </label>
                {compressionNote && <span style={{ fontSize: '0.78rem', color: 'var(--blue-400)' }}>{compressionNote}</span>}
                {mediaDataUrl && (
                  <img src={mediaDataUrl} alt="Counter preview" style={{ width: '100%', maxHeight: 200, objectFit: 'cover', borderRadius: 12, marginTop: 8 }} />
                )}
              </div>
              <div className="cq-field">
                <label className="cq-label">Your Caption</label>
                <input
                  className="cq-input"
                  maxLength={220}
                  placeholder="Watch me take the crown..."
                  value={caption}
                  onChange={(e) => setCaption(e.target.value)}
                />
              </div>
              <button type="submit" className="btn-glow" style={{ width: '100%' }} disabled={busy || !mediaDataUrl}>
                {busy ? 'Entering Arena...' : 'Lock In Battle & Start Voting (+75 XP)'}
              </button>
            </form>
          </div>
        </div>
      )}
    </section>
  );
};
