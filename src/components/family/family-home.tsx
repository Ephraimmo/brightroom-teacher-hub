import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Users } from "lucide-react";

import { AppShell } from "@/components/app-shell/app-shell";
import { useAuth } from "@/components/auth/auth-provider";
import { LinkChildPanel } from "@/components/account/link-child-panel";
import { SectionHeader } from "@/components/design/page-header";
import { EmptyState, ErrorState, LoadingState } from "@/components/design/states";
import { StatusPill } from "@/components/design/status-pill";
import { Button } from "@/components/ui/button";
import { relationshipLabel } from "@/domain/guardians";
import { myChildren } from "@/lib/learners";
import { listGradeLevels } from "@/lib/school-settings";

/**
 * Parent home: the children linked to the parent's confirmed records. The
 * full family dashboard (attendance, homework, results) arrives in P4-05.
 */
export function FamilyHome() {
  const { user } = useAuth();
  const children = useQuery({
    queryKey: ["my-children", user?.id ?? "signed-out"],
    enabled: Boolean(user),
    queryFn: myChildren,
  });
  const grades = useQuery({ queryKey: ["grade-levels"], queryFn: listGradeLevels, retry: false });
  const gradeName = (code: string) => grades.data?.find((g) => g.code === code)?.label ?? code;

  return (
    <AppShell
      role="parent"
      eyebrow="MY FAMILY"
      title="My family"
      description="Your children at their schools. Each child has their own learner account."
    >
      <SectionHeader eyebrow="CHILDREN" title="Your children" />
      {children.isLoading ? (
        <LoadingState label="Loading your children…" rows={2} />
      ) : children.isError ? (
        <ErrorState title="Your children didn't load" onRetry={() => void children.refetch()} />
      ) : (children.data ?? []).length === 0 ? (
        <EmptyState
          icon={Users}
          title="No children linked yet"
          description="Enter a link code from your child's school below. If the school already has a record for you, confirm it on My profile."
          action={
            <Button variant="outline" size="sm" asChild>
              <Link to="/account">Go to My profile</Link>
            </Button>
          }
        />
      ) : (
        <ul className="school-sections" aria-label="Your children">
          {(children.data ?? []).map((c) => (
            <li key={c.id} className="workspace-panel" aria-label={`${c.firstName} ${c.lastName}`}>
              <div className="family-child">
                <Link
                  to="/family/children/$learnerId"
                  params={{ learnerId: c.id }}
                  className="learner-link"
                >
                  <strong>
                    {c.preferredName ?? c.firstName} {c.lastName}
                  </strong>
                </Link>
                <span>
                  {gradeName(c.gradeCode)} · {c.institutionName}
                </span>
                <span className="people-note">
                  Learner number {c.learnerNumber}
                  {c.relationship
                    ? ` · You: ${relationshipLabel(c.relationship).toLowerCase()}`
                    : ""}
                </span>
                {c.enrolled ? (
                  <StatusPill tone="success">Enrolled</StatusPill>
                ) : (
                  <StatusPill tone="neutral">No longer enrolled</StatusPill>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      <LinkChildPanel />
      <p className="people-note family-coming">
        Attendance, homework, timetables and results for each child will appear here (tracker task
        P4-05).
      </p>
    </AppShell>
  );
}
