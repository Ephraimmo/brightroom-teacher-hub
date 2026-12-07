import { createFileRoute } from "@tanstack/react-router";

import { CertificatePage } from "@/components/reports/certificates";

export const Route = createFileRoute("/school/certificates/$certificateId")({
  head: () => ({ meta: [{ title: "Certificate | LearnBridge" }] }),
  component: function Page() {
    const { certificateId } = Route.useParams();
    return (
      <CertificatePage key={certificateId} certificateId={certificateId} area="school_admin" />
    );
  },
});
