/**
 * Live lesson attendance (P6-09, db/pending/P6-09-attendance.sql). Worked out
 * from LiveKit's join and leave reports on the server, not from the browser.
 */
import * as demo from "@/demo/demo-store";
import { isDemo } from "@/demo/demo-session";
import type { AttendanceRow, AttendanceStatus } from "@/domain/attendance";
import { rpcOrThrow } from "@/lib/rpc";

type Row = Record<string, unknown>;

/** Every learner in the lesson's class with their attendance (the host and school admins only). */
export async function getLessonAttendance(lessonId: string): Promise<AttendanceRow[]> {
  if (isDemo()) return demo.liveLessonAttendance(lessonId);
  const data = await rpcOrThrow<Row[]>("live_lesson_attendance", { p_lesson_id: lessonId });
  return (data ?? []).map((r) => ({
    learnerId: String(r["learner_id"]),
    name: String(r["name"]),
    status: String(r["status"]) as AttendanceStatus,
    minutes: Number(r["minutes"] ?? 0),
    firstJoinedAt: r["first_joined_at"]
      ? new Date(String(r["first_joined_at"])).toISOString()
      : null,
    reconnects: Number(r["reconnects"] ?? 0),
    messages: Number(r["messages"] ?? 0),
    questions: Number(r["questions"] ?? 0),
  }));
}
