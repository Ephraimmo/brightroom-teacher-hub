-- P8-04: Student examination interface (attempts and answers).
--
-- Needs P8-03 first. Apply through Lovable (see db/pending/README.md).
-- Not yet covered by automated tests.
--
-- A learner starts a sitting while it's open (sitting_access = 'open'). That
-- creates one attempt with a server-set deadline: start + their minutes
-- (duration + extra time), but never after the sitting closes. Starting again
-- resumes the same attempt. The paper they get never contains the answers.
-- Question and option order is shuffled per attempt when the rules say so,
-- derived from the attempt id, so it's the same on every reload.
--
-- Answer shapes (by question type):
--   multiple_choice / multiple_select  {"selected": [original option index, ...]}
--   true_false                         {"value": true}
--   short_answer / numeric / long_answer  {"text": "..."}
--
-- Error codes the app understands:
--   LBRE1  you can't start now (HINT: the access state, e.g. upcoming, closed)
--   LBRE2  time is up or it's handed in; no more changes
--   LBRE3  an answer is the wrong shape (HINT: question id)
--   LBR03  not found

CREATE TABLE public.assessment_attempts (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sitting_id    uuid NOT NULL REFERENCES public.assessment_sittings(id) ON DELETE CASCADE,
  learner_id    uuid NOT NULL REFERENCES public.learners(id) ON DELETE CASCADE,
  started_at    timestamptz NOT NULL DEFAULT now(),
  deadline_at   timestamptz NOT NULL,
  submitted_at  timestamptz,
  submit_reason text CHECK (submit_reason IN ('learner', 'time_up')),
  UNIQUE (sitting_id, learner_id)
);

CREATE TABLE public.attempt_answers (
  attempt_id   uuid NOT NULL REFERENCES public.assessment_attempts(id) ON DELETE CASCADE,
  -- The question's id inside the frozen assessment version.
  question_id  uuid NOT NULL,
  answer       jsonb NOT NULL,
  saved_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (attempt_id, question_id)
);

ALTER TABLE public.assessment_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attempt_answers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.assessment_attempts, public.attempt_answers FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.assessment_attempts, public.attempt_answers TO service_role;

-- The frozen version a sitting uses.
CREATE OR REPLACE FUNCTION public.sitting_content(p_sitting_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT v.content
  FROM public.assessment_sittings st
  JOIN public.assessment_versions v ON v.assessment_id = st.assessment_id AND v.version = st.assessment_version
  WHERE st.id = p_sitting_id;
$$;
REVOKE ALL ON FUNCTION public.sitting_content(uuid) FROM PUBLIC, anon, authenticated;

-- Is this answer the right shape for the question type?
CREATE OR REPLACE FUNCTION public.answer_shape_ok(p_type text, p_option_count integer, p_answer jsonb)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN p_answer IS NULL OR jsonb_typeof(p_answer) <> 'object' THEN false
    WHEN p_type IN ('multiple_choice', 'multiple_select') THEN
      coalesce(jsonb_typeof(p_answer->'selected'), '') = 'array'
      AND jsonb_array_length(p_answer->'selected') <= greatest(p_option_count, 0)
      AND (p_type = 'multiple_select' OR jsonb_array_length(p_answer->'selected') <= 1)
      AND NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements(p_answer->'selected') x
        WHERE jsonb_typeof(x) <> 'number' OR (x)::text::numeric NOT IN (SELECT generate_series(0, p_option_count - 1)))
    WHEN p_type = 'true_false' THEN coalesce(jsonb_typeof(p_answer->'value'), '') IN ('boolean', 'null')
    ELSE coalesce(jsonb_typeof(p_answer->'text'), '') = 'string'
         AND char_length(p_answer->>'text') <= CASE WHEN p_type = 'long_answer' THEN 20000 ELSE 500 END
  END;
$$;

-- The caller's own attempt, or nothing.
CREATE OR REPLACE FUNCTION public.my_attempt(p_attempt_id uuid)
RETURNS public.assessment_attempts
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT t.* FROM public.assessment_attempts t
  WHERE t.id = p_attempt_id AND t.learner_id = public.my_learner_id();
$$;
REVOKE ALL ON FUNCTION public.my_attempt(uuid) FROM PUBLIC, anon, authenticated;

-- The paper as the learner sees it: no answers, in this attempt's order.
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
      'deadline_at', v_t.deadline_at, 'submitted_at', v_t.submitted_at, 'server_now', now(),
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
      FROM public.attempt_answers a WHERE a.attempt_id = v_t.id), '{}'::jsonb)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.attempt_paper(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.attempt_paper(uuid) TO authenticated;

-- Start, or resume, the caller's attempt. Returns the attempt id.
CREATE OR REPLACE FUNCTION public.start_attempt(p_sitting_id uuid)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_learner uuid := public.my_learner_id();
  v_existing uuid;
  v_access text;
  v_closes timestamptz;
  v_id uuid;
BEGIN
  IF v_learner IS NULL THEN
    RAISE EXCEPTION 'Only learners sit tests' USING ERRCODE = 'LBR03';
  END IF;
  SELECT id INTO v_existing FROM public.assessment_attempts
  WHERE sitting_id = p_sitting_id AND learner_id = v_learner;
  IF v_existing IS NOT NULL THEN RETURN v_existing; END IF;
  v_access := public.sitting_access(p_sitting_id, v_learner);
  IF v_access <> 'open' THEN
    RAISE EXCEPTION 'Can''t start now' USING ERRCODE = 'LBRE1', HINT = v_access;
  END IF;
  SELECT closes_at INTO v_closes FROM public.assessment_sittings WHERE id = p_sitting_id;
  INSERT INTO public.assessment_attempts (sitting_id, learner_id, deadline_at)
  VALUES (p_sitting_id, v_learner,
          least(now() + make_interval(mins => public.sitting_minutes(p_sitting_id, v_learner)), v_closes))
  ON CONFLICT (sitting_id, learner_id) DO NOTHING
  RETURNING id INTO v_id;
  IF v_id IS NULL THEN
    SELECT id INTO v_id FROM public.assessment_attempts WHERE sitting_id = p_sitting_id AND learner_id = v_learner;
  END IF;
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.start_attempt(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_attempt(uuid) TO authenticated;

-- Save some answers ({question_id: answer}). Returns the server's save time.
CREATE OR REPLACE FUNCTION public.save_answers(p_attempt_id uuid, p_answers jsonb)
RETURNS timestamptz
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
BEGIN
  SELECT * INTO v_t FROM public.my_attempt(p_attempt_id);
  IF v_t.id IS NULL THEN
    RAISE EXCEPTION 'Attempt not found' USING ERRCODE = 'LBR03';
  END IF;
  -- A short grace period covers the last save in flight when time runs out.
  IF v_t.submitted_at IS NOT NULL OR now() > v_t.deadline_at + interval '30 seconds' THEN
    RAISE EXCEPTION 'No more changes' USING ERRCODE = 'LBRE2';
  END IF;
  IF p_answers IS NULL OR jsonb_typeof(p_answers) <> 'object' THEN
    RAISE EXCEPTION 'Bad answers' USING ERRCODE = 'LBRE3';
  END IF;
  v_c := public.sitting_content(v_t.sitting_id);
  FOR v_key, v_val IN SELECT * FROM jsonb_each(p_answers) LOOP
    SELECT q INTO v_q FROM jsonb_array_elements(v_c->'questions') q WHERE q->>'id' = v_key;
    IF v_q IS NULL OR NOT public.answer_shape_ok(v_q->>'type',
         coalesce(jsonb_array_length(v_q->'body'->'options'), 0), v_val) THEN
      RAISE EXCEPTION 'Bad answer' USING ERRCODE = 'LBRE3', HINT = v_key;
    END IF;
    INSERT INTO public.attempt_answers (attempt_id, question_id, answer)
    VALUES (v_t.id, v_key::uuid, v_val)
    ON CONFLICT (attempt_id, question_id) DO UPDATE SET answer = EXCLUDED.answer, saved_at = now();
  END LOOP;
  RETURN now();
END;
$$;
REVOKE ALL ON FUNCTION public.save_answers(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_answers(uuid, jsonb) TO authenticated;

-- Hand in. Returns the server's hand-in time (the existing one if already in).
CREATE OR REPLACE FUNCTION public.submit_attempt(p_attempt_id uuid)
RETURNS timestamptz
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_t public.assessment_attempts%ROWTYPE;
BEGIN
  SELECT * INTO v_t FROM public.my_attempt(p_attempt_id);
  IF v_t.id IS NULL THEN
    RAISE EXCEPTION 'Attempt not found' USING ERRCODE = 'LBR03';
  END IF;
  IF v_t.submitted_at IS NOT NULL THEN RETURN v_t.submitted_at; END IF;
  UPDATE public.assessment_attempts
  SET submitted_at = least(now(), deadline_at + interval '30 seconds'),
      submit_reason = CASE WHEN now() > deadline_at THEN 'time_up' ELSE 'learner' END
  WHERE id = v_t.id
  RETURNING submitted_at INTO v_t.submitted_at;
  RETURN v_t.submitted_at;
END;
$$;
REVOKE ALL ON FUNCTION public.submit_attempt(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_attempt(uuid) TO authenticated;

-- my_sittings() again, now with the learner's attempt state.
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
      'attempt_id', t.id, 'deadline_at', t.deadline_at, 'submitted_at', t.submitted_at) ORDER BY st.opens_at)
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
