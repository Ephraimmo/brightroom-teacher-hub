-- P8-07: Manual marking and moderation.
--
-- Needs P8-06 first. Apply through Lovable (see db/pending/README.md).
-- Not yet covered by automated tests.
--
-- The class's subject teacher or a school admin marks written answers (and
-- may override any automatic mark), in half-mark steps, with feedback per
-- question and overall. Every mark change is kept in exam_mark_changes
-- (who, when, before, after, reason) and in the audit log. Once a sitting's
-- results are released, changing a mark is moderation: it needs a reason.
-- A sitting's results reach learners only when released (P8-08), and they
-- can't be released while answers still wait for a teacher. Release can be
-- withdrawn.
--
-- Error codes the app understands:
--   LBRM1  a detail is invalid (HINT names it: marks, feedback)
--   LBRM2  results are released: give a reason for the change
--   LBRM3  answers still need marking (HINT: how many)
--   LBR03  not found or not yours to mark

ALTER TABLE public.assessment_attempts ADD COLUMN feedback text
  CHECK (feedback IS NULL OR char_length(feedback) <= 4000);
ALTER TABLE public.assessment_sittings ADD COLUMN results_released_at timestamptz;
ALTER TABLE public.assessment_sittings ADD COLUMN results_released_by uuid REFERENCES auth.users(id) ON DELETE SET NULL;

CREATE TABLE public.exam_mark_changes (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  attempt_id   uuid NOT NULL REFERENCES public.assessment_attempts(id) ON DELETE CASCADE,
  question_id  uuid NOT NULL,
  before_marks numeric(6,1),
  after_marks  numeric(6,1),
  reason       text CHECK (reason IS NULL OR char_length(reason) <= 500),
  moderation   boolean NOT NULL DEFAULT false,
  changed_by   uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  changed_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX exam_mark_changes_attempt_idx ON public.exam_mark_changes (attempt_id, changed_at);
ALTER TABLE public.exam_mark_changes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.exam_mark_changes FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.exam_mark_changes TO service_role;

CREATE OR REPLACE FUNCTION public.attempt_institution(p_attempt_id uuid)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT st.institution_id FROM public.assessment_attempts t
  JOIN public.assessment_sittings st ON st.id = t.sitting_id WHERE t.id = p_attempt_id;
$$;
REVOKE ALL ON FUNCTION public.attempt_institution(uuid) FROM PUBLIC, anon, authenticated;

-- Give (or clear, with NULL) the teacher's mark and feedback for one answer.
CREATE OR REPLACE FUNCTION public.set_exam_mark(
  p_attempt_id uuid,
  p_question_id uuid,
  p_marks numeric,
  p_feedback text,
  p_reason text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_t public.assessment_attempts%ROWTYPE;
  v_st public.assessment_sittings%ROWTYPE;
  v_m public.attempt_question_marks%ROWTYPE;
  v_before numeric;
  v_after numeric;
  v_released boolean;
BEGIN
  SELECT * INTO v_t FROM public.assessment_attempts WHERE id = p_attempt_id;
  IF NOT FOUND OR v_t.submitted_at IS NULL OR NOT public.can_mark_sitting(v_t.sitting_id) THEN
    RAISE EXCEPTION 'Attempt not found' USING ERRCODE = 'LBR03';
  END IF;
  SELECT * INTO v_st FROM public.assessment_sittings WHERE id = v_t.sitting_id;
  SELECT * INTO v_m FROM public.attempt_question_marks
  WHERE attempt_id = v_t.id AND question_id = p_question_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Question not found' USING ERRCODE = 'LBR03';
  END IF;
  IF p_marks IS NOT NULL AND (p_marks < 0 OR p_marks > v_m.max_marks OR p_marks * 2 <> floor(p_marks * 2)) THEN
    RAISE EXCEPTION 'Invalid marks' USING ERRCODE = 'LBRM1', HINT = 'marks';
  END IF;
  IF char_length(coalesce(p_feedback, '')) > 2000 THEN
    RAISE EXCEPTION 'Feedback too long' USING ERRCODE = 'LBRM1', HINT = 'feedback';
  END IF;
  v_released := v_st.results_released_at IS NOT NULL;
  v_before := coalesce(v_m.manual_marks, v_m.auto_marks);
  v_after := coalesce(p_marks, v_m.auto_marks);
  IF v_released AND v_before IS DISTINCT FROM v_after AND char_length(btrim(coalesce(p_reason, ''))) < 3 THEN
    RAISE EXCEPTION 'Give a reason' USING ERRCODE = 'LBRM2';
  END IF;

  UPDATE public.attempt_question_marks
  SET manual_marks = p_marks,
      feedback = nullif(btrim(coalesce(p_feedback, '')), ''),
      needs_review = CASE WHEN p_marks IS NULL THEN needs_review ELSE false END,
      marked_by = auth.uid(), marked_at = now()
  WHERE attempt_id = v_t.id AND question_id = p_question_id;

  IF v_before IS DISTINCT FROM v_after THEN
    INSERT INTO public.exam_mark_changes (attempt_id, question_id, before_marks, after_marks, reason, moderation, changed_by)
    VALUES (v_t.id, p_question_id, v_before, v_after, nullif(btrim(coalesce(p_reason, '')), ''), v_released, auth.uid());
    INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id, before, after)
    VALUES (auth.uid(), CASE WHEN public.is_school_admin(v_st.institution_id) THEN 'school_admin' ELSE 'teacher' END,
            v_st.institution_id, CASE WHEN v_released THEN 'exam.moderate' ELSE 'exam.mark' END,
            'assessment_attempt', v_t.id::text,
            jsonb_build_object('question', p_question_id, 'marks', v_before),
            jsonb_build_object('question', p_question_id, 'marks', v_after, 'reason', nullif(btrim(coalesce(p_reason, '')), '')));
  END IF;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.set_exam_mark(uuid, uuid, numeric, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_exam_mark(uuid, uuid, numeric, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.set_attempt_feedback(p_attempt_id uuid, p_feedback text)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_t public.assessment_attempts%ROWTYPE;
BEGIN
  SELECT * INTO v_t FROM public.assessment_attempts WHERE id = p_attempt_id;
  IF NOT FOUND OR v_t.submitted_at IS NULL OR NOT public.can_mark_sitting(v_t.sitting_id) THEN
    RAISE EXCEPTION 'Attempt not found' USING ERRCODE = 'LBR03';
  END IF;
  IF char_length(coalesce(p_feedback, '')) > 4000 THEN
    RAISE EXCEPTION 'Feedback too long' USING ERRCODE = 'LBRM1', HINT = 'feedback';
  END IF;
  UPDATE public.assessment_attempts SET feedback = nullif(btrim(coalesce(p_feedback, '')), '') WHERE id = v_t.id;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.set_attempt_feedback(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_attempt_feedback(uuid, text) TO authenticated;

-- Release (true) or withdraw (false) a sitting's results.
CREATE OR REPLACE FUNCTION public.set_sitting_release(p_sitting_id uuid, p_release boolean)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_st public.assessment_sittings%ROWTYPE;
  v_waiting integer;
BEGIN
  SELECT * INTO v_st FROM public.assessment_sittings WHERE id = p_sitting_id FOR UPDATE;
  IF NOT FOUND OR NOT public.can_mark_sitting(p_sitting_id) THEN
    RAISE EXCEPTION 'Sitting not found' USING ERRCODE = 'LBR03';
  END IF;
  IF (v_st.results_released_at IS NOT NULL) = coalesce(p_release, false) THEN RETURN false; END IF;
  IF p_release THEN
    PERFORM public.mark_sitting(p_sitting_id);
    SELECT count(*) INTO v_waiting
    FROM public.attempt_question_marks m
    JOIN public.assessment_attempts t ON t.id = m.attempt_id
    WHERE t.sitting_id = p_sitting_id AND m.manual_marks IS NULL AND (m.needs_review OR m.auto_marks IS NULL);
    IF v_waiting > 0 THEN
      RAISE EXCEPTION 'Answers still need marking' USING ERRCODE = 'LBRM3', HINT = v_waiting::text;
    END IF;
  END IF;
  UPDATE public.assessment_sittings
  SET results_released_at = CASE WHEN p_release THEN now() END,
      results_released_by = CASE WHEN p_release THEN auth.uid() END
  WHERE id = v_st.id;
  PERFORM public.assessment_audit(v_st.institution_id,
    CASE WHEN p_release THEN 'exam.release' ELSE 'exam.withdraw_release' END, v_st.assessment_id,
    jsonb_build_object('sitting', v_st.id));
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.set_sitting_release(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_sitting_release(uuid, boolean) TO authenticated;

-- One learner's handed-in paper for marking: questions with the right answer,
-- their answer, marks, feedback and the change history.
CREATE OR REPLACE FUNCTION public.attempt_marking(p_attempt_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_t public.assessment_attempts%ROWTYPE;
  v_st public.assessment_sittings%ROWTYPE;
BEGIN
  SELECT * INTO v_t FROM public.assessment_attempts WHERE id = p_attempt_id;
  IF NOT FOUND OR v_t.submitted_at IS NULL OR NOT public.can_mark_sitting(v_t.sitting_id) THEN
    RAISE EXCEPTION 'Attempt not found' USING ERRCODE = 'LBR03';
  END IF;
  SELECT * INTO v_st FROM public.assessment_sittings WHERE id = v_t.sitting_id;
  RETURN jsonb_build_object(
    'attempt_id', v_t.id,
    'learner_name', (SELECT coalesce(nullif(btrim(l.preferred_name), ''), l.first_name) || ' ' || l.last_name
                     FROM public.learners l WHERE l.id = v_t.learner_id),
    'submitted_at', v_t.submitted_at,
    'submit_reason', v_t.submit_reason,
    'feedback', v_t.feedback,
    'released', v_st.results_released_at IS NOT NULL,
    'questions', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', q->>'id', 'number', n, 'type', q->>'type', 'prompt', q->>'prompt', 'marks', (q->>'marks')::integer,
        'body', q->'body',
        'answer', (SELECT a.answer FROM public.attempt_answers a WHERE a.attempt_id = v_t.id AND a.question_id = (q->>'id')::uuid),
        'auto_marks', m.auto_marks, 'manual_marks', m.manual_marks, 'needs_review', m.needs_review,
        'feedback', m.feedback) ORDER BY n)
      FROM jsonb_array_elements(public.sitting_content(v_t.sitting_id)->'questions') WITH ORDINALITY x(q, n)
      LEFT JOIN public.attempt_question_marks m ON m.attempt_id = v_t.id AND m.question_id = (q->>'id')::uuid), '[]'::jsonb),
    'changes', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'question_id', c.question_id, 'before', c.before_marks, 'after', c.after_marks, 'reason', c.reason,
        'moderation', c.moderation, 'at', c.changed_at,
        'by', coalesce(nullif(btrim(p.full_name), ''), 'Staff')) ORDER BY c.changed_at DESC)
      FROM public.exam_mark_changes c LEFT JOIN public.profiles p ON p.id = c.changed_by
      WHERE c.attempt_id = v_t.id), '[]'::jsonb)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.attempt_marking(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.attempt_marking(uuid) TO authenticated;

-- Staff list of sittings now says whether results are released.
CREATE OR REPLACE FUNCTION public.sitting_release_state(p_sitting_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT jsonb_build_object('released_at', st.results_released_at,
                            'can_mark', public.can_mark_sitting(st.id))
  FROM public.assessment_sittings st WHERE st.id = p_sitting_id AND public.can_mark_sitting(st.id);
$$;
REVOKE ALL ON FUNCTION public.sitting_release_state(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sitting_release_state(uuid) TO authenticated;
