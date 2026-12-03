-- P9-05: Renewals and payment reminders.
--
-- Needs P9-03 (payments) and P4-07/P4-08 (notifications) first.
-- Apply through Lovable (see db/pending/README.md). Do not edit drizzle/ by hand.
--
-- A daily job (POST /api/cron/billing, LOVABLE_CRON_SECRET) calls
-- run_billing_day() with the service role. It:
--   1. expires subscriptions whose paid period has ended (P9-02);
--   2. reminds the payer 7 days and 1 day before a period ends, on the day it
--      expired, and 3 days after a subscription was started but not paid.
-- Each reminder is sent once per subscription and period (subscription_reminders),
-- through notify_user(), so the person's notification and channel choices apply.
-- No card is charged automatically: PayFast once-off payments are renewed by
-- the parent with "Renew" (recurring billing would need PayFast subscriptions
-- and the owner's go-ahead).

CREATE TABLE public.subscription_reminders (
  subscription_id  uuid NOT NULL REFERENCES public.subscriptions(id) ON DELETE CASCADE,
  kind             text NOT NULL CHECK (kind IN ('ends_7d', 'ends_1d', 'expired', 'unpaid_3d')),
  period_end       timestamptz NOT NULL DEFAULT 'epoch',
  sent_at          timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (subscription_id, kind, period_end)
);
ALTER TABLE public.subscription_reminders ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.subscription_reminders FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.subscription_reminders TO service_role;

CREATE OR REPLACE FUNCTION public.run_billing_day()
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_expired integer;
  v_sent integer := 0;
  r record;
  v_kind text;
  v_title text;
  v_body text;
  v_name text;
BEGIN
  v_expired := public.expire_lapsed_subscriptions();

  FOR r IN
    SELECT s.*, pl.name AS plan_name, l.first_name, l.preferred_name
    FROM public.subscriptions s
    JOIN public.plans pl ON pl.id = s.plan_id
    JOIN public.learners l ON l.id = s.learner_id
    WHERE (s.status = 'active' AND s.current_period_end BETWEEN now() AND now() + interval '7 days')
       OR (s.status = 'expired' AND s.current_period_end > now() - interval '2 days')
       OR (s.status = 'pending_payment' AND s.created_at < now() - interval '3 days'
           AND s.created_at > now() - interval '30 days')
  LOOP
    v_kind := CASE
      WHEN r.status = 'expired' THEN 'expired'
      WHEN r.status = 'pending_payment' THEN 'unpaid_3d'
      WHEN r.current_period_end <= now() + interval '1 day' THEN 'ends_1d'
      ELSE 'ends_7d' END;
    v_name := coalesce(nullif(btrim(r.preferred_name), ''), r.first_name);
    INSERT INTO public.subscription_reminders (subscription_id, kind, period_end)
    VALUES (r.id, v_kind, coalesce(r.current_period_end, 'epoch'))
    ON CONFLICT DO NOTHING;
    IF NOT FOUND THEN
      CONTINUE;  -- already reminded for this period
    END IF;
    v_title := CASE v_kind
      WHEN 'expired' THEN v_name || '''s ' || r.plan_name || ' has ended'
      WHEN 'unpaid_3d' THEN v_name || '''s ' || r.plan_name || ' is waiting for payment'
      ELSE v_name || '''s ' || r.plan_name || ' ends soon' END;
    v_body := CASE v_kind
      WHEN 'expired' THEN 'Renew it to keep ' || v_name || '''s access.'
      WHEN 'unpaid_3d' THEN 'Pay to switch it on for ' || v_name || '.'
      ELSE 'It ends on ' || to_char(r.current_period_end AT TIME ZONE 'Africa/Johannesburg', 'DD Mon YYYY')
           || '. Renew to keep ' || v_name || '''s access.' END;
    PERFORM public.notify_user(r.payer_user_id, 'family', v_title, v_body, '/family/payments',
                               'subscription', r.id::text, r.institution_id, NULL);
    v_sent := v_sent + 1;
  END LOOP;

  RETURN jsonb_build_object('expired', v_expired, 'reminders', v_sent);
END;
$$;
REVOKE ALL ON FUNCTION public.run_billing_day() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.run_billing_day() TO service_role;
