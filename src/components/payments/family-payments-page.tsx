import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearch } from "@tanstack/react-router";
import { CreditCard, Receipt } from "lucide-react";
import { useState } from "react";

import { AppShell } from "@/components/app-shell/app-shell";
import { SectionHeader } from "@/components/design/page-header";
import { EmptyState, ErrorState, LoadingState } from "@/components/design/states";
import { StatusPill } from "@/components/design/status-pill";
import { Button } from "@/components/ui/button";
import {
  PAYMENT_STATUS_LABELS,
  paymentErrorMessage,
  rands,
  type PaymentStatus,
} from "@/domain/payments";
import { formatDate, isLive, STATUS_LABELS, STATUS_TONES } from "@/domain/subscriptions";
import type { LearnerSubscriptionView } from "@/domain/subscriptions";
import { myChildren } from "@/lib/learners";
import { listMyPayments, payForSubscription } from "@/lib/payments/payments";
import { listLearnerSubscriptions } from "@/lib/subscriptions";

const PAYMENT_TONES: Record<PaymentStatus, "success" | "warning" | "danger" | "neutral" | "info"> =
  {
    pending: "info",
    complete: "success",
    failed: "danger",
    cancelled: "neutral",
    mismatch: "warning",
  };

/** Days until a date; negative once it's passed. */
const daysUntil = (iso: string | null) =>
  iso ? Math.ceil((Date.parse(iso) - Date.now()) / 86_400_000) : null;

/**
 * My family → Payments (P9-06): each child's subscriptions with what's due,
 * Pay / Renew (one payment pays for one child), and the payment history with
 * receipts (P9-04).
 */
export function FamilyPaymentsPage() {
  const queryClient = useQueryClient();
  const search = useSearch({ strict: false }) as { paid?: string; cancelled?: string };
  const [message, setMessage] = useState<string | null>(null);

  const children = useQuery({ queryKey: ["my-children"], queryFn: myChildren, retry: false });
  const subscriptions = useQuery({
    queryKey: ["family-subscriptions", (children.data ?? []).map((c) => c.id)],
    enabled: Boolean(children.data),
    queryFn: async () =>
      Object.fromEntries(
        await Promise.all(
          (children.data ?? []).map(
            async (c) => [c.id, await listLearnerSubscriptions(c.id)] as const,
          ),
        ),
      ) as Record<string, LearnerSubscriptionView[]>,
    retry: false,
  });
  const payments = useQuery({
    queryKey: ["my-payments"],
    queryFn: listMyPayments,
    retry: false,
    // After returning from PayFast, look again for a while until the notice arrives.
    refetchInterval: (q) =>
      search.paid &&
      !(q.state.data ?? []).some((p) => p.id === search.paid && p.status !== "pending")
        ? 4000
        : false,
  });

  const pay = useMutation({
    mutationFn: (subscriptionId: string) => payForSubscription(subscriptionId),
    onSuccess: (finishedHere) => {
      if (finishedHere) {
        setMessage("Payment received (demo). The subscription is active.");
        void queryClient.invalidateQueries({ queryKey: ["family-subscriptions"] });
        void queryClient.invalidateQueries({ queryKey: ["my-payments"] });
      }
    },
    onError: (error) => setMessage(paymentErrorMessage(error)),
  });

  const returned = search.paid ? payments.data?.find((p) => p.id === search.paid) : undefined;

  return (
    <AppShell
      role="parent"
      eyebrow="MY FAMILY"
      title="Payments"
      description="Each child has their own subscription. A payment pays for one child for one period. Payments are made securely on PayFast."
    >
      {search.paid ? (
        <p className="form-message" role="status">
          {returned?.status === "complete"
            ? `Payment received. Receipt ${returned.receiptNumber ?? ""}.`
            : returned && returned.status !== "pending"
              ? `PayFast reported: ${PAYMENT_STATUS_LABELS[returned.status]}.`
              : "Thank you. We're waiting for PayFast to confirm the payment. This page updates by itself."}
        </p>
      ) : null}
      {search.cancelled ? (
        <p className="form-message" role="status">
          The payment was cancelled. Nothing was charged.
        </p>
      ) : null}
      {message ? (
        <p className="form-message" role="status">
          {message}
        </p>
      ) : null}

      <section className="workspace-panel dashboard-panel" aria-labelledby="due-heading">
        <SectionHeader
          eyebrow="SUBSCRIPTIONS"
          title={<span id="due-heading">Your children</span>}
          action={
            <Link to="/family/subscriptions" className="dashboard-link">
              Choose plans
            </Link>
          }
        />
        {children.isLoading || subscriptions.isLoading ? (
          <LoadingState label="Loading subscriptions…" rows={2} />
        ) : children.isError || subscriptions.isError ? (
          <ErrorState
            title="Subscriptions didn't load"
            onRetry={() => {
              void children.refetch();
              void subscriptions.refetch();
            }}
          />
        ) : (children.data ?? []).length === 0 ? (
          <EmptyState
            icon={CreditCard}
            title="No children linked yet"
            description="Link your child with the code from their school, on My family."
          />
        ) : (
          <ul className="resource-items" aria-label="Children's subscriptions">
            {(children.data ?? []).map((child) => {
              const subs = (subscriptions.data?.[child.id] ?? []).filter(
                (s) => isLive(s.status) || s.status === "expired",
              );
              const name = child.preferredName ?? child.firstName;
              return (
                <li key={child.id} className="resource-item" aria-label={name}>
                  <div className="resource-item-main">
                    <strong>
                      {name} {child.lastName}
                    </strong>
                    {subs.length === 0 ? (
                      <span className="resource-meta">No subscription yet.</span>
                    ) : (
                      subs.map((s) => {
                        const days = daysUntil(s.periodEnd);
                        const renewSoon = s.status === "active" && days !== null && days <= 7;
                        const canPay =
                          s.status === "pending_payment" || s.status === "expired" || renewSoon;
                        return (
                          <span key={s.id} className="payment-line">
                            <span>
                              {s.planName} · {rands(s.priceCents)}
                            </span>
                            <StatusPill tone={STATUS_TONES[s.status]}>
                              {STATUS_LABELS[s.status]}
                            </StatusPill>
                            {s.periodEnd ? (
                              <span className="resource-meta">
                                {s.status === "expired" ? "Ended" : "Paid until"}{" "}
                                {formatDate(s.periodEnd)}
                                {renewSoon ? ` (${days} days left)` : ""}
                              </span>
                            ) : null}
                            {canPay && s.priceCents >= 500 ? (
                              <Button
                                size="sm"
                                disabled={pay.isPending}
                                onClick={() => {
                                  setMessage(null);
                                  pay.mutate(s.id);
                                }}
                              >
                                <CreditCard aria-hidden="true" />
                                {s.status === "pending_payment" ? "Pay now" : "Renew"}
                                <span className="sr-only">
                                  {" "}
                                  {s.planName} for {name}
                                </span>
                              </Button>
                            ) : null}
                          </span>
                        );
                      })
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="workspace-panel" aria-labelledby="history-heading">
        <SectionHeader eyebrow="HISTORY" title={<span id="history-heading">Payments</span>} />
        {payments.isLoading ? (
          <LoadingState label="Loading payments…" rows={2} />
        ) : payments.isError ? (
          <ErrorState
            title="Payments didn't load"
            description={paymentErrorMessage(payments.error)}
            onRetry={() => void payments.refetch()}
          />
        ) : (payments.data ?? []).length === 0 ? (
          <EmptyState icon={Receipt} title="No payments yet" />
        ) : (
          <ul className="resource-items" aria-label="Payment history">
            {(payments.data ?? []).map((p) => (
              <li key={p.id} className="resource-item" aria-label={p.itemName}>
                <div className="resource-item-main">
                  <strong>{p.itemName}</strong>
                  <span className="resource-meta">
                    {rands(p.amountCents)} · {formatDate(p.completedAt ?? p.createdAt)}
                    {p.periodEnd ? ` · until ${formatDate(p.periodEnd)}` : ""}
                  </span>
                </div>
                <div className="resource-item-side">
                  <StatusPill tone={PAYMENT_TONES[p.status]}>
                    {PAYMENT_STATUS_LABELS[p.status]}
                  </StatusPill>
                  {p.receiptNumber ? (
                    <Button size="sm" variant="outline" asChild>
                      <Link to="/family/receipt" search={{ payment: p.id }}>
                        <Receipt aria-hidden="true" />
                        Receipt <span className="sr-only">{p.receiptNumber}</span>
                      </Link>
                    </Button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </AppShell>
  );
}
