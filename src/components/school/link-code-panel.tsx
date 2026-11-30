import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { SectionHeader } from "@/components/design/page-header";
import { Button } from "@/components/ui/button";
import { linkErrorMessage } from "@/domain/link-codes";
import { auditWhen } from "@/domain/audit";
import { issueLinkCode, openLinkCode, revokeLinkCode, type IssuedCode } from "@/lib/link-codes";

/**
 * School side of P3-06: make a one-time code the parent uses to link this
 * learner to their account. The code is shown once; only the newest works.
 */
export function LinkCodePanel({
  learnerId,
  learnerName,
  institutionId,
  schoolName,
  onChanged,
}: {
  learnerId: string;
  learnerName: string;
  institutionId: string;
  schoolName: string;
  onChanged: () => Promise<void>;
}) {
  const queryClient = useQueryClient();
  const key = ["link-code", institutionId, learnerId] as const;
  const open = useQuery({
    queryKey: key,
    retry: false,
    queryFn: () => openLinkCode(learnerId, institutionId),
  });
  const [issued, setIssued] = useState<IssuedCode | null>(null);
  const [error, setError] = useState<string | null>(null);

  const issue = useMutation({
    mutationFn: () => issueLinkCode(learnerId, institutionId),
    onSuccess: async (code) => {
      setError(null);
      setIssued(code);
      await queryClient.invalidateQueries({ queryKey: key });
      await onChanged();
    },
    onError: (e) => setError(linkErrorMessage(e)),
  });

  const revoke = useMutation({
    mutationFn: (id: string) => revokeLinkCode(id),
    onSuccess: async () => {
      setIssued(null);
      await queryClient.invalidateQueries({ queryKey: key });
      await onChanged();
    },
    onError: (e) => setError(linkErrorMessage(e)),
  });

  const current = open.data;

  return (
    <section className="workspace-panel link-code-panel" aria-label="Parent link code">
      <SectionHeader eyebrow="FAMILY" title="Parent link code" />
      <p className="people-note">
        Give a parent or guardian a one-time code so they can link {learnerName} to their own
        LearnBridge account. It works once, for 14 days. Making a new code cancels the old one.
      </p>

      {issued ? (
        <div className="link-code-slip" role="status" aria-label="New link code">
          <p className="link-code-school">{schoolName}</p>
          <p>
            Link code for <strong>{learnerName}</strong>
          </p>
          <p className="link-code-value">{issued.code}</p>
          <p className="people-note">
            Valid until {auditWhen(issued.expiresAt)}. It's shown only once.
          </p>
          <ol>
            <li>Sign in to LearnBridge, or create an account with your own email address.</li>
            <li>Open My family (or the page you see after signing in) and choose Link a child.</li>
            <li>Enter this code and say how you're related to {learnerName}.</li>
          </ol>
          <span className="people-confirm link-code-actions">
            <Button size="sm" variant="outline" onClick={() => window.print()}>
              Print
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setIssued(null)}>
              Done
            </Button>
          </span>
        </div>
      ) : current ? (
        <p>
          A code made {auditWhen(current.createdAt)} is open until {auditWhen(current.expiresAt)}.
          If the parent lost it, make a new one.
        </p>
      ) : (
        <p>No open code.</p>
      )}

      {!issued ? (
        <span className="people-confirm">
          <Button size="sm" disabled={issue.isPending} onClick={() => issue.mutate()}>
            {current ? "Make a new code" : "Make a link code"}
          </Button>
          {current ? (
            <Button
              size="sm"
              variant="ghost"
              disabled={revoke.isPending}
              onClick={() => revoke.mutate(current.id)}
            >
              Cancel the open code
            </Button>
          ) : null}
        </span>
      ) : null}
      {error ? (
        <p className="form-message form-message--error" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}
