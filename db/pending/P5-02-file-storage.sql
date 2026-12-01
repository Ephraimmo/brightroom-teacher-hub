-- P5-02: Secure file upload and storage.
--
-- Needs P2-03 .. P5-01 first.
-- Apply through Lovable (see db/pending/README.md). Do not edit drizzle/ by hand.
-- Tested against Postgres (PGlite) by src/test/db-files.test.ts.
--
-- Files live in one PRIVATE storage bucket, "learning-files". Nothing in it is
-- public: every download goes through a signed link that lasts 5 minutes, and
-- the storage policy below decides who may get one.
--
-- Upload in two steps, so the database decides before any bytes are stored:
--   1. begin_file_upload(): staff of the school ask to upload a file with a
--      name, type and size. Only the allowed types (PDF, Word, PowerPoint,
--      Excel, PNG, JPEG, WebP) up to 25 MB pass. The database records a
--      pending upload and picks the storage path: <school>/<upload id>/<name>.
--   2. The app uploads the bytes to exactly that path (the storage policy
--      refuses any other path, anyone else, and overwriting).
--   3. finish_file_upload(): the database checks the stored object exists and
--      that its stored size and type match what was declared, then marks the
--      file ready. The app has already checked the file's first bytes match
--      its type (a PDF really starts with %PDF), which catches renamed files.
--
-- Malware scanning: each file has a scan_status. It starts 'not_scanned'. A
-- scanning service (to be chosen, see docs/plan/10-costs.md) can later set it
-- to 'clean' or 'infected' with the service role. Infected files are never
-- served to anyone. Until a scanner is connected, the type allow-list, size
-- limit, first-bytes check and private bucket are the protection.
--
-- Who can download: staff of the file's school; and learners, only for a file
-- attached to a resource they can see (my_resources() rules from P5-01).
--
-- Error codes the app understands:
--   LBRF1  the file type isn't allowed (HINT 'type')
--   LBRF2  the file is too big or empty (HINT 'size')
--   LBRF3  the file name is invalid (HINT 'name')
--   LBRF4  the upload didn't arrive, or doesn't match what was declared
--   LBRF5  that file can't be attached (not ready, another school, or infected)
--   LBR03  not found (or not yours)

CREATE TYPE public.file_status AS ENUM ('pending', 'ready');
CREATE TYPE public.scan_status AS ENUM ('not_scanned', 'clean', 'infected');

-- 1. The bucket -------------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('learning-files', 'learning-files', false, 26214400, ARRAY[
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'image/png', 'image/jpeg', 'image/webp'
])
ON CONFLICT (id) DO NOTHING;

-- 2. What the app knows about each file -------------------------------------------------------
CREATE TABLE public.file_uploads (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id  uuid NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
  uploaded_by     uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  storage_path    text NOT NULL UNIQUE,
  file_name       text NOT NULL CHECK (char_length(file_name) BETWEEN 1 AND 120),
  mime_type       text NOT NULL,
  size_bytes      bigint NOT NULL CHECK (size_bytes BETWEEN 1 AND 26214400),
  status          public.file_status NOT NULL DEFAULT 'pending',
  scan_status     public.scan_status NOT NULL DEFAULT 'not_scanned',
  scanned_at      timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  finished_at     timestamptz
);
CREATE INDEX file_uploads_school_idx ON public.file_uploads (institution_id, status);

ALTER TABLE public.file_uploads ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.file_uploads FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.file_uploads TO authenticated;
GRANT ALL ON public.file_uploads TO service_role;
CREATE POLICY "Staff read their school's files" ON public.file_uploads FOR SELECT TO authenticated
  USING (public.is_institution_member(institution_id));

ALTER TABLE public.resources ADD COLUMN file_id uuid REFERENCES public.file_uploads(id) ON DELETE SET NULL;

CREATE OR REPLACE FUNCTION public.allowed_file_type(p_mime text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT p_mime IN (
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'image/png', 'image/jpeg', 'image/webp'
  );
$$;

-- 3. Step 1: ask to upload --------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.begin_file_upload(
  p_institution_id uuid,
  p_file_name text,
  p_mime_type text,
  p_size_bytes bigint
)
RETURNS TABLE (id uuid, storage_path text)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_name text := btrim(coalesce(p_file_name, ''));
  v_id uuid := gen_random_uuid();
  v_path text;
BEGIN
  IF NOT public.is_institution_member(p_institution_id) THEN
    RAISE EXCEPTION 'Only this school''s staff can upload' USING ERRCODE = '42501';
  END IF;
  IF NOT public.allowed_file_type(p_mime_type) THEN
    RAISE EXCEPTION 'File type not allowed' USING ERRCODE = 'LBRF1', HINT = 'type';
  END IF;
  IF p_size_bytes IS NULL OR p_size_bytes < 1 OR p_size_bytes > 26214400 THEN
    RAISE EXCEPTION 'File too big or empty' USING ERRCODE = 'LBRF2', HINT = 'size';
  END IF;
  -- Letters, digits, spaces, dots, dashes, underscores and brackets; no folders.
  IF char_length(v_name) NOT BETWEEN 1 AND 120 OR v_name !~ '^[A-Za-z0-9][A-Za-z0-9 ._()-]*$' OR v_name LIKE '%..%' THEN
    RAISE EXCEPTION 'Invalid file name' USING ERRCODE = 'LBRF3', HINT = 'name';
  END IF;
  v_path := p_institution_id::text || '/' || v_id::text || '/' || v_name;
  INSERT INTO public.file_uploads (id, institution_id, uploaded_by, storage_path, file_name, mime_type, size_bytes)
  VALUES (v_id, p_institution_id, auth.uid(), v_path, v_name, p_mime_type, p_size_bytes);
  RETURN QUERY SELECT v_id, v_path;
END;
$$;
REVOKE ALL ON FUNCTION public.begin_file_upload(uuid, text, text, bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.begin_file_upload(uuid, text, text, bigint) TO authenticated;

-- 4. Who may read a stored file ----------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.can_read_file(p_path text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.file_uploads f
    WHERE f.storage_path = p_path AND f.status = 'ready' AND f.scan_status <> 'infected'
      AND (
        public.is_institution_member(f.institution_id)
        OR EXISTS (
          SELECT 1
          FROM public.resources r
          JOIN public.my_subjects() ms ON ms.institution_id = r.institution_id AND ms.code = r.subject_code
          JOIN public.learners l ON l.user_id = auth.uid() AND l.grade_code = r.grade_code
          WHERE r.file_id = f.id AND r.audience = 'learners' AND r.archived_at IS NULL
        )
      )
  );
$$;
REVOKE ALL ON FUNCTION public.can_read_file(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_read_file(text) TO authenticated;

-- Storage rules for the bucket. Uploads only to a pending path you were given;
-- no overwriting (no UPDATE policy); reading as above; deleting only your own
-- pending upload (to clean up a failed attempt).
CREATE POLICY "Upload to a path the database gave you" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'learning-files' AND EXISTS (
      SELECT 1 FROM public.file_uploads f
      WHERE f.storage_path = name AND f.uploaded_by = auth.uid() AND f.status = 'pending'
    )
  );
CREATE POLICY "Read learning files you're allowed to see" ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'learning-files' AND public.can_read_file(name));
CREATE POLICY "Remove your own unfinished upload" ON storage.objects FOR DELETE TO authenticated
  USING (
    bucket_id = 'learning-files' AND EXISTS (
      SELECT 1 FROM public.file_uploads f
      WHERE f.storage_path = name AND f.uploaded_by = auth.uid() AND f.status = 'pending'
    )
  );

-- 5. Step 3: confirm the upload arrived ----------------------------------------------------------
CREATE OR REPLACE FUNCTION public.finish_file_upload(p_upload_id uuid)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_f public.file_uploads%ROWTYPE;
  v_meta jsonb;
BEGIN
  SELECT * INTO v_f FROM public.file_uploads WHERE id = p_upload_id FOR UPDATE;
  IF NOT FOUND OR v_f.uploaded_by IS DISTINCT FROM auth.uid()
     OR NOT public.is_institution_member(v_f.institution_id) THEN
    RAISE EXCEPTION 'Upload not found' USING ERRCODE = 'LBR03';
  END IF;
  IF v_f.status = 'ready' THEN
    RETURN;
  END IF;
  SELECT o.metadata INTO v_meta FROM storage.objects o
  WHERE o.bucket_id = 'learning-files' AND o.name = v_f.storage_path;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'The file did not arrive' USING ERRCODE = 'LBRF4';
  END IF;
  -- Storage records the real size and type it received; they must match.
  IF (v_meta ? 'size' AND (v_meta ->> 'size')::bigint <> v_f.size_bytes)
     OR (v_meta ? 'mimetype' AND v_meta ->> 'mimetype' <> v_f.mime_type) THEN
    RAISE EXCEPTION 'The file does not match what was declared' USING ERRCODE = 'LBRF4';
  END IF;
  UPDATE public.file_uploads SET status = 'ready', finished_at = now() WHERE id = p_upload_id;
  INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id, after)
  VALUES (auth.uid(), 'staff', v_f.institution_id, 'file.upload', 'file', p_upload_id::text,
          jsonb_build_object('type', v_f.mime_type, 'size', v_f.size_bytes));
END;
$$;
REVOKE ALL ON FUNCTION public.finish_file_upload(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.finish_file_upload(uuid) TO authenticated;

-- 6. Attach a ready file to a resource, or take it off -----------------------------------------
CREATE OR REPLACE FUNCTION public.set_resource_file(p_resource_id uuid, p_upload_id uuid)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_r public.resources%ROWTYPE;
  v_f public.file_uploads%ROWTYPE;
  v_admin boolean;
BEGIN
  SELECT * INTO v_r FROM public.resources WHERE id = p_resource_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Resource not found' USING ERRCODE = 'LBR03';
  END IF;
  v_admin := public.is_school_admin(v_r.institution_id);
  IF NOT (v_admin OR (public.is_institution_member(v_r.institution_id) AND v_r.owner_user_id = auth.uid())) THEN
    RAISE EXCEPTION 'Resource not found' USING ERRCODE = 'LBR03';
  END IF;
  IF p_upload_id IS NOT NULL THEN
    SELECT * INTO v_f FROM public.file_uploads WHERE id = p_upload_id;
    IF NOT FOUND OR v_f.status <> 'ready' OR v_f.scan_status = 'infected'
       OR v_f.institution_id <> v_r.institution_id
       OR NOT (v_admin OR v_f.uploaded_by = auth.uid()) THEN
      RAISE EXCEPTION 'That file can''t be attached' USING ERRCODE = 'LBRF5';
    END IF;
  END IF;
  UPDATE public.resources SET file_id = p_upload_id, updated_at = now() WHERE id = p_resource_id;
  INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id, after)
  VALUES (auth.uid(), CASE WHEN v_admin THEN 'school_admin' ELSE 'teacher' END, v_r.institution_id,
          CASE WHEN p_upload_id IS NULL THEN 'resource.file_remove' ELSE 'resource.file_attach' END,
          'resource', p_resource_id::text,
          CASE WHEN p_upload_id IS NULL THEN NULL ELSE jsonb_build_object('file', p_upload_id) END);
END;
$$;
REVOKE ALL ON FUNCTION public.set_resource_file(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_resource_file(uuid, uuid) TO authenticated;

-- 7. The lists now say which file is attached -----------------------------------------------------
DROP FUNCTION public.school_resources(uuid, text, text, text, uuid, boolean);
CREATE OR REPLACE FUNCTION public.school_resources(
  p_institution_id uuid,
  p_query text DEFAULT NULL,
  p_grade text DEFAULT NULL,
  p_subject text DEFAULT NULL,
  p_folder_id uuid DEFAULT NULL,
  p_archived boolean DEFAULT false
)
RETURNS TABLE (
  id uuid, title text, description text, kind public.resource_kind,
  grade_code text, grade_label text, subject_code text, subject_name text, topic text,
  link_url text, audience public.resource_audience, folder_id uuid, folder_name text,
  owner_name text, is_mine boolean, can_edit boolean, archived boolean, updated_at timestamptz,
  file_path text, file_name text, file_type text, file_size bigint, file_blocked boolean
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_admin boolean := public.is_school_admin(p_institution_id);
  v_q text := lower(nullif(btrim(coalesce(p_query, '')), ''));
BEGIN
  IF NOT (v_admin OR public.is_institution_member(p_institution_id)) THEN
    RAISE EXCEPTION 'Only this school''s staff can do this' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT r.id, r.title, r.description, r.kind, r.grade_code, g.label, r.subject_code, s.name, r.topic,
         r.link_url, r.audience, r.folder_id, f.name,
         coalesce(nullif(btrim(p.full_name), ''), 'A colleague'),
         r.owner_user_id = auth.uid(),
         v_admin OR r.owner_user_id = auth.uid(),
         r.archived_at IS NOT NULL, r.updated_at,
         fu.storage_path, fu.file_name, fu.mime_type, fu.size_bytes, fu.scan_status = 'infected'
  FROM public.resources r
  JOIN public.grade_levels g ON g.code = r.grade_code
  JOIN public.subjects s ON s.code = r.subject_code
  LEFT JOIN public.resource_folders f ON f.id = r.folder_id
  LEFT JOIN public.profiles p ON p.id = r.owner_user_id
  LEFT JOIN public.file_uploads fu ON fu.id = r.file_id
  WHERE r.institution_id = p_institution_id
    AND (CASE WHEN coalesce(p_archived, false)
              THEN r.archived_at IS NOT NULL AND (v_admin OR r.owner_user_id = auth.uid())
              ELSE r.archived_at IS NULL END)
    AND (p_grade IS NULL OR r.grade_code = p_grade)
    AND (p_subject IS NULL OR r.subject_code = p_subject)
    AND (p_folder_id IS NULL OR r.folder_id = p_folder_id)
    AND (v_q IS NULL OR position(v_q IN lower(r.title || ' ' || coalesce(r.description, '') || ' ' || coalesce(r.topic, ''))) > 0)
  ORDER BY r.updated_at DESC, r.title
  LIMIT 500;
END;
$$;
REVOKE ALL ON FUNCTION public.school_resources(uuid, text, text, text, uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.school_resources(uuid, text, text, text, uuid, boolean) TO authenticated;

DROP FUNCTION public.my_resources(text);
CREATE OR REPLACE FUNCTION public.my_resources(p_query text DEFAULT NULL)
RETURNS TABLE (
  id uuid, title text, description text, kind public.resource_kind, subject_code text, subject_name text,
  topic text, link_url text, institution_name text, owner_name text, updated_at timestamptz,
  file_path text, file_name text, file_type text, file_size bigint
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT r.id, r.title, r.description, r.kind, ms.code, ms.name, r.topic, r.link_url, ms.institution_name,
         coalesce(nullif(btrim(p.full_name), ''), 'Your teacher'), r.updated_at,
         CASE WHEN fu.scan_status = 'infected' THEN NULL ELSE fu.storage_path END,
         CASE WHEN fu.scan_status = 'infected' THEN NULL ELSE fu.file_name END,
         CASE WHEN fu.scan_status = 'infected' THEN NULL ELSE fu.mime_type END,
         CASE WHEN fu.scan_status = 'infected' THEN NULL ELSE fu.size_bytes END
  FROM public.my_subjects() ms
  JOIN public.learners l ON l.user_id = auth.uid()
  JOIN public.resources r
    ON r.institution_id = ms.institution_id AND r.subject_code = ms.code AND r.grade_code = l.grade_code
  LEFT JOIN public.profiles p ON p.id = r.owner_user_id
  LEFT JOIN public.file_uploads fu ON fu.id = r.file_id AND fu.status = 'ready'
  WHERE r.audience = 'learners' AND r.archived_at IS NULL
    AND (nullif(btrim(coalesce(p_query, '')), '') IS NULL
         OR position(lower(btrim(p_query)) IN lower(r.title || ' ' || coalesce(r.description, '') || ' ' || coalesce(r.topic, ''))) > 0)
  ORDER BY ms.name, r.updated_at DESC, r.title
  LIMIT 500;
$$;
REVOKE ALL ON FUNCTION public.my_resources(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_resources(text) TO authenticated;
