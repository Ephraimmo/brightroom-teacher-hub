-- P3-11: Learner profiles and academic history.
--
-- Needs P2-03 .. P3-10 first.
-- Apply through Lovable (see db/pending/README.md). Do not edit drizzle/ by hand.
-- Tested against Postgres (PGlite) by src/test/db-learner-profile.test.ts.
--
-- One function, learner_profile(), returns everything one person may see
-- about one learner, as JSON. What's included depends on who asks:
--
--   school admin  everything at their school: details, parents (names and
--                 relationship), enrolments, class history, subjects
--   teacher       the learners in classes they teach now: name, number, grade,
--                 class, subjects, the subjects they teach them. No dates of
--                 birth, no parents.
--   parent        their own child: details, school, class, subjects, and only
--                 their own link (not other parents)
--   learner       themself: the same as a parent sees, without parents
--
-- Anyone else gets "not found", so they can't tell whether the learner exists.
-- Attendance (P6-09), work (P7) and results (P8) are empty sections now and
-- fill in as those tasks land; the shape stays the same.
--
-- Error codes: LBR03 not found (or not allowed).

CREATE OR REPLACE FUNCTION public.learner_profile(p_learner_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_l public.learners%ROWTYPE;
  v_view text;
  v_schools uuid[];
BEGIN
  SELECT * INTO v_l FROM public.learners WHERE id = p_learner_id;
  IF NOT FOUND OR NOT public.is_account_active(auth.uid()) THEN
    RAISE EXCEPTION 'Learner not found' USING ERRCODE = 'LBR03';
  END IF;

  -- Which view, and which schools' records it covers.
  IF public.is_platform_admin() THEN
    v_view := 'school';
    v_schools := ARRAY(SELECT DISTINCT institution_id FROM public.enrolments WHERE learner_id = v_l.id);
  ELSIF EXISTS (SELECT 1 FROM public.enrolments e WHERE e.learner_id = v_l.id AND public.is_school_admin(e.institution_id)) THEN
    v_view := 'school';
    v_schools := ARRAY(SELECT DISTINCT e.institution_id FROM public.enrolments e
                       WHERE e.learner_id = v_l.id AND public.is_school_admin(e.institution_id));
  ELSIF v_l.user_id = auth.uid() THEN
    v_view := 'self';
    v_schools := ARRAY(SELECT institution_id FROM public.enrolments WHERE learner_id = v_l.id AND status = 'active');
  ELSIF public.is_linked_parent(v_l.id) THEN
    v_view := 'parent';
    v_schools := ARRAY(SELECT DISTINCT g.institution_id FROM public.learner_guardians lg
                       JOIN public.guardians g ON g.id = lg.guardian_id
                       WHERE lg.learner_id = v_l.id AND g.user_id = auth.uid() AND g.status = 'active');
  ELSIF public.teaches_learner(v_l.id) THEN
    v_view := 'teacher';
    v_schools := ARRAY(SELECT DISTINCT a.institution_id FROM public.teaching_assignments a
                       JOIN public.institution_memberships m ON m.id = a.membership_id
                       JOIN public.class_memberships cm ON cm.class_id = a.class_id AND cm.ended_on IS NULL
                       WHERE cm.learner_id = v_l.id AND m.user_id = auth.uid() AND m.status = 'active'
                         AND a.starts_on <= current_date AND (a.ends_on IS NULL OR a.ends_on >= current_date));
  ELSE
    RAISE EXCEPTION 'Learner not found' USING ERRCODE = 'LBR03';
  END IF;

  RETURN jsonb_build_object(
    'view', v_view,
    'id', v_l.id,
    'learner_number', v_l.learner_number,
    'first_name', v_l.first_name,
    'last_name', v_l.last_name,
    'preferred_name', v_l.preferred_name,
    'grade_code', v_l.grade_code,
    'learning_mode', v_l.learning_mode,
    'date_of_birth', CASE WHEN v_view = 'teacher' THEN NULL ELSE v_l.date_of_birth END,
    'home_language', CASE WHEN v_view = 'teacher' THEN NULL ELSE v_l.home_language END,
    'schools', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'institution_id', i.id,
        'name', i.name,
        'enrolled', EXISTS (SELECT 1 FROM public.enrolments e WHERE e.learner_id = v_l.id AND e.institution_id = i.id AND e.status = 'active'),
        'class', (SELECT c.name FROM public.class_memberships cm JOIN public.classes c ON c.id = cm.class_id
                  WHERE cm.learner_id = v_l.id AND cm.institution_id = i.id AND cm.ended_on IS NULL),
        'enrolments', CASE WHEN v_view = 'school' THEN coalesce((
            SELECT jsonb_agg(jsonb_build_object('status', e.status, 'enrolled_on', e.enrolled_on,
                     'ended_on', e.ended_on, 'ended_reason', e.ended_reason) ORDER BY e.enrolled_on DESC)
            FROM public.enrolments e WHERE e.learner_id = v_l.id AND e.institution_id = i.id), '[]'::jsonb)
          ELSE '[]'::jsonb END,
        'class_history', CASE WHEN v_view IN ('school', 'parent', 'self') THEN coalesce((
            SELECT jsonb_agg(jsonb_build_object('class', c.name, 'year', y.label, 'started_on', cm.started_on,
                     'ended_on', cm.ended_on) ORDER BY cm.started_on DESC)
            FROM public.class_memberships cm JOIN public.classes c ON c.id = cm.class_id
            JOIN public.academic_years y ON y.id = c.academic_year_id
            WHERE cm.learner_id = v_l.id AND cm.institution_id = i.id), '[]'::jsonb)
          ELSE '[]'::jsonb END,
        'taught_by_me', CASE WHEN v_view = 'teacher' THEN coalesce((
            SELECT jsonb_agg(DISTINCT s.name)
            FROM public.teaching_assignments a
            JOIN public.institution_memberships m ON m.id = a.membership_id
            JOIN public.subjects s ON s.code = a.subject_code
            JOIN public.class_memberships cm ON cm.class_id = a.class_id AND cm.ended_on IS NULL
            WHERE cm.learner_id = v_l.id AND a.institution_id = i.id AND m.user_id = auth.uid()
              AND a.starts_on <= current_date AND (a.ends_on IS NULL OR a.ends_on >= current_date)), '[]'::jsonb)
          ELSE '[]'::jsonb END
      ) ORDER BY i.name)
      FROM public.institutions i WHERE i.id = ANY (v_schools)), '[]'::jsonb),
    'subjects', coalesce((
      SELECT jsonb_agg(s.name ORDER BY s.sort_order, s.name)
      FROM public.learner_subjects ls JOIN public.subjects s ON s.code = ls.subject_code
      WHERE ls.learner_id = v_l.id AND (s.institution_id IS NULL OR s.institution_id = ANY (v_schools))), '[]'::jsonb),
    'guardians', CASE
      WHEN v_view = 'school' THEN coalesce((
        SELECT jsonb_agg(jsonb_build_object('name', g.first_name || ' ' || g.last_name,
                 'relationship', coalesce(lg.relationship, g.relationship), 'is_primary', lg.is_primary)
               ORDER BY lg.is_primary DESC, g.last_name)
        FROM public.learner_guardians lg JOIN public.guardians g ON g.id = lg.guardian_id
        WHERE lg.learner_id = v_l.id AND g.institution_id = ANY (v_schools)), '[]'::jsonb)
      WHEN v_view = 'parent' THEN coalesce((
        SELECT jsonb_agg(jsonb_build_object('name', g.first_name || ' ' || g.last_name,
                 'relationship', coalesce(lg.relationship, g.relationship), 'is_primary', lg.is_primary))
        FROM public.learner_guardians lg JOIN public.guardians g ON g.id = lg.guardian_id
        WHERE lg.learner_id = v_l.id AND g.user_id = auth.uid() AND g.status = 'active'), '[]'::jsonb)
      ELSE '[]'::jsonb
    END,
    -- Filled by later tasks: attendance (P6-09), work (P7), results (P8).
    'attendance', '[]'::jsonb,
    'work', '[]'::jsonb,
    'results', '[]'::jsonb
  );
END;
$$;
REVOKE ALL ON FUNCTION public.learner_profile(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.learner_profile(uuid) TO authenticated;

-- The signed-in learner's own learner record, if they have one.
CREATE OR REPLACE FUNCTION public.my_learner_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT id FROM public.learners WHERE user_id = auth.uid() AND public.is_account_active(auth.uid());
$$;
REVOKE ALL ON FUNCTION public.my_learner_id() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_learner_id() TO authenticated;
