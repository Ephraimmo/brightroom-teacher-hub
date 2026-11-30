-- P4-01: Platform (super administrator) dashboard.
--
-- Needs P2-03 .. P3-11 first (it only reads tables from P2-03 .. P3-09).
-- Apply through Lovable (see db/pending/README.md). Do not edit drizzle/ by hand.
-- Tested against Postgres (PGlite) by src/test/db-platform-dashboard.test.ts.
--
-- One function, admin_platform_summary(), returns the platform's numbers in a
-- single call: accounts, who holds which role, two-step sign-in coverage for
-- administrators, schools, open invitations, learners, classes, recent
-- activity, and one row per school.
--
-- It returns counts and school names only: no person's name, email or
-- details, so the dashboard can't expose personal information.
--
-- Only a platform admin on an MFA-verified session (aal2) can call it, and
-- only while their account is active (42501 otherwise).
--
-- Billing arrives in P9, so there are no subscription numbers yet. The app
-- says so instead of showing zeros.

CREATE OR REPLACE FUNCTION public.admin_platform_summary()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.require_platform_admin();

  RETURN (
    WITH accounts AS (
      SELECT u.id, coalesce(s.status, 'active') AS status, p.created_at
      FROM auth.users u
      LEFT JOIN public.account_states s ON s.user_id = u.id
      LEFT JOIN public.profiles p ON p.id = u.id
    ),
    -- Who holds which role, worked out the same way as my_roles(): direct
    -- roles, active memberships of active schools, claimed parent records,
    -- and learner records with a login.
    holders AS (
      SELECT r.user_id, r.role::text AS role FROM public.user_roles r
      UNION
      SELECT m.user_id, m.role::text
      FROM public.institution_memberships m
      JOIN public.institutions i ON i.id = m.institution_id
      WHERE m.status = 'active' AND i.status = 'active'
      UNION
      SELECT g.user_id, 'parent'
      FROM public.guardians g
      JOIN public.institutions i ON i.id = g.institution_id
      WHERE g.user_id IS NOT NULL AND g.status = 'active' AND i.status = 'active'
      UNION
      SELECT l.user_id, 'learner' FROM public.learners l WHERE l.user_id IS NOT NULL
    ),
    -- Roles of suspended or deactivated accounts don't count (as in has_role()).
    active_holders AS (
      SELECT h.user_id, h.role
      FROM holders h
      JOIN accounts a ON a.id = h.user_id
      WHERE a.status = 'active'
    ),
    privileged AS (
      SELECT DISTINCT user_id FROM active_holders WHERE role IN ('platform_admin', 'school_admin')
    )
    SELECT jsonb_build_object(
      'generated_at', now(),
      'accounts', (
        SELECT jsonb_build_object(
          'total', count(*),
          'active', count(*) FILTER (WHERE a.status = 'active'),
          'suspended', count(*) FILTER (WHERE a.status = 'suspended'),
          'deactivated', count(*) FILTER (WHERE a.status = 'deactivated'),
          'new_last_30_days', count(*) FILTER (WHERE a.created_at >= now() - interval '30 days'),
          'without_role', count(*) FILTER (
            WHERE a.status = 'active' AND NOT EXISTS (SELECT 1 FROM holders h WHERE h.user_id = a.id)
          )
        )
        FROM accounts a
      ),
      'roles', (
        SELECT jsonb_object_agg(
          r.role,
          (SELECT count(DISTINCT h.user_id) FROM active_holders h WHERE h.role = r.role)
        )
        FROM unnest(ARRAY['platform_admin', 'school_admin', 'teacher', 'parent', 'learner']) AS r(role)
      ),
      'security', jsonb_build_object(
        'privileged', (SELECT count(*) FROM privileged),
        'privileged_without_mfa', (
          SELECT count(*) FROM privileged p
          WHERE NOT EXISTS (
            SELECT 1 FROM auth.mfa_factors f WHERE f.user_id = p.user_id AND f.status = 'verified'
          )
        )
      ),
      'schools', (
        SELECT jsonb_build_object(
          'total', count(*),
          'pending', count(*) FILTER (WHERE i.status = 'pending'),
          'active', count(*) FILTER (WHERE i.status = 'active'),
          'suspended', count(*) FILTER (WHERE i.status = 'suspended'),
          'closed', count(*) FILTER (WHERE i.status = 'closed'),
          'new_last_30_days', count(*) FILTER (WHERE i.created_at >= now() - interval '30 days')
        )
        FROM public.institutions i
      ),
      'invitations', (
        SELECT jsonb_build_object(
          'open', count(*),
          'expiring_soon', count(*) FILTER (WHERE v.expires_at < now() + interval '3 days')
        )
        FROM public.invitations v
        WHERE v.accepted_at IS NULL AND v.revoked_at IS NULL AND v.expires_at > now()
      ),
      'learners', (
        SELECT jsonb_build_object(
          'total', count(*),
          'enrolled', count(*) FILTER (
            WHERE EXISTS (SELECT 1 FROM public.enrolments e WHERE e.learner_id = l.id AND e.status = 'active')
          ),
          'with_login', count(*) FILTER (WHERE l.user_id IS NOT NULL),
          'without_parent', count(*) FILTER (
            WHERE NOT EXISTS (SELECT 1 FROM public.learner_guardians lg WHERE lg.learner_id = l.id)
          )
        )
        FROM public.learners l
      ),
      'classes', (SELECT count(*) FROM public.classes c WHERE c.status = 'active'),
      'activity', jsonb_build_object(
        'last_24_hours', (SELECT count(*) FROM public.audit_log x WHERE x.occurred_at >= now() - interval '24 hours'),
        'last_7_days', (SELECT count(*) FROM public.audit_log x WHERE x.occurred_at >= now() - interval '7 days'),
        'last_change_at', (SELECT max(x.occurred_at) FROM public.audit_log x)
      ),
      'institutions', coalesce((
        SELECT jsonb_agg(
          jsonb_build_object(
            'id', i.id,
            'name', i.name,
            'type', i.type,
            'status', i.status,
            'province', i.province,
            'created_at', i.created_at,
            'staff', (
              SELECT count(DISTINCT m.user_id) FROM public.institution_memberships m
              WHERE m.institution_id = i.id AND m.status = 'active'
            ),
            'learners', (
              SELECT count(*) FROM public.enrolments e
              WHERE e.institution_id = i.id AND e.status = 'active'
            ),
            'classes', (
              SELECT count(*) FROM public.classes c
              WHERE c.institution_id = i.id AND c.status = 'active'
            )
          )
          ORDER BY i.name
        )
        FROM public.institutions i
      ), '[]'::jsonb)
    )
  );
END;
$$;
REVOKE ALL ON FUNCTION public.admin_platform_summary() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_platform_summary() TO authenticated;
