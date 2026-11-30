import { AppShell } from "@/components/app-shell/app-shell";
import { TeacherWorkspace } from "@/components/teacher/teacher-workspace";

import { WeekView } from "./week-view";

/** Teacher → Timetable: the lessons they teach this week (P4-06). */
export function TeacherTimetable() {
  return (
    <TeacherWorkspace
      title="Timetable"
      description="Your lessons week by week. Cancel a single lesson when it can't go ahead; learners and parents see it."
      sample={false}
    >
      <WeekView audience="teacher" />
    </TeacherWorkspace>
  );
}

/** Learner → Timetable: their class's lessons (P4-06). */
export function LearnerTimetable() {
  return (
    <AppShell
      role="learner"
      eyebrow="MY LEARNING"
      title="Timetable"
      description="Your class's lessons week by week, with rooms, teachers and school events."
    >
      <WeekView audience="learner" />
    </AppShell>
  );
}

/** Parent → Timetable: each linked child's lessons (P4-06). */
export function FamilyTimetable() {
  return (
    <AppShell
      role="parent"
      eyebrow="MY FAMILY"
      title="Timetable"
      description="Your children's lessons week by week, with school events and holidays."
    >
      <WeekView audience="parent" />
    </AppShell>
  );
}
