-- P7-02: Student assignment submission.
--
-- Needs P2-03 .. P7-01 first.
-- Apply through Lovable (see db/pending/README.md). Do not edit drizzle/ by hand.
-- Not yet covered by automated tests.
--
-- A learner answers a released assignment with text, files or photos. The
-- answer is saved as a draft as they type. Submitting records a numbered
-- version with its time and whether it was late. They may submit again
-- until the due time, or when the teacher returns it (P7-03). Nothing a
-- learner submitted is overwritten or deleted.
--
-- Submission files are private: the learner who uploaded them, and, once
-- submitted, the teachers of that subject for the learner's class and the
-- school's admins. Other staff and other learners can't open them.
--
-- Error codes the app understands:
--   LBRS1  there's nothing to submit (or the text is too long)
--   LBRS2  a file can't be used
--   LBRS3  this can't be changed now (past due, or already marked)
--   LBR03  not found (or not set for you)

CREATE TYPE public.submission_status AS ENUM ('draft', 'submitted', 'returned', 'marked');

CREATE TABLE public.submissions (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assignment_id   uuid NOT NULL REFERENCES public.assignments(id) ON DELETE CASCADE,
  learner_id      uuid NOT NULL REFERENCES public.learners(id) ON DELETE CASCADE,
  class_id        uuid NOT NULL REFERENCES public.classes(id),
  status          public.submission_status NOT NULL DEFAULT 'draft',
  version         integer NOT NULL DEFAULT 0,
  draft_text      text NOT NULL DEFAULT '' CHECK (char_length(draft_text) <= 20000),
  draft_file_ids  uuid[] NOT NULL DEFAULT ARRAY[]::uuid[],
  submitted_at    timestamptz,
  is_late         boolean NOT NULL DEFAULT false,
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (assignment_id, learner_id)
);
CREATE INDEX submissions_learner_idx ON public.submissions (learner_id);

CREATE TABLE public.submission_versions (
  submission_id  uuid NOT NULL REFERENCES public.submissions(id) ON DELETE CASCADE,
  version        integer NOT NULL CHECK (version >= 1),
  body           text NOT NULL,
  file_ids       uuid[] NOT NULL,
  submitted_at   timestamptz NOT NULL DEFAULT now(),
  is_late        boolean NOT NULL,
  PRIMARY KEY (submission_id, version)
);

ALTER TABLE public.submissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.submission_versions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.submissions, public.submission_versions FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.submissions, public.submission_versions TO service_role;

-- A learner's upload belongs to one assignment and isn't an ordinary school file.
ALTER TABLE public.file_uploads ADD COLUMN assignment_id uuid REFERENCES public.assignments(id) ON DELETE CASCADE;

-- The signed-in learner this assignment has reached, or null.
CREATE OR REPLACE FUNCTION public.submitting_learner(p_assignment_id uuid)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT l.id FROM public.learners l
  WHERE l.user_id = auth.uid() AND public.is_account_active(auth.uid())
    AND public.assignment_visible_to_learner(p_assignment_id, l.id);
$$;
REVOKE ALL ON FUNCTION public.submitting_learner(uuid) FROM PUBLIC, anon, authenticated;

-- May this learner still change their answer?
CREATE OR REPLACE FUNCTION public.submission_open(p_status public.submission_status, p_due timestamptz)
RETURNS boolean
LANGUAGE sql
STABLE
AS $$
  SELECT CASE
    WHEN p_status IS NULL OR p_status = 'draft' THEN true      -- not handed in yet (may be late)
    WHEN p_status = 'returned' THEN true                       -- sent back for correction
    WHEN p_status = 'submitted' THEN now() <= p_due            -- may resubmit until the due time
    ELSE false                                                 -- marked
  END;
$$;

-- 1. Uploading ---------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.begin_submission_upload(
  p_assignment_id uuid, p_file_name text, p_mime_type text, p_size_bytes bigint
)
RETURNS TABLE (id uuid, storage_path text)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_learner uuid := public.submitting_learner(p_assignment_id);
  v_school uuid;
  v_name text := btrim(coalesce(p_file_name, ''));
  v_id uuid := gen_random_uuid();
  v_path text;
BEGIN
  IF v_learner IS NULL THEN
    RAISE EXCEPTION 'Assignment not found' USING ERRCODE = 'LBR03';
  END IF;
  IF NOT public.allowed_file_type(p_mime_type) THEN
    RAISE EXCEPTION 'File type not allowed' USING ERRCODE = 'LBRF1', HINT = 'type';
  END IF;
  IF p_size_bytes IS NULL OR p_size_bytes < 1 OR p_size_bytes > 26214400 THEN
    RAISE EXCEPTION 'File too big or empty' USING ERRCODE = 'LBRF2', HINT = 'size';
  END IF;
  IF char_length(v_name) NOT BETWEEN 1 AND 120 OR v_name !~ '^[A-Za-z0-9][A-Za-z0-9 ._()-]*$' OR v_name LIKE '%..%' THEN
    RAISE EXCEPTION 'Invalid file name' USING ERRCODE = 'LBRF3', HINT = 'name';
  END IF;
  -- Stops one account filling storage.
  IF (SELECT count(*) FROM public.file_uploads f WHERE f.uploaded_by = auth.uid() AND f.assignment_id = p_assignment_id) >= 40 THEN
    RAISE EXCEPTION 'Too many files for this assignment' USING ERRCODE = 'LBRS2';
  END IF;
  SELECT a.institution_id INTO v_school FROM public.assignments a WHERE a.id = p_assignment_id;
  v_path := v_school::text || '/' || v_id::text || '/' || v_name;
  INSERT INTO public.file_uploads (id, institution_id, uploaded_by, storage_path, file_name, mime_type, size_bytes, assignment_id)
  VALUES (v_id, v_school, auth.uid(), v_path, v_name, p_mime_type, p_size_bytes, p_assignment_id);
  RETURN QUERY SELECT v_id, v_path;
END;
$$;
REVOKE ALL ON FUNCTION public.begin_submission_upload(uuid, text, text, bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.begin_submission_upload(uuid, text, text, bigint) TO authenticated;

CREATE OR REPLACE FUNCTION public.finish_submission_upload(p_upload_id uuid)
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
  IF NOT FOUND OR v_f.uploaded_by IS DISTINCT FROM auth.uid() OR v_f.assignment_id IS NULL
     OR public.submitting_learner(v_f.assignment_id) IS NULL THEN
    RAISE EXCEPTION 'Upload not found' USING ERRCODE = 'LBR03';
  END IF;
  IF v_f.status = 'ready' THEN RETURN; END IF;
  SELECT o.metadata INTO v_meta FROM storage.objects o
  WHERE o.bucket_id = 'learning-files' AND o.name = v_f.storage_path;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'The file did not arrive' USING ERRCODE = 'LBRF4';
  END IF;
  IF (v_meta ? 'size' AND (v_meta ->> 'size')::bigint <> v_f.size_bytes)
     OR (v_meta ? 'mimetype' AND v_meta ->> 'mimetype' <> v_f.mime_type) THEN
    RAISE EXCEPTION 'The file does not match what was declared' USING ERRCODE = 'LBRF4';
  END IF;
  UPDATE public.file_uploads SET status = 'ready', finished_at = now() WHERE id = p_upload_id;
  INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id, after)
  VALUES (auth.uid(), 'learner', v_f.institution_id, 'file.upload', 'file', p_upload_id::text,
          jsonb_build_object('type', v_f.mime_type, 'size', v_f.size_bytes));
END;
$$;
REVOKE ALL ON FUNCTION public.finish_submission_upload(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.finish_submission_upload(uuid) TO authenticated;

-- 2. Draft and submit --------------------------------------------------------------------------
-- Creates the learner's submission row if needed, after all checks, and saves the draft.
CREATE OR REPLACE FUNCTION public.save_submission_draft(p_assignment_id uuid, p_text text, p_file_ids uuid[])
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_learner uuid := public.submitting_learner(p_assignment_id);
  v_a public.assignments%ROWTYPE;
  v_s public.submissions%ROWTYPE;
  v_files uuid[] := ARRAY(SELECT DISTINCT unnest(coalesce(p_file_ids, ARRAY[]::uuid[])));
  v_class uuid;
BEGIN
  IF v_learner IS NULL THEN
    RAISE EXCEPTION 'Assignment not found' USING ERRCODE = 'LBR03';
  END IF;
  IF char_length(coalesce(p_text, '')) > 20000 THEN
    RAISE EXCEPTION 'Too long' USING ERRCODE = 'LBRS1', HINT = 'text';
  END IF;
  IF cardinality(v_files) > 10 OR EXISTS (
    SELECT 1 FROM unnest(v_files) x
    WHERE NOT EXISTS (
      SELECT 1 FROM public.file_uploads f
      WHERE f.id = x AND f.uploaded_by = auth.uid() AND f.assignment_id = p_assignment_id
        AND f.status = 'ready' AND f.scan_status <> 'infected')
  ) THEN
    RAISE EXCEPTION 'A file cannot be used' USING ERRCODE = 'LBRS2';
  END IF;
  SELECT * INTO v_a FROM public.assignments WHERE id = p_assignment_id;
  SELECT * INTO v_s FROM public.submissions
  WHERE assignment_id = p_assignment_id AND learner_id = v_learner FOR UPDATE;
  IF NOT public.submission_open(v_s.status, v_a.due_at) THEN
    RAISE EXCEPTION 'This can no longer be changed' USING ERRCODE = 'LBRS3';
  END IF;
  IF v_s.id IS NULL THEN
    SELECT t.class_id INTO v_class
    FROM public.assignment_targets t
    JOIN public.class_memberships cm ON cm.class_id = t.class_id AND cm.learner_id = v_learner AND cm.ended_on IS NULL
    WHERE t.assignment_id = p_assignment_id
    LIMIT 1;
    INSERT INTO public.submissions (assignment_id, learner_id, class_id, draft_text, draft_file_ids)
    VALUES (p_assignment_id, v_learner, v_class, coalesce(p_text, ''), v_files)
    RETURNING id INTO v_s.id;
  ELSE
    UPDATE public.submissions SET draft_text = coalesce(p_text, ''), draft_file_ids = v_files, updated_at = now()
    WHERE id = v_s.id;
  END IF;
  RETURN v_s.id;
END;
$$;
REVOKE ALL ON FUNCTION public.save_submission_draft(uuid, text, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_submission_draft(uuid, text, uuid[]) TO authenticated;

CREATE OR REPLACE FUNCTION public.submit_assignment(p_assignment_id uuid, p_text text, p_file_ids uuid[])
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id uuid;
  v_s public.submissions%ROWTYPE;
  v_a public.assignments%ROWTYPE;
  v_late boolean;
BEGIN
  IF btrim(coalesce(p_text, '')) = '' AND cardinality(coalesce(p_file_ids, ARRAY[]::uuid[])) = 0 THEN
    RAISE EXCEPTION 'Nothing to submit' USING ERRCODE = 'LBRS1';
  END IF;
  v_id := public.save_submission_draft(p_assignment_id, p_text, p_file_ids);  -- runs every check
  SELECT * INTO v_s FROM public.submissions WHERE id = v_id;
  SELECT * INTO v_a FROM public.assignments WHERE id = p_assignment_id;
  v_late := now() > v_a.due_at;
  INSERT INTO public.submission_versions (submission_id, version, body, file_ids, is_late)
  VALUES (v_id, v_s.version + 1, v_s.draft_text, v_s.draft_file_ids, v_late);
  UPDATE public.submissions SET status = 'submitted', version = v_s.version + 1, submitted_at = now(),
    is_late = v_late, updated_at = now()
  WHERE id = v_id;
  INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id, after)
  VALUES (auth.uid(), 'learner', v_a.institution_id, 'submission.submit', 'submission', v_id::text,
          jsonb_build_object('version', v_s.version + 1, 'late', v_late));
  RETURN v_s.version + 1;
END;
$$;
REVOKE ALL ON FUNCTION public.submit_assignment(uuid, text, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_assignment(uuid, text, uuid[]) TO authenticated;

-- Files named by id, as JSON.
CREATE OR REPLACE FUNCTION public.files_json(p_ids uuid[])
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'id', f.id, 'path', f.storage_path, 'name', f.file_name, 'type', f.mime_type, 'size', f.size_bytes,
           'blocked', f.scan_status = 'infected') ORDER BY f.file_name), '[]'::jsonb)
  FROM public.file_uploads f WHERE f.id = ANY (p_ids);
$$;
REVOKE ALL ON FUNCTION public.files_json(uuid[]) FROM PUBLIC, anon, authenticated;

-- 3. The learner's own submissions ----------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.my_submissions()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'assignment_id', s.assignment_id, 'status', s.status, 'version', s.version,
    'submitted_at', s.submitted_at, 'late', s.is_late, 'open', public.submission_open(s.status, a.due_at),
    'draft_text', s.draft_text, 'draft_files', public.files_json(s.draft_file_ids),
    'versions', coalesce((
      SELECT jsonb_agg(jsonb_build_object('version', v.version, 'submitted_at', v.submitted_at, 'late', v.is_late,
                                          'text', v.body, 'files', public.files_json(v.file_ids)) ORDER BY v.version DESC)
      FROM public.submission_versions v WHERE v.submission_id = s.id), '[]'::jsonb)
  )), '[]'::jsonb)
  FROM public.submissions s
  JOIN public.assignments a ON a.id = s.assignment_id
  JOIN public.learners l ON l.id = s.learner_id
  WHERE l.user_id = auth.uid() AND public.is_account_active(auth.uid());
$$;
REVOKE ALL ON FUNCTION public.my_submissions() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_submissions() TO authenticated;

-- 4. Who may open files ----------------------------------------------------------------------------
-- A submitted file: teachers of that subject for the learner's class, and school admins.
CREATE OR REPLACE FUNCTION public.can_read_submitted_file(p_file_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.submission_versions v
    JOIN public.submissions s ON s.id = v.submission_id
    JOIN public.assignments a ON a.id = s.assignment_id
    WHERE p_file_id = ANY (v.file_ids)
      AND (public.teaches_class_subject(s.class_id, a.subject_code) OR public.is_school_admin(a.institution_id))
  );
$$;
REVOKE ALL ON FUNCTION public.can_read_submitted_file(uuid) FROM PUBLIC, anon, authenticated;

-- Keeps P7-01's branches; ordinary school files exclude learners' submissions.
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
        (f.assignment_id IS NULL AND public.is_institution_member(f.institution_id))
        OR EXISTS (
          SELECT 1 FROM public.resources r
          WHERE r.file_id = f.id AND public.learner_can_see_resource(r.id)
        )
        OR EXISTS (
          SELECT 1
          FROM public.assignment_files af
          JOIN public.learners l ON public.assignment_visible_to_learner(af.assignment_id, l.id)
          WHERE af.file_id = f.id AND public.is_account_active(auth.uid())
            AND (l.user_id = auth.uid() OR public.is_linked_parent(l.id))
        )
        OR (f.assignment_id IS NOT NULL AND (
              (f.uploaded_by = auth.uid() AND public.is_account_active(auth.uid()))
              OR public.can_read_submitted_file(f.id)))
      )
  );
$$;

-- The same rule for reading the upload records themselves.
DROP POLICY "Staff read their school's files" ON public.file_uploads;
CREATE POLICY "Staff read their school's files" ON public.file_uploads FOR SELECT TO authenticated
  USING (assignment_id IS NULL AND public.is_institution_member(institution_id));
