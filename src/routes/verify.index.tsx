import { createFileRoute } from "@tanstack/react-router";

import { VerifyCertificatePage } from "@/components/reports/certificates";

export const Route = createFileRoute("/verify/")({
  head: () => ({ meta: [{ title: "Check a certificate | LearnBridge" }] }),
  component: () => <VerifyCertificatePage code={null} />,
});
