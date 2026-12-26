-- ============================================================================
-- CloutQuest — Supabase Storage + PostgreSQL Setup Script (Idempotent)
-- Uses Firebase Auth Third-Party JWT verification (auth.jwt() ->> 'sub')
-- Supports default Firebase JWTs (which omit a custom "role" claim and run as
-- Postgres role `anon` after Supabase cryptographically verifies the RS256 JWT)
-- Safe to run in Supabase Dashboard -> SQL Editor -> New Query -> Run
-- ============================================================================

-- 1. Create public-read Storage bucket for CloutQuest videos & thumbnails
--    (50 MB max per direct upload on Free Tier; MP4, MOV/HEVC, JPEG, WebP)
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

-- 3. Storage RLS Policies (scoped strictly to each verified Firebase user's UID folder)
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

-- 4. Permanent Video Entries table (Explore / Discovery Feed)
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

-- 6. Anti-Bot Verified Video Votes (1 vote per user, no self-voting, atomic counter)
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

-- 7. Video Comments (public read, verified Firebase user insert, atomic counter)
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

-- 8. Video Content Reports (private to reporter & verified owner admin)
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

-- 9. Atomic Share Counter RPC (callable safely without exposing UPDATE on video_entries)
CREATE OR REPLACE FUNCTION public.increment_video_share(p_entry_id text)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
AS $$
  UPDATE public.video_entries
  SET share_count = share_count + 1
  WHERE id = p_entry_id AND status = 'active';
$$;

-- 10. Explicit Table & Function Grants (Row Level Security strictly enforces verified Firebase JWTs!)
GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.video_entries TO anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.video_likes TO anon, authenticated;
GRANT SELECT, INSERT ON public.video_votes TO anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.video_comments TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.video_reports TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.increment_video_share(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cq_is_firebase_user() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cq_uid() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cq_is_owner() TO anon, authenticated;
