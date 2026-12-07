import { useQuery } from "@tanstack/react-query";

import { ErrorState, LoadingState } from "@/components/design/states";
import { StatusPill } from "@/components/design/status-pill";
import {
  attendanceCounts,
  attendanceError,
  STATUS_LABELS,
  STATUS_TONES,
} from "@/domain/attendance";
import { formatClock } from "@/domain/timetable";
import { mergeInRoom } from "@/domain/hybrid";
import { getInRoomLearners } from "@/lib/hybrid";
import { getLessonAttendance } from "@/lib/live-attendance";

/**
 * Who was in a live lesson, worked out from LiveKit's join and leave reports
 * (P6-09). Messages and questions are shown as indicators of taking part, not
 * as marks.
 */
export function AttendancePanel({
  lessonId,
  timezone,
  lessonMinutes,
}: {
  lessonId: string;
  timezone: string;
  /** The lesson's scheduled length, for learners marked as in the room. */
  lessonMinutes: number;
}) {
  const attendance = useQuery({
    queryKey: ["live-attendance", lessonId],
    retry: false,
    refetchInterval: 15_000,
    queryFn: () => getLessonAttendance(lessonId),
  });
  const inRoom = useQuery({
    queryKey: ["in-room", lessonId],
    retry: false,
    queryFn: () => getInRoomLearners(lessonId),
  });
  if (attendance.isLoading) return <LoadingState label="Loading attendance…" rows={2} />;
  if (attendance.isError || !attendance.data) {
    return (
      <ErrorState
        title="Attendance didn't load"
        description={attendanceError(attendance.error)}
        onRetry={() => void attendance.refetch()}
      />
    );
  }
  const rows = mergeInRoom(attendance.data, new Set(inRoom.data ?? []), lessonMinutes);
  const counts = attendanceCounts(rows);
  return (
    <div className="waiting-room" role="region" aria-label="Attendance">
      <strong>
        Attendance: {counts.present} present, {counts.late} late, {counts.partial} left early,{" "}
        {counts.absent} absent
      </strong>
      <ul className="calendar-list" aria-label="Learners">
        {rows.map((r) => (
          <li key={r.learnerId}>
            <div>
              <strong>{r.name}</strong>
              <small>
                {r.inRoom
                  ? "In the room with the teacher"
                  : r.minutes > 0
                    ? `${r.minutes} min in the room`
                    : "Not in the room"}
                {r.firstJoinedAt ? ` · first joined ${formatClock(r.firstJoinedAt, timezone)}` : ""}
                {r.reconnects > 0
                  ? ` · reconnected ${r.reconnects} ${r.reconnects === 1 ? "time" : "times"}`
                  : ""}
                {r.messages + r.questions > 0
                  ? ` · ${r.messages} messages, ${r.questions} questions`
                  : ""}
              </small>
            </div>
            <StatusPill tone={STATUS_TONES[r.status]}>{STATUS_LABELS[r.status]}</StatusPill>
          </li>
        ))}
      </ul>
    </div>
  );
}
