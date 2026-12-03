/**
 * Demo mode's sample per-learner subscriptions (P9-02). Ayanda has an active
 * Monthly subscription, Lwazi's Term subscription is waiting for payment and
 * Thando has none, so a parent sees three different situations. Spread into
 * the seed by createDemoSeed().
 */
import type { LearnerSubscriptionView, SubscriptionEventType } from "@/domain/subscriptions";

export interface DemoSubscription {
  id: string;
  learnerId: string;
  planId: string;
  institutionId: string | null;
  payerUserId: string;
  status: LearnerSubscriptionView["status"];
  periodStart: string | null;
  periodEnd: string | null;
  autoRenew: boolean;
  createdAt: string;
}

export interface DemoSubscriptionEvent {
  id: string;
  subscriptionId: string;
  learnerId: string;
  occurredAt: string;
  event: SubscriptionEventType;
  fromStatus: string | null;
  toStatus: string;
  periodStart: string | null;
  periodEnd: string | null;
  note: string | null;
}

const daysFromNow = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();

export function demoSubscriptions(): {
  subscriptions: DemoSubscription[];
  subscriptionEvents: DemoSubscriptionEvent[];
} {
  const parent = "demo-user-parent";
  const start = daysFromNow(-12);
  const end = daysFromNow(18);
  return {
    subscriptions: [
      {
        id: "demo-sub-ayanda",
        learnerId: "demo-learner-1",
        planId: "demo-plan-monthly",
        institutionId: null,
        payerUserId: parent,
        status: "active",
        periodStart: start,
        periodEnd: end,
        autoRenew: false,
        createdAt: daysFromNow(-40),
      },
      {
        id: "demo-sub-lwazi",
        learnerId: "demo-learner-2",
        planId: "demo-plan-term",
        institutionId: null,
        payerUserId: parent,
        status: "pending_payment",
        periodStart: null,
        periodEnd: null,
        autoRenew: false,
        createdAt: daysFromNow(-2),
      },
    ],
    subscriptionEvents: [
      {
        id: "demo-sub-event-1",
        subscriptionId: "demo-sub-ayanda",
        learnerId: "demo-learner-1",
        occurredAt: daysFromNow(-40),
        event: "started",
        fromStatus: null,
        toStatus: "pending_payment",
        periodStart: null,
        periodEnd: null,
        note: null,
      },
      {
        id: "demo-sub-event-2",
        subscriptionId: "demo-sub-ayanda",
        learnerId: "demo-learner-1",
        occurredAt: start,
        event: "payment_verified",
        fromStatus: "pending_payment",
        toStatus: "active",
        periodStart: start,
        periodEnd: end,
        note: null,
      },
      {
        id: "demo-sub-event-3",
        subscriptionId: "demo-sub-lwazi",
        learnerId: "demo-learner-2",
        occurredAt: daysFromNow(-2),
        event: "started",
        fromStatus: null,
        toStatus: "pending_payment",
        periodStart: null,
        periodEnd: null,
        note: null,
      },
    ],
  };
}
