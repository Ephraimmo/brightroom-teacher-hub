import { Link } from "@tanstack/react-router";
import { CheckCircle2, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

import { SectionHeader } from "@/components/design/page-header";
import { StatusPill } from "@/components/design/status-pill";
import type { AttentionItem } from "@/domain/platform-dashboard";

/** Building blocks shared by the role dashboards (P4-01 onwards). */

const formatNumber = (value: number) => value.toLocaleString("en-ZA");

export function Metric({
  icon: Icon,
  tone,
  label,
  value,
  detail,
}: {
  icon: LucideIcon;
  tone: "green" | "blue" | "amber" | "coral";
  label: string;
  value: number | string;
  detail: string;
}) {
  return (
    <article className="metric-card">
      <div className={`metric-icon metric-icon--${tone}`}>
        <Icon aria-hidden="true" />
      </div>
      <p className="metric-label">{label}</p>
      <div className="metric-value-row">
        <strong>{typeof value === "number" ? formatNumber(value) : value}</strong>
        <span>{detail}</span>
      </div>
    </article>
  );
}

/** A dashboard panel: a labelled region with a heading and an optional link. */
export function DashboardPanel({
  id,
  eyebrow,
  title,
  link,
  children,
}: {
  id: string;
  eyebrow: string;
  title: string;
  link?: { to: string; label: string };
  children: ReactNode;
}) {
  const headingId = `${id}-heading`;
  return (
    <section className="workspace-panel dashboard-panel" aria-labelledby={headingId}>
      <SectionHeader
        eyebrow={eyebrow}
        title={<span id={headingId}>{title}</span>}
        action={
          link ? (
            <Link to={link.to} className="dashboard-link">
              {link.label}
            </Link>
          ) : undefined
        }
      />
      {children}
    </section>
  );
}

/** "Needs attention": what to deal with first, each with a link to where. */
export function AttentionPanel({ items }: { items: readonly AttentionItem[] }) {
  return (
    <DashboardPanel id="attention" eyebrow="TO DO" title="Needs attention">
      {items.length === 0 ? (
        <p className="dashboard-all-clear">
          <CheckCircle2 aria-hidden="true" />
          Nothing needs your attention right now.
        </p>
      ) : (
        <ul className="dashboard-attention">
          {items.map((item) => (
            <li key={item.id}>
              <StatusPill tone={item.tone}>
                {item.tone === "danger" ? "Urgent" : item.tone === "warning" ? "Soon" : "Note"}
              </StatusPill>
              <span>{item.text}</span>
              <Link to={item.to} className="dashboard-link">
                {item.action}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </DashboardPanel>
  );
}

/** Label and number pairs, one per line. */
export function Figures({ rows }: { rows: readonly { label: string; value: number | string }[] }) {
  return (
    <dl className="dashboard-figures">
      {rows.map((row) => (
        <div key={row.label}>
          <dt>{row.label}</dt>
          <dd>{typeof row.value === "number" ? formatNumber(row.value) : row.value}</dd>
        </div>
      ))}
    </dl>
  );
}
