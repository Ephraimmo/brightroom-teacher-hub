import { createFileRoute } from "@tanstack/react-router";

import { ReceiptPage } from "@/components/payments/receipt-page";

export const Route = createFileRoute("/family/receipt")({
  validateSearch: (s: Record<string, unknown>): { payment?: string } =>
    typeof s["payment"] === "string" ? { payment: s["payment"] } : {},
  head: () => ({ meta: [{ title: "Receipt | LearnBridge" }] }),
  component: Page,
});

function Page() {
  const { payment } = Route.useSearch();
  return <ReceiptPage paymentId={payment ?? null} />;
}
