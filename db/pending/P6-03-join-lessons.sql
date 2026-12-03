-- P6-03: Joining a live lesson, and the waiting room.
--
-- Needs P6-02 and P9-07 (learner_may_learn) first.
-- Apply through Lovable (see db/pending/README.md). Do not edit drizzle/ by hand.
--
-- Who may take part in a live lesson:
--   - HOSTS: a teacher currently assigned to the lesson's class and subject
--     (P3-10). They enter at once; the first host to enter makes the lesson live.
--   - LEARNERS: a learner with a login who is in the lesson's class now, is not
--     paused by a parent, school or the platform, and whose subscription includes
--     live lessons (P9-01/P9-02). A new learner waits in the waiting room (the
--     lesson's waiting_room switch, on by default) until a host admits them.
-- Parents don't join: they follow lessons from Live lessons.
--
-- The window: people can ask to join from 15 minutes before the start until
-- the lesson ends. A lesson that is cancelled or ended can't be joined. Joining
-- twice just returns the same place (no duplicate rows, no double admission).
-- A learner a host removed can't come back into that lesson.
--
-- This only decides WHO may come in. The browser then asks the server for a
-- LiveKit token (src/lib/video.functions.ts), which is issued only to someone
-- admitted here, with the rights their role allows.
--
-- Error codes the app understands:
--   LBRJ1  the lesson can't be joined now (HINT: early, closed, cancelled)
--   LBRJ2  not allowed to join (HINT: not_in_class, access, plan)
--   LBRJ3  a host removed you from this lesson
--   LBR03  not found (or not your lesson)

ALTER TABLE public.live_lessons ADD COLUMN waiting_room boolean NOT NULL DEFAULT true;

CREATE TABLE public.live_lesson_participants (
  lesson_id    uuid NOT NULL REFERENCES public.live_lessons(id) ON DELETE CASCADE,
  user_id      uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  learner_id   uuid REFERENCES public.learners(id) ON DELETE SET NULL,
  role         text NOT NULL CHECK (role IN ('host', 'learner')),
  status       text NOT NULL CHECK (status IN ('waiting', 'admitted', 'removed', 'left')),
  requested_at timestamptz NOT NULL DEFAULT now(),
  admitted_at  timestamptz,
  admitted_by  uuid,
  left_at      timestamptz,
  removed_by   uuid,
  removed_reason text,
  join_count   integer NOT NULL DEFAULT 1,
  PRIMARY KEY (lesson_id, user_id)
);
CREATE INDEX live_lesson_participants_status_idx ON public.live_lesson_participants (lesson_id, status);

ALTER TABLE public.live_lesson_participants ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.live_lesson_participants FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.live_lesson_participants TO service_role;
-- Everything goes through the functions below.

-- Does the signed-in person host this lesson (an assigned teacher right now)?
CREATE OR REPLACE FUNCTION public.hosts_live_lesson(p_lesson_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.live_lessons l
    WHERE l.id = p_lesson_id AND public.my_hosting_membership(l.class_id, l.subject_code) IS NOT NULL
  );
$$;
REVOKE ALL ON FUNCTION public.hosts_live_lesson(uuid) FROM PUBLIC, anon, authenticated;

-- The learner record of the signed-in person who is in this lesson's class now.
CREATE OR REPLACE FUNCTION public.my_learner_in_class(p_class_id uuid)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT le.id FROM public.learners le
  JOIN public.class_memberships cm ON cm.learner_id = le.id AND cm.class_id = p_class_id AND cm.ended_on IS NULL
  WHERE le.user_id = auth.uid() AND public.is_account_active(auth.uid())
  LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.my_learner_in_class(uuid) FROM PUBLIC, anon, authenticated;

-- Is the lesson open for joining right now? Raises LBRJ1 if not.
CREATE OR REPLACE FUNCTION public.require_open_window(p_l public.live_lessons)
RETURNS void
LANGUAGE plpgsql
STABLE
AS $$
BEGIN
  IF p_l.status = 'cancelled' THEN
    RAISE EXCEPTION 'This lesson was cancelled' USING ERRCODE = 'LBRJ1', HINT = 'cancelled';
  END IF;
  IF p_l.status = 'ended' OR now() > p_l.ends_at THEN
    RAISE EXCEPTION 'This lesson has ended' USING ERRCODE = 'LBRJ1', HINT = 'closed';
  END IF;
  IF now() < p_l.starts_at - interval '15 minutes' THEN
    RAISE EXCEPTION 'Joining opens 15 minutes before the lesson' USING ERRCODE = 'LBRJ1', HINT = 'early';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.require_open_window(public.live_lessons) FROM PUBLIC, anon, authenticated;

-- Ask to join. Hosts are admitted straight away; learners wait or are admitted
-- depending on the lesson's waiting-room setting. Returns the person's status.
CREATE OR REPLACE FUNCTION public.join_live_lesson(p_lesson_id uuid)
RETURNS TABLE (status text, role text, waiting_room boolean, late boolean)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
#variable_conflict use_column
DECLARE
  v_l public.live_lessons%ROWTYPE;
  v_existing public.live_lesson_participants%ROWTYPE;
  v_learner uuid;
  v_role text;
  v_status text;
BEGIN
  IF NOT public.is_account_active(auth.uid()) THEN
    RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_l FROM public.live_lessons WHERE id = p_lesson_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Lesson not found' USING ERRCODE = 'LBR03';
  END IF;

  IF public.hosts_live_lesson(p_lesson_id) THEN
    v_role := 'host';
  ELSE
    v_learner := public.my_learner_in_class(v_l.class_id);
    IF v_learner IS NULL THEN
      RAISE EXCEPTION 'Not in this class' USING ERRCODE = 'LBRJ2', HINT = 'not_in_class';
    END IF;
    v_role := 'learner';
  END IF;

  SELECT * INTO v_existing FROM public.live_lesson_participants WHERE lesson_id = p_lesson_id AND user_id = auth.uid();
  IF v_existing.status = 'removed' THEN
    RAISE EXCEPTION 'Removed from this lesson' USING ERRCODE = 'LBRJ3';
  END IF;
  PERFORM public.require_open_window(v_l);

  IF v_role = 'learner' THEN
    IF NOT public.learner_may_learn(v_learner) THEN
      RAISE EXCEPTION 'Learning access is off' USING ERRCODE = 'LBRJ2', HINT = 'access';
    END IF;
    IF NOT coalesce((public.learner_entitlements(v_learner) ->> 'live_lessons')::boolean, false) THEN
      RAISE EXCEPTION 'The plan doesn''t include live lessons' USING ERRCODE = 'LBRJ2', HINT = 'plan';
    END IF;
  END IF;

  v_status := CASE WHEN v_role = 'host' OR NOT v_l.waiting_room THEN 'admitted' ELSE 'waiting' END;
  IF v_existing.user_id IS NOT NULL THEN
    -- Joining again: keep a place already earned; someone who left comes back in the same way as before.
    UPDATE public.live_lesson_participants SET
      join_count = join_count + 1,
      left_at = NULL,
      status = CASE WHEN v_existing.status = 'admitted' THEN 'admitted'
                    WHEN v_existing.status = 'left' AND v_existing.admitted_at IS NOT NULL THEN 'admitted'
                    ELSE v_status END,
      admitted_at = CASE WHEN v_status = 'admitted' AND admitted_at IS NULL THEN now() ELSE admitted_at END
    WHERE lesson_id = p_lesson_id AND user_id = auth.uid()
    RETURNING live_lesson_participants.status INTO v_status;
  ELSE
    INSERT INTO public.live_lesson_participants (lesson_id, user_id, learner_id, role, status, admitted_at, admitted_by)
    VALUES (p_lesson_id, auth.uid(), v_learner, v_role, v_status,
            CASE WHEN v_status = 'admitted' THEN now() END,
            CASE WHEN v_status = 'admitted' THEN auth.uid() END)
    ON CONFLICT (lesson_id, user_id) DO UPDATE SET join_count = live_lesson_participants.join_count + 1
    RETURNING live_lesson_participants.status INTO v_status;
  END IF;

  IF v_role = 'host' AND v_l.status = 'scheduled' THEN
    UPDATE public.live_lessons SET status = 'live', updated_at = now() WHERE id = p_lesson_id;
  END IF;
  RETURN QUERY SELECT v_status, v_role, v_l.waiting_room, now() > v_l.starts_at + interval '5 minutes';
END;
$$;
REVOKE ALL ON FUNCTION public.join_live_lesson(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.join_live_lesson(uuid) TO authenticated;

-- Where the signed-in person stands in this lesson (for polling the waiting room
-- and for the server's token check). NULL status: they haven't asked.
CREATE OR REPLACE FUNCTION public.live_lesson_join_status(p_lesson_id uuid)
RETURNS TABLE (status text, role text, room_name text, lesson_status text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p.status, p.role, l.room_name, l.status
  FROM public.live_lesson_participants p
  JOIN public.live_lessons l ON l.id = p.lesson_id
  WHERE p.lesson_id = p_lesson_id AND p.user_id = auth.uid() AND public.is_account_active(auth.uid())
    AND l.status IN ('scheduled', 'live') AND now() <= l.ends_at + interval '15 minutes'
    -- A host who lost their assignment loses host rights at once.
    AND (p.role <> 'host' OR public.hosts_live_lesson(p_lesson_id));
$$;
REVOKE ALL ON FUNCTION public.live_lesson_join_status(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.live_lesson_join_status(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.leave_live_lesson(p_lesson_id uuid)
RETURNS void
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE public.live_lesson_participants SET status = 'left', left_at = now()
  WHERE lesson_id = p_lesson_id AND user_id = auth.uid() AND status IN ('admitted', 'waiting');
$$;
REVOKE ALL ON FUNCTION public.leave_live_lesson(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.leave_live_lesson(uuid) TO authenticated;

-- The waiting room and who is in, for hosts only.
CREATE OR REPLACE FUNCTION public.live_lesson_roster(p_lesson_id uuid)
RETURNS TABLE (user_id uuid, name text, role text, status text, requested_at timestamptz, late boolean)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
#variable_conflict use_column
BEGIN
  IF NOT public.hosts_live_lesson(p_lesson_id) THEN
    RAISE EXCEPTION 'Lesson not found' USING ERRCODE = 'LBR03';
  END IF;
  RETURN QUERY
  SELECT p.user_id,
         CASE WHEN le.id IS NOT NULL THEN coalesce(le.preferred_name, le.first_name) || ' ' || le.last_name
              ELSE public.person_name(p.user_id) END,
         p.role, p.status, p.requested_at, p.requested_at > l.starts_at + interval '5 minutes'
  FROM public.live_lesson_participants p
  JOIN public.live_lessons l ON l.id = p.lesson_id
  LEFT JOIN public.learners le ON le.id = p.learner_id
  WHERE p.lesson_id = p_lesson_id AND p.status <> 'left'
  ORDER BY (p.status = 'waiting') DESC, p.requested_at;
END;
$$;
REVOKE ALL ON FUNCTION public.live_lesson_roster(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.live_lesson_roster(uuid) TO authenticated;

-- Let one waiting learner in (or everyone waiting when p_user_id is NULL). Returns how many.
CREATE OR REPLACE FUNCTION public.admit_to_live_lesson(p_lesson_id uuid, p_user_id uuid)
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count integer;
BEGIN
  IF NOT public.hosts_live_lesson(p_lesson_id) THEN
    RAISE EXCEPTION 'Lesson not found' USING ERRCODE = 'LBR03';
  END IF;
  UPDATE public.live_lesson_participants SET status = 'admitted', admitted_at = now(), admitted_by = auth.uid()
  WHERE lesson_id = p_lesson_id AND status = 'waiting' AND (p_user_id IS NULL OR user_id = p_user_id);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;
REVOKE ALL ON FUNCTION public.admit_to_live_lesson(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admit_to_live_lesson(uuid, uuid) TO authenticated;

-- Remove a learner from this lesson (they can't rejoin it). Audited.
CREATE OR REPLACE FUNCTION public.remove_from_live_lesson(p_lesson_id uuid, p_user_id uuid, p_reason text)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_reason text;
  v_school uuid;
BEGIN
  IF NOT public.hosts_live_lesson(p_lesson_id) OR p_user_id = auth.uid() THEN
    RAISE EXCEPTION 'Lesson not found' USING ERRCODE = 'LBR03';
  END IF;
  v_reason := public.require_reason(p_reason);
  UPDATE public.live_lesson_participants SET status = 'removed', removed_by = auth.uid(), removed_reason = v_reason, left_at = now()
  WHERE lesson_id = p_lesson_id AND user_id = p_user_id AND role = 'learner' AND status <> 'removed';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Participant not found' USING ERRCODE = 'LBR03';
  END IF;
  SELECT institution_id INTO v_school FROM public.live_lessons WHERE id = p_lesson_id;
  INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id, after, reason)
  VALUES (auth.uid(), 'teacher', v_school, 'live_lesson.remove', 'live_lesson', p_lesson_id::text,
          jsonb_build_object('user_id', p_user_id), v_reason);
END;
$$;
REVOKE ALL ON FUNCTION public.remove_from_live_lesson(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.remove_from_live_lesson(uuid, uuid, text) TO authenticated;

-- The host ends the lesson for everyone.
CREATE OR REPLACE FUNCTION public.end_live_lesson(p_lesson_id uuid)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.hosts_live_lesson(p_lesson_id) THEN
    RAISE EXCEPTION 'Lesson not found' USING ERRCODE = 'LBR03';
  END IF;
  UPDATE public.live_lessons SET status = 'ended', updated_at = now() WHERE id = p_lesson_id AND status IN ('scheduled', 'live');
  UPDATE public.live_lesson_participants SET status = 'left', left_at = now()
  WHERE lesson_id = p_lesson_id AND status IN ('admitted', 'waiting');
END;
$$;
REVOKE ALL ON FUNCTION public.end_live_lesson(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.end_live_lesson(uuid) TO authenticated;
