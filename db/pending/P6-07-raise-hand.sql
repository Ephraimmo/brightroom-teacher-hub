-- P6-07: Raise hand and the speaking queue.
--
-- Needs P6-06 first.
-- Apply through Lovable (see db/pending/README.md). Do not edit drizzle/ by hand.
--
-- A learner in the room who may not speak yet raises their hand; hands form a
-- queue in the order they were raised. The teacher sees the queue first in the
-- People panel, invites one learner (Allow to speak, from P6-06, which also
-- lowers their hand) or declines (lowers it). A learner can lower their own
-- hand any time and always sees whether they're in the queue and where.
-- The browser also sends a small "hands changed" message in the room so
-- screens refresh at once; the database is the truth and screens re-read it
-- every few seconds anyway.
--
-- Error codes the app understands:
--   LBRJ4  not possible now (not admitted, not a learner, or already allowed to speak)
--   LBR03  not found (or you don't host this lesson)

ALTER TABLE public.live_lesson_participants ADD COLUMN hand_raised_at timestamptz;

-- A hand comes down on its own when the learner may speak, or leaves the room.
CREATE OR REPLACE FUNCTION public.clear_hand_when_done()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.can_speak OR NEW.status <> 'admitted' THEN
    NEW.hand_raised_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER live_lesson_participants_clear_hand
  BEFORE UPDATE ON public.live_lesson_participants
  FOR EACH ROW EXECUTE FUNCTION public.clear_hand_when_done();

CREATE OR REPLACE FUNCTION public.raise_hand(p_lesson_id uuid)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.live_lesson_participants p SET hand_raised_at = coalesce(p.hand_raised_at, now())
  WHERE p.lesson_id = p_lesson_id AND p.user_id = auth.uid() AND p.role = 'learner'
    AND p.status = 'admitted' AND NOT p.can_speak AND public.is_account_active(auth.uid())
    AND EXISTS (SELECT 1 FROM public.live_lessons l WHERE l.id = p_lesson_id AND l.status IN ('scheduled', 'live'));
  IF NOT FOUND THEN
    RAISE EXCEPTION 'You can''t raise your hand now' USING ERRCODE = 'LBRJ4';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.raise_hand(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.raise_hand(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.lower_hand(p_lesson_id uuid)
RETURNS void
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE public.live_lesson_participants SET hand_raised_at = NULL
  WHERE lesson_id = p_lesson_id AND user_id = auth.uid();
$$;
REVOKE ALL ON FUNCTION public.lower_hand(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.lower_hand(uuid) TO authenticated;

-- The host declines a raised hand (it comes down; the learner is told on screen).
CREATE OR REPLACE FUNCTION public.decline_hand(p_lesson_id uuid, p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_school uuid;
BEGIN
  IF NOT public.hosts_live_lesson(p_lesson_id) THEN
    RAISE EXCEPTION 'Lesson not found' USING ERRCODE = 'LBR03';
  END IF;
  UPDATE public.live_lesson_participants SET hand_raised_at = NULL
  WHERE lesson_id = p_lesson_id AND user_id = p_user_id AND role = 'learner' AND hand_raised_at IS NOT NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'That hand isn''t raised' USING ERRCODE = 'LBRJ4';
  END IF;
  SELECT institution_id INTO v_school FROM public.live_lessons WHERE id = p_lesson_id;
  INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id, after)
  VALUES (auth.uid(), 'teacher', v_school, 'live_lesson.decline_hand', 'live_lesson', p_lesson_id::text,
          jsonb_build_object('user_id', p_user_id));
END;
$$;
REVOKE ALL ON FUNCTION public.decline_hand(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.decline_hand(uuid, uuid) TO authenticated;

-- A learner's own hand: raised or not, and their place in the queue (1 = next).
CREATE OR REPLACE FUNCTION public.my_hand(p_lesson_id uuid)
RETURNS TABLE (raised boolean, queue_position integer, can_speak boolean)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p.hand_raised_at IS NOT NULL,
         CASE WHEN p.hand_raised_at IS NULL THEN NULL ELSE
           (SELECT count(*)::integer FROM public.live_lesson_participants q
            WHERE q.lesson_id = p.lesson_id AND q.status = 'admitted' AND q.hand_raised_at IS NOT NULL
              AND q.hand_raised_at <= p.hand_raised_at) END,
         p.can_speak
  FROM public.live_lesson_participants p
  WHERE p.lesson_id = p_lesson_id AND p.user_id = auth.uid() AND public.is_account_active(auth.uid());
$$;
REVOKE ALL ON FUNCTION public.my_hand(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_hand(uuid) TO authenticated;

-- The People panel now shows raised hands in queue order, first.
DROP FUNCTION IF EXISTS public.live_lesson_roster(uuid);
CREATE OR REPLACE FUNCTION public.live_lesson_roster(p_lesson_id uuid)
RETURNS TABLE (
  user_id uuid, name text, role text, status text, requested_at timestamptz, late boolean,
  can_speak boolean, muted boolean, hand_raised_at timestamptz, queue_position integer
)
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
         p.role, p.status, p.requested_at, p.requested_at > l.starts_at + interval '5 minutes',
         p.role = 'host' OR p.can_speak, p.muted_at IS NOT NULL, p.hand_raised_at,
         CASE WHEN p.hand_raised_at IS NULL THEN NULL
              ELSE (rank() OVER (PARTITION BY p.hand_raised_at IS NOT NULL ORDER BY p.hand_raised_at))::integer END
  FROM public.live_lesson_participants p
  JOIN public.live_lessons l ON l.id = p.lesson_id
  LEFT JOIN public.learners le ON le.id = p.learner_id
  WHERE p.lesson_id = p_lesson_id AND p.status <> 'left'
  ORDER BY (p.status = 'waiting') DESC, p.hand_raised_at NULLS LAST, p.requested_at;
END;
$$;
REVOKE ALL ON FUNCTION public.live_lesson_roster(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.live_lesson_roster(uuid) TO authenticated;
