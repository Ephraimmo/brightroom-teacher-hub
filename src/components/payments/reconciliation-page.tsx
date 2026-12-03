import { useQuery } from "@tanstack/react-query";
import { Landmark } from "lucide-react";
import { useState } from "react";

import { AppShell } from "@/components/app-shell/app-shell";
import { FormField } from "@/components/design/form-field";
import { EmptyState, ErrorState, LoadingState } from "@/components/design/states";
import { StatusPill } from "@/components/design/status-pill";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { auditWhen } from "@/domain/audit";
import { PAYMENT_STATUS_LABELS, paymentErrorMessage, rands } from "@/domain/payments";
import { listReconciliation } from "@/lib/payments/payments";

const today = () => new Date().toISOString().slice(0, 10);
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);

/**
 * Admin → Payments (P9-04): every payment in a date range, anything that didn't
 * match first, with PayFast's reference and fee, to reconcile against the
 * PayFast statement.
 */
export function ReconciliationPage() {
  const [from, setFrom] = useState(daysAgo(30));
  const [to, setTo] = useState(today());
  const rows = useQuery({
    queryKey: ["payment-reconciliation", from, to],
    queryFn: () => listReconciliation(from, to),
    retry: false,
  });
  const list = rows.data ?? [];
  const paid = list.filter((r) => r.status === "complete");
  const total = paid.reduce((sum, r) => sum + r.amountCents, 0);
  const fees = paid.reduce((sum, r) => sum + (r.feeCents ?? 0), 0);

  return (
    <AppShell
      role="platform_admin"
      eyebrow="PLATFORM ADMINISTRATION"
      title="Payments"
      description="Reconcile LearnBridge payments with the PayFast statement. Payments that didn't match are listed first and never activated anything."
    >
      <section className="workspace-panel resource-toolbar" aria-label="Date range">
        <FormField id="recon-from" label="From">
          <Input type="date" value={from} onChange={(e) => setFrom(e.currentTarget.value)} />
        </FormField>
        <FormField id="recon-to" label="To">
          <Input type="date" value={to} onChange={(e) => setTo(e.currentTarget.value)} />
        </FormField>
        <p className="people-note">
          {paid.length} paid · {rands(total)} received · {rands(fees)} PayFast fees ·{" "}
          {rands(total - fees)} net
        </p>
      </section>
      {rows.isLoading ? (
        <LoadingState label="Loading payments…" rows={4} />
      ) : rows.isError ? (
        <ErrorState
          title="Payments didn't load"
          description={paymentErrorMessage(rows.error)}
          onRetry={() => void rows.refetch()}
        />
      ) : list.length === 0 ? (
        <EmptyState icon={Landmark} title="No payments in this period" />
      ) : (
        <section className="workspace-panel audit-table-wrap">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Started</TableHead>
                <TableHead>For</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Amount</TableHead>
                <TableHead className="text-right">Fee</TableHead>
                <TableHead>PayFast reference</TableHead>
                <TableHead>Receipt</TableHead>
                <TableHead>Notices</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="whitespace-nowrap">{auditWhen(r.createdAt)}</TableCell>
                  <TableCell>{r.itemName}</TableCell>
                  <TableCell>
                    <StatusPill
                      tone={
                        r.status === "mismatch"
                          ? "danger"
                          : r.status === "complete"
                            ? "success"
                            : "neutral"
                      }
                    >
                      {PAYMENT_STATUS_LABELS[r.status]}
                    </StatusPill>
                  </TableCell>
                  <TableCell className="text-right">{rands(r.amountCents)}</TableCell>
                  <TableCell className="text-right">
                    {r.feeCents === null ? "—" : rands(r.feeCents)}
                  </TableCell>
                  <TableCell>{r.providerPaymentId ?? "—"}</TableCell>
                  <TableCell>{r.receiptNumber ?? "—"}</TableCell>
                  <TableCell>
                    {r.notices}
                    {r.lastOutcome ? ` (${r.lastOutcome.replace(/_/g, " ")})` : ""}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </section>
      )}
    </AppShell>
  );
}
