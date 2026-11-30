-- P4-04: Learner (student) dashboard.
--
-- Needs P2-03 .. P4-02 first (it reads tables from P3-02 .. P3-10).
-- Apply through Lovable (see db/pending/README.md). Do not edit drizzle/ by hand.
-- Tested against Postgres (PGlite) by src/test/db-learner-dashboard.test.ts.
--
-- my_learning_overview() returns the signed-in learner's own learning in one
-- call: their name, learner number and grade, and for each school where
-- they're enrolled: their class, the current academic year and term, the
-- next term, and their subjects with who teaches each one to their class.
--
-- Learners can't read terms, classes or teaching assignments directly (those
-- are staff data), so this function hands over just the parts that concern
-- them. It only ever looks at the learner record linked to auth.uid():
--   - only schools where the enrolment is active and the school is active;
--   - only the learner's current class, and only teachers currently assigned
--     to that class for a subject the learner takes;
--   - teachers appear by name only (never email or phone).
-- It returns null for anyone without a learner record, and for a suspended or
-- deactivated account.
--
-- The timetable (P4-06), lessons (P6-02) and homework (P7-02) don't exist yet;
-- the app says so instead of showing empty lists as if they were real.

CREATE OR REPLACE FUNCTION public.my_learning_overview()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'generated_at', now(),
    'learner', jsonb_build_object(
      'first_name', l.first_name,
      'preferred_name', l.preferred_name,
      'learner_number', l.learner_number,
      'grade_label', g.label
    ),
    'schools', coalesce((
      SELECT jsonb_agg(
        jsonb_build_object(
          'institution_id', i.id,
          'name', i.name,
          'class_name', cls.name,
          'academic_year', y.label,
          'term', (
            SELECT jsonb_build_object('number', t.number, 'starts_on', t.starts_on, 'ends_on', t.ends_on)
            FROM public.terms t
            WHERE t.academic_year_id = y.id AND current_date BETWEEN t.starts_on AND t.ends_on
            LIMIT 1
          ),
          'next_term', (
            SELECT jsonb_build_object('number', t.number, 'starts_on', t.starts_on, 'ends_on', t.ends_on)
            FROM public.terms t
            WHERE t.institution_id = i.id AND t.starts_on > current_date
            ORDER BY t.starts_on
            LIMIT 1
          ),
          'subjects', coalesce((
            SELECT jsonb_agg(
              jsonb_build_object(
                'code', s.code,
                'name', s.name,
                'teachers', coalesce((
                  SELECT jsonb_agg(coalesce(nullif(btrim(p.full_name), ''), 'Your teacher') ORDER BY a.role, p.full_name)
                  FROM public.teaching_assignments a
                  JOIN public.institution_memberships m ON m.id = a.membership_id AND m.status = 'active'
                  LEFT JOIN public.profiles p ON p.id = m.user_id
                  WHERE a.class_id = cls.id
                    AND a.subject_code = s.code
                    AND a.starts_on <= current_date
                    AND (a.ends_on IS NULL OR a.ends_on >= current_date)
                ), '[]'::jsonb)
              )
              ORDER BY s.sort_order, s.name
            )
            FROM public.learner_subjects ls
            JOIN public.subjects s ON s.code = ls.subject_code
            WHERE ls.learner_id = l.id AND (s.institution_id IS NULL OR s.institution_id = i.id)
          ), '[]'::jsonb)
        )
        ORDER BY i.name
      )
      FROM public.enrolments e
      JOIN public.institutions i ON i.id = e.institution_id AND i.status = 'active'
      LEFT JOIN public.academic_years y ON y.institution_id = i.id AND y.is_current
      LEFT JOIN LATERAL (
        SELECT c.id, c.name
        FROM public.class_memberships cm
        JOIN public.classes c ON c.id = cm.class_id
        WHERE cm.learner_id = l.id AND cm.institution_id = i.id AND cm.ended_on IS NULL
        LIMIT 1
      ) cls ON true
      WHERE e.learner_id = l.id AND e.status = 'active'
    ), '[]'::jsonb)
  )
  FROM public.learners l
  JOIN public.grade_levels g ON g.code = l.grade_code
  WHERE l.user_id = auth.uid() AND public.is_account_active(auth.uid());
$$;
REVOKE ALL ON FUNCTION public.my_learning_overview() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_learning_overview() TO authenticated;
