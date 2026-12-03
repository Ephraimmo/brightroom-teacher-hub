-- P9-02: An independent subscription for each learner.
--
-- Needs P2-03 .. P3-06 and P9-01 first.
-- Apply through Lovable (see db/pending/README.md). Do not edit drizzle/ by hand.
--
-- A subscription always belongs to exactly ONE learner; the parent is only the
-- payer. Nothing a parent does for one child can touch another child's
-- subscription, and a payment names one subscription and one learner that must
-- match (activate_subscription_period). Every change is written to a billing
-- history (subscription_events) that parents, the school's admins and platform
-- admins can read for the learners they may see.
--
-- Status follows src/domain/subscription-lifecycle.ts:
--   pending_payment -> active (payment verified) | cancelled
--   active -> active (renewal) | expired (period ended) | suspended | cancelled
--   expired -> active (payment verified) | cancelled
--   suspended -> active/expired (resumed) | cancelled
--
-- Taking money arrives with the payment gateway (P9-03/P9-04): until then a
-- new subscription waits as pending_payment. activate_subscription_period() is
-- only for the server (the payment code), never for signed-in users.
--
-- Error codes the app understands:
--   LBRS1  a subscription detail is invalid
--   LBRS2  the learner already has a live subscription on that plan
--   LBRS3  that plan isn't open to this learner (grade, school, switched off)
--   LBRS4  a payment's learner doesn't match its subscription, or its period is invalid
--   LBRS5  the subscription's status doesn't allow that
--   LBR03  not found (or not yours)

-- 1. Tables -----------------------------------------------------------------------------------------
CREATE TABLE public.subscriptions (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  learner_id           uuid NOT NULL REFERENCES public.learners(id) ON DELETE CASCADE,
  plan_id              uuid NOT NULL REFERENCES public.plans(id),
  -- Whose content it unlocks: NULL for platform-wide plans.
  institution_id       uuid REFERENCES public.institutions(id) ON DELETE SET NULL,
  payer_user_id        uuid NOT NULL REFERENCES auth.users(id),
  status               text NOT NULL DEFAULT 'pending_payment'
                       CHECK (status IN ('pending_payment', 'active', 'expired', 'suspended', 'cancelled')),
  current_period_start timestamptz,
  current_period_end   timestamptz,
  auto_renew           boolean NOT NULL DEFAULT false,
  cancelled_at         timestamptz,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  CHECK (current_period_end IS NULL OR current_period_start IS NULL OR current_period_end > current_period_start)
);
-- At most one live subscription per learner per plan.
CREATE UNIQUE INDEX subscriptions_one_live_idx ON public.subscriptions (learner_id, plan_id)
  WHERE status IN ('pending_payment', 'active', 'suspended');
CREATE INDEX subscriptions_learner_idx ON public.subscriptions (learner_id, status);
CREATE INDEX subscriptions_payer_idx ON public.subscriptions (payer_user_id);
CREATE INDEX subscriptions_period_idx ON public.subscriptions (status, current_period_end);

-- The billing history: every change to a subscription, kept for ever.
CREATE TABLE public.subscription_events (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  subscription_id  uuid NOT NULL REFERENCES public.subscriptions(id) ON DELETE CASCADE,
  learner_id       uuid NOT NULL REFERENCES public.learners(id) ON DELETE CASCADE,
  occurred_at      timestamptz NOT NULL DEFAULT now(),
  event            text NOT NULL CHECK (event IN ('started', 'payment_verified', 'expired', 'suspended', 'resumed', 'cancelled')),
  from_status      text,
  to_status        text NOT NULL,
  period_start     timestamptz,
  period_end       timestamptz,
  actor_user_id    uuid,
  note             text
);
CREATE INDEX subscription_events_learner_idx ON public.subscription_events (learner_id, occurred_at DESC);
CREATE INDEX subscription_events_sub_idx ON public.subscription_events (subscription_id, occurred_at);

-- Append-only, like the audit log.
CREATE OR REPLACE FUNCTION public.subscription_events_append_only()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'subscription_events is append-only' USING ERRCODE = '42501';
END;
$$;
CREATE TRIGGER subscription_events_no_update_or_delete
  BEFORE UPDATE OR DELETE ON public.subscription_events
  FOR EACH ROW EXECUTE FUNCTION public.subscription_events_append_only();

ALTER TABLE public.subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscription_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.subscriptions, public.subscription_events FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.subscriptions TO service_role;
GRANT SELECT, INSERT ON public.subscription_events TO service_role;
-- Everything goes through the functions below.

-- 2. Who may act for a learner ------------------------------------------------------------------------------
-- A linked parent, or an admin of a school the learner is enrolled at, or a platform admin.
CREATE OR REPLACE FUNCTION public.can_manage_subscription(p_learner_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_account_active(auth.uid()) AND (
    public.is_linked_parent(p_learner_id)
    OR public.is_platform_admin()
    OR EXISTS (SELECT 1 FROM public.enrolments e
               WHERE e.learner_id = p_learner_id AND e.status = 'active' AND public.is_school_admin(e.institution_id))
  );
$$;
REVOKE ALL ON FUNCTION public.can_manage_subscription(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.log_subscription_event(
  p_sub public.subscriptions, p_event text, p_from text, p_note text DEFAULT NULL
)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  INSERT INTO public.subscription_events
    (subscription_id, learner_id, event, from_status, to_status, period_start, period_end, actor_user_id, note)
  VALUES (p_sub.id, p_sub.learner_id, p_event, p_from, p_sub.status, p_sub.current_period_start,
          p_sub.current_period_end, auth.uid(), p_note);
$$;
REVOKE ALL ON FUNCTION public.log_subscription_event(public.subscriptions, text, text, text) FROM PUBLIC, anon, authenticated;

-- 3. Starting and cancelling ------------------------------------------------------------------------------------
-- Start a subscription for ONE learner on a plan that's open to them. It waits
-- as pending_payment until a payment is verified.
CREATE OR REPLACE FUNCTION public.start_subscription(p_learner_id uuid, p_plan_id uuid)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_plan public.plans%ROWTYPE;
  v_sub public.subscriptions%ROWTYPE;
  v_grade text;
BEGIN
  IF p_learner_id IS NULL OR NOT public.can_manage_subscription(p_learner_id) THEN
    RAISE EXCEPTION 'Learner not found' USING ERRCODE = 'LBR03';
  END IF;
  SELECT * INTO v_plan FROM public.plans WHERE id = p_plan_id;
  SELECT grade_code INTO v_grade FROM public.learners WHERE id = p_learner_id;
  IF NOT FOUND OR NOT v_plan.is_active
     OR (v_plan.grade_codes IS NOT NULL AND NOT v_grade = ANY (v_plan.grade_codes))
     OR (v_plan.institution_id IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM public.enrolments e
          WHERE e.learner_id = p_learner_id AND e.institution_id = v_plan.institution_id AND e.status = 'active'))
  THEN
    RAISE EXCEPTION 'That plan isn''t open to this learner' USING ERRCODE = 'LBRS3';
  END IF;
  IF EXISTS (SELECT 1 FROM public.subscriptions
             WHERE learner_id = p_learner_id AND plan_id = p_plan_id
               AND status IN ('pending_payment', 'active', 'suspended')) THEN
    RAISE EXCEPTION 'Already subscribed' USING ERRCODE = 'LBRS2';
  END IF;
  INSERT INTO public.subscriptions (learner_id, plan_id, institution_id, payer_user_id)
  VALUES (p_learner_id, p_plan_id, v_plan.institution_id, auth.uid())
  RETURNING * INTO v_sub;
  PERFORM public.log_subscription_event(v_sub, 'started', NULL);
  INSERT INTO public.audit_log (actor_user_id, actor_role, action, entity_type, entity_id, after)
  VALUES (auth.uid(), 'self', 'subscription.start', 'subscription', v_sub.id::text,
          jsonb_build_object('learner_id', p_learner_id, 'plan_id', p_plan_id));
  RETURN v_sub.id;
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'Already subscribed' USING ERRCODE = 'LBRS2';
END;
$$;
REVOKE ALL ON FUNCTION public.start_subscription(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_subscription(uuid, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.cancel_subscription(p_subscription_id uuid, p_reason text)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sub public.subscriptions%ROWTYPE;
  v_from text;
  v_reason text;
BEGIN
  SELECT * INTO v_sub FROM public.subscriptions WHERE id = p_subscription_id FOR UPDATE;
  IF NOT FOUND OR NOT public.can_manage_subscription(v_sub.learner_id) THEN
    RAISE EXCEPTION 'Subscription not found' USING ERRCODE = 'LBR03';
  END IF;
  IF v_sub.status = 'cancelled' THEN
    RAISE EXCEPTION 'Already cancelled' USING ERRCODE = 'LBRS5';
  END IF;
  v_reason := public.require_reason(p_reason);
  v_from := v_sub.status;
  UPDATE public.subscriptions SET status = 'cancelled', cancelled_at = now(), auto_renew = false, updated_at = now()
  WHERE id = v_sub.id RETURNING * INTO v_sub;
  PERFORM public.log_subscription_event(v_sub, 'cancelled', v_from, v_reason);
  INSERT INTO public.audit_log (actor_user_id, actor_role, action, entity_type, entity_id, before, reason)
  VALUES (auth.uid(), 'self', 'subscription.cancel', 'subscription', v_sub.id::text,
          jsonb_build_object('status', v_from), v_reason);
END;
$$;
REVOKE ALL ON FUNCTION public.cancel_subscription(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_subscription(uuid, text) TO authenticated;

-- 4. Payments and expiry (server-side only) ---------------------------------------------------------------------
-- Applies a verified payment to the ONE subscription it names. The learner in
-- the payment must be the subscription's learner, so one child's payment can
-- never activate another child. For the payment code (P9-03/P9-04) only.
CREATE OR REPLACE FUNCTION public.activate_subscription_period(
  p_subscription_id uuid, p_learner_id uuid, p_period_start timestamptz, p_period_end timestamptz
)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sub public.subscriptions%ROWTYPE;
  v_from text;
BEGIN
  SELECT * INTO v_sub FROM public.subscriptions WHERE id = p_subscription_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Subscription not found' USING ERRCODE = 'LBR03';
  END IF;
  IF v_sub.learner_id IS DISTINCT FROM p_learner_id THEN
    RAISE EXCEPTION 'The payment''s learner does not match' USING ERRCODE = 'LBRS4';
  END IF;
  IF p_period_start IS NULL OR p_period_end IS NULL OR p_period_end <= p_period_start THEN
    RAISE EXCEPTION 'Invalid period' USING ERRCODE = 'LBRS4';
  END IF;
  IF v_sub.status NOT IN ('pending_payment', 'active', 'expired') THEN
    RAISE EXCEPTION 'That subscription can''t take a payment' USING ERRCODE = 'LBRS5';
  END IF;
  v_from := v_sub.status;
  UPDATE public.subscriptions SET status = 'active', current_period_start = p_period_start,
         current_period_end = p_period_end, updated_at = now()
  WHERE id = v_sub.id RETURNING * INTO v_sub;
  PERFORM public.log_subscription_event(v_sub, 'payment_verified', v_from);
END;
$$;
REVOKE ALL ON FUNCTION public.activate_subscription_period(uuid, uuid, timestamptz, timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.activate_subscription_period(uuid, uuid, timestamptz, timestamptz) TO service_role;

-- For the daily job: active subscriptions whose period has ended become expired.
CREATE OR REPLACE FUNCTION public.expire_lapsed_subscriptions()
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sub public.subscriptions%ROWTYPE;
  v_count integer := 0;
BEGIN
  FOR v_sub IN
    SELECT * FROM public.subscriptions
    WHERE status = 'active' AND current_period_end IS NOT NULL AND current_period_end <= now()
    FOR UPDATE
  LOOP
    UPDATE public.subscriptions SET status = 'expired', updated_at = now() WHERE id = v_sub.id RETURNING * INTO v_sub;
    PERFORM public.log_subscription_event(v_sub, 'expired', 'active');
    v_count := v_count + 1;
  END LOOP;
  RETURN v_count;
END;
$$;
REVOKE ALL ON FUNCTION public.expire_lapsed_subscriptions() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.expire_lapsed_subscriptions() TO service_role;

-- 5. Entitlement checks, server-side -----------------------------------------------------------------------------
-- Has this learner a subscription that's active right now? (Same rule as
-- hasActiveLearnerSubscription in src/domain/learner-subscriptions.ts.)
CREATE OR REPLACE FUNCTION public.learner_is_subscribed(p_learner_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.subscriptions s
    WHERE s.learner_id = p_learner_id AND s.status = 'active'
      AND (s.current_period_start IS NULL OR s.current_period_start <= now())
      AND (s.current_period_end IS NULL OR s.current_period_end > now())
  );
$$;
REVOKE ALL ON FUNCTION public.learner_is_subscribed(uuid) FROM PUBLIC, anon, authenticated;

-- The learner's entitlements: the features of every currently active
-- subscription, combined (any plan granting a feature grants it; AI
-- allowances add up).
CREATE OR REPLACE FUNCTION public.learner_entitlements(p_learner_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'live_lessons', coalesce(bool_or((p.features ->> 'live_lessons')::boolean), false),
    'recordings',   coalesce(bool_or((p.features ->> 'recordings')::boolean), false),
    'assessments',  coalesce(bool_or((p.features ->> 'assessments')::boolean), false),
    'downloads',    coalesce(bool_or((p.features ->> 'downloads')::boolean), false),
    'ai_questions_month', coalesce(sum((p.features ->> 'ai_questions_month')::integer), 0)
  )
  FROM public.subscriptions s
  JOIN public.plans p ON p.id = s.plan_id
  WHERE s.learner_id = p_learner_id AND s.status = 'active'
    AND (s.current_period_start IS NULL OR s.current_period_start <= now())
    AND (s.current_period_end IS NULL OR s.current_period_end > now());
$$;
REVOKE ALL ON FUNCTION public.learner_entitlements(uuid) FROM PUBLIC, anon, authenticated;

-- May the signed-in person's learner use this feature? Server code asks this;
-- screens never decide for themselves. A learner asks about themselves; staff
-- and parents ask about learners they may see.
CREATE OR REPLACE FUNCTION public.learner_has_feature(p_learner_id uuid, p_feature text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_account_active(auth.uid())
     AND (public.can_view_learner(p_learner_id)
          OR EXISTS (SELECT 1 FROM public.learners l WHERE l.id = p_learner_id AND l.user_id = auth.uid()))
     AND p_feature IN ('live_lessons', 'recordings', 'assessments', 'downloads')
     AND coalesce((public.learner_entitlements(p_learner_id) ->> p_feature)::boolean, false);
$$;
REVOKE ALL ON FUNCTION public.learner_has_feature(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.learner_has_feature(uuid, text) TO authenticated;

-- 6. Reading ------------------------------------------------------------------------------------------------------
-- A learner's subscriptions and billing history, for the people who manage it.
CREATE OR REPLACE FUNCTION public.learner_subscriptions(p_learner_id uuid)
RETURNS TABLE (
  id uuid, plan_id uuid, plan_name text, price_cents integer, billing_interval text, duration_days integer,
  status text, current_period_start timestamptz, current_period_end timestamptz, auto_renew boolean,
  payer_is_me boolean, created_at timestamptz, institution_name text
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
  SELECT s.id, p.id, p.name, p.price_cents, p.billing_interval, p.duration_days, s.status, s.current_period_start,
         s.current_period_end, s.auto_renew, s.payer_user_id = auth.uid(), s.created_at, i.name
  FROM public.subscriptions s
  JOIN public.plans p ON p.id = s.plan_id
  LEFT JOIN public.institutions i ON i.id = s.institution_id
  WHERE s.learner_id = p_learner_id
  ORDER BY (s.status IN ('cancelled', 'expired')), s.created_at DESC;
END;
$$;
REVOKE ALL ON FUNCTION public.learner_subscriptions(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.learner_subscriptions(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.subscription_history(p_learner_id uuid)
RETURNS TABLE (
  occurred_at timestamptz, plan_name text, event text, from_status text, to_status text,
  period_start timestamptz, period_end timestamptz, note text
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
  SELECT e.occurred_at, p.name, e.event, e.from_status, e.to_status, e.period_start, e.period_end, e.note
  FROM public.subscription_events e
  JOIN public.subscriptions s ON s.id = e.subscription_id
  JOIN public.plans p ON p.id = s.plan_id
  WHERE e.learner_id = p_learner_id
  ORDER BY e.occurred_at DESC, e.id DESC
  LIMIT 100;
END;
$$;
REVOKE ALL ON FUNCTION public.subscription_history(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.subscription_history(uuid) TO authenticated;
