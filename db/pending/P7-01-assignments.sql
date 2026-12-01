-- P7-01: Assignment creation.
--
-- Needs P2-03 .. P5-04 first (it calls learner_can_see_resource() from P5-04).
-- Apply through Lovable (see db/pending/README.md). Do not edit drizzle/ by hand.
-- Not yet covered by automated tests.
--
-- A teacher sets an assignment for one subject: title, instructions, marks,
-- attachments (P5-02 files), a release time and a due time. It targets whole
-- classes, or chosen learners in a class. Drafts are private to staff. A
-- published assignment reaches a learner only from its release time, only
-- while the learner is in a targeted class and takes the subject (or was
-- chosen by name and is still in that class). Assignments are cancelled with
-- a reason, never deleted.
--
-- Who may write: a teacher who currently teaches that subject to every
-- targeted class (P3-10). School admins can read their school's assignments
-- and cancel them.
--
-- Error codes the app understands:
--   LBRA1  a detail is invalid (HINT names the field)
--   LBRA2  you don't teach that subject to one of the classes
--   LBRA3  this can't be changed now (cancelled, or already released)
--   LBR02  a reason is needed
--   LBR03  not found (or not yours)

CREATE TYPE public.assignment_status AS ENUM ('draft', 'published', 'cancelled');

CREATE TABLE public.assignments (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id   uuid NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
  subject_code     text NOT NULL REFERENCES public.subjects(code),
  title            text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 2 AND 150),
  instructions     text NOT NULL DEFAULT '' CHECK (char_length(instructions) <= 10000),
  max_marks        integer CHECK (max_marks IS NULL OR max_marks BETWEEN 1 AND 1000),
  release_at       timestamptz NOT NULL,
  due_at           timestamptz NOT NULL,
  status           public.assignment_status NOT NULL DEFAULT 'draft',
  cancelled_reason text,
  created_by       uuid NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CHECK (due_at > release_at)
);
CREATE INDEX assignments_school_idx ON public.assignments (institution_id, status, due_at);

-- One row per targeted class. learner_ids NULL means the whole class.
CREATE TABLE public.assignment_targets (
  assignment_id  uuid NOT NULL REFERENCES public.assignments(id) ON DELETE CASCADE,
  class_id       uuid NOT NULL REFERENCES public.classes(id) ON DELETE CASCADE,
  learner_ids    uuid[],
  PRIMARY KEY (assignment_id, class_id)
);
CREATE INDEX assignment_targets_class_idx ON public.assignment_targets (class_id);

CREATE TABLE public.assignment_files (
  assignment_id  uuid NOT NULL REFERENCES public.assignments(id) ON DELETE CASCADE,
  file_id        uuid NOT NULL REFERENCES public.file_uploads(id),
  PRIMARY KEY (assignment_id, file_id)
);
CREATE INDEX assignment_files_file_idx ON public.assignment_files (file_id);

-- No direct access: everything goes through the functions below.
ALTER TABLE public.assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.assignment_targets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.assignment_files ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.assignments, public.assignment_targets, public.assignment_files FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.assignments, public.assignment_targets, public.assignment_files TO service_role;

-- 1. Who it reaches ---------------------------------------------------------------------------
-- Is this learner targeted right now (ignores status and release time)?
CREATE OR REPLACE FUNCTION public.assignment_targets_learner(p_assignment_id uuid, p_learner_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.assignments a
    JOIN public.assignment_targets t ON t.assignment_id = a.id
    JOIN public.class_memberships cm ON cm.class_id = t.class_id AND cm.learner_id = p_learner_id AND cm.ended_on IS NULL
    JOIN public.enrolments e ON e.learner_id = p_learner_id AND e.institution_id = a.institution_id AND e.status = 'active'
    WHERE a.id = p_assignment_id
      AND CASE
        WHEN t.learner_ids IS NULL THEN EXISTS (
          SELECT 1 FROM public.learner_subjects ls WHERE ls.learner_id = p_learner_id AND ls.subject_code = a.subject_code)
        ELSE p_learner_id = ANY (t.learner_ids)
      END
  );
$$;
REVOKE ALL ON FUNCTION public.assignment_targets_learner(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- Published, released and targeted: what a learner (and their parent) may see.
CREATE OR REPLACE FUNCTION public.assignment_visible_to_learner(p_assignment_id uuid, p_learner_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.assignments a JOIN public.institutions i ON i.id = a.institution_id
    WHERE a.id = p_assignment_id AND a.status = 'published' AND a.release_at <= now() AND i.status = 'active'
  ) AND public.assignment_targets_learner(p_assignment_id, p_learner_id);
$$;
REVOKE ALL ON FUNCTION public.assignment_visible_to_learner(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- Does the signed-in teacher currently teach this subject to this class?
CREATE OR REPLACE FUNCTION public.teaches_class_subject(p_class_id uuid, p_subject_code text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_account_active(auth.uid()) AND EXISTS (
    SELECT 1
    FROM public.teaching_assignments ta
    JOIN public.institution_memberships m ON m.id = ta.membership_id
    JOIN public.institutions i ON i.id = ta.institution_id
    WHERE ta.class_id = p_class_id AND ta.subject_code = p_subject_code
      AND m.user_id = auth.uid() AND m.status = 'active' AND i.status = 'active'
      AND ta.starts_on <= current_date AND (ta.ends_on IS NULL OR ta.ends_on >= current_date)
  );
$$;
REVOKE ALL ON FUNCTION public.teaches_class_subject(uuid, text) FROM PUBLIC, anon, authenticated;

-- A teacher of every targeted class may manage the assignment.
CREATE OR REPLACE FUNCTION public.can_manage_assignment(p_assignment_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (SELECT 1 FROM public.assignment_targets WHERE assignment_id = p_assignment_id)
    AND NOT EXISTS (
      SELECT 1 FROM public.assignment_targets t JOIN public.assignments a ON a.id = t.assignment_id
      WHERE t.assignment_id = p_assignment_id AND NOT public.teaches_class_subject(t.class_id, a.subject_code)
    );
$$;
REVOKE ALL ON FUNCTION public.can_manage_assignment(uuid) FROM PUBLIC, anon, authenticated;

-- 2. Create and edit ----------------------------------------------------------------------------
-- p_targets: [{"class_id": "...", "learner_ids": null | ["..."]}]
CREATE OR REPLACE FUNCTION public.save_assignment(
  p_assignment_id uuid,
  p_institution_id uuid,
  p_subject_code text,
  p_title text,
  p_instructions text,
  p_max_marks integer,
  p_release_at timestamptz,
  p_due_at timestamptz,
  p_targets jsonb,
  p_file_ids uuid[],
  p_publish boolean
)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_old public.assignments%ROWTYPE;
  v_id uuid := p_assignment_id;
  v_release timestamptz := coalesce(p_release_at, now());
  v_files uuid[] := ARRAY(SELECT DISTINCT unnest(coalesce(p_file_ids, ARRAY[]::uuid[])));
  v_target jsonb;
  v_class uuid;
  v_learners uuid[];
  v_released boolean := false;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501';
  END IF;
  IF p_assignment_id IS NOT NULL THEN
    SELECT * INTO v_old FROM public.assignments WHERE id = p_assignment_id FOR UPDATE;
    IF NOT FOUND OR NOT public.can_manage_assignment(p_assignment_id) THEN
      RAISE EXCEPTION 'Assignment not found' USING ERRCODE = 'LBR03';
    END IF;
    IF v_old.status = 'cancelled' THEN
      RAISE EXCEPTION 'Cancelled assignments cannot change' USING ERRCODE = 'LBRA3';
    END IF;
    IF v_old.institution_id <> p_institution_id OR v_old.subject_code <> p_subject_code THEN
      RAISE EXCEPTION 'The school and subject cannot change' USING ERRCODE = 'LBRA3';
    END IF;
    v_released := v_old.status = 'published' AND v_old.release_at <= now();
    IF v_released THEN
      v_release := v_old.release_at;  -- already out: the release time stays
    END IF;
  END IF;

  IF char_length(btrim(coalesce(p_title, ''))) NOT BETWEEN 2 AND 150 THEN
    RAISE EXCEPTION 'Invalid title' USING ERRCODE = 'LBRA1', HINT = 'title';
  END IF;
  IF char_length(coalesce(p_instructions, '')) > 10000 THEN
    RAISE EXCEPTION 'Instructions too long' USING ERRCODE = 'LBRA1', HINT = 'instructions';
  END IF;
  IF p_max_marks IS NOT NULL AND p_max_marks NOT BETWEEN 1 AND 1000 THEN
    RAISE EXCEPTION 'Invalid marks' USING ERRCODE = 'LBRA1', HINT = 'max_marks';
  END IF;
  IF p_due_at IS NULL OR p_due_at <= v_release THEN
    RAISE EXCEPTION 'Due time must be after the release time' USING ERRCODE = 'LBRA1', HINT = 'due_at';
  END IF;
  IF coalesce(p_publish, false) AND NOT v_released AND p_due_at <= now() THEN
    RAISE EXCEPTION 'Due time has passed' USING ERRCODE = 'LBRA1', HINT = 'due_at';
  END IF;
  IF p_targets IS NULL OR jsonb_typeof(p_targets) <> 'array' OR jsonb_array_length(p_targets) NOT BETWEEN 1 AND 30 THEN
    RAISE EXCEPTION 'Choose who gets it' USING ERRCODE = 'LBRA1', HINT = 'targets';
  END IF;
  IF cardinality(v_files) > 10 OR EXISTS (
    SELECT 1 FROM unnest(v_files) f
    WHERE NOT EXISTS (
      SELECT 1 FROM public.file_uploads u
      WHERE u.id = f AND u.institution_id = p_institution_id AND u.status = 'ready' AND u.scan_status <> 'infected')
  ) THEN
    RAISE EXCEPTION 'A file cannot be attached' USING ERRCODE = 'LBRA1', HINT = 'files';
  END IF;

  FOR v_target IN SELECT * FROM jsonb_array_elements(p_targets) LOOP
    v_class := (v_target->>'class_id')::uuid;
    IF NOT EXISTS (SELECT 1 FROM public.classes c WHERE c.id = v_class AND c.institution_id = p_institution_id AND c.status = 'active')
       OR NOT public.teaches_class_subject(v_class, p_subject_code) THEN
      RAISE EXCEPTION 'You do not teach this subject to that class' USING ERRCODE = 'LBRA2';
    END IF;
    IF jsonb_typeof(v_target->'learner_ids') = 'array' THEN
      v_learners := ARRAY(SELECT DISTINCT x::uuid FROM jsonb_array_elements_text(v_target->'learner_ids') x);
      IF cardinality(v_learners) = 0 OR EXISTS (
        SELECT 1 FROM unnest(v_learners) l
        WHERE NOT EXISTS (SELECT 1 FROM public.class_memberships cm
                          WHERE cm.class_id = v_class AND cm.learner_id = l AND cm.ended_on IS NULL)
      ) THEN
        RAISE EXCEPTION 'Choose learners who are in the class' USING ERRCODE = 'LBRA1', HINT = 'targets';
      END IF;
    END IF;
  END LOOP;

  IF v_id IS NULL THEN
    INSERT INTO public.assignments (institution_id, subject_code, title, instructions, max_marks, release_at, due_at, status, created_by)
    VALUES (p_institution_id, p_subject_code, btrim(p_title), coalesce(p_instructions, ''), p_max_marks, v_release, p_due_at,
            CASE WHEN p_publish THEN 'published'::public.assignment_status ELSE 'draft' END, auth.uid())
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.assignments SET
      title = btrim(p_title), instructions = coalesce(p_instructions, ''), max_marks = p_max_marks,
      release_at = v_release, due_at = p_due_at,
      -- A published assignment stays published.
      status = CASE WHEN p_publish OR v_old.status = 'published' THEN 'published'::public.assignment_status ELSE 'draft' END,
      updated_at = now()
    WHERE id = v_id;
    DELETE FROM public.assignment_targets WHERE assignment_id = v_id;
    DELETE FROM public.assignment_files WHERE assignment_id = v_id;
  END IF;

  INSERT INTO public.assignment_targets (assignment_id, class_id, learner_ids)
  SELECT v_id, (t->>'class_id')::uuid,
         CASE WHEN jsonb_typeof(t->'learner_ids') = 'array'
              THEN ARRAY(SELECT DISTINCT x::uuid FROM jsonb_array_elements_text(t->'learner_ids') x) END
  FROM jsonb_array_elements(p_targets) t;
  INSERT INTO public.assignment_files (assignment_id, file_id) SELECT v_id, f FROM unnest(v_files) f;

  INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id, after)
  VALUES (auth.uid(), 'teacher', p_institution_id,
          CASE WHEN p_assignment_id IS NULL THEN 'assignment.create' ELSE 'assignment.update' END,
          'assignment', v_id::text,
          jsonb_build_object('subject', p_subject_code, 'published', coalesce(p_publish, false), 'due_at', p_due_at));
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.save_assignment(uuid, uuid, text, text, text, integer, timestamptz, timestamptz, jsonb, uuid[], boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_assignment(uuid, uuid, text, text, text, integer, timestamptz, timestamptz, jsonb, uuid[], boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.cancel_assignment(p_assignment_id uuid, p_reason text)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_a public.assignments%ROWTYPE;
  v_reason text := public.require_reason(p_reason);
BEGIN
  SELECT * INTO v_a FROM public.assignments WHERE id = p_assignment_id FOR UPDATE;
  IF NOT FOUND OR NOT (public.can_manage_assignment(p_assignment_id) OR public.is_school_admin(v_a.institution_id)
                       OR public.is_platform_admin()) THEN
    RAISE EXCEPTION 'Assignment not found' USING ERRCODE = 'LBR03';
  END IF;
  IF v_a.status = 'cancelled' THEN RETURN false; END IF;
  UPDATE public.assignments SET status = 'cancelled', cancelled_reason = v_reason, updated_at = now() WHERE id = v_a.id;
  INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id, reason)
  VALUES (auth.uid(), CASE WHEN public.is_school_admin(v_a.institution_id) THEN 'school_admin' ELSE 'teacher' END,
          v_a.institution_id, 'assignment.cancel', 'assignment', v_a.id::text, v_reason);
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.cancel_assignment(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_assignment(uuid, text) TO authenticated;

-- The attachments of one assignment as JSON.
CREATE OR REPLACE FUNCTION public.assignment_files_json(p_assignment_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'id', u.id, 'path', u.storage_path, 'name', u.file_name, 'type', u.mime_type, 'size', u.size_bytes,
           'blocked', u.scan_status = 'infected') ORDER BY u.file_name), '[]'::jsonb)
  FROM public.assignment_files af JOIN public.file_uploads u ON u.id = af.file_id
  WHERE af.assignment_id = p_assignment_id;
$$;
REVOKE ALL ON FUNCTION public.assignment_files_json(uuid) FROM PUBLIC, anon, authenticated;

-- 3. The teacher's list ------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.teacher_assignments()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', a.id, 'institution_id', a.institution_id, 'subject_code', a.subject_code, 'subject_name', s.name,
    'title', a.title, 'instructions', a.instructions, 'max_marks', a.max_marks,
    'release_at', a.release_at, 'due_at', a.due_at, 'status', a.status, 'cancelled_reason', a.cancelled_reason,
    'targets', (SELECT jsonb_agg(jsonb_build_object('class_id', t.class_id, 'class_name', c.name, 'learner_ids', t.learner_ids)
                                 ORDER BY c.name)
                FROM public.assignment_targets t JOIN public.classes c ON c.id = t.class_id WHERE t.assignment_id = a.id),
    'learner_count', (SELECT count(DISTINCT cm.learner_id) FROM public.assignment_targets t
                      JOIN public.class_memberships cm ON cm.class_id = t.class_id AND cm.ended_on IS NULL
                      WHERE t.assignment_id = a.id AND public.assignment_targets_learner(a.id, cm.learner_id)),
    'files', public.assignment_files_json(a.id)
  ) ORDER BY a.due_at DESC), '[]'::jsonb)
  FROM public.assignments a JOIN public.subjects s ON s.code = a.subject_code
  WHERE public.can_manage_assignment(a.id);
$$;
REVOKE ALL ON FUNCTION public.teacher_assignments() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.teacher_assignments() TO authenticated;

-- 4. The learner's list: only what has reached them --------------------------------------------
CREATE OR REPLACE FUNCTION public.my_assignments()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', a.id, 'institution_name', i.name, 'subject_name', s.name,
    'title', a.title, 'instructions', a.instructions, 'max_marks', a.max_marks,
    'release_at', a.release_at, 'due_at', a.due_at, 'files', public.assignment_files_json(a.id)
  ) ORDER BY a.due_at), '[]'::jsonb)
  FROM public.learners l
  JOIN public.assignments a ON public.assignment_visible_to_learner(a.id, l.id)
  JOIN public.subjects s ON s.code = a.subject_code
  JOIN public.institutions i ON i.id = a.institution_id
  WHERE l.user_id = auth.uid() AND public.is_account_active(auth.uid());
$$;
REVOKE ALL ON FUNCTION public.my_assignments() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_assignments() TO authenticated;

-- 5. Attachments can be opened by the learners they reached, and their parents ----------------
-- Keeps P5-04's branches (staff, published resources) and adds assignment files.
CREATE OR REPLACE FUNCTION public.can_read_file(p_path text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.file_uploads f
    WHERE f.storage_path = p_path AND f.status = 'ready' AND f.scan_status <> 'infected'
      AND (
        public.is_institution_member(f.institution_id)
        OR EXISTS (
          SELECT 1 FROM public.resources r
          WHERE r.file_id = f.id AND public.learner_can_see_resource(r.id)
        )
        OR EXISTS (
          SELECT 1
          FROM public.assignment_files af
          JOIN public.learners l ON public.assignment_visible_to_learner(af.assignment_id, l.id)
          WHERE af.file_id = f.id AND public.is_account_active(auth.uid())
            AND (l.user_id = auth.uid() OR public.is_linked_parent(l.id))
        )
      )
  );
$$;
