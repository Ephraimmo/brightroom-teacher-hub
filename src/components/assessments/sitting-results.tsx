import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { ErrorState, LoadingState } from "@/components/design/states";
import { StatusPill } from "@/components/design/status-pill";
import { Button } from "@/components/ui/button";
import { whenText } from "@/domain/assignments";
import { achievementLevel, downloadText, fileSlug, toCsv } from "@/domain/results";
import { sittingResults, sittingResultsKey, type SittingResult } from "@/lib/exam-results";

const pct = (score: number, total: number) => (total > 0 ? Math.round((score / total) * 100) : 0);

/** A sitting's hand-ins and marks (P8-06). `action` adds per-learner buttons (P8-07). */
export function SittingResults({
  sittingId,
  title,
  action,
}: {
  sittingId: string;
  action?: ((row: SittingResult) => ReactNode) | undefined;
  /** Used for the CSV file name. */
  title?: string | undefined;
}) {
  const results = useQuery({
    queryKey: sittingResultsKey(sittingId),
    queryFn: () => sittingResults(sittingId),
    retry: false,
  });
  if (results.isLoading) return <LoadingState label="Marking and loading results…" rows={2} />;
  if (results.isError) {
    return <ErrorState title="Results didn't load" onRetry={() => void results.refetch()} />;
  }
  const rows = results.data ?? [];
  const handedIn = rows.filter((r) => r.submittedAt);
  const marked = handedIn.filter((r) => r.score !== null && r.toReview === 0);
  const average =
    marked.length > 0
      ? Math.round(marked.reduce((n, r) => n + pct(r.score ?? 0, r.totalMarks), 0) / marked.length)
      : null;
  return (
    <div className="sitting-results">
      <p className="people-note">
        {handedIn.length} of {rows.length} handed in · {marked.length} fully marked
        {average !== null ? ` · average ${average}%` : ""}
      </p>
      <Button
        size="sm"
        variant="outline"
        className="sitting-results-toggle"
        disabled={rows.length === 0}
        onClick={() =>
          downloadText(
            `${fileSlug(title ?? "results")}.csv`,
            toCsv([
              ["Learner", "Status", "Handed in", "Mark", "Out of", "Percent", "Level", "To review"],
              ...rows.map((r) => {
                const p = r.score === null ? null : pct(r.score, r.totalMarks);
                return [
                  r.name,
                  r.submittedAt
                    ? r.submitReason === "time_up"
                      ? "Time ran out"
                      : "Handed in"
                    : r.startedAt
                      ? "Writing"
                      : "Not started",
                  r.submittedAt ?? "",
                  r.score,
                  r.totalMarks,
                  p,
                  achievementLevel(p),
                  r.toReview,
                ];
              }),
            ]),
          )
        }
      >
        Download CSV
      </Button>
      <div className="table-scroll">
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">Learner</th>
              <th scope="col">Status</th>
              <th scope="col">Mark</th>
              <th scope="col">To review</th>
              {action ? <th scope="col">Marking</th> : null}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.learnerId}>
                <th scope="row">{r.name}</th>
                <td>
                  {r.submittedAt ? (
                    <span>
                      {r.submitReason === "time_up" ? "Time ran out" : "Handed in"}{" "}
                      <span className="people-note">{whenText(r.submittedAt)}</span>
                    </span>
                  ) : r.startedAt ? (
                    <StatusPill tone="info">Writing</StatusPill>
                  ) : (
                    <StatusPill tone="neutral">Not started</StatusPill>
                  )}
                </td>
                <td>
                  {r.score === null
                    ? "–"
                    : `${r.score} / ${r.totalMarks} (${pct(r.score, r.totalMarks)}%)`}
                </td>
                <td>
                  {r.toReview > 0 ? <StatusPill tone="warning">{r.toReview}</StatusPill> : "–"}
                </td>
                {action ? <td>{r.attemptId && r.submittedAt ? action(r) : null}</td> : null}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
