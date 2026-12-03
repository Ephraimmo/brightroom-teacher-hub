-- P9-08: A parent restores one child's access.
--
-- Needs P9-07 first.
-- Apply through Lovable (see db/pending/README.md). Do not edit drizzle/ by hand.
--
-- A verified parent lifts the PARENT suspension on their own child. It never
-- lifts a school's or the platform's suspension, and it never touches another
-- child. Nothing is created: the same account, records and work come back, and
-- the suspension row is kept with who lifted it and when. If the child still
-- can't learn (another party's suspension is open, or there's no active
-- subscription) the answer says why instead of pretending access is back.
--
-- Error codes the app understands:
--   LBRU2  there's no parent suspension to lift
--   LBR03  not found (or not your child)

CREATE OR REPLACE FUNCTION public.reactivate_my_child(p_learner_id uuid, p_note text)
RETURNS TABLE (scope text, subscribed boolean, suspended boolean, suspended_by text[])
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_open public.learner_suspensions%ROWTYPE;
BEGIN
  IF p_learner_id IS NULL OR NOT public.is_verified_parent(p_learner_id) THEN
    RAISE EXCEPTION 'Learner not found' USING ERRCODE = 'LBR03';
  END IF;
  IF v_note IS NOT NULL AND char_length(v_note) > 500 THEN
    v_note := left(v_note, 500);
  END IF;
  SELECT * INTO v_open FROM public.learner_suspensions
  WHERE learner_id = p_learner_id AND source = 'guardian' AND lifted_at IS NULL
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Nothing to lift' USING ERRCODE = 'LBRU2';
  END IF;
  UPDATE public.learner_suspensions SET lifted_at = now(), lifted_by = auth.uid(), lift_note = v_note
  WHERE id = v_open.id;
  INSERT INTO public.audit_log (actor_user_id, actor_role, action, entity_type, entity_id, after, reason)
  VALUES (auth.uid(), 'self', 'learner.reactivate', 'learner', p_learner_id::text,
          jsonb_build_object('source', 'guardian', 'suspension', v_open.id), v_note);
  PERFORM public.notify_suspension_change(p_learner_id, 'Learning access restored',
    'A parent restored learning access, if nothing else is holding it back.');
  RETURN QUERY SELECT * FROM public.learner_access(p_learner_id);
END;
$$;
REVOKE ALL ON FUNCTION public.reactivate_my_child(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reactivate_my_child(uuid, text) TO authenticated;
