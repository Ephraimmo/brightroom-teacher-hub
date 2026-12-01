-- P5-05: Question paper import workspace.
--
-- Needs P2-03 .. P5-04 first.
-- Apply through Lovable (see db/pending/README.md). Do not edit drizzle/ by hand.
--
-- A question paper is a workspace built around the original document a teacher
-- uploads: one PDF, one Word file, or several pictures of its pages in order.
-- The originals are never changed or replaced: there is no function that
-- changes a paper's files, uploaded files can't be overwritten (P5-02), and
-- the database refuses to delete a file a paper uses. Later tasks (extraction
-- P5-06, annotations P5-07) work alongside the originals.
--
-- Who can use it: staff of the school only. Learners and parents never see the
-- workspace (a paper may be for a coming test). School admins can create any
-- paper for what the school offers; teachers for a grade and subject they teach.
--
-- Error codes the app understands:
--   LBRQ1  a paper detail is invalid (HINT names the field)
--   LBRQ2  the files can't be used (HINT 'files')
--   LBRR2  you don't teach that grade and subject (HINT 'subject', as in P5-01)
--   LBR03  not found (or not yours to change)

CREATE TYPE public.paper_status AS ENUM ('active', 'archived');

CREATE TABLE public.question_papers (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id  uuid NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
  title           text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 3 AND 150),
  grade_code      text NOT NULL REFERENCES public.grade_levels(code),
  subject_code    text NOT NULL REFERENCES public.subjects(code),
  exam_year       integer CHECK (exam_year IS NULL OR exam_year BETWEEN 1990 AND 2100),
  paper_label     text CHECK (paper_label IS NULL OR char_length(paper_label) <= 60),
  source          text CHECK (source IS NULL OR char_length(source) <= 150),
  page_count      integer CHECK (page_count IS NULL OR page_count BETWEEN 1 AND 500),
  status          public.paper_status NOT NULL DEFAULT 'active',
  owner_user_id   uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX question_papers_school_idx ON public.question_papers (institution_id, grade_code, subject_code);

CREATE TABLE public.question_paper_files (
  paper_id  uuid NOT NULL REFERENCES public.question_papers(id) ON DELETE CASCADE,
  position  integer NOT NULL CHECK (position BETWEEN 1 AND 40),
  file_id   uuid NOT NULL REFERENCES public.file_uploads(id) ON DELETE RESTRICT,
  PRIMARY KEY (paper_id, position),
  UNIQUE (paper_id, file_id)
);

ALTER TABLE public.question_papers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.question_paper_files ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.question_papers, public.question_paper_files FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.question_papers, public.question_paper_files TO authenticated;
GRANT ALL ON public.question_papers, public.question_paper_files TO service_role;
CREATE POLICY "Staff read their school's papers" ON public.question_papers FOR SELECT TO authenticated
  USING (public.is_institution_member(institution_id));
CREATE POLICY "Staff read their school's paper files" ON public.question_paper_files FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.question_papers p
                 WHERE p.id = paper_id AND public.is_institution_member(p.institution_id)));

CREATE OR REPLACE FUNCTION public.check_paper_details(
  p_title text, p_exam_year integer, p_paper_label text, p_source text
)
RETURNS void
LANGUAGE plpgsql
IMMUTABLE
AS $$
BEGIN
  IF char_length(btrim(coalesce(p_title, ''))) NOT BETWEEN 3 AND 150 THEN
    RAISE EXCEPTION 'Invalid title' USING ERRCODE = 'LBRQ1', HINT = 'title';
  END IF;
  IF p_exam_year IS NOT NULL AND p_exam_year NOT BETWEEN 1990 AND 2100 THEN
    RAISE EXCEPTION 'Invalid year' USING ERRCODE = 'LBRQ1', HINT = 'exam_year';
  END IF;
  IF char_length(coalesce(p_paper_label, '')) > 60 THEN
    RAISE EXCEPTION 'Label too long' USING ERRCODE = 'LBRQ1', HINT = 'paper_label';
  END IF;
  IF char_length(coalesce(p_source, '')) > 150 THEN
    RAISE EXCEPTION 'Source too long' USING ERRCODE = 'LBRQ1', HINT = 'source';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.create_question_paper(
  p_institution_id uuid,
  p_title text,
  p_grade text,
  p_subject text,
  p_exam_year integer,
  p_paper_label text,
  p_source text,
  p_file_ids uuid[],
  p_page_count integer
)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_admin boolean := public.is_school_admin(p_institution_id);
  v_files uuid[] := coalesce(p_file_ids, ARRAY[]::uuid[]);
  v_count integer;
  v_images integer;
  v_id uuid;
BEGIN
  IF NOT (v_admin OR public.is_institution_member(p_institution_id)) THEN
    RAISE EXCEPTION 'Only this school''s staff can do this' USING ERRCODE = '42501';
  END IF;
  PERFORM public.check_paper_details(p_title, p_exam_year, p_paper_label, p_source);
  IF NOT public.can_add_resource(p_institution_id, p_grade, p_subject) THEN
    RAISE EXCEPTION 'Not a grade and subject you can add to' USING ERRCODE = 'LBRR2', HINT = 'subject';
  END IF;
  v_count := cardinality(v_files);
  IF v_count NOT BETWEEN 1 AND 40 OR v_count <> (SELECT count(DISTINCT f) FROM unnest(v_files) f) THEN
    RAISE EXCEPTION 'Add 1 to 40 files' USING ERRCODE = 'LBRQ2', HINT = 'files';
  END IF;
  IF (SELECT count(*) FROM public.file_uploads f
      WHERE f.id = ANY (v_files) AND f.institution_id = p_institution_id
        AND f.status = 'ready' AND f.scan_status <> 'infected'
        AND f.uploaded_by = auth.uid()) <> v_count THEN
    RAISE EXCEPTION 'Those files can''t be used' USING ERRCODE = 'LBRQ2', HINT = 'files';
  END IF;
  SELECT count(*) INTO v_images FROM public.file_uploads f
  WHERE f.id = ANY (v_files) AND f.mime_type LIKE 'image/%';
  -- Several files only when they're page pictures; one file may be a PDF, Word or picture.
  IF (v_count > 1 AND v_images <> v_count)
     OR EXISTS (SELECT 1 FROM public.file_uploads f WHERE f.id = ANY (v_files)
                AND f.mime_type NOT LIKE 'image/%'
                AND f.mime_type <> 'application/pdf'
                AND f.mime_type <> 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') THEN
    RAISE EXCEPTION 'Use one PDF or Word file, or pictures of the pages' USING ERRCODE = 'LBRQ2', HINT = 'files';
  END IF;

  INSERT INTO public.question_papers
    (institution_id, title, grade_code, subject_code, exam_year, paper_label, source, page_count, owner_user_id)
  VALUES (p_institution_id, btrim(p_title), p_grade, p_subject, p_exam_year,
          nullif(btrim(coalesce(p_paper_label, '')), ''), nullif(btrim(coalesce(p_source, '')), ''),
          CASE WHEN v_images = v_count THEN v_count
               WHEN p_page_count BETWEEN 1 AND 500 THEN p_page_count END,
          auth.uid())
  RETURNING id INTO v_id;
  INSERT INTO public.question_paper_files (paper_id, position, file_id)
  SELECT v_id, n, f FROM unnest(v_files) WITH ORDINALITY AS t(f, n);

  INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id, after)
  VALUES (auth.uid(), CASE WHEN v_admin THEN 'school_admin' ELSE 'teacher' END, p_institution_id,
          'paper.create', 'question_paper', v_id::text,
          jsonb_build_object('grade', p_grade, 'subject', p_subject, 'files', v_count));
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.create_question_paper(uuid, text, text, text, integer, text, text, uuid[], integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_question_paper(uuid, text, text, text, integer, text, text, uuid[], integer) TO authenticated;

-- Details only: the original files can't be changed.
CREATE OR REPLACE FUNCTION public.update_question_paper(
  p_id uuid, p_title text, p_exam_year integer, p_paper_label text, p_source text, p_archived boolean
)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_p public.question_papers%ROWTYPE;
  v_admin boolean;
BEGIN
  SELECT * INTO v_p FROM public.question_papers WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Paper not found' USING ERRCODE = 'LBR03';
  END IF;
  v_admin := public.is_school_admin(v_p.institution_id);
  IF NOT (v_admin OR (public.is_institution_member(v_p.institution_id) AND v_p.owner_user_id = auth.uid())) THEN
    RAISE EXCEPTION 'Paper not found' USING ERRCODE = 'LBR03';
  END IF;
  PERFORM public.check_paper_details(p_title, p_exam_year, p_paper_label, p_source);
  UPDATE public.question_papers
  SET title = btrim(p_title), exam_year = p_exam_year,
      paper_label = nullif(btrim(coalesce(p_paper_label, '')), ''),
      source = nullif(btrim(coalesce(p_source, '')), ''),
      status = CASE WHEN coalesce(p_archived, false) THEN 'archived' ELSE 'active' END::public.paper_status,
      updated_at = now()
  WHERE id = p_id;
  INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id, after)
  VALUES (auth.uid(), CASE WHEN v_admin THEN 'school_admin' ELSE 'teacher' END, v_p.institution_id,
          'paper.update', 'question_paper', p_id::text, jsonb_build_object('archived', coalesce(p_archived, false)));
END;
$$;
REVOKE ALL ON FUNCTION public.update_question_paper(uuid, text, integer, text, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_question_paper(uuid, text, integer, text, text, boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.school_question_papers(
  p_institution_id uuid,
  p_query text DEFAULT NULL,
  p_archived boolean DEFAULT false
)
RETURNS TABLE (
  id uuid, title text, grade_code text, grade_label text, subject_code text, subject_name text,
  exam_year integer, paper_label text, source text, page_count integer, archived boolean,
  owner_name text, can_edit boolean, files jsonb, created_at timestamptz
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
  SELECT q.id, q.title, q.grade_code, g.label, q.subject_code, s.name, q.exam_year, q.paper_label, q.source,
         q.page_count, q.status = 'archived',
         coalesce(nullif(btrim(p.full_name), ''), 'A colleague'),
         v_admin OR q.owner_user_id = auth.uid(),
         coalesce((
           SELECT jsonb_agg(jsonb_build_object(
             'path', f.storage_path, 'name', f.file_name, 'type', f.mime_type, 'size', f.size_bytes,
             'blocked', f.scan_status = 'infected') ORDER BY pf.position)
           FROM public.question_paper_files pf
           JOIN public.file_uploads f ON f.id = pf.file_id
           WHERE pf.paper_id = q.id
         ), '[]'::jsonb),
         q.created_at
  FROM public.question_papers q
  JOIN public.grade_levels g ON g.code = q.grade_code
  JOIN public.subjects s ON s.code = q.subject_code
  LEFT JOIN public.profiles p ON p.id = q.owner_user_id
  WHERE q.institution_id = p_institution_id
    AND (q.status = 'archived') = coalesce(p_archived, false)
    AND (v_q IS NULL OR position(v_q IN lower(q.title || ' ' || coalesce(q.source, '') || ' ' || coalesce(q.paper_label, '')
                                              || ' ' || s.name || ' ' || coalesce(q.exam_year::text, ''))) > 0)
  ORDER BY q.created_at DESC
  LIMIT 500;
END;
$$;
REVOKE ALL ON FUNCTION public.school_question_papers(uuid, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.school_question_papers(uuid, text, boolean) TO authenticated;
