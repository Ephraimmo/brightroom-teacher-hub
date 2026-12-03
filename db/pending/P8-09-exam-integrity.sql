-- P8-09: Examination integrity controls.
--
-- Needs P8-08 first. Apply through Lovable (see db/pending/README.md).
-- Not yet covered by automated tests.
--
-- What this is, and isn't: a record of what happened during an attempt and
-- tools for the supervising teacher. It does not prevent cheating and makes
-- no automatic decisions; learners are told before they start what is
-- recorded and that their teacher can see it.
--
-- Recorded (server time, plus the device's time where it reported one):
--   started, resumed            from the server when the paper opens
--   left_page, returned         the exam tab was hidden / shown again
--   offline, online             the device lost / regained its connection
--   submitted, time_up          hand-in
--   extended, closed_by_teacher teacher actions (with reason)
-- Supervision (class subject teacher or school admin): a live view of each
-- learner (state, time left, answers, last save, times they left the page),
-- extra time for one learner, and handing in for a learner (e.g. they left
-- the room). Both need a reason and are audited.
--
-- Error codes the app understands:
--   LBRI1  a detail is invalid (HINT names it)
--   LBRI2  the attempt is already handed in
--   LBR03  not found

CREATE TABLE public.attempt_events (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  attempt_id  uuid NOT NULL REFERENCES public.assessment_attempts(id) ON DELETE CASCADE,
  kind        text NOT NULL CHECK (kind IN ('started', 'resumed', 'left_page', 'returned', 'offline', 'online',
                                            'submitted', 'time_up', 'extended', 'closed_by_teacher')),
  at          timestamptz NOT NULL DEFAULT now(),
  client_at   timestamptz,
  detail      jsonb,
  actor_id    uuid REFERENCES auth.users(id) ON DELETE SET NULL
);
CREATE INDEX attempt_events_attempt_idx ON public.attempt_events (attempt_id, at);
ALTER TABLE public.attempt_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.attempt_events FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.attempt_events TO service_role;

-- The learner's device reports events: [{"kind": "left_page", "client_at": "..."}].
-- Only device-side kinds are accepted; at most 500 per attempt.
CREATE OR REPLACE FUNCTION public.log_attempt_events(p_attempt_id uuid, p_events jsonb)
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_t public.assessment_attempts%ROWTYPE;
  v_e jsonb;
  v_n integer := 0;
  v_have integer;
  v_client timestamptz;
BEGIN
  SELECT * INTO v_t FROM public.my_attempt(p_attempt_id);
  IF v_t.id IS NULL THEN
    RAISE EXCEPTION 'Attempt not found' USING ERRCODE = 'LBR03';
  END IF;
  IF p_events IS NULL OR jsonb_typeof(p_events) <> 'array' OR jsonb_array_length(p_events) > 50 THEN
    RAISE EXCEPTION 'Bad events' USING ERRCODE = 'LBRI1', HINT = 'events';
  END IF;
  SELECT count(*) INTO v_have FROM public.attempt_events WHERE attempt_id = v_t.id;
  FOR v_e IN SELECT * FROM jsonb_array_elements(p_events) LOOP
    EXIT WHEN v_have + v_n >= 500;
    CONTINUE WHEN coalesce(v_e->>'kind', '') NOT IN ('left_page', 'returned', 'offline', 'online');
    BEGIN
      v_client := (v_e->>'client_at')::timestamptz;
    EXCEPTION WHEN others THEN
      v_client := NULL;
    END;
    INSERT INTO public.attempt_events (attempt_id, kind, client_at, actor_id)
    VALUES (v_t.id, v_e->>'kind', v_client, auth.uid());
    v_n := v_n + 1;
  END LOOP;
  RETURN v_n;
END;
$$;
REVOKE ALL ON FUNCTION public.log_attempt_events(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.log_attempt_events(uuid, jsonb) TO authenticated;

-- Server-side events: start, resume (paper opened again), hand-in.
CREATE OR REPLACE FUNCTION public.attempt_started_event_trigger()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.attempt_events (attempt_id, kind, actor_id) VALUES (NEW.id, 'started', auth.uid());
  RETURN NEW;
END;
$$;
CREATE TRIGGER assessment_attempts_started_event
AFTER INSERT ON public.assessment_attempts
FOR EACH ROW EXECUTE FUNCTION public.attempt_started_event_trigger();

CREATE OR REPLACE FUNCTION public.attempt_submitted_event_trigger()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- Teacher hand-ins log their own event (closed_by_teacher).
  IF coalesce(current_setting('learnbridge.teacher_close', true), '') <> 'on' THEN
    INSERT INTO public.attempt_events (attempt_id, kind, actor_id)
    VALUES (NEW.id, CASE WHEN NEW.submit_reason = 'time_up' THEN 'time_up' ELSE 'submitted' END, auth.uid());
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER assessment_attempts_submitted_event
AFTER UPDATE OF submitted_at ON public.assessment_attempts
FOR EACH ROW
WHEN (OLD.submitted_at IS NULL AND NEW.submitted_at IS NOT NULL)
EXECUTE FUNCTION public.attempt_submitted_event_trigger();

-- Opening the paper again after starting counts as a resume.
CREATE OR REPLACE FUNCTION public.note_attempt_resumed(p_attempt_id uuid)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_t public.assessment_attempts%ROWTYPE;
BEGIN
  SELECT * INTO v_t FROM public.my_attempt(p_attempt_id);
  IF v_t.id IS NULL OR v_t.submitted_at IS NOT NULL THEN RETURN; END IF;
  -- The first open right after starting isn't a resume.
  IF now() - v_t.started_at < interval '20 seconds' THEN RETURN; END IF;
  INSERT INTO public.attempt_events (attempt_id, kind, actor_id) VALUES (v_t.id, 'resumed', auth.uid());
END;
$$;
REVOKE ALL ON FUNCTION public.note_attempt_resumed(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.note_attempt_resumed(uuid) TO authenticated;

-- Extra minutes for one learner, after they started (e.g. a fire drill).
CREATE OR REPLACE FUNCTION public.extend_attempt(p_attempt_id uuid, p_minutes integer, p_reason text)
RETURNS timestamptz
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_t public.assessment_attempts%ROWTYPE;
  v_new timestamptz;
BEGIN
  SELECT * INTO v_t FROM public.assessment_attempts WHERE id = p_attempt_id FOR UPDATE;
  IF NOT FOUND OR NOT public.can_mark_sitting(v_t.sitting_id) THEN
    RAISE EXCEPTION 'Attempt not found' USING ERRCODE = 'LBR03';
  END IF;
  IF v_t.submitted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Already handed in' USING ERRCODE = 'LBRI2';
  END IF;
  IF p_minutes IS NULL OR p_minutes NOT BETWEEN 1 AND 240 THEN
    RAISE EXCEPTION 'Invalid minutes' USING ERRCODE = 'LBRI1', HINT = 'minutes';
  END IF;
  IF char_length(btrim(coalesce(p_reason, ''))) < 3 THEN
    RAISE EXCEPTION 'Give a reason' USING ERRCODE = 'LBRI1', HINT = 'reason';
  END IF;
  -- From the later of now and the old deadline, so time already lost counts.
  v_new := greatest(v_t.deadline_at, now()) + make_interval(mins => p_minutes);
  UPDATE public.assessment_attempts SET deadline_at = v_new WHERE id = v_t.id;
  INSERT INTO public.attempt_events (attempt_id, kind, detail, actor_id)
  VALUES (v_t.id, 'extended', jsonb_build_object('minutes', p_minutes, 'reason', btrim(p_reason), 'deadline', v_new), auth.uid());
  INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id, after)
  VALUES (auth.uid(), CASE WHEN public.is_school_admin(public.attempt_institution(v_t.id)) THEN 'school_admin' ELSE 'teacher' END,
          public.attempt_institution(v_t.id), 'exam.extend', 'assessment_attempt', v_t.id::text,
          jsonb_build_object('minutes', p_minutes, 'reason', btrim(p_reason)));
  RETURN v_new;
END;
$$;
REVOKE ALL ON FUNCTION public.extend_attempt(uuid, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.extend_attempt(uuid, integer, text) TO authenticated;

-- Hand in for a learner (their saved answers are kept and marked).
CREATE OR REPLACE FUNCTION public.close_attempt_by_teacher(p_attempt_id uuid, p_reason text)
RETURNS timestamptz
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_t public.assessment_attempts%ROWTYPE;
BEGIN
  SELECT * INTO v_t FROM public.assessment_attempts WHERE id = p_attempt_id FOR UPDATE;
  IF NOT FOUND OR NOT public.can_mark_sitting(v_t.sitting_id) THEN
    RAISE EXCEPTION 'Attempt not found' USING ERRCODE = 'LBR03';
  END IF;
  IF v_t.submitted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Already handed in' USING ERRCODE = 'LBRI2';
  END IF;
  IF char_length(btrim(coalesce(p_reason, ''))) < 3 THEN
    RAISE EXCEPTION 'Give a reason' USING ERRCODE = 'LBRI1', HINT = 'reason';
  END IF;
  PERFORM set_config('learnbridge.teacher_close', 'on', true);
  UPDATE public.assessment_attempts SET submitted_at = now(), submit_reason = 'learner' WHERE id = v_t.id;
  PERFORM set_config('learnbridge.teacher_close', 'off', true);
  INSERT INTO public.attempt_events (attempt_id, kind, detail, actor_id)
  VALUES (v_t.id, 'closed_by_teacher', jsonb_build_object('reason', btrim(p_reason)), auth.uid());
  INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id, after)
  VALUES (auth.uid(), CASE WHEN public.is_school_admin(public.attempt_institution(v_t.id)) THEN 'school_admin' ELSE 'teacher' END,
          public.attempt_institution(v_t.id), 'exam.close_for_learner', 'assessment_attempt', v_t.id::text,
          jsonb_build_object('reason', btrim(p_reason)));
  RETURN now();
END;
$$;
REVOKE ALL ON FUNCTION public.close_attempt_by_teacher(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.close_attempt_by_teacher(uuid, text) TO authenticated;

-- Live supervision view of a sitting.
CREATE OR REPLACE FUNCTION public.sitting_monitor(p_sitting_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count integer;
BEGIN
  IF NOT public.can_mark_sitting(p_sitting_id) THEN
    RAISE EXCEPTION 'Sitting not found' USING ERRCODE = 'LBR03';
  END IF;
  v_count := jsonb_array_length(public.sitting_content(p_sitting_id)->'questions');
  RETURN jsonb_build_object(
    'server_now', now(),
    'question_count', v_count,
    'learners', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'learner_id', l.id,
        'name', coalesce(nullif(btrim(l.preferred_name), ''), l.first_name) || ' ' || l.last_name,
        'attempt_id', t.id,
        'started_at', t.started_at,
        'deadline_at', t.deadline_at,
        'submitted_at', t.submitted_at,
        'last_saved_at', t.last_saved_at,
        'answered', (SELECT count(*) FROM public.attempt_answers a WHERE a.attempt_id = t.id),
        'left_page', (SELECT count(*) FROM public.attempt_events e WHERE e.attempt_id = t.id AND e.kind = 'left_page'),
        'offline', (SELECT count(*) FROM public.attempt_events e WHERE e.attempt_id = t.id AND e.kind = 'offline'),
        'events', coalesce((SELECT jsonb_agg(jsonb_build_object('kind', e.kind, 'at', e.at, 'client_at', e.client_at,
                                                                 'detail', e.detail) ORDER BY e.at)
                            FROM public.attempt_events e WHERE e.attempt_id = t.id), '[]'::jsonb))
        ORDER BY l.last_name, l.first_name)
      FROM public.assessment_sittings st
      JOIN public.class_memberships cm ON cm.class_id = st.class_id
      JOIN public.learners l ON l.id = cm.learner_id
      LEFT JOIN public.assessment_attempts t ON t.sitting_id = st.id AND t.learner_id = l.id
      WHERE st.id = p_sitting_id AND (t.id IS NOT NULL OR public.sitting_eligible(st.id, l.id))
    ), '[]'::jsonb)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.sitting_monitor(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sitting_monitor(uuid) TO authenticated;
