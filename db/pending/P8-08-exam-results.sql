-- P8-08: Results and student reports.
--
-- Needs P8-07 first. Apply through Lovable (see db/pending/README.md).
-- Not yet covered by automated tests.
--
-- A learner and their linked parents see a test's result once it's visible:
--   - the teacher released the sitting's results (P8-07), or
--   - the assessment says "release on hand-in" and nothing in that attempt
--     waits for a teacher (only auto-marked questions).
-- The result shows the mark, percentage, the South African achievement level
-- (CAPS 7-point scale), feedback, and per question the learner's answer, the
-- expected answer, marks and feedback. Until visible, they only see that it's
-- handed in. Staff see their classes' results through sitting_results().
-- Reports are exported in the app (CSV for a class, print/PDF for a learner).

-- CAPS achievement level for a percentage.
CREATE OR REPLACE FUNCTION public.achievement_level(p_percent numeric)
RETURNS integer
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN p_percent IS NULL THEN NULL
    WHEN p_percent >= 80 THEN 7
    WHEN p_percent >= 70 THEN 6
    WHEN p_percent >= 60 THEN 5
    WHEN p_percent >= 50 THEN 4
    WHEN p_percent >= 40 THEN 3
    WHEN p_percent >= 30 THEN 2
    ELSE 1
  END;
$$;

-- Is this attempt's result visible to the learner and their parents?
CREATE OR REPLACE FUNCTION public.attempt_result_visible(p_attempt_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT t.submitted_at IS NOT NULL AND (
    st.results_released_at IS NOT NULL
    OR (coalesce(public.sitting_content(st.id)->'rules'->>'release', 'manual') = 'on_submit'
        AND EXISTS (SELECT 1 FROM public.attempt_question_marks m WHERE m.attempt_id = t.id)
        AND NOT EXISTS (SELECT 1 FROM public.attempt_question_marks m
                        WHERE m.attempt_id = t.id AND m.manual_marks IS NULL
                          AND (m.needs_review OR m.auto_marks IS NULL))))
  FROM public.assessment_attempts t
  JOIN public.assessment_sittings st ON st.id = t.sitting_id
  WHERE t.id = p_attempt_id;
$$;
REVOKE ALL ON FUNCTION public.attempt_result_visible(uuid) FROM PUBLIC, anon, authenticated;

-- A learner's test and exam history: the learner themself or a linked parent.
CREATE OR REPLACE FUNCTION public.learner_exam_results(p_learner_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_learner uuid := coalesce(p_learner_id, public.my_learner_id());
BEGIN
  IF v_learner IS NULL OR NOT (v_learner = public.my_learner_id() OR public.is_linked_parent(v_learner)) THEN
    RAISE EXCEPTION 'Not found' USING ERRCODE = 'LBR03';
  END IF;
  RETURN jsonb_build_object(
    'learner_name', (SELECT coalesce(nullif(btrim(l.preferred_name), ''), l.first_name) || ' ' || l.last_name
                     FROM public.learners l WHERE l.id = v_learner),
    'results', coalesce((
      SELECT jsonb_agg(r ORDER BY r->>'submitted_at' DESC) FROM (
        SELECT jsonb_build_object(
          'attempt_id', t.id,
          'title', c.content->>'title',
          'kind', c.content->>'kind',
          'subject_name', s.name,
          'submitted_at', t.submitted_at,
          'total_marks', (c.content->>'total_marks')::integer,
          'visible', vis.ok,
          'released_at', CASE WHEN vis.ok THEN coalesce(st.results_released_at, t.submitted_at) END,
          'score', CASE WHEN vis.ok THEN sc.score END,
          'percent', CASE WHEN vis.ok THEN round(sc.score * 100 / nullif((c.content->>'total_marks')::numeric, 0)) END,
          'level', CASE WHEN vis.ok THEN public.achievement_level(sc.score * 100 / nullif((c.content->>'total_marks')::numeric, 0)) END,
          'feedback', CASE WHEN vis.ok THEN t.feedback END,
          'questions', CASE WHEN vis.ok THEN (
            SELECT jsonb_agg(jsonb_build_object(
              'number', n, 'type', q->>'type', 'prompt', q->>'prompt', 'marks', (q->>'marks')::integer,
              'body', q->'body',
              'answer', (SELECT a.answer FROM public.attempt_answers a
                         WHERE a.attempt_id = t.id AND a.question_id = (q->>'id')::uuid),
              'awarded', coalesce(m.manual_marks, m.auto_marks),
              'feedback', m.feedback) ORDER BY n)
            FROM jsonb_array_elements(c.content->'questions') WITH ORDINALITY x(q, n)
            LEFT JOIN public.attempt_question_marks m ON m.attempt_id = t.id AND m.question_id = (q->>'id')::uuid)
          END) AS r
        FROM public.assessment_attempts t
        JOIN public.assessment_sittings st ON st.id = t.sitting_id
        JOIN public.assessments a ON a.id = st.assessment_id
        JOIN public.subjects s ON s.code = a.subject_code
        CROSS JOIN LATERAL (SELECT public.sitting_content(st.id) AS content) c
        CROSS JOIN LATERAL (SELECT public.attempt_result_visible(t.id) AS ok) vis
        CROSS JOIN LATERAL (SELECT sum(coalesce(m.manual_marks, m.auto_marks)) AS score
                            FROM public.attempt_question_marks m WHERE m.attempt_id = t.id) sc
        WHERE t.learner_id = v_learner AND t.submitted_at IS NOT NULL
      ) rows
    ), '[]'::jsonb)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.learner_exam_results(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.learner_exam_results(uuid) TO authenticated;
