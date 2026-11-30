-- P3-08: Grades, classes and class lists.
--
-- Needs P2-03 .. P3-07 first.
-- Apply through Lovable (see db/pending/README.md). Do not edit drizzle/ by hand.
-- Tested against Postgres (PGlite) by src/test/db-classes.test.ts.
--
-- A class (for example "9A") belongs to a school, an academic year and a
-- grade. A learner is in at most one class per school at a time. Class
-- membership keeps its history: moving a learner ends the old membership and
-- starts a new one, with the date and reason; nothing is deleted. Withdrawing
-- a learner from the school (P3-05) also ends their class membership.
-- Promoting a class moves its learners to the next grade's class at the start
-- of a new year.
--
-- Teachers are assigned to classes and subjects in P3-10; until then only
-- school admins (and platform admins) see classes.
--
-- Error codes the app understands:
--   LBR85  a class detail is invalid (HINT names the field)
--   LBR86  a class with this name already exists for that year
--   LBR87  the learner isn't enrolled at this school, or the grade doesn't match
--   LBR88  the class is archived or full
--   LBR03  not found (or not in a school you manage)

CREATE TYPE public.class_status AS ENUM ('active', 'archived');

CREATE TABLE public.classes (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id    uuid NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
  academic_year_id  uuid NOT NULL REFERENCES public.academic_years(id) ON DELETE CASCADE,
  grade_code        text NOT NULL REFERENCES public.grade_levels(code),
  name              text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 40),
  capacity          integer CHECK (capacity IS NULL OR capacity BETWEEN 1 AND 200),
  room              text CHECK (room IS NULL OR char_length(room) <= 40),
  status            public.class_status NOT NULL DEFAULT 'active',
  created_by        uuid,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX classes_name_per_year_idx ON public.classes (academic_year_id, lower(name));
CREATE INDEX classes_institution_idx ON public.classes (institution_id, academic_year_id, grade_code);

CREATE TABLE public.class_memberships (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  class_id      uuid NOT NULL REFERENCES public.classes(id) ON DELETE CASCADE,
  learner_id    uuid NOT NULL REFERENCES public.learners(id) ON DELETE CASCADE,
  institution_id uuid NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
  started_on    date NOT NULL DEFAULT current_date,
  ended_on      date,
  ended_reason  text,
  created_by    uuid,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CHECK (ended_on IS NULL OR ended_on >= started_on)
);
-- One current class per learner per school.
CREATE UNIQUE INDEX class_memberships_current_idx ON public.class_memberships (learner_id, institution_id)
  WHERE ended_on IS NULL;
CREATE INDEX class_memberships_class_idx ON public.class_memberships (class_id) WHERE ended_on IS NULL;

ALTER TABLE public.classes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.class_memberships ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.classes, public.class_memberships FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.classes, public.class_memberships TO authenticated;
GRANT ALL ON public.classes, public.class_memberships TO service_role;
CREATE POLICY "School admins read their classes" ON public.classes FOR SELECT TO authenticated
  USING (public.is_platform_admin() OR public.is_school_admin(institution_id));
CREATE POLICY "School admins read class lists; parents their child's" ON public.class_memberships
  FOR SELECT TO authenticated
  USING (public.is_platform_admin() OR public.is_school_admin(institution_id) OR public.is_linked_parent(learner_id));

-- 1. Create and edit classes -------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.check_class_details(
  p_institution_id uuid, p_year_id uuid, p_grade text, p_name text, p_capacity integer, p_room text
)
RETURNS void
LANGUAGE plpgsql
STABLE
SET search_path = public
AS $$
BEGIN
  IF char_length(btrim(coalesce(p_name, ''))) NOT BETWEEN 1 AND 40 THEN
    RAISE EXCEPTION 'Invalid class name' USING ERRCODE = 'LBR85', HINT = 'name';
  END IF;
  IF p_capacity IS NOT NULL AND p_capacity NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'Invalid capacity' USING ERRCODE = 'LBR85', HINT = 'capacity';
  END IF;
  IF p_room IS NOT NULL AND char_length(p_room) > 40 THEN
    RAISE EXCEPTION 'Invalid room' USING ERRCODE = 'LBR85', HINT = 'room';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.academic_years WHERE id = p_year_id AND institution_id = p_institution_id) THEN
    RAISE EXCEPTION 'Choose one of your school''s academic years' USING ERRCODE = 'LBR85', HINT = 'year';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.institution_grades WHERE institution_id = p_institution_id AND grade_code = p_grade) THEN
    RAISE EXCEPTION 'Grade not offered' USING ERRCODE = 'LBR85', HINT = 'grade';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.check_class_details(uuid, uuid, text, text, integer, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.save_class(
  p_institution_id uuid,
  p_class_id uuid,
  p_year_id uuid,
  p_grade_code text,
  p_name text,
  p_capacity integer,
  p_room text
)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor text := public.require_school_admin(p_institution_id);
  v_room text := nullif(btrim(coalesce(p_room, '')), '');
  v_id uuid := p_class_id;
  v_old public.classes%ROWTYPE;
  v_count integer;
BEGIN
  PERFORM public.check_class_details(p_institution_id, p_year_id, p_grade_code, p_name, p_capacity, v_room);
  IF EXISTS (
    SELECT 1 FROM public.classes c
    WHERE c.academic_year_id = p_year_id AND lower(c.name) = lower(btrim(p_name))
      AND (p_class_id IS NULL OR c.id <> p_class_id)
  ) THEN
    RAISE EXCEPTION 'Class name already used this year' USING ERRCODE = 'LBR86', HINT = 'name';
  END IF;

  IF p_class_id IS NULL THEN
    INSERT INTO public.classes (institution_id, academic_year_id, grade_code, name, capacity, room, created_by)
    VALUES (p_institution_id, p_year_id, p_grade_code, btrim(p_name), p_capacity, v_room, auth.uid())
    RETURNING id INTO v_id;
    INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id, after)
    VALUES (auth.uid(), v_actor, p_institution_id, 'class.create', 'class', v_id::text,
            jsonb_build_object('name', btrim(p_name), 'grade', p_grade_code));
    RETURN v_id;
  END IF;

  SELECT * INTO v_old FROM public.classes WHERE id = p_class_id AND institution_id = p_institution_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Class not found' USING ERRCODE = 'LBR03';
  END IF;
  -- The grade can't change once learners are in the class.
  IF v_old.grade_code <> p_grade_code THEN
    SELECT count(*) INTO v_count FROM public.class_memberships WHERE class_id = v_old.id AND ended_on IS NULL;
    IF v_count > 0 THEN
      RAISE EXCEPTION 'Move the learners out before changing the grade' USING ERRCODE = 'LBR85', HINT = 'grade';
    END IF;
  END IF;
  IF p_capacity IS NOT NULL AND p_capacity < (
    SELECT count(*) FROM public.class_memberships WHERE class_id = v_old.id AND ended_on IS NULL
  ) THEN
    RAISE EXCEPTION 'More learners than the new capacity' USING ERRCODE = 'LBR85', HINT = 'capacity';
  END IF;
  UPDATE public.classes SET academic_year_id = p_year_id, grade_code = p_grade_code, name = btrim(p_name),
    capacity = p_capacity, room = v_room, updated_at = now()
  WHERE id = v_old.id;
  INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id, before, after)
  VALUES (auth.uid(), v_actor, p_institution_id, 'class.update', 'class', v_old.id::text,
          jsonb_build_object('name', v_old.name, 'grade', v_old.grade_code, 'capacity', v_old.capacity, 'room', v_old.room),
          jsonb_build_object('name', btrim(p_name), 'grade', p_grade_code, 'capacity', p_capacity, 'room', v_room));
  RETURN v_old.id;
END;
$$;
REVOKE ALL ON FUNCTION public.save_class(uuid, uuid, uuid, text, text, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_class(uuid, uuid, uuid, text, text, integer, text) TO authenticated;

-- Archive (only when empty) or restore.
CREATE OR REPLACE FUNCTION public.set_class_status(p_class_id uuid, p_status public.class_status)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_c public.classes%ROWTYPE;
BEGIN
  SELECT * INTO v_c FROM public.classes WHERE id = p_class_id FOR UPDATE;
  IF NOT FOUND OR NOT (public.is_platform_admin() OR public.is_school_admin(v_c.institution_id)) THEN
    RAISE EXCEPTION 'Class not found' USING ERRCODE = 'LBR03';
  END IF;
  IF v_c.status = p_status THEN RETURN false; END IF;
  IF p_status = 'archived' AND EXISTS (
    SELECT 1 FROM public.class_memberships WHERE class_id = v_c.id AND ended_on IS NULL
  ) THEN
    RAISE EXCEPTION 'Move the learners out first' USING ERRCODE = 'LBR88';
  END IF;
  UPDATE public.classes SET status = p_status, updated_at = now() WHERE id = v_c.id;
  INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id, before, after)
  VALUES (auth.uid(), public.actor_role_for(v_c.institution_id), v_c.institution_id,
          CASE p_status WHEN 'archived' THEN 'class.archive' ELSE 'class.restore' END, 'class', v_c.id::text,
          jsonb_build_object('status', v_c.status), jsonb_build_object('status', p_status));
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.set_class_status(uuid, public.class_status) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_class_status(uuid, public.class_status) TO authenticated;

-- 2. Put learners in classes, move them, take them out --------------------------------------------
-- Puts each learner in p_class_id (ending any current class at this school),
-- or, when p_class_id is null, takes them out of their class. Returns how many
-- changed. All or nothing: one bad learner stops the whole change.
CREATE OR REPLACE FUNCTION public.assign_learners_to_class(
  p_institution_id uuid,
  p_learner_ids uuid[],
  p_class_id uuid,
  p_reason text
)
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor text := public.require_school_admin(p_institution_id);
  v_class public.classes%ROWTYPE;
  v_learner uuid;
  v_grade text;
  v_current public.class_memberships%ROWTYPE;
  v_changed integer := 0;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
BEGIN
  IF p_class_id IS NOT NULL THEN
    SELECT * INTO v_class FROM public.classes WHERE id = p_class_id AND institution_id = p_institution_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Class not found' USING ERRCODE = 'LBR03';
    END IF;
    IF v_class.status <> 'active' THEN
      RAISE EXCEPTION 'Class is archived' USING ERRCODE = 'LBR88', HINT = 'archived';
    END IF;
  END IF;

  FOREACH v_learner IN ARRAY ARRAY(SELECT DISTINCT unnest(coalesce(p_learner_ids, ARRAY[]::uuid[]))) LOOP
    IF NOT EXISTS (
      SELECT 1 FROM public.enrolments e
      WHERE e.learner_id = v_learner AND e.institution_id = p_institution_id AND e.status = 'active'
    ) THEN
      RAISE EXCEPTION 'Learner not enrolled here' USING ERRCODE = 'LBR87', HINT = 'enrolment';
    END IF;
    SELECT grade_code INTO v_grade FROM public.learners WHERE id = v_learner;
    IF p_class_id IS NOT NULL AND v_grade <> v_class.grade_code THEN
      RAISE EXCEPTION 'Learner is in another grade' USING ERRCODE = 'LBR87', HINT = 'grade';
    END IF;

    SELECT * INTO v_current FROM public.class_memberships
    WHERE learner_id = v_learner AND institution_id = p_institution_id AND ended_on IS NULL
    FOR UPDATE;
    IF FOUND AND v_current.class_id IS NOT DISTINCT FROM p_class_id THEN
      CONTINUE;  -- already there
    END IF;
    IF NOT FOUND AND p_class_id IS NULL THEN
      CONTINUE;  -- not in a class, nothing to take them out of
    END IF;
    IF v_current.id IS NOT NULL THEN
      -- Moving on the same day it started: the old row would be empty, so drop it.
      IF v_current.started_on = current_date THEN
        DELETE FROM public.class_memberships WHERE id = v_current.id;
      ELSE
        UPDATE public.class_memberships
        SET ended_on = current_date, ended_reason = coalesce(v_reason, CASE WHEN p_class_id IS NULL THEN 'Taken out of class' ELSE 'Moved class' END)
        WHERE id = v_current.id;
      END IF;
    END IF;
    IF p_class_id IS NOT NULL THEN
      INSERT INTO public.class_memberships (class_id, learner_id, institution_id, created_by)
      VALUES (p_class_id, v_learner, p_institution_id, auth.uid());
    END IF;
    v_changed := v_changed + 1;
    INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id, before, after, reason)
    VALUES (auth.uid(), v_actor, p_institution_id, 'learner.class_change', 'learner', v_learner::text,
            jsonb_build_object('class_id', v_current.class_id), jsonb_build_object('class_id', p_class_id), v_reason);
  END LOOP;

  IF p_class_id IS NOT NULL AND v_class.capacity IS NOT NULL AND v_class.capacity < (
    SELECT count(*) FROM public.class_memberships WHERE class_id = p_class_id AND ended_on IS NULL
  ) THEN
    RAISE EXCEPTION 'Class is full' USING ERRCODE = 'LBR88', HINT = 'full';
  END IF;
  RETURN v_changed;
END;
$$;
REVOKE ALL ON FUNCTION public.assign_learners_to_class(uuid, uuid[], uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.assign_learners_to_class(uuid, uuid[], uuid, text) TO authenticated;

-- Withdrawing a learner (P3-05) also ends their class.
CREATE OR REPLACE FUNCTION public.end_class_on_withdraw()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.status <> 'active' AND OLD.status = 'active' THEN
    UPDATE public.class_memberships
    SET ended_on = greatest(started_on, coalesce(NEW.ended_on, current_date)),
        ended_reason = coalesce(NEW.ended_reason, 'Left the school')
    WHERE learner_id = NEW.learner_id AND institution_id = NEW.institution_id AND ended_on IS NULL;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER enrolments_end_class AFTER UPDATE OF status ON public.enrolments
  FOR EACH ROW EXECUTE FUNCTION public.end_class_on_withdraw();

-- Changing a learner's grade (on their page) takes them out of a class for the
-- old grade. Promotion sets lb.promoting so the history says "Promoted" instead.
CREATE OR REPLACE FUNCTION public.end_class_on_grade_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.grade_code IS DISTINCT FROM OLD.grade_code
     AND coalesce(current_setting('lb.promoting', true), '') <> 'on' THEN
    UPDATE public.class_memberships m
    SET ended_on = greatest(m.started_on, current_date), ended_reason = 'Grade changed'
    FROM public.classes c
    WHERE m.learner_id = NEW.id AND m.ended_on IS NULL AND c.id = m.class_id AND c.grade_code <> NEW.grade_code;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER learners_end_class_on_grade AFTER UPDATE OF grade_code ON public.learners
  FOR EACH ROW EXECUTE FUNCTION public.end_class_on_grade_change();

-- 3. Promote a class to a new year ----------------------------------------------------------------
-- Moves every current learner of p_from_class into p_to_class (in a later year
-- and the next grade), sets their grade, and keeps their history.
CREATE OR REPLACE FUNCTION public.promote_class(p_from_class uuid, p_to_class uuid)
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_from public.classes%ROWTYPE;
  v_to public.classes%ROWTYPE;
  v_from_year public.academic_years%ROWTYPE;
  v_to_year public.academic_years%ROWTYPE;
  v_ids uuid[];
  v_moved integer;
BEGIN
  SELECT * INTO v_from FROM public.classes WHERE id = p_from_class;
  SELECT * INTO v_to FROM public.classes WHERE id = p_to_class;
  IF v_from.id IS NULL OR v_to.id IS NULL OR v_from.institution_id <> v_to.institution_id THEN
    RAISE EXCEPTION 'Class not found' USING ERRCODE = 'LBR03';
  END IF;
  PERFORM public.require_school_admin(v_from.institution_id);
  SELECT * INTO v_from_year FROM public.academic_years WHERE id = v_from.academic_year_id;
  SELECT * INTO v_to_year FROM public.academic_years WHERE id = v_to.academic_year_id;
  IF v_to_year.starts_on <= v_from_year.starts_on THEN
    RAISE EXCEPTION 'Promote into a later year' USING ERRCODE = 'LBR85', HINT = 'year';
  END IF;

  v_ids := ARRAY(SELECT learner_id FROM public.class_memberships WHERE class_id = v_from.id AND ended_on IS NULL);
  -- The learners take the new class's grade first, so the grade check passes.
  PERFORM set_config('lb.promoting', 'on', true);
  UPDATE public.learners SET grade_code = v_to.grade_code, updated_at = now() WHERE id = ANY (v_ids);
  PERFORM set_config('lb.promoting', 'off', true);
  v_moved := public.assign_learners_to_class(v_from.institution_id, v_ids, v_to.id,
    'Promoted to ' || v_to.name || ' (' || v_to_year.label || ')');
  INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id, before, after)
  VALUES (auth.uid(), public.actor_role_for(v_from.institution_id), v_from.institution_id, 'class.promote', 'class',
          v_from.id::text, jsonb_build_object('class', v_from.name, 'grade', v_from.grade_code),
          jsonb_build_object('class', v_to.name, 'grade', v_to.grade_code, 'learners', v_moved));
  RETURN v_moved;
END;
$$;
REVOKE ALL ON FUNCTION public.promote_class(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.promote_class(uuid, uuid) TO authenticated;

-- 4. Lists --------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.school_classes(p_institution_id uuid)
RETURNS TABLE (
  id uuid, name text, grade_code text, academic_year_id uuid, academic_year text, year_is_current boolean,
  capacity integer, room text, status public.class_status, learner_count integer
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.require_school_admin(p_institution_id);
  RETURN QUERY
  SELECT c.id, c.name, c.grade_code, c.academic_year_id, y.label, y.is_current, c.capacity, c.room, c.status,
         (SELECT count(*)::integer FROM public.class_memberships m WHERE m.class_id = c.id AND m.ended_on IS NULL)
  FROM public.classes c
  JOIN public.academic_years y ON y.id = c.academic_year_id
  JOIN public.grade_levels g ON g.code = c.grade_code
  WHERE c.institution_id = p_institution_id
  ORDER BY y.starts_on DESC, c.status, g.sort_order, lower(c.name);
END;
$$;
REVOKE ALL ON FUNCTION public.school_classes(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.school_classes(uuid) TO authenticated;

-- A class list: current learners, plus those who have left it (with dates).
CREATE OR REPLACE FUNCTION public.class_list(p_class_id uuid)
RETURNS TABLE (
  learner_id uuid, learner_number text, first_name text, last_name text, preferred_name text,
  grade_code text, started_on date, ended_on date, ended_reason text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_school uuid;
BEGIN
  SELECT institution_id INTO v_school FROM public.classes WHERE id = p_class_id;
  IF v_school IS NULL OR NOT (public.is_platform_admin() OR public.is_school_admin(v_school)) THEN
    RAISE EXCEPTION 'Class not found' USING ERRCODE = 'LBR03';
  END IF;
  RETURN QUERY
  SELECT l.id, l.learner_number, l.first_name, l.last_name, l.preferred_name, l.grade_code,
         m.started_on, m.ended_on, m.ended_reason
  FROM public.class_memberships m JOIN public.learners l ON l.id = m.learner_id
  WHERE m.class_id = p_class_id
  ORDER BY (m.ended_on IS NOT NULL), l.last_name, l.first_name, m.started_on DESC;
END;
$$;
REVOKE ALL ON FUNCTION public.class_list(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.class_list(uuid) TO authenticated;

-- A learner's class history at a school.
CREATE OR REPLACE FUNCTION public.learner_class_history(p_learner_id uuid, p_institution_id uuid)
RETURNS TABLE (
  class_id uuid, class_name text, grade_code text, academic_year text,
  started_on date, ended_on date, ended_reason text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.require_school_admin(p_institution_id);
  RETURN QUERY
  SELECT c.id, c.name, c.grade_code, y.label, m.started_on, m.ended_on, m.ended_reason
  FROM public.class_memberships m
  JOIN public.classes c ON c.id = m.class_id
  JOIN public.academic_years y ON y.id = c.academic_year_id
  WHERE m.learner_id = p_learner_id AND m.institution_id = p_institution_id
  ORDER BY m.started_on DESC, m.created_at DESC;
END;
$$;
REVOKE ALL ON FUNCTION public.learner_class_history(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.learner_class_history(uuid, uuid) TO authenticated;

-- school_learners() gains each learner's current class.
DROP FUNCTION public.school_learners(uuid);
CREATE OR REPLACE FUNCTION public.school_learners(p_institution_id uuid)
RETURNS TABLE (
  id uuid, learner_number text, first_name text, last_name text, preferred_name text,
  date_of_birth date, grade_code text, category public.learner_category, learning_mode public.learning_mode,
  enrolled boolean, guardian_count integer, subject_count integer, has_login boolean,
  class_id uuid, class_name text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.require_school_admin(p_institution_id);
  RETURN QUERY
  SELECT l.id, l.learner_number, l.first_name, l.last_name, l.preferred_name, l.date_of_birth,
         l.grade_code, l.category, l.learning_mode,
         EXISTS (SELECT 1 FROM public.enrolments a WHERE a.learner_id = l.id AND a.institution_id = p_institution_id AND a.status = 'active'),
         (SELECT count(*)::integer FROM public.learner_guardians lg JOIN public.guardians g ON g.id = lg.guardian_id
            WHERE lg.learner_id = l.id AND g.institution_id = p_institution_id),
         (SELECT count(*)::integer FROM public.learner_subjects s WHERE s.learner_id = l.id),
         l.user_id IS NOT NULL,
         cm.class_id, c.name
  FROM public.learners l
  LEFT JOIN public.class_memberships cm
    ON cm.learner_id = l.id AND cm.institution_id = p_institution_id AND cm.ended_on IS NULL
  LEFT JOIN public.classes c ON c.id = cm.class_id
  WHERE EXISTS (SELECT 1 FROM public.enrolments e WHERE e.learner_id = l.id AND e.institution_id = p_institution_id)
  ORDER BY 10 DESC, (SELECT g.sort_order FROM public.grade_levels g WHERE g.code = l.grade_code), l.last_name, l.first_name;
END;
$$;
REVOKE ALL ON FUNCTION public.school_learners(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.school_learners(uuid) TO authenticated;
