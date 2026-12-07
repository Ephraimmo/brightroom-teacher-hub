import { createFileRoute } from "@tanstack/react-router";

import { VerifyCertificatePage } from "@/components/reports/certificates";

export const Route = createFileRoute("/verify/$code")({
  head: () => ({ meta: [{ title: "Check a certificate | LearnBridge" }] }),
  component: function Page() {
    const { code } = Route.useParams();
    return <VerifyCertificatePage key={code} code={code} />;
  },
});
