-- P7-05: Class announcements and messaging.
--
-- Needs P2-03 .. P4-07 first (it uses teaching_assignments from P3-10 and
-- notify_user() from P4-07).
-- Apply through Lovable (see db/pending/README.md). Do not edit drizzle/ by hand.
-- Tested against Postgres (PGlite) by src/test/db-messaging.test.ts.
--
-- Communication rules (docs/plan/03-permissions.md):
--   * Class announcements: a class's current teachers (or the school's admins)
--     post to the class's learners, their parents, or both.
--   * Conversations are always between a teacher and a parent, or a teacher and
--     a learner, about one learner the teacher currently teaches. There is no
--     learner-to-learner or parent-to-parent messaging at all.
--   * The school decides: parent messages (policy parent_messaging, on unless
--     switched off) and learner messages (learner_messaging, off unless switched on).
--   * When the teaching ends or the school switches messages off, the
--     conversation stays readable but nobody can send.
--   * Nobody sees anyone's email or phone number. Messages to or from a learner
--     can't contain phone numbers, email addresses or links.
--   * Any participant can report a message. The school's admins (its
--     safeguarding leads) see reports, can read the conversation (audited) and
--     can remove a message.
--
-- Error codes the app understands:
--   LBRM1  a message or announcement detail is invalid (HINT names the field)
--   LBRM2  messaging isn't allowed here (not your learner, school switched it off, teaching ended)
--   LBRM3  messages with learners can't contain phone numbers, emails or links
--   LBRM4  too many messages in a short time (30 per 10 minutes)
--   LBR02  a reason is required
--   LBR03  not found (or not yours)

-- 1. A kind of notification for messages ---------------------------------------------------
INSERT INTO public.notification_categories (code, label, description, mandatory, default_email, sort_order)
VALUES ('messages', 'Messages', 'Messages from teachers, parents and learners.', false, true, 6);

-- 2. Tables ------------------------------------------------------------------------------------
CREATE TABLE public.class_announcements (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id        uuid NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
  class_id              uuid NOT NULL REFERENCES public.classes(id) ON DELETE CASCADE,
  author_user_id        uuid NOT NULL,
  title                 text NOT NULL CHECK (char_length(title) BETWEEN 3 AND 120),
  body                  text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 2000),
  audience              text NOT NULL CHECK (audience IN ('learners', 'parents', 'both')),
  created_at            timestamptz NOT NULL DEFAULT now(),
  removed_at            timestamptz,
  removed_by            uuid,
  removed_reason        text
);
CREATE INDEX class_announcements_class_idx ON public.class_announcements (class_id, created_at DESC);

CREATE TABLE public.conversations (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id         uuid NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
  learner_id             uuid NOT NULL REFERENCES public.learners(id) ON DELETE CASCADE,
  teacher_membership_id  uuid NOT NULL REFERENCES public.institution_memberships(id) ON DELETE CASCADE,
  -- The parent or the learner.
  other_user_id          uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  kind                   text NOT NULL CHECK (kind IN ('parent', 'learner')),
  created_by             uuid NOT NULL,
  created_at             timestamptz NOT NULL DEFAULT now(),
  last_message_at        timestamptz,
  UNIQUE (teacher_membership_id, other_user_id, learner_id)
);
CREATE INDEX conversations_other_idx ON public.conversations (other_user_id);
CREATE INDEX conversations_school_idx ON public.conversations (institution_id);

CREATE TABLE public.messages (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id  uuid NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  sender_user_id   uuid NOT NULL,
  body             text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 2000),
  created_at       timestamptz NOT NULL DEFAULT now(),
  hidden_at        timestamptz,
  hidden_by        uuid,
  hidden_reason    text
);
CREATE INDEX messages_conversation_idx ON public.messages (conversation_id, created_at);
CREATE INDEX messages_sender_idx ON public.messages (sender_user_id, created_at DESC);

CREATE TABLE public.conversation_reads (
  conversation_id  uuid NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  user_id          uuid NOT NULL,
  last_read_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (conversation_id, user_id)
);

CREATE TABLE public.message_reports (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id   uuid NOT NULL REFERENCES public.messages(id) ON DELETE CASCADE,
  reported_by  uuid NOT NULL,
  reason       text NOT NULL CHECK (char_length(reason) BETWEEN 3 AND 500),
  created_at   timestamptz NOT NULL DEFAULT now(),
  status       text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'dismissed', 'removed')),
  resolved_by  uuid,
  resolved_at  timestamptz,
  note         text
);
CREATE INDEX message_reports_message_idx ON public.message_reports (message_id);

ALTER TABLE public.class_announcements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversation_reads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.message_reports ENABLE ROW LEVEL SECURITY;
-- Everything goes through the functions below; nobody reads these tables directly.
REVOKE ALL ON public.class_announcements, public.conversations, public.messages,
  public.conversation_reads, public.message_reports FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.class_announcements, public.conversations, public.messages,
  public.conversation_reads, public.message_reports TO service_role;

-- 3. Who may talk to whom ----------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.school_policy(p_institution_id uuid, p_key text, p_default boolean)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT coalesce((SELECT (settings -> 'policies' ->> p_key)::boolean FROM public.institutions WHERE id = p_institution_id),
                  p_default);
$$;
REVOKE ALL ON FUNCTION public.school_policy(uuid, text, boolean) FROM PUBLIC, anon, authenticated;

-- Does this staff membership teach this learner today (an active assignment to their current class)?
CREATE OR REPLACE FUNCTION public.membership_teaches(p_membership_id uuid, p_learner_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.teaching_assignments a
    JOIN public.institution_memberships m ON m.id = a.membership_id
    JOIN public.institutions i ON i.id = a.institution_id AND i.status = 'active'
    JOIN public.class_memberships cm ON cm.class_id = a.class_id AND cm.learner_id = p_learner_id AND cm.ended_on IS NULL
    WHERE a.membership_id = p_membership_id AND m.status = 'active' AND public.is_account_active(m.user_id)
      AND a.starts_on <= current_date AND (a.ends_on IS NULL OR a.ends_on >= current_date)
  );
$$;
REVOKE ALL ON FUNCTION public.membership_teaches(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- May these two talk about this learner right now? Returns the kind ('parent' or
-- 'learner'), or NULL when not allowed.
CREATE OR REPLACE FUNCTION public.conversation_kind(p_membership_id uuid, p_other_user uuid, p_learner_id uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT CASE
    WHEN NOT public.membership_teaches(p_membership_id, p_learner_id) OR NOT public.is_account_active(p_other_user) THEN NULL
    WHEN EXISTS (
      SELECT 1 FROM public.guardians g
      JOIN public.learner_guardians lg ON lg.guardian_id = g.id AND lg.learner_id = p_learner_id
      JOIN public.institution_memberships m ON m.id = p_membership_id AND m.institution_id = g.institution_id
      WHERE g.user_id = p_other_user AND g.status = 'active'
    ) AND public.school_policy((SELECT institution_id FROM public.institution_memberships WHERE id = p_membership_id),
                               'parent_messaging', true)
      THEN 'parent'
    WHEN EXISTS (SELECT 1 FROM public.learners l WHERE l.id = p_learner_id AND l.user_id = p_other_user)
      AND public.school_policy((SELECT institution_id FROM public.institution_memberships WHERE id = p_membership_id),
                               'learner_messaging', false)
      THEN 'learner'
  END;
$$;
REVOKE ALL ON FUNCTION public.conversation_kind(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.person_name(p_user_id uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT coalesce(nullif(btrim(p.display_name), ''), nullif(btrim(p.full_name), ''), 'LearnBridge user')
  FROM (SELECT 1) x LEFT JOIN public.profiles p ON p.id = p_user_id;
$$;
REVOKE ALL ON FUNCTION public.person_name(uuid) FROM PUBLIC, anon, authenticated;

-- 4. Class announcements -----------------------------------------------------------------------
-- Is the signed-in person one of the class's current teachers?
CREATE OR REPLACE FUNCTION public.teaches_class(p_class_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_account_active(auth.uid()) AND EXISTS (
    SELECT 1 FROM public.teaching_assignments a
    JOIN public.institution_memberships m ON m.id = a.membership_id
    JOIN public.institutions i ON i.id = a.institution_id AND i.status = 'active'
    WHERE a.class_id = p_class_id AND m.user_id = auth.uid() AND m.status = 'active'
      AND a.starts_on <= current_date AND (a.ends_on IS NULL OR a.ends_on >= current_date)
  );
$$;
REVOKE ALL ON FUNCTION public.teaches_class(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.post_class_announcement(p_class_id uuid, p_title text, p_body text, p_audience text)
RETURNS TABLE (announcement_id uuid, recipient_count integer)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_class public.classes%ROWTYPE;
  v_title text := btrim(coalesce(p_title, ''));
  v_body text := btrim(coalesce(p_body, ''));
  v_id uuid;
  v_user uuid;
  v_count integer := 0;
  v_actor text;
BEGIN
  SELECT * INTO v_class FROM public.classes WHERE id = p_class_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Class not found' USING ERRCODE = 'LBR03';
  END IF;
  IF public.teaches_class(p_class_id) THEN
    v_actor := 'teacher';
  ELSIF public.is_platform_admin() OR public.is_school_admin(v_class.institution_id) THEN
    v_actor := public.actor_role_for(v_class.institution_id);
  ELSE
    RAISE EXCEPTION 'Class not found' USING ERRCODE = 'LBR03';
  END IF;
  IF char_length(v_title) NOT BETWEEN 3 AND 120 THEN
    RAISE EXCEPTION 'Invalid title' USING ERRCODE = 'LBRM1', HINT = 'title';
  END IF;
  IF char_length(v_body) NOT BETWEEN 1 AND 2000 THEN
    RAISE EXCEPTION 'Invalid message' USING ERRCODE = 'LBRM1', HINT = 'body';
  END IF;
  IF p_audience IS NULL OR p_audience NOT IN ('learners', 'parents', 'both') THEN
    RAISE EXCEPTION 'Invalid audience' USING ERRCODE = 'LBRM1', HINT = 'audience';
  END IF;

  INSERT INTO public.class_announcements (institution_id, class_id, author_user_id, title, body, audience)
  VALUES (v_class.institution_id, p_class_id, auth.uid(), v_title, v_body, p_audience)
  RETURNING id INTO v_id;

  FOR v_user IN
    SELECT DISTINCT u FROM (
      SELECT l.user_id AS u FROM public.class_memberships cm JOIN public.learners l ON l.id = cm.learner_id
      WHERE p_audience IN ('learners', 'both') AND cm.class_id = p_class_id AND cm.ended_on IS NULL AND l.user_id IS NOT NULL
      UNION
      SELECT g.user_id FROM public.class_memberships cm
      JOIN public.learner_guardians lg ON lg.learner_id = cm.learner_id
      JOIN public.guardians g ON g.id = lg.guardian_id AND g.status = 'active' AND g.institution_id = v_class.institution_id
      WHERE p_audience IN ('parents', 'both') AND cm.class_id = p_class_id AND cm.ended_on IS NULL AND g.user_id IS NOT NULL
    ) people
    WHERE u <> auth.uid() AND public.is_account_active(u)
  LOOP
    PERFORM public.notify_user(v_user, 'announcements', v_class.name || ': ' || v_title, v_body,
      NULL, 'class_announcement', v_id::text, v_class.institution_id, ARRAY['learner', 'parent']::public.app_role[]);
    v_count := v_count + 1;
  END LOOP;

  INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id, after)
  VALUES (auth.uid(), v_actor, v_class.institution_id, 'announcement.post', 'class', p_class_id::text,
          jsonb_build_object('announcement', v_id, 'audience', p_audience, 'recipients', v_count));
  RETURN QUERY SELECT v_id, v_count;
END;
$$;
REVOKE ALL ON FUNCTION public.post_class_announcement(uuid, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.post_class_announcement(uuid, text, text, text) TO authenticated;

-- Announcements for the signed-in person: their classes as teacher, their own
-- class as learner, their children's classes as parent (newest first, last 90 days).
CREATE OR REPLACE FUNCTION public.my_class_announcements()
RETURNS TABLE (
  id uuid, class_id uuid, class_name text, institution_name text, author_name text,
  title text, body text, audience text, created_at timestamptz, mine boolean
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT a.id, c.id, c.name, i.name, public.person_name(a.author_user_id), a.title, a.body, a.audience,
         a.created_at, a.author_user_id = auth.uid()
  FROM public.class_announcements a
  JOIN public.classes c ON c.id = a.class_id
  JOIN public.institutions i ON i.id = a.institution_id AND i.status = 'active'
  WHERE a.removed_at IS NULL AND a.created_at > now() - interval '90 days'
    AND public.is_account_active(auth.uid())
    AND (
      public.teaches_class(a.class_id)
      OR (a.audience IN ('learners', 'both') AND EXISTS (
            SELECT 1 FROM public.class_memberships cm JOIN public.learners l ON l.id = cm.learner_id
            WHERE cm.class_id = a.class_id AND cm.ended_on IS NULL AND l.user_id = auth.uid()))
      OR (a.audience IN ('parents', 'both') AND EXISTS (
            SELECT 1 FROM public.class_memberships cm
            JOIN public.learner_guardians lg ON lg.learner_id = cm.learner_id
            JOIN public.guardians g ON g.id = lg.guardian_id AND g.status = 'active'
            WHERE cm.class_id = a.class_id AND cm.ended_on IS NULL AND g.user_id = auth.uid()))
    )
  ORDER BY a.created_at DESC
  LIMIT 100;
$$;
REVOKE ALL ON FUNCTION public.my_class_announcements() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_class_announcements() TO authenticated;

CREATE OR REPLACE FUNCTION public.remove_class_announcement(p_id uuid, p_reason text)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_a public.class_announcements%ROWTYPE;
  v_reason text;
BEGIN
  SELECT * INTO v_a FROM public.class_announcements WHERE id = p_id AND removed_at IS NULL;
  IF NOT FOUND OR NOT (
    (v_a.author_user_id = auth.uid() AND public.is_account_active(auth.uid()))
    OR public.is_platform_admin() OR public.is_school_admin(v_a.institution_id)
  ) THEN
    RAISE EXCEPTION 'Announcement not found' USING ERRCODE = 'LBR03';
  END IF;
  v_reason := public.require_reason(p_reason);
  UPDATE public.class_announcements SET removed_at = now(), removed_by = auth.uid(), removed_reason = v_reason
  WHERE id = p_id;
  INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id, reason)
  VALUES (auth.uid(), CASE WHEN v_a.author_user_id = auth.uid() THEN 'teacher' ELSE public.actor_role_for(v_a.institution_id) END,
          v_a.institution_id, 'announcement.remove', 'class_announcement', p_id::text, v_reason);
END;
$$;
REVOKE ALL ON FUNCTION public.remove_class_announcement(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.remove_class_announcement(uuid, text) TO authenticated;

-- 5. Conversations ---------------------------------------------------------------------------------
-- Who the signed-in person may start a conversation with: as a teacher, the
-- parents (and, if the school allows, the learners) of learners they teach;
-- as a parent or learner, the teachers who teach them now.
CREATE OR REPLACE FUNCTION public.message_contacts()
RETURNS TABLE (
  learner_id uuid, learner_name text, teacher_membership_id uuid, teacher_name text,
  other_user_id uuid, other_name text, kind text, institution_name text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH pairs AS (
    -- I teach: parents of my learners, and my learners themselves.
    SELECT DISTINCT cm.learner_id, a.membership_id, g.user_id AS other
    FROM public.teaching_assignments a
    JOIN public.institution_memberships m ON m.id = a.membership_id AND m.user_id = auth.uid()
    JOIN public.class_memberships cm ON cm.class_id = a.class_id AND cm.ended_on IS NULL
    JOIN public.learner_guardians lg ON lg.learner_id = cm.learner_id
    JOIN public.guardians g ON g.id = lg.guardian_id AND g.user_id IS NOT NULL
    UNION
    SELECT DISTINCT cm.learner_id, a.membership_id, l.user_id
    FROM public.teaching_assignments a
    JOIN public.institution_memberships m ON m.id = a.membership_id AND m.user_id = auth.uid()
    JOIN public.class_memberships cm ON cm.class_id = a.class_id AND cm.ended_on IS NULL
    JOIN public.learners l ON l.id = cm.learner_id AND l.user_id IS NOT NULL
    UNION
    -- I'm a parent: my children's teachers.
    SELECT DISTINCT lg.learner_id, a.membership_id, auth.uid()
    FROM public.guardians g
    JOIN public.learner_guardians lg ON lg.guardian_id = g.id
    JOIN public.class_memberships cm ON cm.learner_id = lg.learner_id AND cm.ended_on IS NULL
    JOIN public.teaching_assignments a ON a.class_id = cm.class_id
    WHERE g.user_id = auth.uid()
    UNION
    -- I'm a learner: my teachers.
    SELECT DISTINCT l.id, a.membership_id, auth.uid()
    FROM public.learners l
    JOIN public.class_memberships cm ON cm.learner_id = l.id AND cm.ended_on IS NULL
    JOIN public.teaching_assignments a ON a.class_id = cm.class_id
    WHERE l.user_id = auth.uid()
  )
  SELECT p.learner_id, coalesce(l.preferred_name, l.first_name) || ' ' || l.last_name,
         p.membership_id, public.person_name(m.user_id), p.other, public.person_name(p.other),
         public.conversation_kind(p.membership_id, p.other, p.learner_id), i.name
  FROM pairs p
  JOIN public.learners l ON l.id = p.learner_id
  JOIN public.institution_memberships m ON m.id = p.membership_id
  JOIN public.institutions i ON i.id = m.institution_id
  WHERE public.is_account_active(auth.uid())
    AND public.conversation_kind(p.membership_id, p.other, p.learner_id) IS NOT NULL
  ORDER BY 2, 4, 6;
$$;
REVOKE ALL ON FUNCTION public.message_contacts() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.message_contacts() TO authenticated;

CREATE OR REPLACE FUNCTION public.start_conversation(p_learner_id uuid, p_teacher_membership_id uuid, p_other_user_id uuid)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_teacher uuid;
  v_school uuid;
  v_kind text;
  v_id uuid;
BEGIN
  SELECT user_id, institution_id INTO v_teacher, v_school
  FROM public.institution_memberships WHERE id = p_teacher_membership_id;
  IF v_teacher IS NULL OR auth.uid() NOT IN (v_teacher, p_other_user_id) THEN
    RAISE EXCEPTION 'Messaging isn''t allowed here' USING ERRCODE = 'LBRM2';
  END IF;
  v_kind := public.conversation_kind(p_teacher_membership_id, p_other_user_id, p_learner_id);
  IF v_kind IS NULL OR NOT public.is_account_active(auth.uid()) THEN
    RAISE EXCEPTION 'Messaging isn''t allowed here' USING ERRCODE = 'LBRM2';
  END IF;
  INSERT INTO public.conversations (institution_id, learner_id, teacher_membership_id, other_user_id, kind, created_by)
  VALUES (v_school, p_learner_id, p_teacher_membership_id, p_other_user_id, v_kind, auth.uid())
  ON CONFLICT (teacher_membership_id, other_user_id, learner_id) DO UPDATE SET kind = EXCLUDED.kind
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.start_conversation(uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_conversation(uuid, uuid, uuid) TO authenticated;

-- Is the signed-in person one of the two people in this conversation?
CREATE OR REPLACE FUNCTION public.in_conversation(p_conversation_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_account_active(auth.uid()) AND EXISTS (
    SELECT 1 FROM public.conversations c
    JOIN public.institution_memberships m ON m.id = c.teacher_membership_id
    WHERE c.id = p_conversation_id AND auth.uid() IN (m.user_id, c.other_user_id)
  );
$$;
REVOKE ALL ON FUNCTION public.in_conversation(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.my_conversations()
RETURNS TABLE (
  id uuid, institution_name text, learner_id uuid, learner_name text, kind text, with_name text,
  i_am_teacher boolean, last_message_at timestamptz, last_message text, unread_count integer, can_send boolean
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT c.id, i.name, c.learner_id, coalesce(l.preferred_name, l.first_name) || ' ' || l.last_name, c.kind,
         public.person_name(CASE WHEN m.user_id = auth.uid() THEN c.other_user_id ELSE m.user_id END),
         m.user_id = auth.uid(), c.last_message_at,
         (SELECT CASE WHEN x.hidden_at IS NULL THEN left(x.body, 120) ELSE 'Message removed by the school' END
            FROM public.messages x WHERE x.conversation_id = c.id ORDER BY x.created_at DESC LIMIT 1),
         (SELECT count(*)::integer FROM public.messages x
            WHERE x.conversation_id = c.id AND x.sender_user_id <> auth.uid()
              AND x.created_at > coalesce((SELECT r.last_read_at FROM public.conversation_reads r
                                           WHERE r.conversation_id = c.id AND r.user_id = auth.uid()), '-infinity')),
         public.conversation_kind(c.teacher_membership_id, c.other_user_id, c.learner_id) IS NOT NULL
  FROM public.conversations c
  JOIN public.institution_memberships m ON m.id = c.teacher_membership_id
  JOIN public.institutions i ON i.id = c.institution_id
  JOIN public.learners l ON l.id = c.learner_id
  WHERE auth.uid() IN (m.user_id, c.other_user_id) AND public.is_account_active(auth.uid())
  ORDER BY coalesce(c.last_message_at, c.created_at) DESC;
$$;
REVOKE ALL ON FUNCTION public.my_conversations() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_conversations() TO authenticated;

-- The messages in a conversation, for its two people or (for safeguarding,
-- audited) the school's admins. Removed messages show no text to the two people.
CREATE OR REPLACE FUNCTION public.conversation_messages(p_conversation_id uuid)
RETURNS TABLE (id uuid, sender_name text, mine boolean, body text, created_at timestamptz,
               hidden boolean, hidden_reason text)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_c public.conversations%ROWTYPE;
  v_admin boolean := false;
BEGIN
  SELECT * INTO v_c FROM public.conversations WHERE conversations.id = p_conversation_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Conversation not found' USING ERRCODE = 'LBR03';
  END IF;
  IF NOT public.in_conversation(p_conversation_id) THEN
    IF public.is_platform_admin() OR public.is_school_admin(v_c.institution_id) THEN
      v_admin := true;
      INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id)
      VALUES (auth.uid(), public.actor_role_for(v_c.institution_id), v_c.institution_id, 'conversation.view',
              'conversation', p_conversation_id::text);
    ELSE
      RAISE EXCEPTION 'Conversation not found' USING ERRCODE = 'LBR03';
    END IF;
  END IF;
  RETURN QUERY
  SELECT x.id, public.person_name(x.sender_user_id), x.sender_user_id = auth.uid(),
         CASE WHEN x.hidden_at IS NULL OR v_admin THEN x.body END, x.created_at,
         x.hidden_at IS NOT NULL, x.hidden_reason
  FROM public.messages x
  WHERE x.conversation_id = p_conversation_id
  ORDER BY x.created_at, x.id;
END;
$$;
REVOKE ALL ON FUNCTION public.conversation_messages(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.conversation_messages(uuid) TO authenticated;

-- Phone numbers, email addresses and links aren't allowed in messages with learners.
CREATE OR REPLACE FUNCTION public.has_contact_details(p_text text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT p_text ~* '[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}'
      OR p_text ~* '(https?://|www\.)'
      OR regexp_replace(p_text, '[\s().-]', '', 'g') ~ '(\+?[0-9]{9,})';
$$;

CREATE OR REPLACE FUNCTION public.send_message(p_conversation_id uuid, p_body text)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_c public.conversations%ROWTYPE;
  v_teacher uuid;
  v_body text := btrim(coalesce(p_body, ''));
  v_id uuid;
  v_to uuid;
  v_path text;
BEGIN
  IF NOT public.in_conversation(p_conversation_id) THEN
    RAISE EXCEPTION 'Conversation not found' USING ERRCODE = 'LBR03';
  END IF;
  SELECT * INTO v_c FROM public.conversations WHERE id = p_conversation_id;
  SELECT user_id INTO v_teacher FROM public.institution_memberships WHERE id = v_c.teacher_membership_id;
  IF char_length(v_body) NOT BETWEEN 1 AND 2000 THEN
    RAISE EXCEPTION 'Invalid message' USING ERRCODE = 'LBRM1', HINT = 'body';
  END IF;
  IF public.conversation_kind(v_c.teacher_membership_id, v_c.other_user_id, v_c.learner_id) IS NULL THEN
    RAISE EXCEPTION 'Messaging isn''t allowed here any more' USING ERRCODE = 'LBRM2';
  END IF;
  IF v_c.kind = 'learner' AND public.has_contact_details(v_body) THEN
    RAISE EXCEPTION 'No contact details with learners' USING ERRCODE = 'LBRM3', HINT = 'body';
  END IF;
  IF (SELECT count(*) FROM public.messages
      WHERE sender_user_id = auth.uid() AND created_at > now() - interval '10 minutes') >= 30 THEN
    RAISE EXCEPTION 'Too many messages' USING ERRCODE = 'LBRM4';
  END IF;

  INSERT INTO public.messages (conversation_id, sender_user_id, body) VALUES (p_conversation_id, auth.uid(), v_body)
  RETURNING id INTO v_id;
  UPDATE public.conversations SET last_message_at = now() WHERE id = p_conversation_id;
  INSERT INTO public.conversation_reads (conversation_id, user_id, last_read_at) VALUES (p_conversation_id, auth.uid(), now())
  ON CONFLICT (conversation_id, user_id) DO UPDATE SET last_read_at = now();

  v_to := CASE WHEN auth.uid() = v_teacher THEN v_c.other_user_id ELSE v_teacher END;
  v_path := CASE WHEN v_to = v_teacher THEN '/teach/messages'
                 WHEN v_c.kind = 'learner' THEN '/learn/messages' ELSE '/family/messages' END;
  BEGIN
    PERFORM public.notify_user(v_to, 'messages', 'New message from ' || public.person_name(auth.uid()),
      left(v_body, 200), v_path, 'conversation', p_conversation_id::text, v_c.institution_id);
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'message notification not created: %', SQLERRM;
  END;
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.send_message(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.send_message(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.mark_conversation_read(p_conversation_id uuid)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.in_conversation(p_conversation_id) THEN
    RAISE EXCEPTION 'Conversation not found' USING ERRCODE = 'LBR03';
  END IF;
  INSERT INTO public.conversation_reads (conversation_id, user_id, last_read_at) VALUES (p_conversation_id, auth.uid(), now())
  ON CONFLICT (conversation_id, user_id) DO UPDATE SET last_read_at = now();
END;
$$;
REVOKE ALL ON FUNCTION public.mark_conversation_read(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_conversation_read(uuid) TO authenticated;

-- 6. Reporting and safeguarding ------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.report_message(p_message_id uuid, p_reason text)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_m public.messages%ROWTYPE;
  v_school uuid;
  v_reason text;
  v_id uuid;
  v_admin uuid;
BEGIN
  SELECT * INTO v_m FROM public.messages WHERE id = p_message_id;
  IF NOT FOUND OR NOT public.in_conversation(v_m.conversation_id) OR v_m.sender_user_id = auth.uid() THEN
    RAISE EXCEPTION 'Message not found' USING ERRCODE = 'LBR03';
  END IF;
  v_reason := public.require_reason(p_reason);
  IF char_length(v_reason) > 500 THEN
    RAISE EXCEPTION 'Reason too long' USING ERRCODE = 'LBRM1', HINT = 'reason';
  END IF;
  SELECT institution_id INTO v_school FROM public.conversations WHERE id = v_m.conversation_id;
  INSERT INTO public.message_reports (message_id, reported_by, reason) VALUES (p_message_id, auth.uid(), v_reason)
  RETURNING id INTO v_id;
  INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id, reason)
  VALUES (auth.uid(), 'self', v_school, 'message.report', 'message', p_message_id::text, v_reason);
  FOR v_admin IN SELECT r FROM public.role_recipients(ARRAY['school_admin']::public.app_role[], v_school) r LOOP
    PERFORM public.notify_user(v_admin, 'school', 'A message was reported',
      'Someone reported a message. Review it under Safeguarding.', '/school/safeguarding',
      'message_report', v_id::text, v_school, ARRAY['school_admin']::public.app_role[]);
  END LOOP;
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.report_message(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.report_message(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.school_message_reports(p_institution_id uuid)
RETURNS TABLE (
  id uuid, message_id uuid, conversation_id uuid, reason text, status text, created_at timestamptz,
  reported_by_name text, sender_name text, message_body text, message_hidden boolean,
  learner_name text, teacher_name text, other_name text, kind text, note text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.require_school_admin(p_institution_id);
  RETURN QUERY
  SELECT r.id, x.id, c.id, r.reason, r.status, r.created_at, public.person_name(r.reported_by),
         public.person_name(x.sender_user_id), x.body, x.hidden_at IS NOT NULL,
         coalesce(l.preferred_name, l.first_name) || ' ' || l.last_name,
         public.person_name(m.user_id), public.person_name(c.other_user_id), c.kind, r.note
  FROM public.message_reports r
  JOIN public.messages x ON x.id = r.message_id
  JOIN public.conversations c ON c.id = x.conversation_id
  JOIN public.institution_memberships m ON m.id = c.teacher_membership_id
  JOIN public.learners l ON l.id = c.learner_id
  WHERE c.institution_id = p_institution_id
  ORDER BY (r.status = 'open') DESC, r.created_at DESC;
END;
$$;
REVOKE ALL ON FUNCTION public.school_message_reports(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.school_message_reports(uuid) TO authenticated;

-- 'dismiss' keeps the message; 'remove' hides it from both people.
CREATE OR REPLACE FUNCTION public.resolve_message_report(p_report_id uuid, p_action text, p_note text)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_r public.message_reports%ROWTYPE;
  v_school uuid;
  v_note text;
BEGIN
  SELECT r.* INTO v_r FROM public.message_reports r WHERE r.id = p_report_id;
  SELECT c.institution_id INTO v_school
  FROM public.messages x JOIN public.conversations c ON c.id = x.conversation_id WHERE x.id = v_r.message_id;
  IF v_r.id IS NULL OR NOT (public.is_platform_admin() OR public.is_school_admin(v_school)) THEN
    RAISE EXCEPTION 'Report not found' USING ERRCODE = 'LBR03';
  END IF;
  IF p_action IS NULL OR p_action NOT IN ('dismiss', 'remove') THEN
    RAISE EXCEPTION 'Invalid action' USING ERRCODE = 'LBRM1', HINT = 'action';
  END IF;
  v_note := public.require_reason(p_note);
  UPDATE public.message_reports SET status = CASE p_action WHEN 'remove' THEN 'removed' ELSE 'dismissed' END,
         resolved_by = auth.uid(), resolved_at = now(), note = v_note
  WHERE message_id = v_r.message_id AND status = 'open';
  IF p_action = 'remove' THEN
    UPDATE public.messages SET hidden_at = now(), hidden_by = auth.uid(), hidden_reason = v_note
    WHERE id = v_r.message_id AND hidden_at IS NULL;
  END IF;
  INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id, after, reason)
  VALUES (auth.uid(), public.actor_role_for(v_school), v_school, 'message.' || p_action, 'message',
          v_r.message_id::text, jsonb_build_object('report', p_report_id), v_note);
END;
$$;
REVOKE ALL ON FUNCTION public.resolve_message_report(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.resolve_message_report(uuid, text, text) TO authenticated;
