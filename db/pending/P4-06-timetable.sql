-- P4-06: Timetable and school calendar.
--
-- Needs P2-03 .. P3-10 first (it uses teaching_assignments from P3-10).
-- Apply through Lovable (see db/pending/README.md). Do not edit drizzle/ by hand.
-- Tested against Postgres (PGlite) by src/test/db-timetable.test.ts.
--
-- A school admin builds each class's weekly timetable from recurring lessons:
-- a subject, its teacher (who must be assigned to teach it to the class, P3-10),
-- a weekday, a start and end time and a room, from one date to another within
-- the class's academic year. Lessons happen only within the school's terms
-- (P3-02) and not on calendar days that cancel lessons (holidays). One lesson
-- on one date can be cancelled with a reason, by an admin or its teacher.
--
-- Times are school-local wall-clock times ("08:00" at the school). Every read
-- returns real instants (timestamptz) worked out in the school's timezone
-- (institutions.timezone), so people in other timezones see the right time.
--
-- Clashes refused on save: the same class twice at once; the same teacher
-- twice at once (at any school: another school's lesson is reported without
-- its details); the same room twice at once at the school.
--
-- Who sees what: school admins manage their school's timetable and calendar;
-- teachers see the lessons they teach; learners with a login see their class's
-- lessons; parents see their children's. Calendar events are visible to the
-- school's staff, enrolled learners and linked parents.
--
-- Error codes the app understands:
--   LBRT1  a lesson or event detail is invalid (HINT names the field)
--   LBRT2  a clash (HINT: class, teacher or room; DETAIL describes the other lesson)
--   LBRT3  the teacher isn't assigned to teach that subject to that class then
--   LBR02  a reason is required
--   LBR03  not found (or not in a school you manage)

-- 1. Tables -----------------------------------------------------------------------------------
CREATE TABLE public.timetable_slots (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id    uuid NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
  academic_year_id  uuid NOT NULL REFERENCES public.academic_years(id) ON DELETE CASCADE,
  class_id          uuid NOT NULL REFERENCES public.classes(id) ON DELETE CASCADE,
  subject_code      text NOT NULL REFERENCES public.subjects(code),
  membership_id     uuid NOT NULL REFERENCES public.institution_memberships(id) ON DELETE CASCADE,
  -- ISO weekday: 1 = Monday ... 7 = Sunday.
  weekday           smallint NOT NULL CHECK (weekday BETWEEN 1 AND 7),
  starts_at         time NOT NULL,
  ends_at           time NOT NULL,
  room              text CHECK (room IS NULL OR char_length(room) BETWEEN 1 AND 40),
  starts_on         date NOT NULL,
  ends_on           date NOT NULL,
  created_by        uuid,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at AND ends_at - starts_at BETWEEN interval '10 minutes' AND interval '4 hours'),
  -- ends_on before starts_on means it was removed before it began.
  CHECK (ends_on >= starts_on - 1)
);
CREATE INDEX timetable_slots_class_idx ON public.timetable_slots (class_id, weekday);
CREATE INDEX timetable_slots_member_idx ON public.timetable_slots (membership_id, weekday);
CREATE INDEX timetable_slots_school_idx ON public.timetable_slots (institution_id, weekday);

CREATE TABLE public.lesson_cancellations (
  slot_id      uuid NOT NULL REFERENCES public.timetable_slots(id) ON DELETE CASCADE,
  on_date      date NOT NULL,
  reason       text NOT NULL CHECK (char_length(reason) BETWEEN 3 AND 300),
  cancelled_by uuid,
  cancelled_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (slot_id, on_date)
);

CREATE TABLE public.calendar_events (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id   uuid NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
  title            text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 2 AND 120),
  kind             text NOT NULL CHECK (kind IN ('holiday', 'exam', 'event', 'meeting')),
  starts_on        date NOT NULL,
  ends_on          date NOT NULL,
  -- No lessons on these days (public holidays, school closures).
  cancels_lessons  boolean NOT NULL DEFAULT false,
  details          text CHECK (details IS NULL OR char_length(details) <= 500),
  created_by       uuid,
  created_at       timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_on >= starts_on AND ends_on - starts_on <= 366)
);
CREATE INDEX calendar_events_school_idx ON public.calendar_events (institution_id, starts_on);

ALTER TABLE public.timetable_slots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lesson_cancellations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.calendar_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.timetable_slots, public.lesson_cancellations, public.calendar_events
  FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.timetable_slots, public.lesson_cancellations, public.calendar_events TO authenticated;
GRANT ALL ON public.timetable_slots, public.lesson_cancellations, public.calendar_events TO service_role;

CREATE POLICY "School admins read the timetable; teachers their own lessons" ON public.timetable_slots
  FOR SELECT TO authenticated
  USING (
    public.is_platform_admin() OR public.is_school_admin(institution_id)
    OR EXISTS (SELECT 1 FROM public.institution_memberships m
               WHERE m.id = membership_id AND m.user_id = auth.uid() AND m.status = 'active')
  );
CREATE POLICY "Read cancellations of lessons you can read" ON public.lesson_cancellations
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.timetable_slots s WHERE s.id = slot_id));
CREATE POLICY "Members read their school's calendar" ON public.calendar_events
  FOR SELECT TO authenticated
  USING (public.is_platform_admin() OR public.is_institution_member(institution_id));

-- 2. Lesson dates -------------------------------------------------------------------------------
-- Every date each slot happens between p_from and p_to: its weekday, within its
-- own dates, within a term (when the year has terms), not on a day that
-- cancels lessons. Start and end are real instants in the school's timezone.
CREATE OR REPLACE FUNCTION public.lesson_occurrences(p_slot_ids uuid[], p_from date, p_to date)
RETURNS TABLE (slot_id uuid, on_date date, starts_at timestamptz, ends_at timestamptz,
               cancelled boolean, cancel_reason text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT s.id, d.day,
         (d.day + s.starts_at) AT TIME ZONE i.timezone,
         (d.day + s.ends_at) AT TIME ZONE i.timezone,
         x.slot_id IS NOT NULL, x.reason
  FROM public.timetable_slots s
  JOIN public.institutions i ON i.id = s.institution_id
  CROSS JOIN LATERAL (
    SELECT g::date AS day
    FROM generate_series(greatest(p_from, s.starts_on)::timestamp, least(p_to, s.ends_on)::timestamp, interval '1 day') g
  ) d
  LEFT JOIN public.lesson_cancellations x ON x.slot_id = s.id AND x.on_date = d.day
  WHERE s.id = ANY (p_slot_ids)
    AND extract(isodow FROM d.day)::int = s.weekday
    AND (NOT EXISTS (SELECT 1 FROM public.terms t WHERE t.academic_year_id = s.academic_year_id)
         OR EXISTS (SELECT 1 FROM public.terms t
                    WHERE t.academic_year_id = s.academic_year_id AND d.day BETWEEN t.starts_on AND t.ends_on))
    AND NOT EXISTS (SELECT 1 FROM public.calendar_events e
                    WHERE e.institution_id = s.institution_id AND e.cancels_lessons
                      AND d.day BETWEEN e.starts_on AND e.ends_on);
$$;
REVOKE ALL ON FUNCTION public.lesson_occurrences(uuid[], date, date) FROM PUBLIC, anon, authenticated;

-- 3. Clashes ------------------------------------------------------------------------------------------
-- The first clash for a lesson being saved, or nothing. Same weekday, times
-- overlapping, date ranges overlapping, and the same class, teacher or room.
CREATE OR REPLACE FUNCTION public.timetable_clash(
  p_slot_id uuid, p_institution_id uuid, p_class_id uuid, p_membership_id uuid,
  p_weekday smallint, p_starts_at time, p_ends_at time, p_room text, p_starts_on date, p_ends_on date
)
RETURNS TABLE (kind text, detail text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH overlapping AS (
    SELECT s.*, (SELECT user_id FROM public.institution_memberships WHERE id = s.membership_id) AS teacher_user
    FROM public.timetable_slots s
    WHERE s.id IS DISTINCT FROM p_slot_id
      AND s.weekday = p_weekday
      AND s.starts_at < p_ends_at AND p_starts_at < s.ends_at
      AND s.starts_on <= p_ends_on AND p_starts_on <= s.ends_on
      AND s.ends_on >= s.starts_on
  ),
  described AS (
    SELECT o.*, c.name || ' ' || sub.name || ', ' || to_char(o.starts_at, 'HH24:MI') || '-' || to_char(o.ends_at, 'HH24:MI')
           || coalesce(' in ' || o.room, '') AS what
    FROM overlapping o
    JOIN public.classes c ON c.id = o.class_id
    JOIN public.subjects sub ON sub.code = o.subject_code
  )
  SELECT k, d FROM (
    SELECT 1 AS ord, 'class' AS k, what AS d FROM described WHERE class_id = p_class_id
    UNION ALL
    SELECT 2, 'teacher', CASE WHEN institution_id = p_institution_id THEN what ELSE 'a lesson at another school' END
    FROM described
    WHERE teacher_user = (SELECT user_id FROM public.institution_memberships WHERE id = p_membership_id)
    UNION ALL
    SELECT 3, 'room', what FROM described
    WHERE p_room IS NOT NULL AND institution_id = p_institution_id AND lower(btrim(room)) = lower(btrim(p_room))
  ) clashes
  ORDER BY ord
  LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.timetable_clash(uuid, uuid, uuid, uuid, smallint, time, time, text, date, date)
  FROM PUBLIC, anon, authenticated;

-- 4. Saving lessons ------------------------------------------------------------------------------------
-- New (p_slot_id NULL) or changed recurring lesson. Dates default to the
-- class's academic year. Returns the slot id.
CREATE OR REPLACE FUNCTION public.save_timetable_slot(
  p_institution_id uuid,
  p_slot_id uuid,
  p_class_id uuid,
  p_subject_code text,
  p_membership_id uuid,
  p_weekday integer,
  p_starts_at time,
  p_ends_at time,
  p_room text,
  p_starts_on date,
  p_ends_on date
)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor text := public.require_school_admin(p_institution_id);
  v_class public.classes%ROWTYPE;
  v_year public.academic_years%ROWTYPE;
  v_before public.timetable_slots%ROWTYPE;
  v_room text := nullif(btrim(coalesce(p_room, '')), '');
  v_from date;
  v_to date;
  v_clash record;
  v_id uuid;
BEGIN
  IF p_slot_id IS NOT NULL THEN
    SELECT * INTO v_before FROM public.timetable_slots WHERE id = p_slot_id AND institution_id = p_institution_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Lesson not found' USING ERRCODE = 'LBR03';
    END IF;
  END IF;
  SELECT * INTO v_class FROM public.classes WHERE id = p_class_id AND institution_id = p_institution_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Class not found' USING ERRCODE = 'LBR03';
  END IF;
  IF v_class.status <> 'active' THEN
    RAISE EXCEPTION 'Class is archived' USING ERRCODE = 'LBRT1', HINT = 'class';
  END IF;
  SELECT * INTO v_year FROM public.academic_years WHERE id = v_class.academic_year_id;
  IF p_weekday IS NULL OR p_weekday NOT BETWEEN 1 AND 7 THEN
    RAISE EXCEPTION 'Invalid weekday' USING ERRCODE = 'LBRT1', HINT = 'weekday';
  END IF;
  IF p_starts_at IS NULL OR p_ends_at IS NULL OR p_ends_at <= p_starts_at
     OR p_ends_at - p_starts_at NOT BETWEEN interval '10 minutes' AND interval '4 hours' THEN
    RAISE EXCEPTION 'Invalid times' USING ERRCODE = 'LBRT1', HINT = 'times';
  END IF;
  IF v_room IS NOT NULL AND char_length(v_room) > 40 THEN
    RAISE EXCEPTION 'Invalid room' USING ERRCODE = 'LBRT1', HINT = 'room';
  END IF;
  v_from := coalesce(p_starts_on, v_year.starts_on);
  v_to := coalesce(p_ends_on, v_year.ends_on);
  IF v_from < v_year.starts_on OR v_to > v_year.ends_on OR v_to < v_from THEN
    RAISE EXCEPTION 'Dates must fall in the class''s academic year' USING ERRCODE = 'LBRT1', HINT = 'dates';
  END IF;
  -- The teacher must be an active member assigned to this class and subject for those dates.
  IF NOT EXISTS (
    SELECT 1 FROM public.teaching_assignments a
    JOIN public.institution_memberships m ON m.id = a.membership_id
    WHERE a.class_id = p_class_id AND a.subject_code = p_subject_code AND a.membership_id = p_membership_id
      AND m.status = 'active' AND m.institution_id = p_institution_id
      AND public.ranges_overlap(a.starts_on, a.ends_on, v_from, v_to)
  ) THEN
    RAISE EXCEPTION 'Not assigned to teach this' USING ERRCODE = 'LBRT3', HINT = 'teacher';
  END IF;

  -- One save at a time per school, so two admins can't create the same clash at once.
  PERFORM pg_advisory_xact_lock(hashtext('timetable:' || p_institution_id::text));
  SELECT * INTO v_clash FROM public.timetable_clash(p_slot_id, p_institution_id, p_class_id, p_membership_id,
    p_weekday::smallint, p_starts_at, p_ends_at, v_room, v_from, v_to);
  IF FOUND THEN
    RAISE EXCEPTION 'Timetable clash' USING ERRCODE = 'LBRT2', HINT = v_clash.kind, DETAIL = v_clash.detail;
  END IF;

  IF p_slot_id IS NULL THEN
    INSERT INTO public.timetable_slots (institution_id, academic_year_id, class_id, subject_code, membership_id,
      weekday, starts_at, ends_at, room, starts_on, ends_on, created_by)
    VALUES (p_institution_id, v_class.academic_year_id, p_class_id, p_subject_code, p_membership_id,
      p_weekday, p_starts_at, p_ends_at, v_room, v_from, v_to, auth.uid())
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.timetable_slots SET
      academic_year_id = v_class.academic_year_id, class_id = p_class_id, subject_code = p_subject_code,
      membership_id = p_membership_id, weekday = p_weekday, starts_at = p_starts_at, ends_at = p_ends_at,
      room = v_room, starts_on = v_from, ends_on = v_to, updated_at = now()
    WHERE id = p_slot_id
    RETURNING id INTO v_id;
  END IF;

  INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id, before, after)
  VALUES (auth.uid(), v_actor, p_institution_id,
          CASE WHEN p_slot_id IS NULL THEN 'timetable.add' ELSE 'timetable.update' END, 'timetable_slot', v_id::text,
          CASE WHEN p_slot_id IS NULL THEN NULL ELSE jsonb_build_object(
            'weekday', v_before.weekday, 'starts_at', v_before.starts_at, 'ends_at', v_before.ends_at,
            'room', v_before.room, 'subject', v_before.subject_code) END,
          jsonb_build_object('class_id', p_class_id, 'subject', p_subject_code, 'weekday', p_weekday,
            'starts_at', p_starts_at, 'ends_at', p_ends_at, 'room', v_room));
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.save_timetable_slot(uuid, uuid, uuid, text, uuid, integer, time, time, text, date, date)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_timetable_slot(uuid, uuid, uuid, text, uuid, integer, time, time, text, date, date)
  TO authenticated;

-- Stops a recurring lesson from p_from on (lessons before it stay on record).
CREATE OR REPLACE FUNCTION public.end_timetable_slot(p_slot_id uuid, p_from date)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_s public.timetable_slots%ROWTYPE;
  v_actor text;
  v_last date;
BEGIN
  SELECT * INTO v_s FROM public.timetable_slots WHERE id = p_slot_id;
  IF NOT FOUND OR NOT (public.is_platform_admin() OR public.is_school_admin(v_s.institution_id)) THEN
    RAISE EXCEPTION 'Lesson not found' USING ERRCODE = 'LBR03';
  END IF;
  v_actor := public.actor_role_for(v_s.institution_id);
  v_last := greatest(coalesce(p_from, current_date), v_s.starts_on) - 1;
  IF v_last >= v_s.ends_on THEN RETURN; END IF;
  UPDATE public.timetable_slots SET ends_on = v_last, updated_at = now() WHERE id = v_s.id;
  INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id, before, after)
  VALUES (auth.uid(), v_actor, v_s.institution_id, 'timetable.end', 'timetable_slot', v_s.id::text,
          jsonb_build_object('ends_on', v_s.ends_on), jsonb_build_object('ends_on', v_last));
END;
$$;
REVOKE ALL ON FUNCTION public.end_timetable_slot(uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.end_timetable_slot(uuid, date) TO authenticated;

-- 5. Cancelling one lesson --------------------------------------------------------------------------
-- By the school's admins or the lesson's own teacher. The date must be one
-- the lesson actually happens on.
CREATE OR REPLACE FUNCTION public.can_change_lesson(p_slot_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.timetable_slots s
    WHERE s.id = p_slot_id AND (
      public.is_platform_admin() OR public.is_school_admin(s.institution_id)
      OR (public.is_account_active(auth.uid()) AND EXISTS (
        SELECT 1 FROM public.institution_memberships m JOIN public.institutions i ON i.id = m.institution_id
        WHERE m.id = s.membership_id AND m.user_id = auth.uid() AND m.status = 'active' AND i.status = 'active'))
    )
  );
$$;
REVOKE ALL ON FUNCTION public.can_change_lesson(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.cancel_lesson(p_slot_id uuid, p_on date, p_reason text)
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
  IF NOT public.can_change_lesson(p_slot_id) THEN
    RAISE EXCEPTION 'Lesson not found' USING ERRCODE = 'LBR03';
  END IF;
  v_reason := public.require_reason(p_reason);
  IF char_length(v_reason) > 300 THEN
    RAISE EXCEPTION 'Reason too long' USING ERRCODE = 'LBRT1', HINT = 'reason';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.lesson_occurrences(ARRAY[p_slot_id], p_on, p_on)) THEN
    RAISE EXCEPTION 'No lesson on that date' USING ERRCODE = 'LBRT1', HINT = 'date';
  END IF;
  INSERT INTO public.lesson_cancellations (slot_id, on_date, reason, cancelled_by)
  VALUES (p_slot_id, p_on, v_reason, auth.uid())
  ON CONFLICT (slot_id, on_date) DO UPDATE SET reason = EXCLUDED.reason;
  SELECT institution_id INTO v_school FROM public.timetable_slots WHERE id = p_slot_id;
  INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id, after, reason)
  VALUES (auth.uid(),
          CASE WHEN public.is_platform_admin() THEN 'platform_admin'
               WHEN public.is_school_admin(v_school) THEN 'school_admin' ELSE 'teacher' END,
          v_school, 'lesson.cancel', 'timetable_slot', p_slot_id::text, jsonb_build_object('on', p_on), v_reason);
END;
$$;
REVOKE ALL ON FUNCTION public.cancel_lesson(uuid, date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_lesson(uuid, date, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.restore_lesson(p_slot_id uuid, p_on date)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_school uuid;
BEGIN
  IF NOT public.can_change_lesson(p_slot_id) THEN
    RAISE EXCEPTION 'Lesson not found' USING ERRCODE = 'LBR03';
  END IF;
  DELETE FROM public.lesson_cancellations WHERE slot_id = p_slot_id AND on_date = p_on;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT institution_id INTO v_school FROM public.timetable_slots WHERE id = p_slot_id;
  INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id, after)
  VALUES (auth.uid(),
          CASE WHEN public.is_platform_admin() THEN 'platform_admin'
               WHEN public.is_school_admin(v_school) THEN 'school_admin' ELSE 'teacher' END,
          v_school, 'lesson.restore', 'timetable_slot', p_slot_id::text, jsonb_build_object('on', p_on));
END;
$$;
REVOKE ALL ON FUNCTION public.restore_lesson(uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.restore_lesson(uuid, date) TO authenticated;

-- 6. Calendar events ---------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.save_calendar_event(
  p_institution_id uuid,
  p_event_id uuid,
  p_title text,
  p_kind text,
  p_starts_on date,
  p_ends_on date,
  p_cancels_lessons boolean,
  p_details text
)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor text := public.require_school_admin(p_institution_id);
  v_title text := btrim(coalesce(p_title, ''));
  v_details text := nullif(btrim(coalesce(p_details, '')), '');
  v_to date := coalesce(p_ends_on, p_starts_on);
  v_id uuid;
BEGIN
  IF char_length(v_title) NOT BETWEEN 2 AND 120 THEN
    RAISE EXCEPTION 'Invalid title' USING ERRCODE = 'LBRT1', HINT = 'title';
  END IF;
  IF p_kind IS NULL OR p_kind NOT IN ('holiday', 'exam', 'event', 'meeting') THEN
    RAISE EXCEPTION 'Invalid kind' USING ERRCODE = 'LBRT1', HINT = 'kind';
  END IF;
  IF p_starts_on IS NULL OR v_to < p_starts_on OR v_to - p_starts_on > 366 THEN
    RAISE EXCEPTION 'Invalid dates' USING ERRCODE = 'LBRT1', HINT = 'dates';
  END IF;
  IF v_details IS NOT NULL AND char_length(v_details) > 500 THEN
    RAISE EXCEPTION 'Details too long' USING ERRCODE = 'LBRT1', HINT = 'details';
  END IF;
  IF p_event_id IS NULL THEN
    INSERT INTO public.calendar_events (institution_id, title, kind, starts_on, ends_on, cancels_lessons, details, created_by)
    VALUES (p_institution_id, v_title, p_kind, p_starts_on, v_to, coalesce(p_cancels_lessons, false), v_details, auth.uid())
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.calendar_events SET title = v_title, kind = p_kind, starts_on = p_starts_on, ends_on = v_to,
      cancels_lessons = coalesce(p_cancels_lessons, false), details = v_details
    WHERE id = p_event_id AND institution_id = p_institution_id
    RETURNING id INTO v_id;
    IF v_id IS NULL THEN
      RAISE EXCEPTION 'Event not found' USING ERRCODE = 'LBR03';
    END IF;
  END IF;
  INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id, after)
  VALUES (auth.uid(), v_actor, p_institution_id,
          CASE WHEN p_event_id IS NULL THEN 'calendar.add' ELSE 'calendar.update' END, 'calendar_event', v_id::text,
          jsonb_build_object('title', v_title, 'kind', p_kind, 'starts_on', p_starts_on, 'ends_on', v_to,
                             'cancels_lessons', coalesce(p_cancels_lessons, false)));
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.save_calendar_event(uuid, uuid, text, text, date, date, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_calendar_event(uuid, uuid, text, text, date, date, boolean, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.delete_calendar_event(p_event_id uuid)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_e public.calendar_events%ROWTYPE;
BEGIN
  SELECT * INTO v_e FROM public.calendar_events WHERE id = p_event_id;
  IF NOT FOUND OR NOT (public.is_platform_admin() OR public.is_school_admin(v_e.institution_id)) THEN
    RAISE EXCEPTION 'Event not found' USING ERRCODE = 'LBR03';
  END IF;
  DELETE FROM public.calendar_events WHERE id = v_e.id;
  INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id, before)
  VALUES (auth.uid(), public.actor_role_for(v_e.institution_id), v_e.institution_id, 'calendar.delete',
          'calendar_event', v_e.id::text, jsonb_build_object('title', v_e.title, 'starts_on', v_e.starts_on));
END;
$$;
REVOKE ALL ON FUNCTION public.delete_calendar_event(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_calendar_event(uuid) TO authenticated;

-- 7. Reading ----------------------------------------------------------------------------------------
-- The school's recurring lessons (for the admin's timetable editor).
CREATE OR REPLACE FUNCTION public.school_timetable(p_institution_id uuid)
RETURNS TABLE (
  id uuid, class_id uuid, class_name text, grade_code text, subject_code text, subject_name text,
  membership_id uuid, teacher_name text, weekday smallint, starts_at time, ends_at time, room text,
  starts_on date, ends_on date
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.require_school_admin(p_institution_id);
  RETURN QUERY
  SELECT s.id, c.id, c.name, c.grade_code, s.subject_code, sub.name, s.membership_id,
         coalesce(nullif(p.full_name, ''), u.email::text), s.weekday, s.starts_at, s.ends_at, s.room,
         s.starts_on, s.ends_on
  FROM public.timetable_slots s
  JOIN public.classes c ON c.id = s.class_id
  JOIN public.subjects sub ON sub.code = s.subject_code
  JOIN public.institution_memberships m ON m.id = s.membership_id
  JOIN auth.users u ON u.id = m.user_id
  LEFT JOIN public.profiles p ON p.id = m.user_id
  WHERE s.institution_id = p_institution_id AND s.ends_on >= s.starts_on
  ORDER BY c.name, s.weekday, s.starts_at;
END;
$$;
REVOKE ALL ON FUNCTION public.school_timetable(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.school_timetable(uuid) TO authenticated;

-- The signed-in person's lessons between two dates (at most 62 days):
-- lessons they teach ('teaching'), their own class's ('learning') and their
-- children's ('child', with the child's name).
CREATE OR REPLACE FUNCTION public.my_lessons(p_from date, p_to date)
RETURNS TABLE (
  slot_id uuid, on_date date, starts_at timestamptz, ends_at timestamptz, relation text,
  learner_id uuid, learner_name text, institution_id uuid, institution_name text, timezone text,
  class_id uuid, class_name text, subject_code text, subject_name text, teacher_name text, room text,
  cancelled boolean, cancel_reason text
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
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 62 THEN
    RAISE EXCEPTION 'Choose up to 62 days' USING ERRCODE = 'LBRT1', HINT = 'range';
  END IF;
  RETURN QUERY
  WITH mine AS (
    SELECT s.id AS sid, 'teaching'::text AS rel, NULL::uuid AS lid, NULL::date AS f, NULL::date AS t
    FROM public.timetable_slots s
    JOIN public.institution_memberships m ON m.id = s.membership_id
    JOIN public.institutions i ON i.id = m.institution_id
    WHERE m.user_id = auth.uid() AND m.status = 'active' AND i.status = 'active'
    UNION ALL
    SELECT s.id, 'learning', l.id, cm.started_on, cm.ended_on
    FROM public.learners l
    JOIN public.class_memberships cm ON cm.learner_id = l.id
    JOIN public.timetable_slots s ON s.class_id = cm.class_id
    JOIN public.institutions i ON i.id = s.institution_id AND i.status = 'active'
    WHERE l.user_id = auth.uid()
    UNION ALL
    SELECT s.id, 'child', l.id, cm.started_on, cm.ended_on
    FROM public.guardians g
    JOIN public.institutions gi ON gi.id = g.institution_id AND gi.status = 'active'
    JOIN public.learner_guardians lg ON lg.guardian_id = g.id
    JOIN public.learners l ON l.id = lg.learner_id
    JOIN public.class_memberships cm ON cm.learner_id = l.id AND cm.institution_id = g.institution_id
    JOIN public.timetable_slots s ON s.class_id = cm.class_id
    WHERE g.user_id = auth.uid() AND g.status = 'active'
  )
  SELECT o.slot_id, o.on_date, o.starts_at, o.ends_at, mine.rel, mine.lid,
         CASE WHEN mine.rel = 'child' THEN coalesce(l.preferred_name, l.first_name) || ' ' || l.last_name END,
         i.id, i.name, i.timezone, c.id, c.name, s.subject_code, sub.name,
         coalesce(nullif(p.full_name, ''), split_part(u.email::text, '@', 1)), s.room, o.cancelled, o.cancel_reason
  FROM mine
  JOIN public.lesson_occurrences(ARRAY(SELECT DISTINCT sid FROM mine), p_from, p_to) o ON o.slot_id = mine.sid
  JOIN public.timetable_slots s ON s.id = o.slot_id
  JOIN public.institutions i ON i.id = s.institution_id
  JOIN public.classes c ON c.id = s.class_id
  JOIN public.subjects sub ON sub.code = s.subject_code
  JOIN public.institution_memberships m ON m.id = s.membership_id
  JOIN auth.users u ON u.id = m.user_id
  LEFT JOIN public.profiles p ON p.id = m.user_id
  LEFT JOIN public.learners l ON l.id = mine.lid
  WHERE (mine.f IS NULL OR o.on_date >= mine.f) AND (mine.t IS NULL OR o.on_date <= mine.t)
  ORDER BY o.starts_at, c.name, mine.lid;
END;
$$;
REVOKE ALL ON FUNCTION public.my_lessons(date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_lessons(date, date) TO authenticated;

-- Calendar events between two dates at the schools the person belongs to:
-- as staff, as an enrolled learner, or as a linked parent.
CREATE OR REPLACE FUNCTION public.my_calendar_events(p_from date, p_to date)
RETURNS TABLE (
  id uuid, institution_id uuid, institution_name text, title text, kind text,
  starts_on date, ends_on date, cancels_lessons boolean, details text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT e.id, i.id, i.name, e.title, e.kind, e.starts_on, e.ends_on, e.cancels_lessons, e.details
  FROM public.calendar_events e
  JOIN public.institutions i ON i.id = e.institution_id AND i.status = 'active'
  WHERE public.is_account_active(auth.uid())
    AND e.starts_on <= p_to AND e.ends_on >= p_from
    AND (
      EXISTS (SELECT 1 FROM public.institution_memberships m
              WHERE m.institution_id = e.institution_id AND m.user_id = auth.uid() AND m.status = 'active')
      OR EXISTS (SELECT 1 FROM public.learners l JOIN public.enrolments en ON en.learner_id = l.id
                 WHERE l.user_id = auth.uid() AND en.institution_id = e.institution_id AND en.status = 'active')
      OR EXISTS (SELECT 1 FROM public.guardians g
                 WHERE g.user_id = auth.uid() AND g.institution_id = e.institution_id AND g.status = 'active')
    )
  ORDER BY e.starts_on, e.title;
$$;
REVOKE ALL ON FUNCTION public.my_calendar_events(date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_calendar_events(date, date) TO authenticated;

-- A school's calendar for its admins (all events, with who added them).
CREATE OR REPLACE FUNCTION public.school_calendar_events(p_institution_id uuid)
RETURNS TABLE (
  id uuid, title text, kind text, starts_on date, ends_on date, cancels_lessons boolean, details text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT (public.is_platform_admin() OR public.is_institution_member(p_institution_id)) THEN
    RAISE EXCEPTION 'Only this school''s members can see its calendar' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT e.id, e.title, e.kind, e.starts_on, e.ends_on, e.cancels_lessons, e.details
  FROM public.calendar_events e
  WHERE e.institution_id = p_institution_id
  ORDER BY e.starts_on, e.title;
END;
$$;
REVOKE ALL ON FUNCTION public.school_calendar_events(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.school_calendar_events(uuid) TO authenticated;
