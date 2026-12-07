/**
 * Every operation the app can call, by the name of the SQL function it
 * replaces. Modules are added here as they are ported (see the checklist in
 * docs/plan/13-firebase-migration.md). An unknown name returns PGRST202,
 * which the app already shows as "isn't switched on yet".
 */
import { ACADEMIC_SUMMARY_HANDLERS } from "./academic-summary.js";
import { ACCOUNT_HANDLERS } from "./accounts.js";
import { ANALYTICS_HANDLERS } from "./analytics.js";
import { ASSIGNMENT_HANDLERS } from "./assignments.js";
import { requireUser } from "./auth.js";
import { BILLING_HANDLERS } from "./billing.js";
import { CLASS_HANDLERS } from "./classes.js";
import { DASHBOARD_HANDLERS } from "./dashboards.js";
import { EXAM_ATTEMPT_HANDLERS } from "./exam-attempts.js";
import { EXAM_MARKING_HANDLERS } from "./exam-marking.js";
import { EXAM_HANDLERS } from "./exams.js";
import { GUARDIAN_HANDLERS } from "./guardians.js";
import { LIVE_LESSON_HANDLERS } from "./live-lessons.js";
import { LIVE_ROOM_HANDLERS } from "./live-room.js";
import { LEARNER_IMPORT_HANDLERS } from "./learner-import.js";
import { LEARNER_PROFILE_HANDLERS } from "./learner-profile.js";
import { LEARNER_HANDLERS } from "./learners.js";
import { LINK_CHILDREN_HANDLERS } from "./link-children.js";
import { MEETING_HANDLERS } from "./meetings.js";
import { MESSAGING_HANDLERS } from "./messaging.js";
import { NOTIFICATION_HANDLERS } from "./notifications.js";
import { OFFLINE_PROGRESS_HANDLERS } from "./offline-progress.js";
import { AI_HANDLERS } from "./ai.js";
import { AI_QUIZ_HANDLERS } from "./ai-quiz.js";
import { AI_TUTOR_HANDLERS } from "./ai-tutor.js";
import { PAPER_EXTRACTION_HANDLERS } from "./paper-extraction.js";
import { PAPER_HANDLERS } from "./papers.js";
import { REPORT_HANDLERS } from "./reports.js";
import { RESOURCE_HANDLERS } from "./resources.js";
import { SCHOOL_SETTINGS_HANDLERS } from "./school-settings.js";
import { STAFF_HANDLERS } from "./staff.js";
import { SUBJECT_HANDLERS } from "./subjects.js";
import { installTeachingAccess, TEACHING_HANDLERS } from "./teaching.js";
import { TENANCY_HANDLERS } from "./tenancy.js";
import { TIMETABLE_HANDLERS } from "./timetable.js";
import type { RpcHandler } from "./types.js";
import { WHITEBOARD_HANDLERS } from "./whiteboards.js";

// Teachers may read the class lists they teach (P3-10).
installTeachingAccess();

export const HANDLERS: Record<string, RpcHandler> = {
  /** Connectivity check for the foundation task (F0). */
  whoami: async (ctx) => ({ user_id: requireUser(ctx) }),
  // F1: accounts, profiles, roles, status, audit, MFA admin (P2-03 to P2-06)
  ...ACCOUNT_HANDLERS,
  // F2: schools and people (P3-01 to P3-11)
  ...TENANCY_HANDLERS,
  ...SCHOOL_SETTINGS_HANDLERS,
  ...STAFF_HANDLERS,
  ...GUARDIAN_HANDLERS,
  ...LEARNER_HANDLERS,
  ...LINK_CHILDREN_HANDLERS,
  ...LEARNER_IMPORT_HANDLERS,
  ...CLASS_HANDLERS,
  ...SUBJECT_HANDLERS,
  ...TEACHING_HANDLERS,
  ...LEARNER_PROFILE_HANDLERS,
  // F3: dashboards, timetable, notifications (P4-01 to P4-08)
  ...DASHBOARD_HANDLERS,
  ...TIMETABLE_HANDLERS,
  ...NOTIFICATION_HANDLERS,
  // F6: assignments, submissions, marking, homework, messaging, meetings (P7-01 to P7-06)
  ...ASSIGNMENT_HANDLERS,
  ...MESSAGING_HANDLERS,
  ...MEETING_HANDLERS,
  // F8: plans, subscriptions, payments, parent suspension (P9-01 to P9-08)
  ...BILLING_HANDLERS,
  // F4: resources, files, publishing, papers, annotations, whiteboards, library (P5)
  ...RESOURCE_HANDLERS,
  ...PAPER_HANDLERS,
  ...WHITEBOARD_HANDLERS,
  // F5: live lessons, joining, moderation, chat, attendance, board, recordings (P6-02 to P6-13)
  ...LIVE_LESSON_HANDLERS,
  ...LIVE_ROOM_HANDLERS,
  // P10-07: offline resource progress
  ...OFFLINE_PROGRESS_HANDLERS,
  // P10-05: academic analytics
  ...ANALYTICS_HANDLERS,
  // P10-06: learner reports and certificates
  ...REPORT_HANDLERS,
  // P9-09: parent academic summary (the weekly and daily jobs are in ../summary-functions.ts)
  ...ACADEMIC_SUMMARY_HANDLERS,
  // F7: question bank, tests and exams, sitting, marking, results, integrity (P8-01 to P8-09)
  ...EXAM_HANDLERS,
  ...EXAM_ATTEMPT_HANDLERS,
  ...EXAM_MARKING_HANDLERS,
  // P5-06: OCR and question extraction for question papers (Mathpix)
  ...PAPER_EXTRACTION_HANDLERS,
  // P10-01: AI policy, allowances and request log (the model call is on the web server)
  ...AI_HANDLERS,
  // P10-02: teacher and parent switches for the learner AI tutor
  ...AI_TUTOR_HANDLERS,
  // P10-03: source permissions for AI quiz drafts
  ...AI_QUIZ_HANDLERS,
};
