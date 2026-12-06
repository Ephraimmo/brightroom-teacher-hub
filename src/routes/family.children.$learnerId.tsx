import { createFileRoute, Link } from "@tanstack/react-router";

import { ChildTutorSwitch } from "@/components/ai/tutor-switches";
import { AppShell } from "@/components/app-shell/app-shell";
import { LearnerProfileView } from "@/components/learner/learner-profile-view";

export const Route = createFileRoute("/family/children/$learnerId")({
  head: () => ({ meta: [{ title: "Child's profile | LearnBridge" }] }),
  component: ProfileRoute,
});

function ProfileRoute() {
  const { learnerId } = Route.useParams();
  return (
    <AppShell
      role="parent"
      eyebrow="MY FAMILY"
      title="Child's profile"
      description="Your child's school, class, subjects and history. Only you and the school can see it."
    >
      <p className="learner-back">
        <Link to="/family">← My family</Link>
      </p>
      <LearnerProfileView learnerId={learnerId} />
      <ChildTutorSwitch learnerId={learnerId} />
    </AppShell>
  );
}
