import React, { useEffect, useMemo, useRef, useState } from 'react';
import { MessageSquare, Send, Search, CheckCheck, Sparkles } from 'lucide-react';
import { DirectMessage, PublicProfile } from '../types';

interface MessagesViewProps {
  currentUserId?: string;
  profiles: PublicProfile[];
  messages: DirectMessage[];
  initialPartnerUid?: string | null;
  onSignIn: () => void;
  onSendMessage: (recipientId: string, body: string) => Promise<void>;
  onMarkRead: (senderId: string) => Promise<void>;
  onSelectProfile: (uid: string) => void;
}

export const MessagesView: React.FC<MessagesViewProps> = ({
  currentUserId,
  profiles,
  messages,
  initialPartnerUid,
  onSignIn,
  onSendMessage,
  onMarkRead,
  onSelectProfile,
}) => {
  const [selectedUid, setSelectedUid] = useState<string>(initialPartnerUid || '');
  const [searchText, setSearchText] = useState('');
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (initialPartnerUid) setSelectedUid(initialPartnerUid);
  }, [initialPartnerUid]);

  const profileMap = useMemo(() => {
    const m = new Map<string, PublicProfile>();
    for (const p of profiles) m.set(p.uid, p);
    return m;
  }, [profiles]);

  // Build conversation threads sorted by most recent message
  const threads = useMemo(() => {
    if (!currentUserId) return [];
    const byPartner = new Map<string, { lastMsg: DirectMessage; unread: number }>();
    for (const msg of messages) {
      const partnerId = msg.senderId === currentUserId ? msg.recipientId : msg.senderId;
      const existing = byPartner.get(partnerId);
      const unreadInc = msg.recipientId === currentUserId && !msg.read ? 1 : 0;
      if (!existing || msg.createdAt >= existing.lastMsg.createdAt) {
        byPartner.set(partnerId, {
          lastMsg: msg,
          unread: (existing?.unread || 0) + unreadInc,
        });
      } else {
        existing.unread += unreadInc;
      }
    }
    return Array.from(byPartner.entries())
      .map(([uid, info]) => ({
        uid,
        profile: profileMap.get(uid),
        lastMsg: info.lastMsg,
        unread: info.unread,
      }))
      .sort((a, b) => b.lastMsg.createdAt.localeCompare(a.lastMsg.createdAt));
  }, [currentUserId, messages, profileMap]);

  // Auto-select first thread if none chosen
  useEffect(() => {
    if (!selectedUid && threads.length > 0) {
      setSelectedUid(threads[0].uid);
    }
  }, [selectedUid, threads]);

  // Mark messages from selected partner as read
  useEffect(() => {
    if (!currentUserId || !selectedUid) return;
    const hasUnread = messages.some(
      (m) => m.senderId === selectedUid && m.recipientId === currentUserId && !m.read
    );
    if (hasUnread) {
      void onMarkRead(selectedUid);
    }
  }, [currentUserId, selectedUid, messages, onMarkRead]);

  const activeMessages = useMemo(() => {
    if (!currentUserId || !selectedUid) return [];
    return messages.filter(
      (m) =>
        (m.senderId === currentUserId && m.recipientId === selectedUid) ||
        (m.senderId === selectedUid && m.recipientId === currentUserId)
    );
  }, [currentUserId, selectedUid, messages]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [activeMessages.length, selectedUid]);

  const creatorSearchResults = useMemo(() => {
    const q = searchText.trim().toLowerCase().replace(/^@/, '');
    const others = profiles.filter((p) => p.uid !== currentUserId);
    if (!q) return others.slice(0, 12);
    return others.filter(
      (p) =>
        (p.displayName || '').toLowerCase().includes(q) ||
        (p.handle || '').toLowerCase().includes(q)
    );
  }, [profiles, currentUserId, searchText]);

  if (!currentUserId) {
    return (
      <section className="cq-empty">
        <MessageSquare size={36} color="#00e5ff" />
        <h1 className="cq-h1" style={{ fontSize: '1.45rem' }}>100% Free Direct Messaging</h1>
        <p style={{ color: 'var(--text-secondary)', maxWidth: 420 }}>
          Sign in with Google to message any creator, plan 1v1 battles, or coordinate squad challenges — completely free forever.
        </p>
        <button className="btn-glow" onClick={onSignIn}>Sign in with Google</button>
      </section>
    );
  }

  const activePartner = selectedUid ? profileMap.get(selectedUid) : null;

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedUid || !draft.trim() || sending) return;
    setSending(true);
    try {
      await onSendMessage(selectedUid, draft.trim());
      setDraft('');
    } finally {
      setSending(false);
    }
  };

  return (
    <section aria-label="Free Direct Messages">
      <div className="cq-page-header">
        <div>
          <span className="cq-pill blue" style={{ marginBottom: 8 }}>
            <Sparkles size={12} /> Free Unlimited Messaging
          </span>
          <h1 className="cq-h1">Direct Messages</h1>
          <p className="cq-subtitle">
            Chat with creators, hype up drops, and arrange 1v1 battles or squad teams for free.
          </p>
        </div>
      </div>

      <div className="cq-grid-2" style={{ gridTemplateColumns: 'minmax(260px, 320px) minmax(0, 1fr)', alignItems: 'start' }}>
        {/* Left: Conversations & Quick Creator Picker */}
        <div className="cq-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ position: 'relative' }}>
            <input
              className="cq-input"
              placeholder="Find a creator to message..."
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              style={{ paddingLeft: 34 }}
            />
            <Search size={15} color="#94a3b8" style={{ position: 'absolute', left: 11, top: 13 }} />
          </div>

          {threads.length > 0 && !searchText.trim() && (
            <div>
              <div style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', marginBottom: 6 }}>
                Recent Chats ({threads.length})
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 260, overflowY: 'auto' }}>
                {threads.map((t) => {
                  const name = t.profile?.displayName || 'Creator';
                  const handle = t.profile?.handle || 'player';
                  const isSel = selectedUid === t.uid;
                  return (
                    <button
                      key={t.uid}
                      type="button"
                      onClick={() => setSelectedUid(t.uid)}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 10,
                        padding: 9,
                        borderRadius: 11,
                        textAlign: 'left',
                        background: isSel ? 'rgba(168,85,247,0.22)' : 'rgba(255,255,255,0.03)',
                        border: isSel ? '1px solid rgba(168,85,247,0.55)' : '1px solid rgba(255,255,255,0.07)',
                      }}
                    >
                      {t.profile?.avatarUrl ? (
                        <img src={t.profile.avatarUrl} alt={name} className="cq-avatar" style={{ width: 38, height: 38 }} />
                      ) : (
                        <div className="cq-avatar" style={{ width: 38, height: 38 }}>{name[0].toUpperCase()}</div>
                      )}
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 4 }}>
                          <span style={{ fontWeight: 700, fontSize: '0.86rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {name}
                          </span>
                          {t.unread > 0 && (
                            <span className="cq-pill gold" style={{ fontSize: '0.64rem', padding: '1px 6px' }}>{t.unread}</span>
                          )}
                        </div>
                        <div style={{ fontSize: '0.74rem', color: 'var(--text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          @{handle} • {t.lastMsg.body}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div>
            <div style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', marginBottom: 6 }}>
              {searchText.trim() ? 'Matching Creators' : 'Start a New Chat'}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 220, overflowY: 'auto' }}>
              {creatorSearchResults.length === 0 ? (
                <p style={{ fontSize: '0.82rem', color: 'var(--text-secondary)' }}>No other creators found yet.</p>
              ) : (
                creatorSearchResults.map((p) => (
                  <button
                    key={p.uid}
                    type="button"
                    onClick={() => {
                      setSelectedUid(p.uid);
                      setSearchText('');
                    }}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 10,
                      padding: 8,
                      borderRadius: 10,
                      textAlign: 'left',
                      background: selectedUid === p.uid ? 'rgba(0,229,255,0.14)' : 'rgba(255,255,255,0.02)',
                      border: '1px solid rgba(255,255,255,0.06)',
                    }}
                  >
                    {p.avatarUrl ? (
                      <img src={p.avatarUrl} alt={p.displayName} className="cq-avatar" style={{ width: 32, height: 32 }} />
                    ) : (
                      <div className="cq-avatar" style={{ width: 32, height: 32, fontSize: '0.8rem' }}>{(p.displayName || 'C')[0].toUpperCase()}</div>
                    )}
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 700, fontSize: '0.83rem' }}>{p.displayName}</div>
                      <div style={{ fontSize: '0.72rem', color: 'var(--blue-400)' }}>@{p.handle}</div>
                    </div>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>

        {/* Right: Active Chat Window */}
        <div className="cq-card" style={{ display: 'flex', flexDirection: 'column', minHeight: 460 }}>
          {!selectedUid ? (
            <div style={{ margin: 'auto', textAlign: 'center', padding: 24 }}>
              <MessageSquare size={32} color="#a855f7" style={{ marginBottom: 8 }} />
              <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.15rem', marginBottom: 4 }}>Pick a Creator</h2>
              <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                Select any creator on the left to send a free direct message.
              </p>
            </div>
          ) : (
            <>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingBottom: 12, marginBottom: 12, borderBottom: '1px solid rgba(255,255,255,0.08)' }}>
                <button
                  type="button"
                  onClick={() => onSelectProfile(selectedUid)}
                  style={{ display: 'flex', alignItems: 'center', gap: 10, textAlign: 'left' }}
                >
                  {activePartner?.avatarUrl ? (
                    <img src={activePartner.avatarUrl} alt={activePartner.displayName} className="cq-avatar" style={{ width: 40, height: 40 }} />
                  ) : (
                    <div className="cq-avatar" style={{ width: 40, height: 40 }}>
                      {(activePartner?.displayName || 'C')[0].toUpperCase()}
                    </div>
                  )}
                  <div>
                    <div style={{ fontWeight: 800, fontSize: '0.96rem' }}>{activePartner?.displayName || 'Creator'}</div>
                    <div style={{ fontSize: '0.76rem', color: 'var(--blue-400)' }}>@{activePartner?.handle || 'player'}</div>
                  </div>
                </button>
                <span className="cq-pill muted">100% Free DM</span>
              </div>

              <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 8, overflowY: 'auto', maxHeight: 340, paddingRight: 4, marginBottom: 12 }}>
                {activeMessages.length === 0 ? (
                  <p style={{ color: 'var(--text-muted)', fontSize: '0.86rem', textAlign: 'center', margin: 'auto 0' }}>
                    Say hello or challenge @{activePartner?.handle || 'them'} to a 1v1!
                  </p>
                ) : (
                  activeMessages.map((m) => {
                    const isMine = m.senderId === currentUserId;
                    return (
                      <div
                        key={m.id}
                        style={{
                          alignSelf: isMine ? 'flex-end' : 'flex-start',
                          maxWidth: '78%',
                          padding: '9px 13px',
                          borderRadius: 14,
                          background: isMine
                            ? 'linear-gradient(135deg, rgba(168,85,247,0.34), rgba(0,229,255,0.22))'
                            : 'rgba(255,255,255,0.06)',
                          border: isMine ? '1px solid rgba(168,85,247,0.45)' : '1px solid rgba(255,255,255,0.08)',
                        }}
                      >
                        <div style={{ fontSize: '0.88rem', color: '#fff', wordBreak: 'break-word' }}>{m.body}</div>
                        <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)', marginTop: 4, display: 'flex', gap: 4, justifyContent: 'flex-end', alignItems: 'center' }}>
                          <span>{new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                          {isMine && m.read && <CheckCheck size={12} color="#00e5ff" />}
                        </div>
                      </div>
                    );
                  })
                )}
                <div ref={bottomRef} />
              </div>

              <form onSubmit={handleSend} style={{ display: 'flex', gap: 8 }}>
                <input
                  className="cq-input"
                  placeholder="Write a message..."
                  maxLength={500}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                />
                <button type="submit" className="btn-glow" disabled={!draft.trim() || sending}>
                  <Send size={15} />
                </button>
              </form>
            </>
          )}
        </div>
      </div>
    </section>
  );
};
