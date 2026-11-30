-- P3-07: Bulk learner import.
--
-- Needs P2-03 .. P3-06 first.
-- Apply through Lovable (see db/pending/README.md). Do not edit drizzle/ by hand.
-- Tested against Postgres (PGlite) by src/test/db-learner-import.test.ts.
--
-- The browser reads the spreadsheet, checks every row and shows a preview
-- (src/domain/learner-import.ts). Rows that pass are sent in batches of up to
-- 100; each row is registered through register_learner() (P3-05), so every
-- rule is checked again here. A row that fails is rolled back on its own and
-- reported; the others carry on. Parents are matched to the school's records
-- by email (or mobile), or added with add_guardian() (P3-04).
--
-- Every import is recorded: who, when, the file name, and each line's result.
-- Each learner's registration is also in the audit log as usual. Link codes
-- (P3-06) made during an import appear only in the report downloaded at the
-- time; they are stored as hashes like any other code.
--
-- Error codes the app understands:
--   LBR76  the import is too big, already finished, or not yours
--   LBR79  (in reports) the row failed the check in the browser and wasn't sent

CREATE TABLE public.learner_imports (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id  uuid NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
  file_name       text NOT NULL CHECK (char_length(file_name) BETWEEN 1 AND 200),
  total_rows      integer NOT NULL CHECK (total_rows BETWEEN 1 AND 1000),
  created_count   integer NOT NULL DEFAULT 0,
  failed_count    integer NOT NULL DEFAULT 0,
  created_by      uuid,
  created_at      timestamptz NOT NULL DEFAULT now(),
  finished_at     timestamptz
);
CREATE INDEX learner_imports_institution_idx ON public.learner_imports (institution_id, created_at DESC);

CREATE TABLE public.learner_import_rows (
  import_id   uuid NOT NULL REFERENCES public.learner_imports(id) ON DELETE CASCADE,
  line        integer NOT NULL CHECK (line >= 2),
  status      text NOT NULL CHECK (status IN ('created', 'failed')),
  learner_id  uuid REFERENCES public.learners(id) ON DELETE SET NULL,
  error_code  text,
  error_hint  text,
  PRIMARY KEY (import_id, line)
);

ALTER TABLE public.learner_imports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.learner_import_rows ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.learner_imports, public.learner_import_rows FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.learner_imports TO authenticated;
GRANT ALL ON public.learner_imports, public.learner_import_rows TO service_role;
CREATE POLICY "School admins read their school's imports" ON public.learner_imports FOR SELECT TO authenticated
  USING (public.is_platform_admin() OR public.is_school_admin(institution_id));

-- 1. Start an import --------------------------------------------------------------------------
-- p_rejected_lines: lines the browser's check refused; they're recorded as failed.
CREATE OR REPLACE FUNCTION public.start_learner_import(
  p_institution_id uuid,
  p_file_name text,
  p_total_rows integer,
  p_rejected_lines integer[]
)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor text := public.require_school_admin(p_institution_id);
  v_rejected integer[] := ARRAY(SELECT DISTINCT unnest(coalesce(p_rejected_lines, ARRAY[]::integer[])));
  v_id uuid;
BEGIN
  IF p_total_rows IS NULL OR p_total_rows NOT BETWEEN 1 AND 1000 OR cardinality(v_rejected) > p_total_rows THEN
    RAISE EXCEPTION 'An import holds 1 to 1000 rows' USING ERRCODE = 'LBR76';
  END IF;
  INSERT INTO public.learner_imports (institution_id, file_name, total_rows, failed_count, created_by)
  VALUES (p_institution_id, left(coalesce(nullif(btrim(p_file_name), ''), 'learners.csv'), 200),
          p_total_rows, cardinality(v_rejected), auth.uid())
  RETURNING id INTO v_id;
  INSERT INTO public.learner_import_rows (import_id, line, status, error_code)
  SELECT v_id, l, 'failed', 'LBR79' FROM unnest(v_rejected) l WHERE l >= 2;
  INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id, after)
  VALUES (auth.uid(), v_actor, p_institution_id, 'learner.import_start', 'learner_import', v_id::text,
          jsonb_build_object('rows', p_total_rows, 'rejected', cardinality(v_rejected)));
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.start_learner_import(uuid, text, integer, integer[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_learner_import(uuid, text, integer, integer[]) TO authenticated;

-- 2. Find or add the row's parent record ----------------------------------------------------------
CREATE OR REPLACE FUNCTION public.import_guardian(p_institution_id uuid, p_g jsonb)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_email text := nullif(lower(btrim(coalesce(p_g->>'email', ''))), '');
  v_phone text := nullif(btrim(coalesce(p_g->>'phone', '')), '');
  v_id uuid;
BEGIN
  IF v_email IS NOT NULL THEN
    SELECT id INTO v_id FROM public.guardians
    WHERE institution_id = p_institution_id AND status = 'active' AND email = v_email;
  END IF;
  IF v_id IS NULL AND v_phone IS NOT NULL THEN
    SELECT id INTO v_id FROM public.guardians
    WHERE institution_id = p_institution_id AND status = 'active' AND phone = v_phone
    ORDER BY created_at LIMIT 1;
  END IF;
  IF v_id IS NOT NULL THEN RETURN v_id; END IF;

  IF nullif(btrim(coalesce(p_g->>'first_name', '')), '') IS NULL
     OR nullif(btrim(coalesce(p_g->>'last_name', '')), '') IS NULL
     OR nullif(p_g->>'relationship', '') IS NULL THEN
    RAISE EXCEPTION 'New parent needs a name and relationship' USING ERRCODE = 'LBR74', HINT = 'guardian';
  END IF;
  RETURN public.add_guardian(p_institution_id, p_g->>'first_name', p_g->>'last_name',
    (p_g->>'relationship')::public.guardian_relation, v_email, v_phone, 'en',
    v_email IS NOT NULL, v_email IS NULL, false);
END;
$$;
REVOKE ALL ON FUNCTION public.import_guardian(uuid, jsonb) FROM PUBLIC, anon, authenticated;

-- 3. Import a batch -----------------------------------------------------------------------------
-- Each element of p_rows: { line, first_name, last_name, preferred_name, date_of_birth,
-- grade_code, subject_codes[], category, learning_mode, home_language,
-- guardian: { first_name, last_name, relationship, email, phone } | null }.
CREATE OR REPLACE FUNCTION public.import_learner_rows(p_import_id uuid, p_rows jsonb, p_make_codes boolean)
RETURNS TABLE (line integer, status text, learner_number text, link_code text, error_code text, error_hint text)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_import public.learner_imports%ROWTYPE;
  v_row jsonb;
  v_line integer;
  v_guardian uuid;
  v_learner uuid;
  v_number text;
  v_code text;
  v_state text;
  v_hint text;
  v_created integer := 0;
  v_failed integer := 0;
BEGIN
  SELECT * INTO v_import FROM public.learner_imports WHERE id = p_import_id FOR UPDATE;
  IF NOT FOUND OR v_import.finished_at IS NOT NULL
     OR NOT (public.is_platform_admin() OR public.is_school_admin(v_import.institution_id)) THEN
    RAISE EXCEPTION 'Import not found or finished' USING ERRCODE = 'LBR76';
  END IF;
  IF jsonb_typeof(p_rows) <> 'array' OR jsonb_array_length(p_rows) > 100 THEN
    RAISE EXCEPTION 'Send at most 100 rows at a time' USING ERRCODE = 'LBR76';
  END IF;

  FOR v_row IN SELECT * FROM jsonb_array_elements(p_rows) LOOP
    v_line := (v_row->>'line')::integer;
    IF v_line IS NULL OR v_line < 2 OR EXISTS (
      SELECT 1 FROM public.learner_import_rows r WHERE r.import_id = p_import_id AND r.line = v_line
    ) THEN
      CONTINUE;  -- a line already handled (a retried batch) is skipped
    END IF;
    v_code := NULL;
    BEGIN
      v_guardian := NULL;
      IF v_row->'guardian' IS NOT NULL AND jsonb_typeof(v_row->'guardian') = 'object' THEN
        v_guardian := public.import_guardian(v_import.institution_id, v_row->'guardian');
      END IF;
      SELECT r.id, r.learner_number INTO v_learner, v_number
      FROM public.register_learner(
        v_import.institution_id,
        v_row->>'first_name', v_row->>'last_name', v_row->>'preferred_name',
        (v_row->>'date_of_birth')::date, v_row->>'grade_code',
        coalesce(nullif(v_row->>'category', ''), 'school_learner')::public.learner_category,
        coalesce(nullif(v_row->>'learning_mode', ''), 'in_person')::public.learning_mode,
        nullif(v_row->>'home_language', ''),
        CASE WHEN v_guardian IS NULL THEN ARRAY[]::uuid[] ELSE ARRAY[v_guardian] END,
        v_guardian,
        ARRAY(SELECT jsonb_array_elements_text(coalesce(v_row->'subject_codes', '[]'::jsonb))),
        true
      ) r;
      IF coalesce(p_make_codes, false) THEN
        SELECT c.code INTO v_code FROM public.issue_link_code(v_learner, v_import.institution_id) c;
      END IF;
      INSERT INTO public.learner_import_rows (import_id, line, status, learner_id)
      VALUES (p_import_id, v_line, 'created', v_learner);
      v_created := v_created + 1;
      line := v_line; status := 'created'; learner_number := v_number; link_code := v_code;
      error_code := NULL; error_hint := NULL;
      RETURN NEXT;
    EXCEPTION WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT;
      INSERT INTO public.learner_import_rows (import_id, line, status, error_code, error_hint)
      VALUES (p_import_id, v_line, 'failed', v_state, nullif(v_hint, ''));
      v_failed := v_failed + 1;
      line := v_line; status := 'failed'; learner_number := NULL; link_code := NULL;
      error_code := v_state; error_hint := nullif(v_hint, '');
      RETURN NEXT;
    END;
  END LOOP;

  UPDATE public.learner_imports i SET
    created_count = i.created_count + v_created,
    failed_count = i.failed_count + v_failed,
    finished_at = CASE
      WHEN (SELECT count(*) FROM public.learner_import_rows r WHERE r.import_id = i.id) >= i.total_rows
      THEN now() END
  WHERE i.id = p_import_id;
  INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id, after)
  VALUES (auth.uid(), public.actor_role_for(v_import.institution_id), v_import.institution_id,
          'learner.import_batch', 'learner_import', p_import_id::text,
          jsonb_build_object('created', v_created, 'failed', v_failed));
END;
$$;
REVOKE ALL ON FUNCTION public.import_learner_rows(uuid, jsonb, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.import_learner_rows(uuid, jsonb, boolean) TO authenticated;

-- 4. Past imports and their reports -----------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.school_learner_imports(p_institution_id uuid)
RETURNS TABLE (
  id uuid, file_name text, total_rows integer, created_count integer, failed_count integer,
  created_at timestamptz, finished_at timestamptz, created_by_email text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.require_school_admin(p_institution_id);
  RETURN QUERY
  SELECT i.id, i.file_name, i.total_rows, i.created_count, i.failed_count, i.created_at, i.finished_at, u.email::text
  FROM public.learner_imports i LEFT JOIN auth.users u ON u.id = i.created_by
  WHERE i.institution_id = p_institution_id
  ORDER BY i.created_at DESC
  LIMIT 50;
END;
$$;
REVOKE ALL ON FUNCTION public.school_learner_imports(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.school_learner_imports(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.learner_import_report(p_import_id uuid)
RETURNS TABLE (
  line integer, status text, learner_number text, first_name text, last_name text,
  error_code text, error_hint text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_school uuid;
BEGIN
  SELECT institution_id INTO v_school FROM public.learner_imports WHERE id = p_import_id;
  IF v_school IS NULL OR NOT (public.is_platform_admin() OR public.is_school_admin(v_school)) THEN
    RAISE EXCEPTION 'Import not found' USING ERRCODE = 'LBR03';
  END IF;
  RETURN QUERY
  SELECT r.line, r.status, l.learner_number, l.first_name, l.last_name, r.error_code, r.error_hint
  FROM public.learner_import_rows r LEFT JOIN public.learners l ON l.id = r.learner_id
  WHERE r.import_id = p_import_id
  ORDER BY r.line;
END;
$$;
REVOKE ALL ON FUNCTION public.learner_import_report(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.learner_import_report(uuid) TO authenticated;
