-- P7-03: Teacher marking and feedback.
--
-- Needs P2-03 .. P7-02 first.
-- Apply through Lovable (see db/pending/README.md). Do not edit drizzle/ by hand.
-- Not yet covered by automated tests.
--
-- A teacher marks the latest handed-in version: a score, optional rubric
-- scores and a comment. The mark is private until the teacher releases it.
-- Instead of marking, the teacher can return the work for correction with a
-- comment; the learner hands in a new version and it is marked afresh. Each
-- version keeps its own mark. Every change is in the audit log with the
-- score before and after.
--
-- Who marks: a teacher currently teaching that subject to the learner's
-- class with "can mark" set (P3-10). School admins can read.
--
-- Error codes the app understands:
--   LBRM1  a score, rubric or comment is invalid (HINT names it)
--   LBRM2  there's nothing handed in to mark or release
--   LBR03  not found (or not yours to mark)

-- A rubric is a list of {"criterion": text, "marks": whole number}.
ALTER TABLE public.assignments ADD COLUMN rubric jsonb NOT NULL DEFAULT '[]'::jsonb;

CREATE TABLE public.submission_marks (
  submission_id   uuid NOT NULL REFERENCES public.submissions(id) ON DELETE CASCADE,
  version         integer NOT NULL,
  score           integer CHECK (score IS NULL OR score >= 0),
  rubric_scores   integer[],
  comment         text NOT NULL DEFAULT '' CHECK (char_length(comment) <= 5000),
  returned        boolean NOT NULL DEFAULT false,
  released_at     timestamptz,
  marked_by       uuid,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (submission_id, version),
  FOREIGN KEY (submission_id, version) REFERENCES public.submission_versions(submission_id, version)
);
ALTER TABLE public.submission_marks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.submission_marks FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.submission_marks TO service_role;

CREATE OR REPLACE FUNCTION public.can_mark_submission(p_submission_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_account_active(auth.uid()) AND EXISTS (
    SELECT 1
    FROM public.submissions s
    JOIN public.assignments a ON a.id = s.assignment_id
    JOIN public.teaching_assignments ta ON ta.class_id = s.class_id AND ta.subject_code = a.subject_code AND ta.can_mark
    JOIN public.institution_memberships m ON m.id = ta.membership_id
    JOIN public.institutions i ON i.id = a.institution_id
    WHERE s.id = p_submission_id AND m.user_id = auth.uid() AND m.status = 'active' AND i.status = 'active'
      AND ta.starts_on <= current_date AND (ta.ends_on IS NULL OR ta.ends_on >= current_date)
  );
$$;
REVOKE ALL ON FUNCTION public.can_mark_submission(uuid) FROM PUBLIC, anon, authenticated;

-- 1. Rubric -------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_assignment_rubric(p_assignment_id uuid, p_rubric jsonb)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_a public.assignments%ROWTYPE;
  v_item jsonb;
  v_total integer := 0;
BEGIN
  SELECT * INTO v_a FROM public.assignments WHERE id = p_assignment_id FOR UPDATE;
  IF NOT FOUND OR NOT public.can_manage_assignment(p_assignment_id) THEN
    RAISE EXCEPTION 'Assignment not found' USING ERRCODE = 'LBR03';
  END IF;
  IF p_rubric IS NULL OR jsonb_typeof(p_rubric) <> 'array' OR jsonb_array_length(p_rubric) > 20 THEN
    RAISE EXCEPTION 'Invalid rubric' USING ERRCODE = 'LBRM1', HINT = 'rubric';
  END IF;
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_rubric) LOOP
    IF char_length(btrim(coalesce(v_item->>'criterion', ''))) NOT BETWEEN 1 AND 150
       OR coalesce(v_item->>'marks', '') !~ '^[0-9]{1,4}$' OR (v_item->>'marks')::integer NOT BETWEEN 1 AND 1000 THEN
      RAISE EXCEPTION 'Invalid rubric row' USING ERRCODE = 'LBRM1', HINT = 'rubric';
    END IF;
    v_total := v_total + (v_item->>'marks')::integer;
  END LOOP;
  IF jsonb_array_length(p_rubric) > 0 AND v_a.max_marks IS NOT NULL AND v_total <> v_a.max_marks THEN
    RAISE EXCEPTION 'The rubric must add up to the marks' USING ERRCODE = 'LBRM1', HINT = 'rubric_total';
  END IF;
  -- Changing a rubric after marking would make old rubric scores meaningless.
  IF EXISTS (SELECT 1 FROM public.submission_marks sm JOIN public.submissions s ON s.id = sm.submission_id
             WHERE s.assignment_id = p_assignment_id AND sm.rubric_scores IS NOT NULL) AND p_rubric <> v_a.rubric THEN
    RAISE EXCEPTION 'Marking with this rubric has started' USING ERRCODE = 'LBRM1', HINT = 'rubric_used';
  END IF;
  UPDATE public.assignments SET rubric = p_rubric, updated_at = now() WHERE id = v_a.id;
  INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id, before, after)
  VALUES (auth.uid(), 'teacher', v_a.institution_id, 'assignment.rubric', 'assignment', v_a.id::text,
          jsonb_build_object('rubric', v_a.rubric), jsonb_build_object('rubric', p_rubric));
END;
$$;
REVOKE ALL ON FUNCTION public.set_assignment_rubric(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_assignment_rubric(uuid, jsonb) TO authenticated;

-- 2. Mark ----------------------------------------------------------------------------------------
-- Saves the mark for the latest handed-in version. It stays private until released
-- (a mark already released stays visible, and the change is audited).
CREATE OR REPLACE FUNCTION public.save_mark(
  p_submission_id uuid, p_score integer, p_rubric_scores integer[], p_comment text
)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_s public.submissions%ROWTYPE;
  v_a public.assignments%ROWTYPE;
  v_old public.submission_marks%ROWTYPE;
  v_score integer := p_score;
  v_n integer;
BEGIN
  SELECT * INTO v_s FROM public.submissions WHERE id = p_submission_id FOR UPDATE;
  IF NOT FOUND OR NOT public.can_mark_submission(p_submission_id) THEN
    RAISE EXCEPTION 'Submission not found' USING ERRCODE = 'LBR03';
  END IF;
  IF v_s.status NOT IN ('submitted', 'marked') OR v_s.version < 1 THEN
    RAISE EXCEPTION 'Nothing handed in to mark' USING ERRCODE = 'LBRM2';
  END IF;
  SELECT * INTO v_a FROM public.assignments WHERE id = v_s.assignment_id;
  IF char_length(coalesce(p_comment, '')) > 5000 THEN
    RAISE EXCEPTION 'Comment too long' USING ERRCODE = 'LBRM1', HINT = 'comment';
  END IF;
  IF p_rubric_scores IS NOT NULL THEN
    v_n := jsonb_array_length(v_a.rubric);
    IF v_n = 0 OR cardinality(p_rubric_scores) <> v_n OR EXISTS (
      SELECT 1 FROM generate_series(1, v_n) i
      WHERE p_rubric_scores[i] IS NULL OR p_rubric_scores[i] < 0
         OR p_rubric_scores[i] > ((v_a.rubric -> (i - 1)) ->> 'marks')::integer
    ) THEN
      RAISE EXCEPTION 'Invalid rubric scores' USING ERRCODE = 'LBRM1', HINT = 'rubric';
    END IF;
    v_score := (SELECT sum(x)::integer FROM unnest(p_rubric_scores) x);
  END IF;
  IF v_a.max_marks IS NOT NULL AND (v_score IS NULL OR v_score < 0 OR v_score > v_a.max_marks) THEN
    RAISE EXCEPTION 'Invalid score' USING ERRCODE = 'LBRM1', HINT = 'score';
  END IF;
  IF v_a.max_marks IS NULL AND p_rubric_scores IS NULL THEN
    v_score := NULL;  -- comment-only assignment
  END IF;

  SELECT * INTO v_old FROM public.submission_marks WHERE submission_id = v_s.id AND version = v_s.version;
  INSERT INTO public.submission_marks (submission_id, version, score, rubric_scores, comment, marked_by)
  VALUES (v_s.id, v_s.version, v_score, p_rubric_scores, coalesce(p_comment, ''), auth.uid())
  ON CONFLICT (submission_id, version) DO UPDATE SET
    score = EXCLUDED.score, rubric_scores = EXCLUDED.rubric_scores, comment = EXCLUDED.comment,
    returned = false, marked_by = auth.uid(), updated_at = now();
  INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id, before, after)
  VALUES (auth.uid(), 'teacher', v_a.institution_id, 'mark.save', 'submission', v_s.id::text,
          CASE WHEN v_old.submission_id IS NULL THEN NULL ELSE jsonb_build_object('score', v_old.score, 'version', v_old.version) END,
          jsonb_build_object('score', v_score, 'version', v_s.version, 'released', v_old.released_at IS NOT NULL));
END;
$$;
REVOKE ALL ON FUNCTION public.save_mark(uuid, integer, integer[], text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_mark(uuid, integer, integer[], text) TO authenticated;

-- 3. Release ----------------------------------------------------------------------------------------
-- Releases the saved mark of one submission. Returns false if already released.
CREATE OR REPLACE FUNCTION public.release_mark(p_submission_id uuid)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_s public.submissions%ROWTYPE;
  v_m public.submission_marks%ROWTYPE;
  v_school uuid;
BEGIN
  SELECT * INTO v_s FROM public.submissions WHERE id = p_submission_id FOR UPDATE;
  IF NOT FOUND OR NOT public.can_mark_submission(p_submission_id) THEN
    RAISE EXCEPTION 'Submission not found' USING ERRCODE = 'LBR03';
  END IF;
  SELECT * INTO v_m FROM public.submission_marks WHERE submission_id = v_s.id AND version = v_s.version;
  IF NOT FOUND OR v_s.status NOT IN ('submitted', 'marked') THEN
    RAISE EXCEPTION 'No mark to release' USING ERRCODE = 'LBRM2';
  END IF;
  IF v_m.released_at IS NOT NULL THEN RETURN false; END IF;
  UPDATE public.submission_marks SET released_at = now() WHERE submission_id = v_s.id AND version = v_s.version;
  UPDATE public.submissions SET status = 'marked', updated_at = now() WHERE id = v_s.id;
  SELECT institution_id INTO v_school FROM public.assignments WHERE id = v_s.assignment_id;
  INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id, after)
  VALUES (auth.uid(), 'teacher', v_school, 'mark.release', 'submission', v_s.id::text,
          jsonb_build_object('score', v_m.score, 'version', v_s.version));
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.release_mark(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.release_mark(uuid) TO authenticated;

-- Releases every saved, unreleased mark of an assignment that the caller may mark.
CREATE OR REPLACE FUNCTION public.release_assignment_marks(p_assignment_id uuid)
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
  FOR v_id IN
    SELECT s.id FROM public.submissions s
    JOIN public.submission_marks m ON m.submission_id = s.id AND m.version = s.version
    WHERE s.assignment_id = p_assignment_id AND s.status = 'submitted' AND m.released_at IS NULL
      AND public.can_mark_submission(s.id)
  LOOP
    IF public.release_mark(v_id) THEN v_n := v_n + 1; END IF;
  END LOOP;
  RETURN v_n;
END;
$$;
REVOKE ALL ON FUNCTION public.release_assignment_marks(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.release_assignment_marks(uuid) TO authenticated;

-- 4. Return for correction ------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.return_submission(p_submission_id uuid, p_comment text)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_s public.submissions%ROWTYPE;
  v_school uuid;
  v_comment text := btrim(coalesce(p_comment, ''));
BEGIN
  SELECT * INTO v_s FROM public.submissions WHERE id = p_submission_id FOR UPDATE;
  IF NOT FOUND OR NOT public.can_mark_submission(p_submission_id) THEN
    RAISE EXCEPTION 'Submission not found' USING ERRCODE = 'LBR03';
  END IF;
  IF v_s.status NOT IN ('submitted', 'marked') OR v_s.version < 1 THEN
    RAISE EXCEPTION 'Nothing handed in to return' USING ERRCODE = 'LBRM2';
  END IF;
  IF char_length(v_comment) NOT BETWEEN 3 AND 5000 THEN
    RAISE EXCEPTION 'Say what to correct' USING ERRCODE = 'LBRM1', HINT = 'comment';
  END IF;
  INSERT INTO public.submission_marks (submission_id, version, comment, returned, released_at, marked_by)
  VALUES (v_s.id, v_s.version, v_comment, true, now(), auth.uid())
  ON CONFLICT (submission_id, version) DO UPDATE SET
    score = NULL, rubric_scores = NULL, comment = EXCLUDED.comment, returned = true,
    released_at = now(), marked_by = auth.uid(), updated_at = now();
  UPDATE public.submissions SET status = 'returned', updated_at = now() WHERE id = v_s.id;
  SELECT institution_id INTO v_school FROM public.assignments WHERE id = v_s.assignment_id;
  INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id, after)
  VALUES (auth.uid(), 'teacher', v_school, 'mark.return', 'submission', v_s.id::text,
          jsonb_build_object('version', v_s.version));
END;
$$;
REVOKE ALL ON FUNCTION public.return_submission(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.return_submission(uuid, text) TO authenticated;

-- 5. What the marker sees --------------------------------------------------------------------------
-- Every targeted learner in the classes the caller teaches (all for school admins).
CREATE OR REPLACE FUNCTION public.assignment_marking(p_assignment_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_a public.assignments%ROWTYPE;
  v_admin boolean;
BEGIN
  SELECT * INTO v_a FROM public.assignments WHERE id = p_assignment_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Assignment not found' USING ERRCODE = 'LBR03';
  END IF;
  v_admin := public.is_school_admin(v_a.institution_id) OR public.is_platform_admin();
  IF NOT v_admin AND NOT EXISTS (
    SELECT 1 FROM public.assignment_targets t
    WHERE t.assignment_id = v_a.id AND public.teaches_class_subject(t.class_id, v_a.subject_code)
  ) THEN
    RAISE EXCEPTION 'Assignment not found' USING ERRCODE = 'LBR03';
  END IF;
  RETURN jsonb_build_object(
    'assignment_id', v_a.id, 'title', v_a.title, 'max_marks', v_a.max_marks, 'rubric', v_a.rubric,
    'due_at', v_a.due_at,
    'learners', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'learner_id', l.id, 'name', coalesce(l.preferred_name, l.first_name) || ' ' || l.last_name,
        'learner_number', l.learner_number, 'class_name', c.name,
        'submission_id', s.id, 'status', s.status, 'version', coalesce(s.version, 0),
        'submitted_at', s.submitted_at, 'late', coalesce(s.is_late, false),
        'text', v.body, 'files', public.files_json(coalesce(v.file_ids, ARRAY[]::uuid[])),
        'can_mark', s.id IS NOT NULL AND public.can_mark_submission(s.id),
        'mark', CASE WHEN m.submission_id IS NULL THEN NULL ELSE jsonb_build_object(
          'score', m.score, 'rubric_scores', m.rubric_scores, 'comment', m.comment,
          'returned', m.returned, 'released_at', m.released_at) END
      ) ORDER BY c.name, l.last_name, l.first_name)
      FROM (
        -- Learners it reaches now, plus anyone who already handed in.
        SELECT cm.learner_id, t.class_id FROM public.assignment_targets t
        JOIN public.class_memberships cm ON cm.class_id = t.class_id AND cm.ended_on IS NULL
        WHERE t.assignment_id = v_a.id AND public.assignment_targets_learner(v_a.id, cm.learner_id)
        UNION
        SELECT x.learner_id, x.class_id FROM public.submissions x WHERE x.assignment_id = v_a.id AND x.version > 0
      ) who
      JOIN public.learners l ON l.id = who.learner_id
      JOIN public.classes c ON c.id = who.class_id
      LEFT JOIN public.submissions s ON s.assignment_id = v_a.id AND s.learner_id = l.id
      -- Only handed-in versions: drafts stay private to the learner.
      LEFT JOIN public.submission_versions v ON v.submission_id = s.id AND v.version = s.version
      LEFT JOIN public.submission_marks m ON m.submission_id = s.id AND m.version = s.version
      WHERE v_admin OR public.teaches_class_subject(who.class_id, v_a.subject_code)
    ), '[]'::jsonb)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.assignment_marking(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.assignment_marking(uuid) TO authenticated;

-- 6. Released results, for the learner and linked parents -------------------------------------------
CREATE OR REPLACE FUNCTION public.learner_results(p_learner_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_account_active(auth.uid()) OR NOT (
    EXISTS (SELECT 1 FROM public.learners l WHERE l.id = p_learner_id AND l.user_id = auth.uid())
    OR public.is_linked_parent(p_learner_id)
  ) THEN
    RAISE EXCEPTION 'Learner not found' USING ERRCODE = 'LBR03';
  END IF;
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'assignment_id', a.id, 'title', a.title, 'subject_name', sub.name, 'max_marks', a.max_marks,
      'rubric', a.rubric, 'version', m.version, 'score', m.score, 'rubric_scores', m.rubric_scores,
      'comment', m.comment, 'returned', m.returned, 'released_at', m.released_at
    ) ORDER BY m.released_at DESC)
    FROM public.submissions s
    JOIN public.submission_marks m ON m.submission_id = s.id AND m.released_at IS NOT NULL
    JOIN public.assignments a ON a.id = s.assignment_id AND a.status = 'published'
    JOIN public.subjects sub ON sub.code = a.subject_code
    WHERE s.learner_id = p_learner_id
  ), '[]'::jsonb);
END;
$$;
REVOKE ALL ON FUNCTION public.learner_results(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.learner_results(uuid) TO authenticated;
