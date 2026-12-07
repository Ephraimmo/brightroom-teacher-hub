import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CreditCard } from "lucide-react";
import { useState } from "react";

import { useAuth } from "@/components/auth/auth-provider";
import { AppShell } from "@/components/app-shell/app-shell";
import { SectionHeader } from "@/components/design/page-header";
import { EmptyState, ErrorState, LoadingState } from "@/components/design/states";
import { StatusPill } from "@/components/design/status-pill";
import { Button } from "@/components/ui/button";
import { AccessPanel } from "./access-panel";
import { Input } from "@/components/ui/input";
import { featureSummary, formatPrice, intervalLabel, planError, type Plan } from "@/domain/plans";
import {
  EVENT_LABELS,
  formatDate,
  isLive,
  periodText,
  STATUS_LABELS,
  STATUS_TONES,
  subscriptionError,
  type LearnerSubscriptionView,
} from "@/domain/subscriptions";
import { myChildren, type MyChild } from "@/lib/learners";
import { plansForLearner } from "@/lib/plans";
import {
  cancelSubscription,
  listLearnerSubscriptions,
  startSubscription,
  subscriptionHistory,
} from "@/lib/subscriptions";

/** My family → Subscriptions: each child's own plan, status and billing history (P9-02). */
export function FamilySubscriptionsPage() {
  const { user } = useAuth();
  const children = useQuery({
    queryKey: ["my-children", user?.id ?? "signed-out"],
    enabled: Boolean(user),
    retry: false,
    queryFn: myChildren,
  });
  return (
    <AppShell
      role="parent"
      eyebrow="MY FAMILY"
      title="Subscriptions"
      description="Each child has their own subscription. Paying for one child never changes another child's access."
    >
      {children.isLoading ? (
        <LoadingState label="Loading your children…" rows={3} />
      ) : children.isError ? (
        <ErrorState title="Your children didn't load" onRetry={() => void children.refetch()} />
      ) : (children.data ?? []).length === 0 ? (
        <EmptyState
          icon={CreditCard}
          title="No children linked yet"
          description="Link a child with a code from their school on My family, then choose a plan here."
        />
      ) : (
        children.data!.map((c) => <ChildSubscriptions key={c.id} child={c} />)
      )}
    </AppShell>
  );
}

const name = (c: MyChild) => `${c.preferredName ?? c.firstName} ${c.lastName}`;

function ChildSubscriptions({ child }: { child: MyChild }) {
  const queryClient = useQueryClient();
  const key = ["subscriptions", child.id];
  const subs = useQuery({
    queryKey: key,
    retry: false,
    queryFn: () => listLearnerSubscriptions(child.id),
  });
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: key });
    void queryClient.invalidateQueries({ queryKey: ["subscription-history", child.id] });
  };
  const live = (subs.data ?? []).filter((x) => isLive(x.status));
  const [history, setHistory] = useState(false);

  return (
    <section className="workspace-panel" aria-label={`Subscriptions for ${name(child)}`}>
      <SectionHeader
        eyebrow={child.institutionName.toUpperCase()}
        title={name(child)}
        action={
          <Button type="button" size="sm" variant="ghost" onClick={() => setHistory((h) => !h)}>
            {history ? "Hide billing history" : "Billing history"}
          </Button>
        }
      />
      {subs.isLoading ? (
        <LoadingState label="Loading subscriptions…" rows={2} />
      ) : subs.isError ? (
        <ErrorState
          title="Subscriptions didn't load"
          description={subscriptionError(subs.error)}
          onRetry={() => void subs.refetch()}
        />
      ) : (subs.data ?? []).length === 0 ? (
        <p className="form-hint">{name(child)} has no subscription yet. Choose a plan below.</p>
      ) : (
        <ul className="plan-list" aria-label={`${name(child)}'s subscriptions`}>
          {subs.data!.map((x) => (
            <SubscriptionCard key={x.id} sub={x} onChanged={refresh} />
          ))}
        </ul>
      )}
      <AccessPanel learnerId={child.id} childName={child.preferredName ?? child.firstName} />
      <PlanChooser child={child} liveIds={live.map((x) => x.planId)} onStarted={refresh} />
      {history ? <History learnerId={child.id} /> : null}
    </section>
  );
}

function SubscriptionCard({
  sub: x,
  onChanged,
}: {
  sub: LearnerSubscriptionView;
  onChanged: () => void;
}) {
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState("");
  const cancel = useMutation({
    mutationFn: () => cancelSubscription(x.id, reason),
    onSuccess: () => {
      setCancelling(false);
      setReason("");
      onChanged();
    },
  });
  return (
    <li className="plan-card" aria-label={x.planName}>
      <div className="sent-notice-head">
        <strong>{x.planName}</strong>
        <span className="plan-price">
          {formatPrice(x.priceCents)} <small>{intervalLabel(x.interval, x.durationDays)}</small>
        </span>
      </div>
      <div className="sent-notice-meta">
        <StatusPill tone={STATUS_TONES[x.status]}>{STATUS_LABELS[x.status]}</StatusPill>
        {x.institutionName ? <span>{x.institutionName} package</span> : null}
      </div>
      {periodText(x) ? <p>{periodText(x)}</p> : null}
      {x.status === "pending_payment" ? (
        <p className="form-hint">
          Payment isn't open yet. This subscription is saved for {x.planName} and activates this
          child only once their own payment is confirmed.
        </p>
      ) : null}
      {x.status !== "cancelled" && !cancelling ? (
        <div className="timetable-slot-actions">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => setCancelling(true)}
            aria-label={`Cancel ${x.planName}`}
          >
            Cancel…
          </Button>
        </div>
      ) : null}
      {cancelling ? (
        <form
          className="lesson-cancel-form"
          onSubmit={(e) => {
            e.preventDefault();
            cancel.mutate();
          }}
        >
          <label htmlFor={`cancel-sub-${x.id}`}>Why are you cancelling?</label>
          <Input
            id={`cancel-sub-${x.id}`}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          {cancel.error ? (
            <p className="form-error" role="alert">
              {subscriptionError(cancel.error)}
            </p>
          ) : null}
          <div>
            <Button type="submit" size="sm" disabled={cancel.isPending}>
              Cancel this subscription
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setCancelling(false)}>
              Keep it
            </Button>
          </div>
        </form>
      ) : null}
    </li>
  );
}

function PlanChooser({
  child,
  liveIds,
  onStarted,
}: {
  child: MyChild;
  liveIds: string[];
  onStarted: () => void;
}) {
  const plans = useQuery({
    queryKey: ["plans-for-learner", child.id],
    retry: false,
    queryFn: () => plansForLearner(child.id),
  });
  const start = useMutation({
    mutationFn: (p: Plan) => startSubscription(child.id, p.id),
    onSuccess: onStarted,
  });
  const open = (plans.data ?? []).filter((p) => !liveIds.includes(p.id));
  if (plans.isLoading) return <LoadingState label="Loading plans…" rows={1} />;
  if (plans.isError) {
    return (
      <ErrorState
        title="Plans didn't load"
        description={planError(plans.error).message}
        onRetry={() => void plans.refetch()}
      />
    );
  }
  if (open.length === 0) return null;
  return (
    <div>
      <h3 className="plan-heading">Choose a plan for {child.preferredName ?? child.firstName}</h3>
      <ul className="plan-list" aria-label={`Plans for ${name(child)}`}>
        {open.map((p) => (
          <li key={p.id} className="plan-card" aria-label={`${p.name} plan`}>
            <div className="sent-notice-head">
              <strong>{p.name}</strong>
              <span className="plan-price">
                {formatPrice(p.priceCents)}{" "}
                <small>{intervalLabel(p.interval, p.durationDays)}</small>
              </span>
            </div>
            {p.description ? <p>{p.description}</p> : null}
            <ul className="plan-features">
              {featureSummary(p.features).map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
            <div className="timetable-slot-actions">
              <Button
                type="button"
                size="sm"
                disabled={start.isPending}
                onClick={() => start.mutate(p)}
                aria-label={`Choose ${p.name} for ${name(child)}`}
              >
                Choose this plan
              </Button>
            </div>
          </li>
        ))}
      </ul>
      {start.error ? (
        <p className="form-message form-message--error" role="alert">
          {subscriptionError(start.error)}
        </p>
      ) : null}
    </div>
  );
}

function History({ learnerId }: { learnerId: string }) {
  const history = useQuery({
    queryKey: ["subscription-history", learnerId],
    retry: false,
    queryFn: () => subscriptionHistory(learnerId),
  });
  if (history.isLoading) return <LoadingState label="Loading billing history…" rows={2} />;
  if (history.isError) {
    return (
      <ErrorState
        title="Billing history didn't load"
        description={subscriptionError(history.error)}
        onRetry={() => void history.refetch()}
      />
    );
  }
  if ((history.data ?? []).length === 0)
    return <p className="form-hint">Nothing in the billing history yet.</p>;
  return (
    <ul className="calendar-list" aria-label="Billing history">
      {history.data!.map((e, i) => (
        <li key={i}>
          <div>
            <strong>{EVENT_LABELS[e.event]}</strong>
            <small>
              {e.planName} · {formatDate(e.occurredAt)}
              {e.periodEnd ? ` · paid until ${formatDate(e.periodEnd)}` : ""}
              {e.note ? ` · ${e.note}` : ""}
            </small>
          </div>
        </li>
      ))}
    </ul>
  );
}
