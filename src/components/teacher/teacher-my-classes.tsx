import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { BookOpen, Users } from "lucide-react";
import { useState } from "react";

import { useAuth } from "@/components/auth/auth-provider";
import { EmptyState, ErrorState, LoadingState } from "@/components/design/states";
import { StatusPill } from "@/components/design/status-pill";
import { Button } from "@/components/ui/button";
import { formatDate } from "@/domain/school-settings";
import { myClassList, myTeaching, teachingError, type MyTeaching } from "@/lib/teaching";

/**
 * A teacher's real classes and subjects, from their school's assignments
 * (P3-10). Each opens to its class list: names and learner numbers only.
 */
export function TeacherMyClasses() {
  const { user } = useAuth();
  const teaching = useQuery({
    queryKey: ["my-teaching", user?.id ?? "signed-out"],
    enabled: Boolean(user),
    queryFn: myTeaching,
  });

  if (teaching.isLoading) return <LoadingState label="Loading your classes…" rows={3} />;
  if (teaching.isError) {
    return (
      <ErrorState
        title="Your classes didn't load"
        description={teachingError(teaching.error)}
        onRetry={() => void teaching.refetch()}
      />
    );
  }
  const list = teaching.data ?? [];
  if (list.length === 0) {
    return (
      <EmptyState
        icon={Users}
        title="No classes assigned yet"
        description="Your school administrator assigns you to classes and subjects. They'll appear here."
      />
    );
  }
  return (
    <ul className="school-sections" aria-label="Your classes and subjects">
      {list.map((t) => (
        <TeachingCard key={t.id} teaching={t} />
      ))}
    </ul>
  );
}

function TeachingCard({ teaching: t }: { teaching: MyTeaching }) {
  const [open, setOpen] = useState(false);
  const upcoming = t.startsOn > new Date().toISOString().slice(0, 10);
  const learners = useQuery({
    queryKey: ["my-class-list", t.classId],
    enabled: open && !upcoming,
    retry: false,
    queryFn: () => myClassList(t.classId),
  });

  return (
    <li className="workspace-panel teaching-card" aria-label={`${t.className} ${t.subjectName}`}>
      <span className="teaching-card-head">
        <span className="subject-mark subject-mark--blue">
          <BookOpen aria-hidden="true" />
        </span>
        <span>
          <strong>
            {t.className} · {t.subjectName}
          </strong>
          <small>
            {t.institutionName} · {t.learnerCount} learner{t.learnerCount === 1 ? "" : "s"}
          </small>
        </span>
      </span>
      <span className="people-confirm">
        <StatusPill tone={t.role === "lead" ? "success" : "info"}>
          {t.role === "lead" ? "Lead teacher" : "Co-teacher"}
        </StatusPill>
        {upcoming ? <StatusPill tone="warning">Starts {formatDate(t.startsOn)}</StatusPill> : null}
      </span>
      {!upcoming ? (
        <Button size="sm" variant="outline" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          {open ? "Hide class list" : "Class list"}
        </Button>
      ) : null}
      {open ? (
        learners.isLoading ? (
          <LoadingState label="Loading the class list…" rows={2} />
        ) : learners.isError ? (
          <p className="form-message form-message--error" role="alert">
            {teachingError(learners.error)}
          </p>
        ) : (
          <ol
            className="learner-plain-list teaching-class-list"
            aria-label={`Class list ${t.className}`}
          >
            {(learners.data ?? []).map((l) => (
              <li key={l.learnerId}>
                <Link
                  to="/teach/learners/$learnerId"
                  params={{ learnerId: l.learnerId }}
                  className="learner-link"
                >
                  {l.preferredName ?? l.firstName} {l.lastName}
                </Link>{" "}
                <span className="people-note">{l.learnerNumber}</span>
              </li>
            ))}
          </ol>
        )
      ) : null}
    </li>
  );
}
