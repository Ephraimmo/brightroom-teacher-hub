-- P5-04: Teacher notes and resource publishing.
--
-- Needs P2-03 .. P5-02 first.
-- Apply through Lovable (see db/pending/README.md). Do not edit drizzle/ by hand.
--
-- Teachers can write notes on a resource, and publish resources to classes now
-- or on a date, optionally until a date.
--
-- CHANGE FROM P5-01: marking a resource "learners" no longer shows it to anyone
-- by itself. A learner sees a resource only while it's published to the class
-- they're in, for a subject they take, and it isn't archived or staff-only.
-- Other pending files must use learner_can_see_resource() for that rule.
--
-- Who can publish: a school admin to any class of their school; a teacher to a
-- class where they teach the resource's subject (current or upcoming).
--
-- Error codes the app understands:
--   LBRP1  a publishing date is invalid (HINT publish_at or unpublish_at)
--   LBRP2  you can't publish to that class (HINT classes)
--   LBRP3  staff-only or archived resources can't be published
--   LBRR1  notes are too long (HINT notes)
--   LBR03  not found (or not yours)

-- 1. Notes written in the app ---------------------------------------------------------------------
ALTER TABLE public.resources
  ADD COLUMN notes text CHECK (notes IS NULL OR char_length(notes) <= 20000);
-- Notes are read through resource_notes(), so learners' rule applies to them too.

-- 2. Publications: which classes see a resource, and when ------------------------------------------
CREATE TABLE public.resource_publications (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id  uuid NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
  resource_id     uuid NOT NULL REFERENCES public.resources(id) ON DELETE CASCADE,
  class_id        uuid NOT NULL REFERENCES public.classes(id) ON DELETE CASCADE,
  publish_at      timestamptz NOT NULL DEFAULT now(),
  unpublish_at    timestamptz,
  published_by    uuid,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (resource_id, class_id),
  CHECK (unpublish_at IS NULL OR unpublish_at >= publish_at)
);
CREATE INDEX resource_publications_class_idx ON public.resource_publications (class_id, publish_at);

ALTER TABLE public.resource_publications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.resource_publications FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.resource_publications TO authenticated;
GRANT ALL ON public.resource_publications TO service_role;
CREATE POLICY "Staff read their school's publications" ON public.resource_publications
  FOR SELECT TO authenticated USING (public.is_institution_member(institution_id));

-- 3. The two access rules ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.can_publish_to_class(p_class_id uuid, p_subject text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.classes c
    WHERE c.id = p_class_id
      AND (
        public.is_school_admin(c.institution_id)
        OR (
          public.is_institution_member(c.institution_id) AND EXISTS (
            SELECT 1
            FROM public.teaching_assignments a
            JOIN public.institution_memberships m ON m.id = a.membership_id
            WHERE a.class_id = c.id AND a.subject_code = p_subject
              AND m.user_id = auth.uid() AND m.status = 'active'
              AND (a.ends_on IS NULL OR a.ends_on >= current_date)
          )
        )
      )
  );
$$;
REVOKE ALL ON FUNCTION public.can_publish_to_class(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_publish_to_class(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.learner_can_see_resource(p_resource_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.resources r
    JOIN public.my_subjects() ms ON ms.institution_id = r.institution_id AND ms.code = r.subject_code
    JOIN public.learners l ON l.user_id = auth.uid()
    JOIN public.class_memberships cm
      ON cm.learner_id = l.id AND cm.institution_id = r.institution_id AND cm.ended_on IS NULL
    JOIN public.classes c ON c.id = cm.class_id AND c.grade_code = r.grade_code
    JOIN public.resource_publications p ON p.resource_id = r.id AND p.class_id = cm.class_id
    WHERE r.id = p_resource_id
      AND r.audience = 'learners' AND r.archived_at IS NULL
      AND p.publish_at <= now() AND (p.unpublish_at IS NULL OR p.unpublish_at > now())
  );
$$;
REVOKE ALL ON FUNCTION public.learner_can_see_resource(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.learner_can_see_resource(uuid) TO authenticated;

-- Files follow the same rule (replaces the P5-02 version).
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
      )
  );
$$;

-- 4. Notes -----------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_resource_notes(p_resource_id uuid, p_notes text)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_r public.resources%ROWTYPE;
  v_notes text := nullif(btrim(coalesce(p_notes, '')), '');
BEGIN
  SELECT * INTO v_r FROM public.resources WHERE id = p_resource_id FOR UPDATE;
  IF NOT FOUND OR NOT (
    public.is_school_admin(v_r.institution_id)
    OR (public.is_institution_member(v_r.institution_id) AND v_r.owner_user_id = auth.uid())
  ) THEN
    RAISE EXCEPTION 'Resource not found' USING ERRCODE = 'LBR03';
  END IF;
  IF v_notes IS NOT NULL AND char_length(v_notes) > 20000 THEN
    RAISE EXCEPTION 'Notes too long' USING ERRCODE = 'LBRR1', HINT = 'notes';
  END IF;
  UPDATE public.resources SET notes = v_notes, updated_at = now() WHERE id = p_resource_id;
END;
$$;
REVOKE ALL ON FUNCTION public.set_resource_notes(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_resource_notes(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.resource_notes(p_resource_id uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT r.notes FROM public.resources r
  WHERE r.id = p_resource_id
    AND (public.is_institution_member(r.institution_id) OR public.learner_can_see_resource(r.id));
$$;
REVOKE ALL ON FUNCTION public.resource_notes(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.resource_notes(uuid) TO authenticated;

-- 5. Publish and take back -------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.publish_resource(
  p_resource_id uuid,
  p_class_ids uuid[],
  p_publish_at timestamptz DEFAULT NULL,
  p_unpublish_at timestamptz DEFAULT NULL
)
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_r public.resources%ROWTYPE;
  v_from timestamptz := coalesce(p_publish_at, now());
  v_class uuid;
  v_count integer := 0;
BEGIN
  SELECT * INTO v_r FROM public.resources WHERE id = p_resource_id;
  IF NOT FOUND OR NOT public.is_institution_member(v_r.institution_id) THEN
    RAISE EXCEPTION 'Resource not found' USING ERRCODE = 'LBR03';
  END IF;
  IF v_r.audience <> 'learners' OR v_r.archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'This resource can''t be published' USING ERRCODE = 'LBRP3';
  END IF;
  IF v_from > now() + interval '1 year' THEN
    RAISE EXCEPTION 'Too far ahead' USING ERRCODE = 'LBRP1', HINT = 'publish_at';
  END IF;
  IF p_unpublish_at IS NOT NULL AND p_unpublish_at <= greatest(v_from, now()) THEN
    RAISE EXCEPTION 'End must be after the start' USING ERRCODE = 'LBRP1', HINT = 'unpublish_at';
  END IF;
  IF cardinality(coalesce(p_class_ids, ARRAY[]::uuid[])) = 0 THEN
    RAISE EXCEPTION 'Choose a class' USING ERRCODE = 'LBRP2', HINT = 'classes';
  END IF;

  FOR v_class IN SELECT DISTINCT unnest(p_class_ids) LOOP
    IF NOT EXISTS (
      SELECT 1 FROM public.classes c
      WHERE c.id = v_class AND c.institution_id = v_r.institution_id
        AND c.grade_code = v_r.grade_code AND c.status = 'active'
    ) OR NOT public.can_publish_to_class(v_class, v_r.subject_code) THEN
      RAISE EXCEPTION 'You can''t publish to that class' USING ERRCODE = 'LBRP2', HINT = 'classes';
    END IF;
    INSERT INTO public.resource_publications
      (institution_id, resource_id, class_id, publish_at, unpublish_at, published_by)
    VALUES (v_r.institution_id, v_r.id, v_class, v_from, p_unpublish_at, auth.uid())
    ON CONFLICT (resource_id, class_id) DO UPDATE
      SET publish_at = EXCLUDED.publish_at, unpublish_at = EXCLUDED.unpublish_at,
          published_by = EXCLUDED.published_by, updated_at = now();
    v_count := v_count + 1;
  END LOOP;

  INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id, after)
  VALUES (auth.uid(), CASE WHEN public.is_school_admin(v_r.institution_id) THEN 'school_admin' ELSE 'teacher' END,
          v_r.institution_id, 'resource.publish', 'resource', v_r.id::text,
          jsonb_build_object('classes', p_class_ids, 'from', v_from, 'until', p_unpublish_at));
  RETURN v_count;
END;
$$;
REVOKE ALL ON FUNCTION public.publish_resource(uuid, uuid[], timestamptz, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.publish_resource(uuid, uuid[], timestamptz, timestamptz) TO authenticated;

-- Stops showing it to a class. A publication that never started is removed;
-- one that was visible keeps its history with an end time.
CREATE OR REPLACE FUNCTION public.unpublish_resource(p_resource_id uuid, p_class_id uuid)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_r public.resources%ROWTYPE;
  v_p public.resource_publications%ROWTYPE;
BEGIN
  SELECT * INTO v_r FROM public.resources WHERE id = p_resource_id;
  IF NOT FOUND OR NOT public.can_publish_to_class(p_class_id, v_r.subject_code) THEN
    RAISE EXCEPTION 'Resource not found' USING ERRCODE = 'LBR03';
  END IF;
  SELECT * INTO v_p FROM public.resource_publications
  WHERE resource_id = p_resource_id AND class_id = p_class_id FOR UPDATE;
  IF NOT FOUND OR (v_p.unpublish_at IS NOT NULL AND v_p.unpublish_at <= now()) THEN
    RETURN false;
  END IF;
  IF v_p.publish_at > now() THEN
    DELETE FROM public.resource_publications WHERE id = v_p.id;
  ELSE
    UPDATE public.resource_publications SET unpublish_at = now(), updated_at = now() WHERE id = v_p.id;
  END IF;
  INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id, after)
  VALUES (auth.uid(), CASE WHEN public.is_school_admin(v_r.institution_id) THEN 'school_admin' ELSE 'teacher' END,
          v_r.institution_id, 'resource.unpublish', 'resource', v_r.id::text,
          jsonb_build_object('class', p_class_id));
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.unpublish_resource(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.unpublish_resource(uuid, uuid) TO authenticated;

-- 6. For the screens ------------------------------------------------------------------------------------------
-- The classes of a resource's grade: those it's published to, and those the caller may publish to.
CREATE OR REPLACE FUNCTION public.resource_publishing(p_resource_id uuid)
RETURNS TABLE (class_id uuid, class_name text, publish_at timestamptz, unpublish_at timestamptz, can_change boolean)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_r public.resources%ROWTYPE;
BEGIN
  SELECT * INTO v_r FROM public.resources r WHERE r.id = p_resource_id;
  IF NOT FOUND OR NOT public.is_institution_member(v_r.institution_id) THEN
    RAISE EXCEPTION 'Resource not found' USING ERRCODE = 'LBR03';
  END IF;
  RETURN QUERY
  SELECT c.id, c.name, p.publish_at, p.unpublish_at, public.can_publish_to_class(c.id, v_r.subject_code)
  FROM public.classes c
  LEFT JOIN public.resource_publications p ON p.class_id = c.id AND p.resource_id = v_r.id
  LEFT JOIN public.academic_years y ON y.id = c.academic_year_id
  WHERE c.institution_id = v_r.institution_id AND c.grade_code = v_r.grade_code
    AND (p.id IS NOT NULL
         OR (c.status = 'active' AND coalesce(y.is_current, false)
             AND public.can_publish_to_class(c.id, v_r.subject_code)))
  ORDER BY c.name;
END;
$$;
REVOKE ALL ON FUNCTION public.resource_publishing(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.resource_publishing(uuid) TO authenticated;

-- Per resource: the class names it's live for and scheduled for, and whether it has notes.
CREATE OR REPLACE FUNCTION public.school_publication_summary(p_institution_id uuid)
RETURNS TABLE (resource_id uuid, live_classes text[], scheduled_classes text[], has_notes boolean)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_institution_member(p_institution_id) THEN
    RAISE EXCEPTION 'Only this school''s staff can do this' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT r.id,
         coalesce(array_agg(c.name ORDER BY c.name) FILTER (
           WHERE p.publish_at <= now() AND (p.unpublish_at IS NULL OR p.unpublish_at > now())), ARRAY[]::text[]),
         coalesce(array_agg(c.name ORDER BY c.name) FILTER (WHERE p.publish_at > now()), ARRAY[]::text[]),
         r.notes IS NOT NULL
  FROM public.resources r
  LEFT JOIN public.resource_publications p ON p.resource_id = r.id
  LEFT JOIN public.classes c ON c.id = p.class_id
  WHERE r.institution_id = p_institution_id
  GROUP BY r.id;
END;
$$;
REVOKE ALL ON FUNCTION public.school_publication_summary(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.school_publication_summary(uuid) TO authenticated;

-- 7. Learners see published material (replaces the P5-02 version) -------------------------------------------------
DROP FUNCTION public.my_resources(text);
CREATE OR REPLACE FUNCTION public.my_resources(p_query text DEFAULT NULL)
RETURNS TABLE (
  id uuid, title text, description text, kind public.resource_kind, subject_code text, subject_name text,
  topic text, link_url text, institution_name text, owner_name text, updated_at timestamptz,
  file_path text, file_name text, file_type text, file_size bigint, has_notes boolean
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT r.id, r.title, r.description, r.kind, ms.code, ms.name, r.topic, r.link_url, ms.institution_name,
         coalesce(nullif(btrim(p.full_name), ''), 'Your teacher'), r.updated_at,
         CASE WHEN fu.scan_status = 'infected' THEN NULL ELSE fu.storage_path END,
         CASE WHEN fu.scan_status = 'infected' THEN NULL ELSE fu.file_name END,
         CASE WHEN fu.scan_status = 'infected' THEN NULL ELSE fu.mime_type END,
         CASE WHEN fu.scan_status = 'infected' THEN NULL ELSE fu.size_bytes END,
         r.notes IS NOT NULL
  FROM public.my_subjects() ms
  JOIN public.resources r ON r.institution_id = ms.institution_id AND r.subject_code = ms.code
  LEFT JOIN public.profiles p ON p.id = r.owner_user_id
  LEFT JOIN public.file_uploads fu ON fu.id = r.file_id AND fu.status = 'ready'
  WHERE public.learner_can_see_resource(r.id)
    AND (nullif(btrim(coalesce(p_query, '')), '') IS NULL
         OR position(lower(btrim(p_query)) IN lower(
              r.title || ' ' || coalesce(r.description, '') || ' ' || coalesce(r.topic, '') || ' ' || coalesce(r.notes, ''))) > 0)
  ORDER BY ms.name, r.updated_at DESC, r.title
  LIMIT 500;
$$;
REVOKE ALL ON FUNCTION public.my_resources(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_resources(text) TO authenticated;

-- Staff read the resources table directly (P5-01 grant); learners never do, and
-- the notes column is covered by the same row policy.
