-- P9-07: A parent suspends one linked child's access.
--
-- Needs P2-03 .. P3-06, P4-07 and P9-02 first.
-- Apply through Lovable (see db/pending/README.md). Do not edit drizzle/ by hand.
--
-- Several parties can suspend a learner independently: a guardian, a school and
-- the platform. Each suspension is its own record and can be lifted only by its
-- own kind of party, so a parent reactivating never cancels a school's
-- suspension (see src/domain/learner-suspensions.ts). Only the guardian side
-- has screens so far (here and in P9-08); school and platform suspensions use
-- the same table.
--
-- A verified parent is an active guardian linked to the child, with an active
-- account and a confirmed email address. Suspending changes that child's
-- access only, never another child's, and deletes nothing: records, work and
-- results are kept. The learner (if they have a login) and the school's admins
-- are told.
--
-- learner_access() applies the learning-access rule (src/domain/learner-access.ts):
-- full access needs no open suspension AND an active subscription. The exam
-- exception (finishing an attempt already in progress) arrives with the exam
-- interface in P8-04.
--
-- Error codes the app understands:
--   LBRU1  this learner is already suspended by a parent
--   LBRU2  there's no parent suspension to lift (P9-08)
--   LBR02  a reason is required
--   LBR03  not found (or not your child)

CREATE TABLE public.learner_suspensions (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  learner_id     uuid NOT NULL REFERENCES public.learners(id) ON DELETE CASCADE,
  source         text NOT NULL CHECK (source IN ('guardian', 'institution', 'platform')),
  institution_id uuid REFERENCES public.institutions(id) ON DELETE CASCADE,
  imposed_by     uuid NOT NULL,
  reason         text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 3 AND 500),
  starts_at      timestamptz NOT NULL DEFAULT now(),
  lifted_at      timestamptz,
  lifted_by      uuid,
  lift_note      text CHECK (lift_note IS NULL OR char_length(lift_note) <= 500),
  CHECK ((source = 'institution') = (institution_id IS NOT NULL))
);
-- One open suspension per learner per party.
CREATE UNIQUE INDEX learner_suspensions_one_open_idx
  ON public.learner_suspensions (learner_id, source, coalesce(institution_id, '00000000-0000-0000-0000-000000000000'::uuid))
  WHERE lifted_at IS NULL;
CREATE INDEX learner_suspensions_learner_idx ON public.learner_suspensions (learner_id, starts_at DESC);

ALTER TABLE public.learner_suspensions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.learner_suspensions FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.learner_suspensions TO service_role;
-- Everything goes through the functions below.

-- A linked, active guardian with a confirmed email.
CREATE OR REPLACE FUNCTION public.is_verified_parent(p_learner_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_linked_parent(p_learner_id)
     AND EXISTS (SELECT 1 FROM auth.users u WHERE u.id = auth.uid() AND u.email_confirmed_at IS NOT NULL);
$$;
REVOKE ALL ON FUNCTION public.is_verified_parent(uuid) FROM PUBLIC, anon, authenticated;

-- Tell the learner and the school's admins (never blocks the change).
CREATE OR REPLACE FUNCTION public.notify_suspension_change(p_learner_id uuid, p_title text, p_body text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_learner public.learners%ROWTYPE;
  v_school record;
  v_admin uuid;
BEGIN
  SELECT * INTO v_learner FROM public.learners WHERE id = p_learner_id;
  IF v_learner.user_id IS NOT NULL THEN
    PERFORM public.notify_user(v_learner.user_id, 'learning', p_title, p_body, '/learn', 'learner', p_learner_id::text);
  END IF;
  FOR v_school IN SELECT DISTINCT institution_id FROM public.enrolments WHERE learner_id = p_learner_id AND status = 'active' LOOP
    FOR v_admin IN SELECT r FROM public.role_recipients(ARRAY['school_admin']::public.app_role[], v_school.institution_id) r LOOP
      PERFORM public.notify_user(v_admin, 'school',
        p_title || ': ' || coalesce(v_learner.preferred_name, v_learner.first_name) || ' ' || v_learner.last_name,
        p_body, '/school/learners/' || p_learner_id::text, 'learner', p_learner_id::text, v_school.institution_id,
        ARRAY['school_admin']::public.app_role[]);
    END LOOP;
  END LOOP;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'suspension notification not created: %', SQLERRM;
END;
$$;
REVOKE ALL ON FUNCTION public.notify_suspension_change(uuid, text, text) FROM PUBLIC, anon, authenticated;

-- A verified parent suspends their child's access. Returns the suspension id.
CREATE OR REPLACE FUNCTION public.suspend_my_child(p_learner_id uuid, p_reason text)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_reason text;
  v_id uuid;
BEGIN
  IF p_learner_id IS NULL OR NOT public.is_verified_parent(p_learner_id) THEN
    RAISE EXCEPTION 'Learner not found' USING ERRCODE = 'LBR03';
  END IF;
  v_reason := public.require_reason(p_reason);
  IF char_length(v_reason) > 500 THEN
    RAISE EXCEPTION 'Reason too long' USING ERRCODE = 'LBR02';
  END IF;
  IF EXISTS (SELECT 1 FROM public.learner_suspensions
             WHERE learner_id = p_learner_id AND source = 'guardian' AND lifted_at IS NULL) THEN
    RAISE EXCEPTION 'Already suspended' USING ERRCODE = 'LBRU1';
  END IF;
  INSERT INTO public.learner_suspensions (learner_id, source, imposed_by, reason)
  VALUES (p_learner_id, 'guardian', auth.uid(), v_reason)
  RETURNING id INTO v_id;
  INSERT INTO public.audit_log (actor_user_id, actor_role, action, entity_type, entity_id, after, reason)
  VALUES (auth.uid(), 'self', 'learner.suspend', 'learner', p_learner_id::text,
          jsonb_build_object('source', 'guardian', 'suspension', v_id), v_reason);
  PERFORM public.notify_suspension_change(p_learner_id, 'Learning access paused',
    'A parent paused learning access. Records and work are kept, and a parent can restore access.');
  RETURN v_id;
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'Already suspended' USING ERRCODE = 'LBRU1';
END;
$$;
REVOKE ALL ON FUNCTION public.suspend_my_child(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.suspend_my_child(uuid, text) TO authenticated;

-- Server-side: may this learner learn right now?
CREATE OR REPLACE FUNCTION public.learner_may_learn(p_learner_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT NOT EXISTS (SELECT 1 FROM public.learner_suspensions s
                     WHERE s.learner_id = p_learner_id AND s.lifted_at IS NULL AND s.starts_at <= now())
     AND public.learner_is_subscribed(p_learner_id);
$$;
REVOKE ALL ON FUNCTION public.learner_may_learn(uuid) FROM PUBLIC, anon, authenticated;

-- The learner's access today, for their parents, school admins and the learner.
CREATE OR REPLACE FUNCTION public.learner_access(p_learner_id uuid)
RETURNS TABLE (scope text, subscribed boolean, suspended boolean, suspended_by text[])
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_by text[];
  v_sub boolean;
BEGIN
  IF NOT (public.can_manage_subscription(p_learner_id)
          OR EXISTS (SELECT 1 FROM public.learners l WHERE l.id = p_learner_id AND l.user_id = auth.uid()
                     AND public.is_account_active(auth.uid()))) THEN
    RAISE EXCEPTION 'Learner not found' USING ERRCODE = 'LBR03';
  END IF;
  SELECT coalesce(array_agg(DISTINCT s.source ORDER BY s.source), ARRAY[]::text[]) INTO v_by
  FROM public.learner_suspensions s
  WHERE s.learner_id = p_learner_id AND s.lifted_at IS NULL AND s.starts_at <= now();
  v_sub := public.learner_is_subscribed(p_learner_id);
  RETURN QUERY SELECT CASE WHEN cardinality(v_by) = 0 AND v_sub THEN 'full' ELSE 'none' END, v_sub,
                      cardinality(v_by) > 0, v_by;
END;
$$;
REVOKE ALL ON FUNCTION public.learner_access(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.learner_access(uuid) TO authenticated;

-- The suspension history a parent may see: their own side in full; a school's or
-- the platform's only as "the school" / "the platform" without the reason.
CREATE OR REPLACE FUNCTION public.learner_suspension_history(p_learner_id uuid)
RETURNS TABLE (
  id uuid, source text, mine boolean, reason text, starts_at timestamptz, lifted_at timestamptz,
  lift_note text, open boolean
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.can_manage_subscription(p_learner_id) THEN
    RAISE EXCEPTION 'Learner not found' USING ERRCODE = 'LBR03';
  END IF;
  RETURN QUERY
  SELECT s.id, s.source, s.imposed_by = auth.uid() OR (s.source = 'guardian' AND public.is_verified_parent(p_learner_id)),
         CASE WHEN s.source = 'guardian' THEN s.reason END, s.starts_at, s.lifted_at,
         CASE WHEN s.source = 'guardian' THEN s.lift_note END, s.lifted_at IS NULL
  FROM public.learner_suspensions s
  WHERE s.learner_id = p_learner_id
  ORDER BY s.starts_at DESC
  LIMIT 50;
END;
$$;
REVOKE ALL ON FUNCTION public.learner_suspension_history(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.learner_suspension_history(uuid) TO authenticated;
