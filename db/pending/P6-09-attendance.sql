-- P6-09: Live attendance and connection tracking.
--
-- Needs P6-03, P6-08 first.
-- Apply through Lovable (see db/pending/README.md). Do not edit drizzle/ by hand.
--
-- Attendance comes from LiveKit's own join and leave reports, which reach the
-- server at /api/webhooks/livekit and are verified with the project's API
-- secret. It never comes from the learner's browser, so it can't be faked or
-- skipped. Each report is stored as a presence interval. The same report
-- arriving twice, or a reconnect that overlaps an open interval, changes
-- nothing; when attendance is worked out, overlapping intervals are merged so
-- time is counted once (see src/domain/attendance.ts, which mirrors this).
--
-- Status: present (in the room for at least half the lesson, arriving within
-- 5 minutes of the start), late (the same, but arriving later), partial (in the
-- room for less than half) or absent. Time outside the scheduled lesson isn't
-- counted. "Logged in" and "taking part" are different: the chat and question
-- counts show participation, as indicators for the teacher, not scores.
--
-- Who sees it: the lesson's host and the school's admins. Learners' and
-- parents' views come with the results screens.
--
-- Error codes the app understands:
--   LBR03  not found (or not your lesson)

CREATE TABLE public.live_presence (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  lesson_id   uuid NOT NULL REFERENCES public.live_lessons(id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  joined_at   timestamptz NOT NULL,
  left_at     timestamptz,
  -- LiveKit's id for the join report, so a repeat delivery is recognised.
  join_event_id  text UNIQUE,
  left_event_id  text UNIQUE,
  CHECK (left_at IS NULL OR left_at >= joined_at)
);
CREATE INDEX live_presence_lesson_idx ON public.live_presence (lesson_id, user_id);
-- At most one open interval per person per lesson: a repeated join while still in the room does nothing.
CREATE UNIQUE INDEX live_presence_one_open_idx ON public.live_presence (lesson_id, user_id) WHERE left_at IS NULL;

ALTER TABLE public.live_presence ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.live_presence FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.live_presence TO service_role;

-- Server only: LiveKit says someone joined or left. Safe to call twice.
CREATE OR REPLACE FUNCTION public.record_lesson_presence(
  p_event_id text, p_lesson_id uuid, p_user_id uuid, p_event text, p_at timestamptz
)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- Only people who were let into this lesson can have attendance; ignore anything else.
  IF NOT EXISTS (SELECT 1 FROM public.live_lesson_participants p
                 WHERE p.lesson_id = p_lesson_id AND p.user_id = p_user_id AND p.admitted_at IS NOT NULL) THEN
    RETURN;
  END IF;
  IF p_event = 'joined' THEN
    INSERT INTO public.live_presence (lesson_id, user_id, joined_at, join_event_id)
    VALUES (p_lesson_id, p_user_id, p_at, p_event_id)
    ON CONFLICT DO NOTHING;
  ELSIF p_event = 'left' THEN
    UPDATE public.live_presence SET left_at = greatest(p_at, joined_at), left_event_id = p_event_id
    WHERE lesson_id = p_lesson_id AND user_id = p_user_id AND left_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM public.live_presence x WHERE x.left_event_id = p_event_id);
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.record_lesson_presence(text, uuid, uuid, text, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_lesson_presence(text, uuid, uuid, text, timestamptz) TO service_role;

-- Server only: the room closed, so everyone still in it left.
CREATE OR REPLACE FUNCTION public.close_lesson_presence(p_lesson_id uuid, p_at timestamptz)
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count integer;
BEGIN
  UPDATE public.live_presence SET left_at = greatest(p_at, joined_at)
  WHERE lesson_id = p_lesson_id AND left_at IS NULL;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;
REVOKE ALL ON FUNCTION public.close_lesson_presence(uuid, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.close_lesson_presence(uuid, timestamptz) TO service_role;

-- The lesson's attendance: every learner currently in the class, with their status.
CREATE OR REPLACE FUNCTION public.live_lesson_attendance(p_lesson_id uuid)
RETURNS TABLE (
  learner_id uuid, name text, status text, minutes integer, first_joined_at timestamptz,
  reconnects integer, messages integer, questions integer
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
#variable_conflict use_column
DECLARE
  v_l public.live_lessons%ROWTYPE;
BEGIN
  SELECT * INTO v_l FROM public.live_lessons WHERE id = p_lesson_id;
  IF NOT FOUND OR NOT (public.hosts_live_lesson(p_lesson_id) OR public.is_platform_admin()
                       OR public.is_school_admin(v_l.institution_id)) THEN
    RAISE EXCEPTION 'Lesson not found' USING ERRCODE = 'LBR03';
  END IF;
  RETURN QUERY
  WITH members AS (
    SELECT le.id AS lid, le.user_id AS uid,
           coalesce(le.preferred_name, le.first_name) || ' ' || le.last_name AS nm
    FROM public.class_memberships cm JOIN public.learners le ON le.id = cm.learner_id
    WHERE cm.class_id = v_l.class_id AND cm.ended_on IS NULL
  ),
  -- Clip each interval to the lesson, then merge overlaps (gaps-and-islands).
  clipped AS (
    SELECT p.user_id AS uid,
           greatest(p.joined_at, v_l.starts_at) AS a,
           least(coalesce(p.left_at, now()), v_l.ends_at) AS b,
           p.joined_at AS raw_join
    FROM public.live_presence p
    WHERE p.lesson_id = p_lesson_id
  ),
  valid AS (SELECT * FROM clipped WHERE b > a),
  ordered AS (
    SELECT v.*, max(b) OVER (PARTITION BY uid ORDER BY a, b ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS prev_end
    FROM valid v
  ),
  islands AS (
    SELECT o.*, count(*) FILTER (WHERE prev_end IS NULL OR a > prev_end) OVER (PARTITION BY uid ORDER BY a, b) AS grp
    FROM ordered o
  ),
  merged AS (
    SELECT uid, grp, min(a) AS a, max(b) AS b FROM islands GROUP BY uid, grp
  ),
  totals AS (
    SELECT uid, sum(extract(epoch FROM (b - a)))::numeric AS secs, count(*) AS islands_n FROM merged GROUP BY uid
  ),
  firsts AS (
    SELECT p.user_id AS uid, min(p.joined_at) AS first_join FROM public.live_presence p
    WHERE p.lesson_id = p_lesson_id GROUP BY p.user_id
  )
  SELECT m.lid, m.nm,
         CASE WHEN t.secs IS NULL THEN 'absent'
              WHEN t.secs / greatest(extract(epoch FROM (v_l.ends_at - v_l.starts_at)), 1) < 0.5 THEN 'partial'
              WHEN f.first_join > v_l.starts_at + interval '5 minutes' THEN 'late'
              ELSE 'present' END,
         coalesce(round(t.secs / 60)::integer, 0), f.first_join,
         greatest(coalesce(t.islands_n, 0) - 1, 0)::integer,
         (SELECT count(*)::integer FROM public.live_lesson_chat c WHERE c.lesson_id = p_lesson_id AND c.user_id = m.uid AND c.kind = 'chat'),
         (SELECT count(*)::integer FROM public.live_lesson_chat c WHERE c.lesson_id = p_lesson_id AND c.user_id = m.uid AND c.kind = 'question')
  FROM members m
  LEFT JOIN totals t ON t.uid = m.uid
  LEFT JOIN firsts f ON f.uid = m.uid
  ORDER BY m.nm;
END;
$$;
REVOKE ALL ON FUNCTION public.live_lesson_attendance(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.live_lesson_attendance(uuid) TO authenticated;
