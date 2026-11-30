-- P4-02: School administrator dashboard.
--
-- Needs P2-03 .. P4-01 first (it only reads tables from P2-03 .. P3-09).
-- Apply through Lovable (see db/pending/README.md). Do not edit drizzle/ by hand.
-- Tested against Postgres (PGlite) by src/test/db-school-dashboard.test.ts.
--
-- school_dashboard_summary(school) returns one school's numbers in a single
-- call: learners (by grade, not yet in a class, without a parent, without
-- subjects), staff, open invitations, classes in the current academic year,
-- parent records, subjects offered and recent activity.
--
-- It is scoped to that one school: only its own admins (MFA-verified, as
-- for all school admin powers) and platform admins can call it, and every
-- count is filtered by the school's id (42501 for anyone else). It returns
-- counts and grade names only, never a learner's, parent's or teacher's
-- details.
--
-- Attendance (P6-09) and results (P8-08) don't exist yet, so there are no
-- numbers for them. The app says so instead of showing zeros.

CREATE OR REPLACE FUNCTION public.school_dashboard_summary(p_institution_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_year public.academic_years%ROWTYPE;
BEGIN
  PERFORM public.require_school_admin(p_institution_id);

  SELECT * INTO v_year
  FROM public.academic_years y
  WHERE y.institution_id = p_institution_id AND y.is_current;

  RETURN (
    WITH enrolled AS (
      SELECT l.id, l.grade_code, l.user_id, e.enrolled_on
      FROM public.enrolments e
      JOIN public.learners l ON l.id = e.learner_id
      WHERE e.institution_id = p_institution_id AND e.status = 'active'
    ),
    placed AS (
      SELECT DISTINCT cm.learner_id
      FROM public.class_memberships cm
      WHERE cm.institution_id = p_institution_id AND cm.ended_on IS NULL
    ),
    -- Classes of the current academic year (all active ones if none is set as current).
    current_classes AS (
      SELECT c.id, c.grade_code, c.capacity,
             (SELECT count(*) FROM public.class_memberships cm
              WHERE cm.class_id = c.id AND cm.ended_on IS NULL) AS size
      FROM public.classes c
      WHERE c.institution_id = p_institution_id
        AND c.status = 'active'
        AND (v_year.id IS NULL OR c.academic_year_id = v_year.id)
    ),
    staff AS (
      SELECT m.user_id, m.role, m.status
      FROM public.institution_memberships m
      WHERE m.institution_id = p_institution_id
    )
    SELECT jsonb_build_object(
      'generated_at', now(),
      'academic_year', CASE WHEN v_year.id IS NULL THEN NULL ELSE v_year.label END,
      'learners', (
        SELECT jsonb_build_object(
          'enrolled', count(*),
          'new_last_30_days', count(*) FILTER (WHERE en.enrolled_on >= current_date - 30),
          'not_in_class', count(*) FILTER (WHERE en.id NOT IN (SELECT p.learner_id FROM placed p)),
          'without_parent', count(*) FILTER (
            WHERE NOT EXISTS (
              SELECT 1 FROM public.learner_guardians lg
              JOIN public.guardians g ON g.id = lg.guardian_id
              WHERE lg.learner_id = en.id AND g.institution_id = p_institution_id AND g.status = 'active'
            )
          ),
          'without_subjects', count(*) FILTER (
            WHERE NOT EXISTS (SELECT 1 FROM public.learner_subjects ls WHERE ls.learner_id = en.id)
          ),
          'with_login', count(*) FILTER (WHERE en.user_id IS NOT NULL),
          'left_last_30_days', (
            SELECT count(*) FROM public.enrolments e
            WHERE e.institution_id = p_institution_id AND e.status <> 'active'
              AND e.ended_on >= current_date - 30
          )
        )
        FROM enrolled en
      ),
      -- One row per grade the school offers or has learners in, in grade order.
      'grades', coalesce((
        SELECT jsonb_agg(
          jsonb_build_object(
            'grade_code', g.code,
            'label', g.label,
            'learners', (SELECT count(*) FROM enrolled en WHERE en.grade_code = g.code),
            'classes', (SELECT count(*) FROM current_classes c WHERE c.grade_code = g.code)
          )
          ORDER BY g.sort_order
        )
        FROM public.grade_levels g
        WHERE g.code IN (
          SELECT ig.grade_code FROM public.institution_grades ig WHERE ig.institution_id = p_institution_id
          UNION
          SELECT en.grade_code FROM enrolled en
        )
      ), '[]'::jsonb),
      'staff', jsonb_build_object(
        'teachers', (SELECT count(DISTINCT s.user_id) FROM staff s WHERE s.role = 'teacher' AND s.status = 'active'),
        'admins', (SELECT count(DISTINCT s.user_id) FROM staff s WHERE s.role = 'school_admin' AND s.status = 'active'),
        'suspended', (SELECT count(DISTINCT s.user_id) FROM staff s WHERE s.status = 'suspended'),
        'admins_without_mfa', (
          SELECT count(DISTINCT s.user_id) FROM staff s
          WHERE s.role = 'school_admin' AND s.status = 'active'
            AND NOT EXISTS (
              SELECT 1 FROM auth.mfa_factors f WHERE f.user_id = s.user_id AND f.status = 'verified'
            )
        )
      ),
      'invitations', (
        SELECT jsonb_build_object(
          'open', count(*),
          'expiring_soon', count(*) FILTER (WHERE v.expires_at < now() + interval '3 days')
        )
        FROM public.invitations v
        WHERE v.institution_id = p_institution_id
          AND v.accepted_at IS NULL AND v.revoked_at IS NULL AND v.expires_at > now()
      ),
      'classes', (
        SELECT jsonb_build_object(
          'active', count(*),
          'without_subjects', count(*) FILTER (
            WHERE NOT EXISTS (SELECT 1 FROM public.class_subjects cs WHERE cs.class_id = c.id)
          ),
          'full', count(*) FILTER (WHERE c.capacity IS NOT NULL AND c.size >= c.capacity),
          'learners_placed', coalesce(sum(c.size), 0)
        )
        FROM current_classes c
      ),
      'parents', (
        SELECT jsonb_build_object(
          'records', count(*),
          'with_account', count(*) FILTER (WHERE g.user_id IS NOT NULL)
        )
        FROM public.guardians g
        WHERE g.institution_id = p_institution_id AND g.status = 'active'
      ),
      'subjects_offered', (
        SELECT count(DISTINCT os.subject_code) FROM public.institution_subjects os
        WHERE os.institution_id = p_institution_id
      ),
      'activity', jsonb_build_object(
        'last_7_days', (
          SELECT count(*) FROM public.audit_log a
          WHERE a.institution_id = p_institution_id AND a.occurred_at >= now() - interval '7 days'
        ),
        'last_change_at', (
          SELECT max(a.occurred_at) FROM public.audit_log a WHERE a.institution_id = p_institution_id
        )
      )
    )
  );
END;
$$;
REVOKE ALL ON FUNCTION public.school_dashboard_summary(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.school_dashboard_summary(uuid) TO authenticated;
