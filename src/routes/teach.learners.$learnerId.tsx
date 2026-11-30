import { createFileRoute, Link } from "@tanstack/react-router";

import { AppShell } from "@/components/app-shell/app-shell";
import { LearnerProfileView } from "@/components/learner/learner-profile-view";

export const Route = createFileRoute("/teach/learners/$learnerId")({
  head: () => ({ meta: [{ title: "Learner | LearnBridge" }] }),
  component: ProfileRoute,
});

function ProfileRoute() {
  const { learnerId } = Route.useParams();
  return (
    <AppShell
      role="teacher"
      eyebrow="MY CLASSES"
      title="Learner"
      description="A learner you teach: their class and subjects. Parents' details stay with the school."
    >
      <p className="learner-back">
        <Link to="/teach/classes">← My classes</Link>
      </p>
      <LearnerProfileView learnerId={learnerId} />
    </AppShell>
  );
}
