import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { BookOpen, CalendarDays, ClipboardList, Users } from "lucide-react";

import { useAuth } from "@/components/auth/auth-provider";
import { DashboardPanel, Metric } from "@/components/dashboard/dashboard-parts";
import { EmptyState, ErrorState, LoadingState } from "@/components/design/states";
import { StatusPill } from "@/components/design/status-pill";
import { formatDate } from "@/domain/school-settings";
import { formatClock, todayIn } from "@/domain/timetable";
import { alertText, myTeachingAlerts } from "@/lib/teacher-dashboard";
import { myTeaching, teachingError } from "@/lib/teaching";
import { listMyLessons } from "@/lib/timetable";

/**
 * Teacher dashboard (P4-03): today's lessons, the teacher's classes and
 * learner alerts, all limited to the classes and subjects the school has
 * assigned to them. Homework and marking arrive with P7.
 */
export function TeacherDashboard() {
  const { user } = useAuth();
  const key = user?.id ?? "signed-out";
  const teaching = useQuery({
    queryKey: ["my-teaching", key],
    enabled: Boolean(user),
    queryFn: myTeaching,
  });
  const today = todayIn();
  const lessons = useQuery({
    queryKey: ["my-lessons", key, today],
    enabled: Boolean(user),
    retry: false,
    queryFn: () => listMyLessons(today, today),
  });
  const alerts = useQuery({
    queryKey: ["my-teaching-alerts", key],
    enabled: Boolean(user),
    retry: false,
    queryFn: () => myTeachingAlerts(14),
  });

  if (teaching.isLoading) return <LoadingState label="Loading your teaching day…" rows={4} />;
  if (teaching.isError) {
    return (
      <ErrorState
        title="Your teaching day didn't load"
        description={teachingError(teaching.error)}
        onRetry={() => void teaching.refetch()}
      />
    );
  }
  const current = (teaching.data ?? []).filter((t) => t.startsOn <= today);
  const classes = new Map(current.map((t) => [t.classId, t]));
  const learners = [...classes.values()].reduce((n, t) => n + t.learnerCount, 0);
  const subjects = new Set(current.map((t) => t.subjectCode));
  const todays = (lessons.data ?? []).filter((l) => l.relation === "teaching");

  if (current.length === 0 && (teaching.data ?? []).length === 0) {
    return (
      <EmptyState
        icon={Users}
        title="No classes assigned yet"
        description="Your school administrator assigns you to classes and subjects. Your teaching day appears here once they do."
      />
    );
  }

  return (
    <>
      <section className="metrics-grid" aria-label="Teaching summary">
        <Metric
          icon={Users}
          tone="blue"
          label="Classes"
          value={classes.size}
          detail="assigned to you"
        />
        <Metric
          icon={BookOpen}
          tone="green"
          label="Learners"
          value={learners}
          detail="in those classes"
        />
        <Metric
          icon={ClipboardList}
          tone="amber"
          label="Subjects"
          value={subjects.size}
          detail="you teach"
        />
        <Metric
          icon={CalendarDays}
          tone="coral"
          label="Lessons today"
          value={todays.length}
          detail={formatDate(today)}
        />
      </section>

      <div className="overview-grid">
        <DashboardPanel
          id="today"
          eyebrow="TODAY"
          title="Today's lessons"
          link={{ to: "/teach/timetable", label: "Full week" }}
        >
          {lessons.isLoading ? (
            <LoadingState label="Loading today's lessons…" rows={2} />
          ) : lessons.isError ? (
            <p className="people-note">
              Today's lessons couldn't load. The timetable may not be set up yet.
            </p>
          ) : todays.length === 0 ? (
            <p className="people-note">No lessons on your timetable today.</p>
          ) : (
            <ul className="learner-plain-list" aria-label="Today's lessons">
              {todays.map((l) => (
                <li key={`${l.slotId}-${l.date}`} className="class-member">
                  <span>
                    <strong>
                      {formatClock(l.startsAt, l.timezone)}–{formatClock(l.endsAt, l.timezone)}
                    </strong>{" "}
                    {l.className} · {l.subjectName}
                    {l.room ? <span className="people-note"> · Room {l.room}</span> : null}
                  </span>
                  {l.cancelled ? <StatusPill tone="warning">Cancelled</StatusPill> : null}
                </li>
              ))}
            </ul>
          )}
        </DashboardPanel>

        <DashboardPanel id="alerts" eyebrow="LEARNERS" title="Learner alerts">
          {alerts.isLoading ? (
            <LoadingState label="Loading alerts…" rows={2} />
          ) : (alerts.data ?? []).length === 0 ? (
            <p className="people-note">No changes in your classes in the last two weeks.</p>
          ) : (
            <ul className="learner-plain-list" aria-label="Learner alerts">
              {(alerts.data ?? []).slice(0, 12).map((a) => (
                <li key={`${a.kind}-${a.learnerId}-${a.classId}-${a.subjectName ?? ""}`}>
                  <Link
                    to="/teach/learners/$learnerId"
                    params={{ learnerId: a.learnerId }}
                    className="learner-link"
                  >
                    {alertText(a)}
                  </Link>
                  {a.onDate ? <span className="people-note"> · {formatDate(a.onDate)}</span> : null}
                </li>
              ))}
            </ul>
          )}
        </DashboardPanel>

        <DashboardPanel
          id="my-classes"
          eyebrow="YOUR CLASSES"
          title="Classes"
          link={{ to: "/teach/classes", label: "All classes" }}
        >
          <ul className="learner-plain-list" aria-label="Your classes">
            {(teaching.data ?? []).map((t) => (
              <li key={t.id}>
                <strong>
                  {t.className} · {t.subjectName}
                </strong>{" "}
                <span className="people-note">
                  {t.learnerCount} learner{t.learnerCount === 1 ? "" : "s"}
                  {t.role === "co_teacher" ? " · co-teacher" : ""}
                  {t.startsOn > today ? ` · starts ${formatDate(t.startsOn)}` : ""}
                </span>
              </li>
            ))}
          </ul>
        </DashboardPanel>

        <DashboardPanel id="work" eyebrow="COMING SOON" title="Work and marking">
          <p className="people-note">
            Homework you set, submissions waiting for marking and tests to release will appear here
            (tracker tasks P7-01 to P7-04 and P8).
          </p>
        </DashboardPanel>
      </div>
    </>
  );
}
