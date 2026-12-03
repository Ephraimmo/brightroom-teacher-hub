-- P9-01: Subscription plans and entitlements.
--
-- Needs P2-03 .. P3-05 first (it uses is_school_admin(), grade_levels, learners,
-- audit_log and require_platform_admin()).
-- Apply through Lovable (see db/pending/README.md). Do not edit drizzle/ by hand.
--
-- Platform admins configure the platform's plans (institution_id NULL). A
-- school's admins configure that school's own packages. A plan has a billing
-- interval (monthly, per term, annual or custom days), a price in cents (ZAR),
-- the grades it covers (none listed = all grades) and its entitlements: which
-- features a learner on the plan gets. Entitlements are validated here, in the
-- database, against a fixed list of known features; the per-learner check
-- (learner_has_feature) arrives with the subscriptions in P9-02.
--
-- Plans are never deleted. Switching one off hides it from new sign-ups and
-- keeps everything already bought on it.
--
-- Known entitlements (features jsonb):
--   live_lessons        boolean   join live online lessons
--   recordings          boolean   watch lesson recordings
--   assessments         boolean   take tests and exams online
--   downloads           boolean   download resources for offline use
--   ai_questions_month  integer   AI study help allowance per month (0 = none)
--
-- Error codes the app understands:
--   LBRB1  a plan detail is invalid (HINT names the field)
--   LBRB2  a plan with this name already exists in this scope
--   LBR03  not found (or not yours to manage)

-- 1. Table ---------------------------------------------------------------------------------------
CREATE TABLE public.plans (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- NULL: a platform plan. Set: that school's own package.
  institution_id  uuid REFERENCES public.institutions(id) ON DELETE CASCADE,
  name            text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 80),
  description     text CHECK (description IS NULL OR char_length(description) <= 300),
  billing_interval text NOT NULL CHECK (billing_interval IN ('monthly', 'term', 'annual', 'custom')),
  -- Only for 'custom': how many days one payment covers.
  duration_days   integer CHECK (duration_days IS NULL OR duration_days BETWEEN 1 AND 731),
  price_cents     integer NOT NULL CHECK (price_cents BETWEEN 0 AND 10000000),
  currency        text NOT NULL DEFAULT 'ZAR' CHECK (currency = 'ZAR'),
  -- NULL: every grade.
  grade_codes     text[],
  features        jsonb NOT NULL DEFAULT '{}'::jsonb,
  is_active       boolean NOT NULL DEFAULT true,
  created_by      uuid,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CHECK ((billing_interval = 'custom') = (duration_days IS NOT NULL)),
  CHECK (jsonb_typeof(features) = 'object')
);
CREATE UNIQUE INDEX plans_name_scope_idx
  ON public.plans (coalesce(institution_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(btrim(name)));
CREATE INDEX plans_school_idx ON public.plans (institution_id) WHERE institution_id IS NOT NULL;

ALTER TABLE public.plans ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.plans FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.plans TO authenticated;
GRANT ALL ON public.plans TO service_role;

-- Active platform plans are public to signed-in people (parents choose from them);
-- a school's packages show to its admins here and to its learners' parents via
-- plans_for_learner(). Inactive plans only to whoever manages them.
CREATE POLICY "Plans visible to those who manage them, and active platform plans" ON public.plans
  FOR SELECT TO authenticated
  USING (
    public.is_platform_admin()
    OR (institution_id IS NULL AND is_active)
    OR (institution_id IS NOT NULL AND public.is_school_admin(institution_id))
  );

-- 2. Entitlement checks -------------------------------------------------------------------------------
-- Is this a valid features object? Known keys only, the right type for each.
CREATE OR REPLACE FUNCTION public.valid_plan_features(p_features jsonb)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_key text;
BEGIN
  IF p_features IS NULL OR jsonb_typeof(p_features) <> 'object' THEN RETURN false; END IF;
  FOR v_key IN SELECT jsonb_object_keys(p_features) LOOP
    IF v_key IN ('live_lessons', 'recordings', 'assessments', 'downloads') THEN
      IF jsonb_typeof(p_features -> v_key) <> 'boolean' THEN RETURN false; END IF;
    ELSIF v_key = 'ai_questions_month' THEN
      IF jsonb_typeof(p_features -> v_key) <> 'number'
         OR (p_features ->> v_key) !~ '^[0-9]{1,5}$' THEN RETURN false; END IF;
    ELSE
      RETURN false;
    END IF;
  END LOOP;
  RETURN true;
END;
$$;

-- 3. Saving plans ---------------------------------------------------------------------------------------
-- p_institution_id NULL: platform plan (platform admins). Otherwise that
-- school's package (its admins, or a platform admin). p_plan_id NULL: new.
CREATE OR REPLACE FUNCTION public.save_plan(
  p_institution_id uuid,
  p_plan_id uuid,
  p_name text,
  p_description text,
  p_billing_interval text,
  p_duration_days integer,
  p_price_cents integer,
  p_grade_codes text[],
  p_features jsonb,
  p_is_active boolean
)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor text;
  v_name text := btrim(coalesce(p_name, ''));
  v_desc text := nullif(btrim(coalesce(p_description, '')), '');
  v_grades text[] := CASE WHEN p_grade_codes IS NULL OR cardinality(p_grade_codes) = 0 THEN NULL
                          ELSE ARRAY(SELECT DISTINCT unnest(p_grade_codes) ORDER BY 1) END;
  v_before public.plans%ROWTYPE;
  v_id uuid;
BEGIN
  IF p_institution_id IS NULL THEN
    PERFORM public.require_platform_admin();
    v_actor := 'platform_admin';
  ELSE
    v_actor := public.require_school_admin(p_institution_id);
  END IF;
  IF p_plan_id IS NOT NULL THEN
    SELECT * INTO v_before FROM public.plans
    WHERE id = p_plan_id AND institution_id IS NOT DISTINCT FROM p_institution_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Plan not found' USING ERRCODE = 'LBR03';
    END IF;
  END IF;
  IF char_length(v_name) NOT BETWEEN 2 AND 80 THEN
    RAISE EXCEPTION 'Invalid name' USING ERRCODE = 'LBRB1', HINT = 'name';
  END IF;
  IF v_desc IS NOT NULL AND char_length(v_desc) > 300 THEN
    RAISE EXCEPTION 'Description too long' USING ERRCODE = 'LBRB1', HINT = 'description';
  END IF;
  IF p_billing_interval IS NULL OR p_billing_interval NOT IN ('monthly', 'term', 'annual', 'custom') THEN
    RAISE EXCEPTION 'Invalid interval' USING ERRCODE = 'LBRB1', HINT = 'interval';
  END IF;
  IF (p_billing_interval = 'custom') <> (p_duration_days IS NOT NULL)
     OR (p_duration_days IS NOT NULL AND p_duration_days NOT BETWEEN 1 AND 731) THEN
    RAISE EXCEPTION 'Invalid duration' USING ERRCODE = 'LBRB1', HINT = 'duration';
  END IF;
  IF p_price_cents IS NULL OR p_price_cents NOT BETWEEN 0 AND 10000000 THEN
    RAISE EXCEPTION 'Invalid price' USING ERRCODE = 'LBRB1', HINT = 'price';
  END IF;
  IF v_grades IS NOT NULL AND EXISTS (
    SELECT 1 FROM unnest(v_grades) g WHERE NOT EXISTS (SELECT 1 FROM public.grade_levels WHERE code = g)
  ) THEN
    RAISE EXCEPTION 'Unknown grade' USING ERRCODE = 'LBRB1', HINT = 'grades';
  END IF;
  IF NOT public.valid_plan_features(coalesce(p_features, '{}'::jsonb)) THEN
    RAISE EXCEPTION 'Invalid entitlements' USING ERRCODE = 'LBRB1', HINT = 'features';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.plans
    WHERE institution_id IS NOT DISTINCT FROM p_institution_id AND lower(btrim(name)) = lower(v_name)
      AND id IS DISTINCT FROM p_plan_id
  ) THEN
    RAISE EXCEPTION 'A plan with this name exists' USING ERRCODE = 'LBRB2', HINT = 'name';
  END IF;

  IF p_plan_id IS NULL THEN
    INSERT INTO public.plans (institution_id, name, description, billing_interval, duration_days, price_cents,
                              grade_codes, features, is_active, created_by)
    VALUES (p_institution_id, v_name, v_desc, p_billing_interval, p_duration_days, p_price_cents, v_grades,
            coalesce(p_features, '{}'::jsonb), coalesce(p_is_active, true), auth.uid())
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.plans SET name = v_name, description = v_desc, billing_interval = p_billing_interval,
      duration_days = p_duration_days, price_cents = p_price_cents, grade_codes = v_grades,
      features = coalesce(p_features, '{}'::jsonb), is_active = coalesce(p_is_active, true), updated_at = now()
    WHERE id = p_plan_id
    RETURNING id INTO v_id;
  END IF;

  INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id, before, after)
  VALUES (auth.uid(), v_actor, p_institution_id,
          CASE WHEN p_plan_id IS NULL THEN 'plan.create' ELSE 'plan.update' END, 'plan', v_id::text,
          CASE WHEN p_plan_id IS NULL THEN NULL ELSE jsonb_build_object(
            'name', v_before.name, 'price_cents', v_before.price_cents, 'interval', v_before.billing_interval,
            'grades', v_before.grade_codes, 'features', v_before.features, 'is_active', v_before.is_active) END,
          jsonb_build_object('name', v_name, 'price_cents', p_price_cents, 'interval', p_billing_interval,
            'grades', v_grades, 'features', coalesce(p_features, '{}'::jsonb), 'is_active', coalesce(p_is_active, true)));
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.save_plan(uuid, uuid, text, text, text, integer, integer, text[], jsonb, boolean)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_plan(uuid, uuid, text, text, text, integer, integer, text[], jsonb, boolean)
  TO authenticated;

-- 4. Reading --------------------------------------------------------------------------------------------------
-- Plans for a management screen: platform admins see the platform plans (NULL),
-- a school's admins see the platform's active plans and their own packages.
CREATE OR REPLACE FUNCTION public.list_plans(p_institution_id uuid)
RETURNS TABLE (
  id uuid, institution_id uuid, name text, description text, billing_interval text, duration_days integer,
  price_cents integer, currency text, grade_codes text[], features jsonb, is_active boolean
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_institution_id IS NULL THEN
    PERFORM public.require_platform_admin();
  ELSE
    PERFORM public.require_school_admin(p_institution_id);
  END IF;
  RETURN QUERY
  SELECT p.id, p.institution_id, p.name, p.description, p.billing_interval, p.duration_days, p.price_cents,
         p.currency, p.grade_codes, p.features, p.is_active
  FROM public.plans p
  WHERE p.institution_id IS NOT DISTINCT FROM p_institution_id
     OR (p_institution_id IS NOT NULL AND p.institution_id IS NULL AND p.is_active)
  ORDER BY (p.institution_id IS NULL) DESC, NOT p.is_active, p.price_cents, p.name;
END;
$$;
REVOKE ALL ON FUNCTION public.list_plans(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_plans(uuid) TO authenticated;

-- The plans a learner can be signed up for: active platform plans, and the
-- school's packages where they're enrolled, that cover the learner's grade.
-- For the learner's linked parents and the school's admins (used by P9-02).
CREATE OR REPLACE FUNCTION public.plans_for_learner(p_learner_id uuid)
RETURNS TABLE (
  id uuid, institution_id uuid, institution_name text, name text, description text, billing_interval text,
  duration_days integer, price_cents integer, currency text, features jsonb
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_grade text;
BEGIN
  IF NOT (public.is_linked_parent(p_learner_id) OR public.can_view_learner(p_learner_id)) THEN
    RAISE EXCEPTION 'Learner not found' USING ERRCODE = 'LBR03';
  END IF;
  SELECT grade_code INTO v_grade FROM public.learners WHERE learners.id = p_learner_id;
  RETURN QUERY
  SELECT p.id, p.institution_id, i.name, p.name, p.description, p.billing_interval, p.duration_days,
         p.price_cents, p.currency, p.features
  FROM public.plans p
  LEFT JOIN public.institutions i ON i.id = p.institution_id
  WHERE p.is_active
    AND (p.grade_codes IS NULL OR v_grade = ANY (p.grade_codes))
    AND (p.institution_id IS NULL OR EXISTS (
          SELECT 1 FROM public.enrolments e
          WHERE e.learner_id = p_learner_id AND e.institution_id = p.institution_id AND e.status = 'active'))
  ORDER BY (p.institution_id IS NULL) DESC, p.price_cents, p.name;
END;
$$;
REVOKE ALL ON FUNCTION public.plans_for_learner(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.plans_for_learner(uuid) TO authenticated;

-- Seed the platform's starting plans (platform admins can change them).
INSERT INTO public.plans (name, description, billing_interval, price_cents, features) VALUES
  ('Monthly', 'Pay month by month. Cancel any time.', 'monthly', 29900,
   '{"live_lessons": true, "recordings": true, "assessments": true, "downloads": true, "ai_questions_month": 100}'),
  ('Term', 'One payment for a school term (about three months).', 'term', 79900,
   '{"live_lessons": true, "recordings": true, "assessments": true, "downloads": true, "ai_questions_month": 150}'),
  ('Annual', 'One payment for the whole school year.', 'annual', 249000,
   '{"live_lessons": true, "recordings": true, "assessments": true, "downloads": true, "ai_questions_month": 200}');
