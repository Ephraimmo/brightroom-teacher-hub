import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  CalendarCheck,
  ClipboardCheck,
  GraduationCap,
  HeartHandshake,
  School,
  Users,
} from "lucide-react";

import {
  AttentionPanel,
  DashboardPanel,
  Figures,
  Metric,
} from "@/components/dashboard/dashboard-parts";
import { EmptyState, ErrorState, LoadingState } from "@/components/design/states";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { countOf } from "@/domain/platform-dashboard";
import { ROLE_CHANGE_MESSAGES, roleChangeProblem } from "@/domain/role-assignment";
import { schoolAttentionItems } from "@/domain/school-dashboard";
import { formatDate } from "@/domain/school-settings";
import { MEMBERSHIP_ROLE_LABELS } from "@/domain/schools";
import { loadSchoolSummary } from "@/lib/school-dashboard";

import { PeriodFilter } from "./period-filter";
import { SchoolShell } from "./school-shell";
import { usePeriodFilter } from "./use-period-filter";

/** The links on the school home page, one per school-admin page that exists. */
const SECTIONS: { to: string; title: string; text: string }[] = [
  {
    to: "/school/learners",
    title: "Learners",
    text: "Register learners with their grade, subjects and parents; withdraw or reinstate them.",
  },
  {
    to: "/school/classes",
    title: "Classes",
    text: "Classes for each year and grade, class lists, moves and promotion.",
  },
  {
    to: "/school/subjects",
    title: "Subjects",
    text: "The subjects you offer in each grade, including your own.",
  },
  {
    to: "/school/staff",
    title: "Staff",
    text: "Invite teachers and administrators; edit, suspend or remove them.",
  },
  {
    to: "/school/parents",
    title: "Parents and guardians",
    text: "Parent records, relationships and how to contact them.",
  },
  {
    to: "/school/settings",
    title: "Settings",
    text: "School details, academic years and terms, grades and policies.",
  },
];

/**
 * School admin home (P4-02): this school's numbers, what needs attention, and
 * where to go next. Every number comes from school_dashboard_summary(), which
 * counts this school only.
 */
export function SchoolHome() {
  return (
    <SchoolShell
      title="School overview"
      description="Learners, staff, classes and families at your school, from your school's own records."
    >
      {(school) => (
        <>
          <section className="workspace-panel school-summary">
            <p className="section-eyebrow">YOUR SCHOOL</p>
            <h2>{school.name}</h2>
            <p className="people-note">
              You're a {MEMBERSHIP_ROLE_LABELS[school.role].toLowerCase()}
              {school.title ? ` (${school.title})` : ""} here.
            </p>
          </section>
          <CurrentPeriod institutionId={school.institutionId} />
          <SchoolDashboard institutionId={school.institutionId} />
          <h2 className="school-manage-heading">Manage your school</h2>
          <ul className="school-sections">
            {SECTIONS.map((s) => (
              <li key={s.to} className="workspace-panel">
                <Link to={s.to} className="school-section-link">
                  <strong>{s.title}</strong>
                  <span>{s.text}</span>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </SchoolShell>
  );
}

function SchoolDashboard({ institutionId }: { institutionId: string }) {
  const summary = useQuery({
    queryKey: ["school-summary", institutionId],
    queryFn: () => loadSchoolSummary(institutionId),
    retry: false,
  });

  if (summary.isLoading) return <LoadingState label="Loading your school's numbers…" rows={3} />;
  if (summary.isError) {
    return (
      <ErrorState
        title="Your school's numbers didn't load"
        description={ROLE_CHANGE_MESSAGES[roleChangeProblem(summary.error)]}
        onRetry={() => void summary.refetch()}
      />
    );
  }
  const s = summary.data;
  if (!s) return null;

  return (
    <>
      <section className="metrics-grid" aria-label="School summary">
        <Metric
          icon={GraduationCap}
          tone="green"
          label="Learners enrolled"
          value={s.learners.enrolled}
          detail={`${s.learners.newLast30Days.toLocaleString("en-ZA")} new in 30 days`}
        />
        <Metric
          icon={Users}
          tone="blue"
          label="Teachers"
          value={s.staff.teachers}
          detail={countOf(s.staff.admins, "administrator")}
        />
        <Metric
          icon={School}
          tone="amber"
          label={s.academicYear ? `Classes in ${s.academicYear}` : "Classes"}
          value={s.classes.active}
          detail={`${countOf(s.classes.learnersPlaced, "learner")} placed`}
        />
        <Metric
          icon={HeartHandshake}
          tone="coral"
          label="Parent records"
          value={s.parents.records}
          detail={`${s.parents.withAccount.toLocaleString("en-ZA")} with an account`}
        />
      </section>

      <AttentionPanel items={schoolAttentionItems(s)} />

      <div className="overview-grid">
        <div className="dashboard-column">
          <DashboardPanel
            id="grades"
            eyebrow="LEARNERS"
            title="Learners by grade"
            link={{ to: "/school/learners", label: "Open Learners" }}
          >
            {s.grades.length === 0 ? (
              <p className="people-note">
                No grades are set up yet. Choose the grades you teach in Settings.
              </p>
            ) : (
              <div className="audit-table-wrap">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Grade</TableHead>
                      <TableHead className="text-right">Learners</TableHead>
                      <TableHead className="text-right">Classes</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {s.grades.map((g) => (
                      <TableRow key={g.gradeCode}>
                        <TableCell>{g.label}</TableCell>
                        <TableCell className="text-right">{g.learners}</TableCell>
                        <TableCell className="text-right">{g.classes}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </DashboardPanel>
          <DashboardPanel id="learner-records" eyebrow="RECORDS" title="Learner records">
            <Figures
              rows={[
                { label: "Not in a class yet", value: s.learners.notInClass },
                { label: "No parent or guardian linked", value: s.learners.withoutParent },
                { label: "No subjects chosen", value: s.learners.withoutSubjects },
                { label: "With their own login", value: s.learners.withLogin },
                { label: "Left in the last 30 days", value: s.learners.leftLast30Days },
              ]}
            />
          </DashboardPanel>
        </div>
        <div className="dashboard-column">
          <DashboardPanel
            id="staff-classes"
            eyebrow="STAFF AND CLASSES"
            title="Staff and classes"
            link={{ to: "/school/staff", label: "Open Staff" }}
          >
            <Figures
              rows={[
                { label: "Teachers", value: s.staff.teachers },
                { label: "Administrators", value: s.staff.admins },
                { label: "Suspended staff", value: s.staff.suspended },
                { label: "Open staff invitations", value: s.invitations.open },
                { label: "Full classes", value: s.classes.full },
                { label: "Classes without subjects", value: s.classes.withoutSubjects },
                { label: "Subjects offered", value: s.subjectsOffered },
                { label: "Changes in the last 7 days", value: s.activity.last7Days },
              ]}
            />
          </DashboardPanel>
          <DashboardPanel id="attendance" eyebrow="ATTENDANCE" title="Attendance">
            <EmptyState
              icon={CalendarCheck}
              title="Attendance isn't recorded yet"
              description="Attendance for live and in-person lessons arrives with tracker task P6-09. This school's attendance rates will show here."
            />
          </DashboardPanel>
          <DashboardPanel id="results" eyebrow="ACADEMIC RESULTS" title="Academic results">
            <EmptyState
              icon={ClipboardCheck}
              title="No results to summarise yet"
              description="Tests, marking and reports arrive with tracker tasks P8-01 to P8-08. Averages and learners who need support will show here."
            />
          </DashboardPanel>
        </div>
      </div>
    </>
  );
}

/** The current term, from the school's calendar (P3-02). */
function CurrentPeriod({ institutionId }: { institutionId: string }) {
  const { years, selection, setSelection, isLoading } = usePeriodFilter(institutionId);
  if (isLoading) return null;
  const year = years.find((y) => y.id === selection.yearId);
  const term = year?.terms.find((t) => t.id === selection.termId);
  return (
    <section className="workspace-panel school-summary" aria-label="Academic period">
      <p className="section-eyebrow">ACADEMIC CALENDAR</p>
      {year ? (
        <>
          <h2>
            {year.label}
            {term ? `, Term ${term.number}` : ""}
          </h2>
          <p className="people-note">
            {term
              ? `${formatDate(term.startsOn)} to ${formatDate(term.endsOn)}`
              : "No term is set for today. Add terms in Settings."}
          </p>
          <PeriodFilter years={years} selection={selection} onChange={setSelection} />
        </>
      ) : (
        <p className="people-note">
          No academic year set up yet. Add one in Settings so classes and reports can filter by
          term.
        </p>
      )}
    </section>
  );
}
