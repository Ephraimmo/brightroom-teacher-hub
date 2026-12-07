import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { useAuth } from "@/components/auth/auth-provider";
import { DashboardPanel, Figures } from "@/components/dashboard/dashboard-parts";
import { LoadingState } from "@/components/design/states";
import { StatusPill } from "@/components/design/status-pill";
import {
  attendanceLine,
  homeworkLine,
  isLowMark,
  resultsLine,
} from "@/domain/academic-summary";
import { formatDate } from "@/domain/school-settings";
import { childWeekSummary } from "@/lib/academic-summary";

/**
 * The last seven days for one child (P9-09): online attendance, homework due
 * and marks released. The same summary is sent weekly under "Weekly summaries
 * and alerts" in the parent's notification settings.
 */
export function ChildWeekPanel({ learnerId, name }: { learnerId: string; name: string }) {
  const { user } = useAuth();
  const week = useQuery({
    queryKey: ["child-week", user?.id ?? "signed-out", learnerId],
    enabled: Boolean(user),
    retry: false,
    queryFn: () => childWeekSummary(learnerId),
  });
  const w = week.data;

  return (
    <DashboardPanel id={`week-${learnerId}`} eyebrow="THIS WEEK" title={`${name}'s week`}>
      {week.isLoading ? (
        <LoadingState label="Loading the week…" rows={2} />
      ) : week.isError ? (
        <p className="people-note">The weekly summary couldn't load.</p>
      ) : !w ? (
        <p className="people-note">The weekly summary isn't switched on yet.</p>
      ) : (
        <>
          <Figures
            rows={[
              { label: "Live lessons", value: attendanceLine(w) },
              { label: "Homework", value: homeworkLine(w) },
              { label: "Marks", value: resultsLine(w) },
            ]}
          />
          {w.homework.overdueItems.length > 0 ? (
            <ul className="learner-plain-list" aria-label={`${name}'s missing homework`}>
              {w.homework.overdueItems.map((h) => (
                <li key={h.assignmentId} className="class-member">
                  <span>
                    <strong>{h.title}</strong>{" "}
                    <span className="people-note">
                      {h.subjectName}
                      {h.dueAt ? ` · due ${formatDate(h.dueAt.slice(0, 10))}` : ""}
                    </span>
                  </span>
                  <StatusPill tone="danger">Not handed in</StatusPill>
                </li>
              ))}
            </ul>
          ) : null}
          {w.results.length > 0 ? (
            <ul className="learner-plain-list" aria-label={`${name}'s marks this week`}>
              {w.results.map((r) => (
                <li key={`${r.kind}-${r.id}`} className="class-member">
                  <span>
                    <strong>{r.title}</strong>{" "}
                    <span className="people-note">
                      {r.subjectName} · {r.kind === "test" ? "test" : "homework"} · {r.score} out
                      of {r.maxMarks}
                    </span>
                  </span>
                  <StatusPill tone={isLowMark(r.percent) ? "warning" : "success"}>
                    {r.percent}%
                  </StatusPill>
                </li>
              ))}
            </ul>
          ) : null}
          <p className="people-note">
            Choose how you get the weekly summary and alerts in{" "}
            <Link to="/notifications">notification settings</Link>.
          </p>
        </>
      )}
    </DashboardPanel>
  );
}
