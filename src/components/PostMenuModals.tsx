import React, { useEffect, useRef, useState } from 'react';
import {
  MoreVertical,
  Trash2,
  Edit3,
  Share2,
  Bookmark,
  Flag,
  X,
  AlertTriangle,
  Save,
} from 'lucide-react';
import { Submission } from '../types';

interface PostActionMenuProps {
  submission: Submission;
  canManage: boolean; // true for post author or owner admin
  isBookmarked: boolean;
  compact?: boolean;
  onEditCaption: (sub: Submission) => void;
  onDeletePost: (sub: Submission) => void;
  onShare: (sub: Submission) => void;
  onToggleBookmark: (sub: Submission) => void;
  onReport?: (sub: Submission) => void;
}

export const PostActionMenu: React.FC<PostActionMenuProps> = ({
  submission,
  canManage,
  isBookmarked,
  compact = false,
  onEditCaption,
  onDeletePost,
  onShare,
  onToggleBookmark,
  onReport,
}) => {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent | TouchEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('touchstart', onDown);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('touchstart', onDown);
    };
  }, [open]);

  return (
    <div ref={wrapRef} style={{ position: 'relative', display: 'inline-block' }}>
      <button
        type="button"
        aria-label="Post options menu"
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        style={{
          width: compact ? 32 : 36,
          height: compact ? 32 : 36,
          borderRadius: '50%',
          display: 'grid',
          placeItems: 'center',
          background: 'rgba(10, 10, 22, 0.82)',
          border: '1px solid rgba(255, 255, 255, 0.22)',
          backdropFilter: 'blur(10px)',
          color: '#fff',
        }}
      >
        <MoreVertical size={compact ? 16 : 18} />
      </button>

      {open && (
        <div
          role="menu"
          onClick={(e) => e.stopPropagation()}
          style={{
            position: 'absolute',
            top: compact ? 36 : 42,
            right: 0,
            minWidth: 178,
            background: '#121224',
            border: '1px solid rgba(168, 85, 247, 0.45)',
            borderRadius: 13,
            boxShadow: '0 16px 40px rgba(0, 0, 0, 0.78)',
            padding: 6,
            zIndex: 45,
            display: 'flex',
            flexDirection: 'column',
            gap: 2,
          }}
        >
          {canManage && (
            <button
              type="button"
              role="menuitem"
              className="cq-menu-item"
              onClick={() => {
                setOpen(false);
                onEditCaption(submission);
              }}
            >
              <Edit3 size={15} color="#00e5ff" /> Edit Caption
            </button>
          )}

          <button
            type="button"
            role="menuitem"
            className="cq-menu-item"
            onClick={() => {
              setOpen(false);
              onShare(submission);
            }}
          >
            <Share2 size={15} color="#a855f7" /> Share
          </button>

          <button
            type="button"
            role="menuitem"
            className="cq-menu-item"
            onClick={() => {
              setOpen(false);
              onToggleBookmark(submission);
            }}
          >
            <Bookmark size={15} color="#f5c542" fill={isBookmarked ? '#f5c542' : 'none'} />
            {isBookmarked ? 'Remove Bookmark' : 'Save Bookmark'}
          </button>

          {!canManage && onReport && (
            <button
              type="button"
              role="menuitem"
              className="cq-menu-item"
              onClick={() => {
                setOpen(false);
                onReport(submission);
              }}
            >
              <Flag size={15} color="#fda4af" /> Report Post
            </button>
          )}

          {canManage && (
            <button
              type="button"
              role="menuitem"
              className="cq-menu-item danger"
              onClick={() => {
                setOpen(false);
                onDeletePost(submission);
              }}
            >
              <Trash2 size={15} /> Delete Post
            </button>
          )}
        </div>
      )}
    </div>
  );
};

interface EditCaptionModalProps {
  submission: Submission;
  onClose: () => void;
  onSave: (submission: Submission, nextCaption: string) => Promise<void>;
}

export const EditCaptionModal: React.FC<EditCaptionModalProps> = ({ submission, onClose, onSave }) => {
  const [caption, setCaption] = useState(submission.caption);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = caption.trim();
    if (trimmed.length < 2 || trimmed.length > 280) {
      setError('Caption must be between 2 and 280 characters.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await onSave(submission, trimmed);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update caption.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="cq-modal-backdrop" onClick={() => !saving && onClose()}>
      <div className="cq-modal" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
          <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.2rem', display: 'flex', alignItems: 'center', gap: 8 }}>
            <Edit3 size={18} color="#00e5ff" /> Edit Caption
          </h2>
          <button type="button" className="btn-ghost" disabled={saving} onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="cq-field">
            <label className="cq-label" htmlFor="edit-caption-input">
              Caption (mention creators with @handle)
            </label>
            <textarea
              id="edit-caption-input"
              className="cq-textarea"
              rows={3}
              minLength={2}
              maxLength={280}
              required
              disabled={saving}
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
            />
            <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)', textAlign: 'right' }}>
              {caption.trim().length}/280
            </div>
          </div>

          {error && (
            <p style={{ color: '#fda4af', fontSize: '0.82rem', marginBottom: 12 }}>{error}</p>
          )}

          <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
            <button type="button" className="btn-ghost" disabled={saving} onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn-glow" disabled={saving}>
              <Save size={15} /> {saving ? 'Saving...' : 'Save Caption'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

interface DeleteConfirmModalProps {
  submission: Submission;
  onClose: () => void;
  onConfirmDelete: (submission: Submission) => Promise<void>;
}

export const DeleteConfirmModal: React.FC<DeleteConfirmModalProps> = ({
  submission,
  onClose,
  onConfirmDelete,
}) => {
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');

  const handleDelete = async () => {
    setDeleting(true);
    setError('');
    try {
      await onConfirmDelete(submission);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete post.');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="cq-modal-backdrop" onClick={() => !deleting && onClose()}>
      <div className="cq-modal" style={{ maxWidth: 440, borderColor: 'rgba(255, 77, 109, 0.5)' }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.2rem', display: 'flex', alignItems: 'center', gap: 8, color: '#fda4af' }}>
            <AlertTriangle size={18} color="#ff4d6d" /> Delete Post Permanently?
          </h2>
          <button type="button" className="btn-ghost" disabled={deleting} onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <p style={{ fontSize: '0.88rem', color: 'var(--text-secondary)', lineHeight: 1.55, marginBottom: 14 }}>
          This permanently removes your {submission.mediaType === 'video' ? 'video' : 'photo'} from the{' '}
          <strong>For You</strong> &amp; <strong>Following</strong> feeds, your profile, cloud storage, and the database. This action cannot be undone.
        </p>

        <div
          style={{
            padding: 10,
            borderRadius: 10,
            background: 'rgba(255,255,255,0.04)',
            border: '1px solid rgba(255,255,255,0.08)',
            fontSize: '0.8rem',
            color: 'var(--text-primary)',
            marginBottom: 16,
          }}
        >
          <div style={{ fontWeight: 700, color: 'var(--blue-400)' }}>{submission.challengeTitle}</div>
          <div style={{ marginTop: 3, opacity: 0.9 }}>{submission.caption}</div>
        </div>

        {error && <p style={{ color: '#fda4af', fontSize: '0.82rem', marginBottom: 12 }}>{error}</p>}

        <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
          <button type="button" className="btn-ghost" disabled={deleting} onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn-danger" disabled={deleting} onClick={handleDelete}>
            <Trash2 size={15} /> {deleting ? 'Deleting...' : 'Delete Permanently'}
          </button>
        </div>
      </div>
    </div>
  );
};
