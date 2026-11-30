-- P4-07: In-app notification centre.
--
-- Needs P2-03 .. P3-09 first (it only adds tables, functions and triggers, so it
-- can follow the P3-10 .. P4-02 files whatever they change).
-- Apply through Lovable (see db/pending/README.md). Do not edit drizzle/ by hand.
-- Tested against Postgres (PGlite) by src/test/db-notifications.test.ts.
--
-- What it does:
--   * notifications: one row per person per event, with read / archived state,
--     a category, an optional in-app link, and the record it's about.
--   * notification_preferences: per category and channel (in-app, email, SMS,
--     WhatsApp). External channels also need the person's contact choice from
--     My profile (P2-04).
--   * notification_deliveries: what happened on each channel. In-app is
--     'delivered' at once; email / SMS / WhatsApp are 'queued' for the senders
--     in P4-08, or 'skipped' with the reason. Nothing is sent outside the app yet.
--   * notification_broadcasts: notices that school admins send to roles at
--     their school, and platform admins send to roles across the platform.
--   * Triggers on existing records: a new role, a school invitation, a parent
--     record for your email, a child linked to you, a learner placed in a class.
--     A failed notification never blocks the change that caused it.
--
-- Who sees what: people read only their own notifications, and a notice sent
-- to a role stays visible only while they still hold that role (at that
-- school). Nobody can insert notifications directly.
--
-- Error codes the app understands:
--   LBRN1  a notice detail is invalid (HINT: title, body, link or audience)
--   LBRN2  too many notices sent in the last hour (limit 10 per sender)
--   LBRN3  this kind of notification can't be switched off in the app
--   LBRN4  unknown category or channel
--   42501  not allowed

-- 1. Categories -------------------------------------------------------------------------------
-- A lookup table rather than an enum, so later tasks can add kinds with an INSERT.
CREATE TABLE public.notification_categories (
  code           text PRIMARY KEY CHECK (code ~ '^[a-z_]{2,30}$'),
  label          text NOT NULL,
  description    text NOT NULL,
  -- Mandatory kinds always appear in the app (they can still be kept out of email / SMS).
  mandatory      boolean NOT NULL DEFAULT false,
  default_email  boolean NOT NULL DEFAULT false,
  sort_order     integer NOT NULL DEFAULT 0
);
INSERT INTO public.notification_categories (code, label, description, mandatory, default_email, sort_order) VALUES
  ('account',       'Your account',         'Roles, sign-in security and account changes.',                true,  true,  1),
  ('school',        'School and staff',     'Invitations to join a school and changes to your staff role.', false, true,  2),
  ('family',        'My children',          'Children linked to your account and parent records to confirm.', false, true, 3),
  ('learning',      'Classes and learning', 'Class placements, and later homework, lessons and results.',   false, false, 4),
  ('announcements', 'Notices',              'Notices from your school or from LearnBridge.',                false, true,  5);

ALTER TABLE public.notification_categories ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.notification_categories FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.notification_categories TO authenticated;
GRANT ALL ON public.notification_categories TO service_role;
CREATE POLICY "Everyone signed in reads notification categories" ON public.notification_categories
  FOR SELECT TO authenticated USING (true);

-- 2. Notices sent to roles ----------------------------------------------------------------------
CREATE TABLE public.notification_broadcasts (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- NULL: a platform notice from LearnBridge.
  institution_id  uuid REFERENCES public.institutions(id) ON DELETE CASCADE,
  audience_roles  public.app_role[] NOT NULL CHECK (cardinality(audience_roles) BETWEEN 1 AND 5),
  title           text NOT NULL CHECK (char_length(title) BETWEEN 3 AND 120),
  body            text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 1000),
  link_path       text,
  sent_by         uuid NOT NULL,
  sent_at         timestamptz NOT NULL DEFAULT now(),
  recipient_count integer NOT NULL DEFAULT 0
);
CREATE INDEX notification_broadcasts_school_idx ON public.notification_broadcasts (institution_id, sent_at DESC);
CREATE INDEX notification_broadcasts_sender_idx ON public.notification_broadcasts (sent_by, sent_at DESC);

ALTER TABLE public.notification_broadcasts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.notification_broadcasts FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.notification_broadcasts TO authenticated;
GRANT ALL ON public.notification_broadcasts TO service_role;
CREATE POLICY "Admins read the notices they manage" ON public.notification_broadcasts
  FOR SELECT TO authenticated
  USING (public.is_platform_admin() OR (institution_id IS NOT NULL AND public.is_school_admin(institution_id)));

-- 3. Notifications ------------------------------------------------------------------------------
CREATE TABLE public.notifications (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  category        text NOT NULL REFERENCES public.notification_categories(code),
  title           text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 160),
  body            text NOT NULL DEFAULT '' CHECK (char_length(body) <= 1000),
  -- A path inside LearnBridge, never another site.
  link_path       text CHECK (link_path IS NULL OR (
                    char_length(link_path) <= 300 AND link_path ~ '^/[A-Za-z0-9/_.~?=&%#-]*$' AND link_path !~ '^//')),
  -- The record it's about, e.g. ('invitation', '<id>') or ('notice', '<broadcast id>').
  entity_type     text,
  entity_id       text,
  institution_id  uuid REFERENCES public.institutions(id) ON DELETE CASCADE,
  -- NULL: meant for this person whatever their role. Otherwise visible only
  -- while they hold one of these roles (at institution_id, when set).
  audience_roles  public.app_role[],
  created_at      timestamptz NOT NULL DEFAULT now(),
  read_at         timestamptz,
  archived_at     timestamptz
);
CREATE INDEX notifications_inbox_idx ON public.notifications (user_id, created_at DESC, id DESC) WHERE archived_at IS NULL;
CREATE INDEX notifications_unread_idx ON public.notifications (user_id) WHERE read_at IS NULL AND archived_at IS NULL;
CREATE INDEX notifications_entity_idx ON public.notifications (entity_type, entity_id);

CREATE TABLE public.notification_preferences (
  user_id     uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  category    text NOT NULL REFERENCES public.notification_categories(code) ON DELETE CASCADE,
  channel     text NOT NULL CHECK (channel IN ('in_app', 'email', 'sms', 'whatsapp')),
  enabled     boolean NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, category, channel)
);

CREATE TABLE public.notification_deliveries (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  notification_id  uuid NOT NULL REFERENCES public.notifications(id) ON DELETE CASCADE,
  channel          text NOT NULL CHECK (channel IN ('in_app', 'email', 'sms', 'whatsapp')),
  status           text NOT NULL CHECK (status IN ('delivered', 'queued', 'sent', 'failed', 'skipped')),
  -- Why it was skipped (preference_off, contact_off, account_inactive) or failed.
  reason           text,
  attempts         integer NOT NULL DEFAULT 0,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (notification_id, channel)
);
CREATE INDEX notification_deliveries_queue_idx ON public.notification_deliveries (channel, created_at) WHERE status = 'queued';

ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.notifications, public.notification_preferences, public.notification_deliveries
  FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.notifications, public.notification_preferences, public.notification_deliveries TO authenticated;
GRANT ALL ON public.notifications, public.notification_preferences, public.notification_deliveries TO service_role;

-- 4. Who holds a role ------------------------------------------------------------------------------
-- The same sources as my_roles(): direct roles, school memberships, claimed
-- parent records and enrolled learner accounts. With an institution, only
-- that school's memberships, parent records and enrolments count.
CREATE OR REPLACE FUNCTION public.holds_role(p_user_id uuid, p_role public.app_role, p_institution_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_account_active(p_user_id) AND (
    (p_institution_id IS NULL AND EXISTS (
      SELECT 1 FROM public.user_roles WHERE user_id = p_user_id AND role = p_role))
    OR (p_role IN ('school_admin', 'teacher') AND EXISTS (
      SELECT 1 FROM public.institution_memberships m JOIN public.institutions i ON i.id = m.institution_id
      WHERE m.user_id = p_user_id AND m.role::text = p_role::text AND m.status = 'active' AND i.status = 'active'
        AND (p_institution_id IS NULL OR m.institution_id = p_institution_id)))
    OR (p_role = 'parent' AND EXISTS (
      SELECT 1 FROM public.guardians g JOIN public.institutions i ON i.id = g.institution_id
      WHERE g.user_id = p_user_id AND g.status = 'active' AND i.status = 'active'
        AND (p_institution_id IS NULL OR g.institution_id = p_institution_id)))
    OR (p_role = 'learner' AND EXISTS (
      SELECT 1 FROM public.learners l
      JOIN public.enrolments e ON e.learner_id = l.id AND e.status = 'active'
      JOIN public.institutions i ON i.id = e.institution_id AND i.status = 'active'
      WHERE l.user_id = p_user_id
        AND (p_institution_id IS NULL OR e.institution_id = p_institution_id)))
  );
$$;
REVOKE ALL ON FUNCTION public.holds_role(uuid, public.app_role, uuid) FROM PUBLIC, anon, authenticated;

-- The signed-in person's own check, for policies (can't ask about anyone else).
CREATE OR REPLACE FUNCTION public.can_see_notification(p_audience public.app_role[], p_institution_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_account_active(auth.uid()) AND (
    p_audience IS NULL
    OR EXISTS (SELECT 1 FROM unnest(p_audience) r WHERE public.holds_role(auth.uid(), r, p_institution_id))
  );
$$;
REVOKE ALL ON FUNCTION public.can_see_notification(public.app_role[], uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_see_notification(public.app_role[], uuid) TO authenticated;

CREATE POLICY "People read their own notifications" ON public.notifications
  FOR SELECT TO authenticated
  USING (user_id = auth.uid() AND public.can_see_notification(audience_roles, institution_id));
CREATE POLICY "People read their own preferences" ON public.notification_preferences
  FOR SELECT TO authenticated USING (user_id = auth.uid());
CREATE POLICY "People read how their own notifications were delivered" ON public.notification_deliveries
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.notifications n WHERE n.id = notification_id AND n.user_id = auth.uid()));

-- Everyone holding any of these roles (at this school, or anywhere when NULL).
CREATE OR REPLACE FUNCTION public.role_recipients(p_roles public.app_role[], p_institution_id uuid)
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT DISTINCT u FROM (
    SELECT ur.user_id AS u FROM public.user_roles ur
    WHERE p_institution_id IS NULL AND ur.role = ANY (p_roles)
    UNION
    SELECT m.user_id FROM public.institution_memberships m JOIN public.institutions i ON i.id = m.institution_id
    WHERE m.role::text = ANY (p_roles::text[]) AND m.status = 'active' AND i.status = 'active'
      AND (p_institution_id IS NULL OR m.institution_id = p_institution_id)
    UNION
    SELECT g.user_id FROM public.guardians g JOIN public.institutions i ON i.id = g.institution_id
    WHERE 'parent' = ANY (p_roles) AND g.user_id IS NOT NULL AND g.status = 'active' AND i.status = 'active'
      AND (p_institution_id IS NULL OR g.institution_id = p_institution_id)
    UNION
    SELECT l.user_id FROM public.learners l
    JOIN public.enrolments e ON e.learner_id = l.id AND e.status = 'active'
    JOIN public.institutions i ON i.id = e.institution_id AND i.status = 'active'
    WHERE 'learner' = ANY (p_roles) AND l.user_id IS NOT NULL
      AND (p_institution_id IS NULL OR e.institution_id = p_institution_id)
  ) people
  WHERE public.is_account_active(u);
$$;
REVOKE ALL ON FUNCTION public.role_recipients(public.app_role[], uuid) FROM PUBLIC, anon, authenticated;

-- 5. Creating a notification (database-internal) ----------------------------------------------------
-- Called by other functions and triggers only. Applies the person's preferences
-- and contact choices and records a delivery event per channel. Returns the id.
CREATE OR REPLACE FUNCTION public.notify_user(
  p_user_id uuid,
  p_category text,
  p_title text,
  p_body text DEFAULT '',
  p_link text DEFAULT NULL,
  p_entity_type text DEFAULT NULL,
  p_entity_id text DEFAULT NULL,
  p_institution_id uuid DEFAULT NULL,
  p_audience public.app_role[] DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cat public.notification_categories%ROWTYPE;
  v_prof public.profiles%ROWTYPE;
  v_active boolean := public.is_account_active(p_user_id);
  v_in_app boolean;
  v_id uuid;
  v_channel text;
  v_wanted boolean;
  v_contact boolean;
BEGIN
  SELECT * INTO v_cat FROM public.notification_categories WHERE code = p_category;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Unknown notification category' USING ERRCODE = 'LBRN4', HINT = 'category';
  END IF;
  IF p_user_id IS NULL OR NOT EXISTS (SELECT 1 FROM auth.users WHERE id = p_user_id) THEN
    RETURN NULL;
  END IF;
  SELECT * INTO v_prof FROM public.profiles WHERE id = p_user_id;

  v_in_app := v_cat.mandatory OR coalesce((
    SELECT enabled FROM public.notification_preferences
    WHERE user_id = p_user_id AND category = p_category AND channel = 'in_app'), true);

  INSERT INTO public.notifications (user_id, category, title, body, link_path, entity_type, entity_id,
                                    institution_id, audience_roles, archived_at)
  VALUES (p_user_id, p_category, left(btrim(p_title), 160), left(coalesce(p_body, ''), 1000), p_link,
          p_entity_type, p_entity_id, p_institution_id, p_audience,
          CASE WHEN v_in_app THEN NULL ELSE now() END)
  RETURNING id INTO v_id;

  INSERT INTO public.notification_deliveries (notification_id, channel, status, reason)
  VALUES (v_id, 'in_app', CASE WHEN v_in_app THEN 'delivered' ELSE 'skipped' END,
          CASE WHEN v_in_app THEN NULL ELSE 'preference_off' END);

  FOREACH v_channel IN ARRAY ARRAY['email', 'sms', 'whatsapp'] LOOP
    v_wanted := coalesce((
      SELECT enabled FROM public.notification_preferences
      WHERE user_id = p_user_id AND category = p_category AND channel = v_channel),
      v_channel = 'email' AND v_cat.default_email);
    v_contact := CASE v_channel
      WHEN 'email' THEN coalesce(v_prof.contact_email, true)
      WHEN 'sms' THEN coalesce(v_prof.contact_sms, false) AND v_prof.phone IS NOT NULL
      ELSE coalesce(v_prof.contact_whatsapp, false) AND v_prof.phone IS NOT NULL
    END;
    INSERT INTO public.notification_deliveries (notification_id, channel, status, reason)
    VALUES (v_id, v_channel,
            CASE WHEN v_wanted AND v_active AND v_contact THEN 'queued' ELSE 'skipped' END,
            CASE WHEN NOT v_wanted THEN 'preference_off'
                 WHEN NOT v_active THEN 'account_inactive'
                 WHEN NOT v_contact THEN 'contact_off' END);
  END LOOP;
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.notify_user(uuid, text, text, text, text, text, text, uuid, public.app_role[])
  FROM PUBLIC, anon, authenticated;

-- 6. The inbox -----------------------------------------------------------------------------------------
-- Newest first, paged by (created_at, id). Archived ones are left out.
CREATE OR REPLACE FUNCTION public.my_notifications(
  p_unread_only boolean DEFAULT false,
  p_before timestamptz DEFAULT NULL,
  p_before_id uuid DEFAULT NULL,
  p_limit integer DEFAULT 20
)
RETURNS TABLE (
  id uuid, category text, title text, body text, link_path text,
  entity_type text, entity_id text, institution_id uuid, institution_name text,
  audience_roles public.app_role[], created_at timestamptz, read_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT n.id, n.category, n.title, n.body, n.link_path, n.entity_type, n.entity_id,
         n.institution_id, i.name, n.audience_roles, n.created_at, n.read_at
  FROM public.notifications n
  LEFT JOIN public.institutions i ON i.id = n.institution_id
  WHERE n.user_id = auth.uid() AND n.archived_at IS NULL
    AND public.can_see_notification(n.audience_roles, n.institution_id)
    AND (NOT p_unread_only OR n.read_at IS NULL)
    AND (p_before IS NULL OR (n.created_at, n.id) < (p_before, coalesce(p_before_id, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)))
  ORDER BY n.created_at DESC, n.id DESC
  LIMIT least(greatest(coalesce(p_limit, 20), 1), 100);
$$;
REVOKE ALL ON FUNCTION public.my_notifications(boolean, timestamptz, uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_notifications(boolean, timestamptz, uuid, integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.my_unread_notification_count()
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT count(*)::integer FROM public.notifications n
  WHERE n.user_id = auth.uid() AND n.read_at IS NULL AND n.archived_at IS NULL
    AND public.can_see_notification(n.audience_roles, n.institution_id);
$$;
REVOKE ALL ON FUNCTION public.my_unread_notification_count() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_unread_notification_count() TO authenticated;

-- Mark some (or, with NULL, all) of my notifications read. Returns how many changed.
CREATE OR REPLACE FUNCTION public.mark_notifications_read(p_ids uuid[] DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count integer;
BEGIN
  IF NOT public.is_account_active(auth.uid()) THEN
    RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501';
  END IF;
  UPDATE public.notifications SET read_at = now()
  WHERE user_id = auth.uid() AND read_at IS NULL AND archived_at IS NULL
    AND (p_ids IS NULL OR id = ANY (p_ids));
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;
REVOKE ALL ON FUNCTION public.mark_notifications_read(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_notifications_read(uuid[]) TO authenticated;

CREATE OR REPLACE FUNCTION public.mark_notification_unread(p_id uuid)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_account_active(auth.uid()) THEN
    RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501';
  END IF;
  UPDATE public.notifications SET read_at = NULL WHERE id = p_id AND user_id = auth.uid() AND archived_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Notification not found' USING ERRCODE = 'LBR03';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.mark_notification_unread(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_notification_unread(uuid) TO authenticated;

-- Remove from the inbox (kept for the record, also marked read). Returns how many changed.
CREATE OR REPLACE FUNCTION public.archive_notifications(p_ids uuid[])
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count integer;
BEGIN
  IF NOT public.is_account_active(auth.uid()) THEN
    RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501';
  END IF;
  UPDATE public.notifications SET archived_at = now(), read_at = coalesce(read_at, now())
  WHERE user_id = auth.uid() AND archived_at IS NULL AND id = ANY (coalesce(p_ids, ARRAY[]::uuid[]));
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;
REVOKE ALL ON FUNCTION public.archive_notifications(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.archive_notifications(uuid[]) TO authenticated;

-- 7. Preferences -----------------------------------------------------------------------------------------
-- Every category x channel with what applies to me (my choice or the default).
CREATE OR REPLACE FUNCTION public.my_notification_preferences()
RETURNS TABLE (category text, label text, description text, mandatory boolean, channel text, enabled boolean)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT c.code, c.label, c.description, c.mandatory, ch.channel,
         CASE WHEN ch.channel = 'in_app' AND c.mandatory THEN true
              ELSE coalesce(p.enabled, ch.channel = 'in_app' OR (ch.channel = 'email' AND c.default_email)) END
  FROM public.notification_categories c
  CROSS JOIN (VALUES ('in_app', 1), ('email', 2), ('sms', 3), ('whatsapp', 4)) AS ch (channel, ord)
  LEFT JOIN public.notification_preferences p
    ON p.user_id = auth.uid() AND p.category = c.code AND p.channel = ch.channel
  WHERE auth.uid() IS NOT NULL
  ORDER BY c.sort_order, ch.ord;
$$;
REVOKE ALL ON FUNCTION public.my_notification_preferences() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_notification_preferences() TO authenticated;

CREATE OR REPLACE FUNCTION public.set_notification_preference(p_category text, p_channel text, p_enabled boolean)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cat public.notification_categories%ROWTYPE;
BEGIN
  IF NOT public.is_account_active(auth.uid()) THEN
    RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_cat FROM public.notification_categories WHERE code = p_category;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Unknown category' USING ERRCODE = 'LBRN4', HINT = 'category';
  END IF;
  IF p_channel IS NULL OR p_channel NOT IN ('in_app', 'email', 'sms', 'whatsapp') THEN
    RAISE EXCEPTION 'Unknown channel' USING ERRCODE = 'LBRN4', HINT = 'channel';
  END IF;
  IF v_cat.mandatory AND p_channel = 'in_app' AND NOT coalesce(p_enabled, false) THEN
    RAISE EXCEPTION 'This kind of notification always shows in the app' USING ERRCODE = 'LBRN3';
  END IF;
  INSERT INTO public.notification_preferences (user_id, category, channel, enabled)
  VALUES (auth.uid(), p_category, p_channel, coalesce(p_enabled, false))
  ON CONFLICT (user_id, category, channel) DO UPDATE SET enabled = EXCLUDED.enabled, updated_at = now();
END;
$$;
REVOKE ALL ON FUNCTION public.set_notification_preference(text, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_notification_preference(text, text, boolean) TO authenticated;

-- 8. Notices to roles ----------------------------------------------------------------------------------------
-- p_institution_id NULL: a platform notice (platform admins, any roles).
-- Otherwise a school notice (that school's admins; school admins, teachers,
-- parents and learners of that school). The sender isn't notified.
CREATE OR REPLACE FUNCTION public.send_notice(
  p_institution_id uuid,
  p_roles public.app_role[],
  p_title text,
  p_body text,
  p_link text DEFAULT NULL
)
RETURNS TABLE (notice_id uuid, recipient_count integer)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor text;
  v_roles public.app_role[] := ARRAY(SELECT DISTINCT unnest(coalesce(p_roles, ARRAY[]::public.app_role[])) ORDER BY 1);
  v_title text := btrim(coalesce(p_title, ''));
  v_body text := btrim(coalesce(p_body, ''));
  v_link text := nullif(btrim(coalesce(p_link, '')), '');
  v_id uuid;
  v_user uuid;
  v_count integer := 0;
BEGIN
  IF p_institution_id IS NULL THEN
    PERFORM public.require_platform_admin();
    v_actor := 'platform_admin';
  ELSE
    v_actor := public.require_school_admin(p_institution_id);
    IF 'platform_admin' = ANY (v_roles) THEN
      RAISE EXCEPTION 'Schools can''t send notices to platform admins' USING ERRCODE = 'LBRN1', HINT = 'audience';
    END IF;
  END IF;
  IF cardinality(v_roles) = 0 THEN
    RAISE EXCEPTION 'Choose who should get the notice' USING ERRCODE = 'LBRN1', HINT = 'audience';
  END IF;
  IF char_length(v_title) NOT BETWEEN 3 AND 120 THEN
    RAISE EXCEPTION 'Invalid title' USING ERRCODE = 'LBRN1', HINT = 'title';
  END IF;
  IF char_length(v_body) NOT BETWEEN 1 AND 1000 THEN
    RAISE EXCEPTION 'Invalid message' USING ERRCODE = 'LBRN1', HINT = 'body';
  END IF;
  IF v_link IS NOT NULL AND (char_length(v_link) > 300 OR v_link !~ '^/[A-Za-z0-9/_.~?=&%#-]*$' OR v_link ~ '^//') THEN
    RAISE EXCEPTION 'Links must be a page inside LearnBridge' USING ERRCODE = 'LBRN1', HINT = 'link';
  END IF;
  IF (SELECT count(*) FROM public.notification_broadcasts
      WHERE sent_by = auth.uid() AND sent_at > now() - interval '1 hour') >= 10 THEN
    RAISE EXCEPTION 'Too many notices this hour' USING ERRCODE = 'LBRN2';
  END IF;

  INSERT INTO public.notification_broadcasts (institution_id, audience_roles, title, body, link_path, sent_by)
  VALUES (p_institution_id, v_roles, v_title, v_body, v_link, auth.uid())
  RETURNING id INTO v_id;

  FOR v_user IN SELECT r FROM public.role_recipients(v_roles, p_institution_id) r WHERE r <> auth.uid() LOOP
    PERFORM public.notify_user(v_user, 'announcements', v_title, v_body, v_link, 'notice', v_id::text,
                               p_institution_id, v_roles);
    v_count := v_count + 1;
  END LOOP;
  UPDATE public.notification_broadcasts SET recipient_count = v_count WHERE id = v_id;

  INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id, after)
  VALUES (auth.uid(), v_actor, p_institution_id, 'notice.send', 'notice', v_id::text,
          jsonb_build_object('roles', v_roles, 'recipients', v_count));
  RETURN QUERY SELECT v_id, v_count;
END;
$$;
REVOKE ALL ON FUNCTION public.send_notice(uuid, public.app_role[], text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.send_notice(uuid, public.app_role[], text, text, text) TO authenticated;

-- Notices already sent: a school's (its admins), or the platform's (NULL; platform admins).
CREATE OR REPLACE FUNCTION public.sent_notices(p_institution_id uuid)
RETURNS TABLE (
  id uuid, audience_roles public.app_role[], title text, body text, link_path text,
  sent_at timestamptz, sent_by_email text, recipient_count integer, read_count integer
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
  SELECT b.id, b.audience_roles, b.title, b.body, b.link_path, b.sent_at, u.email::text, b.recipient_count,
         (SELECT count(*)::integer FROM public.notifications n
          WHERE n.entity_type = 'notice' AND n.entity_id = b.id::text AND n.read_at IS NOT NULL)
  FROM public.notification_broadcasts b
  LEFT JOIN auth.users u ON u.id = b.sent_by
  WHERE b.institution_id IS NOT DISTINCT FROM p_institution_id
  ORDER BY b.sent_at DESC
  LIMIT 100;
END;
$$;
REVOKE ALL ON FUNCTION public.sent_notices(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sent_notices(uuid) TO authenticated;

-- 9. Notifications for existing events ---------------------------------------------------------------------------
-- Each trigger catches its own errors: a notification must never stop the change.

CREATE OR REPLACE FUNCTION public.notify_on_role_granted()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_label text := CASE NEW.role
    WHEN 'platform_admin' THEN 'platform administrator' WHEN 'school_admin' THEN 'school administrator'
    WHEN 'teacher' THEN 'teacher' WHEN 'learner' THEN 'learner' ELSE 'parent or guardian' END;
  v_path text := CASE NEW.role
    WHEN 'platform_admin' THEN '/admin' WHEN 'school_admin' THEN '/school'
    WHEN 'teacher' THEN '/teach' WHEN 'learner' THEN '/learn' ELSE '/family' END;
BEGIN
  BEGIN
    PERFORM public.notify_user(NEW.user_id, 'account', 'You now have the ' || v_label || ' role',
      'Your account was given new access. Open it from the menu or the role switcher.',
      v_path, 'role', NEW.role::text);
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'notification for role % not created: %', NEW.role, SQLERRM;
  END;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.notify_on_role_granted() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER user_roles_notify AFTER INSERT ON public.user_roles
  FOR EACH ROW EXECUTE FUNCTION public.notify_on_role_granted();

CREATE OR REPLACE FUNCTION public.notify_on_invitation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_school text;
  v_user uuid;
BEGIN
  BEGIN
    SELECT name INTO v_school FROM public.institutions WHERE id = NEW.institution_id;
    SELECT id INTO v_user FROM auth.users
    WHERE lower(email) = NEW.email AND email_confirmed_at IS NOT NULL LIMIT 1;
    IF v_user IS NOT NULL THEN
      PERFORM public.notify_user(v_user, 'school', 'Invitation to join ' || coalesce(v_school, 'a school'),
        'You''ve been invited as ' || CASE NEW.role WHEN 'school_admin' THEN 'a school administrator' ELSE 'a teacher' END
          || '. Accept it on My profile.',
        '/account', 'invitation', NEW.id::text, NEW.institution_id);
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'invitation notification not created: %', SQLERRM;
  END;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.notify_on_invitation() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER invitations_notify AFTER INSERT ON public.invitations
  FOR EACH ROW EXECUTE FUNCTION public.notify_on_invitation();

CREATE OR REPLACE FUNCTION public.notify_on_guardian_record()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_school text;
  v_user uuid;
BEGIN
  BEGIN
    IF NEW.email IS NOT NULL AND NEW.user_id IS NULL AND NEW.status = 'active' THEN
      SELECT name INTO v_school FROM public.institutions WHERE id = NEW.institution_id;
      SELECT id INTO v_user FROM auth.users
      WHERE lower(email) = NEW.email AND email_confirmed_at IS NOT NULL LIMIT 1;
      IF v_user IS NOT NULL THEN
        PERFORM public.notify_user(v_user, 'family', coalesce(v_school, 'A school') || ' added you as a parent or guardian',
          'Confirm it on My profile to see your children''s school details.',
          '/account', 'guardian', NEW.id::text, NEW.institution_id);
      END IF;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'guardian notification not created: %', SQLERRM;
  END;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.notify_on_guardian_record() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER guardians_notify AFTER INSERT ON public.guardians
  FOR EACH ROW EXECUTE FUNCTION public.notify_on_guardian_record();

-- A parent who linked the child themselves (with a code) isn't told about it.
CREATE OR REPLACE FUNCTION public.notify_on_child_linked()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_g public.guardians%ROWTYPE;
  v_child text;
BEGIN
  BEGIN
    SELECT * INTO v_g FROM public.guardians WHERE id = NEW.guardian_id;
    IF v_g.user_id IS NOT NULL AND v_g.user_id IS DISTINCT FROM auth.uid() THEN
      SELECT coalesce(preferred_name, first_name) INTO v_child FROM public.learners WHERE id = NEW.learner_id;
      PERFORM public.notify_user(v_g.user_id, 'family', coalesce(v_child, 'A child') || ' is now linked to your account',
        'You can follow their school details on My family.',
        '/family', 'learner', NEW.learner_id::text, v_g.institution_id, ARRAY['parent']::public.app_role[]);
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'child-link notification not created: %', SQLERRM;
  END;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.notify_on_child_linked() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER learner_guardians_notify AFTER INSERT ON public.learner_guardians
  FOR EACH ROW EXECUTE FUNCTION public.notify_on_child_linked();

CREATE OR REPLACE FUNCTION public.notify_on_class_placement()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user uuid;
  v_class text;
BEGIN
  BEGIN
    SELECT user_id INTO v_user FROM public.learners WHERE id = NEW.learner_id;
    IF v_user IS NOT NULL AND NEW.ended_on IS NULL THEN
      SELECT name INTO v_class FROM public.classes WHERE id = NEW.class_id;
      PERFORM public.notify_user(v_user, 'learning', 'You''re in class ' || coalesce(v_class, ''),
        'Your school placed you in a class. Your subjects and timetable follow from it.',
        '/learn', 'class', NEW.class_id::text, NEW.institution_id, ARRAY['learner']::public.app_role[]);
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'class notification not created: %', SQLERRM;
  END;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.notify_on_class_placement() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER class_memberships_notify AFTER INSERT ON public.class_memberships
  FOR EACH ROW EXECUTE FUNCTION public.notify_on_class_placement();
