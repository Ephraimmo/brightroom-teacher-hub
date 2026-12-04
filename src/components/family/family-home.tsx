import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Users } from "lucide-react";
import { useState } from "react";

import { AppShell } from "@/components/app-shell/app-shell";
import { useAuth } from "@/components/auth/auth-provider";
import { LinkChildPanel } from "@/components/account/link-child-panel";
import { ChildHomeworkPanel } from "@/components/assignments/homework-progress";
import { ChildWeekPanel } from "@/components/family/child-week-panel";
import { DashboardPanel, Figures } from "@/components/dashboard/dashboard-parts";
import { FormField } from "@/components/design/form-field";
import { SectionHeader } from "@/components/design/page-header";
import { EmptyState, ErrorState, LoadingState } from "@/components/design/states";
import { StatusPill } from "@/components/design/status-pill";
import { Button } from "@/components/ui/button";
import { chooseChild, FAMILY_COMING, type FamilyChild } from "@/domain/family-dashboard";
import { relationshipLabel } from "@/domain/guardians";
import { teachersLine, termProgress, type LearnerSchool } from "@/domain/learner-dashboard";
import { formatDate } from "@/domain/school-settings";
import { loadFamilyOverview } from "@/lib/family-dashboard";
import { myChildren } from "@/lib/learners";
import { listGradeLevels } from "@/lib/school-settings";

/**
 * Parent dashboard (P4-05): each linked child, and for the chosen child their
 * school, class, term and subjects with who teaches them. Only children linked
 * to the parent's verified records are ever loaded.
 */
export function FamilyHome() {
  const { user } = useAuth();
  const children = useQuery({
    queryKey: ["my-children", user?.id ?? "signed-out"],
    enabled: Boolean(user),
    queryFn: myChildren,
  });
  const family = useQuery({
    queryKey: ["my-family", user?.id ?? "signed-out"],
    enabled: Boolean(user),
    retry: false,
    queryFn: loadFamilyOverview,
  });
  const grades = useQuery({ queryKey: ["grade-levels"], queryFn: listGradeLevels, retry: false });
  const gradeName = (code: string) => grades.data?.find((g) => g.code === code)?.label ?? code;
  const [chosen, setChosen] = useState<string | null>(null);
  const kids = family.data ?? [];
  const child = chooseChild(kids, chosen);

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

      {child ? (
        <section className="family-dashboard" aria-label="Child dashboard">
          {kids.length > 1 ? (
            <div className="parents-toolbar">
              <FormField id="family-child" label="Showing">
                <select
                  className="native-select"
                  value={child.learnerId}
                  onChange={(e) => setChosen(e.currentTarget.value)}
                >
                  {kids.map((k) => (
                    <option key={k.learnerId} value={k.learnerId}>
                      {k.overview.learner.preferredName ?? k.overview.learner.firstName}
                    </option>
                  ))}
                </select>
              </FormField>
            </div>
          ) : null}
          <ChildDashboard child={child} />
        </section>
      ) : null}

      <LinkChildPanel />
    </AppShell>
  );
}

function ChildDashboard({ child }: { child: FamilyChild }) {
  const name = child.overview.learner.preferredName ?? child.overview.learner.firstName;
  return (
    <>
      <DashboardPanel
        id={`child-${child.learnerId}`}
        eyebrow="CHILD"
        title={name}
        link={{ to: `/family/children/${child.learnerId}`, label: "Full profile" }}
      >
        <Figures
          rows={[
            { label: "Grade", value: child.overview.learner.gradeLabel || "—" },
            { label: "Learner number", value: child.overview.learner.learnerNumber },
            {
              label: "You are their",
              value: child.relationship ? relationshipLabel(child.relationship).toLowerCase() : "—",
            },
          ]}
        />
      </DashboardPanel>

      <ChildWeekPanel learnerId={child.learnerId} name={name} />

      <ChildHomeworkPanel learnerId={child.learnerId} name={name} />

      {child.overview.schools.map((school) => (
        <ChildSchool key={school.institutionId} name={name} school={school} />
      ))}

      <DashboardPanel
        id={`coming-${child.learnerId}`}
        eyebrow="COMING SOON"
        title="Still being built"
      >
        <ul className="learn-coming" aria-label={`Coming for ${name}`}>
          {FAMILY_COMING.map((item) => (
            <li key={item.id}>
              <div>
                <strong>{item.title}</strong>
                <span>
                  {item.text} Not recorded yet (tracker task {item.task}).
                </span>
              </div>
            </li>
          ))}
        </ul>
      </DashboardPanel>
    </>
  );
}

function ChildSchool({ name, school }: { name: string; school: LearnerSchool }) {
  const progress = school.term ? termProgress(school.term) : null;
  return (
    <section className="learn-school" aria-label={`${name} at ${school.name}`}>
      <div className="overview-grid">
        <DashboardPanel id={`fschool-${school.institutionId}`} eyebrow="SCHOOL" title={school.name}>
          <Figures
            rows={[
              { label: "Class", value: school.className ?? "Not in a class yet" },
              { label: "Academic year", value: school.academicYear ?? "Not set yet" },
            ]}
          />
        </DashboardPanel>
        <DashboardPanel id={`fterm-${school.institutionId}`} eyebrow="THIS TERM" title="Term">
          {school.term && progress ? (
            <p>
              <strong>Term {school.term.number}</strong> ends {formatDate(school.term.endsOn)}
              {progress.daysLeft > 0 ? ` (${progress.daysLeft} days left)` : " (today)"}.
            </p>
          ) : school.nextTerm ? (
            <p className="people-note">
              Holidays. Term {school.nextTerm.number} starts {formatDate(school.nextTerm.startsOn)}.
            </p>
          ) : (
            <p className="people-note">The school hasn't published its term dates yet.</p>
          )}
        </DashboardPanel>
      </div>
      <DashboardPanel
        id={`fsubjects-${school.institutionId}`}
        eyebrow="SUBJECTS"
        title={`${name}'s subjects`}
      >
        {school.subjects.length === 0 ? (
          <p className="people-note">No subjects yet.</p>
        ) : (
          <ul className="school-sections learn-subjects" aria-label={`${name}'s subjects`}>
            {school.subjects.map((s) => (
              <li key={s.code} className="workspace-panel" aria-label={s.name}>
                <strong>{s.name}</strong>
                <span>{teachersLine(s.teachers)}</span>
              </li>
            ))}
          </ul>
        )}
      </DashboardPanel>
    </section>
  );
}
