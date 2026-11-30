import { useQuery } from "@tanstack/react-query";
import { CreditCard, GraduationCap, RefreshCw, School, ShieldCheck, Users } from "lucide-react";

import { AppShell } from "@/components/app-shell/app-shell";
import {
  AttentionPanel,
  DashboardPanel,
  Figures,
  Metric,
} from "@/components/dashboard/dashboard-parts";
import { EmptyState, ErrorState, LoadingState } from "@/components/design/states";
import { StatusPill } from "@/components/design/status-pill";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { auditWhen } from "@/domain/audit";
import {
  attentionItems,
  countOf,
  HEALTH_LABELS,
  HEALTH_TONES,
  healthFromLatency,
  percentOf,
  UPCOMING_SERVICES,
  type HealthCheck,
  type PlatformSummary,
} from "@/domain/platform-dashboard";
import { ROLE_CHANGE_MESSAGES, roleChangeProblem } from "@/domain/role-assignment";
import { INSTITUTION_STATUS_LABELS, INSTITUTION_STATUS_TONES } from "@/domain/schools";
import { checkSignInService, loadPlatformSummary } from "@/lib/platform-dashboard";
import { isDemo } from "@/demo/demo-session";

const ROLE_ROWS: { role: keyof PlatformSummary["roles"]; label: string }[] = [
  { role: "platform_admin", label: "Platform administrators" },
  { role: "school_admin", label: "School administrators" },
  { role: "teacher", label: "Teachers" },
  { role: "parent", label: "Parents and guardians" },
  { role: "learner", label: "Learners with a login" },
];

/**
 * Admin → Home: the platform at a glance (tracker P4-01). Every number comes
 * from the database (admin_platform_summary), which only answers platform
 * admins who passed two-step sign-in. Counts only: no personal details.
 */
export function PlatformDashboard() {
  const summary = useQuery({
    queryKey: ["platform-summary"],
    queryFn: loadPlatformSummary,
    retry: false,
  });
  const signIn = useQuery({
    queryKey: ["platform-health", "sign-in"],
    queryFn: checkSignInService,
    retry: false,
  });

  const refresh = () => {
    void summary.refetch();
    void signIn.refetch();
  };

  return (
    <AppShell
      role="platform_admin"
      eyebrow="PLATFORM ADMINISTRATION"
      title="Platform overview"
      description="Schools, accounts, learners and service health across LearnBridge. Numbers come straight from the database and show counts only, never personal details."
      actions={
        <Button
          variant="outline"
          size="sm"
          onClick={refresh}
          disabled={summary.isFetching || signIn.isFetching}
        >
          <RefreshCw aria-hidden="true" />
          {summary.isFetching ? "Refreshing…" : "Refresh"}
        </Button>
      }
    >
      {summary.isLoading ? (
        <LoadingState label="Loading the platform overview…" rows={4} />
      ) : summary.isError ? (
        <ErrorState
          title="The platform overview didn't load"
          description={ROLE_CHANGE_MESSAGES[roleChangeProblem(summary.error)]}
          onRetry={refresh}
        />
      ) : summary.data ? (
        <Overview
          summary={summary.data.summary}
          databaseCheck={databaseCheck(summary.data.databaseMs)}
          signInCheck={signIn.data ?? null}
        />
      ) : null}
    </AppShell>
  );
}

function databaseCheck(databaseMs: number | null): HealthCheck {
  if (databaseMs === null || isDemo()) {
    return {
      id: "database",
      label: "Database",
      state: "demo",
      latencyMs: null,
      detail: "Demo mode uses sample data in this browser tab.",
    };
  }
  const state = healthFromLatency(databaseMs);
  return {
    id: "database",
    label: "Database",
    state,
    latencyMs: databaseMs,
    detail: state === "ok" ? "Answering normally." : "Answering, but slowly.",
  };
}

function Overview({
  summary: s,
  databaseCheck,
  signInCheck,
}: {
  summary: PlatformSummary;
  databaseCheck: HealthCheck;
  signInCheck: HealthCheck | null;
}) {
  const mfaCovered = s.security.privileged - s.security.privilegedWithoutMfa;
  const mfaPercent = percentOf(mfaCovered, s.security.privileged);

  return (
    <>
      <p className="people-note dashboard-updated">Updated {auditWhen(s.generatedAt)}</p>

      <section className="metrics-grid" aria-label="Platform summary">
        <Metric
          icon={School}
          tone="green"
          label="Active schools"
          value={s.schools.active}
          detail={`${countOf(s.schools.total, "school")} registered`}
        />
        <Metric
          icon={Users}
          tone="blue"
          label="Active accounts"
          value={s.accounts.active}
          detail={`${s.accounts.newLast30Days.toLocaleString("en-ZA")} new in 30 days`}
        />
        <Metric
          icon={GraduationCap}
          tone="amber"
          label="Learners enrolled"
          value={s.learners.enrolled}
          detail={`${countOf(s.learners.total, "learner")} on record`}
        />
        <Metric
          icon={ShieldCheck}
          tone="coral"
          label="Admins with two-step sign-in"
          value={mfaPercent === null ? "—" : `${mfaPercent}%`}
          detail={`${mfaCovered} of ${countOf(s.security.privileged, "admin")}`}
        />
      </section>

      <AttentionPanel items={attentionItems(s)} />

      <div className="overview-grid">
        <div className="dashboard-column">
          <SchoolsPanel summary={s} />
          <DashboardPanel
            id="activity"
            eyebrow="ACTIVITY"
            title="Recorded changes"
            link={{ to: "/admin/audit", label: "Open the audit log" }}
          >
            <Figures
              rows={[
                { label: "Last 24 hours", value: s.activity.last24Hours },
                { label: "Last 7 days", value: s.activity.last7Days },
                {
                  label: "Most recent change",
                  value: s.activity.lastChangeAt ? auditWhen(s.activity.lastChangeAt) : "None yet",
                },
                { label: "Classes running", value: s.classes },
                { label: "Learners with their own login", value: s.learners.withLogin },
              ]}
            />
          </DashboardPanel>
        </div>
        <div className="dashboard-column">
          <DashboardPanel
            id="people"
            eyebrow="PEOPLE"
            title="Accounts and roles"
            link={{ to: "/admin/people", label: "Manage people" }}
          >
            <Figures
              rows={[
                ...ROLE_ROWS.map((row) => ({ label: row.label, value: s.roles[row.role] })),
                { label: "Signed up, no role yet", value: s.accounts.withoutRole },
                { label: "Suspended accounts", value: s.accounts.suspended },
                { label: "Deactivated accounts", value: s.accounts.deactivated },
              ]}
            />
            <p className="people-note">
              {countOf(s.accounts.total, "account")} in total. One person can hold several roles.
            </p>
          </DashboardPanel>
          <HealthPanel checks={[databaseCheck, ...(signInCheck ? [signInCheck] : [])]} />
          <DashboardPanel id="subscriptions" eyebrow="SUBSCRIPTIONS" title="Subscriptions">
            <EmptyState
              icon={CreditCard}
              title="Billing isn't switched on yet"
              description="Each learner gets their own subscription when billing is built (tracker tasks P9-01 to P9-06). Active, pending payment, expired and suspended subscriptions will be counted here."
            />
          </DashboardPanel>
        </div>
      </div>
    </>
  );
}

function SchoolsPanel({ summary: s }: { summary: PlatformSummary }) {
  return (
    <DashboardPanel
      id="schools"
      eyebrow="SCHOOLS"
      title="Schools at a glance"
      link={{ to: "/admin/institutions", label: "Manage schools" }}
    >
      <p className="people-note">
        {[
          `${s.schools.active} active`,
          `${s.schools.pending} pending`,
          `${s.schools.suspended} suspended`,
          `${s.schools.closed} closed`,
        ].join(" · ")}
        {s.invitations.open > 0
          ? ` · ${countOf(s.invitations.open, "open invitation")} to join a school`
          : ""}
      </p>
      {s.institutions.length === 0 ? (
        <EmptyState
          icon={School}
          title="No schools yet"
          description="Register the first school in Schools."
        />
      ) : (
        <div className="audit-table-wrap">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>School</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Staff</TableHead>
                <TableHead className="text-right">Learners</TableHead>
                <TableHead className="text-right">Classes</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {s.institutions.map((school) => (
                <TableRow key={school.id}>
                  <TableCell>{school.name}</TableCell>
                  <TableCell>
                    <StatusPill tone={INSTITUTION_STATUS_TONES[school.status]}>
                      {INSTITUTION_STATUS_LABELS[school.status]}
                    </StatusPill>
                  </TableCell>
                  <TableCell className="text-right">{school.staff}</TableCell>
                  <TableCell className="text-right">{school.learners}</TableCell>
                  <TableCell className="text-right">{school.classes}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </DashboardPanel>
  );
}

function HealthPanel({ checks }: { checks: HealthCheck[] }) {
  return (
    <DashboardPanel id="health" eyebrow="SERVICE HEALTH" title="Services">
      <ul className="dashboard-health">
        {[...checks, ...UPCOMING_SERVICES].map((check) => (
          <li key={check.id}>
            <div>
              <strong>{check.label}</strong>
              <span>
                {check.detail}
                {check.latencyMs !== null ? ` (${check.latencyMs} ms)` : ""}
              </span>
            </div>
            <StatusPill tone={HEALTH_TONES[check.state]}>{HEALTH_LABELS[check.state]}</StatusPill>
          </li>
        ))}
      </ul>
      <p className="people-note">Measured from this browser when the page loaded.</p>
    </DashboardPanel>
  );
}
