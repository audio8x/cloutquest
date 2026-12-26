import React, { useState } from 'react';
import { Upload, X, Film, Lock, Camera } from 'lucide-react';
import { Challenge, Team } from '../types';
import { compressImageFile, formatBytes } from '../utils/imageCompress';

interface SubmitEntryModalProps {
  challenges: Challenge[];
  myTeams: Team[];
  initialChallengeId?: string;
  onClose: () => void;
  onSubmit: (payload: {
    challengeId: string;
    caption: string;
    mediaDataUrl: string;
    originalBytes: number;
    compressedBytes: number;
    teamId?: string;
  }) => Promise<void>;
}

export const SubmitEntryModal: React.FC<SubmitEntryModalProps> = ({
  challenges,
  myTeams,
  initialChallengeId,
  onClose,
  onSubmit,
}) => {
  const activeChallenges = challenges.filter((c) => c.status === 'active');
  const [challengeId, setChallengeId] = useState(initialChallengeId || activeChallenges[0]?.id || '');
  const [caption, setCaption] = useState('');
  const [teamId, setTeamId] = useState('');
  const [mediaDataUrl, setMediaDataUrl] = useState('');
  const [originalBytes, setOriginalBytes] = useState(0);
  const [compressedBytes, setCompressedBytes] = useState(0);
  const [statusMsg, setStatusMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const handleFile = async (file?: File) => {
    if (!file) return;
    setStatusMsg('Compressing photo for instant mobile loading...');
    try {
      const res = await compressImageFile(file);
      setMediaDataUrl(res.dataUrl);
      setOriginalBytes(res.originalBytes);
      setCompressedBytes(res.compressedBytes);
      const savedPct = Math.max(0, Math.round((1 - res.compressedBytes / Math.max(1, res.originalBytes)) * 100));
      setStatusMsg(`Optimized: ${formatBytes(res.originalBytes)} → ${formatBytes(res.compressedBytes)} (${savedPct}% smaller)`);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Image compression failed.');
      setMediaDataUrl('');
    }
  };

  const handleForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!challengeId || !mediaDataUrl) return;
    setBusy(true);
    try {
      await onSubmit({
        challengeId,
        caption: caption.trim(),
        mediaDataUrl,
        originalBytes,
        compressedBytes,
        teamId: teamId || undefined,
      });
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="cq-modal-backdrop" onClick={onClose}>
      <div className="cq-modal" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
          <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.3rem' }}>Drop Challenge Entry</h2>
          <button className="btn-ghost" onClick={onClose} aria-label="Close upload modal"><X size={16} /></button>
        </div>

        {/* Media Mode Toggle showing Photo live & Short Video Phase 2 */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 14 }}>
          <div className="cq-pill blue" style={{ justifyContent: 'center', padding: '9px 10px' }}>
            <Camera size={14} /> Photo Challenge (Live)
          </div>
          <div className="cq-pill muted" style={{ justifyContent: 'center', padding: '9px 10px' }} title="Short vertical video uploads unlock in Phase 2">
            <Film size={14} /> Short Video <Lock size={11} /> Phase 2
          </div>
        </div>

        {activeChallenges.length === 0 ? (
          <p style={{ color: 'var(--text-secondary)', fontSize: '0.9rem', lineHeight: 1.5 }}>
            There are no active challenges yet. Create a challenge in the Challenges tab first, then submit your photo entry!
          </p>
        ) : (
          <form onSubmit={handleForm}>
            <div className="cq-field">
              <label className="cq-label" htmlFor="entry-challenge">Select Challenge</label>
              <select
                id="entry-challenge"
                className="cq-select"
                value={challengeId}
                onChange={(e) => setChallengeId(e.target.value)}
              >
                {activeChallenges.map((c) => (
                  <option key={c.id} value={c.id}>
                    [{c.category}] {c.title} (+{c.xpReward} XP)
                  </option>
                ))}
              </select>
            </div>

            {myTeams.length > 0 && (
              <div className="cq-field">
                <label className="cq-label" htmlFor="entry-team">Credit Squad XP (Optional)</label>
                <select id="entry-team" className="cq-select" value={teamId} onChange={(e) => setTeamId(e.target.value)}>
                  <option value="">Solo Entry</option>
                  {myTeams.map((t) => (
                    <option key={t.id} value={t.id}>[{t.tag}] {t.name}</option>
                  ))}
                </select>
              </div>
            )}

            <div className="cq-field">
              <label className="cq-label">Upload Photo (Auto-Compressed Under 210 KB)</label>
              <label className="btn-ghost" style={{ cursor: 'pointer', justifyContent: 'center', padding: 14 }}>
                <Upload size={16} /> Choose Photo or Take Picture
                <input
                  type="file"
                  accept="image/*"
                  style={{ display: 'none' }}
                  onChange={(e) => handleFile(e.target.files?.[0])}
                />
              </label>
              {statusMsg && <span style={{ fontSize: '0.78rem', color: 'var(--blue-400)' }}>{statusMsg}</span>}
              {mediaDataUrl && (
                <img
                  src={mediaDataUrl}
                  alt="Entry preview"
                  style={{ width: '100%', maxHeight: 240, objectFit: 'cover', borderRadius: 12, marginTop: 8 }}
                />
              )}
            </div>

            <div className="cq-field">
              <label className="cq-label" htmlFor="entry-caption">Caption</label>
              <textarea
                id="entry-caption"
                className="cq-textarea"
                rows={2}
                required
                minLength={2}
                maxLength={280}
                placeholder="Tell the crowd the story behind your shot..."
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
              />
            </div>

            <button type="submit" className="btn-glow" style={{ width: '100%' }} disabled={busy || !mediaDataUrl}>
              {busy ? 'Publishing Entry...' : 'Publish to Discovery Feed'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
