import { auth } from './firebase';
import { CommentItem, Submission } from './types';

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

function rowToSubmission(r: VideoEntryRow): Submission {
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
    mediaType: 'video',
    videoUrl: r.video_url,
    posterDataUrl: r.poster_url || '',
    videoDurationSec: Number(r.duration_sec) || 0,
    videoMimeType: r.mime_type || 'video/mp4',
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

export async function fetchSupabaseVideoEntries(): Promise<Submission[]> {
  const rows = await sbJson<VideoEntryRow[]>(
    '/rest/v1/video_entries?status=eq.active&order=created_at.desc&limit=100'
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
  >('/rest/v1/video_comments?order=created_at.asc&limit=300');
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
}> {
  if (!auth.currentUser) return { likedIds: [], votedIds: [] };
  const uid = encodeURIComponent(auth.currentUser.uid);
  const [likes, votes] = await Promise.all([
    sbJson<{ entry_id: string }[]>(`/rest/v1/video_likes?user_id=eq.${uid}&select=entry_id`, {}, true).catch(() => []),
    sbJson<{ entry_id: string }[]>(`/rest/v1/video_votes?voter_id=eq.${uid}&select=entry_id`, {}, true).catch(() => []),
  ]);
  return {
    likedIds: Array.isArray(likes) ? likes.map((l) => l.entry_id) : [],
    votedIds: Array.isArray(votes) ? votes.map((v) => v.entry_id) : [],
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
