import { useQuery } from "@tanstack/react-query";
import { BookOpen, CalendarDays, GraduationCap, Video } from "lucide-react";

import { AppShell } from "@/components/app-shell/app-shell";
import { useAuth } from "@/components/auth/auth-provider";
import { DashboardPanel, Figures } from "@/components/dashboard/dashboard-parts";
import { EmptyState, ErrorState, LoadingState } from "@/components/design/states";
import {
  greetingName,
  teachersLine,
  termProgress,
  type LearnerSchool,
  type LearningOverview,
} from "@/domain/learner-dashboard";
import { formatDate } from "@/domain/school-settings";
import { userMessageFor } from "@/lib/user-messages";
import { loadLearningOverview } from "@/lib/learner-dashboard";

/** What My learning will show once the tracker tasks that build it are done. */
const COMING = [
  {
    icon: CalendarDays,
    title: "Timetable",
    text: "Your lessons for each day, with times and rooms (tracker task P4-06).",
  },
  {
    icon: Video,
    title: "Upcoming lessons",
    text: "Live and in-person lessons you can join (tracker task P6-02).",
  },
] as const;

/**
 * Learner home (P4-04): the learner's own school, class, term and subjects
 * with who teaches them. Only the signed-in learner's record is ever loaded
 * (my_learning_overview).
 */
export function LearnHome() {
  const { user } = useAuth();
  const overview = useQuery({
    queryKey: ["my-learning", user?.id ?? "signed-out"],
    enabled: Boolean(user),
    queryFn: loadLearningOverview,
    retry: false,
  });
  const data = overview.data ?? null;

  return (
    <AppShell
      role="learner"
      eyebrow="MY LEARNING"
      title={data ? `Hello, ${greetingName(data)}` : "My learning"}
      description="Your school, class, term and subjects. Only you can see your own learning space."
    >
      {overview.isLoading ? (
        <LoadingState label="Loading your learning space…" rows={3} />
      ) : overview.isError ? (
        <ErrorState
          title="Your learning space didn't load"
          description={userMessageFor(overview.error).description}
          onRetry={() => void overview.refetch()}
        />
      ) : !data ? (
        <EmptyState
          icon={GraduationCap}
          title="No learner record is linked to your account"
          description="Your school links your account to your learner record. Ask your school if this looks wrong."
        />
      ) : (
        <Overview data={data} />
      )}
    </AppShell>
  );
}

function Overview({ data }: { data: LearningOverview }) {
  return (
    <>
      <DashboardPanel id="me" eyebrow="ABOUT ME" title="My details">
        <Figures
          rows={[
            { label: "Grade", value: data.learner.gradeLabel || "—" },
            { label: "Learner number", value: data.learner.learnerNumber },
          ]}
        />
      </DashboardPanel>

      {data.schools.length === 0 ? (
        <EmptyState
          icon={BookOpen}
          title="You're not enrolled at a school right now"
          description="When a school enrols you, your class, term and subjects appear here."
        />
      ) : (
        data.schools.map((school) => <SchoolSection key={school.institutionId} school={school} />)
      )}

      <DashboardPanel
        id="homework"
        eyebrow="HOMEWORK"
        title="Homework"
        link={{ to: "/learn/homework", label: "Open homework" }}
      >
        <p className="people-note">See what's due, hand in your work and read your feedback.</p>
      </DashboardPanel>

      <DashboardPanel id="coming" eyebrow="COMING SOON" title="Still being built">
        <ul className="learn-coming">
          {COMING.map((item) => (
            <li key={item.title}>
              <item.icon aria-hidden="true" />
              <div>
                <strong>{item.title}</strong>
                <span>{item.text}</span>
              </div>
            </li>
          ))}
        </ul>
      </DashboardPanel>
    </>
  );
}

function SchoolSection({ school }: { school: LearnerSchool }) {
  const progress = school.term ? termProgress(school.term) : null;

  return (
    <section className="learn-school" aria-label={`My learning at ${school.name}`}>
      <div className="overview-grid">
        <DashboardPanel
          id={`school-${school.institutionId}`}
          eyebrow="MY SCHOOL"
          title={school.name}
        >
          <Figures
            rows={[
              { label: "Class", value: school.className ?? "Not in a class yet" },
              { label: "Academic year", value: school.academicYear ?? "Not set yet" },
            ]}
          />
        </DashboardPanel>
        <DashboardPanel id={`term-${school.institutionId}`} eyebrow="THIS TERM" title="Term">
          {school.term && progress ? (
            <div className="learn-term">
              <p>
                <strong>Term {school.term.number}</strong>: {formatDate(school.term.startsOn)} to{" "}
                {formatDate(school.term.endsOn)}
              </p>
              <meter
                min={0}
                max={100}
                value={progress.percent}
                aria-label={`Term ${school.term.number} progress`}
              >
                {progress.percent}%
              </meter>
              <p className="people-note">
                {progress.daysLeft === 0
                  ? "Today is the last day of term."
                  : `${progress.daysLeft} ${progress.daysLeft === 1 ? "day" : "days"} until the end of term.`}
              </p>
            </div>
          ) : school.nextTerm ? (
            <p className="people-note">
              It's the holidays. Term {school.nextTerm.number} starts on{" "}
              {formatDate(school.nextTerm.startsOn)}.
            </p>
          ) : (
            <p className="people-note">Your school hasn't published its term dates yet.</p>
          )}
        </DashboardPanel>
      </div>

      <DashboardPanel
        id={`subjects-${school.institutionId}`}
        eyebrow="SUBJECTS"
        title="My subjects"
      >
        {school.subjects.length === 0 ? (
          <p className="people-note">
            No subjects yet. Your school chooses your subjects when it registers you.
          </p>
        ) : (
          <ul className="school-sections learn-subjects" aria-label="My subjects">
            {school.subjects.map((subject) => (
              <li key={subject.code} className="workspace-panel" aria-label={subject.name}>
                <strong>{subject.name}</strong>
                <span>{teachersLine(subject.teachers)}</span>
              </li>
            ))}
          </ul>
        )}
      </DashboardPanel>
    </section>
  );
}
