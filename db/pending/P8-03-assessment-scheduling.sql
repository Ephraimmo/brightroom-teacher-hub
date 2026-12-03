-- P8-03: Examination scheduling and access rules.
--
-- Needs P8-02 first. Apply through Lovable (see db/pending/README.md).
-- Not yet covered by automated tests.
--
-- A sitting schedules a published assessment for one class: when it opens
-- and closes, and how late a learner may still start. Times are stored as
-- timestamptz (absolute instants); the app enters them in school time
-- (Africa/Johannesburg, +02:00, no daylight saving).
--
-- Eligible learners are the class's current members, minus anyone the teacher
-- excludes. A learner may get extra minutes (an accommodation). Each sitting
-- keeps the assessment version it was scheduled with, so reopening and
-- republishing the assessment doesn't change a sitting already scheduled.
--
-- sitting_access() is the single access rule the exam screens (P8-04) use:
--   not_eligible | upcoming | open | late_closed | closed | cancelled
--
-- Error codes the app understands:
--   LBRS1  a detail is invalid (HINT names it)
--   LBRS2  the assessment isn't published
--   LBRS3  that class is for another grade, or you don't teach it this subject
--   LBRS4  the sitting has started; it can only be cancelled or have its close moved later
--   LBR03  not found

CREATE TABLE public.assessment_sittings (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assessment_id       uuid NOT NULL REFERENCES public.assessments(id) ON DELETE CASCADE,
  assessment_version  integer NOT NULL,
  class_id            uuid NOT NULL REFERENCES public.classes(id) ON DELETE CASCADE,
  institution_id      uuid NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
  opens_at            timestamptz NOT NULL,
  closes_at           timestamptz NOT NULL,
  -- Minutes after opening during which a learner may still start; NULL = until it closes.
  late_entry_minutes  integer CHECK (late_entry_minutes IS NULL OR late_entry_minutes BETWEEN 0 AND 1440),
  cancelled_at        timestamptz,
  created_by          uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CHECK (closes_at > opens_at),
  FOREIGN KEY (assessment_id, assessment_version) REFERENCES public.assessment_versions (assessment_id, version)
);
CREATE INDEX assessment_sittings_class_idx ON public.assessment_sittings (class_id, opens_at);
CREATE INDEX assessment_sittings_assessment_idx ON public.assessment_sittings (assessment_id);

CREATE TABLE public.sitting_adjustments (
  sitting_id     uuid NOT NULL REFERENCES public.assessment_sittings(id) ON DELETE CASCADE,
  learner_id     uuid NOT NULL REFERENCES public.learners(id) ON DELETE CASCADE,
  extra_minutes  integer NOT NULL DEFAULT 0 CHECK (extra_minutes BETWEEN 0 AND 600),
  excluded       boolean NOT NULL DEFAULT false,
  note           text CHECK (note IS NULL OR char_length(note) <= 200),
  updated_by     uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (sitting_id, learner_id)
);

ALTER TABLE public.assessment_sittings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sitting_adjustments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.assessment_sittings, public.sitting_adjustments FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.assessment_sittings, public.sitting_adjustments TO service_role;

-- Staff who may schedule this assessment for this class.
CREATE OR REPLACE FUNCTION public.can_schedule_sitting(p_assessment_id uuid, p_class_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.assessments a
    JOIN public.classes c ON c.id = p_class_id AND c.institution_id = a.institution_id
    WHERE a.id = p_assessment_id
      AND c.grade_code = a.grade_code
      AND (public.is_school_admin(a.institution_id)
           OR (public.can_manage_assessment(a.id) AND public.teaches_class_subject(c.id, a.subject_code)))
  );
$$;
REVOKE ALL ON FUNCTION public.can_schedule_sitting(uuid, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.sitting_eligible(p_sitting_id uuid, p_learner_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.assessment_sittings st
    JOIN public.class_memberships m ON m.class_id = st.class_id AND m.learner_id = p_learner_id
    WHERE st.id = p_sitting_id
      AND m.started_on <= (st.closes_at AT TIME ZONE 'Africa/Johannesburg')::date
      AND (m.ended_on IS NULL OR m.ended_on >= (st.opens_at AT TIME ZONE 'Africa/Johannesburg')::date)
      AND NOT coalesce((SELECT excluded FROM public.sitting_adjustments a
                        WHERE a.sitting_id = st.id AND a.learner_id = p_learner_id), false)
  );
$$;
REVOKE ALL ON FUNCTION public.sitting_eligible(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- The access rule, for one learner at one moment.
CREATE OR REPLACE FUNCTION public.sitting_access(p_sitting_id uuid, p_learner_id uuid, p_at timestamptz DEFAULT now())
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT CASE
    WHEN st.id IS NULL OR NOT public.sitting_eligible(st.id, p_learner_id) THEN 'not_eligible'
    WHEN st.cancelled_at IS NOT NULL THEN 'cancelled'
    WHEN p_at < st.opens_at THEN 'upcoming'
    WHEN p_at >= st.closes_at THEN 'closed'
    WHEN st.late_entry_minutes IS NOT NULL
         AND p_at > st.opens_at + make_interval(mins => st.late_entry_minutes) THEN 'late_closed'
    ELSE 'open'
  END
  FROM (SELECT 1) one
  LEFT JOIN public.assessment_sittings st ON st.id = p_sitting_id;
$$;
REVOKE ALL ON FUNCTION public.sitting_access(uuid, uuid, timestamptz) FROM PUBLIC, anon, authenticated;

-- Minutes the learner gets: the assessment's duration plus any extra time.
CREATE OR REPLACE FUNCTION public.sitting_minutes(p_sitting_id uuid, p_learner_id uuid)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT (v.content->>'duration_minutes')::integer
         + coalesce((SELECT extra_minutes FROM public.sitting_adjustments a
                     WHERE a.sitting_id = st.id AND a.learner_id = p_learner_id), 0)
  FROM public.assessment_sittings st
  JOIN public.assessment_versions v ON v.assessment_id = st.assessment_id AND v.version = st.assessment_version
  WHERE st.id = p_sitting_id;
$$;
REVOKE ALL ON FUNCTION public.sitting_minutes(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- Create (p_sitting_id NULL) or change a sitting.
CREATE OR REPLACE FUNCTION public.schedule_sitting(
  p_sitting_id uuid,
  p_assessment_id uuid,
  p_class_id uuid,
  p_opens_at timestamptz,
  p_closes_at timestamptz,
  p_late_entry_minutes integer
)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_a public.assessments%ROWTYPE;
  v_old public.assessment_sittings%ROWTYPE;
  v_id uuid := p_sitting_id;
BEGIN
  SELECT * INTO v_a FROM public.assessments WHERE id = p_assessment_id;
  IF NOT FOUND OR NOT public.is_institution_member(v_a.institution_id) THEN
    RAISE EXCEPTION 'Assessment not found' USING ERRCODE = 'LBR03';
  END IF;
  IF p_sitting_id IS NOT NULL THEN
    SELECT * INTO v_old FROM public.assessment_sittings WHERE id = p_sitting_id FOR UPDATE;
    IF NOT FOUND OR v_old.assessment_id <> p_assessment_id
       OR NOT public.can_schedule_sitting(p_assessment_id, v_old.class_id) THEN
      RAISE EXCEPTION 'Sitting not found' USING ERRCODE = 'LBR03';
    END IF;
    IF v_old.cancelled_at IS NOT NULL THEN
      RAISE EXCEPTION 'Sitting cancelled' USING ERRCODE = 'LBRS4';
    END IF;
    -- Once open, only the close time may move, and only later.
    IF v_old.opens_at <= now() AND (
         p_class_id <> v_old.class_id OR p_opens_at <> v_old.opens_at
         OR p_late_entry_minutes IS DISTINCT FROM v_old.late_entry_minutes
         OR p_closes_at < v_old.closes_at) THEN
      RAISE EXCEPTION 'Sitting has started' USING ERRCODE = 'LBRS4';
    END IF;
  ELSIF v_a.status <> 'published' OR v_a.version = 0 THEN
    RAISE EXCEPTION 'Publish it first' USING ERRCODE = 'LBRS2';
  END IF;
  IF NOT public.can_schedule_sitting(p_assessment_id, p_class_id) THEN
    RAISE EXCEPTION 'Not your class' USING ERRCODE = 'LBRS3';
  END IF;
  IF p_opens_at IS NULL OR p_closes_at IS NULL OR p_closes_at <= p_opens_at THEN
    RAISE EXCEPTION 'Close after it opens' USING ERRCODE = 'LBRS1', HINT = 'closes_at';
  END IF;
  IF p_closes_at - p_opens_at > interval '30 days' THEN
    RAISE EXCEPTION 'Window too long' USING ERRCODE = 'LBRS1', HINT = 'closes_at';
  END IF;
  IF p_sitting_id IS NULL AND p_closes_at <= now() THEN
    RAISE EXCEPTION 'Closes in the past' USING ERRCODE = 'LBRS1', HINT = 'closes_at';
  END IF;
  IF p_late_entry_minutes IS NOT NULL AND p_late_entry_minutes NOT BETWEEN 0 AND 1440 THEN
    RAISE EXCEPTION 'Invalid late entry' USING ERRCODE = 'LBRS1', HINT = 'late_entry';
  END IF;

  IF v_id IS NULL THEN
    INSERT INTO public.assessment_sittings (assessment_id, assessment_version, class_id, institution_id,
                                            opens_at, closes_at, late_entry_minutes, created_by)
    VALUES (v_a.id, v_a.version, p_class_id, v_a.institution_id, p_opens_at, p_closes_at,
            p_late_entry_minutes, auth.uid())
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.assessment_sittings SET class_id = p_class_id, opens_at = p_opens_at, closes_at = p_closes_at,
      late_entry_minutes = p_late_entry_minutes, updated_at = now()
    WHERE id = v_id;
  END IF;
  PERFORM public.assessment_audit(v_a.institution_id,
    CASE WHEN p_sitting_id IS NULL THEN 'assessment.schedule' ELSE 'assessment.reschedule' END, v_a.id,
    jsonb_build_object('sitting', v_id, 'class', p_class_id, 'opens_at', p_opens_at, 'closes_at', p_closes_at,
                       'late_entry_minutes', p_late_entry_minutes));
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.schedule_sitting(uuid, uuid, uuid, timestamptz, timestamptz, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.schedule_sitting(uuid, uuid, uuid, timestamptz, timestamptz, integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.cancel_sitting(p_sitting_id uuid)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_st public.assessment_sittings%ROWTYPE;
BEGIN
  SELECT * INTO v_st FROM public.assessment_sittings WHERE id = p_sitting_id FOR UPDATE;
  IF NOT FOUND OR NOT public.can_schedule_sitting(v_st.assessment_id, v_st.class_id) THEN
    RAISE EXCEPTION 'Sitting not found' USING ERRCODE = 'LBR03';
  END IF;
  IF v_st.cancelled_at IS NOT NULL THEN RETURN false; END IF;
  UPDATE public.assessment_sittings SET cancelled_at = now(), updated_at = now() WHERE id = v_st.id;
  PERFORM public.assessment_audit(v_st.institution_id, 'assessment.cancel_sitting', v_st.assessment_id,
    jsonb_build_object('sitting', v_st.id));
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.cancel_sitting(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_sitting(uuid) TO authenticated;

-- Extra time or exclusion for one learner in the class.
CREATE OR REPLACE FUNCTION public.set_sitting_adjustment(
  p_sitting_id uuid,
  p_learner_id uuid,
  p_extra_minutes integer,
  p_excluded boolean,
  p_note text
)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_st public.assessment_sittings%ROWTYPE;
BEGIN
  SELECT * INTO v_st FROM public.assessment_sittings WHERE id = p_sitting_id;
  IF NOT FOUND OR NOT public.can_schedule_sitting(v_st.assessment_id, v_st.class_id) THEN
    RAISE EXCEPTION 'Sitting not found' USING ERRCODE = 'LBR03';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.class_memberships
                 WHERE class_id = v_st.class_id AND learner_id = p_learner_id) THEN
    RAISE EXCEPTION 'Not in this class' USING ERRCODE = 'LBRS1', HINT = 'learner';
  END IF;
  IF p_extra_minutes IS NULL OR p_extra_minutes NOT BETWEEN 0 AND 600 THEN
    RAISE EXCEPTION 'Invalid extra time' USING ERRCODE = 'LBRS1', HINT = 'extra_minutes';
  END IF;
  INSERT INTO public.sitting_adjustments (sitting_id, learner_id, extra_minutes, excluded, note, updated_by)
  VALUES (v_st.id, p_learner_id, p_extra_minutes, coalesce(p_excluded, false),
          nullif(btrim(coalesce(p_note, '')), ''), auth.uid())
  ON CONFLICT (sitting_id, learner_id) DO UPDATE SET extra_minutes = EXCLUDED.extra_minutes,
    excluded = EXCLUDED.excluded, note = EXCLUDED.note, updated_by = auth.uid(), updated_at = now();
  PERFORM public.assessment_audit(v_st.institution_id, 'assessment.adjust_sitting', v_st.assessment_id,
    jsonb_build_object('sitting', v_st.id, 'learner', p_learner_id, 'extra_minutes', p_extra_minutes,
                       'excluded', coalesce(p_excluded, false)));
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.set_sitting_adjustment(uuid, uuid, integer, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_sitting_adjustment(uuid, uuid, integer, boolean, text) TO authenticated;

-- Staff view: an assessment's sittings with the learners and their adjustments.
CREATE OR REPLACE FUNCTION public.assessment_sittings_for(p_assessment_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_a public.assessments%ROWTYPE;
BEGIN
  SELECT * INTO v_a FROM public.assessments WHERE id = p_assessment_id;
  IF NOT FOUND OR NOT public.is_institution_member(v_a.institution_id)
     OR NOT public.can_add_resource(v_a.institution_id, v_a.grade_code, v_a.subject_code) THEN
    RAISE EXCEPTION 'Assessment not found' USING ERRCODE = 'LBR03';
  END IF;
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'id', st.id, 'class_id', st.class_id, 'class_name', c.name, 'version', st.assessment_version,
      'opens_at', st.opens_at, 'closes_at', st.closes_at, 'late_entry_minutes', st.late_entry_minutes,
      'cancelled', st.cancelled_at IS NOT NULL,
      'can_manage', public.can_schedule_sitting(st.assessment_id, st.class_id),
      'learners', coalesce((
        SELECT jsonb_agg(jsonb_build_object(
          'learner_id', l.id,
          'name', coalesce(nullif(btrim(l.preferred_name), ''), l.first_name) || ' ' || l.last_name,
          'extra_minutes', coalesce(ad.extra_minutes, 0),
          'excluded', coalesce(ad.excluded, false),
          'note', ad.note) ORDER BY l.last_name, l.first_name)
        FROM public.class_memberships m
        JOIN public.learners l ON l.id = m.learner_id
        LEFT JOIN public.sitting_adjustments ad ON ad.sitting_id = st.id AND ad.learner_id = l.id
        WHERE m.class_id = st.class_id AND m.ended_on IS NULL), '[]'::jsonb))
      ORDER BY st.opens_at)
    FROM public.assessment_sittings st
    JOIN public.classes c ON c.id = st.class_id
    WHERE st.assessment_id = v_a.id
  ), '[]'::jsonb);
END;
$$;
REVOKE ALL ON FUNCTION public.assessment_sittings_for(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.assessment_sittings_for(uuid) TO authenticated;

-- Learner view: my scheduled tests and exams and whether I can start now.
CREATE OR REPLACE FUNCTION public.my_sittings()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_learner uuid := public.my_learner_id();
BEGIN
  IF v_learner IS NULL THEN RETURN '[]'::jsonb; END IF;
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'id', st.id, 'title', v.content->>'title', 'kind', v.content->>'kind',
      'subject_name', s.name, 'instructions', v.content->>'instructions',
      'duration_minutes', public.sitting_minutes(st.id, v_learner),
      'total_marks', (v.content->>'total_marks')::integer,
      'question_count', jsonb_array_length(v.content->'questions'),
      'opens_at', st.opens_at, 'closes_at', st.closes_at, 'late_entry_minutes', st.late_entry_minutes,
      'access', public.sitting_access(st.id, v_learner)) ORDER BY st.opens_at)
    FROM public.assessment_sittings st
    JOIN public.assessments a ON a.id = st.assessment_id
    JOIN public.assessment_versions v ON v.assessment_id = st.assessment_id AND v.version = st.assessment_version
    JOIN public.subjects s ON s.code = a.subject_code
    WHERE public.sitting_eligible(st.id, v_learner)
      AND st.closes_at > now() - interval '30 days'
  ), '[]'::jsonb);
END;
$$;
REVOKE ALL ON FUNCTION public.my_sittings() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_sittings() TO authenticated;

-- Classes the caller may schedule this assessment for (current year, same grade).
CREATE OR REPLACE FUNCTION public.sitting_classes(p_assessment_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name) ORDER BY c.name), '[]'::jsonb)
  FROM public.assessments a
  JOIN public.classes c ON c.institution_id = a.institution_id AND c.grade_code = a.grade_code
  WHERE a.id = p_assessment_id AND c.status = 'active'
    AND public.can_schedule_sitting(a.id, c.id);
$$;
REVOKE ALL ON FUNCTION public.sitting_classes(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sitting_classes(uuid) TO authenticated;
