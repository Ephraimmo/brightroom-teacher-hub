-- P3-09: Subject catalogue and subject enrolments.
--
-- Needs P2-03 .. P3-08 first.
-- Apply through Lovable (see db/pending/README.md). Do not edit drizzle/ by hand.
-- Tested against Postgres (PGlite) by src/test/db-subjects.test.ts.
--
-- Each school chooses which subjects it offers in which grades: CAPS subjects
-- from the catalogue (P3-05), or its own (for example "Robotics"). A class
-- gets a set of subjects, which can be given to every learner in it. A
-- learner's subjects must be offered by their school for their grade.
--
-- Who sees what: school admins manage their school's offering; a school's
-- own subjects are visible only to that school; a learner with a login sees
-- only their own subjects at schools where they're enrolled (my_subjects()).
-- Teachers get their classes' subjects in P3-10.
--
-- Error codes the app understands:
--   LBR90  a subject detail is invalid (HINT names the field)
--   LBR91  a subject with this name already exists at this school
--   LBR92  the subject isn't offered for that grade (HINT is the subject code)
--   LBR75  (from P3-05) a learner's subject doesn't fit their grade
--   LBR03  not found (or not in a school you manage)

-- 1. School-made subjects live in the same catalogue, owned by the school ------------------
ALTER TABLE public.subjects ADD COLUMN institution_id uuid REFERENCES public.institutions(id) ON DELETE CASCADE;
CREATE UNIQUE INDEX subjects_school_name_idx ON public.subjects (institution_id, lower(name)) WHERE institution_id IS NOT NULL;

DROP POLICY "Everyone signed in can read subjects" ON public.subjects;
CREATE POLICY "CAPS subjects for all; school subjects for that school" ON public.subjects
  FOR SELECT TO authenticated
  USING (institution_id IS NULL OR public.is_institution_member(institution_id) OR public.is_platform_admin());

-- 2. What a school offers, by grade -------------------------------------------------------------
CREATE TABLE public.institution_subjects (
  institution_id  uuid NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
  subject_code    text NOT NULL REFERENCES public.subjects(code) ON DELETE CASCADE,
  grade_code      text NOT NULL REFERENCES public.grade_levels(code),
  PRIMARY KEY (institution_id, subject_code, grade_code)
);

CREATE TABLE public.class_subjects (
  class_id      uuid NOT NULL REFERENCES public.classes(id) ON DELETE CASCADE,
  subject_code  text NOT NULL REFERENCES public.subjects(code) ON DELETE CASCADE,
  PRIMARY KEY (class_id, subject_code)
);

ALTER TABLE public.institution_subjects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.class_subjects ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.institution_subjects, public.class_subjects FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.institution_subjects, public.class_subjects TO authenticated;
GRANT ALL ON public.institution_subjects, public.class_subjects TO service_role;
CREATE POLICY "Members read their school's subjects" ON public.institution_subjects FOR SELECT TO authenticated
  USING (public.is_platform_admin() OR public.is_institution_member(institution_id));
CREATE POLICY "School admins read class subjects" ON public.class_subjects FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.classes c WHERE c.id = class_id
                 AND (public.is_platform_admin() OR public.is_school_admin(c.institution_id))));

-- Is this subject open to this grade at this school? A school that hasn't set
-- up its offering yet falls back to the CAPS phase rule (P3-05).
CREATE OR REPLACE FUNCTION public.subject_offered(p_institution_id uuid, p_subject text, p_grade text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT CASE
    WHEN EXISTS (SELECT 1 FROM public.institution_subjects WHERE institution_id = p_institution_id)
      THEN EXISTS (SELECT 1 FROM public.institution_subjects
                   WHERE institution_id = p_institution_id AND subject_code = p_subject AND grade_code = p_grade)
    ELSE public.subject_fits_grade(p_subject, p_grade)
  END;
$$;
REVOKE ALL ON FUNCTION public.subject_offered(uuid, text, text) FROM PUBLIC, anon, authenticated;

-- 3. Learner subjects must be offered (replaces the P3-05 check) ---------------------------------
CREATE OR REPLACE FUNCTION public.check_learner_details(
  p_institution_id uuid,
  p_first_name text, p_last_name text, p_preferred_name text,
  p_date_of_birth date, p_grade_code text, p_home_language text,
  p_guardian_ids uuid[], p_primary_guardian uuid, p_subject_codes text[]
)
RETURNS void
LANGUAGE plpgsql
STABLE
SET search_path = public
AS $$
DECLARE
  v_code text;
BEGIN
  IF char_length(btrim(coalesce(p_first_name, ''))) NOT BETWEEN 1 AND 80 THEN
    RAISE EXCEPTION 'Invalid first name' USING ERRCODE = 'LBR70', HINT = 'first_name';
  END IF;
  IF char_length(btrim(coalesce(p_last_name, ''))) NOT BETWEEN 1 AND 80 THEN
    RAISE EXCEPTION 'Invalid surname' USING ERRCODE = 'LBR70', HINT = 'last_name';
  END IF;
  IF p_preferred_name IS NOT NULL AND char_length(btrim(p_preferred_name)) > 80 THEN
    RAISE EXCEPTION 'Invalid preferred name' USING ERRCODE = 'LBR70', HINT = 'preferred_name';
  END IF;
  IF p_date_of_birth IS NULL OR p_date_of_birth < DATE '1940-01-01'
     OR p_date_of_birth > (current_date - interval '3 years')::date THEN
    RAISE EXCEPTION 'Invalid date of birth' USING ERRCODE = 'LBR70', HINT = 'date_of_birth';
  END IF;
  IF p_home_language IS NOT NULL AND p_home_language NOT IN ('en', 'af', 'zu', 'xh', 'st', 'tn', 'nso', 'ts', 'ss', 've', 'nr') THEN
    RAISE EXCEPTION 'Invalid language' USING ERRCODE = 'LBR70', HINT = 'home_language';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.institution_grades WHERE institution_id = p_institution_id AND grade_code = p_grade_code
  ) THEN
    RAISE EXCEPTION 'Grade not offered' USING ERRCODE = 'LBR72', HINT = 'grade';
  END IF;
  IF cardinality(coalesce(p_guardian_ids, ARRAY[]::uuid[])) = 0
     AND p_date_of_birth > (current_date - interval '18 years')::date THEN
    RAISE EXCEPTION 'A parent or guardian is needed' USING ERRCODE = 'LBR74', HINT = 'guardians';
  END IF;
  IF EXISTS (
    SELECT 1 FROM unnest(coalesce(p_guardian_ids, ARRAY[]::uuid[])) gid
    WHERE NOT EXISTS (
      SELECT 1 FROM public.guardians g
      WHERE g.id = gid AND g.institution_id = p_institution_id AND g.status = 'active'
    )
  ) THEN
    RAISE EXCEPTION 'Guardian not at this school' USING ERRCODE = 'LBR74', HINT = 'guardians';
  END IF;
  IF p_primary_guardian IS NOT NULL AND NOT (p_primary_guardian = ANY (coalesce(p_guardian_ids, ARRAY[]::uuid[]))) THEN
    RAISE EXCEPTION 'Primary contact must be linked' USING ERRCODE = 'LBR74', HINT = 'guardians';
  END IF;
  FOREACH v_code IN ARRAY coalesce(p_subject_codes, ARRAY[]::text[]) LOOP
    IF NOT public.subject_offered(p_institution_id, v_code, p_grade_code) THEN
      RAISE EXCEPTION 'Subject % is not offered for the grade', v_code USING ERRCODE = 'LBR75', HINT = 'subjects';
    END IF;
  END LOOP;
END;
$$;

-- 4. Managing the offering ---------------------------------------------------------------------
-- Sets the grades a subject is offered in (an empty list stops offering it).
-- Learners who already take it keep it; new choices must follow the offering.
CREATE OR REPLACE FUNCTION public.set_subject_offering(p_institution_id uuid, p_subject_code text, p_grades text[])
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor text := public.require_school_admin(p_institution_id);
  v_subject public.subjects%ROWTYPE;
  v_grades text[] := ARRAY(SELECT DISTINCT unnest(coalesce(p_grades, ARRAY[]::text[])) ORDER BY 1);
  v_before text[];
BEGIN
  SELECT * INTO v_subject FROM public.subjects WHERE code = p_subject_code;
  IF NOT FOUND OR (v_subject.institution_id IS NOT NULL AND v_subject.institution_id <> p_institution_id) THEN
    RAISE EXCEPTION 'Subject not found' USING ERRCODE = 'LBR03';
  END IF;
  IF EXISTS (
    SELECT 1 FROM unnest(v_grades) g
    WHERE NOT EXISTS (SELECT 1 FROM public.institution_grades ig WHERE ig.institution_id = p_institution_id AND ig.grade_code = g)
  ) THEN
    RAISE EXCEPTION 'Grade not offered by the school' USING ERRCODE = 'LBR90', HINT = 'grades';
  END IF;
  -- CAPS subjects keep to their phases; a school's own subject can go anywhere.
  IF v_subject.institution_id IS NULL AND EXISTS (
    SELECT 1 FROM unnest(v_grades) g WHERE NOT public.subject_fits_grade(p_subject_code, g)
  ) THEN
    RAISE EXCEPTION 'Not a CAPS subject for that grade' USING ERRCODE = 'LBR90', HINT = 'grades';
  END IF;

  SELECT coalesce(array_agg(grade_code ORDER BY grade_code), ARRAY[]::text[]) INTO v_before
  FROM public.institution_subjects WHERE institution_id = p_institution_id AND subject_code = p_subject_code;
  IF v_before = v_grades THEN RETURN; END IF;
  DELETE FROM public.institution_subjects
  WHERE institution_id = p_institution_id AND subject_code = p_subject_code AND NOT (grade_code = ANY (v_grades));
  INSERT INTO public.institution_subjects (institution_id, subject_code, grade_code)
  SELECT p_institution_id, p_subject_code, g FROM unnest(v_grades) g ON CONFLICT DO NOTHING;
  INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id, before, after)
  VALUES (auth.uid(), v_actor, p_institution_id, 'subject.offering', 'subject', p_subject_code,
          jsonb_build_object('grades', v_before), jsonb_build_object('grades', v_grades));
END;
$$;
REVOKE ALL ON FUNCTION public.set_subject_offering(uuid, text, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_subject_offering(uuid, text, text[]) TO authenticated;

-- A school's own subject. Returns its code.
CREATE OR REPLACE FUNCTION public.add_school_subject(p_institution_id uuid, p_name text, p_grades text[])
RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor text := public.require_school_admin(p_institution_id);
  v_name text := btrim(coalesce(p_name, ''));
  v_code text;
BEGIN
  IF char_length(v_name) NOT BETWEEN 2 AND 60 THEN
    RAISE EXCEPTION 'Invalid subject name' USING ERRCODE = 'LBR90', HINT = 'name';
  END IF;
  IF EXISTS (SELECT 1 FROM public.subjects WHERE institution_id = p_institution_id AND lower(name) = lower(v_name))
     OR EXISTS (SELECT 1 FROM public.subjects WHERE institution_id IS NULL AND lower(name) = lower(v_name)) THEN
    RAISE EXCEPTION 'Subject already exists' USING ERRCODE = 'LBR91', HINT = 'name';
  END IF;
  v_code := 'S' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10));
  INSERT INTO public.subjects (code, name, phases, sort_order, institution_id)
  VALUES (v_code, v_name, ARRAY['foundation', 'intermediate', 'senior', 'fet'], 100, p_institution_id);
  INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id, after)
  VALUES (auth.uid(), v_actor, p_institution_id, 'subject.create', 'subject', v_code, jsonb_build_object('name', v_name));
  PERFORM public.set_subject_offering(p_institution_id, v_code, p_grades);
  RETURN v_code;
END;
$$;
REVOKE ALL ON FUNCTION public.add_school_subject(uuid, text, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.add_school_subject(uuid, text, text[]) TO authenticated;

-- The catalogue as this school sees it: every CAPS subject and its own, with
-- the grades each is offered in here and how many learners take it.
CREATE OR REPLACE FUNCTION public.school_subjects(p_institution_id uuid)
RETURNS TABLE (code text, name text, phases text[], is_own boolean, grades text[], learner_count integer)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT (public.is_platform_admin() OR public.is_institution_member(p_institution_id)) THEN
    RAISE EXCEPTION 'Only this school''s members can see its subjects' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT s.code, s.name, s.phases, s.institution_id IS NOT NULL,
         coalesce((SELECT array_agg(o.grade_code ORDER BY g.sort_order)
                   FROM public.institution_subjects o JOIN public.grade_levels g ON g.code = o.grade_code
                   WHERE o.institution_id = p_institution_id AND o.subject_code = s.code), ARRAY[]::text[]),
         (SELECT count(*)::integer FROM public.learner_subjects ls
            JOIN public.enrolments e ON e.learner_id = ls.learner_id
           WHERE ls.subject_code = s.code AND e.institution_id = p_institution_id AND e.status = 'active')
  FROM public.subjects s
  WHERE s.institution_id IS NULL OR s.institution_id = p_institution_id
  ORDER BY s.sort_order, s.name;
END;
$$;
REVOKE ALL ON FUNCTION public.school_subjects(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.school_subjects(uuid) TO authenticated;

-- 5. Class subjects ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_class_subjects(p_class_id uuid, p_subject_codes text[])
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_c public.classes%ROWTYPE;
  v_codes text[] := ARRAY(SELECT DISTINCT unnest(coalesce(p_subject_codes, ARRAY[]::text[])) ORDER BY 1);
  v_code text;
  v_before text[];
BEGIN
  SELECT * INTO v_c FROM public.classes WHERE id = p_class_id;
  IF NOT FOUND OR NOT (public.is_platform_admin() OR public.is_school_admin(v_c.institution_id)) THEN
    RAISE EXCEPTION 'Class not found' USING ERRCODE = 'LBR03';
  END IF;
  FOREACH v_code IN ARRAY v_codes LOOP
    IF NOT public.subject_offered(v_c.institution_id, v_code, v_c.grade_code) THEN
      RAISE EXCEPTION 'Subject not offered for the class grade' USING ERRCODE = 'LBR92', HINT = v_code;
    END IF;
  END LOOP;
  SELECT coalesce(array_agg(subject_code ORDER BY subject_code), ARRAY[]::text[]) INTO v_before
  FROM public.class_subjects WHERE class_id = v_c.id;
  IF v_before = v_codes THEN RETURN; END IF;
  DELETE FROM public.class_subjects WHERE class_id = v_c.id AND NOT (subject_code = ANY (v_codes));
  INSERT INTO public.class_subjects (class_id, subject_code) SELECT v_c.id, c FROM unnest(v_codes) c ON CONFLICT DO NOTHING;
  INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id, before, after)
  VALUES (auth.uid(), public.actor_role_for(v_c.institution_id), v_c.institution_id, 'class.subjects', 'class',
          v_c.id::text, jsonb_build_object('subjects', v_before), jsonb_build_object('subjects', v_codes));
END;
$$;
REVOKE ALL ON FUNCTION public.set_class_subjects(uuid, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_class_subjects(uuid, text[]) TO authenticated;

CREATE OR REPLACE FUNCTION public.class_subject_codes(p_class_id uuid)
RETURNS SETOF text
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
  RETURN QUERY SELECT subject_code FROM public.class_subjects WHERE class_id = p_class_id ORDER BY subject_code;
END;
$$;
REVOKE ALL ON FUNCTION public.class_subject_codes(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.class_subject_codes(uuid) TO authenticated;

-- Gives every current learner in the class the class's subjects (adding to,
-- not replacing, what they already take). Returns how many learners changed.
CREATE OR REPLACE FUNCTION public.apply_class_subjects(p_class_id uuid)
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_c public.classes%ROWTYPE;
  v_changed integer;
BEGIN
  SELECT * INTO v_c FROM public.classes WHERE id = p_class_id;
  IF NOT FOUND OR NOT (public.is_platform_admin() OR public.is_school_admin(v_c.institution_id)) THEN
    RAISE EXCEPTION 'Class not found' USING ERRCODE = 'LBR03';
  END IF;
  WITH added AS (
    INSERT INTO public.learner_subjects (learner_id, subject_code)
    SELECT m.learner_id, cs.subject_code
    FROM public.class_memberships m CROSS JOIN public.class_subjects cs
    WHERE m.class_id = v_c.id AND m.ended_on IS NULL AND cs.class_id = v_c.id
    ON CONFLICT DO NOTHING
    RETURNING learner_id
  )
  SELECT count(DISTINCT learner_id) INTO v_changed FROM added;
  INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id, after)
  VALUES (auth.uid(), public.actor_role_for(v_c.institution_id), v_c.institution_id, 'class.subjects_applied',
          'class', v_c.id::text, jsonb_build_object('learners', v_changed));
  RETURN v_changed;
END;
$$;
REVOKE ALL ON FUNCTION public.apply_class_subjects(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.apply_class_subjects(uuid) TO authenticated;

-- 6. A learner's own subject spaces -----------------------------------------------------------------
-- For a signed-in learner: their subjects at schools where they're enrolled.
-- Nothing for anyone else, so learners never see other learners' subjects.
CREATE OR REPLACE FUNCTION public.my_subjects()
RETURNS TABLE (code text, name text, institution_id uuid, institution_name text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT DISTINCT s.code, s.name, i.id, i.name
  FROM public.learners l
  JOIN public.learner_subjects ls ON ls.learner_id = l.id
  JOIN public.subjects s ON s.code = ls.subject_code
  JOIN public.enrolments e ON e.learner_id = l.id AND e.status = 'active'
  JOIN public.institutions i ON i.id = e.institution_id AND i.status = 'active'
  WHERE l.user_id = auth.uid() AND public.is_account_active(auth.uid())
    AND (s.institution_id IS NULL OR s.institution_id = i.id)
  ORDER BY i.name, s.name;
$$;
REVOKE ALL ON FUNCTION public.my_subjects() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_subjects() TO authenticated;

-- May this signed-in learner open this subject's space? (Used by P5 resources and P6 lessons.)
CREATE OR REPLACE FUNCTION public.can_access_subject(p_institution_id uuid, p_subject_code text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.my_subjects() m
    WHERE m.institution_id = p_institution_id AND m.code = p_subject_code
  );
$$;
REVOKE ALL ON FUNCTION public.can_access_subject(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_access_subject(uuid, text) TO authenticated;
