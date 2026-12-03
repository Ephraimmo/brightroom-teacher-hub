-- P8-05: Autosave and submission recovery.
--
-- Needs P8-04 first. Apply through Lovable (see db/pending/README.md).
-- Not yet covered by automated tests.
--
-- The exam screen keeps a copy of every answer on the device and sends
-- changes with an increasing sequence number. The server keeps, per
-- question, the highest sequence it has seen, so a retried or late save can
-- never overwrite a newer answer. All save and hand-in times are the
-- server's. An attempt that runs out of time without being handed in counts
-- as handed in at its deadline (reason time_up); close_overdue_attempts()
-- writes that down and can run on a schedule.

ALTER TABLE public.attempt_answers ADD COLUMN client_seq bigint NOT NULL DEFAULT 0;
ALTER TABLE public.assessment_attempts ADD COLUMN last_saved_at timestamptz;

DROP FUNCTION public.save_answers(uuid, jsonb);

-- Save answers ({question_id: answer}) sent with sequence number p_seq.
-- Returns the server's save time and which questions were taken (older
-- sequence numbers are skipped, not errors).
CREATE OR REPLACE FUNCTION public.save_answers(p_attempt_id uuid, p_answers jsonb, p_seq bigint DEFAULT 0)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_t public.assessment_attempts%ROWTYPE;
  v_c jsonb;
  v_key text;
  v_val jsonb;
  v_q jsonb;
  v_taken text[] := '{}';
  v_row_seq bigint;
BEGIN
  SELECT * INTO v_t FROM public.my_attempt(p_attempt_id);
  IF v_t.id IS NULL THEN
    RAISE EXCEPTION 'Attempt not found' USING ERRCODE = 'LBR03';
  END IF;
  IF v_t.submitted_at IS NOT NULL OR now() > v_t.deadline_at + interval '30 seconds' THEN
    RAISE EXCEPTION 'No more changes' USING ERRCODE = 'LBRE2';
  END IF;
  IF p_answers IS NULL OR jsonb_typeof(p_answers) <> 'object' OR p_seq IS NULL OR p_seq < 0 THEN
    RAISE EXCEPTION 'Bad answers' USING ERRCODE = 'LBRE3';
  END IF;
  v_c := public.sitting_content(v_t.sitting_id);
  FOR v_key, v_val IN SELECT * FROM jsonb_each(p_answers) LOOP
    SELECT q INTO v_q FROM jsonb_array_elements(v_c->'questions') q WHERE q->>'id' = v_key;
    IF v_q IS NULL OR NOT public.answer_shape_ok(v_q->>'type',
         coalesce(jsonb_array_length(v_q->'body'->'options'), 0), v_val) THEN
      RAISE EXCEPTION 'Bad answer' USING ERRCODE = 'LBRE3', HINT = v_key;
    END IF;
    SELECT client_seq INTO v_row_seq FROM public.attempt_answers
    WHERE attempt_id = v_t.id AND question_id = v_key::uuid FOR UPDATE;
    IF v_row_seq IS NULL OR p_seq >= v_row_seq THEN
      INSERT INTO public.attempt_answers (attempt_id, question_id, answer, client_seq)
      VALUES (v_t.id, v_key::uuid, v_val, p_seq)
      ON CONFLICT (attempt_id, question_id) DO UPDATE
        SET answer = EXCLUDED.answer, client_seq = EXCLUDED.client_seq, saved_at = now();
      v_taken := v_taken || v_key;
    END IF;
    v_row_seq := NULL;
  END LOOP;
  UPDATE public.assessment_attempts SET last_saved_at = now() WHERE id = v_t.id;
  RETURN jsonb_build_object('saved_at', now(), 'taken', to_jsonb(v_taken));
END;
$$;
REVOKE ALL ON FUNCTION public.save_answers(uuid, jsonb, bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_answers(uuid, jsonb, bigint) TO authenticated;

-- When the attempt counts as handed in: the real time, or the deadline once
-- the grace period has passed without a hand-in.
CREATE OR REPLACE FUNCTION public.attempt_submitted_at(p_attempt public.assessment_attempts)
RETURNS timestamptz
LANGUAGE sql
STABLE
AS $$
  SELECT coalesce(p_attempt.submitted_at,
                  CASE WHEN now() > p_attempt.deadline_at + interval '30 seconds' THEN p_attempt.deadline_at END);
$$;

-- Write down time-up hand-ins. Safe to run any time (e.g. every minute).
CREATE OR REPLACE FUNCTION public.close_overdue_attempts()
RETURNS integer
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH closed AS (
    UPDATE public.assessment_attempts
    SET submitted_at = deadline_at, submit_reason = 'time_up'
    WHERE submitted_at IS NULL AND now() > deadline_at + interval '30 seconds'
    RETURNING 1
  )
  SELECT count(*)::integer FROM closed;
$$;
REVOKE ALL ON FUNCTION public.close_overdue_attempts() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.close_overdue_attempts() TO service_role;

-- Hand in: also records time-up when the learner's device was offline.
CREATE OR REPLACE FUNCTION public.submit_attempt(p_attempt_id uuid)
RETURNS timestamptz
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_t public.assessment_attempts%ROWTYPE;
  v_at timestamptz;
BEGIN
  SELECT * INTO v_t FROM public.my_attempt(p_attempt_id);
  IF v_t.id IS NULL THEN
    RAISE EXCEPTION 'Attempt not found' USING ERRCODE = 'LBR03';
  END IF;
  IF v_t.submitted_at IS NOT NULL THEN RETURN v_t.submitted_at; END IF;
  v_at := CASE WHEN now() > v_t.deadline_at + interval '30 seconds' THEN v_t.deadline_at ELSE now() END;
  UPDATE public.assessment_attempts
  SET submitted_at = v_at,
      submit_reason = CASE WHEN now() > deadline_at THEN 'time_up' ELSE 'learner' END
  WHERE id = v_t.id AND submitted_at IS NULL;
  RETURN v_at;
END;
$$;

-- The paper again, now saying when it counts as handed in and the last save.
CREATE OR REPLACE FUNCTION public.attempt_paper(p_attempt_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_t public.assessment_attempts%ROWTYPE;
  v_c jsonb;
  v_rules jsonb;
BEGIN
  SELECT * INTO v_t FROM public.my_attempt(p_attempt_id);
  IF v_t.id IS NULL THEN
    RAISE EXCEPTION 'Attempt not found' USING ERRCODE = 'LBR03';
  END IF;
  v_c := public.sitting_content(v_t.sitting_id);
  v_rules := coalesce(v_c->'rules', '{}'::jsonb);
  RETURN jsonb_build_object(
    'attempt', jsonb_build_object(
      'id', v_t.id, 'sitting_id', v_t.sitting_id, 'started_at', v_t.started_at,
      'deadline_at', v_t.deadline_at, 'submitted_at', public.attempt_submitted_at(v_t),
      'last_saved_at', v_t.last_saved_at, 'server_now', now(),
      'title', v_c->>'title', 'instructions', v_c->>'instructions',
      'total_marks', (v_c->>'total_marks')::integer,
      'allow_back', coalesce((v_rules->>'allow_back')::boolean, true)),
    'questions', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', q->>'id', 'type', q->>'type', 'prompt', q->>'prompt', 'marks', (q->>'marks')::integer,
        'options', CASE WHEN q->>'type' IN ('multiple_choice', 'multiple_select') THEN (
          SELECT jsonb_agg(jsonb_build_object('index', o.i - 1, 'text', o.opt->>'text')
                           ORDER BY CASE WHEN coalesce((v_rules->>'shuffle_options')::boolean, false)
                                         THEN md5(v_t.id::text || (q->>'id') || o.i::text) ELSE lpad(o.i::text, 4, '0') END)
          FROM jsonb_array_elements(q->'body'->'options') WITH ORDINALITY o(opt, i))
          ELSE NULL END)
        ORDER BY CASE WHEN coalesce((v_rules->>'shuffle_questions')::boolean, false)
                      THEN md5(v_t.id::text || (q->>'id')) ELSE lpad(n::text, 4, '0') END)
      FROM jsonb_array_elements(v_c->'questions') WITH ORDINALITY x(q, n)), '[]'::jsonb),
    'answers', coalesce((
      SELECT jsonb_object_agg(a.question_id::text, a.answer)
      FROM public.attempt_answers a WHERE a.attempt_id = v_t.id), '{}'::jsonb),
    'seqs', coalesce((
      SELECT jsonb_object_agg(a.question_id::text, a.client_seq)
      FROM public.attempt_answers a WHERE a.attempt_id = v_t.id), '{}'::jsonb)
  );
END;
$$;

-- my_sittings() with the time-up rule applied.
CREATE OR REPLACE FUNCTION public.my_sittings()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_learner uuid := public.my_learner_id();
BEGIN
  IF v_learner IS NULL THEN RETURN '[]'::jsonb; END IF;
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'id', st.id, 'title', v.content->>'title', 'kind', v.content->>'kind',
      'subject_name', s.name, 'instructions', v.content->>'instructions',
      'duration_minutes', public.sitting_minutes(st.id, v_learner),
      'total_marks', (v.content->>'total_marks')::integer,
      'question_count', jsonb_array_length(v.content->'questions'),
      'opens_at', st.opens_at, 'closes_at', st.closes_at, 'late_entry_minutes', st.late_entry_minutes,
      'access', public.sitting_access(st.id, v_learner),
      'attempt_id', t.id, 'deadline_at', t.deadline_at,
      'submitted_at', CASE WHEN t.id IS NULL THEN NULL ELSE public.attempt_submitted_at(t) END) ORDER BY st.opens_at)
    FROM public.assessment_sittings st
    JOIN public.assessments a ON a.id = st.assessment_id
    JOIN public.assessment_versions v ON v.assessment_id = st.assessment_id AND v.version = st.assessment_version
    JOIN public.subjects s ON s.code = a.subject_code
    LEFT JOIN public.assessment_attempts t ON t.sitting_id = st.id AND t.learner_id = v_learner
    WHERE public.sitting_eligible(st.id, v_learner)
      AND st.closes_at > now() - interval '30 days'
  ), '[]'::jsonb);
END;
$$;
