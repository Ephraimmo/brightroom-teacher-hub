-- P8-01: Question bank.
--
-- Needs P2-03 .. P5-01 first (permissions reuse can_add_resource() from P5-01).
-- Apply through Lovable (see db/pending/README.md). Do not edit drizzle/ by hand.
-- Not yet covered by automated tests.
--
-- A school's reusable questions, filed by grade, subject, topic, difficulty
-- and type. Teachers who teach that grade and subject (and school admins)
-- share the bank: they can read it, add to it and copy questions. Only the
-- author or a school admin may change or archive a question. Learners can
-- never read the bank: it holds the answers. Tests (P8-02) copy questions,
-- so editing one later doesn't change a published test.
--
-- The answer part ("body") depends on the type:
--   multiple_choice  {"options": [{"text": "...", "correct": true}, ...]}  exactly one correct
--   multiple_select  same shape, one or more correct
--   true_false       {"answer": true}
--   short_answer     {"accepted": ["...", ...]}
--   numeric          {"value": 3.5, "tolerance": 0}
--   long_answer      {"guide": "marking notes"}
--
-- Error codes the app understands:
--   LBRQ1  a detail is invalid (HINT names it)
--   LBRQ2  you can't add questions for that grade and subject
--   LBR03  not found (or not yours to change)

CREATE TYPE public.question_type AS ENUM
  ('multiple_choice', 'multiple_select', 'true_false', 'short_answer', 'numeric', 'long_answer');
CREATE TYPE public.question_difficulty AS ENUM ('easy', 'medium', 'hard');

CREATE TABLE public.questions (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id  uuid NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
  grade_code      text NOT NULL REFERENCES public.grade_levels(code),
  subject_code    text NOT NULL REFERENCES public.subjects(code),
  topic           text NOT NULL DEFAULT '' CHECK (char_length(topic) <= 100),
  difficulty      public.question_difficulty NOT NULL DEFAULT 'medium',
  type            public.question_type NOT NULL,
  prompt          text NOT NULL CHECK (char_length(btrim(prompt)) BETWEEN 3 AND 4000),
  marks           integer NOT NULL CHECK (marks BETWEEN 1 AND 100),
  body            jsonb NOT NULL,
  owner_user_id   uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  archived_at     timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX questions_school_idx ON public.questions (institution_id, grade_code, subject_code);

ALTER TABLE public.questions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.questions FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.questions TO service_role;

-- Is the answer part right for the type?
CREATE OR REPLACE FUNCTION public.question_body_ok(p_type public.question_type, p_body jsonb)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_item jsonb;
  v_correct integer := 0;
  v_n integer;
BEGIN
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object' THEN RETURN false; END IF;
  IF p_type IN ('multiple_choice', 'multiple_select') THEN
    IF coalesce(jsonb_typeof(p_body->'options'), '') <> 'array' THEN RETURN false; END IF;
    v_n := jsonb_array_length(p_body->'options');
    IF v_n NOT BETWEEN 2 AND 8 THEN RETURN false; END IF;
    FOR v_item IN SELECT * FROM jsonb_array_elements(p_body->'options') LOOP
      IF char_length(btrim(coalesce(v_item->>'text', ''))) NOT BETWEEN 1 AND 500
         OR coalesce(jsonb_typeof(v_item->'correct'), '') <> 'boolean' THEN
        RETURN false;
      END IF;
      IF (v_item->>'correct')::boolean THEN v_correct := v_correct + 1; END IF;
    END LOOP;
    RETURN CASE WHEN p_type = 'multiple_choice' THEN v_correct = 1 ELSE v_correct >= 1 END;
  ELSIF p_type = 'true_false' THEN
    RETURN coalesce(jsonb_typeof(p_body->'answer'), '') = 'boolean';
  ELSIF p_type = 'short_answer' THEN
    IF coalesce(jsonb_typeof(p_body->'accepted'), '') <> 'array' THEN RETURN false; END IF;
    v_n := jsonb_array_length(p_body->'accepted');
    RETURN v_n BETWEEN 1 AND 10 AND NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements_text(p_body->'accepted') x WHERE char_length(btrim(x)) NOT BETWEEN 1 AND 200);
  ELSIF p_type = 'numeric' THEN
    RETURN coalesce(jsonb_typeof(p_body->'value'), '') = 'number'
       AND coalesce(jsonb_typeof(p_body->'tolerance'), '') = 'number'
       AND (p_body->>'tolerance')::numeric >= 0;
  END IF;
  RETURN char_length(coalesce(p_body->>'guide', '')) <= 5000;
END;
$$;

CREATE OR REPLACE FUNCTION public.can_edit_question(p_question_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.questions q
    WHERE q.id = p_question_id
      AND (public.is_school_admin(q.institution_id)
           OR (q.owner_user_id = auth.uid() AND public.is_institution_member(q.institution_id)))
  );
$$;
REVOKE ALL ON FUNCTION public.can_edit_question(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.save_question(
  p_question_id uuid,
  p_institution_id uuid,
  p_grade_code text,
  p_subject_code text,
  p_topic text,
  p_difficulty public.question_difficulty,
  p_type public.question_type,
  p_prompt text,
  p_marks integer,
  p_body jsonb
)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id uuid := p_question_id;
  v_old public.questions%ROWTYPE;
BEGIN
  IF p_question_id IS NOT NULL THEN
    SELECT * INTO v_old FROM public.questions WHERE id = p_question_id FOR UPDATE;
    IF NOT FOUND OR v_old.institution_id <> p_institution_id OR NOT public.can_edit_question(p_question_id) THEN
      RAISE EXCEPTION 'Question not found' USING ERRCODE = 'LBR03';
    END IF;
  END IF;
  IF public.can_add_resource(p_institution_id, p_grade_code, p_subject_code) IS NOT TRUE THEN
    RAISE EXCEPTION 'Not your grade and subject' USING ERRCODE = 'LBRQ2';
  END IF;
  IF char_length(btrim(coalesce(p_prompt, ''))) NOT BETWEEN 3 AND 4000 THEN
    RAISE EXCEPTION 'Invalid question' USING ERRCODE = 'LBRQ1', HINT = 'prompt';
  END IF;
  IF p_marks IS NULL OR p_marks NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'Invalid marks' USING ERRCODE = 'LBRQ1', HINT = 'marks';
  END IF;
  IF char_length(btrim(coalesce(p_topic, ''))) > 100 THEN
    RAISE EXCEPTION 'Topic too long' USING ERRCODE = 'LBRQ1', HINT = 'topic';
  END IF;
  IF p_type IS NULL OR NOT public.question_body_ok(p_type, p_body) THEN
    RAISE EXCEPTION 'Invalid answer' USING ERRCODE = 'LBRQ1', HINT = 'body';
  END IF;

  IF v_id IS NULL THEN
    INSERT INTO public.questions (institution_id, grade_code, subject_code, topic, difficulty, type, prompt, marks, body, owner_user_id)
    VALUES (p_institution_id, p_grade_code, p_subject_code, btrim(coalesce(p_topic, '')), coalesce(p_difficulty, 'medium'),
            p_type, btrim(p_prompt), p_marks, p_body, auth.uid())
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.questions SET grade_code = p_grade_code, subject_code = p_subject_code,
      topic = btrim(coalesce(p_topic, '')), difficulty = coalesce(p_difficulty, difficulty), type = p_type,
      prompt = btrim(p_prompt), marks = p_marks, body = p_body, updated_at = now()
    WHERE id = v_id;
  END IF;
  INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id, after)
  VALUES (auth.uid(), CASE WHEN public.is_school_admin(p_institution_id) THEN 'school_admin' ELSE 'teacher' END,
          p_institution_id, CASE WHEN p_question_id IS NULL THEN 'question.create' ELSE 'question.update' END,
          'question', v_id::text, jsonb_build_object('grade', p_grade_code, 'subject', p_subject_code, 'type', p_type));
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.save_question(uuid, uuid, text, text, text, public.question_difficulty, public.question_type, text, integer, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_question(uuid, uuid, text, text, text, public.question_difficulty, public.question_type, text, integer, jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.set_question_archived(p_question_id uuid, p_archived boolean)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_q public.questions%ROWTYPE;
BEGIN
  SELECT * INTO v_q FROM public.questions WHERE id = p_question_id FOR UPDATE;
  IF NOT FOUND OR NOT public.can_edit_question(p_question_id) THEN
    RAISE EXCEPTION 'Question not found' USING ERRCODE = 'LBR03';
  END IF;
  IF (v_q.archived_at IS NOT NULL) = coalesce(p_archived, false) THEN RETURN false; END IF;
  UPDATE public.questions SET archived_at = CASE WHEN p_archived THEN now() END, updated_at = now() WHERE id = v_q.id;
  INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id)
  VALUES (auth.uid(), CASE WHEN public.is_school_admin(v_q.institution_id) THEN 'school_admin' ELSE 'teacher' END,
          v_q.institution_id, CASE WHEN p_archived THEN 'question.archive' ELSE 'question.restore' END,
          'question', v_q.id::text);
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.set_question_archived(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_question_archived(uuid, boolean) TO authenticated;

-- Search the bank: only grades and subjects the caller may use.
CREATE OR REPLACE FUNCTION public.school_questions(
  p_institution_id uuid,
  p_query text DEFAULT NULL,
  p_grade text DEFAULT NULL,
  p_subject text DEFAULT NULL,
  p_difficulty public.question_difficulty DEFAULT NULL,
  p_type public.question_type DEFAULT NULL,
  p_archived boolean DEFAULT false
)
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
    SELECT jsonb_agg(row_to_json(x)::jsonb) FROM (
      SELECT q.id, q.grade_code, g.label AS grade_label, q.subject_code, s.name AS subject_name, q.topic,
             q.difficulty, q.type, q.prompt, q.marks, q.body, q.archived_at IS NOT NULL AS archived,
             public.can_edit_question(q.id) AS can_edit, q.owner_user_id = auth.uid() AS mine,
             coalesce(nullif(btrim(p.full_name), ''), '') AS author, q.updated_at
      FROM public.questions q
      JOIN public.grade_levels g ON g.code = q.grade_code
      JOIN public.subjects s ON s.code = q.subject_code
      LEFT JOIN public.profiles p ON p.id = q.owner_user_id
      WHERE q.institution_id = p_institution_id
        AND public.can_add_resource(p_institution_id, q.grade_code, q.subject_code)
        AND (q.archived_at IS NOT NULL) = coalesce(p_archived, false)
        AND (p_grade IS NULL OR q.grade_code = p_grade)
        AND (p_subject IS NULL OR q.subject_code = p_subject)
        AND (p_difficulty IS NULL OR q.difficulty = p_difficulty)
        AND (p_type IS NULL OR q.type = p_type)
        AND (nullif(btrim(coalesce(p_query, '')), '') IS NULL
             OR position(lower(btrim(p_query)) IN lower(q.prompt || ' ' || q.topic)) > 0)
      ORDER BY q.updated_at DESC
      LIMIT 200
    ) x
  ), '[]'::jsonb);
END;
$$;
REVOKE ALL ON FUNCTION public.school_questions(uuid, text, text, text, public.question_difficulty, public.question_type, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.school_questions(uuid, text, text, text, public.question_difficulty, public.question_type, boolean) TO authenticated;
