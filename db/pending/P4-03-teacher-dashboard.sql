-- P4-03: Teacher dashboard.
--
-- Needs P2-03 .. P4-02 first (it reads P3-08 classes and P3-10 assignments).
-- Apply through Lovable (see db/pending/README.md). Do not edit drizzle/ by hand.
-- Tested against Postgres (PGlite) by src/test/db-teacher-dashboard.test.ts.
--
-- my_teaching_alerts() returns things a teacher should know about the
-- learners in the classes they teach now, for the last p_days days:
--   joined         a learner joined one of their classes
--   left           a learner left one of their classes (moved or withdrawn)
--   missing_subject a learner in the class doesn't take the subject they teach
-- Only classes with a current assignment for the signed-in teacher; learner
-- names and numbers only. Today's lessons come from my_lessons() (P4-06);
-- upcoming work and marking arrive with P7.

CREATE OR REPLACE FUNCTION public.my_teaching_alerts(p_days integer DEFAULT 14)
RETURNS TABLE (
  kind text, on_date date, learner_id uuid, learner_name text, learner_number text,
  class_id uuid, class_name text, subject_name text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH mine AS (
    SELECT DISTINCT a.class_id, a.subject_code
    FROM public.teaching_assignments a
    JOIN public.institution_memberships m ON m.id = a.membership_id
    JOIN public.institutions i ON i.id = a.institution_id
    WHERE m.user_id = auth.uid() AND m.status = 'active' AND i.status = 'active'
      AND a.starts_on <= current_date AND (a.ends_on IS NULL OR a.ends_on >= current_date)
      AND public.is_account_active(auth.uid())
  ),
  classes AS (SELECT DISTINCT class_id FROM mine)
  SELECT * FROM (
    SELECT 'joined'::text, cm.started_on, l.id, coalesce(l.preferred_name, l.first_name) || ' ' || l.last_name,
           l.learner_number, c.id, c.name, NULL::text
    FROM public.class_memberships cm
    JOIN classes k ON k.class_id = cm.class_id
    JOIN public.classes c ON c.id = cm.class_id
    JOIN public.learners l ON l.id = cm.learner_id
    WHERE cm.started_on >= current_date - greatest(coalesce(p_days, 14), 1) AND cm.ended_on IS NULL
    UNION ALL
    SELECT 'left', cm.ended_on, l.id, coalesce(l.preferred_name, l.first_name) || ' ' || l.last_name,
           l.learner_number, c.id, c.name, NULL
    FROM public.class_memberships cm
    JOIN classes k ON k.class_id = cm.class_id
    JOIN public.classes c ON c.id = cm.class_id
    JOIN public.learners l ON l.id = cm.learner_id
    WHERE cm.ended_on IS NOT NULL AND cm.ended_on >= current_date - greatest(coalesce(p_days, 14), 1)
    UNION ALL
    SELECT 'missing_subject', NULL, l.id, coalesce(l.preferred_name, l.first_name) || ' ' || l.last_name,
           l.learner_number, c.id, c.name, s.name
    FROM mine
    JOIN public.class_memberships cm ON cm.class_id = mine.class_id AND cm.ended_on IS NULL
    JOIN public.classes c ON c.id = cm.class_id
    JOIN public.learners l ON l.id = cm.learner_id
    JOIN public.subjects s ON s.code = mine.subject_code
    WHERE NOT EXISTS (SELECT 1 FROM public.learner_subjects ls
                      WHERE ls.learner_id = l.id AND ls.subject_code = mine.subject_code)
  ) alerts (kind, on_date, learner_id, learner_name, learner_number, class_id, class_name, subject_name)
  ORDER BY on_date DESC NULLS LAST, class_name, learner_name;
$$;
REVOKE ALL ON FUNCTION public.my_teaching_alerts(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_teaching_alerts(integer) TO authenticated;
