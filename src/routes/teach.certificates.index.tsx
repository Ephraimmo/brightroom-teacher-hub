import { createFileRoute } from "@tanstack/react-router";

import { CertificatesPage } from "@/components/reports/certificates";

export const Route = createFileRoute("/teach/certificates/")({
  head: () => ({ meta: [{ title: "Certificates | LearnBridge" }] }),
  component: () => <CertificatesPage area="teacher" />,
});
