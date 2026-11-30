import { useQuery } from "@tanstack/react-query";

import { SectionHeader } from "@/components/design/page-header";
import { ErrorState, LoadingState } from "@/components/design/states";
import { StatusPill } from "@/components/design/status-pill";
import { relationshipLabel } from "@/domain/guardians";
import { learningModeLabel } from "@/domain/learners";
import { LANGUAGES } from "@/domain/profile";
import { formatDate } from "@/domain/school-settings";
import { getLearnerProfile } from "@/lib/learner-profile";
import { listGradeLevels } from "@/lib/school-settings";

const LATER: { key: "attendance" | "work" | "results"; title: string; task: string }[] = [
  { key: "attendance", title: "Attendance", task: "P6-09" },
  { key: "work", title: "Homework and assignments", task: "P7" },
  { key: "results", title: "Tests and results", task: "P8" },
];

/**
 * One learner's profile, shaped by who is looking (P3-11): school admins see
 * everything, teachers see the learners they teach, parents their own child,
 * learners themselves. The database leaves out what a viewer may not see.
 */
export function LearnerProfileView({ learnerId }: { learnerId: string }) {
  const profile = useQuery({
    queryKey: ["learner-profile", learnerId],
    retry: false,
    queryFn: () => getLearnerProfile(learnerId),
  });
  const grades = useQuery({ queryKey: ["grade-levels"], retry: false, queryFn: listGradeLevels });

  if (profile.isLoading) return <LoadingState label="Loading the profile…" rows={4} />;
  if (profile.isError || !profile.data) {
    return (
      <ErrorState
        title="This profile isn't available"
        description="It may not exist, or you may not be allowed to see it."
        onRetry={() => void profile.refetch()}
      />
    );
  }
  const p = profile.data;
  const grade = grades.data?.find((g) => g.code === p.gradeCode)?.label ?? p.gradeCode;
  const language = LANGUAGES.find((l) => l.code === p.homeLanguage)?.name;

  return (
    <div className="learner-detail">
      <section className="workspace-panel" aria-label="Profile">
        <SectionHeader
          eyebrow={p.learnerNumber}
          title={`${p.preferredName ?? p.firstName} ${p.lastName}`}
        />
        <dl className="learner-facts">
          <div>
            <dt>Grade</dt>
            <dd>{grade}</dd>
          </div>
          <div>
            <dt>How they attend</dt>
            <dd>{learningModeLabel(p.learningMode)}</dd>
          </div>
          {p.dateOfBirth ? (
            <div>
              <dt>Date of birth</dt>
              <dd>{formatDate(p.dateOfBirth)}</dd>
            </div>
          ) : null}
          {language ? (
            <div>
              <dt>Home language</dt>
              <dd>{language}</dd>
            </div>
          ) : null}
        </dl>
      </section>

      {p.schools.map((s) => (
        <section key={s.institutionId} className="workspace-panel" aria-label={`At ${s.name}`}>
          <SectionHeader
            eyebrow="SCHOOL"
            title={s.name}
            action={
              s.enrolled ? (
                <StatusPill tone="success">Enrolled</StatusPill>
              ) : (
                <StatusPill>Not enrolled</StatusPill>
              )
            }
          />
          <p>{s.className ? `Class ${s.className}` : "Not in a class."}</p>
          {s.taughtByMe.length > 0 ? (
            <p className="people-note">You teach: {s.taughtByMe.join(", ")}</p>
          ) : null}
          {s.classHistory.length > 0 ? (
            <ul className="learner-plain-list" aria-label={`Class history at ${s.name}`}>
              {s.classHistory.map((c, i) => (
                <li key={`${c.className}-${c.startedOn}-${i}`}>
                  <strong>{c.className}</strong>{" "}
                  <span className="people-note">
                    {c.year} · {formatDate(c.startedOn)}
                    {c.endedOn ? ` to ${formatDate(c.endedOn)}` : " to now"}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
          {s.enrolments.length > 0 ? (
            <ul className="learner-plain-list" aria-label={`Enrolment at ${s.name}`}>
              {s.enrolments.map((e, i) => (
                <li key={`${e.enrolledOn}-${i}`}>
                  {e.status === "active" ? "Enrolled" : "Left"}{" "}
                  <span className="people-note">
                    {formatDate(e.enrolledOn)}
                    {e.endedOn ? ` to ${formatDate(e.endedOn)}` : " to now"}
                    {e.endedReason ? ` · ${e.endedReason}` : ""}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      ))}

      <section className="workspace-panel" aria-label="Subjects">
        <SectionHeader eyebrow="LEARNING" title="Subjects" />
        {p.subjects.length === 0 ? (
          <p className="people-note">No subjects yet.</p>
        ) : (
          <ul className="learner-tags">
            {p.subjects.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ul>
        )}
      </section>

      {p.guardians.length > 0 ? (
        <section className="workspace-panel" aria-label="Parents and guardians">
          <SectionHeader
            eyebrow="FAMILY"
            title={p.view === "parent" ? "You" : "Parents and guardians"}
          />
          <ul className="learner-plain-list">
            {p.guardians.map((g) => (
              <li key={g.name}>
                <strong>{g.name}</strong>{" "}
                <span className="people-note">
                  · {relationshipLabel(g.relationship)}
                  {g.isPrimary ? " · Main contact" : ""}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {LATER.map((s) => (
        <section key={s.key} className="workspace-panel" aria-label={s.title}>
          <SectionHeader eyebrow="ACADEMIC HISTORY" title={s.title} />
          <p className="people-note">
            {p[s.key].length === 0
              ? `Nothing recorded yet. This appears once LearnBridge records it (tracker task ${s.task}).`
              : ""}
          </p>
        </section>
      ))}
    </div>
  );
}
