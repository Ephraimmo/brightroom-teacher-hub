/**
 * Demo mode's sample live lessons (P6-02): two coming up for Amina's classes
 * and one that has ended, relative to when the demo data is made. Spread into
 * the seed by createDemoSeed().
 */
import type { LiveLessonMode, LiveLessonStatus } from "@/domain/live-lessons";

export interface DemoLiveLesson {
  id: string;
  institutionId: string;
  classId: string;
  subjectCode: string;
  hostMembershipId: string;
  title: string;
  description: string | null;
  startsAt: string;
  endsAt: string;
  mode: LiveLessonMode;
  status: LiveLessonStatus;
  cancelledReason: string | null;
  /** P6-08: learners may chat (questions are always open). */
  chatEnabled?: boolean;
  /** P5-10: the whiteboard attached to the lesson, which page is shown, and whether it is being presented. */
  boardId?: string | null;
  boardPosition?: number;
  boardPresenting?: boolean;
}

/** 14:00 South African time, `days` days from today (the school runs on UTC+2). */
function at(days: number, hour: number, minute = 0): Date {
  const d = new Date(Date.now() + days * 86_400_000);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), hour - 2, minute));
}

export interface DemoLiveChatMessage {
  id: number;
  lessonId: string;
  userId: string;
  kind: "chat" | "question";
  body: string;
  createdAt: string;
  hiddenAt: string | null;
  hiddenReason: string | null;
  answer: string | null;
  answeredBy: string | null;
  answeredAt: string | null;
}

export interface DemoLiveParticipant {
  lessonId: string;
  userId: string;
  learnerId: string | null;
  role: "host" | "learner";
  status: "waiting" | "admitted" | "removed" | "left";
  requestedAt: string;
  admittedAt: string | null;
  joinCount: number;
  /** P6-06: allowed to publish audio and video (learners start without it). */
  canSpeak?: boolean;
  mutedAt?: string | null;
  /** P6-07: when the hand was raised. */
  handRaisedAt?: string | null;
  /** P6-09: when they left the room (null while still in it). */
  leftAt?: string | null;
}

/** P6-13: a recording of a live lesson (the demo makes no real file). */
export interface DemoLiveRecording {
  id: string;
  lessonId: string;
  status: "recording" | "ready";
  startedAt: string;
  endedAt: string | null;
  startedBy: string;
}

export function demoLiveLessons(): { liveLessons: DemoLiveLesson[] } {
  const lesson = (
    n: number,
    classId: string,
    title: string,
    start: Date,
    minutes: number,
    description: string | null,
    mode: LiveLessonMode = "online",
  ): DemoLiveLesson => ({
    id: `demo-live-lesson-${n}`,
    institutionId: "demo-school-greenridge",
    classId,
    subjectCode: "MATH",
    hostMembershipId: "demo-member-amina",
    title,
    description,
    startsAt: start.toISOString(),
    endsAt: new Date(start.getTime() + minutes * 60_000).toISOString(),
    mode,
    status: "scheduled",
    cancelledReason: null,
  });
  return {
    liveLessons: [
      lesson(
        1,
        "demo-class-9a",
        "Solving linear equations",
        at(1, 14, 0),
        45,
        "Bring your workbook and a calculator.",
      ),
      lesson(
        2,
        "demo-class-9a",
        "Algebra test revision",
        at(3, 15, 30),
        60,
        "We go through the practice paper together.",
        "hybrid",
      ),
      {
        ...lesson(3, "demo-class-9a", "Introduction to expressions", at(-6, 14, 0), 45, null),
        status: "ended",
      },
      // Open right now, so the join flow and waiting room can be tried.
      lesson(
        4,
        "demo-class-9a",
        "Today: factorising practice",
        new Date(Date.now() - 4 * 60_000),
        45,
        "Join with your workbook.",
      ),
    ],
  };
}

/** Ayanda was at the ended lesson, arriving 7 minutes late and staying to the end. */
export function demoLiveParticipants(): DemoLiveParticipant[] {
  const lesson = demoLiveLessons().liveLessons.find((l) => l.id === "demo-live-lesson-3");
  if (!lesson) return [];
  const joined = new Date(new Date(lesson.startsAt).getTime() + 7 * 60_000).toISOString();
  return [
    {
      lessonId: lesson.id,
      userId: "demo-user-learner",
      learnerId: "demo-learner-1",
      role: "learner",
      status: "left",
      requestedAt: joined,
      admittedAt: joined,
      joinCount: 2,
      canSpeak: false,
      leftAt: lesson.endsAt,
    },
  ];
}
