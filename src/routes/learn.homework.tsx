import { createFileRoute } from "@tanstack/react-router";

import { AppShell } from "@/components/app-shell/app-shell";
import { LearnerHomework } from "@/components/assignments/learner-homework";

export const Route = createFileRoute("/learn/homework")({
  head: () => ({ meta: [{ title: "Homework | LearnBridge" }] }),
  component: HomeworkPage,
});

function HomeworkPage() {
  return (
    <AppShell
      role="learner"
      eyebrow="MY LEARNING"
      title="Homework"
      description="Your assignments: answer, add files or photos, and hand them in."
    >
      <LearnerHomework />
    </AppShell>
  );
}
