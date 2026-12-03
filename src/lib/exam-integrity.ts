/**
 * Exam event log and supervision (P8-09, db/pending/P8-09-exam-integrity.sql).
 * A record for teachers, not a cheating detector: nothing here decides
 * anything automatically.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import * as demo from "@/demo/demo-store";
import { isDemo } from "@/demo/demo-session";
import { supabase } from "@/integrations/supabase/client";

// Not in the generated types until Lovable applies the SQL.
// TODO(P8-09): use `supabase` directly once the types include these.
const db = supabase as unknown as SupabaseClient;

export type DeviceEventKind = "left_page" | "returned" | "offline" | "online";
export type AttemptEventKind =
  | DeviceEventKind
  | "started"
  | "resumed"
  | "submitted"
  | "time_up"
  | "extended"
  | "closed_by_teacher";

export const EVENT_LABEL: Record<AttemptEventKind, string> = {
  started: "Started",
  resumed: "Opened the paper again",
  left_page: "Left the test page",
  returned: "Came back to the test page",
  offline: "Lost connection",
  online: "Connection back",
  submitted: "Handed in",
  time_up: "Time ran out",
  extended: "Teacher gave extra time",
  closed_by_teacher: "Teacher handed in",
};

export interface DeviceEvent {
  kind: DeviceEventKind;
  clientAt: string;
}

export interface MonitorEvent {
  kind: AttemptEventKind;
  at: string;
  clientAt: string | null;
  detail: Record<string, unknown> | null;
}

export interface MonitorRow {
  learnerId: string;
  name: string;
  attemptId: string | null;
  startedAt: string | null;
  deadlineAt: string | null;
  submittedAt: string | null;
  lastSavedAt: string | null;
  answered: number;
  leftPage: number;
  offline: number;
  events: MonitorEvent[];
}

export interface SittingMonitor {
  serverNow: string;
  questionCount: number;
  learners: MonitorRow[];
}

export const monitorKey = (sittingId: string) => ["sitting-monitor", sittingId] as const;

/** Sends device events; failures are ignored (the log is best effort). */
export async function logAttemptEvents(attemptId: string, events: DeviceEvent[]): Promise<void> {
  if (events.length === 0) return;
  if (isDemo()) return demo.logAttemptEvents(attemptId, events);
  await db.rpc("log_attempt_events", {
    p_attempt_id: attemptId,
    p_events: events.map((e) => ({ kind: e.kind, client_at: e.clientAt })),
  });
}

export async function noteAttemptResumed(attemptId: string): Promise<void> {
  if (isDemo()) return demo.noteAttemptResumed(attemptId);
  await db.rpc("note_attempt_resumed", { p_attempt_id: attemptId });
}

const n = (v: unknown) => Number(v ?? 0);
const s = (v: unknown) => (v as string | null) ?? null;

export async function sittingMonitor(sittingId: string): Promise<SittingMonitor> {
  if (isDemo()) return demo.sittingMonitor(sittingId);
  const { data, error } = await db.rpc("sitting_monitor", { p_sitting_id: sittingId });
  if (error) throw error;
  const r = data as Record<string, unknown>;
  return {
    serverNow: String(r["server_now"]),
    questionCount: n(r["question_count"]),
    learners: ((r["learners"] as Record<string, unknown>[] | null) ?? []).map((l) => ({
      learnerId: String(l["learner_id"]),
      name: String(l["name"]),
      attemptId: s(l["attempt_id"]),
      startedAt: s(l["started_at"]),
      deadlineAt: s(l["deadline_at"]),
      submittedAt: s(l["submitted_at"]),
      lastSavedAt: s(l["last_saved_at"]),
      answered: n(l["answered"]),
      leftPage: n(l["left_page"]),
      offline: n(l["offline"]),
      events: ((l["events"] as Record<string, unknown>[] | null) ?? []).map((e) => ({
        kind: e["kind"] as AttemptEventKind,
        at: String(e["at"]),
        clientAt: s(e["client_at"]),
        detail: (e["detail"] as Record<string, unknown> | null) ?? null,
      })),
    })),
  };
}

export async function extendAttempt(
  attemptId: string,
  minutes: number,
  reason: string,
): Promise<string> {
  if (isDemo()) return demo.extendAttempt(attemptId, minutes, reason);
  const { data, error } = await db.rpc("extend_attempt", {
    p_attempt_id: attemptId,
    p_minutes: minutes,
    p_reason: reason,
  });
  if (error) throw error;
  return String(data);
}

export async function closeAttemptByTeacher(attemptId: string, reason: string): Promise<string> {
  if (isDemo()) return demo.closeAttemptByTeacher(attemptId, reason);
  const { data, error } = await db.rpc("close_attempt_by_teacher", {
    p_attempt_id: attemptId,
    p_reason: reason,
  });
  if (error) throw error;
  return String(data);
}

export function integrityError(error: unknown): string {
  const e = error && typeof error === "object" ? (error as Record<string, unknown>) : {};
  const hint = String(e["hint"] ?? "");
  switch (String(e["code"] ?? "")) {
    case "LBRI1":
      return hint === "minutes"
        ? "Extra time is 1 to 240 minutes."
        : hint === "reason"
          ? "Give a short reason (it's recorded)."
          : "Check the details and try again.";
    case "LBRI2":
      return "That learner has already handed in.";
    case "LBR03":
      return "Only the class's subject teacher or a school admin can supervise this.";
    case "PGRST202":
      return "Exam supervision isn't switched on in the database yet.";
    default:
      return "That didn't work. Please try again.";
  }
}
