import { auth } from './firebase';
import { CommentItem, FollowEdge, NotificationItem, PublicProfile, Submission } from './types';

// Public, non-secret Supabase client configuration for CloutQuest
export const SUPABASE_URL = 'https://vnclthqfcecbvexfglye.supabase.co';
export const SUPABASE_ANON_KEY = 'sb_publishable_64J9CRyRD4udmf3jw7H3eg_GkOAdNDr';
export const VIDEO_BUCKET = 'cloutquest-videos';
export const SUPABASE_DIRECT_MAX_BYTES = 49 * 1024 * 1024; // 49 MB safe ceiling below 50 MB Free Tier bucket limit

export async function getSupabaseAuthHeaders(requireAuth = false): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    apikey: SUPABASE_ANON_KEY,
  };
  if (auth.currentUser) {
    const token = await auth.currentUser.getIdToken();
    headers.Authorization = `Bearer ${token}`;
  } else if (requireAuth) {
    throw new Error('Please sign in with Google first.');
  }
  return headers;
}

export function getPublicStorageUrl(objectPath: string): string {
  const clean = objectPath.replace(/^\/+/, '');
  return `${SUPABASE_URL}/storage/v1/object/public/${VIDEO_BUCKET}/${clean}`;
}

export function extractStoragePathFromUrl(url?: string): string {
  if (!url) return '';
  const marker = `/storage/v1/object/public/${VIDEO_BUCKET}/`;
  const idx = url.indexOf(marker);
  if (idx === -1) return '';
  return decodeURIComponent(url.slice(idx + marker.length).split('?')[0]);
}

interface VideoEntryRow {
  id: string;
  challenge_id: string;
  challenge_title: string;
  category: Submission['category'];
  author_id: string;
  author_name: string;
  author_handle: string;
  author_avatar?: string;
  caption: string;
  media_type?: 'video' | 'photo';
  video_url: string;
  storage_path: string;
  poster_url?: string;
  mime_type?: string;
  duration_sec?: number;
  original_bytes?: number;
  compressed_bytes?: number;
  team_id?: string;
  like_count?: number;
  vote_count?: number;
  comment_count?: number;
  share_count?: number;
  status: 'active' | 'hidden';
  created_at: string;
}

interface UserProfileRow {
  uid: string;
  display_name: string;
  handle: string;
  bio: string;
  favorite_category: string;
  avatar_url: string;
  banner_theme: PublicProfile['bannerTheme'];
  xp: number;
  weekly_xp: number;
  level: number;
  rank_title: string;
  streak_count: number;
  longest_streak: number;
  badges: string[];
  battle_wins: number;
  battle_losses: number;
  is_admin: boolean;
  updated_at: string;
}

interface NotificationRow {
  id: string;
  user_id: string;
  actor_id: string;
  actor_name: string;
  actor_handle: string;
  actor_avatar: string;
  type: string;
  message: string;
  target_id: string;
  read: boolean;
  created_at: string;
}

function rowToSubmission(r: VideoEntryRow): Submission {
  const storagePath = r.storage_path || extractStoragePathFromUrl(r.video_url);
  const isPhoto =
    r.media_type === 'photo' ||
    (r.mime_type || '').startsWith('image/') ||
    /\.(jpe?g|webp|png)$/i.test(storagePath);

  return {
    id: r.id,
    challengeId: r.challenge_id,
    challengeTitle: r.challenge_title,
    category: r.category,
    authorId: r.author_id,
    authorName: r.author_name,
    authorHandle: r.author_handle,
    authorAvatar: r.author_avatar || '',
    caption: r.caption,
    mediaType: isPhoto ? 'photo' : 'video',
    mediaDataUrl: isPhoto ? r.poster_url || r.video_url : undefined,
    videoUrl: isPhoto ? undefined : r.video_url,
    storagePath,
    posterDataUrl: r.poster_url || '',
    videoDurationSec: isPhoto ? 0 : Number(r.duration_sec) || 0,
    videoMimeType: r.mime_type || (isPhoto ? 'image/jpeg' : 'video/mp4'),
    originalBytes: Number(r.original_bytes) || 0,
    compressedBytes: Number(r.compressed_bytes) || 0,
    teamId: r.team_id || '',
    likeCount: Number(r.like_count) || 0,
    voteCount: Number(r.vote_count) || 0,
    commentCount: Number(r.comment_count) || 0,
    shareCount: Number(r.share_count) || 0,
    status: r.status,
    createdAt: r.created_at,
  };
}

function rowToProfile(r: UserProfileRow): PublicProfile {
  return {
    uid: r.uid,
    displayName: r.display_name,
    handle: r.handle,
    bio: r.bio || '',
    favoriteCategory: r.favorite_category || 'Creativity',
    avatarUrl: r.avatar_url || '',
    bannerTheme: r.banner_theme || 'obsidian-purple',
    xp: Number(r.xp) || 100,
    weeklyXp: Number(r.weekly_xp) || 100,
    level: Number(r.level) || 1,
    rankTitle: r.rank_title || 'Rookie Contender',
    streakCount: Number(r.streak_count) || 0,
    longestStreak: Number(r.longest_streak) || 0,
    badges: Array.isArray(r.badges) ? r.badges : ['founder-member'],
    followersCount: 0,
    followingCount: 0,
    entriesCount: 0,
    votesCastCount: 0,
    votesReceivedCount: 0,
    likesReceivedCount: 0,
    battleWins: Number(r.battle_wins) || 0,
    battleLosses: Number(r.battle_losses) || 0,
    isAdmin: Boolean(r.is_admin),
    updatedAt: r.updated_at,
  };
}

function rowToNotification(r: NotificationRow): NotificationItem {
  return {
    id: r.id,
    userId: r.user_id,
    actorId: r.actor_id,
    actorName: r.actor_name,
    actorHandle: r.actor_handle || '',
    actorAvatar: r.actor_avatar || '',
    type: r.type,
    message: r.message,
    targetId: r.target_id || '',
    read: Boolean(r.read),
    source: 'supabase',
    createdAt: r.created_at,
  };
}

async function sbJson<T>(path: string, init: RequestInit = {}, requireAuth = false): Promise<T> {
  const authHeaders = await getSupabaseAuthHeaders(requireAuth);
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 15_000);
  try {
    const res = await fetch(`${SUPABASE_URL}${path}`, {
      ...init,
      signal: controller.signal,
      headers: {
        ...authHeaders,
        ...(init.headers || {}),
      },
    });
    const text = await res.text();
    let parsed: unknown = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = text;
    }
    if (!res.ok) {
      const msg =
        (parsed as { message?: string; error?: string; hint?: string })?.message ||
        (parsed as { error?: string })?.error ||
        `Storage/database error (HTTP ${res.status})`;
      throw new Error(msg);
    }
    return parsed as T;
  } finally {
    window.clearTimeout(timer);
  }
}

// ================== VIDEOS & STORAGE ==================

export async function fetchSupabaseVideoEntries(): Promise<Submission[]> {
  const rows = await sbJson<VideoEntryRow[]>(
    '/rest/v1/video_entries?status=eq.active&order=created_at.desc&limit=150'
  );
  return Array.isArray(rows) ? rows.map(rowToSubmission) : [];
}

export async function fetchSupabaseVideoComments(): Promise<CommentItem[]> {
  const rows = await sbJson<
    {
      id: string;
      entry_id: string;
      author_id: string;
      author_name: string;
      author_handle: string;
      body: string;
      created_at: string;
    }[]
  >('/rest/v1/video_comments?order=created_at.asc&limit=400');
  if (!Array.isArray(rows)) return [];
  return rows.map((c) => ({
    id: c.id,
    submissionId: c.entry_id,
    authorId: c.author_id,
    authorName: c.author_name,
    authorHandle: c.author_handle,
    body: c.body,
    createdAt: c.created_at,
  }));
}

export async function fetchMySupabaseEngagements(): Promise<{
  likedIds: string[];
  votedIds: string[];
  bookmarkedIds: string[];
}> {
  if (!auth.currentUser) return { likedIds: [], votedIds: [], bookmarkedIds: [] };
  const uid = encodeURIComponent(auth.currentUser.uid);
  const [likes, votes, bookmarks] = await Promise.all([
    sbJson<{ entry_id: string }[]>(`/rest/v1/video_likes?user_id=eq.${uid}&select=entry_id`, {}, true).catch(() => []),
    sbJson<{ entry_id: string }[]>(`/rest/v1/video_votes?voter_id=eq.${uid}&select=entry_id`, {}, true).catch(() => []),
    sbJson<{ post_id: string }[]>(`/rest/v1/post_bookmarks?user_id=eq.${uid}&select=post_id`, {}, true).catch(() => []),
  ]);
  return {
    likedIds: Array.isArray(likes) ? likes.map((l) => l.entry_id) : [],
    votedIds: Array.isArray(votes) ? votes.map((v) => v.entry_id) : [],
    bookmarkedIds: Array.isArray(bookmarks) ? bookmarks.map((b) => b.post_id) : [],
  };
}

export async function insertSupabaseVideoEntry(payload: {
  id: string;
  challengeId: string;
  challengeTitle: string;
  category: Submission['category'];
  authorId: string;
  authorName: string;
  authorHandle: string;
  authorAvatar: string;
  caption: string;
  videoUrl: string;
  storagePath: string;
  posterUrl: string;
  mimeType: 'video/mp4' | 'video/quicktime';
  durationSec: number;
  originalBytes: number;
  compressedBytes: number;
  teamId?: string;
}): Promise<Submission> {
  const rows = await sbJson<VideoEntryRow[]>(
    '/rest/v1/video_entries',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Prefer: 'return=representation',
      },
      body: JSON.stringify({
        id: payload.id,
        challenge_id: payload.challengeId,
        challenge_title: payload.challengeTitle,
        category: payload.category,
        author_id: payload.authorId,
        author_name: payload.authorName,
        author_handle: payload.authorHandle,
        author_avatar: payload.authorAvatar || '',
        caption: payload.caption,
        video_url: payload.videoUrl,
        storage_path: payload.storagePath,
        poster_url: payload.posterUrl || '',
        mime_type: payload.mimeType,
        duration_sec: Math.min(180, Math.max(5, Number(payload.durationSec) || 15)),
        original_bytes: payload.originalBytes,
        compressed_bytes: payload.compressedBytes,
        team_id: payload.teamId || '',
        like_count: 0,
        vote_count: 0,
        comment_count: 0,
        share_count: 0,
        status: 'active',
      }),
    },
    true
  );
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error('Video saved but database did not return the published entry.');
  }
  return rowToSubmission(rows[0]);
}

function dataUrlToBlob(dataUrl: string): { blob: Blob; mime: 'image/jpeg' | 'image/webp'; ext: 'jpg' | 'webp' } {
  const [header, b64] = dataUrl.split(',');
  const isWebp = /image\/webp/i.test(header || '');
  const mime: 'image/jpeg' | 'image/webp' = isWebp ? 'image/webp' : 'image/jpeg';
  const ext: 'jpg' | 'webp' = isWebp ? 'webp' : 'jpg';
  const bin = atob(b64 || '');
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return { blob: new Blob([bytes], { type: mime }), mime, ext };
}

function randomPostId(): string {
  const bytes = new Uint8Array(10);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Uploads a compressed photo directly to Supabase Storage (cloutquest-videos/<uid>/<id>.jpg)
 * and persists it in Supabase video_entries so photos support instant likes, comments,
 * caption edits, and permanent storage + database deletion with zero Firestore write quota limits.
 */
export async function uploadPhotoAndInsertSupabase(payload: {
  challengeId: string;
  challengeTitle: string;
  category: Submission['category'];
  authorId: string;
  authorName: string;
  authorHandle: string;
  authorAvatar: string;
  caption: string;
  mediaDataUrl: string;
  originalBytes: number;
  compressedBytes: number;
  teamId?: string;
}): Promise<Submission> {
  if (!auth.currentUser) throw new Error('Please sign in with Google first.');
  const id = randomPostId();
  const { blob, mime, ext } = dataUrlToBlob(payload.mediaDataUrl);
  const objectPath = `${payload.authorId}/${id}.${ext}`;

  const authHeaders = await getSupabaseAuthHeaders(true);
  const uploadRes = await fetch(`${SUPABASE_URL}/storage/v1/object/${VIDEO_BUCKET}/${objectPath}`, {
    method: 'POST',
    headers: {
      ...authHeaders,
      'Content-Type': mime,
      'x-upsert': 'true',
      'cache-control': '31536000',
    },
    body: blob,
  });
  if (!uploadRes.ok) {
    const errText = await uploadRes.text().catch(() => '');
    throw new Error(errText || `Photo storage upload failed (HTTP ${uploadRes.status}).`);
  }

  const publicUrl = getPublicStorageUrl(objectPath);
  try {
    const rows = await sbJson<VideoEntryRow[]>(
      '/rest/v1/video_entries',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Prefer: 'return=representation',
        },
        body: JSON.stringify({
          id,
          challenge_id: payload.challengeId,
          challenge_title: payload.challengeTitle,
          category: payload.category,
          author_id: payload.authorId,
          author_name: payload.authorName,
          author_handle: payload.authorHandle,
          author_avatar: payload.authorAvatar || '',
          caption: payload.caption,
          video_url: publicUrl,
          storage_path: objectPath,
          poster_url: publicUrl,
          mime_type: 'video/mp4',
          duration_sec: 5,
          original_bytes: payload.originalBytes,
          compressed_bytes: blob.size || payload.compressedBytes,
          team_id: payload.teamId || '',
          like_count: 0,
          vote_count: 0,
          comment_count: 0,
          share_count: 0,
          status: 'active',
        }),
      },
      true
    );
    if (!Array.isArray(rows) || rows.length === 0) {
      throw new Error('Photo uploaded but database did not return the published entry.');
    }
    return rowToSubmission(rows[0]);
  } catch (err) {
    await deleteSupabaseStorageObject(objectPath);
    throw err;
  }
}

export async function updateSupabaseVideoCaption(entryId: string, caption: string): Promise<string> {
  const clean = caption.trim();
  if (clean.length < 2 || clean.length > 280) {
    throw new Error('Caption must be between 2 and 280 characters.');
  }
  return sbJson<string>(
    '/rest/v1/rpc/update_video_caption',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_entry_id: entryId, p_caption: clean }),
    },
    true
  );
}

/**
 * Permanently deletes a Supabase video from Storage (video + poster) AND from PostgreSQL (video_entries).
 */
export async function deleteSupabaseVideoEntry(sub: Submission): Promise<void> {
  if (!auth.currentUser) throw new Error('Please sign in with Google.');

  // 1. Delete database record first so RLS verifies ownership before storage deletion
  await sbJson(
    `/rest/v1/video_entries?id=eq.${encodeURIComponent(sub.id)}`,
    { method: 'DELETE' },
    true
  );

  // 2. Permanently remove video object and poster thumbnail from Supabase Storage bucket
  const videoPath = sub.storagePath || extractStoragePathFromUrl(sub.videoUrl);
  const posterPath = extractStoragePathFromUrl(sub.posterDataUrl);
  const deletes: Promise<void>[] = [];
  if (videoPath) deletes.push(deleteSupabaseStorageObject(videoPath));
  if (posterPath) deletes.push(deleteSupabaseStorageObject(posterPath));
  // Also attempt cleanup of standard poster path pattern
  if (sub.authorId && sub.id && !posterPath) {
    deletes.push(deleteSupabaseStorageObject(`${sub.authorId}/${sub.id}_poster.jpg`));
  }
  await Promise.allSettled(deletes);
}

export async function toggleSupabaseVideoLike(entryId: string, currentlyLiked: boolean): Promise<boolean> {
  if (!auth.currentUser) throw new Error('Please sign in with Google.');
  const uid = auth.currentUser.uid;
  if (currentlyLiked) {
    await sbJson(
      `/rest/v1/video_likes?entry_id=eq.${encodeURIComponent(entryId)}&user_id=eq.${encodeURIComponent(uid)}`,
      { method: 'DELETE' },
      true
    );
    return false;
  }
  await sbJson(
    '/rest/v1/video_likes',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ entry_id: entryId, user_id: uid }),
    },
    true
  );
  return true;
}

export async function castSupabaseVideoVote(entryId: string): Promise<void> {
  if (!auth.currentUser) throw new Error('Please sign in with Google.');
  await sbJson(
    '/rest/v1/video_votes',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ entry_id: entryId, voter_id: auth.currentUser.uid }),
    },
    true
  );
}

export async function postSupabaseVideoComment(
  entryId: string,
  body: string,
  authorName: string,
  authorHandle: string
): Promise<void> {
  if (!auth.currentUser) throw new Error('Please sign in with Google.');
  await sbJson(
    '/rest/v1/video_comments',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        entry_id: entryId,
        author_id: auth.currentUser.uid,
        author_name: authorName,
        author_handle: authorHandle,
        body,
      }),
    },
    true
  );
}

export async function incrementSupabaseVideoShare(entryId: string): Promise<void> {
  await sbJson(
    '/rest/v1/rpc/increment_video_share',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_entry_id: entryId }),
    },
    false
  );
}

export async function reportSupabaseVideo(payload: {
  targetType: 'submission' | 'comment';
  targetId: string;
  targetAuthorId: string;
  reporterName: string;
  reason: string;
  details: string;
}): Promise<void> {
  if (!auth.currentUser) throw new Error('Please sign in with Google.');
  await sbJson(
    '/rest/v1/video_reports',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        target_type: payload.targetType,
        target_id: payload.targetId,
        target_author_id: payload.targetAuthorId,
        reporter_id: auth.currentUser.uid,
        reporter_name: payload.reporterName,
        reason: payload.reason,
        details: payload.details,
        status: 'open',
      }),
    },
    true
  );
}

export async function deleteSupabaseStorageObject(objectPath: string): Promise<void> {
  if (!objectPath || !auth.currentUser) return;
  const authHeaders = await getSupabaseAuthHeaders(true);
  await fetch(`${SUPABASE_URL}/storage/v1/object/${VIDEO_BUCKET}/${objectPath}`, {
    method: 'DELETE',
    headers: authHeaders,
  }).catch(() => {});
}

export async function uploadPosterToSupabase(objectPath: string, jpegBlob: Blob): Promise<string> {
  const authHeaders = await getSupabaseAuthHeaders(true);
  const res = await fetch(`${SUPABASE_URL}/storage/v1/object/${VIDEO_BUCKET}/${objectPath}`, {
    method: 'POST',
    headers: {
      ...authHeaders,
      'Content-Type': 'image/jpeg',
      'x-upsert': 'true',
      'cache-control': '31536000',
    },
    body: jpegBlob,
  });
  if (!res.ok) return '';
  return getPublicStorageUrl(objectPath);
}

// ================== SOCIAL PROFILES, FOLLOWS, BOOKMARKS & NOTIFICATIONS ==================

export async function fetchSupabaseProfiles(): Promise<PublicProfile[]> {
  const rows = await sbJson<UserProfileRow[]>('/rest/v1/user_profiles?order=xp.desc&limit=500');
  return Array.isArray(rows) ? rows.map(rowToProfile) : [];
}

export async function upsertSupabaseProfile(profile: Partial<PublicProfile> & { uid: string }): Promise<void> {
  if (!auth.currentUser || auth.currentUser.uid !== profile.uid) return;
  await sbJson(
    '/rest/v1/user_profiles?on_conflict=uid',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates',
      },
      body: JSON.stringify({
        uid: profile.uid,
        display_name: (profile.displayName || 'Creator').slice(0, 60),
        handle: (profile.handle || `player_${profile.uid.slice(0, 6).toLowerCase()}`).slice(0, 24),
        bio: (profile.bio || 'Ready to dominate CloutQuest challenges.').slice(0, 240),
        favorite_category: profile.favoriteCategory || 'Creativity',
        avatar_url: profile.avatarUrl || '',
        banner_theme: profile.bannerTheme || 'obsidian-purple',
        xp: Math.max(0, Number(profile.xp) || 100),
        weekly_xp: Math.max(0, Number(profile.weeklyXp) || 100),
        level: Math.max(1, Number(profile.level) || 1),
        rank_title: profile.rankTitle || 'Rookie Contender',
        streak_count: Math.max(0, Number(profile.streakCount) || 0),
        longest_streak: Math.max(0, Number(profile.longestStreak) || 0),
        badges: Array.isArray(profile.badges) ? profile.badges : ['founder-member'],
        battle_wins: Math.max(0, Number(profile.battleWins) || 0),
        battle_losses: Math.max(0, Number(profile.battleLosses) || 0),
        is_admin: Boolean(profile.isAdmin),
        updated_at: new Date().toISOString(),
      }),
    },
    true
  );
}

export async function fetchSupabaseFollows(): Promise<FollowEdge[]> {
  const rows = await sbJson<
    { follower_id: string; following_id: string; created_at: string }[]
  >('/rest/v1/user_follows?select=follower_id,following_id,created_at&limit=5000');
  if (!Array.isArray(rows)) return [];
  return rows.map((r) => ({
    followerId: r.follower_id,
    followingId: r.following_id,
    createdAt: r.created_at,
  }));
}

export async function toggleSupabaseFollow(targetUid: string, currentlyFollowing: boolean): Promise<boolean> {
  if (!auth.currentUser) throw new Error('Please sign in with Google.');
  const uid = auth.currentUser.uid;
  if (uid === targetUid) throw new Error('You cannot follow yourself.');
  if (currentlyFollowing) {
    await sbJson(
      `/rest/v1/user_follows?follower_id=eq.${encodeURIComponent(uid)}&following_id=eq.${encodeURIComponent(targetUid)}`,
      { method: 'DELETE' },
      true
    );
    return false;
  }
  await sbJson(
    '/rest/v1/user_follows',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Prefer: 'resolution=ignore-duplicates' },
      body: JSON.stringify({ follower_id: uid, following_id: targetUid }),
    },
    true
  );
  return true;
}

export async function toggleSupabaseBookmark(postId: string, currentlyBookmarked: boolean): Promise<boolean> {
  if (!auth.currentUser) throw new Error('Please sign in with Google.');
  const uid = auth.currentUser.uid;
  if (currentlyBookmarked) {
    await sbJson(
      `/rest/v1/post_bookmarks?user_id=eq.${encodeURIComponent(uid)}&post_id=eq.${encodeURIComponent(postId)}`,
      { method: 'DELETE' },
      true
    );
    return false;
  }
  await sbJson(
    '/rest/v1/post_bookmarks',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Prefer: 'resolution=ignore-duplicates' },
      body: JSON.stringify({ user_id: uid, post_id: postId }),
    },
    true
  );
  return true;
}

export async function fetchMySupabaseNotifications(): Promise<NotificationItem[]> {
  if (!auth.currentUser) return [];
  const uid = encodeURIComponent(auth.currentUser.uid);
  const rows = await sbJson<NotificationRow[]>(
    `/rest/v1/user_notifications?user_id=eq.${uid}&order=created_at.desc&limit=80`,
    {},
    true
  );
  return Array.isArray(rows) ? rows.map(rowToNotification) : [];
}

export async function createSupabaseNotification(payload: {
  userId: string;
  type: 'follow' | 'like' | 'comment' | 'mention' | 'game_invite' | 'vote' | 'battle' | 'team';
  message: string;
  actorName: string;
  actorHandle?: string;
  actorAvatar?: string;
  targetId?: string;
}): Promise<void> {
  if (!auth.currentUser) return;
  if (!payload.userId || payload.userId === auth.currentUser.uid) return;
  await sbJson(
    '/rest/v1/user_notifications',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        user_id: payload.userId,
        actor_id: auth.currentUser.uid,
        actor_name: (payload.actorName || 'Creator').slice(0, 60),
        actor_handle: (payload.actorHandle || '').slice(0, 32),
        actor_avatar: payload.actorAvatar || '',
        type: payload.type,
        message: payload.message.slice(0, 260),
        target_id: payload.targetId || '',
        read: false,
      }),
    },
    true
  ).catch(() => {});
}

export async function markSupabaseNotificationsRead(): Promise<void> {
  if (!auth.currentUser) return;
  const uid = encodeURIComponent(auth.currentUser.uid);
  await sbJson(
    `/rest/v1/user_notifications?user_id=eq.${uid}&read=eq.false`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ read: true }),
    },
    true
  ).catch(() => {});
}
