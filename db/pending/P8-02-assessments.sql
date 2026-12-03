-- P8-02: Test and exam creation.
--
-- Needs P8-01 first. Apply through Lovable (see db/pending/README.md).
-- Not yet covered by automated tests.
--
-- A teacher (or school admin) builds an assessment for one grade and subject:
-- title, instructions, kind, duration, rules, and questions picked from the
-- bank. Picking a question copies it into the assessment, so later changes in
-- the bank don't touch it. Publishing checks the assessment and stores a
-- numbered, frozen copy (assessment_versions). A published assessment can't be
-- changed; "reopen" turns it back into a draft, and publishing again makes the
-- next version. P8-03 adds who sits it and when.
--
-- Error codes the app understands:
--   LBRT1  a detail is invalid (HINT names it)
--   LBRT2  you can't set assessments for that grade and subject
--   LBRT3  it can't be published yet (HINT names the problem)
--   LBRT4  it's published; reopen it before changing it
--   LBRT5  a picked question can't be used (wrong grade/subject, archived or gone)
--   LBR03  not found (or not yours to change)

CREATE TYPE public.assessment_kind AS ENUM ('quiz', 'test', 'exam');
CREATE TYPE public.assessment_status AS ENUM ('draft', 'published', 'archived');

CREATE TABLE public.assessments (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id    uuid NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
  grade_code        text NOT NULL REFERENCES public.grade_levels(code),
  subject_code      text NOT NULL REFERENCES public.subjects(code),
  kind              public.assessment_kind NOT NULL DEFAULT 'test',
  title             text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 3 AND 150),
  instructions      text NOT NULL DEFAULT '' CHECK (char_length(instructions) <= 5000),
  duration_minutes  integer NOT NULL CHECK (duration_minutes BETWEEN 5 AND 600),
  rules             jsonb NOT NULL DEFAULT '{}'::jsonb,
  status            public.assessment_status NOT NULL DEFAULT 'draft',
  version           integer NOT NULL DEFAULT 0,
  published_at      timestamptz,
  owner_user_id     uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX assessments_school_idx ON public.assessments (institution_id, grade_code, subject_code);

CREATE TABLE public.assessment_questions (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assessment_id       uuid NOT NULL REFERENCES public.assessments(id) ON DELETE CASCADE,
  position            integer NOT NULL,
  source_question_id  uuid REFERENCES public.questions(id) ON DELETE SET NULL,
  type                public.question_type NOT NULL,
  prompt              text NOT NULL,
  marks               integer NOT NULL CHECK (marks BETWEEN 1 AND 100),
  body                jsonb NOT NULL,
  UNIQUE (assessment_id, position)
);

CREATE TABLE public.assessment_versions (
  assessment_id  uuid NOT NULL REFERENCES public.assessments(id) ON DELETE CASCADE,
  version        integer NOT NULL,
  content        jsonb NOT NULL,
  published_at   timestamptz NOT NULL DEFAULT now(),
  published_by   uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  PRIMARY KEY (assessment_id, version)
);

ALTER TABLE public.assessments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.assessment_questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.assessment_versions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.assessments, public.assessment_questions, public.assessment_versions FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.assessments, public.assessment_questions, public.assessment_versions TO service_role;

-- Rules: all keys optional, each a boolean, plus "release" ('manual' | 'on_submit').
CREATE OR REPLACE FUNCTION public.assessment_rules_ok(p_rules jsonb)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT p_rules IS NOT NULL AND jsonb_typeof(p_rules) = 'object'
    AND NOT EXISTS (
      SELECT 1 FROM jsonb_each(p_rules) e
      WHERE NOT (
        (e.key IN ('shuffle_questions', 'shuffle_options', 'allow_back') AND jsonb_typeof(e.value) = 'boolean')
        OR (e.key = 'release' AND e.value IN ('"manual"'::jsonb, '"on_submit"'::jsonb))
      )
    );
$$;

CREATE OR REPLACE FUNCTION public.can_manage_assessment(p_assessment_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.assessments a
    WHERE a.id = p_assessment_id
      AND (public.is_school_admin(a.institution_id)
           OR (a.owner_user_id = auth.uid()
               AND public.can_add_resource(a.institution_id, a.grade_code, a.subject_code)))
  );
$$;
REVOKE ALL ON FUNCTION public.can_manage_assessment(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.assessment_audit(p_institution_id uuid, p_action text, p_id uuid, p_after jsonb DEFAULT NULL)
RETURNS void
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
  INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id, after)
  VALUES (auth.uid(), CASE WHEN public.is_school_admin(p_institution_id) THEN 'school_admin' ELSE 'teacher' END,
          p_institution_id, p_action, 'assessment', p_id::text, p_after);
$$;
REVOKE ALL ON FUNCTION public.assessment_audit(uuid, text, uuid, jsonb) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.save_assessment(
  p_assessment_id uuid,
  p_institution_id uuid,
  p_grade_code text,
  p_subject_code text,
  p_kind public.assessment_kind,
  p_title text,
  p_instructions text,
  p_duration_minutes integer,
  p_rules jsonb
)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_old public.assessments%ROWTYPE;
  v_id uuid := p_assessment_id;
BEGIN
  IF p_assessment_id IS NOT NULL THEN
    SELECT * INTO v_old FROM public.assessments WHERE id = p_assessment_id FOR UPDATE;
    IF NOT FOUND OR v_old.institution_id <> p_institution_id OR NOT public.can_manage_assessment(p_assessment_id) THEN
      RAISE EXCEPTION 'Assessment not found' USING ERRCODE = 'LBR03';
    END IF;
    IF v_old.status <> 'draft' THEN
      RAISE EXCEPTION 'Reopen it first' USING ERRCODE = 'LBRT4';
    END IF;
    -- Questions are for one grade and subject; moving it would orphan them.
    IF (v_old.grade_code, v_old.subject_code) IS DISTINCT FROM (p_grade_code, p_subject_code)
       AND EXISTS (SELECT 1 FROM public.assessment_questions WHERE assessment_id = v_id) THEN
      RAISE EXCEPTION 'Remove the questions before changing grade or subject' USING ERRCODE = 'LBRT1', HINT = 'target';
    END IF;
  END IF;
  IF public.can_add_resource(p_institution_id, p_grade_code, p_subject_code) IS NOT TRUE THEN
    RAISE EXCEPTION 'Not your grade and subject' USING ERRCODE = 'LBRT2';
  END IF;
  IF char_length(btrim(coalesce(p_title, ''))) NOT BETWEEN 3 AND 150 THEN
    RAISE EXCEPTION 'Invalid title' USING ERRCODE = 'LBRT1', HINT = 'title';
  END IF;
  IF char_length(coalesce(p_instructions, '')) > 5000 THEN
    RAISE EXCEPTION 'Instructions too long' USING ERRCODE = 'LBRT1', HINT = 'instructions';
  END IF;
  IF p_duration_minutes IS NULL OR p_duration_minutes NOT BETWEEN 5 AND 600 THEN
    RAISE EXCEPTION 'Invalid duration' USING ERRCODE = 'LBRT1', HINT = 'duration';
  END IF;
  IF NOT public.assessment_rules_ok(coalesce(p_rules, '{}'::jsonb)) THEN
    RAISE EXCEPTION 'Invalid rules' USING ERRCODE = 'LBRT1', HINT = 'rules';
  END IF;

  IF v_id IS NULL THEN
    INSERT INTO public.assessments (institution_id, grade_code, subject_code, kind, title, instructions,
                                    duration_minutes, rules, owner_user_id)
    VALUES (p_institution_id, p_grade_code, p_subject_code, coalesce(p_kind, 'test'), btrim(p_title),
            coalesce(p_instructions, ''), p_duration_minutes, coalesce(p_rules, '{}'::jsonb), auth.uid())
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.assessments SET grade_code = p_grade_code, subject_code = p_subject_code,
      kind = coalesce(p_kind, kind), title = btrim(p_title), instructions = coalesce(p_instructions, ''),
      duration_minutes = p_duration_minutes, rules = coalesce(p_rules, '{}'::jsonb), updated_at = now()
    WHERE id = v_id;
  END IF;
  PERFORM public.assessment_audit(p_institution_id,
    CASE WHEN p_assessment_id IS NULL THEN 'assessment.create' ELSE 'assessment.update' END, v_id,
    jsonb_build_object('title', btrim(p_title), 'grade', p_grade_code, 'subject', p_subject_code));
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.save_assessment(uuid, uuid, text, text, public.assessment_kind, text, text, integer, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_assessment(uuid, uuid, text, text, public.assessment_kind, text, text, integer, jsonb) TO authenticated;

-- Replace the question list, in order. Questions already in the assessment
-- keep their copy; new ones are copied from the bank.
CREATE OR REPLACE FUNCTION public.set_assessment_questions(p_assessment_id uuid, p_question_ids uuid[])
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_a public.assessments%ROWTYPE;
  v_ids uuid[] := coalesce(p_question_ids, '{}');
  v_kept jsonb;
  v_i integer;
  v_q public.questions%ROWTYPE;
BEGIN
  SELECT * INTO v_a FROM public.assessments WHERE id = p_assessment_id FOR UPDATE;
  IF NOT FOUND OR NOT public.can_manage_assessment(p_assessment_id) THEN
    RAISE EXCEPTION 'Assessment not found' USING ERRCODE = 'LBR03';
  END IF;
  IF v_a.status <> 'draft' THEN
    RAISE EXCEPTION 'Reopen it first' USING ERRCODE = 'LBRT4';
  END IF;
  IF cardinality(v_ids) > 200 THEN
    RAISE EXCEPTION 'Too many questions' USING ERRCODE = 'LBRT1', HINT = 'questions';
  END IF;
  IF (SELECT count(DISTINCT x) FROM unnest(v_ids) x) <> cardinality(v_ids) THEN
    RAISE EXCEPTION 'A question is listed twice' USING ERRCODE = 'LBRT1', HINT = 'questions';
  END IF;

  -- Keep existing copies by source question.
  SELECT coalesce(jsonb_object_agg(source_question_id::text,
           jsonb_build_object('type', type, 'prompt', prompt, 'marks', marks, 'body', body)), '{}'::jsonb)
    INTO v_kept
  FROM public.assessment_questions
  WHERE assessment_id = v_a.id AND source_question_id IS NOT NULL;

  DELETE FROM public.assessment_questions WHERE assessment_id = v_a.id;

  FOR v_i IN 1 .. cardinality(v_ids) LOOP
    IF v_kept ? v_ids[v_i]::text THEN
      INSERT INTO public.assessment_questions (assessment_id, position, source_question_id, type, prompt, marks, body)
      VALUES (v_a.id, v_i, v_ids[v_i], (v_kept->v_ids[v_i]::text->>'type')::public.question_type,
              v_kept->v_ids[v_i]::text->>'prompt', (v_kept->v_ids[v_i]::text->>'marks')::integer,
              v_kept->v_ids[v_i]::text->'body');
    ELSE
      SELECT * INTO v_q FROM public.questions WHERE id = v_ids[v_i];
      IF NOT FOUND OR v_q.institution_id <> v_a.institution_id OR v_q.archived_at IS NOT NULL
         OR v_q.grade_code <> v_a.grade_code OR v_q.subject_code <> v_a.subject_code THEN
        RAISE EXCEPTION 'Question can''t be used' USING ERRCODE = 'LBRT5';
      END IF;
      INSERT INTO public.assessment_questions (assessment_id, position, source_question_id, type, prompt, marks, body)
      VALUES (v_a.id, v_i, v_q.id, v_q.type, v_q.prompt, v_q.marks, v_q.body);
    END IF;
  END LOOP;
  UPDATE public.assessments SET updated_at = now() WHERE id = v_a.id;
  RETURN cardinality(v_ids);
END;
$$;
REVOKE ALL ON FUNCTION public.set_assessment_questions(uuid, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_assessment_questions(uuid, uuid[]) TO authenticated;

-- Everything a frozen version holds.
CREATE OR REPLACE FUNCTION public.assessment_content(p_assessment_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'title', a.title, 'kind', a.kind, 'instructions', a.instructions,
    'duration_minutes', a.duration_minutes, 'rules', a.rules,
    'grade_code', a.grade_code, 'subject_code', a.subject_code,
    'total_marks', coalesce((SELECT sum(marks) FROM public.assessment_questions WHERE assessment_id = a.id), 0),
    'questions', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', q.id, 'position', q.position, 'type', q.type,
                                          'prompt', q.prompt, 'marks', q.marks, 'body', q.body)
                       ORDER BY q.position)
      FROM public.assessment_questions q WHERE q.assessment_id = a.id), '[]'::jsonb))
  FROM public.assessments a WHERE a.id = p_assessment_id;
$$;
REVOKE ALL ON FUNCTION public.assessment_content(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.publish_assessment(p_assessment_id uuid)
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_a public.assessments%ROWTYPE;
  v_n integer;
BEGIN
  SELECT * INTO v_a FROM public.assessments WHERE id = p_assessment_id FOR UPDATE;
  IF NOT FOUND OR NOT public.can_manage_assessment(p_assessment_id) THEN
    RAISE EXCEPTION 'Assessment not found' USING ERRCODE = 'LBR03';
  END IF;
  IF v_a.status <> 'draft' THEN
    RAISE EXCEPTION 'Already published' USING ERRCODE = 'LBRT4';
  END IF;
  SELECT count(*) INTO v_n FROM public.assessment_questions WHERE assessment_id = v_a.id;
  IF v_n = 0 THEN
    RAISE EXCEPTION 'No questions' USING ERRCODE = 'LBRT3', HINT = 'no_questions';
  END IF;
  IF EXISTS (SELECT 1 FROM public.assessment_questions WHERE assessment_id = v_a.id
             AND NOT public.question_body_ok(type, body)) THEN
    RAISE EXCEPTION 'A question is incomplete' USING ERRCODE = 'LBRT3', HINT = 'bad_question';
  END IF;
  IF char_length(btrim(v_a.instructions)) = 0 THEN
    RAISE EXCEPTION 'No instructions' USING ERRCODE = 'LBRT3', HINT = 'no_instructions';
  END IF;

  UPDATE public.assessments SET status = 'published', version = version + 1, published_at = now(), updated_at = now()
  WHERE id = v_a.id;
  INSERT INTO public.assessment_versions (assessment_id, version, content, published_by)
  VALUES (v_a.id, v_a.version + 1, public.assessment_content(v_a.id), auth.uid());
  PERFORM public.assessment_audit(v_a.institution_id, 'assessment.publish', v_a.id,
    jsonb_build_object('version', v_a.version + 1));
  RETURN v_a.version + 1;
END;
$$;
REVOKE ALL ON FUNCTION public.publish_assessment(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.publish_assessment(uuid) TO authenticated;

-- Back to draft (published -> draft) or archive / restore.
CREATE OR REPLACE FUNCTION public.set_assessment_status(p_assessment_id uuid, p_status public.assessment_status)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_a public.assessments%ROWTYPE;
BEGIN
  SELECT * INTO v_a FROM public.assessments WHERE id = p_assessment_id FOR UPDATE;
  IF NOT FOUND OR NOT public.can_manage_assessment(p_assessment_id) THEN
    RAISE EXCEPTION 'Assessment not found' USING ERRCODE = 'LBR03';
  END IF;
  IF p_status = 'published' THEN
    RAISE EXCEPTION 'Use publish' USING ERRCODE = 'LBRT1', HINT = 'status';
  END IF;
  IF v_a.status = p_status THEN RETURN false; END IF;
  UPDATE public.assessments SET status = p_status, updated_at = now() WHERE id = v_a.id;
  PERFORM public.assessment_audit(v_a.institution_id,
    CASE WHEN p_status = 'archived' THEN 'assessment.archive' ELSE 'assessment.reopen' END, v_a.id);
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.set_assessment_status(uuid, public.assessment_status) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_assessment_status(uuid, public.assessment_status) TO authenticated;

-- Assessments in grades and subjects the caller may use.
CREATE OR REPLACE FUNCTION public.school_assessments(p_institution_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_institution_member(p_institution_id) THEN
    RAISE EXCEPTION 'Only this school''s staff' USING ERRCODE = '42501';
  END IF;
  RETURN coalesce((
    SELECT jsonb_agg(row_to_json(x)::jsonb ORDER BY x.updated_at DESC) FROM (
      SELECT a.id, a.grade_code, g.label AS grade_label, a.subject_code, s.name AS subject_name,
             a.kind, a.title, a.instructions, a.duration_minutes, a.rules, a.status, a.version, a.published_at,
             public.can_manage_assessment(a.id) AS can_manage,
             coalesce(nullif(btrim(p.full_name), ''), '') AS author,
             (SELECT count(*) FROM public.assessment_questions q WHERE q.assessment_id = a.id) AS question_count,
             coalesce((SELECT sum(q.marks) FROM public.assessment_questions q WHERE q.assessment_id = a.id), 0) AS total_marks,
             coalesce((SELECT jsonb_agg(jsonb_build_object('id', q.id, 'source_question_id', q.source_question_id,
                                                           'type', q.type, 'prompt', q.prompt, 'marks', q.marks, 'body', q.body)
                                        ORDER BY q.position)
                       FROM public.assessment_questions q WHERE q.assessment_id = a.id), '[]'::jsonb) AS questions,
             a.updated_at
      FROM public.assessments a
      JOIN public.grade_levels g ON g.code = a.grade_code
      JOIN public.subjects s ON s.code = a.subject_code
      LEFT JOIN public.profiles p ON p.id = a.owner_user_id
      WHERE a.institution_id = p_institution_id
        AND public.can_add_resource(p_institution_id, a.grade_code, a.subject_code)
    ) x
  ), '[]'::jsonb);
END;
$$;
REVOKE ALL ON FUNCTION public.school_assessments(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.school_assessments(uuid) TO authenticated;
