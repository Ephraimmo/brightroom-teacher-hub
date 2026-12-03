-- P6-08: Chat, questions and teacher answers in live lessons.
--
-- Needs P6-03 and P7-05 (has_contact_details) first.
-- Apply through Lovable (see db/pending/README.md). Do not edit drizzle/ by hand.
--
-- Everyone admitted to a live lesson can chat with the room. A learner can also
-- send a message as a QUESTION; questions form a queue the teacher answers
-- in writing (an answer is shown with the question to everyone in the room).
-- Chat is saved so the school can review it for safeguarding: a school admin
-- can read a lesson's chat (the reading is audited).
--
-- Rules, all enforced here:
--   - only people admitted to the lesson (hosts and admitted learners) can read or write;
--   - a host can switch chat off for learners (questions stay open) and back on;
--   - learners can't post phone numbers, email addresses or links;
--   - at most 400 characters, and a learner can send 12 messages a minute;
--   - a host can hide any message (kept for the record, with who and why);
--   - after the lesson ends or is cancelled nothing new can be sent.
--
-- Error codes the app understands:
--   LBRC1  the message is empty or too long
--   LBRC2  chat is switched off for learners
--   LBRC3  too many messages in a minute
--   LBRC4  learners can't share contact details or links
--   LBRJ2  you're not in this lesson
--   LBR03  not found (or you don't host this lesson)

ALTER TABLE public.live_lessons ADD COLUMN chat_enabled boolean NOT NULL DEFAULT true;

CREATE TABLE public.live_lesson_chat (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  lesson_id    uuid NOT NULL REFERENCES public.live_lessons(id) ON DELETE CASCADE,
  user_id      uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  kind         text NOT NULL DEFAULT 'chat' CHECK (kind IN ('chat', 'question')),
  body         text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 400),
  created_at   timestamptz NOT NULL DEFAULT now(),
  hidden_at    timestamptz,
  hidden_by    uuid,
  hidden_reason text,
  answer       text CHECK (answer IS NULL OR char_length(answer) BETWEEN 1 AND 1000),
  answered_by  uuid,
  answered_at  timestamptz
);
CREATE INDEX live_lesson_chat_lesson_idx ON public.live_lesson_chat (lesson_id, id);
CREATE INDEX live_lesson_chat_sender_idx ON public.live_lesson_chat (user_id, created_at DESC);

ALTER TABLE public.live_lesson_chat ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.live_lesson_chat FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.live_lesson_chat TO service_role;
-- Everything goes through the functions below.

-- Is the signed-in person in this lesson right now (host or admitted learner)?
CREATE OR REPLACE FUNCTION public.in_live_lesson(p_lesson_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.live_lesson_participants p
    WHERE p.lesson_id = p_lesson_id AND p.user_id = auth.uid() AND p.status = 'admitted'
      AND public.is_account_active(auth.uid())
      AND (p.role <> 'host' OR public.hosts_live_lesson(p_lesson_id)));
$$;
REVOKE ALL ON FUNCTION public.in_live_lesson(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.send_live_chat(p_lesson_id uuid, p_kind text, p_body text)
RETURNS bigint
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_l public.live_lessons%ROWTYPE;
  v_body text := btrim(coalesce(p_body, ''));
  v_host boolean;
  v_id bigint;
BEGIN
  IF NOT public.in_live_lesson(p_lesson_id) THEN
    RAISE EXCEPTION 'You''re not in this lesson' USING ERRCODE = 'LBRJ2';
  END IF;
  SELECT * INTO v_l FROM public.live_lessons WHERE id = p_lesson_id;
  IF v_l.status NOT IN ('scheduled', 'live') THEN
    RAISE EXCEPTION 'This lesson is over' USING ERRCODE = 'LBRJ2';
  END IF;
  IF p_kind IS NULL OR p_kind NOT IN ('chat', 'question') OR char_length(v_body) NOT BETWEEN 1 AND 400 THEN
    RAISE EXCEPTION 'Invalid message' USING ERRCODE = 'LBRC1';
  END IF;
  v_host := public.hosts_live_lesson(p_lesson_id);
  IF NOT v_host THEN
    IF p_kind = 'chat' AND NOT v_l.chat_enabled THEN
      RAISE EXCEPTION 'Chat is off' USING ERRCODE = 'LBRC2';
    END IF;
    IF public.has_contact_details(v_body) THEN
      RAISE EXCEPTION 'No contact details or links' USING ERRCODE = 'LBRC4';
    END IF;
    IF (SELECT count(*) FROM public.live_lesson_chat c
        WHERE c.user_id = auth.uid() AND c.created_at > now() - interval '1 minute') >= 12 THEN
      RAISE EXCEPTION 'Too many messages' USING ERRCODE = 'LBRC3';
    END IF;
  ELSIF p_kind = 'question' THEN
    p_kind := 'chat';
  END IF;
  INSERT INTO public.live_lesson_chat (lesson_id, user_id, kind, body) VALUES (p_lesson_id, auth.uid(), p_kind, v_body)
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.send_live_chat(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.send_live_chat(uuid, text, text) TO authenticated;

-- Messages after p_after_id (0 = from the start), oldest first. Hidden messages
-- show no text to learners; hosts see them marked hidden.
CREATE OR REPLACE FUNCTION public.live_chat_messages(p_lesson_id uuid, p_after_id bigint DEFAULT 0)
RETURNS TABLE (
  id bigint, sender_name text, sender_is_host boolean, mine boolean, kind text, body text, created_at timestamptz,
  hidden boolean, answer text, answered_by_name text, answered_at timestamptz, chat_enabled boolean
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
#variable_conflict use_column
DECLARE
  v_host boolean;
BEGIN
  IF NOT public.in_live_lesson(p_lesson_id) THEN
    RAISE EXCEPTION 'You''re not in this lesson' USING ERRCODE = 'LBRJ2';
  END IF;
  v_host := public.hosts_live_lesson(p_lesson_id);
  RETURN QUERY
  SELECT c.id,
         CASE WHEN le.id IS NOT NULL THEN coalesce(le.preferred_name, le.first_name) || ' ' || le.last_name
              ELSE public.person_name(c.user_id) END,
         p.role = 'host', c.user_id = auth.uid(), c.kind,
         CASE WHEN c.hidden_at IS NULL OR v_host THEN c.body END,
         c.created_at, c.hidden_at IS NOT NULL,
         CASE WHEN c.hidden_at IS NULL THEN c.answer END, public.person_name(c.answered_by), c.answered_at,
         l.chat_enabled
  FROM public.live_lesson_chat c
  JOIN public.live_lessons l ON l.id = c.lesson_id
  JOIN public.live_lesson_participants p ON p.lesson_id = c.lesson_id AND p.user_id = c.user_id
  LEFT JOIN public.learners le ON le.id = p.learner_id
  WHERE c.lesson_id = p_lesson_id AND c.id > p_after_id
  ORDER BY c.id
  LIMIT 300;
END;
$$;
REVOKE ALL ON FUNCTION public.live_chat_messages(uuid, bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.live_chat_messages(uuid, bigint) TO authenticated;

-- Host: answer a learner's question in writing.
CREATE OR REPLACE FUNCTION public.answer_live_question(p_lesson_id uuid, p_message_id bigint, p_answer text)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_answer text := btrim(coalesce(p_answer, ''));
BEGIN
  IF NOT public.hosts_live_lesson(p_lesson_id) THEN
    RAISE EXCEPTION 'Lesson not found' USING ERRCODE = 'LBR03';
  END IF;
  IF char_length(v_answer) NOT BETWEEN 1 AND 1000 THEN
    RAISE EXCEPTION 'Invalid answer' USING ERRCODE = 'LBRC1';
  END IF;
  UPDATE public.live_lesson_chat SET answer = v_answer, answered_by = auth.uid(), answered_at = now()
  WHERE id = p_message_id AND lesson_id = p_lesson_id AND kind = 'question' AND hidden_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Question not found' USING ERRCODE = 'LBR03';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.answer_live_question(uuid, bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.answer_live_question(uuid, bigint, text) TO authenticated;

-- Host: hide a message (kept for the record).
CREATE OR REPLACE FUNCTION public.hide_live_chat(p_lesson_id uuid, p_message_id bigint, p_reason text)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_reason text;
  v_school uuid;
BEGIN
  IF NOT public.hosts_live_lesson(p_lesson_id) THEN
    RAISE EXCEPTION 'Lesson not found' USING ERRCODE = 'LBR03';
  END IF;
  v_reason := public.require_reason(p_reason);
  UPDATE public.live_lesson_chat SET hidden_at = now(), hidden_by = auth.uid(), hidden_reason = v_reason
  WHERE id = p_message_id AND lesson_id = p_lesson_id AND hidden_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Message not found' USING ERRCODE = 'LBR03';
  END IF;
  SELECT institution_id INTO v_school FROM public.live_lessons WHERE id = p_lesson_id;
  INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id, after, reason)
  VALUES (auth.uid(), 'teacher', v_school, 'live_lesson.hide_chat', 'live_lesson', p_lesson_id::text,
          jsonb_build_object('message_id', p_message_id), v_reason);
END;
$$;
REVOKE ALL ON FUNCTION public.hide_live_chat(uuid, bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.hide_live_chat(uuid, bigint, text) TO authenticated;

-- Host: switch learner chat off or on (questions stay open).
CREATE OR REPLACE FUNCTION public.set_live_chat_enabled(p_lesson_id uuid, p_enabled boolean)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_school uuid;
BEGIN
  IF NOT public.hosts_live_lesson(p_lesson_id) THEN
    RAISE EXCEPTION 'Lesson not found' USING ERRCODE = 'LBR03';
  END IF;
  UPDATE public.live_lessons SET chat_enabled = coalesce(p_enabled, true) WHERE id = p_lesson_id
  RETURNING institution_id INTO v_school;
  INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id, after)
  VALUES (auth.uid(), 'teacher', v_school, 'live_lesson.chat_' || CASE WHEN coalesce(p_enabled, true) THEN 'on' ELSE 'off' END,
          'live_lesson', p_lesson_id::text, jsonb_build_object('enabled', coalesce(p_enabled, true)));
END;
$$;
REVOKE ALL ON FUNCTION public.set_live_chat_enabled(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_live_chat_enabled(uuid, boolean) TO authenticated;

-- Safeguarding: a school admin reads a lesson's whole chat (audited).
CREATE OR REPLACE FUNCTION public.school_live_chat(p_lesson_id uuid)
RETURNS TABLE (
  id bigint, sender_name text, kind text, body text, created_at timestamptz, hidden boolean, hidden_reason text,
  answer text
)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
#variable_conflict use_column
DECLARE
  v_school uuid;
BEGIN
  SELECT institution_id INTO v_school FROM public.live_lessons WHERE live_lessons.id = p_lesson_id;
  IF v_school IS NULL OR NOT (public.is_platform_admin() OR public.is_school_admin(v_school)) THEN
    RAISE EXCEPTION 'Lesson not found' USING ERRCODE = 'LBR03';
  END IF;
  INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id)
  VALUES (auth.uid(), public.actor_role_for(v_school), v_school, 'live_lesson.chat_view', 'live_lesson', p_lesson_id::text);
  RETURN QUERY
  SELECT c.id, public.person_name(c.user_id), c.kind, c.body, c.created_at, c.hidden_at IS NOT NULL, c.hidden_reason, c.answer
  FROM public.live_lesson_chat c WHERE c.lesson_id = p_lesson_id ORDER BY c.id;
END;
$$;
REVOKE ALL ON FUNCTION public.school_live_chat(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.school_live_chat(uuid) TO authenticated;
