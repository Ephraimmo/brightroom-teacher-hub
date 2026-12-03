-- P8-06: Automatic marking.
--
-- Needs P8-05 first. Apply through Lovable (see db/pending/README.md).
-- Not yet covered by automated tests. The same rules are in
-- src/domain/auto-marking.ts.
--
-- When an attempt is handed in, every question gets a mark row. Objective
-- types are scored deterministically:
--   multiple_choice  full marks for the one correct option, else 0
--   multiple_select  marks x (right picks - wrong picks) / correct options, at
--                    least 0, rounded down to 0.5
--   true_false       full marks or 0
--   short_answer     full marks when it matches an accepted answer, ignoring
--                    capitals and extra spaces; otherwise 0 and flagged for a
--                    teacher to review (they may accept other wording)
--   numeric          full marks within the tolerance; text that isn't a number
--                    gets 0 and is flagged
--   long_answer      no automatic mark; flagged for the teacher (P8-07)
-- A question left blank scores 0 and isn't flagged.
-- The final mark is the teacher's mark when there is one (P8-07), else the
-- automatic one.

CREATE TABLE public.attempt_question_marks (
  attempt_id    uuid NOT NULL REFERENCES public.assessment_attempts(id) ON DELETE CASCADE,
  question_id   uuid NOT NULL,
  max_marks     integer NOT NULL,
  auto_marks    numeric(6,1),
  needs_review  boolean NOT NULL DEFAULT false,
  manual_marks  numeric(6,1) CHECK (manual_marks IS NULL OR manual_marks >= 0),
  feedback      text CHECK (feedback IS NULL OR char_length(feedback) <= 2000),
  marked_by     uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  marked_at     timestamptz,
  PRIMARY KEY (attempt_id, question_id),
  CHECK (manual_marks IS NULL OR manual_marks <= max_marks)
);
ALTER TABLE public.attempt_question_marks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.attempt_question_marks FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.attempt_question_marks TO service_role;

CREATE OR REPLACE FUNCTION public.normalise_answer_text(p_text text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT lower(regexp_replace(btrim(coalesce(p_text, '')), '\s+', ' ', 'g'));
$$;

-- One question's automatic mark: {"marks": number|null, "review": bool}.
CREATE OR REPLACE FUNCTION public.auto_mark_answer(p_type text, p_body jsonb, p_max integer, p_answer jsonb)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_correct integer;
  v_right integer;
  v_wrong integer;
  v_text text;
  v_num numeric;
BEGIN
  IF p_type = 'long_answer' THEN
    RETURN jsonb_build_object('marks', NULL, 'review',
      char_length(btrim(coalesce(p_answer->>'text', ''))) > 0);
  END IF;
  IF p_type IN ('multiple_choice', 'multiple_select') THEN
    IF p_answer IS NULL OR coalesce(jsonb_array_length(p_answer->'selected'), 0) = 0 THEN
      RETURN jsonb_build_object('marks', 0, 'review', false);
    END IF;
    SELECT count(*) FILTER (WHERE (o->>'correct')::boolean) INTO v_correct
    FROM jsonb_array_elements(p_body->'options') o;
    SELECT count(*) FILTER (WHERE (p_body->'options'->(x::text::integer)->>'correct')::boolean),
           count(*) FILTER (WHERE NOT (p_body->'options'->(x::text::integer)->>'correct')::boolean)
      INTO v_right, v_wrong
    FROM (SELECT DISTINCT x FROM jsonb_array_elements(p_answer->'selected') x) d;
    IF p_type = 'multiple_choice' THEN
      RETURN jsonb_build_object('marks', CASE WHEN v_right = 1 AND v_wrong = 0 THEN p_max ELSE 0 END, 'review', false);
    END IF;
    RETURN jsonb_build_object('marks',
      floor(greatest(0, (v_right - v_wrong))::numeric * p_max / greatest(v_correct, 1) * 2) / 2,
      'review', false);
  END IF;
  IF p_type = 'true_false' THEN
    IF p_answer IS NULL OR jsonb_typeof(p_answer->'value') <> 'boolean' THEN
      RETURN jsonb_build_object('marks', 0, 'review', false);
    END IF;
    RETURN jsonb_build_object('marks',
      CASE WHEN (p_answer->>'value')::boolean = (p_body->>'answer')::boolean THEN p_max ELSE 0 END, 'review', false);
  END IF;
  v_text := btrim(coalesce(p_answer->>'text', ''));
  IF v_text = '' THEN RETURN jsonb_build_object('marks', 0, 'review', false); END IF;
  IF p_type = 'short_answer' THEN
    IF EXISTS (SELECT 1 FROM jsonb_array_elements_text(p_body->'accepted') a
               WHERE public.normalise_answer_text(a) = public.normalise_answer_text(v_text)) THEN
      RETURN jsonb_build_object('marks', p_max, 'review', false);
    END IF;
    RETURN jsonb_build_object('marks', 0, 'review', true);
  END IF;
  -- numeric
  v_text := replace(replace(v_text, ' ', ''), ',', '.');
  IF v_text !~ '^[-+]?(\d+\.?\d*|\.\d+)$' THEN
    RETURN jsonb_build_object('marks', 0, 'review', true);
  END IF;
  v_num := v_text::numeric;
  RETURN jsonb_build_object('marks',
    CASE WHEN abs(v_num - (p_body->>'value')::numeric) <= coalesce((p_body->>'tolerance')::numeric, 0)
         THEN p_max ELSE 0 END, 'review', false);
END;
$$;

-- Mark (or re-mark) a handed-in attempt automatically. Teacher marks stay.
CREATE OR REPLACE FUNCTION public.auto_mark_attempt(p_attempt_id uuid)
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_t public.assessment_attempts%ROWTYPE;
  v_q jsonb;
  v_m jsonb;
  v_n integer := 0;
BEGIN
  SELECT * INTO v_t FROM public.assessment_attempts WHERE id = p_attempt_id;
  IF NOT FOUND OR v_t.submitted_at IS NULL THEN RETURN 0; END IF;
  FOR v_q IN SELECT q FROM jsonb_array_elements(public.sitting_content(v_t.sitting_id)->'questions') q LOOP
    v_m := public.auto_mark_answer(v_q->>'type', v_q->'body', (v_q->>'marks')::integer,
             (SELECT answer FROM public.attempt_answers WHERE attempt_id = v_t.id AND question_id = (v_q->>'id')::uuid));
    INSERT INTO public.attempt_question_marks (attempt_id, question_id, max_marks, auto_marks, needs_review)
    VALUES (v_t.id, (v_q->>'id')::uuid, (v_q->>'marks')::integer, (v_m->>'marks')::numeric, (v_m->>'review')::boolean)
    ON CONFLICT (attempt_id, question_id) DO UPDATE
      SET max_marks = EXCLUDED.max_marks, auto_marks = EXCLUDED.auto_marks,
          needs_review = EXCLUDED.needs_review AND attempt_question_marks.manual_marks IS NULL;
    v_n := v_n + 1;
  END LOOP;
  RETURN v_n;
END;
$$;
REVOKE ALL ON FUNCTION public.auto_mark_attempt(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.attempt_handed_in_trigger()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.auto_mark_attempt(NEW.id);
  RETURN NEW;
END;
$$;

CREATE TRIGGER assessment_attempts_auto_mark
AFTER UPDATE OF submitted_at ON public.assessment_attempts
FOR EACH ROW
WHEN (OLD.submitted_at IS NULL AND NEW.submitted_at IS NOT NULL)
EXECUTE FUNCTION public.attempt_handed_in_trigger();

-- Staff who may see and mark a sitting's work.
CREATE OR REPLACE FUNCTION public.can_mark_sitting(p_sitting_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.assessment_sittings st
    JOIN public.assessments a ON a.id = st.assessment_id
    WHERE st.id = p_sitting_id
      AND (public.is_school_admin(a.institution_id)
           OR public.teaches_class_subject(st.class_id, a.subject_code))
  );
$$;
REVOKE ALL ON FUNCTION public.can_mark_sitting(uuid) FROM PUBLIC, anon, authenticated;

-- Close time-up attempts in this sitting and mark anything not yet marked.
CREATE OR REPLACE FUNCTION public.mark_sitting(p_sitting_id uuid)
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id uuid;
  v_n integer := 0;
BEGIN
  IF NOT public.can_mark_sitting(p_sitting_id) THEN
    RAISE EXCEPTION 'Sitting not found' USING ERRCODE = 'LBR03';
  END IF;
  UPDATE public.assessment_attempts SET submitted_at = deadline_at, submit_reason = 'time_up'
  WHERE sitting_id = p_sitting_id AND submitted_at IS NULL AND now() > deadline_at + interval '30 seconds';
  FOR v_id IN
    SELECT t.id FROM public.assessment_attempts t
    WHERE t.sitting_id = p_sitting_id AND t.submitted_at IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM public.attempt_question_marks m WHERE m.attempt_id = t.id)
  LOOP
    PERFORM public.auto_mark_attempt(v_id);
    v_n := v_n + 1;
  END LOOP;
  RETURN v_n;
END;
$$;
REVOKE ALL ON FUNCTION public.mark_sitting(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_sitting(uuid) TO authenticated;

-- Each learner's state and totals in a sitting, for staff.
CREATE OR REPLACE FUNCTION public.sitting_results(p_sitting_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_total integer;
BEGIN
  IF NOT public.can_mark_sitting(p_sitting_id) THEN
    RAISE EXCEPTION 'Sitting not found' USING ERRCODE = 'LBR03';
  END IF;
  v_total := (public.sitting_content(p_sitting_id)->>'total_marks')::integer;
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'learner_id', l.id,
      'name', coalesce(nullif(btrim(l.preferred_name), ''), l.first_name) || ' ' || l.last_name,
      'attempt_id', t.id,
      'started_at', t.started_at,
      'submitted_at', t.submitted_at,
      'submit_reason', t.submit_reason,
      'total_marks', v_total,
      'score', (SELECT sum(coalesce(m.manual_marks, m.auto_marks)) FROM public.attempt_question_marks m WHERE m.attempt_id = t.id),
      'to_review', (SELECT count(*) FROM public.attempt_question_marks m
                    WHERE m.attempt_id = t.id AND m.manual_marks IS NULL
                      AND (m.needs_review OR m.auto_marks IS NULL)))
      ORDER BY l.last_name, l.first_name)
    FROM public.assessment_sittings st
    JOIN public.class_memberships cm ON cm.class_id = st.class_id
    JOIN public.learners l ON l.id = cm.learner_id
    LEFT JOIN public.assessment_attempts t ON t.sitting_id = st.id AND t.learner_id = l.id
    WHERE st.id = p_sitting_id AND (t.id IS NOT NULL OR public.sitting_eligible(st.id, l.id))
  ), '[]'::jsonb);
END;
$$;
REVOKE ALL ON FUNCTION public.sitting_results(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sitting_results(uuid) TO authenticated;
