import { useQuery } from "@tanstack/react-query";
import { ClipboardCheck } from "lucide-react";

import { AppShell } from "@/components/app-shell/app-shell";
import { EmptyState, ErrorState, LoadingState } from "@/components/design/states";
import { StatusPill } from "@/components/design/status-pill";
import { whenText } from "@/domain/assignments";
import { assessmentKindLabel, formatDuration } from "@/domain/assessments";
import { ACCESS_LABEL, type SittingAccess } from "@/domain/sittings";
import { listMySittings, MY_SITTINGS_KEY, type MySitting } from "@/lib/sittings";
import type { ReactNode } from "react";

const TONE: Record<SittingAccess, "success" | "info" | "warning" | "neutral"> = {
  open: "success",
  upcoming: "info",
  late_closed: "warning",
  closed: "neutral",
  cancelled: "neutral",
  not_eligible: "neutral",
};

/** The learner's tests and exams (P8-03). `action` adds a start button (P8-04). */
export function LearnerExamsPage({ action }: { action?: (sitting: MySitting) => ReactNode }) {
  const sittings = useQuery({ queryKey: MY_SITTINGS_KEY, queryFn: listMySittings, retry: false });
  const list = sittings.data ?? [];
  const current = list.filter((s) => s.access === "open" || s.access === "upcoming");
  const past = list.filter((s) => s.access !== "open" && s.access !== "upcoming");
  return (
    <AppShell
      role="learner"
      eyebrow="MY LEARNING"
      title="Tests & exams"
      description="Your scheduled tests and exams. Times are South African time."
    >
      {sittings.isLoading ? (
        <LoadingState label="Loading your tests…" rows={3} />
      ) : sittings.isError ? (
        <ErrorState title="Your tests didn't load" onRetry={() => void sittings.refetch()} />
      ) : list.length === 0 ? (
        <EmptyState icon={ClipboardCheck} title="No tests or exams scheduled" />
      ) : (
        <>
          <ExamList label="Coming up and open" items={current} action={action} />
          {past.length > 0 ? <ExamList label="Earlier" items={past} action={action} /> : null}
        </>
      )}
    </AppShell>
  );
}

function ExamList({
  label,
  items,
  action,
}: {
  label: string;
  items: MySitting[];
  action?: ((sitting: MySitting) => ReactNode) | undefined;
}) {
  if (items.length === 0) return null;
  return (
    <section aria-label={label}>
      <h2 className="assessment-bank-heading">{label}</h2>
      <ul className="school-list">
        {items.map((s) => (
          <li key={s.id} className="workspace-panel school-row" aria-label={s.title}>
            <div className="school-row-main">
              <div>
                <h3>{s.title}</h3>
                <p className="people-note">
                  {assessmentKindLabel(s.kind)} · {s.subjectName} ·{" "}
                  {formatDuration(s.durationMinutes)} · {s.questionCount} questions · {s.totalMarks}{" "}
                  marks
                </p>
                <p className="people-note">
                  Opens {whenText(s.opensAt)} · closes {whenText(s.closesAt)}
                  {s.lateEntryMinutes !== null
                    ? ` · start within ${s.lateEntryMinutes} min of opening`
                    : ""}
                </p>
              </div>
              <StatusPill tone={TONE[s.access]}>{ACCESS_LABEL[s.access]}</StatusPill>
              {action ? action(s) : null}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
