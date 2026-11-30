-- P4-05: Parent dashboard.
--
-- Needs P2-03 .. P4-04 first (it reads tables from P3-02 .. P3-10).
-- Apply through Lovable (see db/pending/README.md). Do not edit drizzle/ by hand.
-- Tested against Postgres (PGlite) by src/test/db-parent-dashboard.test.ts.
--
-- my_family_overview() returns, for the signed-in parent, one entry per
-- linked child: the child's name, learner number, grade, how the parent is
-- related to them, and for each school that links them to this parent: the
-- child's class, the current academic year and term, the next term, and
-- their subjects with who teaches each (names only).
--
-- "Linked" means verified (P3-04, P3-06): a parent record at that school,
-- claimed by this account, active, at an active school, and linked to the
-- child. Each child stays a separate learner; nothing about one child, other
-- parents or other learners is included. Empty for anyone else, and for a
-- suspended or deactivated account.
--
-- Attendance (P6-09), homework (P7), results (P8) and subscriptions (P9) don't
-- exist yet; the app says so instead of showing empty lists as if real.

CREATE OR REPLACE FUNCTION public.my_family_overview()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT coalesce(jsonb_agg(child ORDER BY child->'learner'->>'first_name', child->>'learner_id'), '[]'::jsonb)
  FROM (
    SELECT jsonb_build_object(
      'learner_id', l.id,
      'relationship', (
        SELECT coalesce(lg.relationship, g.relationship)
        FROM public.learner_guardians lg JOIN public.guardians g ON g.id = lg.guardian_id
        WHERE lg.learner_id = l.id AND g.user_id = auth.uid() AND g.status = 'active'
        ORDER BY lg.is_primary DESC
        LIMIT 1
      ),
      'learner', jsonb_build_object(
        'first_name', l.first_name,
        'preferred_name', l.preferred_name,
        'learner_number', l.learner_number,
        'grade_label', gl.label
      ),
      'schools', coalesce((
        SELECT jsonb_agg(
          jsonb_build_object(
            'institution_id', i.id,
            'name', i.name,
            'enrolled', EXISTS (SELECT 1 FROM public.enrolments e
                                WHERE e.learner_id = l.id AND e.institution_id = i.id AND e.status = 'active'),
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
                    SELECT jsonb_agg(coalesce(nullif(btrim(p.full_name), ''), 'Teacher') ORDER BY a.role, p.full_name)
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
        FROM public.institutions i
        LEFT JOIN public.academic_years y ON y.institution_id = i.id AND y.is_current
        LEFT JOIN LATERAL (
          SELECT c.id, c.name
          FROM public.class_memberships cm
          JOIN public.classes c ON c.id = cm.class_id
          WHERE cm.learner_id = l.id AND cm.institution_id = i.id AND cm.ended_on IS NULL
          LIMIT 1
        ) cls ON true
        WHERE i.status = 'active' AND i.id IN (
          SELECT g.institution_id FROM public.learner_guardians lg
          JOIN public.guardians g ON g.id = lg.guardian_id
          WHERE lg.learner_id = l.id AND g.user_id = auth.uid() AND g.status = 'active'
        )
      ), '[]'::jsonb)
    ) AS child
    FROM public.learners l
    JOIN public.grade_levels gl ON gl.code = l.grade_code
    WHERE public.is_account_active(auth.uid())
      AND l.id IN (
        SELECT lg.learner_id FROM public.learner_guardians lg
        JOIN public.guardians g ON g.id = lg.guardian_id
        JOIN public.institutions i ON i.id = g.institution_id
        WHERE g.user_id = auth.uid() AND g.status = 'active' AND i.status = 'active'
      )
  ) children;
$$;
REVOKE ALL ON FUNCTION public.my_family_overview() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_family_overview() TO authenticated;
