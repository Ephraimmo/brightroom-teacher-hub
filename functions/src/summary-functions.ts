/**
 * P9-09 scheduled jobs (rpc/academic-summary.ts), South African time:
 * - weeklySummaries: Sundays at 17:00, each child's week to their parents.
 * - academicAlerts: every day at 18:00, newly overdue homework and low marks.
 * Each summary and alert is recorded before it is sent, so a retry never repeats it.
 *
 * Not tested (developed only).
 */
import { onSchedule } from "firebase-functions/v2/scheduler";

import { sendAcademicAlerts, sendWeeklySummaries } from "./rpc/academic-summary.js";

export const weeklySummaries = onSchedule(
  { schedule: "0 17 * * 0", timeZone: "Africa/Johannesburg", retryCount: 1, timeoutSeconds: 540 },
  async () => {
    console.info("weekly summaries", await sendWeeklySummaries());
  },
);

export const academicAlerts = onSchedule(
  { schedule: "0 18 * * *", timeZone: "Africa/Johannesburg", retryCount: 1, timeoutSeconds: 540 },
  async () => {
    console.info("academic alerts", await sendAcademicAlerts());
  },
);
