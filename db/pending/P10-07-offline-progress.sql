-- P10-07: Offline resource access, with progress that syncs later.
--
-- Needs P2-03 .. P5-11 first.
-- Apply through Lovable (see db/pending/README.md). Do not edit drizzle/ by hand.
--
-- Learners can keep published resources on their device and tick them off as
-- opened or done while offline. The app sends the ticks when it's back online.
-- This file stores that progress and reconciles it safely:
--   - only for resources the learner can see right now (learner_can_see_resource,
--     P5-04); anything else in a batch is skipped, not an error;
--   - progress only moves forward: 'done' is never replaced by 'opened';
--   - a device's clock can't put a tick in the future (capped at now()).
-- Nothing about exams is stored or cached offline.

CREATE TYPE public.resource_progress_status AS ENUM ('opened', 'done');

CREATE TABLE public.resource_progress (
  user_id      uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  resource_id  uuid NOT NULL REFERENCES public.resources(id) ON DELETE CASCADE,
  status       public.resource_progress_status NOT NULL,
  happened_at  timestamptz NOT NULL,
  synced_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, resource_id)
);

ALTER TABLE public.resource_progress ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.resource_progress FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.resource_progress TO authenticated;
GRANT ALL ON public.resource_progress TO service_role;
CREATE POLICY "Learners read their own progress" ON public.resource_progress
  FOR SELECT TO authenticated USING (user_id = auth.uid());

-- p_items: [{ "resource_id": uuid, "status": "opened"|"done", "at": timestamptz }, ...] (up to 500).
-- Returns how many were accepted.
CREATE OR REPLACE FUNCTION public.sync_resource_progress(p_items jsonb)
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_item jsonb;
  v_resource uuid;
  v_status public.resource_progress_status;
  v_at timestamptz;
  v_count integer := 0;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_account_active(auth.uid()) THEN
    RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501';
  END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) > 500 THEN
    RAISE EXCEPTION 'Invalid progress' USING ERRCODE = 'LBRO1';
  END IF;
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    BEGIN
      v_resource := (v_item ->> 'resource_id')::uuid;
      v_status := (v_item ->> 'status')::public.resource_progress_status;
      v_at := least(coalesce((v_item ->> 'at')::timestamptz, now()), now());
    EXCEPTION WHEN others THEN
      CONTINUE;  -- a malformed entry is skipped
    END;
    IF v_resource IS NULL OR v_status IS NULL OR NOT public.learner_can_see_resource(v_resource) THEN
      CONTINUE;
    END IF;
    INSERT INTO public.resource_progress (user_id, resource_id, status, happened_at)
    VALUES (auth.uid(), v_resource, v_status, v_at)
    ON CONFLICT (user_id, resource_id) DO UPDATE
      SET status = CASE WHEN resource_progress.status = 'done' THEN 'done'::public.resource_progress_status
                        ELSE EXCLUDED.status END,
          happened_at = greatest(resource_progress.happened_at, EXCLUDED.happened_at),
          synced_at = now();
    v_count := v_count + 1;
  END LOOP;
  RETURN v_count;
END;
$$;
REVOKE ALL ON FUNCTION public.sync_resource_progress(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sync_resource_progress(jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.my_resource_progress()
RETURNS TABLE (resource_id uuid, status public.resource_progress_status, happened_at timestamptz)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p.resource_id, p.status, p.happened_at FROM public.resource_progress p
  WHERE p.user_id = auth.uid() AND public.learner_can_see_resource(p.resource_id);
$$;
REVOKE ALL ON FUNCTION public.my_resource_progress() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_resource_progress() TO authenticated;
