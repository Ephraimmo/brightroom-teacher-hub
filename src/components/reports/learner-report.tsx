import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Award, FileText } from "lucide-react";
import { useState, type FormEvent } from "react";

import { AppShell } from "@/components/app-shell/app-shell";
import { FormField } from "@/components/design/form-field";
import { SectionHeader } from "@/components/design/page-header";
import { EmptyState, ErrorState, LoadingState } from "@/components/design/states";
import { StatusPill } from "@/components/design/status-pill";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  ATTENTION_LABEL,
  analyticsPeriod,
  METRIC_DEFINITIONS,
  percent,
  showPercent,
  showTrend,
} from "@/domain/analytics";
import {
  certificateKindLabel,
  learnerReportSheets,
  reportMessage,
  type ReportFigures,
} from "@/domain/reports";
import { fileSlug } from "@/domain/results";
import { downloadXlsx } from "@/domain/xlsx";
import { myChildren } from "@/lib/learners";
import {
  learnerCertificates,
  learnerCertificatesKey,
  learnerReport,
  learnerReportKey,
  type LearnerReport,
} from "@/lib/reports";

type Area = "learner" | "parent" | "teacher" | "school_admin";

/** Where each area opens a certificate. */
const CERTIFICATE_PATH: Record<Area, string> = {
  learner: "/learn/certificates",
  parent: "/family/certificates",
  teacher: "/teach/certificates",
  school_admin: "/school/certificates",
};

/** The learner's own report (P10-06). */
export function MyReportPage() {
  return (
    <AppShell
      role="learner"
      eyebrow="MY LEARNING"
      title="My report"
      description="Your live lesson attendance, homework and test results by subject. Print it or save it as a PDF or Excel file."
    >
      <LearnerReportView learnerId={null} area="learner" />
    </AppShell>
  );
}

/** A parent's children's reports (P10-06). */
export function FamilyReportPage() {
  const children = useQuery({ queryKey: ["my-children"], queryFn: myChildren, retry: false });
  const [chosen, setChosen] = useState<string | null>(null);
  const list = children.data ?? [];
  const learnerId = chosen ?? list[0]?.id ?? null;
  return (
    <AppShell
      role="parent"
      eyebrow="MY FAMILY"
      title="Reports"
      description="Each child's attendance, homework and test results by subject, with their certificates."
    >
      {children.isLoading ? (
        <LoadingState label="Loading your children…" rows={2} />
      ) : children.isError ? (
        <ErrorState title="Your children didn't load" onRetry={() => void children.refetch()} />
      ) : !learnerId ? (
        <EmptyState icon={FileText} title="No children linked to your account yet" />
      ) : (
        <>
          {list.length > 1 ? (
            <FormField id="report-child" label="Child">
              <select
                className="native-select no-print"
                value={learnerId}
                onChange={(e) => setChosen(e.currentTarget.value)}
              >
                {list.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.preferredName || c.firstName} {c.lastName}
                  </option>
                ))}
              </select>
            </FormField>
          ) : null}
          <LearnerReportView key={learnerId} learnerId={learnerId} area="parent" />
        </>
      )}
    </AppShell>
  );
}

/** A learner's report for school staff, opened from analytics (P10-06). */
export function StaffReportPage({
  learnerId,
  area,
}: {
  learnerId: string;
  area: "teacher" | "school_admin";
}) {
  return (
    <AppShell
      role={area}
      eyebrow="REPORTS"
      title="Learner report"
      description="Attendance, homework and test results by subject, counted from the records."
    >
      <p className="no-print">
        <Link to={area === "teacher" ? "/teach/analytics" : "/school/analytics"}>
          ← Back to analytics
        </Link>
      </p>
      <LearnerReportView learnerId={learnerId} area={area} />
    </AppShell>
  );
}

function figureRow(f: ReportFigures) {
  return (
    <>
      <td>
        {showPercent(percent({ numerator: f.live.attended, denominator: f.live.expected }))}
        {f.live.expected > 0 ? (
          <span className="people-note">
            {" "}
            {f.live.attended}/{f.live.expected}
          </span>
        ) : null}
      </td>
      <td>
        {showPercent(percent({ numerator: f.homework.handedIn, denominator: f.homework.expected }))}
        {f.homework.expected > 0 ? (
          <span className="people-note">
            {" "}
            {f.homework.handedIn}/{f.homework.expected}
          </span>
        ) : null}
      </td>
      <td>{showPercent(f.homework.averageMark)}</td>
      <td>
        {showPercent(f.tests.average)}
        {f.tests.marked > 0 ? (
          <span className="people-note"> ({f.tests.marked} marked)</span>
        ) : null}
      </td>
      <td>{showTrend(f.tests.trend)}</td>
    </>
  );
}

export function LearnerReportView({ learnerId, area }: { learnerId: string | null; area: Area }) {
  const [draft, setDraft] = useState({ from: "", to: "" });
  const [period, setPeriod] = useState(() => {
    const p = analyticsPeriod("", "");
    return "error" in p ? { from: "", to: "" } : p;
  });
  const [periodError, setPeriodError] = useState<string | null>(null);
  const report = useQuery({
    queryKey: learnerReportKey(learnerId, period.from, period.to),
    queryFn: () => learnerReport(learnerId, period.from, period.to),
    retry: false,
  });

  const apply = (e: FormEvent) => {
    e.preventDefault();
    const p = analyticsPeriod(draft.from, draft.to);
    if ("error" in p) return setPeriodError(p.error);
    setPeriodError(null);
    setPeriod(p);
  };

  return (
    <div className="learner-report-page">
      <form className="analytics-period no-print" onSubmit={apply}>
        <label>
          From
          <Input
            type="date"
            value={draft.from}
            onChange={(e) => setDraft({ ...draft, from: e.target.value })}
          />
        </label>
        <label>
          To
          <Input
            type="date"
            value={draft.to}
            onChange={(e) => setDraft({ ...draft, to: e.target.value })}
          />
        </label>
        <Button type="submit" size="sm">
          Show
        </Button>
        <span className="people-note">Leave the dates empty for the last 90 days.</span>
        {periodError ? (
          <p className="form-error" role="alert">
            {periodError}
          </p>
        ) : null}
      </form>

      {report.isLoading ? (
        <LoadingState label="Counting attendance, homework and tests…" rows={3} />
      ) : report.isError ? (
        <ErrorState
          title="The report didn't load"
          description={reportMessage(report.error)}
          onRetry={() => void report.refetch()}
        />
      ) : report.data ? (
        <ReportSheet report={report.data} />
      ) : null}

      <CertificateList learnerId={learnerId} area={area} />
    </div>
  );
}

function ReportSheet({ report: r }: { report: LearnerReport }) {
  const download = () =>
    downloadXlsx(
      `${fileSlug(`report ${r.learner.name} ${r.from} ${r.to}`)}.xlsx`,
      learnerReportSheets(r),
    );
  return (
    <>
      <div className="report-actions no-print">
        <Button size="sm" onClick={() => window.print()}>
          Print / save as PDF
        </Button>
        <Button size="sm" variant="outline" onClick={download}>
          Download Excel
        </Button>
      </div>
      <article className="learner-report" aria-label={`Report for ${r.learner.name}`}>
        <header className="learner-report-head">
          <div>
            <p className="learner-report-school">{r.school.name}</p>
            <p className="people-note">
              {[
                r.school.emisNumber ? `EMIS ${r.school.emisNumber}` : null,
                r.school.address,
                r.school.contactPhone,
                r.school.contactEmail,
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          </div>
          <p className="learner-report-brand">LearnBridge</p>
        </header>
        <h2 className="learner-report-title">Learner report</h2>
        <dl className="learner-report-facts">
          <div>
            <dt>Learner</dt>
            <dd>{r.learner.name}</dd>
          </div>
          <div>
            <dt>Learner number</dt>
            <dd>{r.learner.learnerNumber ?? "—"}</dd>
          </div>
          <div>
            <dt>Grade and class</dt>
            <dd>
              {r.learner.grade}, class {r.learner.className}
            </dd>
          </div>
          <div>
            <dt>Period</dt>
            <dd>
              {r.from} to {r.to}
            </dd>
          </div>
        </dl>
        {r.limitedToMySubjects ? (
          <p className="people-note">Only the subjects you teach this learner are shown.</p>
        ) : null}

        {r.subjects.length === 0 ? (
          <EmptyState icon={FileText} title="No subjects recorded for this learner yet" />
        ) : (
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">Subject</th>
                  <th scope="col">Live attendance</th>
                  <th scope="col">Homework handed in</th>
                  <th scope="col">Homework mark</th>
                  <th scope="col">Test average</th>
                  <th scope="col">Progress</th>
                </tr>
              </thead>
              <tbody>
                {r.subjects.map((s) => (
                  <tr key={s.subjectCode}>
                    <th scope="row">{s.subjectName}</th>
                    {figureRow(s)}
                  </tr>
                ))}
              </tbody>
              {r.overall ? (
                <tfoot>
                  <tr>
                    <th scope="row">All subjects</th>
                    {figureRow(r.overall)}
                  </tr>
                </tfoot>
              ) : null}
            </table>
          </div>
        )}

        {r.overall && r.overall.attention.length > 0 ? (
          <ul className="analytics-reasons">
            {r.overall.attention.map((a) => (
              <li key={a}>
                <StatusPill tone="warning">{ATTENTION_LABEL[a]}</StatusPill>
              </li>
            ))}
          </ul>
        ) : null}

        <footer className="learner-report-foot people-note">
          <p>
            {METRIC_DEFINITIONS.attendance.label}: {METRIC_DEFINITIONS.attendance.explain}{" "}
            {METRIC_DEFINITIONS.testAverage.label}: {METRIC_DEFINITIONS.testAverage.explain}
          </p>
          <p>
            Generated {new Date(r.generatedAt).toLocaleString("en-ZA")} from the school's records.
          </p>
        </footer>
      </article>
    </>
  );
}

function CertificateList({ learnerId, area }: { learnerId: string | null; area: Area }) {
  const list = useQuery({
    queryKey: learnerCertificatesKey(learnerId),
    queryFn: () => learnerCertificates(learnerId),
    retry: false,
  });
  const items = list.data ?? [];
  return (
    <section className="report-certificates no-print" aria-label="Certificates">
      <SectionHeader title="Certificates" />
      {list.isLoading ? (
        <LoadingState label="Loading certificates…" rows={1} />
      ) : list.isError ? (
        <ErrorState title="Certificates didn't load" onRetry={() => void list.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState icon={Award} title="No certificates yet" />
      ) : (
        <ul className="certificate-items">
          {items.map((c) => (
            <li key={c.id}>
              <Award aria-hidden className="size-4" />
              <span>
                <strong>{c.title}</strong>{" "}
                <span className="people-note">
                  {certificateKindLabel(c.kind)} · {c.issuedOn}
                </span>
              </span>
              {c.status === "revoked" ? <StatusPill tone="danger">Revoked</StatusPill> : null}
              <a href={`${CERTIFICATE_PATH[area]}/${encodeURIComponent(c.id)}`}>View and print</a>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
