-- P5-08: Whiteboards.
--
-- Needs P2-03 .. P5-07 first.
-- Apply through Lovable (see db/pending/README.md). Do not edit drizzle/ by hand.
--
-- A whiteboard belongs to a staff member at a school. It has pages; each page
-- is saved as drawing data. The owner edits; if shared, the school's other
-- staff can open it read-only. Live classroom access (P5-10, P6) comes later.
--
-- Error codes the app understands:
--   LBRW1  a title or drawing is invalid, or the board has too many pages
--   LBRW2  this page was changed somewhere else; reload it
--   LBR03  not found (or not yours to change)

CREATE TABLE public.whiteboards (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id  uuid NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
  owner_user_id   uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  title           text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 100),
  shared          boolean NOT NULL DEFAULT false,
  archived        boolean NOT NULL DEFAULT false,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX whiteboards_owner_idx ON public.whiteboards (owner_user_id, institution_id);

CREATE TABLE public.whiteboard_pages (
  id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  board_id  uuid NOT NULL REFERENCES public.whiteboards(id) ON DELETE CASCADE,
  position  integer NOT NULL CHECK (position BETWEEN 1 AND 50),
  items     jsonb NOT NULL DEFAULT '[]'::jsonb
            CHECK (jsonb_typeof(items) = 'array' AND jsonb_array_length(items) <= 2000
                   AND octet_length(items::text) <= 1000000),
  version   integer NOT NULL DEFAULT 1,
  UNIQUE (board_id, position) DEFERRABLE INITIALLY DEFERRED
);

ALTER TABLE public.whiteboards ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whiteboard_pages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.whiteboards, public.whiteboard_pages FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.whiteboards, public.whiteboard_pages TO authenticated;
GRANT ALL ON public.whiteboards, public.whiteboard_pages TO service_role;
CREATE POLICY "Own boards and shared boards, school staff only" ON public.whiteboards
  FOR SELECT TO authenticated
  USING (public.is_institution_member(institution_id) AND (owner_user_id = auth.uid() OR shared));
CREATE POLICY "Pages of boards you can see" ON public.whiteboard_pages
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.whiteboards b WHERE b.id = board_id
                 AND public.is_institution_member(b.institution_id)
                 AND (b.owner_user_id = auth.uid() OR b.shared)));

-- The caller's own board, locked; raises LBR03 otherwise.
CREATE OR REPLACE FUNCTION public.own_whiteboard(p_board_id uuid)
RETURNS public.whiteboards
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_b public.whiteboards%ROWTYPE;
BEGIN
  SELECT * INTO v_b FROM public.whiteboards WHERE id = p_board_id FOR UPDATE;
  IF NOT FOUND OR v_b.owner_user_id <> auth.uid() OR NOT public.is_institution_member(v_b.institution_id) THEN
    RAISE EXCEPTION 'Whiteboard not found' USING ERRCODE = 'LBR03';
  END IF;
  RETURN v_b;
END;
$$;
REVOKE ALL ON FUNCTION public.own_whiteboard(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.create_whiteboard(p_institution_id uuid, p_title text)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id uuid;
BEGIN
  IF NOT public.is_institution_member(p_institution_id) THEN
    RAISE EXCEPTION 'Only this school''s staff can do this' USING ERRCODE = '42501';
  END IF;
  IF char_length(btrim(coalesce(p_title, ''))) NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'Invalid title' USING ERRCODE = 'LBRW1';
  END IF;
  INSERT INTO public.whiteboards (institution_id, owner_user_id, title)
  VALUES (p_institution_id, auth.uid(), btrim(p_title)) RETURNING id INTO v_id;
  INSERT INTO public.whiteboard_pages (board_id, position) VALUES (v_id, 1);
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.create_whiteboard(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_whiteboard(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.update_whiteboard(p_board_id uuid, p_title text, p_shared boolean, p_archived boolean)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.own_whiteboard(p_board_id);
  IF char_length(btrim(coalesce(p_title, ''))) NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'Invalid title' USING ERRCODE = 'LBRW1';
  END IF;
  UPDATE public.whiteboards
  SET title = btrim(p_title), shared = coalesce(p_shared, false), archived = coalesce(p_archived, false),
      updated_at = now()
  WHERE id = p_board_id;
END;
$$;
REVOKE ALL ON FUNCTION public.update_whiteboard(uuid, text, boolean, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_whiteboard(uuid, text, boolean, boolean) TO authenticated;

-- Adds a blank page after p_after (0 for the start); returns the new page id.
CREATE OR REPLACE FUNCTION public.add_whiteboard_page(p_board_id uuid, p_after integer)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count integer;
  v_id uuid;
BEGIN
  PERFORM public.own_whiteboard(p_board_id);
  SELECT count(*) INTO v_count FROM public.whiteboard_pages WHERE board_id = p_board_id;
  IF v_count >= 50 THEN
    RAISE EXCEPTION 'A board can have at most 50 pages' USING ERRCODE = 'LBRW1';
  END IF;
  UPDATE public.whiteboard_pages SET position = position + 1
  WHERE board_id = p_board_id AND position > greatest(coalesce(p_after, v_count), 0);
  INSERT INTO public.whiteboard_pages (board_id, position)
  VALUES (p_board_id, least(greatest(coalesce(p_after, v_count), 0), v_count) + 1) RETURNING id INTO v_id;
  UPDATE public.whiteboards SET updated_at = now() WHERE id = p_board_id;
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.add_whiteboard_page(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.add_whiteboard_page(uuid, integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.delete_whiteboard_page(p_page_id uuid)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_page public.whiteboard_pages%ROWTYPE;
BEGIN
  SELECT * INTO v_page FROM public.whiteboard_pages WHERE id = p_page_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Page not found' USING ERRCODE = 'LBR03';
  END IF;
  PERFORM public.own_whiteboard(v_page.board_id);
  IF (SELECT count(*) FROM public.whiteboard_pages WHERE board_id = v_page.board_id) <= 1 THEN
    RAISE EXCEPTION 'A board keeps at least one page' USING ERRCODE = 'LBRW1';
  END IF;
  DELETE FROM public.whiteboard_pages WHERE id = p_page_id;
  UPDATE public.whiteboard_pages SET position = position - 1
  WHERE board_id = v_page.board_id AND position > v_page.position;
  UPDATE public.whiteboards SET updated_at = now() WHERE id = v_page.board_id;
END;
$$;
REVOKE ALL ON FUNCTION public.delete_whiteboard_page(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_whiteboard_page(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.save_whiteboard_page(p_page_id uuid, p_items jsonb, p_version integer)
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_page public.whiteboard_pages%ROWTYPE;
BEGIN
  SELECT * INTO v_page FROM public.whiteboard_pages WHERE id = p_page_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Page not found' USING ERRCODE = 'LBR03';
  END IF;
  PERFORM public.own_whiteboard(v_page.board_id);
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) > 2000
     OR octet_length(p_items::text) > 1000000 THEN
    RAISE EXCEPTION 'Invalid drawing' USING ERRCODE = 'LBRW1';
  END IF;
  IF v_page.version <> coalesce(p_version, 0) THEN
    RAISE EXCEPTION 'Changed somewhere else' USING ERRCODE = 'LBRW2';
  END IF;
  UPDATE public.whiteboard_pages SET items = p_items, version = version + 1 WHERE id = p_page_id;
  UPDATE public.whiteboards SET updated_at = now() WHERE id = v_page.board_id;
  RETURN v_page.version + 1;
END;
$$;
REVOKE ALL ON FUNCTION public.save_whiteboard_page(uuid, jsonb, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_whiteboard_page(uuid, jsonb, integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.school_whiteboards(p_institution_id uuid, p_archived boolean DEFAULT false)
RETURNS TABLE (id uuid, title text, shared boolean, archived boolean, owner_name text, is_mine boolean,
               page_count integer, updated_at timestamptz)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_institution_member(p_institution_id) THEN
    RAISE EXCEPTION 'Only this school''s staff can do this' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT b.id, b.title, b.shared, b.archived, coalesce(nullif(btrim(p.full_name), ''), 'A colleague'),
         b.owner_user_id = auth.uid(),
         (SELECT count(*)::integer FROM public.whiteboard_pages w WHERE w.board_id = b.id),
         b.updated_at
  FROM public.whiteboards b
  LEFT JOIN public.profiles p ON p.id = b.owner_user_id
  WHERE b.institution_id = p_institution_id AND b.archived = coalesce(p_archived, false)
    AND (b.owner_user_id = auth.uid() OR (b.shared AND NOT coalesce(p_archived, false)))
  ORDER BY (b.owner_user_id = auth.uid()) DESC, b.updated_at DESC
  LIMIT 300;
END;
$$;
REVOKE ALL ON FUNCTION public.school_whiteboards(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.school_whiteboards(uuid, boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.whiteboard_page_list(p_board_id uuid)
RETURNS TABLE (id uuid, page_position integer, items jsonb, version integer)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.whiteboards b WHERE b.id = p_board_id
                 AND public.is_institution_member(b.institution_id)
                 AND (b.owner_user_id = auth.uid() OR b.shared)) THEN
    RAISE EXCEPTION 'Whiteboard not found' USING ERRCODE = 'LBR03';
  END IF;
  RETURN QUERY
  SELECT w.id, w.position, w.items, w.version FROM public.whiteboard_pages w
  WHERE w.board_id = p_board_id ORDER BY w.position;
END;
$$;
REVOKE ALL ON FUNCTION public.whiteboard_page_list(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.whiteboard_page_list(uuid) TO authenticated;
