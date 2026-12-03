-- P4-08: Email, SMS and WhatsApp delivery for notifications.
--
-- Needs P4-07 (notifications) first; apply after the last P5 file.
-- Apply through Lovable (see db/pending/README.md). Do not edit drizzle/ by hand.
--
-- notify_user() (P4-07) already queues an email / sms / whatsapp delivery when
-- the person wants that channel and has allowed it. A scheduled job on the
-- server (POST /api/cron/notifications, authenticated with LOVABLE_CRON_SECRET)
-- now sends them through Resend (email) and Clickatell (SMS and WhatsApp):
--
--   claim_notification_deliveries()  takes a batch of due deliveries, marks them
--     'sending', and re-checks the person's preferences, contact choices and
--     account status at send time (anything switched off since is skipped);
--   record_notification_delivery()   stores the outcome. Temporary failures are
--     retried with growing waits (1, 4, 16, 64 minutes); after 5 tries, or for a
--     permanent failure, the delivery is 'failed'. Nothing is ever sent twice
--     on purpose: a delivery stuck in 'sending' for 15 minutes is retried.
--   mark_delivery_from_provider()    the provider's later report (delivered,
--     bounced, complained) from a signed webhook.
--
-- All three are for the service role only (server code), never for users.

ALTER TABLE public.notification_deliveries DROP CONSTRAINT notification_deliveries_status_check;
ALTER TABLE public.notification_deliveries ADD CONSTRAINT notification_deliveries_status_check
  CHECK (status IN ('delivered', 'queued', 'sending', 'sent', 'failed', 'skipped'));
ALTER TABLE public.notification_deliveries
  ADD COLUMN next_attempt_at     timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN provider            text,
  ADD COLUMN provider_message_id text,
  ADD COLUMN sent_at             timestamptz,
  ADD COLUMN delivered_at        timestamptz;
CREATE INDEX notification_deliveries_due_idx ON public.notification_deliveries (next_attempt_at)
  WHERE status IN ('queued', 'sending');
CREATE INDEX notification_deliveries_provider_idx ON public.notification_deliveries (provider, provider_message_id);

CREATE OR REPLACE FUNCTION public.claim_notification_deliveries(p_limit integer DEFAULT 50)
RETURNS TABLE (
  delivery_id uuid, channel text, attempts integer,
  user_id uuid, email text, phone text, language text, full_name text,
  category text, title text, body text, link_path text
)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- A batch that crashed mid-send is picked up again.
  UPDATE public.notification_deliveries
  SET status = 'queued', updated_at = now()
  WHERE status = 'sending' AND updated_at < now() - interval '15 minutes';

  -- Anything the person switched off since it was queued is skipped, not sent.
  UPDATE public.notification_deliveries d
  SET status = 'skipped', updated_at = now(),
      reason = CASE
        WHEN NOT public.is_account_active(n.user_id) THEN 'account_inactive'
        WHEN coalesce(pref.enabled, d.channel = 'email' AND c.default_email) = false THEN 'preference_off'
        ELSE 'contact_off' END
  FROM public.notifications n
  JOIN public.notification_categories c ON c.code = n.category
  LEFT JOIN public.profiles p ON p.id = n.user_id
  LEFT JOIN public.notification_preferences pref
    ON pref.user_id = n.user_id AND pref.category = n.category AND pref.channel = d.channel
  WHERE d.notification_id = n.id AND d.status = 'queued' AND d.next_attempt_at <= now()
    AND (
      NOT public.is_account_active(n.user_id)
      OR coalesce(pref.enabled, d.channel = 'email' AND c.default_email) = false
      OR (d.channel = 'email' AND NOT coalesce(p.contact_email, true))
      OR (d.channel = 'sms' AND (NOT coalesce(p.contact_sms, false) OR p.phone IS NULL))
      OR (d.channel = 'whatsapp' AND (NOT coalesce(p.contact_whatsapp, false) OR p.phone IS NULL))
    );

  RETURN QUERY
  WITH due AS (
    SELECT d.id FROM public.notification_deliveries d
    WHERE d.status = 'queued' AND d.next_attempt_at <= now()
      AND d.channel IN ('email', 'sms', 'whatsapp')
    ORDER BY d.next_attempt_at
    LIMIT greatest(1, least(coalesce(p_limit, 50), 200))
    FOR UPDATE SKIP LOCKED
  ),
  claimed AS (
    UPDATE public.notification_deliveries d
    SET status = 'sending', attempts = d.attempts + 1, updated_at = now()
    FROM due WHERE d.id = due.id
    RETURNING d.id, d.channel, d.attempts, d.notification_id
  )
  SELECT cl.id, cl.channel, cl.attempts, n.user_id, u.email::text, p.phone,
         coalesce(p.preferred_language, 'en'), nullif(btrim(p.full_name), ''),
         n.category, n.title, n.body, n.link_path
  FROM claimed cl
  JOIN public.notifications n ON n.id = cl.notification_id
  JOIN auth.users u ON u.id = n.user_id
  LEFT JOIN public.profiles p ON p.id = n.user_id;
END;
$$;
REVOKE ALL ON FUNCTION public.claim_notification_deliveries(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_notification_deliveries(integer) TO service_role;

-- p_outcome: 'sent', 'retry' (temporary problem) or 'failed' (permanent), or 'skipped'.
CREATE OR REPLACE FUNCTION public.record_notification_delivery(
  p_delivery_id uuid, p_outcome text, p_provider text, p_message_id text, p_reason text
)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_attempts integer;
BEGIN
  SELECT attempts INTO v_attempts FROM public.notification_deliveries
  WHERE id = p_delivery_id AND status = 'sending' FOR UPDATE;
  IF NOT FOUND THEN
    RETURN;  -- already handled
  END IF;
  UPDATE public.notification_deliveries
  SET status = CASE
        WHEN p_outcome = 'sent' THEN 'sent'
        WHEN p_outcome = 'skipped' THEN 'skipped'
        WHEN p_outcome = 'retry' AND v_attempts < 5 THEN 'queued'
        ELSE 'failed' END,
      next_attempt_at = CASE WHEN p_outcome = 'retry' AND v_attempts < 5
                             THEN now() + make_interval(mins => power(4, v_attempts - 1)::integer)
                             ELSE next_attempt_at END,
      provider = coalesce(p_provider, provider),
      provider_message_id = coalesce(p_message_id, provider_message_id),
      sent_at = CASE WHEN p_outcome = 'sent' THEN now() ELSE sent_at END,
      reason = left(p_reason, 300),
      updated_at = now()
  WHERE id = p_delivery_id;
END;
$$;
REVOKE ALL ON FUNCTION public.record_notification_delivery(uuid, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_notification_delivery(uuid, text, text, text, text) TO service_role;

-- p_event: 'delivered', 'bounced' or 'complained'.
CREATE OR REPLACE FUNCTION public.mark_delivery_from_provider(p_provider text, p_message_id text, p_event text)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user uuid;
  v_channel text;
BEGIN
  UPDATE public.notification_deliveries d
  SET status = CASE WHEN p_event = 'delivered' THEN 'delivered' ELSE 'failed' END,
      delivered_at = CASE WHEN p_event = 'delivered' THEN now() ELSE d.delivered_at END,
      reason = CASE WHEN p_event = 'delivered' THEN d.reason ELSE p_event END,
      updated_at = now()
  FROM public.notifications n
  WHERE d.provider = p_provider AND d.provider_message_id = p_message_id
    AND d.status IN ('sent', 'delivered') AND n.id = d.notification_id
  RETURNING n.user_id, d.channel INTO v_user, v_channel;
  -- A complaint (marked as spam) stops email to that person until they turn it back on.
  IF p_event = 'complained' AND v_user IS NOT NULL AND v_channel = 'email' THEN
    UPDATE public.profiles SET contact_email = false WHERE id = v_user;
  END IF;
  RETURN v_user IS NOT NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.mark_delivery_from_provider(text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_delivery_from_provider(text, text, text) TO service_role;

-- Platform admins: how deliveries went over the last 7 days, by channel.
CREATE OR REPLACE FUNCTION public.admin_delivery_summary()
RETURNS TABLE (channel text, status text, count integer)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.require_platform_admin();
  RETURN QUERY
  SELECT d.channel, d.status, count(*)::integer
  FROM public.notification_deliveries d
  WHERE d.created_at >= now() - interval '7 days' AND d.channel <> 'in_app'
  GROUP BY d.channel, d.status
  ORDER BY d.channel, d.status;
END;
$$;
REVOKE ALL ON FUNCTION public.admin_delivery_summary() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_delivery_summary() TO authenticated;
