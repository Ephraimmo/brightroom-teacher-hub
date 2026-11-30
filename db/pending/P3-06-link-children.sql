-- P3-06: Link several children to one parent account.
--
-- Needs P2-03 .. P3-05 first.
-- Apply through Lovable (see db/pending/README.md). Do not edit drizzle/ by hand.
-- Tested against Postgres (PGlite) by src/test/db-link-children.test.ts.
--
-- One parent account can be linked to any number of learners, at one school or
-- several; each child stays a separate learner with their own records. There
-- are two ways a link is made:
--
--   1. The school links the learner to the parent's record (P3-05), and the
--      parent confirms that record with their own confirmed email (P3-04).
--   2. The school prints a one-time link code for a learner; the parent signs
--      in, enters the code and says how they're related. The code proves they
--      may see that child. It works once, expires after 14 days, and only the
--      newest code for a learner works. Five wrong codes in an hour lock the
--      parent out for the rest of that hour.
--
-- Codes are stored only as SHA-256 hashes. The audit log never holds a code.
--
-- Results of link_child_with_code() (returned, not raised, so failed tries are
-- counted):  linked | already_linked | invalid | locked
--
-- Error codes the app understands:
--   LBR80  this learner isn't enrolled at your school, so no code can be made
--   LBR82  your account's email isn't confirmed yet
--   LBR03  not found (or not in a school you manage)

CREATE TABLE public.learner_link_codes (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  learner_id      uuid NOT NULL REFERENCES public.learners(id) ON DELETE CASCADE,
  institution_id  uuid NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
  code_hash       text NOT NULL UNIQUE,
  expires_at      timestamptz NOT NULL,
  used_at         timestamptz,
  used_by         uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  revoked_at      timestamptz,
  created_by      uuid,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX learner_link_codes_learner_idx ON public.learner_link_codes (learner_id, institution_id);

CREATE TABLE public.link_code_attempts (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id       uuid NOT NULL,
  succeeded     boolean NOT NULL,
  attempted_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX link_code_attempts_user_idx ON public.link_code_attempts (user_id, attempted_at DESC);

-- Nobody reads these tables directly; the functions below do the work.
ALTER TABLE public.learner_link_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.link_code_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.learner_link_codes, public.link_code_attempts FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.learner_link_codes, public.link_code_attempts TO service_role;

-- 1. Codes ----------------------------------------------------------------------------------
-- What people type: upper-cased, without spaces or dashes.
CREATE OR REPLACE FUNCTION public.normalize_link_code(p_code text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
$$;

CREATE OR REPLACE FUNCTION public.hash_link_code(p_code text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT encode(sha256(convert_to(public.normalize_link_code(p_code), 'UTF8')), 'hex');
$$;

-- Eight characters from an alphabet without look-alikes (no 0/O, 1/I),
-- shown as XXXX-XXXX. The randomness comes from gen_random_uuid(), which uses
-- a cryptographically secure source; 256 is a multiple of 32, so each
-- character is equally likely.
CREATE OR REPLACE FUNCTION public.new_link_code()
RETURNS text
LANGUAGE plpgsql
VOLATILE
AS $$
DECLARE
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_bytes bytea := decode(replace(gen_random_uuid()::text, '-', ''), 'hex');
  v_code text := '';
BEGIN
  FOR i IN 0..7 LOOP
    v_code := v_code || substr(v_alphabet, (get_byte(v_bytes, i) % 32) + 1, 1);
  END LOOP;
  RETURN substr(v_code, 1, 4) || '-' || substr(v_code, 5, 4);
END;
$$;
REVOKE ALL ON FUNCTION public.new_link_code() FROM PUBLIC, anon, authenticated;

-- 2. The school issues, lists and cancels codes ----------------------------------------------
CREATE OR REPLACE FUNCTION public.issue_link_code(p_learner_id uuid, p_institution_id uuid)
RETURNS TABLE (code text, expires_at timestamptz)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_l public.learners%ROWTYPE := public.managed_learner(p_learner_id, p_institution_id);
  v_code text;
  v_expires timestamptz := now() + interval '14 days';
  v_id uuid;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.enrolments e
    WHERE e.learner_id = v_l.id AND e.institution_id = p_institution_id AND e.status = 'active'
  ) THEN
    RAISE EXCEPTION 'Learner is not enrolled here' USING ERRCODE = 'LBR80';
  END IF;

  -- Only the newest code works.
  UPDATE public.learner_link_codes c SET revoked_at = now()
  WHERE c.learner_id = v_l.id AND c.institution_id = p_institution_id
    AND c.used_at IS NULL AND c.revoked_at IS NULL;

  LOOP
    v_code := public.new_link_code();
    BEGIN
      INSERT INTO public.learner_link_codes (learner_id, institution_id, code_hash, expires_at, created_by)
      VALUES (v_l.id, p_institution_id, public.hash_link_code(v_code), v_expires, auth.uid())
      RETURNING id INTO v_id;
      EXIT;
    EXCEPTION WHEN unique_violation THEN
      -- Astronomically unlikely; try another code.
    END;
  END LOOP;

  INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id, after)
  VALUES (auth.uid(), public.actor_role_for(p_institution_id), p_institution_id, 'learner.link_code_issue',
          'learner', v_l.id::text, jsonb_build_object('expires_at', v_expires));
  RETURN QUERY SELECT v_code, v_expires;
END;
$$;
REVOKE ALL ON FUNCTION public.issue_link_code(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.issue_link_code(uuid, uuid) TO authenticated;

-- The open code for a learner, if any (never the code itself).
CREATE OR REPLACE FUNCTION public.learner_open_link_code(p_learner_id uuid, p_institution_id uuid)
RETURNS TABLE (id uuid, created_at timestamptz, expires_at timestamptz)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.require_school_admin(p_institution_id);
  RETURN QUERY
  SELECT c.id, c.created_at, c.expires_at
  FROM public.learner_link_codes c
  WHERE c.learner_id = p_learner_id AND c.institution_id = p_institution_id
    AND c.used_at IS NULL AND c.revoked_at IS NULL AND c.expires_at > now()
  ORDER BY c.created_at DESC
  LIMIT 1;
END;
$$;
REVOKE ALL ON FUNCTION public.learner_open_link_code(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.learner_open_link_code(uuid, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.revoke_link_code(p_code_id uuid)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_c public.learner_link_codes%ROWTYPE;
BEGIN
  SELECT * INTO v_c FROM public.learner_link_codes WHERE id = p_code_id FOR UPDATE;
  IF NOT FOUND OR NOT (public.is_platform_admin() OR public.is_school_admin(v_c.institution_id)) THEN
    RAISE EXCEPTION 'Code not found' USING ERRCODE = 'LBR03';
  END IF;
  IF v_c.used_at IS NOT NULL OR v_c.revoked_at IS NOT NULL THEN RETURN false; END IF;
  UPDATE public.learner_link_codes SET revoked_at = now() WHERE id = v_c.id;
  INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id)
  VALUES (auth.uid(), public.actor_role_for(v_c.institution_id), v_c.institution_id, 'learner.link_code_revoke',
          'learner', v_c.learner_id::text);
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.revoke_link_code(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.revoke_link_code(uuid) TO authenticated;

-- 3. The parent links a child with a code --------------------------------------------------
CREATE OR REPLACE FUNCTION public.link_child_with_code(p_code text, p_relationship public.guardian_relation)
RETURNS TABLE (status text, learner_first_name text, institution_name text)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_user auth.users%ROWTYPE;
  v_c public.learner_link_codes%ROWTYPE;
  v_l public.learners%ROWTYPE;
  v_school text;
  v_guardian uuid;
  v_name text;
  v_first text;
  v_last text;
  v_language text;
BEGIN
  IF v_uid IS NULL OR NOT public.is_account_active(v_uid) THEN
    RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501';
  END IF;
  IF p_relationship IS NULL THEN
    RAISE EXCEPTION 'Choose a relationship' USING ERRCODE = 'LBR60', HINT = 'relationship';
  END IF;
  SELECT * INTO v_user FROM auth.users WHERE id = v_uid;
  IF v_user.email_confirmed_at IS NULL THEN
    RAISE EXCEPTION 'Confirm your email first' USING ERRCODE = 'LBR82';
  END IF;

  IF (SELECT count(*) FROM public.link_code_attempts a
      WHERE a.user_id = v_uid AND NOT a.succeeded AND a.attempted_at > now() - interval '1 hour') >= 5 THEN
    RETURN QUERY SELECT 'locked'::text, NULL::text, NULL::text;
    RETURN;
  END IF;

  SELECT c.* INTO v_c
  FROM public.learner_link_codes c
  JOIN public.institutions i ON i.id = c.institution_id
  WHERE c.code_hash = public.hash_link_code(p_code)
    AND c.used_at IS NULL AND c.revoked_at IS NULL AND c.expires_at > now()
    AND i.status = 'active'
    AND EXISTS (SELECT 1 FROM public.enrolments e
                WHERE e.learner_id = c.learner_id AND e.institution_id = c.institution_id AND e.status = 'active')
  FOR UPDATE OF c;
  IF NOT FOUND THEN
    INSERT INTO public.link_code_attempts (user_id, succeeded) VALUES (v_uid, false);
    RETURN QUERY SELECT 'invalid'::text, NULL::text, NULL::text;
    RETURN;
  END IF;

  SELECT * INTO v_l FROM public.learners WHERE id = v_c.learner_id;
  SELECT name INTO v_school FROM public.institutions WHERE id = v_c.institution_id;

  -- Already linked through one of this parent's records? The code stays unused.
  IF EXISTS (
    SELECT 1 FROM public.learner_guardians lg JOIN public.guardians g ON g.id = lg.guardian_id
    WHERE lg.learner_id = v_l.id AND g.user_id = v_uid AND g.status = 'active'
  ) THEN
    RETURN QUERY SELECT 'already_linked'::text, coalesce(v_l.preferred_name, v_l.first_name), v_school;
    RETURN;
  END IF;

  -- The parent's record at this school: theirs, an unclaimed one with their
  -- email, or a new one made from their profile.
  SELECT g.id INTO v_guardian FROM public.guardians g
  WHERE g.institution_id = v_c.institution_id AND g.user_id = v_uid AND g.status = 'active'
  LIMIT 1;
  IF v_guardian IS NULL THEN
    SELECT g.id INTO v_guardian FROM public.guardians g
    WHERE g.institution_id = v_c.institution_id AND g.user_id IS NULL AND g.status = 'active'
      AND g.email = lower(v_user.email)
    LIMIT 1;
    IF v_guardian IS NOT NULL THEN
      UPDATE public.guardians SET user_id = v_uid, updated_at = now() WHERE id = v_guardian;
    END IF;
  END IF;
  IF v_guardian IS NULL THEN
    SELECT nullif(btrim(p.full_name), ''), p.preferred_language INTO v_name, v_language
    FROM public.profiles p WHERE p.id = v_uid;
    v_name := coalesce(v_name, split_part(v_user.email, '@', 1));
    IF position(' ' IN v_name) > 0 THEN
      v_first := left(regexp_replace(v_name, '\s+\S+$', ''), 80);
      v_last := left(regexp_replace(v_name, '^.*\s', ''), 80);
    ELSE
      v_first := left(v_name, 80);
      v_last := left(v_name, 80);
    END IF;
    INSERT INTO public.guardians (institution_id, user_id, first_name, last_name, relationship, email,
      preferred_language, contact_email, created_by)
    VALUES (v_c.institution_id, v_uid, v_first, v_last, p_relationship, lower(v_user.email),
      coalesce(v_language, 'en'), true, v_uid)
    RETURNING id INTO v_guardian;
  END IF;

  INSERT INTO public.learner_guardians (learner_id, guardian_id, is_primary, relationship, linked_via, created_by)
  VALUES (v_l.id, v_guardian,
          NOT EXISTS (SELECT 1 FROM public.learner_guardians x WHERE x.learner_id = v_l.id AND x.is_primary),
          p_relationship, 'code', v_uid)
  ON CONFLICT (learner_id, guardian_id) DO NOTHING;
  UPDATE public.learner_link_codes SET used_at = now(), used_by = v_uid WHERE id = v_c.id;
  INSERT INTO public.link_code_attempts (user_id, succeeded) VALUES (v_uid, true);

  INSERT INTO public.audit_log (actor_user_id, actor_role, institution_id, action, entity_type, entity_id, after)
  VALUES (v_uid, 'self', v_c.institution_id, 'learner.parent_link', 'learner', v_l.id::text,
          jsonb_build_object('relationship', p_relationship, 'via', 'code'));
  RETURN QUERY SELECT 'linked'::text, coalesce(v_l.preferred_name, v_l.first_name), v_school;
END;
$$;
REVOKE ALL ON FUNCTION public.link_child_with_code(text, public.guardian_relation) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.link_child_with_code(text, public.guardian_relation) TO authenticated;

-- 4. Parents see the relationship on each child ------------------------------------------------
DROP FUNCTION public.my_children();
CREATE OR REPLACE FUNCTION public.my_children()
RETURNS TABLE (
  id uuid, learner_number text, first_name text, last_name text, preferred_name text,
  grade_code text, institution_name text, enrolled boolean, relationship public.guardian_relation
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT DISTINCT ON (l.id) l.id, l.learner_number, l.first_name, l.last_name, l.preferred_name,
         l.grade_code, i.name,
         EXISTS (SELECT 1 FROM public.enrolments e WHERE e.learner_id = l.id AND e.institution_id = i.id AND e.status = 'active'),
         coalesce(lg.relationship, g.relationship)
  FROM public.learner_guardians lg
  JOIN public.guardians g ON g.id = lg.guardian_id
  JOIN public.institutions i ON i.id = g.institution_id
  JOIN public.learners l ON l.id = lg.learner_id
  WHERE g.user_id = auth.uid() AND g.status = 'active' AND i.status = 'active'
    AND public.is_account_active(auth.uid())
  ORDER BY l.id, 8 DESC;
$$;
REVOKE ALL ON FUNCTION public.my_children() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_children() TO authenticated;
