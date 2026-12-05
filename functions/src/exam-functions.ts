/**
 * Exam jobs (stage F7). close_overdue_attempts() (P8-05) was a database
 * function to run on a schedule: attempts whose time ran out without a
 * hand-in are recorded as handed in at their deadline and marked.
 */
import { onSchedule } from "firebase-functions/v2/scheduler";

import { closeOverdueAttempts } from "./rpc/exam-attempts.js";

export const closeOverdueExams = onSchedule(
  { schedule: "every 5 minutes", timeZone: "Africa/Johannesburg", retryCount: 1 },
  async () => {
    const closed = await closeOverdueAttempts();
    if (closed > 0) console.info("exam attempts closed at time-up", closed);
  },
);
