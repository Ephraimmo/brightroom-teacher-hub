import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Printer } from "lucide-react";

import { AppShell } from "@/components/app-shell/app-shell";
import { EmptyState, LoadingState } from "@/components/design/states";
import { Button } from "@/components/ui/button";
import { rands } from "@/domain/payments";
import { formatDate } from "@/domain/subscriptions";
import { listMyPayments } from "@/lib/payments/payments";

/**
 * A printable receipt for one paid payment (P9-04). Not a tax invoice: the
 * business and VAT details are added once the owner confirms them.
 */
export function ReceiptPage({ paymentId }: { paymentId: string | null }) {
  const payments = useQuery({ queryKey: ["my-payments"], queryFn: listMyPayments, retry: false });
  const p = payments.data?.find((x) => x.id === paymentId && x.status === "complete");

  return (
    <AppShell
      role="parent"
      eyebrow="MY FAMILY"
      title="Receipt"
      description="Keep this for your records."
    >
      <p className="no-print">
        <Link to="/family/payments" className="dashboard-link">
          Back to payments
        </Link>
      </p>
      {payments.isLoading ? (
        <LoadingState label="Loading the receipt…" rows={3} />
      ) : !p ? (
        <EmptyState title="Receipt not found" description="Only paid payments have receipts." />
      ) : (
        <article className="workspace-panel receipt" aria-label={`Receipt ${p.receiptNumber}`}>
          <header>
            <strong>LearnBridge</strong>
            <span>Receipt {p.receiptNumber}</span>
          </header>
          <dl className="dashboard-figures">
            <div>
              <dt>Date paid</dt>
              <dd>{formatDate(p.completedAt ?? p.createdAt)}</dd>
            </div>
            <div>
              <dt>For</dt>
              <dd>{p.itemName}</dd>
            </div>
            <div>
              <dt>Learner</dt>
              <dd>{p.learnerName}</dd>
            </div>
            {p.periodStart && p.periodEnd ? (
              <div>
                <dt>Period</dt>
                <dd>
                  {formatDate(p.periodStart)} to {formatDate(p.periodEnd)}
                </dd>
              </div>
            ) : null}
            <div>
              <dt>Amount paid</dt>
              <dd>{rands(p.amountCents)}</dd>
            </div>
            <div>
              <dt>Paid with</dt>
              <dd>PayFast</dd>
            </div>
          </dl>
          <p className="resource-meta">This is a payment receipt, not a tax invoice.</p>
          <Button className="no-print" variant="outline" onClick={() => window.print()}>
            <Printer aria-hidden="true" />
            Print or save as PDF
          </Button>
        </article>
      )}
    </AppShell>
  );
}
