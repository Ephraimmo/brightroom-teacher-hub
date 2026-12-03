-- P6-02: Live lesson sessions: schedule, change and cancel.
--
-- Needs P2-03 .. P4-07, P6-01's decision (LiveKit) and the timetable (P4-06).
-- Apply through Lovable (see db/pending/README.md). Do not edit drizzle/ by hand.
--
-- A live lesson is one online (or hybrid) session for one class and subject,
-- hosted by a teacher assigned to teach it (P3-10) or by a school admin. It has
-- a time, a length and a room name derived from its id (lesson-<id>), which is
-- what LiveKit's room is called (src/domain/video.ts). Who may take part is
-- never stored separately: it's the class's current learners, checked when
-- someone joins (P6-03). Nothing here lets anyone into a room.
--
-- What's prevented:
--   - a teacher who isn't assigned to the class and subject (LBRL3);
--   - a lesson in the past, shorter than 10 minutes or longer than 4 hours (LBRL1);
--   - a teacher hosting two overlapping lessons (LBRL2);
--   - changing a lesson that's already cancelled or has ended (LBRL4).
-- A lesson is never deleted: cancelling keeps it, with who cancelled and why.
-- Learners (with a login) and parents of the class are notified when a lesson
-- is scheduled, moved or cancelled.
--
-- Error codes the app understands:
--   LBRL1  a lesson detail is invalid (HINT names the field)
--   LBRL2  the teacher already hosts a lesson at that time
--   LBRL3  you aren't assigned to teach that class and subject
--   LBRL4  that lesson can't be changed any more
--   LBR02  a reason is required
--   LBR03  not found (or not yours)

CREATE TABLE public.live_lessons (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id uuid NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
  class_id       uuid NOT NULL REFERENCES public.classes(id) ON DELETE CASCADE,
  subject_code   text NOT NULL REFERENCES public.subjects(code),
  -- The hosting teacher's membership.
  host_membership_id uuid NOT NULL REFERENCES public.institution_memberships(id) ON DELETE CASCADE,
  title          text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 3 AND 120),
  description    text CHECK (description IS NULL OR char_length(description) <= 1000),
  starts_at      timestamptz NOT NULL,
  ends_at        timestamptz NOT NULL,
  -- online: everyone joins from a device. hybrid: some are in the room (P6-11).
  mode           text NOT NULL DEFAULT 'online' CHECK (mode IN ('online', 'hybrid')),
  status         text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'live', 'ended', 'cancelled')),
  -- The timetable lesson this came from, if any.
  timetable_slot_id uuid REFERENCES public.timetable_slots(id) ON DELETE SET NULL,
  -- LiveKit's room name for this lesson.
  room_name      text GENERATED ALWAYS AS ('lesson-' || id::text) STORED,
  created_by     uuid,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  cancelled_by   uuid,
  cancelled_reason text,
  cancelled_at   timestamptz,
  CHECK (ends_at - starts_at BETWEEN interval '10 minutes' AND interval '4 hours')
);
CREATE INDEX live_lessons_class_idx ON public.live_lessons (class_id, starts_at);
CREATE INDEX live_lessons_host_idx ON public.live_lessons (host_membership_id, starts_at);
CREATE INDEX live_lessons_school_idx ON public.live_lessons (institution_id, starts_at) WHERE status <> 'cancelled';

ALTER TABLE public.live_lessons ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.live_lessons FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.live_lessons TO service_role;
-- Everything goes through the functions below.

-- Does the signed-in person host (an assigned teacher) for this class and subject right now?
CREATE OR REPLACE FUNCTION public.my_hosting_membership(p_class_id uuid, p_subject_code text)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT m.id
  FROM public.teaching_assignments a
  JOIN public.institution_memberships m ON m.id = a.membership_id
  JOIN public.institutions i ON i.id = a.institution_id AND i.status = 'active'
  WHERE a.class_id = p_class_id AND a.subject_code = p_subject_code
    AND m.user_id = auth.uid() AND m.status = 'active' AND public.is_account_active(auth.uid())
    AND a.starts_on <= current_date AND (a.ends_on IS NULL OR a.ends_on >= current_date)
  LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.my_hosting_membership(uuid, text) FROM PUBLIC, anon, authenticated;

-- May the signed-in person change this lesson? Its host, or the school's admins.
CREATE OR REPLACE FUNCTION public.can_manage_live_lesson(p_lesson_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.live_lessons l
    WHERE l.id = p_lesson_id AND (
      public.is_platform_admin() OR public.is_school_admin(l.institution_id)
      OR (public.is_account_active(auth.uid()) AND EXISTS (
            SELECT 1 FROM public.institution_memberships m
            WHERE m.id = l.host_membership_id AND m.user_id = auth.uid() AND m.status = 'active'))
    )
  );
$$;
REVOKE ALL ON FUNCTION public.can_manage_live_lesson(uuid) FROM PUBLIC, anon, authenticated;

-- Tell the class's learners (with a login) and parents (never blocks the change).
CREATE OR REPLACE FUNCTION public.notify_live_lesson(p_lesson_id uuid, p_title text, p_body text)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_l public.live_lessons%ROWTYPE;
  v_user uuid;
  v_count integer := 0;
BEGIN
  SELECT * INTO v_l FROM public.live_lessons WHERE id = p_lesson_id;
  FOR v_user IN
    SELECT DISTINCT u FROM (
      SELECT l.user_id AS u FROM public.class_memberships cm JOIN public.learners l ON l.id = cm.learner_id
      WHERE cm.class_id = v_l.class_id AND cm.ended_on IS NULL AND l.user_id IS NOT NULL
      UNION
      SELECT g.user_id FROM public.class_memberships cm
      JOIN public.learner_guardians lg ON lg.learner_id = cm.learner_id
      JOIN public.guardians g ON g.id = lg.guardian_id AND g.status = 'active' AND g.institution_id = v_l.institution_id
      WHERE cm.class_id = v_l.class_id AND cm.ended_on IS NULL AND g.user_id IS NOT NULL
    ) people
    WHERE u IS DISTINCT FROM auth.uid() AND public.is_account_active(u)
  LOOP
    PERFORM public.notify_user(v_user, 'learning', p_title, p_body, NULL, 'live_lesson', p_lesson_id::text,
                               v_l.institution_id, ARRAY['learner', 'parent']::public.app_role[]);
    v_count := v_count + 1;
  END LOOP;
  RETURN v_count;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'live lesson notification not created: %', SQLERRM;
  RETURN v_count;
END;
$$;
REVOKE ALL ON FUNCTION public.notify_live_lesson(uuid, text, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.check_live_lesson_times(
  p_host_membership uuid, p_lesson_id uuid, p_starts_at timestamptz, p_minutes integer
)
RETURNS timestamptz
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_end timestamptz;
BEGIN
  IF p_starts_at IS NULL OR p_starts_at < now() - interval '5 minutes' OR p_starts_at > now() + interval '400 days' THEN
    RAISE EXCEPTION 'Invalid time' USING ERRCODE = 'LBRL1', HINT = 'time';
  END IF;
  IF p_minutes IS NULL OR p_minutes NOT BETWEEN 10 AND 240 THEN
    RAISE EXCEPTION 'Invalid length' USING ERRCODE = 'LBRL1', HINT = 'minutes';
  END IF;
  v_end := p_starts_at + make_interval(mins => p_minutes);
  IF EXISTS (
    SELECT 1 FROM public.live_lessons x
    JOIN public.institution_memberships xm ON xm.id = x.host_membership_id
    JOIN public.institution_memberships hm ON hm.id = p_host_membership AND hm.user_id = xm.user_id
    WHERE x.status IN ('scheduled', 'live') AND x.id IS DISTINCT FROM p_lesson_id
      AND x.starts_at < v_end AND p_starts_at < x.ends_at
  ) THEN
    RAISE EXCEPTION 'The teacher already hosts a lesson then' USING ERRCODE = 'LBRL2';
  END IF;
  RETURN v_end;
END;
$$;
REVOKE ALL ON FUNCTION public.check_live_lesson_times(uuid, uuid, timestamptz, integer) FROM PUBLIC, anon, authenticated;

-- Schedule a lesson. A teacher hosts their own; a school admin names the host
-- (p_host_membership_id), who must be assigned to the class and subject.
CREATE OR REPLACE FUNCTION public.schedule_live_lesson(
  p_class_id uuid,
  p_subject_code text,
  p_title text,
  p_description text,
  p_starts_at timestamptz,
  p_minutes integer,
  p_mode text,
  p_timetable_slot_id uuid DEFAULT NULL,
  p_host_membership_id uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_class public.classes%ROWTYPE;
  v_host uuid;
  v_title text := btrim(coalesce(p_title, ''));
  v_desc text := nullif(btrim(coalesce(p_description, '')), '');
  v_end timestamptz;
  v_id uuid;
  v_actor text := 'teacher';
BEGIN
  SELECT * INTO v_class FROM public.classes WHERE id = p_class_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Class not found' USING ERRCODE = 'LBR03';
  END IF;
  v_host := public.my_hosting_membership(p_class_id, p_subject_code);
  IF v_host IS NULL THEN
    IF p_host_membership_id IS NOT NULL AND (public.is_platform_admin() OR public.is_school_admin(v_class.institution_id)) THEN
      v_actor := public.actor_role_for(v_class.institution_id);
      IF NOT EXISTS (
        SELECT 1 FROM public.teaching_assignments a
        WHERE a.class_id = p_class_id AND a.subject_code = p_subject_code AND a.membership_id = p_host_membership_id
          AND a.starts_on <= current_date AND (a.ends_on IS NULL OR a.ends_on >= current_date)
      ) THEN
        RAISE EXCEPTION 'That teacher isn''t assigned' USING ERRCODE = 'LBRL3';
      END IF;
      v_host := p_host_membership_id;
    ELSE
      RAISE EXCEPTION 'You aren''t assigned to teach this' USING ERRCODE = 'LBRL3';
    END IF;
  END IF;
  IF char_length(v_title) NOT BETWEEN 3 AND 120 THEN
    RAISE EXCEPTION 'Invalid title' USING ERRCODE = 'LBRL1', HINT = 'title';
  END IF;
  IF v_desc IS NOT NULL AND char_length(v_desc) > 1000 THEN
    RAISE EXCEPTION 'Description too long' USING ERRCODE = 'LBRL1', HINT = 'description';
  END IF;
  IF p_mode IS NULL OR p_mode NOT IN ('online', 'hybrid') THEN
    RAISE EXCEPTION 'Invalid mode' USING ERRCODE = 'LBRL1', HINT = 'mode';
  END IF;
  v_end := public.check_live_lesson_times(v_host, NULL, p_starts_at, p_minutes);
  PERFORM pg_advisory_xact_lock(hashtext('live-lessons:' || v_host::text));
  v_end := public.check_live_lesson_times(v_host, NULL, p_starts_at, p_minutes);

  INSERT INTO public.live_lessons (institution_id, class_id, subject_code, host_membership_id, title, description,
                                   starts_at, ends_at, mode, timetable_slot_id, created_by)
  VALUES (v_class.institution_id, p_class_id, p_subject_code, v_host, v_title, v_desc, p_starts_at, v_end, p_mode,
          p_timetable_slot_id, auth.uid())
  RETURNING id INTO v_id;
  PERFORM public.notify_live_lesson(v_id, 'Live lesson scheduled: ' || v_title,
    v_class.name || ' has a live online lesson. Open Live lessons to see the time.');
  INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id, after)
  VALUES (auth.uid(), v_actor, v_class.institution_id, 'live_lesson.schedule', 'live_lesson', v_id::text,
          jsonb_build_object('class_id', p_class_id, 'subject', p_subject_code, 'starts_at', p_starts_at,
                             'minutes', p_minutes, 'mode', p_mode));
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.schedule_live_lesson(uuid, text, text, text, timestamptz, integer, text, uuid, uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.schedule_live_lesson(uuid, text, text, text, timestamptz, integer, text, uuid, uuid)
  TO authenticated;

-- Change a lesson that hasn't started: title, description, time, length or mode.
CREATE OR REPLACE FUNCTION public.update_live_lesson(
  p_lesson_id uuid, p_title text, p_description text, p_starts_at timestamptz, p_minutes integer, p_mode text
)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_l public.live_lessons%ROWTYPE;
  v_title text := btrim(coalesce(p_title, ''));
  v_desc text := nullif(btrim(coalesce(p_description, '')), '');
  v_end timestamptz;
BEGIN
  IF NOT public.can_manage_live_lesson(p_lesson_id) THEN
    RAISE EXCEPTION 'Lesson not found' USING ERRCODE = 'LBR03';
  END IF;
  SELECT * INTO v_l FROM public.live_lessons WHERE id = p_lesson_id FOR UPDATE;
  IF v_l.status <> 'scheduled' THEN
    RAISE EXCEPTION 'That lesson can''t be changed' USING ERRCODE = 'LBRL4';
  END IF;
  IF char_length(v_title) NOT BETWEEN 3 AND 120 THEN
    RAISE EXCEPTION 'Invalid title' USING ERRCODE = 'LBRL1', HINT = 'title';
  END IF;
  IF v_desc IS NOT NULL AND char_length(v_desc) > 1000 THEN
    RAISE EXCEPTION 'Description too long' USING ERRCODE = 'LBRL1', HINT = 'description';
  END IF;
  IF p_mode IS NULL OR p_mode NOT IN ('online', 'hybrid') THEN
    RAISE EXCEPTION 'Invalid mode' USING ERRCODE = 'LBRL1', HINT = 'mode';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('live-lessons:' || v_l.host_membership_id::text));
  v_end := public.check_live_lesson_times(v_l.host_membership_id, p_lesson_id, p_starts_at, p_minutes);
  UPDATE public.live_lessons SET title = v_title, description = v_desc, starts_at = p_starts_at, ends_at = v_end,
         mode = p_mode, updated_at = now()
  WHERE id = p_lesson_id;
  IF v_l.starts_at IS DISTINCT FROM p_starts_at THEN
    PERFORM public.notify_live_lesson(p_lesson_id, 'Live lesson moved: ' || v_title,
      'The time changed. Open Live lessons to see the new time.');
  END IF;
  INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id, before, after)
  VALUES (auth.uid(), CASE WHEN public.is_platform_admin() THEN 'platform_admin'
                           WHEN public.is_school_admin(v_l.institution_id) THEN 'school_admin' ELSE 'teacher' END,
          v_l.institution_id, 'live_lesson.update', 'live_lesson', p_lesson_id::text,
          jsonb_build_object('title', v_l.title, 'starts_at', v_l.starts_at, 'mode', v_l.mode),
          jsonb_build_object('title', v_title, 'starts_at', p_starts_at, 'minutes', p_minutes, 'mode', p_mode));
END;
$$;
REVOKE ALL ON FUNCTION public.update_live_lesson(uuid, text, text, timestamptz, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_live_lesson(uuid, text, text, timestamptz, integer, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.cancel_live_lesson(p_lesson_id uuid, p_reason text)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_l public.live_lessons%ROWTYPE;
  v_reason text;
BEGIN
  IF NOT public.can_manage_live_lesson(p_lesson_id) THEN
    RAISE EXCEPTION 'Lesson not found' USING ERRCODE = 'LBR03';
  END IF;
  SELECT * INTO v_l FROM public.live_lessons WHERE id = p_lesson_id FOR UPDATE;
  IF v_l.status NOT IN ('scheduled', 'live') THEN
    RAISE EXCEPTION 'That lesson can''t be changed' USING ERRCODE = 'LBRL4';
  END IF;
  v_reason := public.require_reason(p_reason);
  UPDATE public.live_lessons SET status = 'cancelled', cancelled_by = auth.uid(), cancelled_reason = v_reason,
         cancelled_at = now(), updated_at = now()
  WHERE id = p_lesson_id;
  PERFORM public.notify_live_lesson(p_lesson_id, 'Live lesson cancelled: ' || v_l.title, v_reason);
  INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id, reason)
  VALUES (auth.uid(), CASE WHEN public.is_platform_admin() THEN 'platform_admin'
                           WHEN public.is_school_admin(v_l.institution_id) THEN 'school_admin' ELSE 'teacher' END,
          v_l.institution_id, 'live_lesson.cancel', 'live_lesson', p_lesson_id::text, v_reason);
END;
$$;
REVOKE ALL ON FUNCTION public.cancel_live_lesson(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_live_lesson(uuid, text) TO authenticated;

-- Lessons the signed-in person may see between two moments (at most 90 days):
-- hosted by them, their class's (learners), or their children's (parents).
CREATE OR REPLACE FUNCTION public.my_live_lessons(p_from timestamptz, p_to timestamptz)
RETURNS TABLE (
  id uuid, institution_name text, class_id uuid, class_name text, subject_code text, subject_name text,
  teacher_name text, title text, description text, starts_at timestamptz, ends_at timestamptz, mode text,
  status text, cancelled_reason text, room_name text, timezone text, relation text,
  learner_name text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_account_active(auth.uid()) THEN
    RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501';
  END IF;
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > interval '90 days' THEN
    RAISE EXCEPTION 'Choose up to 90 days' USING ERRCODE = 'LBRL1', HINT = 'range';
  END IF;
  RETURN QUERY
  SELECT l.id, i.name, c.id, c.name, s.code, s.name, public.person_name(hm.user_id), l.title, l.description,
         l.starts_at, l.ends_at, l.mode,
         CASE WHEN l.status = 'scheduled' AND l.ends_at < now() THEN 'ended' ELSE l.status END,
         l.cancelled_reason, l.room_name, i.timezone, r.relation, r.learner_name
  FROM (
    SELECT x.id AS lid, 'teaching'::text AS relation, NULL::text AS learner_name
    FROM public.live_lessons x JOIN public.institution_memberships m ON m.id = x.host_membership_id
    WHERE m.user_id = auth.uid()
    UNION
    SELECT x.id, 'learning', NULL
    FROM public.live_lessons x
    JOIN public.class_memberships cm ON cm.class_id = x.class_id AND cm.ended_on IS NULL
    JOIN public.learners le ON le.id = cm.learner_id AND le.user_id = auth.uid()
    UNION
    SELECT x.id, 'child', coalesce(le.preferred_name, le.first_name) || ' ' || le.last_name
    FROM public.live_lessons x
    JOIN public.class_memberships cm ON cm.class_id = x.class_id AND cm.ended_on IS NULL
    JOIN public.learner_guardians lg ON lg.learner_id = cm.learner_id
    JOIN public.guardians g ON g.id = lg.guardian_id AND g.user_id = auth.uid() AND g.status = 'active'
    JOIN public.learners le ON le.id = cm.learner_id
  ) r
  JOIN public.live_lessons l ON l.id = r.lid
  JOIN public.institutions i ON i.id = l.institution_id AND i.status = 'active'
  JOIN public.classes c ON c.id = l.class_id
  JOIN public.subjects s ON s.code = l.subject_code
  JOIN public.institution_memberships hm ON hm.id = l.host_membership_id
  WHERE l.starts_at < p_to AND l.ends_at > p_from
  ORDER BY l.starts_at, c.name;
END;
$$;
REVOKE ALL ON FUNCTION public.my_live_lessons(timestamptz, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_live_lessons(timestamptz, timestamptz) TO authenticated;

-- A school's lessons for its admins.
CREATE OR REPLACE FUNCTION public.school_live_lessons(p_institution_id uuid, p_from timestamptz, p_to timestamptz)
RETURNS TABLE (
  id uuid, class_name text, subject_name text, teacher_name text, title text, starts_at timestamptz,
  ends_at timestamptz, mode text, status text, cancelled_reason text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.require_school_admin(p_institution_id);
  RETURN QUERY
  SELECT l.id, c.name, s.name, public.person_name(hm.user_id), l.title, l.starts_at, l.ends_at, l.mode,
         CASE WHEN l.status = 'scheduled' AND l.ends_at < now() THEN 'ended' ELSE l.status END, l.cancelled_reason
  FROM public.live_lessons l
  JOIN public.classes c ON c.id = l.class_id
  JOIN public.subjects s ON s.code = l.subject_code
  JOIN public.institution_memberships hm ON hm.id = l.host_membership_id
  WHERE l.institution_id = p_institution_id AND l.starts_at < p_to AND l.ends_at > p_from
  ORDER BY l.starts_at, c.name
  LIMIT 500;
END;
$$;
REVOKE ALL ON FUNCTION public.school_live_lessons(uuid, timestamptz, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.school_live_lessons(uuid, timestamptz, timestamptz) TO authenticated;
