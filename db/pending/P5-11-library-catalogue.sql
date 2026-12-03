-- P5-11: Digital library and past-paper catalogue.
--
-- Needs P2-03 .. P5-08 first.
-- Apply through Lovable (see db/pending/README.md). Do not edit drizzle/ by hand.
--
-- The library is the school's approved collection: resources (P5-01) and
-- question papers (P5-05) that a school admin has approved for reuse. Every
-- item carries its licence and copyright holder, and can't be approved
-- without them, so the school knows it may use and share it.
--
-- Teachers find approved material by grade, subject, topic, type and year, then
-- publish it to their classes as before (P5-04): learners only ever see what's
-- published to their class. Staff of the school only.
--
-- Error codes the app understands:
--   LBRL1  licence details are missing or invalid (HINT names the field)
--   LBR03  not found (or not your school's)

CREATE TYPE public.content_licence AS ENUM (
  'own_work',        -- made by the school's staff
  'school_licensed', -- bought or licensed by the school
  'dbe_published',   -- Department of Basic Education papers and materials
  'cc_by', 'cc_by_sa', 'cc_by_nc',
  'public_domain',
  'permission'       -- used with the copyright holder's written permission
);

ALTER TABLE public.resources
  ADD COLUMN licence public.content_licence,
  ADD COLUMN copyright_holder text CHECK (copyright_holder IS NULL OR char_length(copyright_holder) <= 150),
  ADD COLUMN licence_note text CHECK (licence_note IS NULL OR char_length(licence_note) <= 500),
  ADD COLUMN approved_at timestamptz,
  ADD COLUMN approved_by uuid;

ALTER TABLE public.question_papers
  ADD COLUMN licence public.content_licence,
  ADD COLUMN copyright_holder text CHECK (copyright_holder IS NULL OR char_length(copyright_holder) <= 150),
  ADD COLUMN licence_note text CHECK (licence_note IS NULL OR char_length(licence_note) <= 500),
  ADD COLUMN approved_at timestamptz,
  ADD COLUMN approved_by uuid;

-- Owners (or admins) say where an item comes from. Changing it withdraws approval.
CREATE OR REPLACE FUNCTION public.set_item_licence(
  p_kind text, p_id uuid, p_licence public.content_licence, p_holder text, p_note text
)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_school uuid;
  v_owner uuid;
  v_holder text := nullif(btrim(coalesce(p_holder, '')), '');
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
BEGIN
  IF p_kind = 'resource' THEN
    SELECT institution_id, owner_user_id INTO v_school, v_owner FROM public.resources WHERE id = p_id;
  ELSIF p_kind = 'paper' THEN
    SELECT institution_id, owner_user_id INTO v_school, v_owner FROM public.question_papers WHERE id = p_id;
  END IF;
  IF v_school IS NULL OR NOT (
    public.is_school_admin(v_school) OR (public.is_institution_member(v_school) AND v_owner = auth.uid())
  ) THEN
    RAISE EXCEPTION 'Not found' USING ERRCODE = 'LBR03';
  END IF;
  IF p_licence IS NULL THEN
    RAISE EXCEPTION 'Choose a licence' USING ERRCODE = 'LBRL1', HINT = 'licence';
  END IF;
  IF v_holder IS NULL OR char_length(v_holder) > 150 THEN
    RAISE EXCEPTION 'Name the copyright holder' USING ERRCODE = 'LBRL1', HINT = 'holder';
  END IF;
  IF p_licence = 'permission' AND v_note IS NULL THEN
    RAISE EXCEPTION 'Say what permission was given' USING ERRCODE = 'LBRL1', HINT = 'note';
  END IF;
  IF char_length(coalesce(v_note, '')) > 500 THEN
    RAISE EXCEPTION 'Note too long' USING ERRCODE = 'LBRL1', HINT = 'note';
  END IF;
  IF p_kind = 'resource' THEN
    UPDATE public.resources SET licence = p_licence, copyright_holder = v_holder, licence_note = v_note,
      approved_at = NULL, approved_by = NULL, updated_at = now() WHERE id = p_id;
  ELSE
    UPDATE public.question_papers SET licence = p_licence, copyright_holder = v_holder, licence_note = v_note,
      approved_at = NULL, approved_by = NULL, updated_at = now() WHERE id = p_id;
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.set_item_licence(text, uuid, public.content_licence, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_item_licence(text, uuid, public.content_licence, text, text) TO authenticated;

-- School admins approve items for the library, or take them out.
CREATE OR REPLACE FUNCTION public.set_item_approved(p_kind text, p_id uuid, p_approved boolean)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_school uuid;
  v_licence public.content_licence;
  v_holder text;
BEGIN
  IF p_kind = 'resource' THEN
    SELECT institution_id, licence, copyright_holder INTO v_school, v_licence, v_holder
    FROM public.resources WHERE id = p_id AND archived_at IS NULL;
  ELSIF p_kind = 'paper' THEN
    SELECT institution_id, licence, copyright_holder INTO v_school, v_licence, v_holder
    FROM public.question_papers WHERE id = p_id AND status = 'active';
  END IF;
  IF v_school IS NULL OR NOT public.is_school_admin(v_school) THEN
    RAISE EXCEPTION 'Not found' USING ERRCODE = 'LBR03';
  END IF;
  IF coalesce(p_approved, false) AND (v_licence IS NULL OR v_holder IS NULL) THEN
    RAISE EXCEPTION 'Licence details are needed first' USING ERRCODE = 'LBRL1', HINT = 'licence';
  END IF;
  IF p_kind = 'resource' THEN
    UPDATE public.resources
    SET approved_at = CASE WHEN p_approved THEN now() END, approved_by = CASE WHEN p_approved THEN auth.uid() END
    WHERE id = p_id;
  ELSE
    UPDATE public.question_papers
    SET approved_at = CASE WHEN p_approved THEN now() END, approved_by = CASE WHEN p_approved THEN auth.uid() END
    WHERE id = p_id;
  END IF;
  INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id)
  VALUES (auth.uid(), 'school_admin', v_school,
          CASE WHEN p_approved THEN 'library.approve' ELSE 'library.withdraw' END,
          CASE WHEN p_kind = 'resource' THEN 'resource' ELSE 'question_paper' END, p_id::text);
END;
$$;
REVOKE ALL ON FUNCTION public.set_item_approved(text, uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_item_approved(text, uuid, boolean) TO authenticated;

-- The catalogue: approved items (p_status 'approved'), or items waiting for
-- approval ('waiting', admins see all; teachers see their own).
CREATE OR REPLACE FUNCTION public.library_catalogue(
  p_institution_id uuid,
  p_status text DEFAULT 'approved',
  p_query text DEFAULT NULL,
  p_grade text DEFAULT NULL,
  p_subject text DEFAULT NULL,
  p_kind text DEFAULT NULL,
  p_year integer DEFAULT NULL
)
RETURNS TABLE (
  item_kind text, id uuid, title text, kind text, grade_code text, grade_label text,
  subject_code text, subject_name text, topic text, exam_year integer, paper_label text,
  licence public.content_licence, copyright_holder text, licence_note text,
  owner_name text, is_mine boolean, approved_at timestamptz, file_count integer
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_admin boolean := public.is_school_admin(p_institution_id);
  v_q text := lower(nullif(btrim(coalesce(p_query, '')), ''));
  v_waiting boolean := coalesce(p_status, 'approved') = 'waiting';
BEGIN
  IF NOT (v_admin OR public.is_institution_member(p_institution_id)) THEN
    RAISE EXCEPTION 'Only this school''s staff can do this' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT * FROM (
    SELECT 'resource'::text, r.id, r.title, r.kind::text, r.grade_code, g.label, r.subject_code, s.name, r.topic,
           NULL::integer, NULL::text, r.licence, r.copyright_holder, r.licence_note,
           coalesce(nullif(btrim(p.full_name), ''), 'A colleague'), r.owner_user_id = auth.uid(), r.approved_at,
           (CASE WHEN r.file_id IS NULL THEN 0 ELSE 1 END)::integer
    FROM public.resources r
    JOIN public.grade_levels g ON g.code = r.grade_code
    JOIN public.subjects s ON s.code = r.subject_code
    LEFT JOIN public.profiles p ON p.id = r.owner_user_id
    WHERE r.institution_id = p_institution_id AND r.archived_at IS NULL
      AND (CASE WHEN v_waiting THEN r.approved_at IS NULL AND (v_admin OR r.owner_user_id = auth.uid())
                ELSE r.approved_at IS NOT NULL END)
      AND (v_q IS NULL OR position(v_q IN lower(r.title || ' ' || coalesce(r.description, '') || ' ' || coalesce(r.topic, ''))) > 0)
    UNION ALL
    SELECT 'paper'::text, q.id, q.title, 'past_paper'::text, q.grade_code, g.label, q.subject_code, s.name, NULL::text,
           q.exam_year, q.paper_label, q.licence, q.copyright_holder, q.licence_note,
           coalesce(nullif(btrim(p.full_name), ''), 'A colleague'), q.owner_user_id = auth.uid(), q.approved_at,
           (SELECT count(*)::integer FROM public.question_paper_files f WHERE f.paper_id = q.id)
    FROM public.question_papers q
    JOIN public.grade_levels g ON g.code = q.grade_code
    JOIN public.subjects s ON s.code = q.subject_code
    LEFT JOIN public.profiles p ON p.id = q.owner_user_id
    WHERE q.institution_id = p_institution_id AND q.status = 'active'
      AND (CASE WHEN v_waiting THEN q.approved_at IS NULL AND (v_admin OR q.owner_user_id = auth.uid())
                ELSE q.approved_at IS NOT NULL END)
      AND (v_q IS NULL OR position(v_q IN lower(q.title || ' ' || coalesce(q.source, '') || ' ' || coalesce(q.paper_label, ''))) > 0)
  ) items(item_kind, id, title, kind, grade_code, grade_label, subject_code, subject_name, topic, exam_year,
          paper_label, licence, copyright_holder, licence_note, owner_name, is_mine, approved_at, file_count)
  WHERE (p_grade IS NULL OR items.grade_code = p_grade)
    AND (p_subject IS NULL OR items.subject_code = p_subject)
    AND (p_kind IS NULL OR items.kind = p_kind)
    AND (p_year IS NULL OR items.exam_year = p_year)
  ORDER BY items.subject_name, items.grade_code, items.exam_year DESC NULLS LAST, items.title
  LIMIT 500;
END;
$$;
REVOKE ALL ON FUNCTION public.library_catalogue(uuid, text, text, text, text, text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.library_catalogue(uuid, text, text, text, text, text, integer) TO authenticated;
