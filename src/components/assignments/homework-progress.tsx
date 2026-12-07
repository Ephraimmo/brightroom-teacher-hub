import { useQuery } from "@tanstack/react-query";

import { useAuth } from "@/components/auth/auth-provider";
import { DashboardPanel } from "@/components/dashboard/dashboard-parts";
import { LoadingState } from "@/components/design/states";
import { StatusPill } from "@/components/design/status-pill";
import { whenText } from "@/domain/assignments";
import { countStates, HOMEWORK_LABELS, HOMEWORK_TONES } from "@/domain/homework";
import { scoreText } from "@/domain/marking";
import { learnerHomework, teacherHomeworkProgress } from "@/lib/homework";

/** One child's homework and where each piece stands, for a parent (P7-04). */
export function ChildHomeworkPanel({ learnerId, name }: { learnerId: string; name: string }) {
  const { user } = useAuth();
  const homework = useQuery({
    queryKey: ["learner-homework", user?.id ?? "signed-out", learnerId],
    enabled: Boolean(user),
    retry: false,
    queryFn: () => learnerHomework(learnerId),
  });

  return (
    <DashboardPanel id={`homework-${learnerId}`} eyebrow="HOMEWORK" title={`${name}'s homework`}>
      {homework.isLoading ? (
        <LoadingState label="Loading homework…" rows={2} />
      ) : homework.isError ? (
        <p className="people-note">Homework couldn't load.</p>
      ) : homework.data === null ? (
        <p className="people-note">Homework isn't switched on yet.</p>
      ) : (homework.data ?? []).length === 0 ? (
        <p className="people-note">No homework has been set yet.</p>
      ) : (
        <>
          <p className="homework-counts">
            {countStates((homework.data ?? []).map((h) => h.state)).map((c) => (
              <StatusPill key={c.state} tone={HOMEWORK_TONES[c.state]}>
                {c.count} {HOMEWORK_LABELS[c.state].toLowerCase()}
              </StatusPill>
            ))}
          </p>
          <ul className="learner-plain-list" aria-label={`${name}'s homework list`}>
            {(homework.data ?? []).slice(0, 10).map((h) => (
              <li key={h.assignmentId} className="class-member">
                <span>
                  <strong>{h.title}</strong>{" "}
                  <span className="people-note">
                    {h.subjectName} · due {whenText(h.dueAt)}
                    {h.state === "marked" ? ` · ${scoreText(h.score, h.maxMarks)}` : ""}
                  </span>
                </span>
                <StatusPill tone={HOMEWORK_TONES[h.state]}>{HOMEWORK_LABELS[h.state]}</StatusPill>
              </li>
            ))}
          </ul>
        </>
      )}
    </DashboardPanel>
  );
}

/** Marking waiting and class progress, on the teacher dashboard (P7-04). */
export function TeacherHomeworkPanel() {
  const { user } = useAuth();
  const progress = useQuery({
    queryKey: ["teacher-homework-progress", user?.id ?? "signed-out"],
    enabled: Boolean(user),
    retry: false,
    queryFn: teacherHomeworkProgress,
  });
  const released = (progress.data ?? []).filter((a) => a.released);

  return (
    <DashboardPanel
      id="work"
      eyebrow="STUDENT WORK"
      title="Work and marking"
      link={{ to: "/teach/homework", label: "Homework & tests" }}
    >
      {progress.isLoading ? (
        <LoadingState label="Loading homework progress…" rows={2} />
      ) : progress.isError ? (
        <p className="people-note">Homework progress couldn't load.</p>
      ) : progress.data === null ? (
        <p className="people-note">Homework isn't switched on yet.</p>
      ) : released.length === 0 ? (
        <p className="people-note">No assignments are out. Set one on Homework &amp; tests.</p>
      ) : (
        <ul className="learner-plain-list" aria-label="Homework progress">
          {released.slice(0, 6).map((a) => (
            <li key={a.assignmentId} aria-label={a.title}>
              <strong>{a.title}</strong>{" "}
              <span className="people-note">
                due {whenText(a.dueAt)}
                {a.toMark > 0 ? ` · ${a.toMark} to mark` : ""}
              </span>
              <p className="homework-counts">
                {countStates(a.learners.map((l) => l.state)).map((c) => (
                  <StatusPill key={c.state} tone={HOMEWORK_TONES[c.state]}>
                    {c.count} {HOMEWORK_LABELS[c.state].toLowerCase()}
                  </StatusPill>
                ))}
              </p>
            </li>
          ))}
        </ul>
      )}
    </DashboardPanel>
  );
}
