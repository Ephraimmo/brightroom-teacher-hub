-- P5-10 and P6-12: The whiteboard in a live lesson.
--
-- Needs P5-08 (whiteboards) and P6-08 (in_live_lesson) first.
-- Apply through Lovable (see db/pending/README.md). Do not edit drizzle/ by hand.
--
-- A teacher attaches one of their own whiteboards to a live lesson and can
-- PRESENT it: everyone admitted to the lesson then sees the page the teacher is
-- on. While the teacher draws, the changes travel to everyone as small
-- messages in the LiveKit room (see src/domain/live-board.ts), each with a
-- sequence number so they are applied in order. The page itself is also saved
-- in the database as the teacher draws (the normal whiteboard autosave), and
-- live_board_state() returns the saved page, so a learner who joins late,
-- reconnects, or misses a message gets the current board straight away.
--
-- Only the teacher draws (one writer), so there are no conflicting edits to
-- reconcile; the version number on the page still guards against two of the
-- teacher's own devices overwriting each other.
--
-- Permissions: only the lesson's host can attach, present or change the board,
-- and only a board they own at the lesson's school. Learners see the board
-- only while it is being presented; they can never change it.
--
-- Error codes the app understands:
--   LBRB5  there's no board attached, or the page doesn't exist
--   LBR03  not found (or you don't host this lesson / the board isn't yours)

ALTER TABLE public.live_lessons
  ADD COLUMN board_id uuid REFERENCES public.whiteboards(id) ON DELETE SET NULL,
  ADD COLUMN board_position integer NOT NULL DEFAULT 1 CHECK (board_position BETWEEN 1 AND 50),
  ADD COLUMN board_presenting boolean NOT NULL DEFAULT false;

-- The host's own boards at the lesson's school.
CREATE OR REPLACE FUNCTION public.my_boards_for_lesson(p_lesson_id uuid)
RETURNS TABLE (id uuid, title text, page_count integer)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
#variable_conflict use_column
DECLARE
  v_school uuid;
BEGIN
  IF NOT public.hosts_live_lesson(p_lesson_id) THEN
    RAISE EXCEPTION 'Lesson not found' USING ERRCODE = 'LBR03';
  END IF;
  SELECT institution_id INTO v_school FROM public.live_lessons WHERE live_lessons.id = p_lesson_id;
  RETURN QUERY
  SELECT b.id, b.title, (SELECT count(*)::integer FROM public.whiteboard_pages p WHERE p.board_id = b.id)
  FROM public.whiteboards b
  WHERE b.institution_id = v_school AND b.owner_user_id = auth.uid() AND NOT b.archived
  ORDER BY b.updated_at DESC;
END;
$$;
REVOKE ALL ON FUNCTION public.my_boards_for_lesson(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_boards_for_lesson(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.set_live_board(p_lesson_id uuid, p_board_id uuid)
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
  SELECT institution_id INTO v_school FROM public.live_lessons WHERE id = p_lesson_id;
  IF p_board_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.whiteboards b
    WHERE b.id = p_board_id AND b.owner_user_id = auth.uid() AND b.institution_id = v_school AND NOT b.archived
  ) THEN
    RAISE EXCEPTION 'Board not found' USING ERRCODE = 'LBR03';
  END IF;
  UPDATE public.live_lessons SET board_id = p_board_id, board_position = 1, board_presenting = false, updated_at = now()
  WHERE id = p_lesson_id;
  INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id, after)
  VALUES (auth.uid(), 'teacher', v_school, 'live_lesson.board', 'live_lesson', p_lesson_id::text,
          jsonb_build_object('board_id', p_board_id));
END;
$$;
REVOKE ALL ON FUNCTION public.set_live_board(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_live_board(uuid, uuid) TO authenticated;

-- Start or stop presenting, and say which page everyone should see.
CREATE OR REPLACE FUNCTION public.present_live_board(p_lesson_id uuid, p_presenting boolean, p_position integer)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_l public.live_lessons%ROWTYPE;
BEGIN
  IF NOT public.hosts_live_lesson(p_lesson_id) THEN
    RAISE EXCEPTION 'Lesson not found' USING ERRCODE = 'LBR03';
  END IF;
  SELECT * INTO v_l FROM public.live_lessons WHERE id = p_lesson_id;
  IF v_l.board_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.whiteboard_pages p WHERE p.board_id = v_l.board_id AND p.position = coalesce(p_position, v_l.board_position)
  ) THEN
    RAISE EXCEPTION 'No such board page' USING ERRCODE = 'LBRB5';
  END IF;
  UPDATE public.live_lessons
  SET board_presenting = coalesce(p_presenting, false), board_position = coalesce(p_position, board_position), updated_at = now()
  WHERE id = p_lesson_id;
END;
$$;
REVOKE ALL ON FUNCTION public.present_live_board(uuid, boolean, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.present_live_board(uuid, boolean, integer) TO authenticated;

-- The board as it is now: for the host always, for learners only while presented.
-- No row means there's nothing to show.
CREATE OR REPLACE FUNCTION public.live_board_state(p_lesson_id uuid)
RETURNS TABLE (
  board_id uuid, title text, presenting boolean, position integer, page_id uuid, items jsonb, version integer,
  page_count integer
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
#variable_conflict use_column
DECLARE
  v_l public.live_lessons%ROWTYPE;
  v_host boolean;
BEGIN
  IF NOT public.in_live_lesson(p_lesson_id) THEN
    RAISE EXCEPTION 'You''re not in this lesson' USING ERRCODE = 'LBRJ2';
  END IF;
  v_host := public.hosts_live_lesson(p_lesson_id);
  SELECT * INTO v_l FROM public.live_lessons WHERE id = p_lesson_id;
  IF v_l.board_id IS NULL OR (NOT v_l.board_presenting AND NOT v_host) THEN
    RETURN;
  END IF;
  RETURN QUERY
  SELECT b.id, b.title, v_l.board_presenting, v_l.board_position, p.id, p.items, p.version,
         (SELECT count(*)::integer FROM public.whiteboard_pages x WHERE x.board_id = b.id)
  FROM public.whiteboards b
  JOIN public.whiteboard_pages p ON p.board_id = b.id AND p.position = v_l.board_position
  WHERE b.id = v_l.board_id;
END;
$$;
REVOKE ALL ON FUNCTION public.live_board_state(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.live_board_state(uuid) TO authenticated;
