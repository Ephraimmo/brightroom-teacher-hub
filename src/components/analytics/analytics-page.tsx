import { useQuery } from "@tanstack/react-query";
import { BarChart3 } from "lucide-react";
import { useState, type FormEvent } from "react";

import { AppShell } from "@/components/app-shell/app-shell";
import { SectionHeader } from "@/components/design/page-header";
import { EmptyState, ErrorState, LoadingState } from "@/components/design/states";
import { StatusPill } from "@/components/design/status-pill";
import { SchoolSwitcher } from "@/components/school/school-switcher";
import { useCurrentSchool } from "@/components/school/use-current-school";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  ATTENTION_LABEL,
  analyticsMessage,
  analyticsPeriod,
  METRIC_DEFINITIONS,
  percent,
  showPercent,
  showTrend,
  type MetricId,
} from "@/domain/analytics";
import { downloadText, fileSlug, toCsv } from "@/domain/results";
import { downloadXlsx } from "@/domain/xlsx";
import {
  classAnalyticsKey,
  classLearnerAnalytics,
  schoolAnalytics,
  schoolAnalyticsKey,
  type ClassAnalytics,
  type HomeworkCounts,
  type LiveCounts,
  type Period,
  type TestCounts,
} from "@/lib/analytics";

type Area = "teacher" | "school_admin";

/** Academic analytics (P10-05): attendance, homework and tests by class, then by learner. */
export function AnalyticsPage({ area }: { area: Area }) {
  const { schools, current, choose, isLoading, isError, refetch } = useCurrentSchool(area);
  return (
    <AppShell
      role={area}
      eyebrow="ANALYTICS"
      title="Academic analytics"
      description={
        area === "teacher"
          ? "Attendance, homework and test results for the classes and subjects you teach."
          : "Attendance, homework and test results for every class at your school."
      }
      topbarExtras={<SchoolSwitcher schools={schools} current={current} onChoose={choose} />}
    >
      {isLoading ? (
        <LoadingState label="Loading your school…" rows={2} />
      ) : isError ? (
        <ErrorState title="Your school didn't load" onRetry={() => void refetch()} />
      ) : !current ? (
        <EmptyState icon={BarChart3} title="No school linked to your account yet" />
      ) : (
        <Analytics key={current.institutionId} institutionId={current.institutionId} area={area} />
      )}
    </AppShell>
  );
}

/** A percentage with the counts behind it, so the figure can be checked. */
function Figure({
  value,
  of,
  unit,
}: {
  value: number | null;
  of?: [number, number];
  unit: string;
}) {
  return (
    <span className="analytics-figure">
      <strong>{showPercent(value)}</strong>
      {of && of[1] > 0 ? (
        <span className="people-note">
          {" "}
          {of[0]} of {of[1]} {unit}
        </span>
      ) : null}
    </span>
  );
}

const liveFigure = (c: LiveCounts) => (
  <Figure
    value={percent({ numerator: c.attended, denominator: c.expected })}
    of={[c.attended, c.expected]}
    unit="places"
  />
);
const handInFigure = (c: HomeworkCounts) => (
  <Figure
    value={percent({ numerator: c.handedIn, denominator: c.expected })}
    of={[c.handedIn, c.expected]}
    unit="pieces"
  />
);
const markFigure = (c: HomeworkCounts) => (
  <span className="analytics-figure">
    <strong>{showPercent(c.averageMark)}</strong>
    {c.marked > 0 ? <span className="people-note"> from {c.marked} marks</span> : null}
  </span>
);
const testFigure = (c: TestCounts) => (
  <span className="analytics-figure">
    <strong>{showPercent(c.average)}</strong>
    <span className="people-note">
      {" "}
      {c.marked} marked · {c.written} of {c.expected} written
    </span>
  </span>
);
const trendFigure = (v: number | null) => (
  <StatusPill tone={v === null ? "neutral" : v > 0 ? "success" : v < 0 ? "warning" : "info"}>
    {showTrend(v)}
  </StatusPill>
);

function Analytics({ institutionId, area }: { institutionId: string; area: Area }) {
  const [draft, setDraft] = useState({ from: "", to: "" });
  const [period, setPeriod] = useState<Period>(() => {
    const p = analyticsPeriod("", "");
    return "error" in p ? { from: "", to: "" } : p;
  });
  const [periodError, setPeriodError] = useState<string | null>(null);
  const [openClass, setOpenClass] = useState<ClassAnalytics | null>(null);

  const data = useQuery({
    queryKey: schoolAnalyticsKey(institutionId, period),
    queryFn: () => schoolAnalytics(institutionId, period, area),
    retry: false,
  });

  const apply = (e: FormEvent) => {
    e.preventDefault();
    const p = analyticsPeriod(draft.from, draft.to);
    if ("error" in p) {
      setPeriodError(p.error);
      return;
    }
    setPeriodError(null);
    setOpenClass(null);
    setPeriod(p);
  };

  const classes = data.data?.classes ?? [];
  const total = (f: (c: ClassAnalytics) => [number, number]) =>
    classes.reduce<[number, number]>((t, c) => [t[0] + f(c)[0], t[1] + f(c)[1]], [0, 0]);
  const live = total((c) => [c.live.attended, c.live.expected]);
  const handIn = total((c) => [c.homework.handedIn, c.homework.expected]);
  const tests = total((c) => [c.tests.written, c.tests.expected]);
  const attention = classes.reduce((t, c) => t + c.attention, 0);

  return (
    <div className="analytics">
      <form className="analytics-period" onSubmit={apply}>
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
        <span className="people-note">
          Showing {period.from} to {period.to}. Leave the dates empty for the last 90 days.
        </span>
        {periodError ? (
          <p className="form-error" role="alert">
            {periodError}
          </p>
        ) : null}
      </form>

      {data.isLoading ? (
        <LoadingState label="Counting attendance, homework and tests…" rows={3} />
      ) : data.isError ? (
        <ErrorState
          title="Analytics didn't load"
          description={analyticsMessage(data.error)}
          onRetry={() => void data.refetch()}
        />
      ) : classes.length === 0 ? (
        <EmptyState
          icon={BarChart3}
          title={
            area === "teacher"
              ? "You don't teach a class at this school right now"
              : "No active classes yet"
          }
        />
      ) : (
        <>
          <dl className="analytics-tiles">
            <div>
              <dt>{METRIC_DEFINITIONS.attendance.label}</dt>
              <dd>{showPercent(percent({ numerator: live[0], denominator: live[1] }))}</dd>
            </div>
            <div>
              <dt>{METRIC_DEFINITIONS.handIn.label}</dt>
              <dd>{showPercent(percent({ numerator: handIn[0], denominator: handIn[1] }))}</dd>
            </div>
            <div>
              <dt>{METRIC_DEFINITIONS.testParticipation.label}</dt>
              <dd>{showPercent(percent({ numerator: tests[0], denominator: tests[1] }))}</dd>
            </div>
            <div>
              <dt>Learners needing attention</dt>
              <dd>{attention}</dd>
            </div>
          </dl>

          <SectionHeader title="By class" />
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">Class</th>
                  <th scope="col">Learners</th>
                  <th scope="col">Live attendance</th>
                  <th scope="col">Homework handed in</th>
                  <th scope="col">Homework mark</th>
                  <th scope="col">Test average</th>
                  <th scope="col">Progress</th>
                  <th scope="col">Needs attention</th>
                  <th scope="col">
                    <span className="sr-only">Open</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {classes.map((c) => (
                  <tr key={c.classId} aria-selected={openClass?.classId === c.classId}>
                    <th scope="row">
                      {c.name}
                      {c.subjects ? (
                        <span className="people-note"> {c.subjects.join(", ")}</span>
                      ) : null}
                    </th>
                    <td>{c.learners}</td>
                    <td>{liveFigure(c.live)}</td>
                    <td>{handInFigure(c.homework)}</td>
                    <td>{markFigure(c.homework)}</td>
                    <td>{testFigure(c.tests)}</td>
                    <td>{trendFigure(c.tests.trend)}</td>
                    <td>
                      {c.attention > 0 ? (
                        <StatusPill tone="warning">{c.attention}</StatusPill>
                      ) : (
                        "–"
                      )}
                    </td>
                    <td>
                      <Button size="sm" variant="outline" onClick={() => setOpenClass(c)}>
                        Learners
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {openClass ? (
            <ClassLearners
              key={`${openClass.classId}-${period.from}-${period.to}`}
              cls={openClass}
              period={period}
              area={area}
              onClose={() => setOpenClass(null)}
            />
          ) : null}

          <Definitions />
        </>
      )}
    </div>
  );
}

function ClassLearners({
  cls,
  period,
  area,
  onClose,
}: {
  cls: ClassAnalytics;
  period: Period;
  area: Area;
  onClose: () => void;
}) {
  const data = useQuery({
    queryKey: classAnalyticsKey(cls.classId, period),
    queryFn: () => classLearnerAnalytics(cls.classId, period, area),
    retry: false,
  });
  const learners = data.data?.learners ?? [];

  const table = () => [
    [
      "Learner",
      "Live lessons expected",
      "Live lessons attended",
      "Live on time",
      "Live minutes",
      "Homework set",
      "Homework handed in",
      "Homework on time",
      "Homework average mark %",
      "Tests expected",
      "Tests written",
      "Tests marked",
      "Test average %",
      "Test progress (points)",
      "Needs attention",
    ],
    ...learners.map((l) => [
      l.name,
      l.live.expected,
      l.live.attended,
      l.live.onTime,
      l.live.minutes,
      l.homework.expected,
      l.homework.handedIn,
      l.homework.onTime,
      l.homework.averageMark,
      l.tests.expected,
      l.tests.written,
      l.tests.marked,
      l.tests.average,
      l.tests.trend,
      l.attention.map((a) => ATTENTION_LABEL[a]).join("; "),
    ]),
  ];
  const name = fileSlug(`analytics ${cls.name} ${period.from} ${period.to}`);
  const download = () => downloadText(`${name}.csv`, toCsv(table()));
  const downloadExcel = () =>
    downloadXlsx(`${name}.xlsx`, [{ name: `Class ${cls.name}`, rows: table() }]);

  return (
    <section className="analytics-class" aria-label={`Class ${cls.name} by learner`}>
      <SectionHeader
        title={`Class ${cls.name}, learner by learner`}
        action={
          <span className="analytics-actions">
            <Button size="sm" variant="outline" disabled={learners.length === 0} onClick={download}>
              Download CSV
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={learners.length === 0}
              onClick={downloadExcel}
            >
              Download Excel
            </Button>
            <Button size="sm" variant="ghost" onClick={onClose}>
              Close
            </Button>
          </span>
        }
      />
      {data.isLoading ? (
        <LoadingState label="Loading learners…" rows={3} />
      ) : data.isError ? (
        <ErrorState
          title="Learners didn't load"
          description={analyticsMessage(data.error)}
          onRetry={() => void data.refetch()}
        />
      ) : learners.length === 0 ? (
        <EmptyState icon={BarChart3} title="No learners in this class right now" />
      ) : (
        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">Learner</th>
                <th scope="col">Live attendance</th>
                <th scope="col">Homework handed in</th>
                <th scope="col">Homework mark</th>
                <th scope="col">Test average</th>
                <th scope="col">Progress</th>
                <th scope="col">Needs attention</th>
              </tr>
            </thead>
            <tbody>
              {learners.map((l) => (
                <tr key={l.learnerId}>
                  <th scope="row">
                    {l.name}{" "}
                    <a
                      className="people-note"
                      href={`${area === "teacher" ? "/teach" : "/school"}/reports/${encodeURIComponent(l.learnerId)}`}
                    >
                      Report
                    </a>
                  </th>
                  <td>
                    {liveFigure(l.live)}
                    {l.live.minutes > 0 ? (
                      <span className="people-note"> · {l.live.minutes} min</span>
                    ) : null}
                  </td>
                  <td>{handInFigure(l.homework)}</td>
                  <td>{markFigure(l.homework)}</td>
                  <td>{testFigure(l.tests)}</td>
                  <td>{trendFigure(l.tests.trend)}</td>
                  <td>
                    {l.attention.length === 0 ? (
                      "–"
                    ) : (
                      <ul className="analytics-reasons">
                        {l.attention.map((a) => (
                          <li key={a}>
                            <StatusPill tone="warning">{ATTENTION_LABEL[a]}</StatusPill>
                          </li>
                        ))}
                      </ul>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

const SHOWN: MetricId[] = [
  "attendance",
  "punctuality",
  "handIn",
  "onTime",
  "homeworkMark",
  "testParticipation",
  "testAverage",
  "trend",
];

/** How each figure is worked out. */
function Definitions() {
  return (
    <details className="analytics-definitions">
      <summary>How these figures are worked out</summary>
      <dl>
        {SHOWN.map((id) => (
          <div key={id}>
            <dt>{METRIC_DEFINITIONS[id].label}</dt>
            <dd>{METRIC_DEFINITIONS[id].explain}</dd>
          </div>
        ))}
        <div>
          <dt>Needs attention</dt>
          <dd>
            {Object.values(ATTENTION_LABEL).join("; ")}. A figure with nothing to count never flags
            a learner.
          </dd>
        </div>
      </dl>
    </details>
  );
}
