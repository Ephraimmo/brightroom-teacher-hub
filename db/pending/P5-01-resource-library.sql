-- P5-01: Learning resource library.
--
-- Needs P2-03 .. P4-07 first (it uses tables from P3-01 .. P3-10).
-- Apply through Lovable (see db/pending/README.md). Do not edit drizzle/ by hand.
-- Tested against Postgres (PGlite) by src/test/db-resources.test.ts.
--
-- A resource is a described piece of learning material (notes, a worksheet,
-- a past paper, a video link...) belonging to one school, for one grade and
-- one subject, with an optional topic and folder. In this task a resource
-- carries a web link; uploaded files are added in P5-02 and scheduled
-- publishing to classes in P5-04.
--
-- Who can do what:
--   - School admins: add, edit, archive and restore any resource of their
--     school, and manage folders.
--   - Teachers: browse their school's whole library; add resources and
--     folders only for a grade and subject they teach (a current or upcoming
--     teaching assignment, P3-10); edit or archive their own.
--   - Learners: see only resources marked for learners, at a school where
--     they're enrolled, for their grade and a subject they take
--     (my_resources). They never see staff-only material or archived items.
--   - Parents and platform admins: no access (docs/plan/03-permissions.md).
--
-- Error codes the app understands:
--   LBRR1  a resource or folder detail is invalid (HINT names the field)
--   LBRR2  you don't teach that grade and subject (HINT 'subject')
--   LBRR3  the folder is for another grade or subject (HINT 'folder')
--   LBRR4  a folder with this name already exists at this school
--   LBR03  not found (or not yours to change)

CREATE TYPE public.resource_kind AS ENUM ('notes', 'worksheet', 'study_guide', 'past_paper', 'memo', 'video', 'link', 'other');
CREATE TYPE public.resource_audience AS ENUM ('staff', 'learners');

-- 1. Tables ------------------------------------------------------------------------------------
CREATE TABLE public.resource_folders (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id  uuid NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
  name            text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 80),
  grade_code      text REFERENCES public.grade_levels(code),
  subject_code    text REFERENCES public.subjects(code),
  created_by      uuid,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX resource_folders_name_idx ON public.resource_folders (institution_id, lower(btrim(name)));

CREATE TABLE public.resources (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id  uuid NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
  folder_id       uuid REFERENCES public.resource_folders(id) ON DELETE SET NULL,
  title           text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 3 AND 150),
  description     text CHECK (description IS NULL OR char_length(description) <= 2000),
  kind            public.resource_kind NOT NULL DEFAULT 'notes',
  grade_code      text NOT NULL REFERENCES public.grade_levels(code),
  subject_code    text NOT NULL REFERENCES public.subjects(code),
  topic           text CHECK (topic IS NULL OR char_length(btrim(topic)) BETWEEN 1 AND 100),
  link_url        text CHECK (link_url IS NULL OR (link_url ~ '^https?://[^\s]+$' AND char_length(link_url) <= 2000)),
  audience        public.resource_audience NOT NULL DEFAULT 'staff',
  owner_user_id   uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  archived_at     timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX resources_school_idx ON public.resources (institution_id, grade_code, subject_code);
CREATE INDEX resources_folder_idx ON public.resources (folder_id);

ALTER TABLE public.resource_folders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.resources ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.resource_folders, public.resources FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.resource_folders, public.resources TO authenticated;
GRANT ALL ON public.resource_folders, public.resources TO service_role;
-- Staff of the school read its library directly; learners only through my_resources().
CREATE POLICY "Staff read their school's folders" ON public.resource_folders FOR SELECT TO authenticated
  USING (public.is_institution_member(institution_id));
CREATE POLICY "Staff read their school's resources" ON public.resources FOR SELECT TO authenticated
  USING (public.is_institution_member(institution_id)
         AND (archived_at IS NULL OR owner_user_id = auth.uid() OR public.is_school_admin(institution_id)));

-- 2. Who may add material for a grade and subject -------------------------------------------------
-- School admins: anything their school offers. Teachers: what they teach now or soon.
CREATE OR REPLACE FUNCTION public.can_add_resource(p_institution_id uuid, p_grade text, p_subject text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT CASE
    WHEN public.is_school_admin(p_institution_id) THEN
      EXISTS (SELECT 1 FROM public.institution_grades ig
              WHERE ig.institution_id = p_institution_id AND ig.grade_code = p_grade)
      AND public.subject_offered(p_institution_id, p_subject, p_grade)
    ELSE public.is_institution_member(p_institution_id) AND EXISTS (
      SELECT 1
      FROM public.teaching_assignments a
      JOIN public.institution_memberships m ON m.id = a.membership_id
      JOIN public.classes c ON c.id = a.class_id
      WHERE a.institution_id = p_institution_id
        AND m.user_id = auth.uid() AND m.status = 'active'
        AND c.grade_code = p_grade AND a.subject_code = p_subject
        AND (a.ends_on IS NULL OR a.ends_on >= current_date)
    )
  END;
$$;
REVOKE ALL ON FUNCTION public.can_add_resource(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_add_resource(uuid, text, text) TO authenticated;

-- The grade and subject pairs the caller may add material for (for the app's form).
CREATE OR REPLACE FUNCTION public.resource_targets(p_institution_id uuid)
RETURNS TABLE (grade_code text, grade_label text, subject_code text, subject_name text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT g.code, g.label, s.code, s.name
  FROM public.grade_levels g
  JOIN public.institution_grades ig ON ig.grade_code = g.code AND ig.institution_id = p_institution_id
  CROSS JOIN public.subjects s
  WHERE (s.institution_id IS NULL OR s.institution_id = p_institution_id)
    AND public.can_add_resource(p_institution_id, g.code, s.code)
  ORDER BY g.sort_order, s.sort_order, s.name;
$$;
REVOKE ALL ON FUNCTION public.resource_targets(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.resource_targets(uuid) TO authenticated;

-- 3. Folders ---------------------------------------------------------------------------------------------
-- A folder can be tied to one grade and subject (then only matching material goes in it).
-- Teachers must tie their folders to a grade and subject they teach.
CREATE OR REPLACE FUNCTION public.save_resource_folder(
  p_institution_id uuid,
  p_id uuid,
  p_name text,
  p_grade text,
  p_subject text
)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_admin boolean := public.is_school_admin(p_institution_id);
  v_name text := btrim(coalesce(p_name, ''));
  v_id uuid;
BEGIN
  IF NOT (v_admin OR public.is_institution_member(p_institution_id)) THEN
    RAISE EXCEPTION 'Only this school''s staff can do this' USING ERRCODE = '42501';
  END IF;
  IF char_length(v_name) NOT BETWEEN 2 AND 80 THEN
    RAISE EXCEPTION 'Invalid folder name' USING ERRCODE = 'LBRR1', HINT = 'name';
  END IF;
  IF (p_grade IS NULL) <> (p_subject IS NULL) THEN
    RAISE EXCEPTION 'Choose both a grade and a subject, or neither' USING ERRCODE = 'LBRR1', HINT = 'subject';
  END IF;
  IF p_grade IS NULL AND NOT v_admin THEN
    RAISE EXCEPTION 'Teachers choose a grade and subject they teach' USING ERRCODE = 'LBRR2', HINT = 'subject';
  END IF;
  IF p_grade IS NOT NULL AND NOT public.can_add_resource(p_institution_id, p_grade, p_subject) THEN
    RAISE EXCEPTION 'Not a grade and subject you can add to' USING ERRCODE = 'LBRR2', HINT = 'subject';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.resource_folders f
    WHERE f.institution_id = p_institution_id AND lower(btrim(f.name)) = lower(v_name)
      AND f.id IS DISTINCT FROM p_id
  ) THEN
    RAISE EXCEPTION 'A folder with this name exists' USING ERRCODE = 'LBRR4', HINT = 'name';
  END IF;

  IF p_id IS NULL THEN
    INSERT INTO public.resource_folders (institution_id, name, grade_code, subject_code, created_by)
    VALUES (p_institution_id, v_name, p_grade, p_subject, auth.uid())
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.resource_folders f
    SET name = v_name, grade_code = p_grade, subject_code = p_subject
    WHERE f.id = p_id AND f.institution_id = p_institution_id
      AND (v_admin OR f.created_by = auth.uid())
    RETURNING f.id INTO v_id;
    IF v_id IS NULL THEN
      RAISE EXCEPTION 'Folder not found' USING ERRCODE = 'LBR03';
    END IF;
  END IF;
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.save_resource_folder(uuid, uuid, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_resource_folder(uuid, uuid, text, text, text) TO authenticated;

-- 4. Add or edit a resource -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.save_resource(
  p_institution_id uuid,
  p_id uuid,
  p_title text,
  p_description text,
  p_kind public.resource_kind,
  p_grade text,
  p_subject text,
  p_topic text,
  p_link_url text,
  p_audience public.resource_audience,
  p_folder_id uuid
)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_admin boolean := public.is_school_admin(p_institution_id);
  v_title text := btrim(coalesce(p_title, ''));
  v_description text := nullif(btrim(coalesce(p_description, '')), '');
  v_topic text := nullif(btrim(coalesce(p_topic, '')), '');
  v_url text := nullif(btrim(coalesce(p_link_url, '')), '');
  v_old public.resources%ROWTYPE;
  v_folder public.resource_folders%ROWTYPE;
  v_id uuid;
BEGIN
  IF NOT (v_admin OR public.is_institution_member(p_institution_id)) THEN
    RAISE EXCEPTION 'Only this school''s staff can do this' USING ERRCODE = '42501';
  END IF;
  IF p_id IS NOT NULL THEN
    SELECT * INTO v_old FROM public.resources r
    WHERE r.id = p_id AND r.institution_id = p_institution_id FOR UPDATE;
    IF NOT FOUND OR NOT (v_admin OR v_old.owner_user_id = auth.uid()) THEN
      RAISE EXCEPTION 'Resource not found' USING ERRCODE = 'LBR03';
    END IF;
  END IF;

  IF char_length(v_title) NOT BETWEEN 3 AND 150 THEN
    RAISE EXCEPTION 'Invalid title' USING ERRCODE = 'LBRR1', HINT = 'title';
  END IF;
  IF v_description IS NOT NULL AND char_length(v_description) > 2000 THEN
    RAISE EXCEPTION 'Description too long' USING ERRCODE = 'LBRR1', HINT = 'description';
  END IF;
  IF v_topic IS NOT NULL AND char_length(v_topic) > 100 THEN
    RAISE EXCEPTION 'Topic too long' USING ERRCODE = 'LBRR1', HINT = 'topic';
  END IF;
  IF v_url IS NOT NULL AND (v_url !~ '^https?://[^\s]+$' OR char_length(v_url) > 2000) THEN
    RAISE EXCEPTION 'Invalid link' USING ERRCODE = 'LBRR1', HINT = 'link_url';
  END IF;
  IF p_kind IS NULL OR p_audience IS NULL OR p_grade IS NULL OR p_subject IS NULL THEN
    RAISE EXCEPTION 'Missing detail' USING ERRCODE = 'LBRR1', HINT = 'subject';
  END IF;
  IF NOT public.can_add_resource(p_institution_id, p_grade, p_subject) THEN
    RAISE EXCEPTION 'Not a grade and subject you can add to' USING ERRCODE = 'LBRR2', HINT = 'subject';
  END IF;
  IF p_folder_id IS NOT NULL THEN
    SELECT * INTO v_folder FROM public.resource_folders f
    WHERE f.id = p_folder_id AND f.institution_id = p_institution_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Folder not found' USING ERRCODE = 'LBRR3', HINT = 'folder';
    END IF;
    IF v_folder.grade_code IS NOT NULL
       AND (v_folder.grade_code <> p_grade OR v_folder.subject_code <> p_subject) THEN
      RAISE EXCEPTION 'Folder is for another grade or subject' USING ERRCODE = 'LBRR3', HINT = 'folder';
    END IF;
  END IF;

  IF p_id IS NULL THEN
    INSERT INTO public.resources (institution_id, folder_id, title, description, kind, grade_code,
                                  subject_code, topic, link_url, audience, owner_user_id)
    VALUES (p_institution_id, p_folder_id, v_title, v_description, p_kind, p_grade,
            p_subject, v_topic, v_url, p_audience, auth.uid())
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.resources
    SET folder_id = p_folder_id, title = v_title, description = v_description, kind = p_kind,
        grade_code = p_grade, subject_code = p_subject, topic = v_topic, link_url = v_url,
        audience = p_audience, updated_at = now()
    WHERE id = p_id
    RETURNING id INTO v_id;
  END IF;

  INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id, before, after)
  VALUES (auth.uid(), CASE WHEN v_admin THEN 'school_admin' ELSE 'teacher' END, p_institution_id,
          CASE WHEN p_id IS NULL THEN 'resource.create' ELSE 'resource.update' END, 'resource', v_id::text,
          CASE WHEN p_id IS NULL THEN NULL ELSE jsonb_build_object('audience', v_old.audience) END,
          jsonb_build_object('audience', p_audience, 'grade', p_grade, 'subject', p_subject));
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.save_resource(uuid, uuid, text, text, public.resource_kind, text, text, text, text, public.resource_audience, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_resource(uuid, uuid, text, text, public.resource_kind, text, text, text, text, public.resource_audience, uuid) TO authenticated;

-- 5. Archive or restore (nothing is deleted) -----------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_resource_archived(p_id uuid, p_archived boolean)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_r public.resources%ROWTYPE;
  v_admin boolean;
BEGIN
  SELECT * INTO v_r FROM public.resources WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Resource not found' USING ERRCODE = 'LBR03';
  END IF;
  v_admin := public.is_school_admin(v_r.institution_id);
  IF NOT (v_admin OR (public.is_institution_member(v_r.institution_id) AND v_r.owner_user_id = auth.uid())) THEN
    RAISE EXCEPTION 'Resource not found' USING ERRCODE = 'LBR03';
  END IF;
  IF (v_r.archived_at IS NOT NULL) = coalesce(p_archived, false) THEN
    RETURN false;
  END IF;
  UPDATE public.resources
  SET archived_at = CASE WHEN p_archived THEN now() ELSE NULL END, updated_at = now()
  WHERE id = p_id;
  INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id)
  VALUES (auth.uid(), CASE WHEN v_admin THEN 'school_admin' ELSE 'teacher' END, v_r.institution_id,
          CASE WHEN p_archived THEN 'resource.archive' ELSE 'resource.restore' END, 'resource', p_id::text);
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.set_resource_archived(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_resource_archived(uuid, boolean) TO authenticated;

-- 6. Browsing -------------------------------------------------------------------------------------------------
-- Staff: the school's library, with optional filters. p_query matches title,
-- description and topic (plain text, not a pattern).
CREATE OR REPLACE FUNCTION public.school_resources(
  p_institution_id uuid,
  p_query text DEFAULT NULL,
  p_grade text DEFAULT NULL,
  p_subject text DEFAULT NULL,
  p_folder_id uuid DEFAULT NULL,
  p_archived boolean DEFAULT false
)
RETURNS TABLE (
  id uuid, title text, description text, kind public.resource_kind,
  grade_code text, grade_label text, subject_code text, subject_name text, topic text,
  link_url text, audience public.resource_audience, folder_id uuid, folder_name text,
  owner_name text, is_mine boolean, can_edit boolean, archived boolean, updated_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_admin boolean := public.is_school_admin(p_institution_id);
  v_q text := lower(nullif(btrim(coalesce(p_query, '')), ''));
BEGIN
  IF NOT (v_admin OR public.is_institution_member(p_institution_id)) THEN
    RAISE EXCEPTION 'Only this school''s staff can do this' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT r.id, r.title, r.description, r.kind, r.grade_code, g.label, r.subject_code, s.name, r.topic,
         r.link_url, r.audience, r.folder_id, f.name,
         coalesce(nullif(btrim(p.full_name), ''), 'A colleague'),
         r.owner_user_id = auth.uid(),
         v_admin OR r.owner_user_id = auth.uid(),
         r.archived_at IS NOT NULL, r.updated_at
  FROM public.resources r
  JOIN public.grade_levels g ON g.code = r.grade_code
  JOIN public.subjects s ON s.code = r.subject_code
  LEFT JOIN public.resource_folders f ON f.id = r.folder_id
  LEFT JOIN public.profiles p ON p.id = r.owner_user_id
  WHERE r.institution_id = p_institution_id
    AND (CASE WHEN coalesce(p_archived, false)
              THEN r.archived_at IS NOT NULL AND (v_admin OR r.owner_user_id = auth.uid())
              ELSE r.archived_at IS NULL END)
    AND (p_grade IS NULL OR r.grade_code = p_grade)
    AND (p_subject IS NULL OR r.subject_code = p_subject)
    AND (p_folder_id IS NULL OR r.folder_id = p_folder_id)
    AND (v_q IS NULL OR position(v_q IN lower(r.title || ' ' || coalesce(r.description, '') || ' ' || coalesce(r.topic, ''))) > 0)
  ORDER BY r.updated_at DESC, r.title
  LIMIT 500;
END;
$$;
REVOKE ALL ON FUNCTION public.school_resources(uuid, text, text, text, uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.school_resources(uuid, text, text, text, uuid, boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.school_resource_folders(p_institution_id uuid)
RETURNS TABLE (id uuid, name text, grade_code text, subject_code text, resource_count integer, can_edit boolean)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_admin boolean := public.is_school_admin(p_institution_id);
BEGIN
  IF NOT (v_admin OR public.is_institution_member(p_institution_id)) THEN
    RAISE EXCEPTION 'Only this school''s staff can do this' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT f.id, f.name, f.grade_code, f.subject_code,
         (SELECT count(*)::integer FROM public.resources r WHERE r.folder_id = f.id AND r.archived_at IS NULL),
         v_admin OR f.created_by = auth.uid()
  FROM public.resource_folders f
  WHERE f.institution_id = p_institution_id
  ORDER BY lower(f.name);
END;
$$;
REVOKE ALL ON FUNCTION public.school_resource_folders(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.school_resource_folders(uuid) TO authenticated;

-- Learners: material for them, at schools where they're enrolled, for their
-- grade and the subjects they take (my_subjects() from P3-09).
CREATE OR REPLACE FUNCTION public.my_resources(p_query text DEFAULT NULL)
RETURNS TABLE (
  id uuid, title text, description text, kind public.resource_kind, subject_code text, subject_name text,
  topic text, link_url text, institution_name text, owner_name text, updated_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT r.id, r.title, r.description, r.kind, ms.code, ms.name, r.topic, r.link_url, ms.institution_name,
         coalesce(nullif(btrim(p.full_name), ''), 'Your teacher'), r.updated_at
  FROM public.my_subjects() ms
  JOIN public.learners l ON l.user_id = auth.uid()
  JOIN public.resources r
    ON r.institution_id = ms.institution_id AND r.subject_code = ms.code AND r.grade_code = l.grade_code
  LEFT JOIN public.profiles p ON p.id = r.owner_user_id
  WHERE r.audience = 'learners' AND r.archived_at IS NULL
    AND (nullif(btrim(coalesce(p_query, '')), '') IS NULL
         OR position(lower(btrim(p_query)) IN lower(r.title || ' ' || coalesce(r.description, '') || ' ' || coalesce(r.topic, ''))) > 0)
  ORDER BY ms.name, r.updated_at DESC, r.title
  LIMIT 500;
$$;
REVOKE ALL ON FUNCTION public.my_resources(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_resources(text) TO authenticated;
