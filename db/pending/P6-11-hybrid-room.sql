-- P6-11: Hybrid lessons: learners in the room and learners online, in one session.
--
-- Needs P6-09 first.
-- Apply through Lovable (see db/pending/README.md). Do not edit drizzle/ by hand.
--
-- In a hybrid lesson the teacher's computer is the classroom's connection:
-- its microphone carries the room to remote learners, and remote learners'
-- voices come out of the room's speakers. Learners sitting in the room have
-- no LiveKit connection of their own, so they can't appear in the join and
-- leave reports. The teacher marks who is physically in the room, and
-- attendance counts them as present for the whole lesson (the marking is
-- recorded with who did it and when, so it's an honest record, not a guess).
--
-- Only the lesson's host can mark, only learners currently in the lesson's
-- class can be marked, and only while the lesson is scheduled, live or just
-- ended (up to 2 hours after the end, so a teacher can fix it afterwards).
--
-- Error codes the app understands:
--   LBRH1  a learner isn't in this lesson's class, or the lesson is too old to change
--   LBR03  not found (or you don't host this lesson)

CREATE TABLE public.live_lesson_inroom (
  lesson_id   uuid NOT NULL REFERENCES public.live_lessons(id) ON DELETE CASCADE,
  learner_id  uuid NOT NULL REFERENCES public.learners(id) ON DELETE CASCADE,
  marked_by   uuid NOT NULL,
  marked_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (lesson_id, learner_id)
);

ALTER TABLE public.live_lesson_inroom ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.live_lesson_inroom FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.live_lesson_inroom TO service_role;
-- Everything goes through the functions below.

-- Sets exactly which learners are in the room (an empty list clears it).
CREATE OR REPLACE FUNCTION public.set_inroom_learners(p_lesson_id uuid, p_learner_ids uuid[])
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_l public.live_lessons%ROWTYPE;
  v_ids uuid[] := ARRAY(SELECT DISTINCT unnest(coalesce(p_learner_ids, ARRAY[]::uuid[])));
BEGIN
  IF NOT public.hosts_live_lesson(p_lesson_id) THEN
    RAISE EXCEPTION 'Lesson not found' USING ERRCODE = 'LBR03';
  END IF;
  SELECT * INTO v_l FROM public.live_lessons WHERE id = p_lesson_id;
  IF v_l.status = 'cancelled' OR now() > v_l.ends_at + interval '2 hours' THEN
    RAISE EXCEPTION 'That lesson can''t be changed' USING ERRCODE = 'LBRH1';
  END IF;
  IF EXISTS (
    SELECT 1 FROM unnest(v_ids) x
    WHERE NOT EXISTS (SELECT 1 FROM public.class_memberships cm
                      WHERE cm.class_id = v_l.class_id AND cm.learner_id = x AND cm.ended_on IS NULL)
  ) THEN
    RAISE EXCEPTION 'A learner isn''t in this class' USING ERRCODE = 'LBRH1';
  END IF;
  DELETE FROM public.live_lesson_inroom WHERE lesson_id = p_lesson_id AND NOT (learner_id = ANY (v_ids));
  INSERT INTO public.live_lesson_inroom (lesson_id, learner_id, marked_by)
  SELECT p_lesson_id, x, auth.uid() FROM unnest(v_ids) x
  ON CONFLICT DO NOTHING;
  INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id, after)
  VALUES (auth.uid(), 'teacher', v_l.institution_id, 'live_lesson.inroom', 'live_lesson', p_lesson_id::text,
          jsonb_build_object('learners', cardinality(v_ids)));
  RETURN cardinality(v_ids);
END;
$$;
REVOKE ALL ON FUNCTION public.set_inroom_learners(uuid, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_inroom_learners(uuid, uuid[]) TO authenticated;

-- Who is marked as in the room (the host and the school's admins).
CREATE OR REPLACE FUNCTION public.live_lesson_inroom_learners(p_lesson_id uuid)
RETURNS TABLE (learner_id uuid)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
#variable_conflict use_column
DECLARE
  v_school uuid;
BEGIN
  SELECT institution_id INTO v_school FROM public.live_lessons WHERE id = p_lesson_id;
  IF v_school IS NULL OR NOT (public.hosts_live_lesson(p_lesson_id) OR public.is_platform_admin()
                              OR public.is_school_admin(v_school)) THEN
    RAISE EXCEPTION 'Lesson not found' USING ERRCODE = 'LBR03';
  END IF;
  RETURN QUERY SELECT i.learner_id FROM public.live_lesson_inroom i WHERE i.lesson_id = p_lesson_id;
END;
$$;
REVOKE ALL ON FUNCTION public.live_lesson_inroom_learners(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.live_lesson_inroom_learners(uuid) TO authenticated;

-- The attendance screen shows in-room learners as present for the whole lesson.
-- (live_lesson_attendance from P6-09 is unchanged; the app merges this list with it.)
