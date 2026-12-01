import { createFileRoute } from "@tanstack/react-router";

import { TeacherAssignments } from "@/components/assignments/teacher-assignments";
import { TeacherWorkspace } from "@/components/teacher/teacher-workspace";

export const Route = createFileRoute("/teach/homework")({
  head: () => ({ meta: [{ title: "Homework & Tests | LearnBridge" }] }),
  component: HomeworkPage,
});

function HomeworkPage() {
  return (
    <TeacherWorkspace
      title="Homework & tests"
      description="Set assignments for your classes, with files, marks and due times."
      sample={false}
    >
      <TeacherAssignments />
    </TeacherWorkspace>
  );
}
