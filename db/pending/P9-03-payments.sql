-- P9-03 and P9-04: Payments (PayFast, sandbox first), reconciliation and receipts.
--
-- Needs P9-02 (subscriptions) first.
-- Apply through Lovable (see db/pending/README.md). Do not edit drizzle/ by hand.
--
-- One payment pays for ONE learner's subscription for one period. The flow:
--   1. A parent (or school admin) asks to pay: create_subscription_payment()
--      makes a pending payment with the plan's price, which the app sends to
--      PayFast. The payment id goes to PayFast as m_payment_id, and the
--      subscription and learner ids as custom_str1 and custom_str2.
--   2. PayFast calls our server (ITN). The server checks PayFast's signature,
--      asks PayFast to confirm the notice, and calls record_payment_notice()
--      with what PayFast said. That function checks the amount, the
--      subscription and the learner all match OUR payment record, then
--      activates exactly that learner's subscription for the next period.
--      Repeated notices change nothing (idempotent).
--   3. Every payment, and every mismatch, is kept for reconciliation. A paid
--      payment gets a receipt number (LB-yyyy-000123).
--
-- Error codes the app understands:
--   LBRP5  this subscription can't be paid for now
--   LBR03  not found (or not yours)

CREATE SEQUENCE public.receipt_number_seq;

CREATE TABLE public.payments (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subscription_id      uuid NOT NULL REFERENCES public.subscriptions(id) ON DELETE RESTRICT,
  learner_id           uuid NOT NULL REFERENCES public.learners(id) ON DELETE RESTRICT,
  plan_id              uuid NOT NULL REFERENCES public.plans(id),
  institution_id       uuid REFERENCES public.institutions(id) ON DELETE SET NULL,
  payer_user_id        uuid NOT NULL REFERENCES auth.users(id),
  amount_cents         integer NOT NULL CHECK (amount_cents >= 0),
  currency             text NOT NULL DEFAULT 'ZAR' CHECK (currency = 'ZAR'),
  item_name            text NOT NULL,
  provider             text NOT NULL DEFAULT 'payfast',
  status               text NOT NULL DEFAULT 'pending'
                       CHECK (status IN ('pending', 'complete', 'failed', 'cancelled', 'mismatch')),
  provider_payment_id  text,
  provider_fee_cents   integer,
  period_start         timestamptz,
  period_end           timestamptz,
  receipt_number       text UNIQUE,
  created_at           timestamptz NOT NULL DEFAULT now(),
  completed_at         timestamptz,
  updated_at           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX payments_subscription_idx ON public.payments (subscription_id, created_at DESC);
CREATE INDEX payments_payer_idx ON public.payments (payer_user_id, created_at DESC);
CREATE UNIQUE INDEX payments_provider_id_idx ON public.payments (provider, provider_payment_id)
  WHERE provider_payment_id IS NOT NULL;

-- Every notice from the provider, as received (secrets removed), for reconciliation.
CREATE TABLE public.payment_notices (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  payment_id       uuid REFERENCES public.payments(id) ON DELETE SET NULL,
  provider         text NOT NULL,
  provider_status  text,
  amount_cents     integer,
  outcome          text NOT NULL,
  payload          jsonb NOT NULL DEFAULT '{}'::jsonb,
  received_at      timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_notices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.payments, public.payment_notices FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.payments TO authenticated;
GRANT ALL ON public.payments, public.payment_notices TO service_role;
CREATE POLICY "Payers, the learner's parents and admins read payments" ON public.payments
  FOR SELECT TO authenticated
  USING (payer_user_id = auth.uid() OR public.can_manage_subscription(learner_id));

-- The end of a paid period that starts at p_start.
CREATE OR REPLACE FUNCTION public.plan_period_end(p_plan public.plans, p_start timestamptz)
RETURNS timestamptz
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE p_plan.billing_interval
    WHEN 'monthly' THEN p_start + interval '1 month'
    WHEN 'term' THEN p_start + interval '3 months'
    WHEN 'annual' THEN p_start + interval '12 months'
    ELSE p_start + make_interval(days => coalesce(p_plan.duration_days, 30))
  END;
$$;

-- 1. Ask to pay ---------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_subscription_payment(p_subscription_id uuid)
RETURNS TABLE (payment_id uuid, amount_cents integer, item_name text, learner_id uuid, subscription_id uuid)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sub public.subscriptions%ROWTYPE;
  v_plan public.plans%ROWTYPE;
  v_name text;
  v_payment public.payments%ROWTYPE;
BEGIN
  SELECT * INTO v_sub FROM public.subscriptions WHERE id = p_subscription_id FOR UPDATE;
  IF NOT FOUND OR NOT public.can_manage_subscription(v_sub.learner_id) THEN
    RAISE EXCEPTION 'Subscription not found' USING ERRCODE = 'LBR03';
  END IF;
  IF v_sub.status NOT IN ('pending_payment', 'active', 'expired') THEN
    RAISE EXCEPTION 'This subscription can''t be paid for now' USING ERRCODE = 'LBRP5';
  END IF;
  SELECT * INTO v_plan FROM public.plans WHERE id = v_sub.plan_id;
  IF v_plan.price_cents < 500 THEN
    -- PayFast's minimum is R5; free plans don't go through payment.
    RAISE EXCEPTION 'This plan has no payment' USING ERRCODE = 'LBRP5';
  END IF;
  SELECT coalesce(nullif(btrim(l.preferred_name), ''), l.first_name) INTO v_name
  FROM public.learners l WHERE l.id = v_sub.learner_id;

  -- Reuse a recent unpaid attempt for the same subscription.
  SELECT * INTO v_payment FROM public.payments p
  WHERE p.subscription_id = v_sub.id AND p.status = 'pending' AND p.created_at > now() - interval '1 hour'
    AND p.amount_cents = v_plan.price_cents
  ORDER BY p.created_at DESC LIMIT 1;
  IF NOT FOUND THEN
    INSERT INTO public.payments (subscription_id, learner_id, plan_id, institution_id, payer_user_id,
                                 amount_cents, item_name)
    VALUES (v_sub.id, v_sub.learner_id, v_plan.id, v_sub.institution_id, auth.uid(), v_plan.price_cents,
            left(v_plan.name || ' for ' || v_name, 100))
    RETURNING * INTO v_payment;
  END IF;
  RETURN QUERY SELECT v_payment.id, v_payment.amount_cents, v_payment.item_name, v_payment.learner_id,
                      v_payment.subscription_id;
END;
$$;
REVOKE ALL ON FUNCTION public.create_subscription_payment(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_subscription_payment(uuid) TO authenticated;

-- 2. A verified notice from the provider (server only) ------------------------------------------
-- p_status: the provider's status mapped to 'complete', 'failed' or 'cancelled'.
-- Returns the outcome: 'activated', 'already_done', 'mismatch', 'failed', 'cancelled', 'unknown_payment'.
CREATE OR REPLACE FUNCTION public.record_payment_notice(
  p_provider text, p_payment_id uuid, p_provider_payment_id text, p_status text,
  p_amount_cents integer, p_fee_cents integer, p_subscription_id uuid, p_learner_id uuid, p_payload jsonb
)
RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_pay public.payments%ROWTYPE;
  v_sub public.subscriptions%ROWTYPE;
  v_plan public.plans%ROWTYPE;
  v_start timestamptz;
  v_end timestamptz;
  v_outcome text;
BEGIN
  SELECT * INTO v_pay FROM public.payments WHERE id = p_payment_id FOR UPDATE;
  IF NOT FOUND THEN
    v_outcome := 'unknown_payment';
  ELSIF v_pay.status = 'complete' THEN
    v_outcome := 'already_done';
  ELSIF p_status <> 'complete' THEN
    v_outcome := CASE WHEN p_status = 'cancelled' THEN 'cancelled' ELSE 'failed' END;
    UPDATE public.payments SET status = v_outcome, provider_payment_id = coalesce(p_provider_payment_id, provider_payment_id),
           updated_at = now() WHERE id = v_pay.id AND status = 'pending';
  ELSIF p_amount_cents IS DISTINCT FROM v_pay.amount_cents
     OR p_subscription_id IS DISTINCT FROM v_pay.subscription_id
     OR p_learner_id IS DISTINCT FROM v_pay.learner_id THEN
    -- Never activate anything on a notice that doesn't match our record.
    v_outcome := 'mismatch';
    UPDATE public.payments SET status = 'mismatch', provider_payment_id = p_provider_payment_id, updated_at = now()
    WHERE id = v_pay.id;
  ELSE
    SELECT * INTO v_sub FROM public.subscriptions WHERE id = v_pay.subscription_id FOR UPDATE;
    SELECT * INTO v_plan FROM public.plans WHERE id = v_pay.plan_id;
    -- A renewal paid early starts when the current period ends.
    v_start := CASE WHEN v_sub.status = 'active' AND v_sub.current_period_end > now()
                    THEN v_sub.current_period_end ELSE now() END;
    v_end := public.plan_period_end(v_plan, v_start);
    UPDATE public.payments
    SET status = 'complete', provider_payment_id = p_provider_payment_id, provider_fee_cents = p_fee_cents,
        period_start = v_start, period_end = v_end, completed_at = now(), updated_at = now(),
        receipt_number = 'LB-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('public.receipt_number_seq')::text, 6, '0')
    WHERE id = v_pay.id;
    IF v_sub.status = 'active' AND v_sub.current_period_end > now() THEN
      PERFORM public.activate_subscription_period(v_sub.id, v_pay.learner_id, v_sub.current_period_start, v_end);
    ELSE
      PERFORM public.activate_subscription_period(v_sub.id, v_pay.learner_id, v_start, v_end);
    END IF;
    v_outcome := 'activated';
    -- Tell the payer (P4-07); the email copy follows their settings (P4-08).
    PERFORM public.notify_user(v_pay.payer_user_id, 'family', 'Payment received',
      'Thank you. ' || v_pay.item_name || ' is paid until ' || to_char(v_end AT TIME ZONE 'Africa/Johannesburg', 'DD Mon YYYY') || '.',
      '/family/payments', 'payment', v_pay.id::text, v_pay.institution_id, NULL);
  END IF;

  INSERT INTO public.payment_notices (payment_id, provider, provider_status, amount_cents, outcome, payload)
  VALUES (CASE WHEN v_pay.id IS NULL THEN NULL ELSE v_pay.id END, p_provider, p_status, p_amount_cents, v_outcome,
          coalesce(p_payload, '{}'::jsonb) - 'signature' - 'passphrase');
  RETURN v_outcome;
END;
$$;
REVOKE ALL ON FUNCTION public.record_payment_notice(text, uuid, text, text, integer, integer, uuid, uuid, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_payment_notice(text, uuid, text, text, integer, integer, uuid, uuid, jsonb)
  TO service_role;

-- 3. What the app shows ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.my_payments()
RETURNS TABLE (
  id uuid, subscription_id uuid, learner_id uuid, learner_name text, item_name text, amount_cents integer,
  status text, receipt_number text, period_start timestamptz, period_end timestamptz,
  created_at timestamptz, completed_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p.id, p.subscription_id, p.learner_id,
         coalesce(nullif(btrim(l.preferred_name), ''), l.first_name) || ' ' || l.last_name,
         p.item_name, p.amount_cents, p.status, p.receipt_number, p.period_start, p.period_end,
         p.created_at, p.completed_at
  FROM public.payments p
  JOIN public.learners l ON l.id = p.learner_id
  WHERE public.is_account_active(auth.uid())
    AND (p.payer_user_id = auth.uid() OR public.is_linked_parent(p.learner_id))
    -- Unfinished attempts disappear after an hour.
    AND (p.status <> 'pending' OR p.created_at > now() - interval '1 hour')
  ORDER BY p.created_at DESC
  LIMIT 200;
$$;
REVOKE ALL ON FUNCTION public.my_payments() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_payments() TO authenticated;

-- Reconciliation for platform admins: payments by status, with anything odd first.
CREATE OR REPLACE FUNCTION public.admin_payment_reconciliation(p_from date, p_to date)
RETURNS TABLE (
  id uuid, created_at timestamptz, status text, amount_cents integer, provider_fee_cents integer,
  provider_payment_id text, receipt_number text, item_name text, notices integer, last_outcome text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.require_platform_admin();
  RETURN QUERY
  SELECT p.id, p.created_at, p.status, p.amount_cents, p.provider_fee_cents, p.provider_payment_id,
         p.receipt_number, p.item_name,
         (SELECT count(*)::integer FROM public.payment_notices n WHERE n.payment_id = p.id),
         (SELECT n.outcome FROM public.payment_notices n WHERE n.payment_id = p.id ORDER BY n.id DESC LIMIT 1)
  FROM public.payments p
  WHERE p.created_at >= coalesce(p_from, current_date - 30)
    AND p.created_at < coalesce(p_to, current_date) + 1
  ORDER BY (p.status = 'mismatch') DESC, p.created_at DESC
  LIMIT 1000;
END;
$$;
REVOKE ALL ON FUNCTION public.admin_payment_reconciliation(date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_payment_reconciliation(date, date) TO authenticated;
