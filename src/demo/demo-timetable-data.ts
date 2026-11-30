/**
 * Demo mode's sample timetable and school calendar (P4-06), for Greenridge's
 * 2026 classes and the teaching assignments in demo-data.ts. Spread into the
 * seed by createDemoSeed().
 */
import type { EventKind } from "@/domain/timetable";

export interface DemoSlot {
  id: string;
  institutionId: string;
  academicYearId: string;
  classId: string;
  subjectCode: string;
  membershipId: string;
  weekday: number;
  startsAt: string;
  endsAt: string;
  room: string | null;
  startsOn: string;
  endsOn: string;
}

export interface DemoLessonCancellation {
  slotId: string;
  date: string;
  reason: string;
}

export interface DemoCalendarEvent {
  id: string;
  institutionId: string;
  title: string;
  kind: EventKind;
  startsOn: string;
  endsOn: string;
  cancelsLessons: boolean;
  details: string | null;
}

const GREENRIDGE = "demo-school-greenridge";
const YEAR = "demo-year-g-2026";

export function demoTimetable(): {
  timetableSlots: DemoSlot[];
  lessonCancellations: DemoLessonCancellation[];
  calendarEvents: DemoCalendarEvent[];
} {
  const slot = (
    n: number,
    classId: string,
    subjectCode: string,
    membershipId: string,
    weekday: number,
    startsAt: string,
    endsAt: string,
    room: string,
  ): DemoSlot => ({
    id: `demo-slot-${n}`,
    institutionId: GREENRIDGE,
    academicYearId: YEAR,
    classId,
    subjectCode,
    membershipId,
    weekday,
    startsAt,
    endsAt,
    room,
    startsOn: "2026-01-14",
    endsOn: "2026-12-09",
  });
  const amina = "demo-member-amina";
  const sibusiso = "demo-member-sibusiso";
  return {
    timetableSlots: [
      slot(1, "demo-class-8a", "MATH", amina, 1, "08:00", "09:00", "B12"),
      slot(2, "demo-class-9a", "MATH", amina, 1, "09:30", "10:30", "B14"),
      slot(3, "demo-class-9a", "MATH", amina, 3, "08:00", "09:00", "B14"),
      slot(4, "demo-class-8a", "MATH", amina, 4, "11:00", "12:00", "B12"),
      slot(5, "demo-class-9b", "MATH", amina, 5, "08:00", "09:00", "B15"),
      slot(6, "demo-class-10a", "PHSC", sibusiso, 1, "08:00", "09:30", "Lab 1"),
      slot(7, "demo-class-11a", "PHSC", sibusiso, 2, "10:00", "11:30", "Lab 1"),
      slot(8, "demo-class-10a", "PHSC", sibusiso, 4, "08:00", "09:00", "Lab 1"),
    ],
    lessonCancellations: [],
    calendarEvents: [
      {
        id: "demo-event-exams",
        institutionId: GREENRIDGE,
        title: "End-of-year exams",
        kind: "exam",
        startsOn: "2026-11-23",
        endsOn: "2026-12-04",
        cancelsLessons: false,
        details: "Exam timetable is on the staff room board.",
      },
      {
        id: "demo-event-prizegiving",
        institutionId: GREENRIDGE,
        title: "Prize-giving",
        kind: "event",
        startsOn: "2026-12-08",
        endsOn: "2026-12-08",
        cancelsLessons: true,
        details: "No lessons; the ceremony starts at 10:00 in the hall.",
      },
      {
        id: "demo-event-heritage",
        institutionId: GREENRIDGE,
        title: "Heritage Day",
        kind: "holiday",
        startsOn: "2026-09-24",
        endsOn: "2026-09-24",
        cancelsLessons: true,
        details: null,
      },
    ],
  };
}
