-- P7-04: Homework status and progress tracking.
--
-- Needs P2-03 .. P7-03 first.
-- Apply through Lovable (see db/pending/README.md). Do not edit drizzle/ by hand.
-- Not yet covered by automated tests.
--
-- One learner's state on one assignment, worked out from what actually
-- happened and the deadline:
--   not_started  nothing saved yet, still before the due time
--   in_progress  a draft is saved, still before the due time
--   overdue      nothing handed in and the due time has passed
--   submitted    handed in on time, waiting for the teacher
--   late         handed in after the due time, waiting for the teacher
--   returned     sent back for correction
--   marked       the mark has been released (an unreleased mark stays "submitted"/"late")

CREATE OR REPLACE FUNCTION public.homework_state(p_assignment_id uuid, p_learner_id uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT CASE
    WHEN s.status = 'marked' THEN 'marked'
    WHEN s.status = 'returned' THEN 'returned'
    WHEN s.status = 'submitted' THEN CASE WHEN s.is_late THEN 'late' ELSE 'submitted' END
    WHEN now() > a.due_at THEN 'overdue'
    WHEN s.status = 'draft' THEN 'in_progress'
    ELSE 'not_started'
  END
  FROM public.assignments a
  LEFT JOIN public.submissions s ON s.assignment_id = a.id AND s.learner_id = p_learner_id
  WHERE a.id = p_assignment_id;
$$;
REVOKE ALL ON FUNCTION public.homework_state(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- A learner's homework, for the learner themself or a linked parent.
CREATE OR REPLACE FUNCTION public.learner_homework(p_learner_id uuid)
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
      'assignment_id', a.id, 'title', a.title, 'subject_name', sub.name, 'due_at', a.due_at,
      'state', public.homework_state(a.id, p_learner_id), 'submitted_at', s.submitted_at,
      'max_marks', a.max_marks,
      -- Only a released mark.
      'score', (SELECT m.score FROM public.submission_marks m
                WHERE m.submission_id = s.id AND m.version = s.version AND m.released_at IS NOT NULL AND s.status = 'marked')
    ) ORDER BY a.due_at DESC)
    FROM public.assignments a
    JOIN public.subjects sub ON sub.code = a.subject_code
    LEFT JOIN public.submissions s ON s.assignment_id = a.id AND s.learner_id = p_learner_id
    WHERE a.status = 'published' AND a.release_at <= now()
      -- Set for them now, or something they already handed in.
      AND (public.assignment_visible_to_learner(a.id, p_learner_id) OR coalesce(s.version, 0) > 0)
  ), '[]'::jsonb);
END;
$$;
REVOKE ALL ON FUNCTION public.learner_homework(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.learner_homework(uuid) TO authenticated;

-- Where each learner stands on each published assignment the teacher manages.
CREATE OR REPLACE FUNCTION public.teacher_homework_progress()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'assignment_id', a.id, 'title', a.title, 'due_at', a.due_at, 'released', a.release_at <= now(),
    'to_mark', (SELECT count(*) FROM public.submissions s
                WHERE s.assignment_id = a.id AND s.status = 'submitted'
                  AND NOT EXISTS (SELECT 1 FROM public.submission_marks m
                                  WHERE m.submission_id = s.id AND m.version = s.version)),
    'learners', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'learner_id', l.id, 'name', coalesce(l.preferred_name, l.first_name) || ' ' || l.last_name,
        'state', public.homework_state(a.id, l.id)) ORDER BY l.last_name, l.first_name)
      FROM public.learners l
      WHERE l.id IN (
        SELECT cm.learner_id FROM public.assignment_targets t
        JOIN public.class_memberships cm ON cm.class_id = t.class_id AND cm.ended_on IS NULL
        WHERE t.assignment_id = a.id AND public.assignment_targets_learner(a.id, cm.learner_id)
        UNION
        SELECT s.learner_id FROM public.submissions s WHERE s.assignment_id = a.id AND s.version > 0
      )), '[]'::jsonb)
  ) ORDER BY a.due_at DESC), '[]'::jsonb)
  FROM public.assignments a
  WHERE a.status = 'published' AND public.can_manage_assignment(a.id);
$$;
REVOKE ALL ON FUNCTION public.teacher_homework_progress() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.teacher_homework_progress() TO authenticated;
