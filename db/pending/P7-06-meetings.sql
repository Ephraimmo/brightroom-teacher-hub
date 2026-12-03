-- P7-06: Parent-teacher meeting booking.
--
-- Needs P2-03 .. P7-05 first (it uses membership_teaches(), school_policy() and
-- person_name() from P7-05, and notify_user() from P4-07).
-- Apply through Lovable (see db/pending/README.md). Do not edit drizzle/ by hand.
--
-- A teacher offers meeting slots (a start time, 10 to 60 minutes, online or in
-- person). A parent books an open slot with a teacher who currently teaches one
-- of their children, naming the child. Either side can cancel with a reason;
-- the other is notified. A slot can only ever hold one booking: the database
-- refuses a second booking even if two parents tap at the same moment. A parent
-- can't hold two bookings that overlap in time, and a teacher can't offer
-- overlapping slots.
--
-- Booking needs the school's "Parent messages" policy to be on, like messaging.
--
-- Error codes the app understands:
--   LBRP1  a slot or booking detail is invalid (HINT names the field)
--   LBRP2  the teacher already has a slot at that time
--   LBRP3  someone has already booked that slot
--   LBRP4  the parent already has a meeting at that time
--   LBRP5  booking isn't allowed (not your child's teacher, school switched it off, slot closed)
--   LBR02  a reason is required
--   LBR03  not found (or not yours)

-- 1. Tables ------------------------------------------------------------------------------------
CREATE TABLE public.meeting_slots (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id uuid NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
  membership_id  uuid NOT NULL REFERENCES public.institution_memberships(id) ON DELETE CASCADE,
  starts_at      timestamptz NOT NULL,
  ends_at        timestamptz NOT NULL,
  mode           text NOT NULL CHECK (mode IN ('online', 'in_person')),
  location       text CHECK (location IS NULL OR char_length(location) BETWEEN 1 AND 120),
  created_at     timestamptz NOT NULL DEFAULT now(),
  cancelled_at   timestamptz,
  CHECK (ends_at - starts_at BETWEEN interval '10 minutes' AND interval '60 minutes')
);
CREATE INDEX meeting_slots_member_idx ON public.meeting_slots (membership_id, starts_at);
CREATE INDEX meeting_slots_open_idx ON public.meeting_slots (institution_id, starts_at) WHERE cancelled_at IS NULL;

CREATE TABLE public.meeting_bookings (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slot_id        uuid NOT NULL REFERENCES public.meeting_slots(id) ON DELETE CASCADE,
  parent_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  learner_id     uuid NOT NULL REFERENCES public.learners(id) ON DELETE CASCADE,
  status         text NOT NULL DEFAULT 'booked' CHECK (status IN ('booked', 'cancelled')),
  note           text CHECK (note IS NULL OR char_length(note) <= 300),
  created_at     timestamptz NOT NULL DEFAULT now(),
  cancelled_by   uuid,
  cancelled_reason text,
  cancelled_at   timestamptz
);
-- One live booking per slot, enforced by the database itself.
CREATE UNIQUE INDEX meeting_bookings_one_live_idx ON public.meeting_bookings (slot_id) WHERE status = 'booked';
CREATE INDEX meeting_bookings_parent_idx ON public.meeting_bookings (parent_user_id, status);

ALTER TABLE public.meeting_slots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.meeting_bookings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.meeting_slots, public.meeting_bookings FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.meeting_slots, public.meeting_bookings TO service_role;
-- Everything goes through the functions below.

-- 2. Teachers offer slots ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.my_teacher_membership(p_institution_id uuid)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT m.id FROM public.institution_memberships m
  JOIN public.institutions i ON i.id = m.institution_id AND i.status = 'active'
  WHERE m.institution_id = p_institution_id AND m.user_id = auth.uid() AND m.status = 'active'
    AND m.role = 'teacher' AND public.is_account_active(auth.uid());
$$;
REVOKE ALL ON FUNCTION public.my_teacher_membership(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.add_meeting_slot(
  p_institution_id uuid, p_starts_at timestamptz, p_minutes integer, p_mode text, p_location text
)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_member uuid := public.my_teacher_membership(p_institution_id);
  v_loc text := nullif(btrim(coalesce(p_location, '')), '');
  v_end timestamptz;
  v_id uuid;
BEGIN
  IF v_member IS NULL THEN
    RAISE EXCEPTION 'Only teachers can offer meetings' USING ERRCODE = '42501';
  END IF;
  IF p_starts_at IS NULL OR p_starts_at < now() + interval '1 hour' OR p_starts_at > now() + interval '120 days' THEN
    RAISE EXCEPTION 'Invalid time' USING ERRCODE = 'LBRP1', HINT = 'time';
  END IF;
  IF p_minutes IS NULL OR p_minutes NOT BETWEEN 10 AND 60 THEN
    RAISE EXCEPTION 'Invalid length' USING ERRCODE = 'LBRP1', HINT = 'minutes';
  END IF;
  IF p_mode IS NULL OR p_mode NOT IN ('online', 'in_person') THEN
    RAISE EXCEPTION 'Invalid mode' USING ERRCODE = 'LBRP1', HINT = 'mode';
  END IF;
  IF v_loc IS NOT NULL AND char_length(v_loc) > 120 THEN
    RAISE EXCEPTION 'Invalid location' USING ERRCODE = 'LBRP1', HINT = 'location';
  END IF;
  v_end := p_starts_at + make_interval(mins => p_minutes);
  PERFORM pg_advisory_xact_lock(hashtext('meeting-slots:' || v_member::text));
  IF EXISTS (
    SELECT 1 FROM public.meeting_slots s
    WHERE s.membership_id IN (SELECT id FROM public.institution_memberships WHERE user_id = auth.uid())
      AND s.cancelled_at IS NULL AND s.starts_at < v_end AND p_starts_at < s.ends_at
  ) THEN
    RAISE EXCEPTION 'You already have a slot then' USING ERRCODE = 'LBRP2';
  END IF;
  INSERT INTO public.meeting_slots (institution_id, membership_id, starts_at, ends_at, mode, location)
  VALUES (p_institution_id, v_member, p_starts_at, v_end, p_mode, v_loc)
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.add_meeting_slot(uuid, timestamptz, integer, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.add_meeting_slot(uuid, timestamptz, integer, text, text) TO authenticated;

-- Notifies the other person about a booking event (never blocks the change).
CREATE OR REPLACE FUNCTION public.notify_meeting(p_user uuid, p_title text, p_body text, p_path text, p_slot uuid, p_school uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.notify_user(p_user, 'messages', p_title, p_body, p_path, 'meeting', p_slot::text, p_school);
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'meeting notification not created: %', SQLERRM;
END;
$$;
REVOKE ALL ON FUNCTION public.notify_meeting(uuid, text, text, text, uuid, uuid) FROM PUBLIC, anon, authenticated;

-- 3. Cancelling --------------------------------------------------------------------------------------
-- A teacher cancels one of their slots (and its booking, if any).
CREATE OR REPLACE FUNCTION public.cancel_meeting_slot(p_slot_id uuid, p_reason text)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_s public.meeting_slots%ROWTYPE;
  v_b public.meeting_bookings%ROWTYPE;
  v_reason text;
BEGIN
  SELECT s.* INTO v_s FROM public.meeting_slots s
  JOIN public.institution_memberships m ON m.id = s.membership_id
  WHERE s.id = p_slot_id AND m.user_id = auth.uid() AND s.cancelled_at IS NULL;
  IF NOT FOUND OR NOT public.is_account_active(auth.uid()) THEN
    RAISE EXCEPTION 'Slot not found' USING ERRCODE = 'LBR03';
  END IF;
  v_reason := public.require_reason(p_reason);
  UPDATE public.meeting_slots SET cancelled_at = now() WHERE id = p_slot_id;
  UPDATE public.meeting_bookings SET status = 'cancelled', cancelled_by = auth.uid(), cancelled_reason = v_reason,
         cancelled_at = now()
  WHERE slot_id = p_slot_id AND status = 'booked' RETURNING * INTO v_b;
  IF v_b.id IS NOT NULL THEN
    PERFORM public.notify_meeting(v_b.parent_user_id, 'Your meeting was cancelled',
      public.person_name(auth.uid()) || ' cancelled the meeting: ' || v_reason, '/family/meetings', p_slot_id, v_s.institution_id);
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.cancel_meeting_slot(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_meeting_slot(uuid, text) TO authenticated;

-- 4. Parents book -------------------------------------------------------------------------------------------
-- Open slots with teachers who currently teach one of my children.
CREATE OR REPLACE FUNCTION public.available_meetings()
RETURNS TABLE (
  slot_id uuid, learner_id uuid, learner_name text, teacher_name text, institution_name text,
  starts_at timestamptz, ends_at timestamptz, mode text, location text, timezone text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT s.id, l.id, coalesce(l.preferred_name, l.first_name) || ' ' || l.last_name,
         public.person_name(m.user_id), i.name, s.starts_at, s.ends_at, s.mode, s.location, i.timezone
  FROM public.meeting_slots s
  JOIN public.institution_memberships m ON m.id = s.membership_id AND m.status = 'active'
  JOIN public.institutions i ON i.id = s.institution_id AND i.status = 'active'
  JOIN public.guardians g ON g.user_id = auth.uid() AND g.status = 'active' AND g.institution_id = s.institution_id
  JOIN public.learner_guardians lg ON lg.guardian_id = g.id
  JOIN public.learners l ON l.id = lg.learner_id
  WHERE public.is_account_active(auth.uid())
    AND s.cancelled_at IS NULL AND s.starts_at > now()
    AND NOT EXISTS (SELECT 1 FROM public.meeting_bookings b WHERE b.slot_id = s.id AND b.status = 'booked')
    AND public.school_policy(s.institution_id, 'parent_messaging', true)
    AND public.membership_teaches(s.membership_id, l.id)
  ORDER BY s.starts_at, 3;
$$;
REVOKE ALL ON FUNCTION public.available_meetings() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.available_meetings() TO authenticated;

CREATE OR REPLACE FUNCTION public.book_meeting(p_slot_id uuid, p_learner_id uuid, p_note text)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_s public.meeting_slots%ROWTYPE;
  v_teacher uuid;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_id uuid;
BEGIN
  IF NOT public.is_account_active(auth.uid()) THEN
    RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501';
  END IF;
  IF v_note IS NOT NULL AND char_length(v_note) > 300 THEN
    RAISE EXCEPTION 'Note too long' USING ERRCODE = 'LBRP1', HINT = 'note';
  END IF;
  SELECT * INTO v_s FROM public.meeting_slots WHERE id = p_slot_id FOR UPDATE;
  IF NOT FOUND OR v_s.cancelled_at IS NOT NULL OR v_s.starts_at <= now() THEN
    RAISE EXCEPTION 'That meeting isn''t open' USING ERRCODE = 'LBRP5';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.guardians g
    JOIN public.learner_guardians lg ON lg.guardian_id = g.id AND lg.learner_id = p_learner_id
    WHERE g.user_id = auth.uid() AND g.status = 'active' AND g.institution_id = v_s.institution_id
  ) OR NOT public.membership_teaches(v_s.membership_id, p_learner_id)
    OR NOT public.school_policy(v_s.institution_id, 'parent_messaging', true) THEN
    RAISE EXCEPTION 'You can''t book this meeting' USING ERRCODE = 'LBRP5';
  END IF;
  IF EXISTS (SELECT 1 FROM public.meeting_bookings b JOIN public.meeting_slots x ON x.id = b.slot_id
             WHERE b.slot_id = p_slot_id AND b.status = 'booked') THEN
    RAISE EXCEPTION 'Already booked' USING ERRCODE = 'LBRP3';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.meeting_bookings b JOIN public.meeting_slots x ON x.id = b.slot_id
    WHERE b.parent_user_id = auth.uid() AND b.status = 'booked' AND x.starts_at < v_s.ends_at AND v_s.starts_at < x.ends_at
  ) THEN
    RAISE EXCEPTION 'You already have a meeting then' USING ERRCODE = 'LBRP4';
  END IF;
  INSERT INTO public.meeting_bookings (slot_id, parent_user_id, learner_id, note)
  VALUES (p_slot_id, auth.uid(), p_learner_id, v_note)
  RETURNING id INTO v_id;
  SELECT user_id INTO v_teacher FROM public.institution_memberships WHERE id = v_s.membership_id;
  PERFORM public.notify_meeting(v_teacher, 'New meeting booked',
    public.person_name(auth.uid()) || ' booked a meeting about ' ||
      (SELECT coalesce(preferred_name, first_name) FROM public.learners WHERE id = p_learner_id) || '.',
    '/teach/meetings', p_slot_id, v_s.institution_id);
  RETURN v_id;
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'Already booked' USING ERRCODE = 'LBRP3';
END;
$$;
REVOKE ALL ON FUNCTION public.book_meeting(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.book_meeting(uuid, uuid, text) TO authenticated;

-- A parent cancels their booking (the slot opens again).
CREATE OR REPLACE FUNCTION public.cancel_meeting_booking(p_booking_id uuid, p_reason text)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_b public.meeting_bookings%ROWTYPE;
  v_s public.meeting_slots%ROWTYPE;
  v_reason text;
  v_teacher uuid;
BEGIN
  SELECT * INTO v_b FROM public.meeting_bookings
  WHERE id = p_booking_id AND parent_user_id = auth.uid() AND status = 'booked';
  IF NOT FOUND OR NOT public.is_account_active(auth.uid()) THEN
    RAISE EXCEPTION 'Booking not found' USING ERRCODE = 'LBR03';
  END IF;
  v_reason := public.require_reason(p_reason);
  UPDATE public.meeting_bookings SET status = 'cancelled', cancelled_by = auth.uid(), cancelled_reason = v_reason,
         cancelled_at = now() WHERE id = p_booking_id;
  SELECT * INTO v_s FROM public.meeting_slots WHERE id = v_b.slot_id;
  SELECT user_id INTO v_teacher FROM public.institution_memberships WHERE id = v_s.membership_id;
  PERFORM public.notify_meeting(v_teacher, 'A meeting was cancelled',
    public.person_name(auth.uid()) || ' cancelled: ' || v_reason, '/teach/meetings', v_s.id, v_s.institution_id);
END;
$$;
REVOKE ALL ON FUNCTION public.cancel_meeting_booking(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_meeting_booking(uuid, text) TO authenticated;

-- 5. Lists ------------------------------------------------------------------------------------------------
-- A teacher's slots from today on, with who booked each.
CREATE OR REPLACE FUNCTION public.my_meeting_slots()
RETURNS TABLE (
  slot_id uuid, institution_name text, starts_at timestamptz, ends_at timestamptz, mode text, location text,
  timezone text, cancelled boolean, booking_id uuid, parent_name text, learner_name text, note text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT s.id, i.name, s.starts_at, s.ends_at, s.mode, s.location, i.timezone, s.cancelled_at IS NOT NULL,
         b.id, public.person_name(b.parent_user_id),
         coalesce(l.preferred_name, l.first_name) || ' ' || l.last_name, b.note
  FROM public.meeting_slots s
  JOIN public.institution_memberships m ON m.id = s.membership_id AND m.user_id = auth.uid()
  JOIN public.institutions i ON i.id = s.institution_id
  LEFT JOIN public.meeting_bookings b ON b.slot_id = s.id AND b.status = 'booked'
  LEFT JOIN public.learners l ON l.id = b.learner_id
  WHERE public.is_account_active(auth.uid()) AND s.ends_at > now() - interval '1 day'
  ORDER BY s.starts_at;
$$;
REVOKE ALL ON FUNCTION public.my_meeting_slots() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_meeting_slots() TO authenticated;

-- A parent's bookings, upcoming first.
CREATE OR REPLACE FUNCTION public.my_meetings()
RETURNS TABLE (
  booking_id uuid, slot_id uuid, institution_name text, teacher_name text, learner_name text,
  starts_at timestamptz, ends_at timestamptz, mode text, location text, timezone text, cancelled boolean,
  cancelled_reason text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT b.id, s.id, i.name, public.person_name(m.user_id),
         coalesce(l.preferred_name, l.first_name) || ' ' || l.last_name,
         s.starts_at, s.ends_at, s.mode, s.location, i.timezone, b.status = 'cancelled', b.cancelled_reason
  FROM public.meeting_bookings b
  JOIN public.meeting_slots s ON s.id = b.slot_id
  JOIN public.institution_memberships m ON m.id = s.membership_id
  JOIN public.institutions i ON i.id = s.institution_id
  JOIN public.learners l ON l.id = b.learner_id
  WHERE b.parent_user_id = auth.uid() AND public.is_account_active(auth.uid())
    AND s.ends_at > now() - interval '30 days'
  ORDER BY (b.status = 'cancelled'), s.starts_at;
$$;
REVOKE ALL ON FUNCTION public.my_meetings() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_meetings() TO authenticated;
