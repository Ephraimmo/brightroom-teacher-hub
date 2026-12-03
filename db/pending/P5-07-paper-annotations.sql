-- P5-07: Annotations over question papers.
--
-- Needs P2-03 .. P5-05 first.
-- Apply through Lovable (see db/pending/README.md). Do not edit drizzle/ by hand.
--
-- Each staff member has their own drawing layer for each page of a paper. It
-- is saved as data (shapes and strokes), separate from the original file,
-- which is never changed. A layer can be shared with the school's other staff,
-- who see it read-only. Learners never see papers or annotations.
--
-- A page is identified by the file's position in the paper (1 for a single PDF)
-- and the page number within that file (1 for a picture).
--
-- Error codes the app understands:
--   LBRA1  the drawing is invalid or too big
--   LBRA2  this layer was changed somewhere else; reload it
--   LBR03  not found (or not your school's paper)

CREATE TABLE public.paper_annotations (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  paper_id        uuid NOT NULL REFERENCES public.question_papers(id) ON DELETE CASCADE,
  institution_id  uuid NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
  owner_user_id   uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  file_position   integer NOT NULL CHECK (file_position BETWEEN 1 AND 40),
  page            integer NOT NULL CHECK (page BETWEEN 1 AND 500),
  items           jsonb NOT NULL DEFAULT '[]'::jsonb
                  CHECK (jsonb_typeof(items) = 'array' AND jsonb_array_length(items) <= 2000
                         AND octet_length(items::text) <= 1000000),
  shared          boolean NOT NULL DEFAULT false,
  version         integer NOT NULL DEFAULT 1,
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (paper_id, file_position, page, owner_user_id)
);

ALTER TABLE public.paper_annotations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.paper_annotations FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.paper_annotations TO authenticated;
GRANT ALL ON public.paper_annotations TO service_role;
CREATE POLICY "Own layers and shared layers, school staff only" ON public.paper_annotations
  FOR SELECT TO authenticated
  USING (public.is_institution_member(institution_id) AND (owner_user_id = auth.uid() OR shared));

CREATE OR REPLACE FUNCTION public.paper_page_annotations(p_paper_id uuid, p_file_position integer, p_page integer)
RETURNS TABLE (owner_user_id uuid, owner_name text, is_mine boolean, items jsonb, shared boolean, version integer)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_school uuid;
BEGIN
  SELECT institution_id INTO v_school FROM public.question_papers q WHERE q.id = p_paper_id;
  IF v_school IS NULL OR NOT public.is_institution_member(v_school) THEN
    RAISE EXCEPTION 'Paper not found' USING ERRCODE = 'LBR03';
  END IF;
  RETURN QUERY
  SELECT a.owner_user_id, coalesce(nullif(btrim(p.full_name), ''), 'A colleague'),
         a.owner_user_id = auth.uid(), a.items, a.shared, a.version
  FROM public.paper_annotations a
  LEFT JOIN public.profiles p ON p.id = a.owner_user_id
  WHERE a.paper_id = p_paper_id AND a.file_position = p_file_position AND a.page = p_page
    AND (a.owner_user_id = auth.uid() OR a.shared)
  ORDER BY (a.owner_user_id = auth.uid()) DESC, 2;
END;
$$;
REVOKE ALL ON FUNCTION public.paper_page_annotations(uuid, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.paper_page_annotations(uuid, integer, integer) TO authenticated;

-- p_version: the version the caller last saw (0 for a new layer). Returns the new version.
CREATE OR REPLACE FUNCTION public.save_paper_annotations(
  p_paper_id uuid, p_file_position integer, p_page integer,
  p_items jsonb, p_shared boolean, p_version integer
)
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_school uuid;
  v_current integer;
BEGIN
  SELECT institution_id INTO v_school FROM public.question_papers q WHERE q.id = p_paper_id;
  IF v_school IS NULL OR NOT public.is_institution_member(v_school) THEN
    RAISE EXCEPTION 'Paper not found' USING ERRCODE = 'LBR03';
  END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) > 2000
     OR octet_length(p_items::text) > 1000000
     OR NOT EXISTS (SELECT 1 FROM public.question_paper_files f
                    WHERE f.paper_id = p_paper_id AND f.position = p_file_position)
     OR p_page IS NULL OR p_page NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION 'Invalid drawing' USING ERRCODE = 'LBRA1';
  END IF;

  SELECT version INTO v_current FROM public.paper_annotations
  WHERE paper_id = p_paper_id AND file_position = p_file_position AND page = p_page
    AND owner_user_id = auth.uid()
  FOR UPDATE;
  IF coalesce(v_current, 0) <> coalesce(p_version, 0) THEN
    RAISE EXCEPTION 'Changed somewhere else' USING ERRCODE = 'LBRA2';
  END IF;

  IF v_current IS NULL THEN
    INSERT INTO public.paper_annotations
      (paper_id, institution_id, owner_user_id, file_position, page, items, shared)
    VALUES (p_paper_id, v_school, auth.uid(), p_file_position, p_page, p_items, coalesce(p_shared, false));
    RETURN 1;
  END IF;
  UPDATE public.paper_annotations
  SET items = p_items, shared = coalesce(p_shared, false), version = v_current + 1, updated_at = now()
  WHERE paper_id = p_paper_id AND file_position = p_file_position AND page = p_page
    AND owner_user_id = auth.uid();
  RETURN v_current + 1;
END;
$$;
REVOKE ALL ON FUNCTION public.save_paper_annotations(uuid, integer, integer, jsonb, boolean, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_paper_annotations(uuid, integer, integer, jsonb, boolean, integer) TO authenticated;
