import React, { useState } from 'react';
import {
  Disc3,
  Flame,
  Heart,
  MessageCircle,
  Music,
  Play,
  Radio,
  Send,
  Sparkles,
  Trophy,
  UserPlus,
  Users,
  Vote,
} from 'lucide-react';
import {
  ArtistCollaborationRecord,
  MUSIC_GENRES,
  MusicAlbumRecord,
  MusicCompetitionRecord,
  MusicGenre,
  StudioSongComment,
  StudioSongRecord,
  VirtualConcertRecord,
} from './types';
import { apiRequest } from '../utils/api';
import { WaveformCanvas } from './WaveformCanvas';

interface EmergingArtistRow {
  uid: string;
  displayName: string;
  handle: string;
  avatarUrl?: string;
  songsCount: number;
  totalPlays: number;
  totalLikes: number;
  topGenre: string;
}

interface PopularGenreRow {
  genre: string;
  songsCount: number;
  totalPlays: number;
  totalLikes: number;
}

interface CloutRecordsSocialProps {
  initialSubTab?: 'charts' | 'competitions' | 'collabs' | 'concerts';
  currentUserId?: string;
  mySongs: StudioSongRecord[];
  trendingSongs: StudioSongRecord[];
  emergingArtists: EmergingArtistRow[];
  popularGenres: PopularGenreRow[];
  commentsBySong: Record<string, StudioSongComment[]>;
  albums: MusicAlbumRecord[];
  competitions: MusicCompetitionRecord[];
  collaborations: ArtistCollaborationRecord[];
  concerts: VirtualConcertRecord[];
  followingIds: Set<string>;
  onFollowArtist: (uid: string) => void;
  onSelectProfile: (uid: string) => void;
  onRefreshAll: () => Promise<void>;
  onNotify: (msg: string, isError?: boolean) => void;
  onSignIn: () => void;
}

export const CloutRecordsSocial: React.FC<CloutRecordsSocialProps> = ({
  initialSubTab = 'charts',
  currentUserId,
  mySongs,
  trendingSongs,
  emergingArtists,
  popularGenres,
  commentsBySong,
  albums,
  competitions,
  collaborations,
  concerts,
  followingIds,
  onFollowArtist,
  onSelectProfile,
  onRefreshAll,
  onNotify,
  onSignIn,
}) => {
  const [subTab, setSubTab] = useState<'charts' | 'competitions' | 'collabs' | 'concerts'>(initialSubTab);
  const [genreFilter, setGenreFilter] = useState<string>('All');
  const [commentDrafts, setCommentDrafts] = useState<Record<string, string>>({});

  // Collab form
  const [collabTitle, setCollabTitle] = useState('');
  const [collabGenre, setCollabGenre] = useState<MusicGenre>('Melodic rap');
  const [collabRole, setCollabRole] = useState<ArtistCollaborationRecord['neededRole']>('Verse Feature');
  const [collabNotes, setCollabNotes] = useState('');

  // Concert form
  const [concertTitle, setConcertTitle] = useState('');
  const [concertVenue, setConcertVenue] = useState<VirtualConcertRecord['venue']>('Clout Records Main Stage');
  const [concertSongId, setConcertSongId] = useState('');

  // Competition entry selector
  const [entrySongByComp, setEntrySongByComp] = useState<Record<string, string>>({});

  const filteredSongs = trendingSongs.filter((s) => genreFilter === 'All' || s.genre === genreFilter);

  const handleLikeSong = async (songId: string) => {
    if (!currentUserId) return onSignIn();
    try {
      await apiRequest(`/api/records/songs/${songId}/like`, { method: 'POST' });
      await onRefreshAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Like failed.', true);
    }
  };

  const handlePostComment = async (songId: string) => {
    if (!currentUserId) return onSignIn();
    const body = (commentDrafts[songId] || '').trim();
    if (!body) return;
    try {
      await apiRequest(`/api/records/songs/${songId}/comment`, { method: 'POST', body: { body } });
      setCommentDrafts((d) => ({ ...d, [songId]: '' }));
      await onRefreshAll();
      onNotify('Comment posted!');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not post comment.', true);
    }
  };

  const handleEnterCompetition = async (compId: string) => {
    if (!currentUserId) return onSignIn();
    const songId = entrySongByComp[compId] || mySongs[0]?.id;
    if (!songId) {
      onNotify('Create a song in the AI Song Creator first to enter this competition!', true);
      return;
    }
    try {
      await apiRequest(`/api/records/competitions/${compId}/enter`, {
        method: 'POST',
        body: { songId, versionIndex: 1 },
      });
      onNotify('Song entered into competition & published to charts!');
      await onRefreshAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not enter competition.', true);
    }
  };

  const handleVoteEntry = async (compId: string, entryId: string) => {
    if (!currentUserId) return onSignIn();
    try {
      await apiRequest(`/api/records/competitions/${compId}/vote`, {
        method: 'POST',
        body: { entryId },
      });
      onNotify('Vote recorded!');
      await onRefreshAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Vote failed.', true);
    }
  };

  const handleCreateCollab = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUserId) return onSignIn();
    try {
      await apiRequest('/api/records/collaborations', {
        method: 'POST',
        body: {
          title: collabTitle,
          genre: collabGenre,
          neededRole: collabRole,
          notes: collabNotes,
        },
      });
      setCollabTitle('');
      setCollabNotes('');
      onNotify('Open artist collaboration posted!');
      await onRefreshAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not post collab.', true);
    }
  };

  const handleAcceptCollab = async (id: string) => {
    if (!currentUserId) return onSignIn();
    try {
      await apiRequest(`/api/records/collaborations/${id}`, { method: 'PATCH', body: { action: 'accept' } });
      onNotify('Collaboration accepted! The artist has been notified.');
      await onRefreshAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not accept collab.', true);
    }
  };

  const handleStartConcert = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUserId) return onSignIn();
    const songId = concertSongId || mySongs[0]?.id;
    if (!songId) {
      onNotify('Record a song first to headline a Virtual Concert inside Clout City!', true);
      return;
    }
    try {
      await apiRequest('/api/records/concerts', {
        method: 'POST',
        body: {
          title: concertTitle || 'Live from Clout Records Stage',
          venue: concertVenue,
          songId,
          versionIndex: 1,
          goLiveNow: true,
        },
      });
      setConcertTitle('');
      onNotify('Your Virtual Concert is now LIVE inside Clout City!');
      await onRefreshAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not launch concert.', true);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Sub-Tabs */}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button type="button" className={`cq-chip ${subTab === 'charts' ? 'active' : ''}`} onClick={() => setSubTab('charts')}>
          <Flame size={13} style={{ marginRight: 4, verticalAlign: 'middle' }} /> Discovery Charts ({trendingSongs.length})
        </button>
        <button type="button" className={`cq-chip ${subTab === 'competitions' ? 'active' : ''}`} onClick={() => setSubTab('competitions')}>
          <Trophy size={13} style={{ marginRight: 4, verticalAlign: 'middle' }} /> Competitions ({competitions.length})
        </button>
        <button type="button" className={`cq-chip ${subTab === 'collabs' ? 'active' : ''}`} onClick={() => setSubTab('collabs')}>
          <Users size={13} style={{ marginRight: 4, verticalAlign: 'middle' }} /> Artist Collabs ({collaborations.length})
        </button>
        <button type="button" className={`cq-chip ${subTab === 'concerts' ? 'active' : ''}`} onClick={() => setSubTab('concerts')}>
          <Radio size={13} style={{ marginRight: 4, verticalAlign: 'middle' }} /> Virtual Concerts ({concerts.length})
        </button>
      </div>

      {/* 1. MUSIC DISCOVERY CHARTS (Trending Songs, Emerging Artists, Popular Genres, Albums) */}
      {subTab === 'charts' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {/* Popular Genres Strip */}
          <div className="cq-card" style={{ padding: 14 }}>
            <div style={{ fontWeight: 800, fontSize: '0.88rem', marginBottom: 8, color: 'var(--blue-400)' }}>
              Popular Genres on Clout Records
            </div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <button type="button" className={`cq-chip ${genreFilter === 'All' ? 'active' : ''}`} onClick={() => setGenreFilter('All')}>
                All Genres ({trendingSongs.length})
              </button>
              {(popularGenres.length > 0 ? popularGenres.map((g) => g.genre) : MUSIC_GENRES.slice(0, 8)).map((g) => {
                const row = popularGenres.find((x) => x.genre === g);
                return (
                  <button
                    key={g}
                    type="button"
                    className={`cq-chip ${genreFilter === g ? 'active' : ''}`}
                    onClick={() => setGenreFilter(g)}
                  >
                    {g} {row ? `(${row.songsCount})` : ''}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Trending Songs Chart */}
          <div className="cq-card" style={{ padding: 16 }}>
            <h3 style={{ fontFamily: 'var(--font-display)', fontSize: '1.12rem', marginBottom: 12, display: 'flex', alignItems: 'center', gap: 7 }}>
              <Flame size={17} color="#f5c542" /> Trending Songs Chart
            </h3>
            {filteredSongs.length === 0 ? (
              <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                No published tracks in this genre yet. Record a song in the AI Song Creator and click <strong>Publish to CloutQuest</strong> to claim #1 on the charts!
              </p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {filteredSongs.map((song, idx) => {
                  const ver = song.versions.find((v) => v.versionIndex === (song.publishedVersionIndex || 1)) || song.versions[0];
                  if (!ver) return null;
                  const songComments = commentsBySong[song.id] || [];
                  const isFollowing = followingIds.has(song.ownerUid);
                  return (
                    <div
                      key={song.id}
                      style={{
                        padding: 13,
                        borderRadius: 14,
                        background: 'rgba(255,255,255,0.03)',
                        border: song.promoted ? '1px solid #f5c542' : '1px solid rgba(255,255,255,0.09)',
                      }}
                    >
                      <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
                        <span style={{ fontFamily: 'var(--font-display)', fontSize: '1.25rem', fontWeight: 800, color: idx < 3 ? '#f5c542' : 'var(--text-muted)', width: 28 }}>
                          #{idx + 1}
                        </span>
                        <img
                          src={ver.coverArtDataUrl}
                          alt={song.title}
                          style={{ width: 58, height: 58, borderRadius: 10, objectFit: 'cover' }}
                        />
                        <div style={{ flex: 1, minWidth: 160 }}>
                          <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                            <strong style={{ fontSize: '0.96rem' }}>{song.title}</strong>
                            <span className="cq-pill purple" style={{ fontSize: '0.66rem' }}>{song.genre}</span>
                            {song.promoted && (
                              <span className="cq-pill gold" style={{ fontSize: '0.64rem' }}>
                                <Sparkles size={10} /> Promoted
                              </span>
                            )}
                          </div>
                          <div style={{ fontSize: '0.78rem', color: 'var(--blue-400)', marginTop: 2 }}>
                            <button type="button" style={{ color: 'inherit', fontWeight: 700 }} onClick={() => onSelectProfile(song.ownerUid)}>
                              {song.ownerName} (@{song.ownerHandle})
                            </button>
                            <span style={{ color: 'var(--text-muted)', marginLeft: 8 }}>
                              {ver.bpm} BPM • {ver.musicalKey} {ver.musicalScale} • {song.playsCount || 0} plays
                            </span>
                          </div>
                        </div>

                        <div style={{ display: 'flex', gap: 7, alignItems: 'center', flexWrap: 'wrap' }}>
                          {song.ownerUid !== currentUserId && (
                            <button
                              type="button"
                              className={isFollowing ? 'btn-ghost' : 'btn-glow'}
                              style={{ padding: '5px 10px', fontSize: '0.73rem' }}
                              onClick={() => onFollowArtist(song.ownerUid)}
                            >
                              <UserPlus size={12} /> {isFollowing ? 'Following' : 'Follow'}
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn-ghost"
                            style={{ padding: '5px 10px', fontSize: '0.75rem' }}
                            onClick={() => void handleLikeSong(song.id)}
                          >
                            <Heart size={13} color="#ff4d6d" /> {song.likesCount || 0}
                          </button>
                        </div>
                      </div>

                      <div style={{ marginTop: 10 }}>
                        <WaveformCanvas peaks={ver.waveformPeaks} accentHex="#00e5ff" height={38} />
                        <audio
                          controls
                          src={ver.mixMp3Url}
                          preload="none"
                          style={{ width: '100%', height: 34, marginTop: 6 }}
                          onPlay={() => {
                            void apiRequest(`/api/records/songs/${song.id}/play`, { method: 'POST', requireAuth: false }).catch(() => {});
                          }}
                        />
                      </div>

                      {/* Song Comments */}
                      <div style={{ marginTop: 10, paddingTop: 8, borderTop: '1px solid rgba(255,255,255,0.06)' }}>
                        <div style={{ display: 'flex', gap: 6 }}>
                          <input
                            className="cq-input"
                            style={{ flex: 1, padding: '6px 10px', fontSize: '0.78rem' }}
                            placeholder="Drop feedback or bars on this track..."
                            value={commentDrafts[song.id] || ''}
                            onChange={(e) => setCommentDrafts((d) => ({ ...d, [song.id]: e.target.value }))}
                          />
                          <button type="button" className="btn-ghost" style={{ padding: '6px 10px', fontSize: '0.76rem' }} onClick={() => void handlePostComment(song.id)}>
                            <Send size={13} />
                          </button>
                        </div>
                        {songComments.length > 0 && (
                          <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 5 }}>
                            {songComments.slice(0, 3).map((c) => (
                              <div key={c.id} style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }}>
                                <MessageCircle size={11} style={{ marginRight: 4, verticalAlign: 'middle', color: '#a855f7' }} />
                                <strong style={{ color: 'var(--text-primary)' }}>@{c.authorHandle}:</strong> {c.body}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Emerging Artists & Community Albums */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(290px, 1fr))', gap: 14 }}>
            <div className="cq-card" style={{ padding: 14 }}>
              <h3 style={{ fontFamily: 'var(--font-display)', fontSize: '1.02rem', marginBottom: 10, display: 'flex', alignItems: 'center', gap: 6 }}>
                <Sparkles size={15} color="#00e5ff" /> Emerging Artists
              </h3>
              {emergingArtists.length === 0 ? (
                <p style={{ fontSize: '0.82rem', color: 'var(--text-secondary)' }}>Publish tracks to appear on the Emerging Artists radar.</p>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {emergingArtists.map((a, idx) => (
                    <div key={a.uid} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: 8, borderRadius: 10, background: 'rgba(255,255,255,0.03)' }}>
                      <div>
                        <button type="button" style={{ fontWeight: 800, fontSize: '0.86rem' }} onClick={() => onSelectProfile(a.uid)}>
                          #{idx + 1} {a.displayName} <span style={{ color: 'var(--blue-400)' }}>@{a.handle}</span>
                        </button>
                        <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                          {a.songsCount} tracks • {a.totalPlays} plays • {a.totalLikes} likes • {a.topGenre}
                        </div>
                      </div>
                      {a.uid !== currentUserId && (
                        <button type="button" className="btn-ghost" style={{ padding: '4px 9px', fontSize: '0.72rem' }} onClick={() => onFollowArtist(a.uid)}>
                          {followingIds.has(a.uid) ? 'Following' : 'Follow'}
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="cq-card" style={{ padding: 14 }}>
              <h3 style={{ fontFamily: 'var(--font-display)', fontSize: '1.02rem', marginBottom: 10, display: 'flex', alignItems: 'center', gap: 6 }}>
                <Disc3 size={15} color="#a855f7" /> Released Albums ({albums.length})
              </h3>
              {albums.length === 0 ? (
                <p style={{ fontSize: '0.82rem', color: 'var(--text-secondary)' }}>Bundle your tracks into an Album under the <strong>My Songs &amp; Albums</strong> tab!</p>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {albums.map((alb) => (
                    <div key={alb.id} style={{ display: 'flex', gap: 10, alignItems: 'center', padding: 8, borderRadius: 10, background: 'rgba(255,255,255,0.03)' }}>
                      <img src={alb.coverArtDataUrl} alt={alb.title} style={{ width: 48, height: 48, borderRadius: 8 }} />
                      <div>
                        <div style={{ fontWeight: 800, fontSize: '0.86rem' }}>{alb.title}</div>
                        <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>
                          @{alb.ownerHandle} • {alb.genre} • {alb.songIds.length} tracks
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 2. MUSIC COMPETITIONS (Regular & Sponsored) */}
      {subTab === 'competitions' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {competitions.map((comp) => (
            <div key={comp.id} className="cq-card" style={{ padding: 16, borderColor: comp.sponsored ? 'rgba(245,197,66,0.5)' : undefined }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
                <div>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 4 }}>
                    <span className="cq-pill purple">{comp.genre}</span>
                    {comp.sponsored && <span className="cq-pill gold">Sponsored by {comp.sponsorName}</span>}
                  </div>
                  <h3 style={{ fontFamily: 'var(--font-display)', fontSize: '1.12rem' }}>{comp.title}</h3>
                  <p style={{ fontSize: '0.83rem', color: 'var(--text-secondary)', marginTop: 3 }}>{comp.description}</p>
                  <div style={{ fontSize: '0.78rem', color: 'var(--gold-400)', marginTop: 4, fontWeight: 700 }}>
                    Prize: {comp.prizeLabel}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 7, alignItems: 'center', flexWrap: 'wrap' }}>
                  {mySongs.length > 0 && (
                    <select
                      className="cq-select"
                      style={{ width: 175, padding: '6px 9px', fontSize: '0.78rem' }}
                      value={entrySongByComp[comp.id] || mySongs[0].id}
                      onChange={(e) => setEntrySongByComp((prev) => ({ ...prev, [comp.id]: e.target.value }))}
                    >
                      {mySongs.map((s) => (
                        <option key={s.id} value={s.id}>{s.title}</option>
                      ))}
                    </select>
                  )}
                  <button type="button" className="btn-gold" style={{ padding: '7px 12px', fontSize: '0.78rem' }} onClick={() => void handleEnterCompetition(comp.id)}>
                    <Trophy size={14} /> Enter Song
                  </button>
                </div>
              </div>

              {comp.entries.length > 0 && (
                <div style={{ marginTop: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {[...comp.entries].sort((a, b) => b.votes - a.votes).map((entry, idx) => (
                    <div key={entry.id} style={{ padding: 10, borderRadius: 10, background: 'rgba(255,255,255,0.03)', display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                      <strong style={{ color: '#f5c542', width: 24 }}>#{idx + 1}</strong>
                      <img src={entry.coverArtDataUrl} alt={entry.songTitle} style={{ width: 42, height: 42, borderRadius: 8 }} />
                      <div style={{ flex: 1, minWidth: 140 }}>
                        <div style={{ fontWeight: 700, fontSize: '0.88rem' }}>{entry.songTitle}</div>
                        <div style={{ fontSize: '0.72rem', color: 'var(--blue-400)' }}>@{entry.artistHandle}</div>
                      </div>
                      <audio controls src={entry.audioUrl} preload="none" style={{ height: 32, maxWidth: 220 }} />
                      <button type="button" className="btn-glow" style={{ padding: '5px 11px', fontSize: '0.74rem' }} onClick={() => void handleVoteEntry(comp.id, entry.id)}>
                        <Vote size={13} /> Vote ({entry.votes})
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* 3. ARTIST COLLABORATIONS */}
      {subTab === 'collabs' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <form className="cq-card" style={{ padding: 16 }} onSubmit={handleCreateCollab}>
            <h3 style={{ fontFamily: 'var(--font-display)', fontSize: '1.05rem', marginBottom: 10 }}>
              Post an Artist Collaboration Request
            </h3>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
              <input
                className="cq-input"
                placeholder="Track / Collab title (e.g. Need melodic hook)"
                value={collabTitle}
                onChange={(e) => setCollabTitle(e.target.value)}
                required
              />
              <select className="cq-select" value={collabGenre} onChange={(e) => setCollabGenre(e.target.value as MusicGenre)}>
                {MUSIC_GENRES.map((g) => <option key={g} value={g}>{g}</option>)}
              </select>
              <select className="cq-select" value={collabRole} onChange={(e) => setCollabRole(e.target.value as ArtistCollaborationRecord['neededRole'])}>
                <option value="Verse Feature">Verse Feature</option>
                <option value="Chorus / Hook">Chorus / Hook</option>
                <option value="Producer / Beat">Producer / Beat</option>
                <option value="Harmonies & Ad-Libs">Harmonies &amp; Ad-Libs</option>
              </select>
            </div>
            <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
              <input
                className="cq-input"
                style={{ flex: 1 }}
                placeholder="Vibe notes, BPM, or open verse details..."
                value={collabNotes}
                onChange={(e) => setCollabNotes(e.target.value)}
              />
              <button type="submit" className="btn-glow">
                <Users size={14} /> Post Collab
              </button>
            </div>
          </form>

          {collaborations.length === 0 ? (
            <div className="cq-card" style={{ padding: 18, fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
              No open collaborations yet. Post a request above to link up with other CloutQuest artists!
            </div>
          ) : (
            collaborations.map((c) => (
              <div key={c.id} className="cq-card" style={{ padding: 14, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <div>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 4 }}>
                    <span className="cq-pill purple">{c.genre}</span>
                    <span className="cq-pill blue">{c.neededRole}</span>
                    <span className={`cq-pill ${c.status === 'open' ? 'gold' : 'muted'}`}>{c.status.toUpperCase()}</span>
                  </div>
                  <div style={{ fontWeight: 800 }}>{c.title}</div>
                  <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginTop: 2 }}>
                    Posted by @{c.creatorHandle} {c.notes ? `• ${c.notes}` : ''}
                    {c.collaboratorHandle && ` • Teamed up with @${c.collaboratorHandle}`}
                  </div>
                </div>
                {c.status === 'open' && c.creatorUid !== currentUserId && (
                  <button type="button" className="btn-gold" style={{ padding: '7px 12px', fontSize: '0.78rem' }} onClick={() => void handleAcceptCollab(c.id)}>
                    Join Collab
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {/* 4. VIRTUAL CONCERTS INSIDE CLOUT CITY */}
      {subTab === 'concerts' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <form className="cq-card" style={{ padding: 16, borderColor: 'rgba(34,197,94,0.45)' }} onSubmit={handleStartConcert}>
            <h3 style={{ fontFamily: 'var(--font-display)', fontSize: '1.08rem', marginBottom: 8, display: 'flex', alignItems: 'center', gap: 7 }}>
              <Radio size={17} color="#22c55e" /> Perform at a Virtual Concert inside Clout City
            </h3>
            <p style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', marginBottom: 10 }}>
              Pick one of your Clout Records tracks and go live on the Clout City Concert Stage so fans can join, listen live, and send hype!
            </p>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
              <input
                className="cq-input"
                placeholder="Concert title (e.g. Midnight Release Party)"
                value={concertTitle}
                onChange={(e) => setConcertTitle(e.target.value)}
                required
              />
              <select className="cq-select" value={concertVenue} onChange={(e) => setConcertVenue(e.target.value as VirtualConcertRecord['venue'])}>
                <option value="Clout Records Main Stage">Clout Records Main Stage</option>
                <option value="Clout City Rooftop Arena">Clout City Rooftop Arena</option>
                <option value="VIP Listening Hall">VIP Listening Hall</option>
              </select>
              <select
                className="cq-select"
                value={concertSongId || mySongs[0]?.id || ''}
                onChange={(e) => setConcertSongId(e.target.value)}
              >
                {mySongs.length === 0 ? (
                  <option value="">Create a song first...</option>
                ) : (
                  mySongs.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)
                )}
              </select>
            </div>
            <button type="submit" className="btn-gold" style={{ marginTop: 10 }}>
              <Music size={15} /> Go Live on Clout City Stage
            </button>
          </form>

          {concerts.length === 0 ? (
            <div className="cq-card" style={{ padding: 18, fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
              No live virtual concerts right now. Launch your debut set above!
            </div>
          ) : (
            concerts.map((conc) => (
              <div key={conc.id} className="cq-card" style={{ padding: 15, borderColor: conc.status === 'live' ? '#22c55e' : undefined }}>
                <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'space-between' }}>
                  <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                    <img src={conc.featuredCoverUrl} alt={conc.featuredSongTitle} style={{ width: 64, height: 64, borderRadius: 10 }} />
                    <div>
                      <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                        <span className={`cq-pill ${conc.status === 'live' ? 'blue' : 'muted'}`}>
                          {conc.status === 'live' ? 'LIVE STAGE' : conc.status.toUpperCase()}
                        </span>
                        <span className="cq-pill purple">{conc.venue}</span>
                      </div>
                      <div style={{ fontWeight: 800, fontSize: '1rem', marginTop: 3 }}>{conc.title}</div>
                      <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                        Headliner: @{conc.hostHandle} • Performing "{conc.featuredSongTitle}" • {conc.attendeeUids.length} in crowd • {conc.hypeCount} Hype
                      </div>
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button
                      type="button"
                      className="btn-glow"
                      style={{ padding: '7px 12px', fontSize: '0.78rem' }}
                      onClick={async () => {
                        if (!currentUserId) return onSignIn();
                        await apiRequest(`/api/records/concerts/${conc.id}/join`, { method: 'POST' });
                        onNotify(`Joined ${conc.hostName}'s live concert crowd!`);
                        await onRefreshAll();
                      }}
                    >
                      <Play size={13} /> Join Crowd
                    </button>
                    <button
                      type="button"
                      className="btn-gold"
                      style={{ padding: '7px 12px', fontSize: '0.78rem' }}
                      onClick={async () => {
                        if (!currentUserId) return onSignIn();
                        await apiRequest(`/api/records/concerts/${conc.id}/hype`, { method: 'POST' });
                        await onRefreshAll();
                      }}
                    >
                      <Flame size={13} /> Hype ({conc.hypeCount})
                    </button>
                  </div>
                </div>
                <audio controls src={conc.featuredAudioUrl} preload="none" style={{ width: '100%', height: 34, marginTop: 10 }} />
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
};
