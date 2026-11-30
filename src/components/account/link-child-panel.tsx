import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";

import { FormField } from "@/components/design/form-field";
import { SectionHeader } from "@/components/design/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { RELATIONSHIPS, type Relationship } from "@/domain/guardians";
import {
  linkErrorMessage,
  linkResultMessage,
  looksLikeLinkCode,
  normalizeLinkCode,
} from "@/domain/link-codes";
import { linkChildWithCode } from "@/lib/link-codes";

/**
 * "Link a child": a parent enters the code their child's school gave them.
 * Works for parents who don't have the parent role yet, too.
 */
export function LinkChildPanel({ compact = false }: { compact?: boolean }) {
  const queryClient = useQueryClient();
  const [code, setCode] = useState("");
  const [relationship, setRelationship] = useState<Relationship | "">("");
  const [problem, setProblem] = useState<{ field: "code" | "relationship"; text: string } | null>(
    null,
  );
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  const link = useMutation({
    mutationFn: () => linkChildWithCode(normalizeLinkCode(code), relationship as Relationship),
    onSuccess: async (r) => {
      setResult(linkResultMessage(r.status, r.learnerFirstName, r.institutionName));
      if (r.status === "linked") {
        setCode("");
        // A first child gives the parent role and a new area.
        await queryClient.invalidateQueries({ queryKey: ["my-children"] });
        await queryClient.invalidateQueries({ queryKey: ["user-roles"] });
      }
    },
    onError: (e) => setResult({ ok: false, text: linkErrorMessage(e) }),
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setResult(null);
    if (!looksLikeLinkCode(code)) {
      setProblem({ field: "code", text: "Enter the 8-character code, for example GRNR-TJ26." });
      return;
    }
    if (!relationship) {
      setProblem({ field: "relationship", text: "Choose how you're related to the child." });
      return;
    }
    setProblem(null);
    link.mutate();
  }

  return (
    <section
      className={compact ? "link-child-panel" : "workspace-panel link-child-panel"}
      aria-label="Link a child"
    >
      <SectionHeader eyebrow="PARENTS" title="Link a child with a school code" />
      <p className="people-note">
        Your child's school can give you a link code. Enter it here to see your child in
        LearnBridge. Each child stays on their own learner account.
      </p>
      <form className="school-form" onSubmit={submit} noValidate>
        <FormField
          id="link-code"
          label="Link code"
          error={problem?.field === "code" ? problem.text : undefined}
          required
        >
          <Input
            value={code}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            maxLength={12}
            placeholder="XXXX-XXXX"
            onChange={(e) => setCode(e.currentTarget.value)}
          />
        </FormField>
        <FormField
          id="link-relationship"
          label="You are the child's"
          error={problem?.field === "relationship" ? problem.text : undefined}
          required
        >
          <select
            className="native-select"
            value={relationship}
            onChange={(e) => setRelationship(e.currentTarget.value as Relationship | "")}
          >
            <option value="">Choose…</option>
            {RELATIONSHIPS.map((r) => (
              <option key={r.value} value={r.value}>
                {r.label}
              </option>
            ))}
          </select>
        </FormField>
        {result ? (
          <p
            className={`form-message ${result.ok ? "form-message--success" : "form-message--error"}`}
            role={result.ok ? "status" : "alert"}
          >
            {result.text}
          </p>
        ) : null}
        <span className="people-confirm">
          <Button type="submit" disabled={link.isPending}>
            {link.isPending ? "Checking…" : "Link child"}
          </Button>
        </span>
      </form>
    </section>
  );
}
