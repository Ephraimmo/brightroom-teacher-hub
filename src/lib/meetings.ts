/**
 * Parent-teacher meeting calls (P7-06, db/pending/P7-06-meetings.sql).
 * Every check happens in the database.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import * as demo from "@/demo/demo-store";
import { isDemo } from "@/demo/demo-session";
import { slotInstant, type MeetingMode, type MeetingSlotForm } from "@/domain/meetings";
import { supabase } from "@/integrations/supabase/client";

// Not in the generated types until Lovable applies the SQL.
// TODO(P7-06): use `supabase` directly once the types include these.
const db = supabase as unknown as SupabaseClient;

type Row = Record<string, unknown>;
const str = (v: unknown) => (v === null || v === undefined ? null : String(v));
const rows = (data: unknown) => (data as Row[] | null) ?? [];
const instant = (v: unknown) => new Date(String(v)).toISOString();

/** A slot a teacher offers, with who booked it. */
export interface MeetingSlot {
  slotId: string;
  institutionName: string;
  startsAt: string;
  endsAt: string;
  mode: MeetingMode;
  location: string | null;
  timezone: string;
  cancelled: boolean;
  bookingId: string | null;
  parentName: string | null;
  learnerName: string | null;
  note: string | null;
}

/** An open slot a parent can book for one of their children. */
export interface AvailableMeeting {
  slotId: string;
  learnerId: string;
  learnerName: string;
  teacherName: string;
  institutionName: string;
  startsAt: string;
  endsAt: string;
  mode: MeetingMode;
  location: string | null;
  timezone: string;
}

/** A parent's booking. */
export interface MyMeeting {
  bookingId: string;
  slotId: string;
  institutionName: string;
  teacherName: string;
  learnerName: string;
  startsAt: string;
  endsAt: string;
  mode: MeetingMode;
  location: string | null;
  timezone: string;
  cancelled: boolean;
  cancelledReason: string | null;
}

export async function listMyMeetingSlots(): Promise<MeetingSlot[]> {
  if (isDemo()) return demo.listMyMeetingSlots();
  const { data, error } = await db.rpc("my_meeting_slots");
  if (error) throw error;
  return rows(data).map((r) => ({
    slotId: String(r["slot_id"]),
    institutionName: String(r["institution_name"]),
    startsAt: instant(r["starts_at"]),
    endsAt: instant(r["ends_at"]),
    mode: String(r["mode"]) as MeetingMode,
    location: str(r["location"]),
    timezone: String(r["timezone"]),
    cancelled: Boolean(r["cancelled"]),
    bookingId: str(r["booking_id"]),
    parentName: str(r["parent_name"]),
    learnerName: str(r["learner_name"]),
    note: str(r["note"]),
  }));
}

export async function addMeetingSlot(form: MeetingSlotForm): Promise<string> {
  if (isDemo()) return demo.addMeetingSlot(form);
  const { data, error } = await db.rpc("add_meeting_slot", {
    p_institution_id: form.institutionId,
    p_starts_at: slotInstant(form),
    p_minutes: Number(form.minutes),
    p_mode: form.mode,
    p_location: form.location.trim() || null,
  });
  if (error) throw error;
  return String(data);
}

export async function cancelMeetingSlot(slotId: string, reason: string): Promise<void> {
  if (isDemo()) return demo.cancelMeetingSlot(slotId, reason);
  const { error } = await db.rpc("cancel_meeting_slot", {
    p_slot_id: slotId,
    p_reason: reason.trim(),
  });
  if (error) throw error;
}

export async function listAvailableMeetings(): Promise<AvailableMeeting[]> {
  if (isDemo()) return demo.listAvailableMeetings();
  const { data, error } = await db.rpc("available_meetings");
  if (error) {
    if (error.code === "PGRST202") return [];
    throw error;
  }
  return rows(data).map((r) => ({
    slotId: String(r["slot_id"]),
    learnerId: String(r["learner_id"]),
    learnerName: String(r["learner_name"]),
    teacherName: String(r["teacher_name"]),
    institutionName: String(r["institution_name"]),
    startsAt: instant(r["starts_at"]),
    endsAt: instant(r["ends_at"]),
    mode: String(r["mode"]) as MeetingMode,
    location: str(r["location"]),
    timezone: String(r["timezone"]),
  }));
}

export async function bookMeeting(
  slotId: string,
  learnerId: string,
  note: string,
): Promise<string> {
  if (isDemo()) return demo.bookMeeting(slotId, learnerId, note);
  const { data, error } = await db.rpc("book_meeting", {
    p_slot_id: slotId,
    p_learner_id: learnerId,
    p_note: note.trim() || null,
  });
  if (error) throw error;
  return String(data);
}

export async function cancelMeetingBooking(bookingId: string, reason: string): Promise<void> {
  if (isDemo()) return demo.cancelMeetingBooking(bookingId, reason);
  const { error } = await db.rpc("cancel_meeting_booking", {
    p_booking_id: bookingId,
    p_reason: reason.trim(),
  });
  if (error) throw error;
}

export async function listMyMeetings(): Promise<MyMeeting[]> {
  if (isDemo()) return demo.listMyMeetings();
  const { data, error } = await db.rpc("my_meetings");
  if (error) {
    if (error.code === "PGRST202") return [];
    throw error;
  }
  return rows(data).map((r) => ({
    bookingId: String(r["booking_id"]),
    slotId: String(r["slot_id"]),
    institutionName: String(r["institution_name"]),
    teacherName: String(r["teacher_name"]),
    learnerName: String(r["learner_name"]),
    startsAt: instant(r["starts_at"]),
    endsAt: instant(r["ends_at"]),
    mode: String(r["mode"]) as MeetingMode,
    location: str(r["location"]),
    timezone: String(r["timezone"]),
    cancelled: Boolean(r["cancelled"]),
    cancelledReason: str(r["cancelled_reason"]),
  }));
}
