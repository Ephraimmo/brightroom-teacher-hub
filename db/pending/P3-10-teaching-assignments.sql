-- P3-10: Assign teachers to classes and subjects.
--
-- Needs P2-03 .. P3-09 first.
-- Apply through Lovable (see db/pending/README.md). Do not edit drizzle/ by hand.
-- Tested against Postgres (PGlite) by src/test/db-teaching.test.ts.
--
-- A school admin assigns a teacher to teach one subject to one class, as the
-- lead teacher or a co-teacher, from a start date. An assignment ends on a
-- date with a reason; nothing is deleted, so who taught what, when, is kept.
--
-- What's prevented:
--   - assigning someone who isn't an active teacher (or admin) at the school;
--   - a subject the class doesn't take (or that isn't offered for its grade);
--   - a teacher whose grades (P3-03) don't include the class's grade;
--   - two lead teachers for the same class and subject at the same time;
--   - the same teacher twice for the same class and subject.
--
-- What it grants: while an assignment is current, the teacher can see that
-- class's list and its learners' basic details (name, learner number, grade)
-- through teaches_learner() and my_class_list(). "can_mark" is recorded for
-- the marking features in P7 and P8.
--
-- Error codes the app understands:
--   LBR95  an assignment detail is invalid (HINT names the field)
--   LBR96  that teacher doesn't teach the class's grade (their grades in Staff)
--   LBR97  the class already has a lead teacher for that subject then
--   LBR98  this teacher is already assigned to that class and subject
--   LBR03  not found (or not in a school you manage)

CREATE TYPE public.teaching_role AS ENUM ('lead', 'co_teacher');

CREATE TABLE public.teaching_assignments (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id  uuid NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
  class_id        uuid NOT NULL REFERENCES public.classes(id) ON DELETE CASCADE,
  subject_code    text NOT NULL REFERENCES public.subjects(code),
  membership_id   uuid NOT NULL REFERENCES public.institution_memberships(id) ON DELETE CASCADE,
  role            public.teaching_role NOT NULL DEFAULT 'lead',
  can_mark        boolean NOT NULL DEFAULT true,
  starts_on       date NOT NULL DEFAULT current_date,
  ends_on         date,
  ended_reason    text,
  created_by      uuid,
  created_at      timestamptz NOT NULL DEFAULT now(),
  -- ends_on is the last day taught; the day before starts_on means it never applied.
  CHECK (ends_on IS NULL OR ends_on >= starts_on - 1)
);
CREATE INDEX teaching_assignments_class_idx ON public.teaching_assignments (class_id, subject_code);
CREATE INDEX teaching_assignments_member_idx ON public.teaching_assignments (membership_id);

ALTER TABLE public.teaching_assignments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.teaching_assignments FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.teaching_assignments TO authenticated;
GRANT ALL ON public.teaching_assignments TO service_role;
CREATE POLICY "School admins read assignments; teachers their own" ON public.teaching_assignments
  FOR SELECT TO authenticated
  USING (
    public.is_platform_admin() OR public.is_school_admin(institution_id)
    OR EXISTS (SELECT 1 FROM public.institution_memberships m
               WHERE m.id = membership_id AND m.user_id = auth.uid() AND m.status = 'active')
  );

-- Two date ranges overlap (an open end is "for ever").
CREATE OR REPLACE FUNCTION public.ranges_overlap(a_start date, a_end date, b_start date, b_end date)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT a_start <= coalesce(b_end, 'infinity'::date) AND b_start <= coalesce(a_end, 'infinity'::date);
$$;

-- 1. Assign -------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.assign_teacher(
  p_class_id uuid,
  p_subject_code text,
  p_membership_id uuid,
  p_role public.teaching_role,
  p_starts_on date,
  p_can_mark boolean
)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_c public.classes%ROWTYPE;
  v_m public.institution_memberships%ROWTYPE;
  v_actor text;
  v_start date := coalesce(p_starts_on, current_date);
  v_role public.teaching_role := coalesce(p_role, 'lead');
  v_id uuid;
BEGIN
  SELECT * INTO v_c FROM public.classes WHERE id = p_class_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Class not found' USING ERRCODE = 'LBR03';
  END IF;
  v_actor := public.require_school_admin(v_c.institution_id);
  IF v_c.status <> 'active' THEN
    RAISE EXCEPTION 'Class is archived' USING ERRCODE = 'LBR95', HINT = 'class';
  END IF;

  SELECT * INTO v_m FROM public.institution_memberships WHERE id = p_membership_id;
  IF NOT FOUND OR v_m.institution_id <> v_c.institution_id OR v_m.status <> 'active' THEN
    RAISE EXCEPTION 'Not an active member of staff here' USING ERRCODE = 'LBR95', HINT = 'teacher';
  END IF;
  IF EXISTS (SELECT 1 FROM public.membership_grades WHERE membership_id = v_m.id)
     AND NOT EXISTS (SELECT 1 FROM public.membership_grades WHERE membership_id = v_m.id AND grade_code = v_c.grade_code) THEN
    RAISE EXCEPTION 'Teacher does not teach this grade' USING ERRCODE = 'LBR96', HINT = 'teacher';
  END IF;

  -- The class must take the subject (its class subjects, or what's offered for the grade).
  IF EXISTS (SELECT 1 FROM public.class_subjects WHERE class_id = v_c.id) THEN
    IF NOT EXISTS (SELECT 1 FROM public.class_subjects WHERE class_id = v_c.id AND subject_code = p_subject_code) THEN
      RAISE EXCEPTION 'Class does not take this subject' USING ERRCODE = 'LBR95', HINT = 'subject';
    END IF;
  ELSIF NOT public.subject_offered(v_c.institution_id, p_subject_code, v_c.grade_code) THEN
    RAISE EXCEPTION 'Subject not offered for the class grade' USING ERRCODE = 'LBR95', HINT = 'subject';
  END IF;

  -- Within the class's academic year.
  IF EXISTS (SELECT 1 FROM public.academic_years y WHERE y.id = v_c.academic_year_id AND v_start > y.ends_on) THEN
    RAISE EXCEPTION 'Starts after the academic year ends' USING ERRCODE = 'LBR95', HINT = 'starts_on';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.teaching_assignments a
    WHERE a.class_id = v_c.id AND a.subject_code = p_subject_code AND a.membership_id = v_m.id
      AND public.ranges_overlap(a.starts_on, a.ends_on, v_start, NULL)
  ) THEN
    RAISE EXCEPTION 'Already assigned' USING ERRCODE = 'LBR98', HINT = 'teacher';
  END IF;
  IF v_role = 'lead' AND EXISTS (
    SELECT 1 FROM public.teaching_assignments a
    WHERE a.class_id = v_c.id AND a.subject_code = p_subject_code AND a.role = 'lead'
      AND public.ranges_overlap(a.starts_on, a.ends_on, v_start, NULL)
  ) THEN
    RAISE EXCEPTION 'Class already has a lead teacher for this subject' USING ERRCODE = 'LBR97', HINT = 'role';
  END IF;

  INSERT INTO public.teaching_assignments (institution_id, class_id, subject_code, membership_id, role, can_mark, starts_on, created_by)
  VALUES (v_c.institution_id, v_c.id, p_subject_code, v_m.id, v_role, coalesce(p_can_mark, true), v_start, auth.uid())
  RETURNING id INTO v_id;
  INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id, after)
  VALUES (auth.uid(), v_actor, v_c.institution_id, 'teaching.assign', 'class', v_c.id::text,
          jsonb_build_object('subject', p_subject_code, 'membership_id', v_m.id, 'role', v_role, 'starts_on', v_start));
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.assign_teacher(uuid, text, uuid, public.teaching_role, date, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.assign_teacher(uuid, text, uuid, public.teaching_role, date, boolean) TO authenticated;

-- 2. End an assignment (the record is kept) -----------------------------------------------------
CREATE OR REPLACE FUNCTION public.end_teaching_assignment(p_assignment_id uuid, p_ends_on date, p_reason text)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_a public.teaching_assignments%ROWTYPE;
  v_reason text := public.require_reason(p_reason);
  v_end date := coalesce(p_ends_on, current_date);
BEGIN
  SELECT * INTO v_a FROM public.teaching_assignments WHERE id = p_assignment_id FOR UPDATE;
  IF NOT FOUND OR NOT (public.is_platform_admin() OR public.is_school_admin(v_a.institution_id)) THEN
    RAISE EXCEPTION 'Assignment not found' USING ERRCODE = 'LBR03';
  END IF;
  IF v_a.ends_on IS NOT NULL AND v_a.ends_on <= v_end THEN RETURN false; END IF;
  -- Cancelled before it began: it ends the day before, so it never applies.
  IF v_end < v_a.starts_on THEN
    v_end := v_a.starts_on - 1;
  END IF;
  UPDATE public.teaching_assignments SET ends_on = v_end, ended_reason = v_reason WHERE id = v_a.id;
  INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id, before, after, reason)
  VALUES (auth.uid(), public.actor_role_for(v_a.institution_id), v_a.institution_id, 'teaching.end', 'class',
          v_a.class_id::text, jsonb_build_object('ends_on', v_a.ends_on),
          jsonb_build_object('ends_on', v_end, 'subject', v_a.subject_code, 'membership_id', v_a.membership_id), v_reason);
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.end_teaching_assignment(uuid, date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.end_teaching_assignment(uuid, date, text) TO authenticated;

-- Staff who leave stop teaching from that day.
CREATE OR REPLACE FUNCTION public.end_teaching_on_staff_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.status IN ('suspended', 'removed') AND OLD.status = 'active' THEN
    UPDATE public.teaching_assignments
    -- Access stops today: the last day taught was yesterday.
    SET ends_on = greatest(starts_on - 1, current_date - 1),
        ended_reason = CASE NEW.status WHEN 'removed' THEN 'Left the school' ELSE 'Suspended' END
    WHERE membership_id = NEW.id AND (ends_on IS NULL OR ends_on >= current_date);
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER memberships_end_teaching AFTER UPDATE OF status ON public.institution_memberships
  FOR EACH ROW EXECUTE FUNCTION public.end_teaching_on_staff_change();

-- 3. Who teaches what ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.class_teaching(p_class_id uuid)
RETURNS TABLE (
  id uuid, subject_code text, subject_name text, membership_id uuid, teacher_name text, teacher_email text,
  role public.teaching_role, can_mark boolean, starts_on date, ends_on date, ended_reason text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_school uuid;
BEGIN
  SELECT institution_id INTO v_school FROM public.classes WHERE classes.id = p_class_id;
  IF v_school IS NULL OR NOT (public.is_platform_admin() OR public.is_school_admin(v_school)) THEN
    RAISE EXCEPTION 'Class not found' USING ERRCODE = 'LBR03';
  END IF;
  RETURN QUERY
  SELECT a.id, a.subject_code, s.name, a.membership_id, coalesce(nullif(p.full_name, ''), u.email::text), u.email::text,
         a.role, a.can_mark, a.starts_on, a.ends_on, a.ended_reason
  FROM public.teaching_assignments a
  JOIN public.subjects s ON s.code = a.subject_code
  JOIN public.institution_memberships m ON m.id = a.membership_id
  JOIN auth.users u ON u.id = m.user_id
  LEFT JOIN public.profiles p ON p.id = m.user_id
  WHERE a.class_id = p_class_id
  ORDER BY (a.ends_on IS NOT NULL AND a.ends_on < current_date), s.sort_order, s.name, a.role, a.starts_on DESC;
END;
$$;
REVOKE ALL ON FUNCTION public.class_teaching(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.class_teaching(uuid) TO authenticated;

-- A teacher's own current (and upcoming) classes and subjects.
CREATE OR REPLACE FUNCTION public.my_teaching()
RETURNS TABLE (
  id uuid, institution_id uuid, institution_name text, class_id uuid, class_name text, grade_code text,
  subject_code text, subject_name text, role public.teaching_role, can_mark boolean,
  starts_on date, ends_on date, learner_count integer
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT a.id, i.id, i.name, c.id, c.name, c.grade_code, s.code, s.name, a.role, a.can_mark, a.starts_on, a.ends_on,
         (SELECT count(*)::integer FROM public.class_memberships cm WHERE cm.class_id = c.id AND cm.ended_on IS NULL)
  FROM public.teaching_assignments a
  JOIN public.institution_memberships m ON m.id = a.membership_id
  JOIN public.institutions i ON i.id = a.institution_id
  JOIN public.classes c ON c.id = a.class_id
  JOIN public.subjects s ON s.code = a.subject_code
  WHERE m.user_id = auth.uid() AND m.status = 'active' AND i.status = 'active'
    AND public.is_account_active(auth.uid())
    AND (a.ends_on IS NULL OR a.ends_on >= current_date)
  ORDER BY i.name, c.name, s.name;
$$;
REVOKE ALL ON FUNCTION public.my_teaching() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_teaching() TO authenticated;

-- 4. Teachers see the learners they teach ----------------------------------------------------------
CREATE OR REPLACE FUNCTION public.teaches_learner(p_learner_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_account_active(auth.uid()) AND EXISTS (
    SELECT 1
    FROM public.class_memberships cm
    JOIN public.teaching_assignments a ON a.class_id = cm.class_id
    JOIN public.institution_memberships m ON m.id = a.membership_id
    JOIN public.institutions i ON i.id = a.institution_id
    WHERE cm.learner_id = p_learner_id AND cm.ended_on IS NULL
      AND m.user_id = auth.uid() AND m.status = 'active' AND i.status = 'active'
      AND a.starts_on <= current_date AND (a.ends_on IS NULL OR a.ends_on >= current_date)
  );
$$;
REVOKE ALL ON FUNCTION public.teaches_learner(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.teaches_learner(uuid) TO authenticated;

-- can_view_learner() (P3-05) now includes the learner's current teachers.
CREATE OR REPLACE FUNCTION public.can_view_learner(p_learner_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_platform_admin()
    OR EXISTS (
      SELECT 1 FROM public.enrolments e
      WHERE e.learner_id = p_learner_id AND public.is_school_admin(e.institution_id)
    )
    OR public.is_linked_parent(p_learner_id)
    OR public.teaches_learner(p_learner_id);
$$;

-- The class list for a teacher of that class: names and learner numbers only.
CREATE OR REPLACE FUNCTION public.my_class_list(p_class_id uuid)
RETURNS TABLE (learner_id uuid, learner_number text, first_name text, last_name text, preferred_name text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.teaching_assignments a
    JOIN public.institution_memberships m ON m.id = a.membership_id
    JOIN public.institutions i ON i.id = a.institution_id
    WHERE a.class_id = p_class_id AND m.user_id = auth.uid() AND m.status = 'active' AND i.status = 'active'
      AND a.starts_on <= current_date AND (a.ends_on IS NULL OR a.ends_on >= current_date)
  ) OR NOT public.is_account_active(auth.uid()) THEN
    RAISE EXCEPTION 'You don''t teach this class' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT l.id, l.learner_number, l.first_name, l.last_name, l.preferred_name
  FROM public.class_memberships cm JOIN public.learners l ON l.id = cm.learner_id
  WHERE cm.class_id = p_class_id AND cm.ended_on IS NULL
  ORDER BY l.last_name, l.first_name;
END;
$$;
REVOKE ALL ON FUNCTION public.my_class_list(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_class_list(uuid) TO authenticated;
