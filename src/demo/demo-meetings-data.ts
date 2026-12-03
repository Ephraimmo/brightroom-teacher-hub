/**
 * Demo mode's sample parent-teacher meeting slots (P7-06). Spread into the
 * seed by createDemoSeed(). Times are relative to when the demo data is made.
 */
import type { MeetingMode } from "@/domain/meetings";

export interface DemoMeetingSlot {
  id: string;
  institutionId: string;
  membershipId: string;
  startsAt: string;
  endsAt: string;
  mode: MeetingMode;
  location: string | null;
  cancelledAt: string | null;
}

export interface DemoMeetingBooking {
  id: string;
  slotId: string;
  parentUserId: string;
  learnerId: string;
  status: "booked" | "cancelled";
  note: string | null;
  cancelledReason: string | null;
}

const GREENRIDGE = "demo-school-greenridge";

/** 15:00 South African time, `days` days from today (the school runs on UTC+2). */
function at(days: number, hour: number, minute = 0): Date {
  const d = new Date(Date.now() + days * 86_400_000);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), hour - 2, minute));
}

export function demoMeetings(): {
  meetingSlots: DemoMeetingSlot[];
  meetingBookings: DemoMeetingBooking[];
} {
  const slot = (
    n: number,
    days: number,
    hour: number,
    minute: number,
    mode: MeetingMode,
    location: string,
  ): DemoMeetingSlot => {
    const start = at(days, hour, minute);
    return {
      id: `demo-meeting-slot-${n}`,
      institutionId: GREENRIDGE,
      membershipId: "demo-member-amina",
      startsAt: start.toISOString(),
      endsAt: new Date(start.getTime() + 15 * 60_000).toISOString(),
      mode,
      location,
      cancelledAt: null,
    };
  };
  return {
    meetingSlots: [
      slot(1, 3, 15, 0, "in_person", "Staff room B"),
      slot(2, 3, 15, 15, "in_person", "Staff room B"),
      slot(3, 3, 15, 30, "online", "Video call (link sent after booking)"),
      slot(4, 5, 14, 0, "online", "Video call (link sent after booking)"),
    ],
    meetingBookings: [
      {
        id: "demo-meeting-booking-1",
        slotId: "demo-meeting-slot-2",
        parentUserId: "demo-user-parent",
        learnerId: "demo-learner-1",
        status: "booked",
        note: "Ayanda's term 3 marks",
        cancelledReason: null,
      },
    ],
  };
}
