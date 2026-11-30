-- P3-05: Learner registration.
--
-- Needs P2-03 .. P3-04 first.
-- Apply through Lovable (see db/pending/README.md). Do not edit drizzle/ by hand.
-- Tested against Postgres (PGlite) by src/test/db-learners.test.ts.
--
-- A learner is a record first and a login second (docs/plan/README.md): a
-- school admin registers the learner with their grade, subjects and parent or
-- guardian records (from P3-04), and the database gives them a learner number
-- such as LB26-000123-4 (year, sequence, check digit). A login is added later.
--
-- The learner belongs to the school through an enrolment, which keeps its
-- history: withdrawing ends the enrolment and reinstating opens a new one.
-- Classes join the enrolment in P3-08, the school's own subject offering in
-- P3-09, and parents linking by code in P3-06.
--
-- Who can see a learner: platform admins, admins of a school where the learner
-- is (or was) enrolled, and parents whose claimed record is linked to them.
-- Teachers see learners once they are assigned to their classes (P3-10).
-- No ID numbers are stored. The audit log lists which fields changed, never
-- names or dates of birth.
--
-- Error codes the app understands:
--   LBR70  a detail is invalid (HINT names the field)
--   LBR71  a learner with this name and date of birth is already at this school
--   LBR72  the grade isn't offered by this school (HINT 'grade')
--   LBR73  consent to process the learner's information wasn't confirmed
--   LBR74  a parent/guardian link is missing or not from this school (HINT 'guardians')
--   LBR75  a subject doesn't fit the learner's grade (HINT 'subjects')
--   LBR03  not found (or not in a school you manage)

CREATE TYPE public.learner_category AS ENUM ('school_learner', 'matric_rewrite', 'matric_upgrade', 'exam_prep', 'independent');
CREATE TYPE public.learning_mode AS ENUM ('in_person', 'online', 'hybrid');
CREATE TYPE public.enrolment_status AS ENUM ('active', 'transferred', 'withdrawn', 'promoted', 'completed');
CREATE TYPE public.consent_type AS ENUM ('data_processing', 'lesson_recording', 'ai_assistance', 'messaging', 'photo_media');

-- 1. Learner numbers ---------------------------------------------------------------------
-- LByy-nnnnnn-c: c is the Luhn check digit of the eight digits yy nnnnnn, so a
-- mistyped number is caught before it reaches a search. Same rule as
-- src/domain/learner-number.ts.
CREATE SEQUENCE public.learner_number_seq;

CREATE OR REPLACE FUNCTION public.luhn_check_digit(p_digits text)
RETURNS integer
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_sum integer := 0;
  v_d integer;
  v_double boolean := true;
BEGIN
  FOR i IN REVERSE char_length(p_digits)..1 LOOP
    v_d := substr(p_digits, i, 1)::integer;
    IF v_double THEN
      v_d := v_d * 2;
      IF v_d > 9 THEN v_d := v_d - 9; END IF;
    END IF;
    v_sum := v_sum + v_d;
    v_double := NOT v_double;
  END LOOP;
  RETURN (10 - (v_sum % 10)) % 10;
END;
$$;

CREATE OR REPLACE FUNCTION public.next_learner_number()
RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_digits text := to_char(current_date, 'YY') || lpad(nextval('public.learner_number_seq')::text, 6, '0');
BEGIN
  RETURN 'LB' || substr(v_digits, 1, 2) || '-' || substr(v_digits, 3) || '-' || public.luhn_check_digit(v_digits);
END;
$$;
REVOKE ALL ON FUNCTION public.next_learner_number() FROM PUBLIC, anon, authenticated;

-- 2. Subject catalogue (the CAPS subjects; schools pick their offering in P3-09) ------------
CREATE TABLE public.subjects (
  code       text PRIMARY KEY,
  name       text NOT NULL,
  phases     text[] NOT NULL,           -- foundation | intermediate | senior | fet
  sort_order smallint NOT NULL
);
INSERT INTO public.subjects (code, name, phases, sort_order) VALUES
  ('HL',    'Home Language',                         ARRAY['foundation','intermediate','senior','fet'], 1),
  ('FAL',   'First Additional Language',             ARRAY['foundation','intermediate','senior','fet'], 2),
  ('SAL',   'Second Additional Language',            ARRAY['intermediate','senior'], 3),
  ('MATH',  'Mathematics',                           ARRAY['foundation','intermediate','senior','fet'], 4),
  ('MLIT',  'Mathematical Literacy',                 ARRAY['fet'], 5),
  ('TMATH', 'Technical Mathematics',                 ARRAY['fet'], 6),
  ('LSK',   'Life Skills',                           ARRAY['foundation','intermediate'], 7),
  ('NST',   'Natural Sciences and Technology',       ARRAY['intermediate'], 8),
  ('SS',    'Social Sciences',                       ARRAY['intermediate','senior'], 9),
  ('NS',    'Natural Sciences',                      ARRAY['senior'], 10),
  ('TECH',  'Technology',                            ARRAY['senior'], 11),
  ('EMS',   'Economic and Management Sciences',      ARRAY['senior'], 12),
  ('CA',    'Creative Arts',                         ARRAY['senior'], 13),
  ('LO',    'Life Orientation',                      ARRAY['senior','fet'], 14),
  ('PHSC',  'Physical Sciences',                     ARRAY['fet'], 15),
  ('LFSC',  'Life Sciences',                         ARRAY['fet'], 16),
  ('GEOG',  'Geography',                             ARRAY['fet'], 17),
  ('HIST',  'History',                               ARRAY['fet'], 18),
  ('ACC',   'Accounting',                            ARRAY['fet'], 19),
  ('BSTD',  'Business Studies',                      ARRAY['fet'], 20),
  ('ECON',  'Economics',                             ARRAY['fet'], 21),
  ('CAT',   'Computer Applications Technology',      ARRAY['fet'], 22),
  ('IT',    'Information Technology',                ARRAY['fet'], 23),
  ('EGD',   'Engineering Graphics and Design',       ARRAY['fet'], 24),
  ('AGRS',  'Agricultural Sciences',                 ARRAY['fet'], 25),
  ('TOUR',  'Tourism',                               ARRAY['fet'], 26),
  ('CSTD',  'Consumer Studies',                      ARRAY['fet'], 27),
  ('VA',    'Visual Arts',                           ARRAY['fet'], 28),
  ('DRAM',  'Dramatic Arts',                         ARRAY['fet'], 29);
ALTER TABLE public.subjects ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.subjects FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.subjects TO authenticated;
GRANT ALL ON public.subjects TO service_role;
CREATE POLICY "Everyone signed in can read subjects" ON public.subjects FOR SELECT TO authenticated USING (true);

-- Matric rewrite, upgrade and exam preparation use the FET subjects.
CREATE OR REPLACE FUNCTION public.subject_fits_grade(p_subject text, p_grade text)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.subjects s, public.grade_levels g
    WHERE s.code = p_subject AND g.code = p_grade
      AND (CASE WHEN g.phase = 'adult' THEN 'fet' ELSE g.phase END) = ANY (s.phases)
  );
$$;

-- 3. Tables --------------------------------------------------------------------------------
CREATE TABLE public.learners (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  learner_number  text NOT NULL UNIQUE CHECK (learner_number ~ '^LB[0-9]{2}-[0-9]{6}-[0-9]$'),
  first_name      text NOT NULL CHECK (char_length(btrim(first_name)) BETWEEN 1 AND 80),
  last_name       text NOT NULL CHECK (char_length(btrim(last_name)) BETWEEN 1 AND 80),
  preferred_name  text CHECK (preferred_name IS NULL OR char_length(btrim(preferred_name)) BETWEEN 1 AND 80),
  date_of_birth   date NOT NULL CHECK (date_of_birth >= DATE '1940-01-01'),
  grade_code      text NOT NULL REFERENCES public.grade_levels(code),
  category        public.learner_category NOT NULL DEFAULT 'school_learner',
  learning_mode   public.learning_mode NOT NULL DEFAULT 'in_person',
  home_language   text CHECK (home_language IS NULL OR home_language IN ('en', 'af', 'zu', 'xh', 'st', 'tn', 'nso', 'ts', 'ss', 've', 'nr')),
  user_id         uuid UNIQUE REFERENCES auth.users(id) ON DELETE SET NULL,
  created_by      uuid,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX learners_name_idx ON public.learners (last_name, first_name);
CREATE INDEX learners_grade_idx ON public.learners (grade_code);

CREATE TABLE public.enrolments (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  learner_id       uuid NOT NULL REFERENCES public.learners(id) ON DELETE CASCADE,
  institution_id   uuid NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
  academic_year_id uuid REFERENCES public.academic_years(id) ON DELETE SET NULL,
  status           public.enrolment_status NOT NULL DEFAULT 'active',
  enrolled_on      date NOT NULL DEFAULT current_date,
  ended_on         date,
  ended_reason     text,
  created_by       uuid,
  created_at       timestamptz NOT NULL DEFAULT now(),
  CHECK ((status = 'active') = (ended_on IS NULL))
);
CREATE UNIQUE INDEX enrolments_one_active_idx ON public.enrolments (learner_id, institution_id) WHERE status = 'active';
CREATE INDEX enrolments_institution_idx ON public.enrolments (institution_id, status);
CREATE INDEX enrolments_learner_idx ON public.enrolments (learner_id, status);

-- Links to the school's parent and guardian records (P3-04). The relationship
-- is on the guardian record.
CREATE TABLE public.learner_guardians (
  learner_id   uuid NOT NULL REFERENCES public.learners(id) ON DELETE CASCADE,
  guardian_id  uuid NOT NULL REFERENCES public.guardians(id) ON DELETE CASCADE,
  is_primary   boolean NOT NULL DEFAULT false,
  -- How this parent is related to this child, when it differs from their record
  -- (null means the record's relationship). Set when a parent links with a code (P3-06).
  relationship public.guardian_relation,
  linked_via   text NOT NULL DEFAULT 'school' CHECK (linked_via IN ('school', 'code')),
  created_by   uuid,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (learner_id, guardian_id)
);
CREATE INDEX learner_guardians_guardian_idx ON public.learner_guardians (guardian_id);
CREATE UNIQUE INDEX learner_guardians_one_primary_idx ON public.learner_guardians (learner_id) WHERE is_primary;

CREATE TABLE public.learner_subjects (
  learner_id    uuid NOT NULL REFERENCES public.learners(id) ON DELETE CASCADE,
  subject_code  text NOT NULL REFERENCES public.subjects(code),
  added_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (learner_id, subject_code)
);

-- POPIA: who agreed to what, and when. Consent is recorded, never edited;
-- withdrawing consent adds a new row with granted = false.
CREATE TABLE public.consents (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  learner_id      uuid NOT NULL REFERENCES public.learners(id) ON DELETE CASCADE,
  type            public.consent_type NOT NULL,
  granted         boolean NOT NULL,
  recorded_by     uuid,
  institution_id  uuid REFERENCES public.institutions(id) ON DELETE SET NULL,
  source          text NOT NULL CHECK (source IN ('school', 'parent', 'learner')),
  recorded_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX consents_learner_idx ON public.consents (learner_id, type, recorded_at DESC);

-- 4. Who may see a learner -----------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_linked_parent(p_learner_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_account_active(auth.uid()) AND EXISTS (
    SELECT 1
    FROM public.learner_guardians lg
    JOIN public.guardians g ON g.id = lg.guardian_id
    JOIN public.institutions i ON i.id = g.institution_id
    WHERE lg.learner_id = p_learner_id AND g.user_id = auth.uid()
      AND g.status = 'active' AND i.status = 'active'
  );
$$;
REVOKE ALL ON FUNCTION public.is_linked_parent(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_linked_parent(uuid) TO authenticated;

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
    OR public.is_linked_parent(p_learner_id);
$$;
REVOKE ALL ON FUNCTION public.can_view_learner(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_view_learner(uuid) TO authenticated;

ALTER TABLE public.learners ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.enrolments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.learner_guardians ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.learner_subjects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.consents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.learners, public.enrolments, public.learner_guardians, public.learner_subjects, public.consents
  FROM PUBLIC, anon, authenticated;
-- Reads only; every change goes through the functions below.
GRANT SELECT ON public.learners, public.enrolments, public.learner_guardians, public.learner_subjects TO authenticated;
GRANT ALL ON public.learners, public.enrolments, public.learner_guardians, public.learner_subjects, public.consents TO service_role;

CREATE POLICY "Authorised people read learners" ON public.learners FOR SELECT TO authenticated
  USING (public.can_view_learner(id));
CREATE POLICY "Authorised people read enrolments" ON public.enrolments FOR SELECT TO authenticated
  USING (public.is_platform_admin() OR public.is_school_admin(institution_id) OR public.is_linked_parent(learner_id));
CREATE POLICY "Authorised people read guardian links" ON public.learner_guardians FOR SELECT TO authenticated
  USING (public.can_view_learner(learner_id));
CREATE POLICY "Authorised people read learner subjects" ON public.learner_subjects FOR SELECT TO authenticated
  USING (public.can_view_learner(learner_id));
-- Consents are read through learner_detail(); no direct reads.

-- 5. Validation shared by register and update ---------------------------------------------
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
  -- At least 3 years old, born from 1940.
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

  -- Learners under 18 need at least one parent or guardian record.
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
    IF NOT public.subject_fits_grade(v_code, p_grade_code) THEN
      RAISE EXCEPTION 'Subject % does not fit the grade', v_code USING ERRCODE = 'LBR75', HINT = 'subjects';
    END IF;
  END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION public.check_learner_details(uuid, text, text, text, date, text, text, uuid[], uuid, text[]) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.replace_learner_links(
  p_learner_id uuid, p_guardian_ids uuid[], p_primary_guardian uuid, p_subject_codes text[]
)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ids uuid[] := ARRAY(SELECT DISTINCT unnest(coalesce(p_guardian_ids, ARRAY[]::uuid[])));
  v_primary uuid := coalesce(p_primary_guardian, (SELECT min(x::text)::uuid FROM unnest(v_ids) x));
BEGIN
  DELETE FROM public.learner_guardians WHERE learner_id = p_learner_id AND NOT (guardian_id = ANY (v_ids));
  UPDATE public.learner_guardians SET is_primary = false WHERE learner_id = p_learner_id;
  INSERT INTO public.learner_guardians (learner_id, guardian_id, is_primary, created_by)
  SELECT p_learner_id, gid, gid = v_primary, auth.uid() FROM unnest(v_ids) gid
  ON CONFLICT (learner_id, guardian_id) DO UPDATE SET is_primary = EXCLUDED.is_primary;

  DELETE FROM public.learner_subjects
  WHERE learner_id = p_learner_id AND NOT (subject_code = ANY (coalesce(p_subject_codes, ARRAY[]::text[])));
  INSERT INTO public.learner_subjects (learner_id, subject_code)
  SELECT DISTINCT p_learner_id, c FROM unnest(coalesce(p_subject_codes, ARRAY[]::text[])) c
  ON CONFLICT DO NOTHING;
END;
$$;
REVOKE ALL ON FUNCTION public.replace_learner_links(uuid, uuid[], uuid, text[]) FROM PUBLIC, anon, authenticated;

-- 6. Register a learner --------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.register_learner(
  p_institution_id uuid,
  p_first_name text,
  p_last_name text,
  p_preferred_name text,
  p_date_of_birth date,
  p_grade_code text,
  p_category public.learner_category,
  p_learning_mode public.learning_mode,
  p_home_language text,
  p_guardian_ids uuid[],
  p_primary_guardian uuid,
  p_subject_codes text[],
  p_consent_confirmed boolean
)
RETURNS TABLE (id uuid, learner_number text)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor text := public.require_school_admin(p_institution_id);
  v_preferred text := nullif(btrim(coalesce(p_preferred_name, '')), '');
  v_language text := nullif(btrim(coalesce(p_home_language, '')), '');
  v_id uuid;
  v_number text;
  v_existing text;
BEGIN
  PERFORM public.check_learner_details(p_institution_id, p_first_name, p_last_name, v_preferred,
    p_date_of_birth, p_grade_code, v_language, p_guardian_ids, p_primary_guardian, p_subject_codes);
  IF NOT coalesce(p_consent_confirmed, false) THEN
    RAISE EXCEPTION 'Consent not confirmed' USING ERRCODE = 'LBR73', HINT = 'consent';
  END IF;

  SELECT l.learner_number INTO v_existing
  FROM public.learners l
  JOIN public.enrolments e ON e.learner_id = l.id
  WHERE e.institution_id = p_institution_id AND e.status = 'active'
    AND lower(l.first_name) = lower(btrim(p_first_name)) AND lower(l.last_name) = lower(btrim(p_last_name))
    AND l.date_of_birth = p_date_of_birth
  LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'Already registered as %', v_existing USING ERRCODE = 'LBR71', HINT = v_existing;
  END IF;

  v_number := public.next_learner_number();
  INSERT INTO public.learners (learner_number, first_name, last_name, preferred_name, date_of_birth,
    grade_code, category, learning_mode, home_language, created_by)
  VALUES (v_number, btrim(p_first_name), btrim(p_last_name), v_preferred, p_date_of_birth,
    p_grade_code, coalesce(p_category, 'school_learner'), coalesce(p_learning_mode, 'in_person'), v_language, auth.uid())
  RETURNING learners.id INTO v_id;

  INSERT INTO public.enrolments (learner_id, institution_id, academic_year_id, created_by)
  VALUES (v_id, p_institution_id,
    (SELECT y.id FROM public.academic_years y WHERE y.institution_id = p_institution_id AND y.is_current),
    auth.uid());
  PERFORM public.replace_learner_links(v_id, p_guardian_ids, p_primary_guardian, p_subject_codes);
  INSERT INTO public.consents (learner_id, type, granted, recorded_by, institution_id, source)
  VALUES (v_id, 'data_processing', true, auth.uid(), p_institution_id, 'school');

  INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id, after)
  VALUES (auth.uid(), v_actor, p_institution_id, 'learner.register', 'learner', v_id::text,
          jsonb_build_object('learner_number', v_number, 'grade', p_grade_code,
            'guardians', cardinality(coalesce(p_guardian_ids, ARRAY[]::uuid[])),
            'subjects', cardinality(coalesce(p_subject_codes, ARRAY[]::text[]))));
  RETURN QUERY SELECT v_id, v_number;
END;
$$;
REVOKE ALL ON FUNCTION public.register_learner(uuid, text, text, text, date, text, public.learner_category, public.learning_mode, text, uuid[], uuid, text[], boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.register_learner(uuid, text, text, text, date, text, public.learner_category, public.learning_mode, text, uuid[], uuid, text[], boolean) TO authenticated;

-- 7. A learner the caller manages at a given school ----------------------------------------
CREATE OR REPLACE FUNCTION public.managed_learner(p_learner_id uuid, p_institution_id uuid)
RETURNS public.learners
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_l public.learners%ROWTYPE;
BEGIN
  SELECT l.* INTO v_l FROM public.learners l WHERE l.id = p_learner_id FOR UPDATE;
  IF NOT FOUND
     OR NOT (public.is_platform_admin() OR public.is_school_admin(p_institution_id))
     OR NOT EXISTS (SELECT 1 FROM public.enrolments e WHERE e.learner_id = p_learner_id AND e.institution_id = p_institution_id)
  THEN
    RAISE EXCEPTION 'Learner not found' USING ERRCODE = 'LBR03';
  END IF;
  RETURN v_l;
END;
$$;
REVOKE ALL ON FUNCTION public.managed_learner(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- 8. Update a learner ------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.update_learner(
  p_learner_id uuid,
  p_institution_id uuid,
  p_first_name text,
  p_last_name text,
  p_preferred_name text,
  p_date_of_birth date,
  p_grade_code text,
  p_category public.learner_category,
  p_learning_mode public.learning_mode,
  p_home_language text,
  p_guardian_ids uuid[],
  p_primary_guardian uuid,
  p_subject_codes text[]
)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_l public.learners%ROWTYPE := public.managed_learner(p_learner_id, p_institution_id);
  v_preferred text := nullif(btrim(coalesce(p_preferred_name, '')), '');
  v_language text := nullif(btrim(coalesce(p_home_language, '')), '');
  v_changed text[] := ARRAY[]::text[];
  v_old_guardians uuid[];
  v_old_primary uuid;
  v_old_subjects text[];
  v_new_guardians uuid[] := ARRAY(SELECT DISTINCT unnest(coalesce(p_guardian_ids, ARRAY[]::uuid[])) ORDER BY 1);
  v_new_subjects text[] := ARRAY(SELECT DISTINCT unnest(coalesce(p_subject_codes, ARRAY[]::text[])) ORDER BY 1);
BEGIN
  PERFORM public.check_learner_details(p_institution_id, p_first_name, p_last_name, v_preferred,
    p_date_of_birth, p_grade_code, v_language, p_guardian_ids, p_primary_guardian, p_subject_codes);

  -- Links to another school's guardians stay; this school replaces only its own.
  SELECT coalesce(array_agg(lg.guardian_id ORDER BY lg.guardian_id), ARRAY[]::uuid[]),
         max(CASE WHEN lg.is_primary THEN lg.guardian_id::text END)::uuid
    INTO v_old_guardians, v_old_primary
  FROM public.learner_guardians lg JOIN public.guardians g ON g.id = lg.guardian_id
  WHERE lg.learner_id = v_l.id AND g.institution_id = p_institution_id;
  SELECT coalesce(array_agg(subject_code ORDER BY subject_code), ARRAY[]::text[]) INTO v_old_subjects
  FROM public.learner_subjects WHERE learner_id = v_l.id;

  IF v_l.first_name IS DISTINCT FROM btrim(p_first_name) THEN v_changed := array_append(v_changed, 'first_name'); END IF;
  IF v_l.last_name IS DISTINCT FROM btrim(p_last_name) THEN v_changed := array_append(v_changed, 'last_name'); END IF;
  IF v_l.preferred_name IS DISTINCT FROM v_preferred THEN v_changed := array_append(v_changed, 'preferred_name'); END IF;
  IF v_l.date_of_birth IS DISTINCT FROM p_date_of_birth THEN v_changed := array_append(v_changed, 'date_of_birth'); END IF;
  IF v_l.grade_code IS DISTINCT FROM p_grade_code THEN v_changed := array_append(v_changed, 'grade'); END IF;
  IF v_l.category IS DISTINCT FROM coalesce(p_category, v_l.category) THEN v_changed := array_append(v_changed, 'category'); END IF;
  IF v_l.learning_mode IS DISTINCT FROM coalesce(p_learning_mode, v_l.learning_mode) THEN v_changed := array_append(v_changed, 'learning_mode'); END IF;
  IF v_l.home_language IS DISTINCT FROM v_language THEN v_changed := array_append(v_changed, 'home_language'); END IF;
  IF v_old_guardians IS DISTINCT FROM v_new_guardians
     OR (p_primary_guardian IS NOT NULL AND v_old_primary IS DISTINCT FROM p_primary_guardian) THEN
    v_changed := array_append(v_changed, 'guardians');
  END IF;
  IF v_old_subjects IS DISTINCT FROM v_new_subjects THEN v_changed := array_append(v_changed, 'subjects'); END IF;
  IF cardinality(v_changed) = 0 THEN RETURN false; END IF;

  UPDATE public.learners SET
    first_name = btrim(p_first_name), last_name = btrim(p_last_name), preferred_name = v_preferred,
    date_of_birth = p_date_of_birth, grade_code = p_grade_code,
    category = coalesce(p_category, category), learning_mode = coalesce(p_learning_mode, learning_mode),
    home_language = v_language, updated_at = now()
  WHERE learners.id = v_l.id;

  IF 'guardians' = ANY (v_changed) THEN
    DELETE FROM public.learner_guardians lg USING public.guardians g
    WHERE lg.learner_id = v_l.id AND g.id = lg.guardian_id AND g.institution_id = p_institution_id
      AND NOT (lg.guardian_id = ANY (v_new_guardians));
    UPDATE public.learner_guardians SET is_primary = false WHERE learner_id = v_l.id;
    INSERT INTO public.learner_guardians (learner_id, guardian_id, is_primary, created_by)
    SELECT v_l.id, gid, gid = coalesce(p_primary_guardian, v_new_guardians[1]), auth.uid() FROM unnest(v_new_guardians) gid
    ON CONFLICT (learner_id, guardian_id) DO UPDATE SET is_primary = EXCLUDED.is_primary;
  END IF;
  IF 'subjects' = ANY (v_changed) THEN
    DELETE FROM public.learner_subjects WHERE learner_id = v_l.id AND NOT (subject_code = ANY (v_new_subjects));
    INSERT INTO public.learner_subjects (learner_id, subject_code)
    SELECT v_l.id, c FROM unnest(v_new_subjects) c ON CONFLICT DO NOTHING;
  END IF;

  INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id, after)
  VALUES (auth.uid(), public.actor_role_for(p_institution_id), p_institution_id, 'learner.update', 'learner',
          v_l.id::text, jsonb_build_object('fields', to_jsonb(v_changed)));
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.update_learner(uuid, uuid, text, text, text, date, text, public.learner_category, public.learning_mode, text, uuid[], uuid, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_learner(uuid, uuid, text, text, text, date, text, public.learner_category, public.learning_mode, text, uuid[], uuid, text[]) TO authenticated;

-- 9. Withdraw and reinstate (the record and its history are kept) --------------------------
CREATE OR REPLACE FUNCTION public.set_learner_enrolment(
  p_learner_id uuid,
  p_institution_id uuid,
  p_active boolean,
  p_reason text
)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_l public.learners%ROWTYPE := public.managed_learner(p_learner_id, p_institution_id);
  v_reason text := public.require_reason(p_reason);
  v_active uuid;
BEGIN
  SELECT e.id INTO v_active FROM public.enrolments e
  WHERE e.learner_id = v_l.id AND e.institution_id = p_institution_id AND e.status = 'active';
  IF p_active = (v_active IS NOT NULL) THEN RETURN false; END IF;

  IF p_active THEN
    INSERT INTO public.enrolments (learner_id, institution_id, academic_year_id, created_by)
    VALUES (v_l.id, p_institution_id,
      (SELECT y.id FROM public.academic_years y WHERE y.institution_id = p_institution_id AND y.is_current),
      auth.uid());
  ELSE
    UPDATE public.enrolments SET status = 'withdrawn', ended_on = current_date, ended_reason = v_reason
    WHERE enrolments.id = v_active;
  END IF;

  INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id, before, after, reason)
  VALUES (auth.uid(), public.actor_role_for(p_institution_id), p_institution_id,
          CASE WHEN p_active THEN 'learner.reinstate' ELSE 'learner.withdraw' END, 'learner', v_l.id::text,
          jsonb_build_object('enrolled', NOT p_active), jsonb_build_object('enrolled', p_active), v_reason);
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.set_learner_enrolment(uuid, uuid, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_learner_enrolment(uuid, uuid, boolean, text) TO authenticated;

-- 10. Lists and details --------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.school_learners(p_institution_id uuid)
RETURNS TABLE (
  id uuid, learner_number text, first_name text, last_name text, preferred_name text,
  date_of_birth date, grade_code text, category public.learner_category, learning_mode public.learning_mode,
  enrolled boolean, guardian_count integer, subject_count integer, has_login boolean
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
         l.user_id IS NOT NULL
  FROM public.learners l
  WHERE EXISTS (SELECT 1 FROM public.enrolments e WHERE e.learner_id = l.id AND e.institution_id = p_institution_id)
  ORDER BY 10 DESC, (SELECT g.sort_order FROM public.grade_levels g WHERE g.code = l.grade_code), l.last_name, l.first_name;
END;
$$;
REVOKE ALL ON FUNCTION public.school_learners(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.school_learners(uuid) TO authenticated;

-- Everything the learner's page shows, as one JSON object.
CREATE OR REPLACE FUNCTION public.learner_detail(p_learner_id uuid, p_institution_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_l public.learners%ROWTYPE;
BEGIN
  PERFORM public.require_school_admin(p_institution_id);
  SELECT l.* INTO v_l FROM public.learners l
  WHERE l.id = p_learner_id
    AND EXISTS (SELECT 1 FROM public.enrolments e WHERE e.learner_id = l.id AND e.institution_id = p_institution_id);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Learner not found' USING ERRCODE = 'LBR03';
  END IF;
  RETURN jsonb_build_object(
    'id', v_l.id, 'learner_number', v_l.learner_number,
    'first_name', v_l.first_name, 'last_name', v_l.last_name, 'preferred_name', v_l.preferred_name,
    'date_of_birth', v_l.date_of_birth, 'grade_code', v_l.grade_code,
    'category', v_l.category, 'learning_mode', v_l.learning_mode, 'home_language', v_l.home_language,
    'has_login', v_l.user_id IS NOT NULL, 'created_at', v_l.created_at,
    'guardians', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', g.id, 'first_name', g.first_name, 'last_name', g.last_name,
               'relationship', coalesce(lg.relationship, g.relationship), 'is_primary', lg.is_primary,
               'has_account', g.user_id IS NOT NULL, 'linked_via', lg.linked_via)
             ORDER BY lg.is_primary DESC, g.last_name, g.first_name)
      FROM public.learner_guardians lg JOIN public.guardians g ON g.id = lg.guardian_id
      WHERE lg.learner_id = v_l.id AND g.institution_id = p_institution_id), '[]'::jsonb),
    'subjects', coalesce((
      SELECT jsonb_agg(s.subject_code ORDER BY c.sort_order)
      FROM public.learner_subjects s JOIN public.subjects c ON c.code = s.subject_code
      WHERE s.learner_id = v_l.id), '[]'::jsonb),
    'enrolments', coalesce((
      SELECT jsonb_agg(jsonb_build_object('status', e.status, 'enrolled_on', e.enrolled_on,
               'ended_on', e.ended_on, 'ended_reason', e.ended_reason, 'academic_year', y.label)
             ORDER BY e.enrolled_on DESC, e.created_at DESC)
      FROM public.enrolments e LEFT JOIN public.academic_years y ON y.id = e.academic_year_id
      WHERE e.learner_id = v_l.id AND e.institution_id = p_institution_id), '[]'::jsonb),
    'consent', (
      SELECT jsonb_build_object('granted', c.granted, 'recorded_at', c.recorded_at, 'source', c.source)
      FROM public.consents c WHERE c.learner_id = v_l.id AND c.type = 'data_processing'
      ORDER BY c.recorded_at DESC LIMIT 1),
    'history', coalesce((
      SELECT jsonb_agg(jsonb_build_object('action', a.action, 'occurred_at', a.occurred_at,
               'actor_email', u.email, 'reason', a.reason, 'after', a.after) ORDER BY a.id DESC)
      FROM public.audit_log a LEFT JOIN auth.users u ON u.id = a.actor_user_id
      WHERE a.entity_type = 'learner' AND a.entity_id = v_l.id::text AND a.institution_id = p_institution_id), '[]'::jsonb)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.learner_detail(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.learner_detail(uuid, uuid) TO authenticated;

-- A parent's children: learners linked to their claimed, active records.
CREATE OR REPLACE FUNCTION public.my_children()
RETURNS TABLE (
  id uuid, learner_number text, first_name text, last_name text, preferred_name text,
  grade_code text, institution_name text, enrolled boolean
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT DISTINCT ON (l.id) l.id, l.learner_number, l.first_name, l.last_name, l.preferred_name,
         l.grade_code, i.name,
         EXISTS (SELECT 1 FROM public.enrolments e WHERE e.learner_id = l.id AND e.institution_id = i.id AND e.status = 'active')
  FROM public.learner_guardians lg
  JOIN public.guardians g ON g.id = lg.guardian_id
  JOIN public.institutions i ON i.id = g.institution_id
  JOIN public.learners l ON l.id = lg.learner_id
  WHERE g.user_id = auth.uid() AND g.status = 'active' AND i.status = 'active'
    AND public.is_account_active(auth.uid())
  ORDER BY l.id, 8 DESC;
$$;
REVOKE ALL ON FUNCTION public.my_children() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_children() TO authenticated;
