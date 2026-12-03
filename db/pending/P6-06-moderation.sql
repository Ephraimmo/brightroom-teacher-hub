-- P6-06: Participant panel and moderation in live lessons.
--
-- Needs P6-03 first.
-- Apply through Lovable (see db/pending/README.md). Do not edit drizzle/ by hand.
--
-- Hosts decide who may speak. Learners join listening only; a host allows or
-- revokes speaking for one learner, mutes one learner or everyone, or removes
-- a learner. The database checks that the caller hosts the lesson and records
-- every action in the audit log. The LiveKit side (changing the person's
-- token rights live, muting their audio, removing them from the room) is done
-- by the server after this check (src/lib/video.functions.ts), so a browser
-- can't skip the rules.
--
-- Policy: speaking is off by default for learners (can_speak = false). Their
-- LiveKit token only lets them publish while can_speak is true, so revoking
-- speaking also stops new tokens from carrying the right.
--
-- Error codes the app understands:
--   LBRJ4  that action isn't possible (not a learner in this lesson, or not admitted)
--   LBR02  a reason is required (removing)
--   LBR03  not found (or you don't host this lesson)

ALTER TABLE public.live_lesson_participants ADD COLUMN can_speak boolean NOT NULL DEFAULT false;
ALTER TABLE public.live_lesson_participants ADD COLUMN muted_at timestamptz;

-- The signed-in person's status now also says whether they may publish.
DROP FUNCTION IF EXISTS public.live_lesson_join_status(uuid);
CREATE OR REPLACE FUNCTION public.live_lesson_join_status(p_lesson_id uuid)
RETURNS TABLE (status text, role text, room_name text, lesson_status text, can_speak boolean)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p.status, p.role, l.room_name, l.status, p.role = 'host' OR p.can_speak
  FROM public.live_lesson_participants p
  JOIN public.live_lessons l ON l.id = p.lesson_id
  WHERE p.lesson_id = p_lesson_id AND p.user_id = auth.uid() AND public.is_account_active(auth.uid())
    AND l.status IN ('scheduled', 'live') AND now() <= l.ends_at + interval '15 minutes'
    AND (p.role <> 'host' OR public.hosts_live_lesson(p_lesson_id));
$$;
REVOKE ALL ON FUNCTION public.live_lesson_join_status(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.live_lesson_join_status(uuid) TO authenticated;

-- The participant panel: everyone in or waiting, with their speaking right.
DROP FUNCTION IF EXISTS public.live_lesson_roster(uuid);
CREATE OR REPLACE FUNCTION public.live_lesson_roster(p_lesson_id uuid)
RETURNS TABLE (
  user_id uuid, name text, role text, status text, requested_at timestamptz, late boolean,
  can_speak boolean, muted boolean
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
         p.role = 'host' OR p.can_speak, p.muted_at IS NOT NULL
  FROM public.live_lesson_participants p
  JOIN public.live_lessons l ON l.id = p.lesson_id
  LEFT JOIN public.learners le ON le.id = p.learner_id
  WHERE p.lesson_id = p_lesson_id AND p.status <> 'left'
  ORDER BY (p.status = 'waiting') DESC, p.requested_at;
END;
$$;
REVOKE ALL ON FUNCTION public.live_lesson_roster(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.live_lesson_roster(uuid) TO authenticated;

-- One moderation action. Returns the people it applies to so the server can
-- change their LiveKit rights (user ids). p_user_id is NULL only for mute_all.
-- Actions: allow_speaking, revoke_speaking, mute, mute_all, remove.
CREATE OR REPLACE FUNCTION public.moderate_live_lesson(
  p_lesson_id uuid, p_user_id uuid, p_action text, p_reason text DEFAULT NULL
)
RETURNS TABLE (user_id uuid)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
#variable_conflict use_column
DECLARE
  v_school uuid;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
BEGIN
  IF NOT public.hosts_live_lesson(p_lesson_id) THEN
    RAISE EXCEPTION 'Lesson not found' USING ERRCODE = 'LBR03';
  END IF;
  IF p_action IS NULL OR p_action NOT IN ('allow_speaking', 'revoke_speaking', 'mute', 'mute_all', 'remove') THEN
    RAISE EXCEPTION 'Unknown action' USING ERRCODE = 'LBRJ4';
  END IF;
  IF (p_action = 'mute_all') <> (p_user_id IS NULL) OR p_user_id = auth.uid() THEN
    RAISE EXCEPTION 'That action needs a learner' USING ERRCODE = 'LBRJ4';
  END IF;
  IF p_action = 'remove' THEN
    v_reason := public.require_reason(p_reason);
  END IF;
  SELECT institution_id INTO v_school FROM public.live_lessons WHERE id = p_lesson_id;

  IF p_action = 'mute_all' THEN
    RETURN QUERY
    UPDATE public.live_lesson_participants p SET muted_at = now()
    WHERE p.lesson_id = p_lesson_id AND p.role = 'learner' AND p.status = 'admitted'
    RETURNING p.user_id;
  ELSE
    IF NOT EXISTS (SELECT 1 FROM public.live_lesson_participants p
                   WHERE p.lesson_id = p_lesson_id AND p.user_id = p_user_id AND p.role = 'learner'
                     AND p.status IN ('admitted', 'waiting')) THEN
      RAISE EXCEPTION 'No such learner in this lesson' USING ERRCODE = 'LBRJ4';
    END IF;
    IF p_action <> 'remove' AND NOT EXISTS (SELECT 1 FROM public.live_lesson_participants p
                   WHERE p.lesson_id = p_lesson_id AND p.user_id = p_user_id AND p.status = 'admitted') THEN
      RAISE EXCEPTION 'That learner isn''t in the room yet' USING ERRCODE = 'LBRJ4';
    END IF;
    RETURN QUERY
    UPDATE public.live_lesson_participants p SET
      can_speak = CASE p_action WHEN 'allow_speaking' THEN true WHEN 'revoke_speaking' THEN false ELSE p.can_speak END,
      muted_at = CASE p_action WHEN 'mute' THEN now() WHEN 'revoke_speaking' THEN now()
                               WHEN 'allow_speaking' THEN NULL ELSE p.muted_at END,
      status = CASE WHEN p_action = 'remove' THEN 'removed' ELSE p.status END,
      removed_by = CASE WHEN p_action = 'remove' THEN auth.uid() ELSE p.removed_by END,
      removed_reason = CASE WHEN p_action = 'remove' THEN v_reason ELSE p.removed_reason END,
      left_at = CASE WHEN p_action = 'remove' THEN now() ELSE p.left_at END
    WHERE p.lesson_id = p_lesson_id AND p.user_id = p_user_id
    RETURNING p.user_id;
  END IF;

  INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id, after, reason)
  VALUES (auth.uid(), 'teacher', v_school, 'live_lesson.' || p_action, 'live_lesson', p_lesson_id::text,
          jsonb_build_object('user_id', p_user_id), v_reason);
END;
$$;
REVOKE ALL ON FUNCTION public.moderate_live_lesson(uuid, uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.moderate_live_lesson(uuid, uuid, text, text) TO authenticated;
