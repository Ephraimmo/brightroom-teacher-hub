import { createFileRoute } from "@tanstack/react-router";

import { FamilyPaymentsPage } from "@/components/payments/family-payments-page";

export const Route = createFileRoute("/family/payments")({
  validateSearch: (s: Record<string, unknown>): { paid?: string; cancelled?: string } => ({
    ...(typeof s["paid"] === "string" ? { paid: s["paid"] } : {}),
    ...(typeof s["cancelled"] === "string" ? { cancelled: s["cancelled"] } : {}),
  }),
  head: () => ({ meta: [{ title: "Payments | LearnBridge" }] }),
  component: FamilyPaymentsPage,
});
