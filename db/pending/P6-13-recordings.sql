-- P6-13: Lesson recording and replay.
--
-- Needs P6-03, P6-06, P6-08 and P3-02 (the lesson_recording school policy) first.
-- Apply through Lovable (see db/pending/README.md). Do not edit drizzle/ by hand.
--
-- A teacher can record a live lesson only when the SCHOOL has switched on the
-- "Lesson recordings" policy (Settings, off by default). Everyone in the room
-- is told: a banner shows for as long as recording runs, and learners see a
-- notice before they join. Consent is respected: a learner whose parent has
-- withdrawn lesson-recording consent can't be allowed to speak or show their
-- camera while a recording is running, so they are never recorded. Recordings
-- are kept for 90 days, then deleted. Replay is limited to the lesson's
-- teacher, the school's admins and the learners currently in the class, and
-- every replay is audited.
--
-- The file itself is made by LiveKit's recorder straight into the private
-- storage bucket "lesson-recordings"; the server hands out a short-lived
-- signed link only after this database says the person may watch.
--
-- Error codes the app understands:
--   LBRR1  the school hasn't switched on lesson recording
--   LBRR2  the lesson isn't live, or it's already being recorded
--   LBRR3  that learner hasn't consented to being recorded (they can't speak while recording)
--   LBRR4  that recording isn't available to you
--   LBR03  not found (or you don't host this lesson)

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('lesson-recordings', 'lesson-recordings', false, 2147483648, ARRAY['video/mp4', 'video/webm'])
ON CONFLICT (id) DO NOTHING;
-- No storage policies: only the server (service role) reads and writes this bucket.

CREATE TABLE public.live_recordings (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lesson_id        uuid NOT NULL REFERENCES public.live_lessons(id) ON DELETE CASCADE,
  status           text NOT NULL DEFAULT 'recording'
                   CHECK (status IN ('recording', 'processing', 'ready', 'failed', 'deleted')),
  egress_id        text UNIQUE,
  file_path        text,
  started_at       timestamptz NOT NULL DEFAULT now(),
  ended_at         timestamptz,
  duration_seconds integer,
  size_bytes       bigint,
  started_by       uuid NOT NULL,
  retention_until  timestamptz,
  failure          text
);
CREATE INDEX live_recordings_lesson_idx ON public.live_recordings (lesson_id, started_at);
-- One recording at a time per lesson.
CREATE UNIQUE INDEX live_recordings_one_active_idx ON public.live_recordings (lesson_id) WHERE status = 'recording';

ALTER TABLE public.live_recordings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.live_recordings FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.live_recordings TO service_role;
-- Everything goes through the functions below.

-- Does the lesson's school allow recording?
CREATE OR REPLACE FUNCTION public.recording_allowed(p_lesson_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT coalesce((i.settings -> 'policies' ->> 'lesson_recording')::boolean, false)
  FROM public.live_lessons l JOIN public.institutions i ON i.id = l.institution_id
  WHERE l.id = p_lesson_id;
$$;
REVOKE ALL ON FUNCTION public.recording_allowed(uuid) FROM PUBLIC, anon, authenticated;

-- Has this learner consented to lesson recording? (The latest answer counts; none means no.)
CREATE OR REPLACE FUNCTION public.has_recording_consent(p_learner_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT coalesce((SELECT c.granted FROM public.consents c
                   WHERE c.learner_id = p_learner_id AND c.type = 'lesson_recording'
                   ORDER BY c.recorded_at DESC LIMIT 1), false);
$$;
REVOKE ALL ON FUNCTION public.has_recording_consent(uuid) FROM PUBLIC, anon, authenticated;

-- While a recording runs, a learner without consent can't be allowed to speak.
CREATE OR REPLACE FUNCTION public.no_speaking_without_consent()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.can_speak AND NOT OLD.can_speak AND NEW.role = 'learner'
     AND EXISTS (SELECT 1 FROM public.live_recordings r WHERE r.lesson_id = NEW.lesson_id AND r.status = 'recording')
     AND NOT public.has_recording_consent(NEW.learner_id) THEN
    RAISE EXCEPTION 'No recording consent' USING ERRCODE = 'LBRR3';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER live_lesson_participants_consent
  BEFORE UPDATE ON public.live_lesson_participants
  FOR EACH ROW EXECUTE FUNCTION public.no_speaking_without_consent();

-- Host: start recording. Returns the recording id and where the file goes.
CREATE OR REPLACE FUNCTION public.begin_lesson_recording(p_lesson_id uuid)
RETURNS TABLE (recording_id uuid, file_path text, room_name text)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
#variable_conflict use_column
DECLARE
  v_l public.live_lessons%ROWTYPE;
  v_id uuid := gen_random_uuid();
  v_path text;
BEGIN
  IF NOT public.hosts_live_lesson(p_lesson_id) THEN
    RAISE EXCEPTION 'Lesson not found' USING ERRCODE = 'LBR03';
  END IF;
  SELECT * INTO v_l FROM public.live_lessons WHERE id = p_lesson_id;
  IF NOT public.recording_allowed(p_lesson_id) THEN
    RAISE EXCEPTION 'Recording is off at this school' USING ERRCODE = 'LBRR1';
  END IF;
  IF v_l.status <> 'live' OR EXISTS (SELECT 1 FROM public.live_recordings r WHERE r.lesson_id = p_lesson_id AND r.status = 'recording') THEN
    RAISE EXCEPTION 'Not possible now' USING ERRCODE = 'LBRR2';
  END IF;
  -- Learners already allowed to speak without consent must stop first.
  IF EXISTS (SELECT 1 FROM public.live_lesson_participants p
             WHERE p.lesson_id = p_lesson_id AND p.role = 'learner' AND p.status = 'admitted' AND p.can_speak
               AND NOT public.has_recording_consent(p.learner_id)) THEN
    RAISE EXCEPTION 'A speaker has not consented' USING ERRCODE = 'LBRR3';
  END IF;
  v_path := v_l.institution_id::text || '/' || p_lesson_id::text || '/' || v_id::text || '.mp4';
  INSERT INTO public.live_recordings (id, lesson_id, file_path, started_by) VALUES (v_id, p_lesson_id, v_path, auth.uid());
  INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id, after)
  VALUES (auth.uid(), 'teacher', v_l.institution_id, 'recording.start', 'live_lesson', p_lesson_id::text,
          jsonb_build_object('recording', v_id));
  RETURN QUERY SELECT v_id, v_path, v_l.room_name;
END;
$$;
REVOKE ALL ON FUNCTION public.begin_lesson_recording(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.begin_lesson_recording(uuid) TO authenticated;

-- Host: remember LiveKit's id for the recording, or note that starting failed.
CREATE OR REPLACE FUNCTION public.attach_recording_egress(p_recording_id uuid, p_egress_id text, p_failure text DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_lesson uuid;
BEGIN
  SELECT lesson_id INTO v_lesson FROM public.live_recordings WHERE id = p_recording_id;
  IF v_lesson IS NULL OR NOT public.hosts_live_lesson(v_lesson) THEN
    RAISE EXCEPTION 'Recording not found' USING ERRCODE = 'LBR03';
  END IF;
  IF p_failure IS NOT NULL THEN
    UPDATE public.live_recordings SET status = 'failed', failure = left(p_failure, 300), ended_at = now()
    WHERE id = p_recording_id AND status = 'recording';
  ELSE
    UPDATE public.live_recordings SET egress_id = p_egress_id WHERE id = p_recording_id AND status = 'recording';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.attach_recording_egress(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.attach_recording_egress(uuid, text, text) TO authenticated;

-- Host: stop recording. Returns LiveKit's id so the server can stop it.
CREATE OR REPLACE FUNCTION public.end_lesson_recording(p_lesson_id uuid)
RETURNS TABLE (recording_id uuid, egress_id text)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
#variable_conflict use_column
DECLARE
  v_r public.live_recordings%ROWTYPE;
  v_school uuid;
BEGIN
  IF NOT public.hosts_live_lesson(p_lesson_id) THEN
    RAISE EXCEPTION 'Lesson not found' USING ERRCODE = 'LBR03';
  END IF;
  UPDATE public.live_recordings SET status = 'processing', ended_at = now()
  WHERE lesson_id = p_lesson_id AND status = 'recording'
  RETURNING * INTO v_r;
  IF v_r.id IS NULL THEN
    RAISE EXCEPTION 'Not recording' USING ERRCODE = 'LBRR2';
  END IF;
  SELECT institution_id INTO v_school FROM public.live_lessons WHERE id = p_lesson_id;
  INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id, after)
  VALUES (auth.uid(), 'teacher', v_school, 'recording.stop', 'live_lesson', p_lesson_id::text,
          jsonb_build_object('recording', v_r.id));
  RETURN QUERY SELECT v_r.id, v_r.egress_id;
END;
$$;
REVOKE ALL ON FUNCTION public.end_lesson_recording(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.end_lesson_recording(uuid) TO authenticated;

-- Server only: LiveKit says a recording ended (file ready, or failed).
CREATE OR REPLACE FUNCTION public.record_egress_event(
  p_egress_id text, p_event text, p_duration_seconds integer, p_size_bytes bigint, p_failure text
)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_event <> 'ended' THEN RETURN; END IF;
  UPDATE public.live_recordings SET
    status = CASE WHEN p_failure IS NULL AND p_size_bytes > 0 THEN 'ready' ELSE 'failed' END,
    ended_at = coalesce(ended_at, now()),
    duration_seconds = p_duration_seconds, size_bytes = p_size_bytes, failure = left(p_failure, 300),
    retention_until = CASE WHEN p_failure IS NULL AND p_size_bytes > 0 THEN now() + interval '90 days' END
  WHERE egress_id = p_egress_id AND status IN ('recording', 'processing');
END;
$$;
REVOKE ALL ON FUNCTION public.record_egress_event(text, text, integer, bigint, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_egress_event(text, text, integer, bigint, text) TO service_role;

-- Everyone admitted: is this lesson being recorded now? (For the banner.)
CREATE OR REPLACE FUNCTION public.live_recording_active(p_lesson_id uuid)
RETURNS TABLE (active boolean, since timestamptz, allowed boolean)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (SELECT 1 FROM public.live_recordings r WHERE r.lesson_id = p_lesson_id AND r.status = 'recording'),
         (SELECT min(r.started_at) FROM public.live_recordings r WHERE r.lesson_id = p_lesson_id AND r.status = 'recording'),
         public.recording_allowed(p_lesson_id)
  WHERE public.in_live_lesson(p_lesson_id) OR public.hosts_live_lesson(p_lesson_id);
$$;
REVOKE ALL ON FUNCTION public.live_recording_active(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.live_recording_active(uuid) TO authenticated;

-- Who may watch a lesson's recordings.
CREATE OR REPLACE FUNCTION public.can_watch_lesson_recordings(p_lesson_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.live_lessons l
    WHERE l.id = p_lesson_id AND public.is_account_active(auth.uid()) AND (
      public.hosts_live_lesson(p_lesson_id) OR public.is_platform_admin() OR public.is_school_admin(l.institution_id)
      OR public.my_learner_in_class(l.class_id) IS NOT NULL));
$$;
REVOKE ALL ON FUNCTION public.can_watch_lesson_recordings(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.lesson_recordings(p_lesson_id uuid)
RETURNS TABLE (id uuid, status text, started_at timestamptz, duration_seconds integer, retention_until timestamptz, mine boolean)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
#variable_conflict use_column
BEGIN
  IF NOT public.can_watch_lesson_recordings(p_lesson_id) THEN
    RAISE EXCEPTION 'Recording not available' USING ERRCODE = 'LBRR4';
  END IF;
  RETURN QUERY
  SELECT r.id, r.status, r.started_at, r.duration_seconds, r.retention_until, r.started_by = auth.uid()
  FROM public.live_recordings r
  WHERE r.lesson_id = p_lesson_id AND r.status <> 'deleted'
    AND (r.status = 'ready' OR public.hosts_live_lesson(p_lesson_id) OR public.is_platform_admin())
  ORDER BY r.started_at DESC;
END;
$$;
REVOKE ALL ON FUNCTION public.lesson_recordings(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.lesson_recordings(uuid) TO authenticated;

-- The file to play, after the check; audited. The server turns the path into a short-lived signed link.
CREATE OR REPLACE FUNCTION public.recording_to_play(p_recording_id uuid)
RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_r public.live_recordings%ROWTYPE;
  v_school uuid;
BEGIN
  SELECT * INTO v_r FROM public.live_recordings WHERE id = p_recording_id;
  IF NOT FOUND OR v_r.status <> 'ready' OR v_r.retention_until < now()
     OR NOT public.can_watch_lesson_recordings(v_r.lesson_id) THEN
    RAISE EXCEPTION 'Recording not available' USING ERRCODE = 'LBRR4';
  END IF;
  SELECT institution_id INTO v_school FROM public.live_lessons WHERE id = v_r.lesson_id;
  INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id)
  VALUES (auth.uid(), 'self', v_school, 'recording.view', 'live_recording', p_recording_id::text);
  RETURN v_r.file_path;
END;
$$;
REVOKE ALL ON FUNCTION public.recording_to_play(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.recording_to_play(uuid) TO authenticated;

-- Server only (daily job): recordings past their 90 days are marked deleted; returns the files to remove.
CREATE OR REPLACE FUNCTION public.purge_expired_recordings()
RETURNS TABLE (file_path text)
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE public.live_recordings r SET status = 'deleted'
  WHERE r.status IN ('ready', 'failed') AND coalesce(r.retention_until, r.started_at + interval '90 days') < now()
  RETURNING r.file_path;
$$;
REVOKE ALL ON FUNCTION public.purge_expired_recordings() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.purge_expired_recordings() TO service_role;
