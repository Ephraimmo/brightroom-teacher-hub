import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";

import { AppShell } from "@/components/app-shell/app-shell";
import { useAuth } from "@/components/auth/auth-provider";
import { EmptyState, LoadingState } from "@/components/design/states";
import { LearnerProfileView } from "@/components/learner/learner-profile-view";
import { myLearnerId } from "@/lib/learner-profile";

export const Route = createFileRoute("/learn/profile")({
  head: () => ({ meta: [{ title: "My profile | LearnBridge" }] }),
  component: MyLearnerProfile,
});

function MyLearnerProfile() {
  const { user } = useAuth();
  const id = useQuery({
    queryKey: ["my-learner-id", user?.id ?? "signed-out"],
    enabled: Boolean(user),
    queryFn: myLearnerId,
  });
  return (
    <AppShell
      role="learner"
      eyebrow="MY LEARNING"
      title="My learner profile"
      description="Your school, class, subjects and history."
    >
      <p className="learner-back">
        <Link to="/learn">← My learning</Link>
      </p>
      {id.isLoading ? (
        <LoadingState label="Loading…" rows={3} />
      ) : id.data ? (
        <LearnerProfileView learnerId={id.data} />
      ) : (
        <EmptyState
          title="No learner record linked"
          description="Your school links your login to your learner record. Ask your school if this looks wrong."
        />
      )}
    </AppShell>
  );
}
