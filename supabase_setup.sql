-- ============================================================================
-- CloutQuest — Full Supabase Storage + Social PostgreSQL Schema (Idempotent)
-- Uses Firebase Auth Third-Party JWT verification (iss/aud/sub)
-- Safe to run multiple times in Supabase Dashboard -> SQL Editor -> New Query
-- ============================================================================

-- 1. Storage bucket for CloutQuest videos & thumbnails (50 MB direct free cap)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'cloutquest-videos',
  'cloutquest-videos',
  true,
  52428800,
  ARRAY['video/mp4', 'video/quicktime', 'image/jpeg', 'image/webp']
)
ON CONFLICT (id) DO UPDATE SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- 2. Cryptographic Firebase JWT helpers (verified by Supabase JWKS before SQL runs)
CREATE OR REPLACE FUNCTION public.cq_is_firebase_user()
RETURNS boolean
LANGUAGE sql
STABLE
AS $$
  SELECT coalesce(auth.jwt() ->> 'iss', '') = 'https://securetoken.google.com/striped-broker-r4flp'
     AND coalesce(auth.jwt() ->> 'aud', '') = 'striped-broker-r4flp'
     AND coalesce(auth.jwt() ->> 'sub', '') <> '';
$$;

CREATE OR REPLACE FUNCTION public.cq_uid()
RETURNS text
LANGUAGE sql
STABLE
AS $$
  SELECT CASE
    WHEN public.cq_is_firebase_user() THEN coalesce(auth.jwt() ->> 'sub', '')
    ELSE ''
  END;
$$;

CREATE OR REPLACE FUNCTION public.cq_is_owner()
RETURNS boolean
LANGUAGE sql
STABLE
AS $$
  SELECT public.cq_is_firebase_user()
     AND lower(coalesce(auth.jwt() ->> 'email', '')) = 'youngaudio2016@gmail.com'
     AND coalesce((auth.jwt() ->> 'email_verified')::boolean, false) = true;
$$;

-- 3. Storage RLS Policies (each user can upload/update/delete strictly inside <uid>/...)
DROP POLICY IF EXISTS "cloutquest_videos_public_read" ON storage.objects;
CREATE POLICY "cloutquest_videos_public_read"
  ON storage.objects FOR SELECT
  TO anon, authenticated
  USING (bucket_id = 'cloutquest-videos');

DROP POLICY IF EXISTS "cloutquest_videos_auth_insert" ON storage.objects;
CREATE POLICY "cloutquest_videos_auth_insert"
  ON storage.objects FOR INSERT
  TO anon, authenticated
  WITH CHECK (
    bucket_id = 'cloutquest-videos'
    AND public.cq_is_firebase_user()
    AND (storage.foldername(name))[1] = public.cq_uid()
  );

DROP POLICY IF EXISTS "cloutquest_videos_auth_update" ON storage.objects;
CREATE POLICY "cloutquest_videos_auth_update"
  ON storage.objects FOR UPDATE
  TO anon, authenticated
  USING (
    bucket_id = 'cloutquest-videos'
    AND public.cq_is_firebase_user()
    AND (storage.foldername(name))[1] = public.cq_uid()
  )
  WITH CHECK (
    bucket_id = 'cloutquest-videos'
    AND public.cq_is_firebase_user()
    AND (storage.foldername(name))[1] = public.cq_uid()
  );

DROP POLICY IF EXISTS "cloutquest_videos_auth_delete" ON storage.objects;
CREATE POLICY "cloutquest_videos_auth_delete"
  ON storage.objects FOR DELETE
  TO anon, authenticated
  USING (
    bucket_id = 'cloutquest-videos'
    AND public.cq_is_firebase_user()
    AND (
      (storage.foldername(name))[1] = public.cq_uid()
      OR public.cq_is_owner()
    )
  );

-- 4. Permanent Video Entries table (Explore / For You / Following Feed)
CREATE TABLE IF NOT EXISTS public.video_entries (
  id text PRIMARY KEY,
  challenge_id text NOT NULL,
  challenge_title text NOT NULL CHECK (char_length(challenge_title) BETWEEN 1 AND 120),
  category text NOT NULL CHECK (category IN (
    'Music', 'Freestyle Rap', 'Comedy', 'Fashion', 'Dancing',
    'Gaming', 'Photography', 'Art', 'Creativity'
  )),
  author_id text NOT NULL,
  author_name text NOT NULL CHECK (char_length(author_name) BETWEEN 1 AND 60),
  author_handle text NOT NULL CHECK (char_length(author_handle) BETWEEN 1 AND 32),
  author_avatar text DEFAULT '',
  caption text NOT NULL CHECK (char_length(caption) BETWEEN 2 AND 280),
  video_url text NOT NULL CHECK (video_url LIKE 'https://%'),
  storage_path text NOT NULL,
  poster_url text DEFAULT '',
  mime_type text NOT NULL DEFAULT 'video/mp4' CHECK (mime_type IN ('video/mp4', 'video/quicktime')),
  duration_sec numeric NOT NULL CHECK (duration_sec >= 5 AND duration_sec <= 180.5),
  original_bytes bigint DEFAULT 0 CHECK (original_bytes >= 0),
  compressed_bytes bigint DEFAULT 0 CHECK (compressed_bytes >= 0),
  team_id text DEFAULT '',
  like_count integer NOT NULL DEFAULT 0 CHECK (like_count >= 0),
  vote_count integer NOT NULL DEFAULT 0 CHECK (vote_count >= 0),
  comment_count integer NOT NULL DEFAULT 0 CHECK (comment_count >= 0),
  share_count integer NOT NULL DEFAULT 0 CHECK (share_count >= 0),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'hidden')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_video_entries_status_created
  ON public.video_entries (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_video_entries_author
  ON public.video_entries (author_id, created_at DESC);

ALTER TABLE public.video_entries ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "video_entries_read" ON public.video_entries;
CREATE POLICY "video_entries_read"
  ON public.video_entries FOR SELECT
  TO anon, authenticated
  USING (status = 'active' OR author_id = public.cq_uid() OR public.cq_is_owner());

DROP POLICY IF EXISTS "video_entries_insert" ON public.video_entries;
CREATE POLICY "video_entries_insert"
  ON public.video_entries FOR INSERT
  TO anon, authenticated
  WITH CHECK (
    public.cq_is_firebase_user()
    AND author_id = public.cq_uid()
    AND status = 'active'
    AND like_count = 0
    AND vote_count = 0
    AND comment_count = 0
    AND share_count = 0
  );

DROP POLICY IF EXISTS "video_entries_owner_moderate" ON public.video_entries;
CREATE POLICY "video_entries_owner_moderate"
  ON public.video_entries FOR UPDATE
  TO anon, authenticated
  USING (public.cq_is_owner())
  WITH CHECK (public.cq_is_owner());

DROP POLICY IF EXISTS "video_entries_delete" ON public.video_entries;
CREATE POLICY "video_entries_delete"
  ON public.video_entries FOR DELETE
  TO anon, authenticated
  USING (
    public.cq_is_firebase_user()
    AND (author_id = public.cq_uid() OR public.cq_is_owner())
  );

-- Safe Author-Only Caption Edit RPC (prevents tampering with like/vote/status counters)
CREATE OR REPLACE FUNCTION public.update_video_caption(p_entry_id text, p_caption text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_clean text;
  v_updated integer;
BEGIN
  IF NOT public.cq_is_firebase_user() THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  v_clean := btrim(coalesce(p_caption, ''));
  IF char_length(v_clean) < 2 OR char_length(v_clean) > 280 THEN
    RAISE EXCEPTION 'Caption must be between 2 and 280 characters';
  END IF;
  UPDATE public.video_entries
  SET caption = v_clean
  WHERE id = p_entry_id
    AND (author_id = public.cq_uid() OR public.cq_is_owner());
  GET DIAGNOSTICS v_updated = ROW_COUNT;
  IF v_updated = 0 THEN
    RAISE EXCEPTION 'Not authorized or post not found';
  END IF;
  RETURN v_clean;
END;
$$;

-- 5. Video Likes (1 like per user per video + atomic counter trigger)
CREATE TABLE IF NOT EXISTS public.video_likes (
  entry_id text NOT NULL REFERENCES public.video_entries(id) ON DELETE CASCADE,
  user_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (entry_id, user_id)
);

ALTER TABLE public.video_likes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "video_likes_read_own" ON public.video_likes;
CREATE POLICY "video_likes_read_own"
  ON public.video_likes FOR SELECT
  TO anon, authenticated
  USING (public.cq_is_firebase_user() AND (user_id = public.cq_uid() OR public.cq_is_owner()));

DROP POLICY IF EXISTS "video_likes_insert_own" ON public.video_likes;
CREATE POLICY "video_likes_insert_own"
  ON public.video_likes FOR INSERT
  TO anon, authenticated
  WITH CHECK (public.cq_is_firebase_user() AND user_id = public.cq_uid());

DROP POLICY IF EXISTS "video_likes_delete_own" ON public.video_likes;
CREATE POLICY "video_likes_delete_own"
  ON public.video_likes FOR DELETE
  TO anon, authenticated
  USING (public.cq_is_firebase_user() AND user_id = public.cq_uid());

CREATE OR REPLACE FUNCTION public.cq_sync_video_likes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    UPDATE public.video_entries SET like_count = like_count + 1 WHERE id = NEW.entry_id;
    RETURN NEW;
  ELSIF TG_OP = 'DELETE' THEN
    UPDATE public.video_entries SET like_count = GREATEST(0, like_count - 1) WHERE id = OLD.entry_id;
    RETURN OLD;
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_video_likes_sync ON public.video_likes;
CREATE TRIGGER trg_video_likes_sync
  AFTER INSERT OR DELETE ON public.video_likes
  FOR EACH ROW EXECUTE FUNCTION public.cq_sync_video_likes();

-- 6. Anti-Bot Verified Video Votes
CREATE TABLE IF NOT EXISTS public.video_votes (
  entry_id text NOT NULL REFERENCES public.video_entries(id) ON DELETE CASCADE,
  voter_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (entry_id, voter_id)
);

ALTER TABLE public.video_votes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "video_votes_read_own" ON public.video_votes;
CREATE POLICY "video_votes_read_own"
  ON public.video_votes FOR SELECT
  TO anon, authenticated
  USING (public.cq_is_firebase_user() AND (voter_id = public.cq_uid() OR public.cq_is_owner()));

DROP POLICY IF EXISTS "video_votes_insert_verified" ON public.video_votes;
CREATE POLICY "video_votes_insert_verified"
  ON public.video_votes FOR INSERT
  TO anon, authenticated
  WITH CHECK (
    public.cq_is_firebase_user()
    AND voter_id = public.cq_uid()
    AND EXISTS (
      SELECT 1 FROM public.video_entries e
      WHERE e.id = entry_id AND e.status = 'active' AND e.author_id <> public.cq_uid()
    )
  );

CREATE OR REPLACE FUNCTION public.cq_sync_video_votes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  UPDATE public.video_entries SET vote_count = vote_count + 1 WHERE id = NEW.entry_id;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_video_votes_sync ON public.video_votes;
CREATE TRIGGER trg_video_votes_sync
  AFTER INSERT ON public.video_votes
  FOR EACH ROW EXECUTE FUNCTION public.cq_sync_video_votes();

-- 7. Video Comments
CREATE TABLE IF NOT EXISTS public.video_comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entry_id text NOT NULL REFERENCES public.video_entries(id) ON DELETE CASCADE,
  author_id text NOT NULL,
  author_name text NOT NULL CHECK (char_length(author_name) BETWEEN 1 AND 60),
  author_handle text NOT NULL CHECK (char_length(author_handle) BETWEEN 1 AND 32),
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 300),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_video_comments_entry
  ON public.video_comments (entry_id, created_at ASC);

ALTER TABLE public.video_comments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "video_comments_public_read" ON public.video_comments;
CREATE POLICY "video_comments_public_read"
  ON public.video_comments FOR SELECT
  TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS "video_comments_auth_insert" ON public.video_comments;
CREATE POLICY "video_comments_auth_insert"
  ON public.video_comments FOR INSERT
  TO anon, authenticated
  WITH CHECK (public.cq_is_firebase_user() AND author_id = public.cq_uid());

DROP POLICY IF EXISTS "video_comments_delete" ON public.video_comments;
CREATE POLICY "video_comments_delete"
  ON public.video_comments FOR DELETE
  TO anon, authenticated
  USING (public.cq_is_firebase_user() AND (author_id = public.cq_uid() OR public.cq_is_owner()));

CREATE OR REPLACE FUNCTION public.cq_sync_video_comments()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    UPDATE public.video_entries SET comment_count = comment_count + 1 WHERE id = NEW.entry_id;
    RETURN NEW;
  ELSIF TG_OP = 'DELETE' THEN
    UPDATE public.video_entries SET comment_count = GREATEST(0, comment_count - 1) WHERE id = OLD.entry_id;
    RETURN OLD;
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_video_comments_sync ON public.video_comments;
CREATE TRIGGER trg_video_comments_sync
  AFTER INSERT OR DELETE ON public.video_comments
  FOR EACH ROW EXECUTE FUNCTION public.cq_sync_video_comments();

-- 8. Video Content Reports
CREATE TABLE IF NOT EXISTS public.video_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  target_type text NOT NULL CHECK (target_type IN ('submission', 'comment')),
  target_id text NOT NULL,
  target_author_id text DEFAULT '',
  reporter_id text NOT NULL,
  reporter_name text NOT NULL CHECK (char_length(reporter_name) BETWEEN 1 AND 60),
  reason text NOT NULL CHECK (char_length(reason) BETWEEN 3 AND 80),
  details text DEFAULT '' CHECK (char_length(details) <= 300),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved_removed', 'dismissed')),
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.video_reports ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "video_reports_read" ON public.video_reports;
CREATE POLICY "video_reports_read"
  ON public.video_reports FOR SELECT
  TO anon, authenticated
  USING (public.cq_is_firebase_user() AND (reporter_id = public.cq_uid() OR public.cq_is_owner()));

DROP POLICY IF EXISTS "video_reports_insert" ON public.video_reports;
CREATE POLICY "video_reports_insert"
  ON public.video_reports FOR INSERT
  TO anon, authenticated
  WITH CHECK (public.cq_is_firebase_user() AND reporter_id = public.cq_uid() AND status = 'open');

DROP POLICY IF EXISTS "video_reports_owner_update" ON public.video_reports;
CREATE POLICY "video_reports_owner_update"
  ON public.video_reports FOR UPDATE
  TO anon, authenticated
  USING (public.cq_is_owner())
  WITH CHECK (public.cq_is_owner());

-- 9. Atomic Share Counter RPC
CREATE OR REPLACE FUNCTION public.increment_video_share(p_entry_id text)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
AS $$
  UPDATE public.video_entries
  SET share_count = share_count + 1
  WHERE id = p_entry_id AND status = 'active';
$$;

-- 10. Searchable Social User Profiles (synced with CloutQuest Google Accounts)
CREATE TABLE IF NOT EXISTS public.user_profiles (
  uid text PRIMARY KEY,
  display_name text NOT NULL CHECK (char_length(display_name) BETWEEN 1 AND 60),
  handle text NOT NULL CHECK (char_length(handle) BETWEEN 3 AND 24),
  bio text NOT NULL DEFAULT 'Ready to dominate CloutQuest challenges.' CHECK (char_length(bio) <= 240),
  favorite_category text NOT NULL DEFAULT 'Creativity',
  avatar_url text NOT NULL DEFAULT '',
  banner_theme text NOT NULL DEFAULT 'obsidian-purple',
  xp integer NOT NULL DEFAULT 100 CHECK (xp >= 0),
  weekly_xp integer NOT NULL DEFAULT 100 CHECK (weekly_xp >= 0),
  level integer NOT NULL DEFAULT 2 CHECK (level >= 1),
  rank_title text NOT NULL DEFAULT 'Rookie Contender',
  streak_count integer NOT NULL DEFAULT 0 CHECK (streak_count >= 0),
  longest_streak integer NOT NULL DEFAULT 0 CHECK (longest_streak >= 0),
  badges text[] NOT NULL DEFAULT ARRAY['founder-member'],
  battle_wins integer NOT NULL DEFAULT 0 CHECK (battle_wins >= 0),
  battle_losses integer NOT NULL DEFAULT 0 CHECK (battle_losses >= 0),
  is_admin boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_user_profiles_handle ON public.user_profiles (lower(handle));
CREATE INDEX IF NOT EXISTS idx_user_profiles_name ON public.user_profiles (lower(display_name));

ALTER TABLE public.user_profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "user_profiles_public_read" ON public.user_profiles;
CREATE POLICY "user_profiles_public_read"
  ON public.user_profiles FOR SELECT
  TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS "user_profiles_upsert_own" ON public.user_profiles;
CREATE POLICY "user_profiles_upsert_own"
  ON public.user_profiles FOR INSERT
  TO anon, authenticated
  WITH CHECK (public.cq_is_firebase_user() AND uid = public.cq_uid());

DROP POLICY IF EXISTS "user_profiles_update_own" ON public.user_profiles;
CREATE POLICY "user_profiles_update_own"
  ON public.user_profiles FOR UPDATE
  TO anon, authenticated
  USING (public.cq_is_firebase_user() AND uid = public.cq_uid())
  WITH CHECK (public.cq_is_firebase_user() AND uid = public.cq_uid());

-- 11. Permanent Following System (Instagram / TikTok Social Graph)
CREATE TABLE IF NOT EXISTS public.user_follows (
  follower_id text NOT NULL,
  following_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (follower_id, following_id),
  CHECK (follower_id <> following_id)
);

CREATE INDEX IF NOT EXISTS idx_user_follows_follower ON public.user_follows (follower_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_user_follows_following ON public.user_follows (following_id, created_at DESC);

ALTER TABLE public.user_follows ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "user_follows_public_read" ON public.user_follows;
CREATE POLICY "user_follows_public_read"
  ON public.user_follows FOR SELECT
  TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS "user_follows_insert_own" ON public.user_follows;
CREATE POLICY "user_follows_insert_own"
  ON public.user_follows FOR INSERT
  TO anon, authenticated
  WITH CHECK (
    public.cq_is_firebase_user()
    AND follower_id = public.cq_uid()
    AND follower_id <> following_id
  );

DROP POLICY IF EXISTS "user_follows_delete_own" ON public.user_follows;
CREATE POLICY "user_follows_delete_own"
  ON public.user_follows FOR DELETE
  TO anon, authenticated
  USING (public.cq_is_firebase_user() AND follower_id = public.cq_uid());

-- 12. Persistent Bookmarks (Supports both Pictures and Videos)
CREATE TABLE IF NOT EXISTS public.post_bookmarks (
  user_id text NOT NULL,
  post_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, post_id)
);

CREATE INDEX IF NOT EXISTS idx_post_bookmarks_user ON public.post_bookmarks (user_id, created_at DESC);

ALTER TABLE public.post_bookmarks ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "post_bookmarks_read_own" ON public.post_bookmarks;
CREATE POLICY "post_bookmarks_read_own"
  ON public.post_bookmarks FOR SELECT
  TO anon, authenticated
  USING (public.cq_is_firebase_user() AND user_id = public.cq_uid());

DROP POLICY IF EXISTS "post_bookmarks_insert_own" ON public.post_bookmarks;
CREATE POLICY "post_bookmarks_insert_own"
  ON public.post_bookmarks FOR INSERT
  TO anon, authenticated
  WITH CHECK (public.cq_is_firebase_user() AND user_id = public.cq_uid());

DROP POLICY IF EXISTS "post_bookmarks_delete_own" ON public.post_bookmarks;
CREATE POLICY "post_bookmarks_delete_own"
  ON public.post_bookmarks FOR DELETE
  TO anon, authenticated
  USING (public.cq_is_firebase_user() AND user_id = public.cq_uid());

-- 13. Real-Time Social & Game Notifications (Followers, Likes, Comments, Mentions, Game Invites)
CREATE TABLE IF NOT EXISTS public.user_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id text NOT NULL,
  actor_id text NOT NULL,
  actor_name text NOT NULL CHECK (char_length(actor_name) BETWEEN 1 AND 60),
  actor_handle text NOT NULL DEFAULT '',
  actor_avatar text NOT NULL DEFAULT '',
  type text NOT NULL CHECK (type IN (
    'follow', 'like', 'comment', 'mention', 'game_invite',
    'vote', 'battle', 'team', 'streak', 'welcome', 'admin'
  )),
  message text NOT NULL CHECK (char_length(message) BETWEEN 1 AND 260),
  target_id text NOT NULL DEFAULT '',
  read boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_user_notifications_user
  ON public.user_notifications (user_id, created_at DESC);

ALTER TABLE public.user_notifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "user_notifications_read_own" ON public.user_notifications;
CREATE POLICY "user_notifications_read_own"
  ON public.user_notifications FOR SELECT
  TO anon, authenticated
  USING (public.cq_is_firebase_user() AND user_id = public.cq_uid());

DROP POLICY IF EXISTS "user_notifications_insert_actor" ON public.user_notifications;
CREATE POLICY "user_notifications_insert_actor"
  ON public.user_notifications FOR INSERT
  TO anon, authenticated
  WITH CHECK (
    public.cq_is_firebase_user()
    AND actor_id = public.cq_uid()
    AND user_id <> public.cq_uid()
    AND read = false
  );

DROP POLICY IF EXISTS "user_notifications_update_own" ON public.user_notifications;
CREATE POLICY "user_notifications_update_own"
  ON public.user_notifications FOR UPDATE
  TO anon, authenticated
  USING (public.cq_is_firebase_user() AND user_id = public.cq_uid())
  WITH CHECK (public.cq_is_firebase_user() AND user_id = public.cq_uid());

DROP POLICY IF EXISTS "user_notifications_delete_own" ON public.user_notifications;
CREATE POLICY "user_notifications_delete_own"
  ON public.user_notifications FOR DELETE
  TO anon, authenticated
  USING (public.cq_is_firebase_user() AND user_id = public.cq_uid());

-- 14. Explicit Grants (Row Level Security enforces verified Firebase JWTs on every write!)
GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.video_entries TO anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.video_likes TO anon, authenticated;
GRANT SELECT, INSERT ON public.video_votes TO anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.video_comments TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.video_reports TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.user_profiles TO anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.user_follows TO anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.post_bookmarks TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.user_notifications TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.increment_video_share(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_video_caption(text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cq_is_firebase_user() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cq_uid() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cq_is_owner() TO anon, authenticated;
