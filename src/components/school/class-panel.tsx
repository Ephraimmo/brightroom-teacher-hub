import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";

import { FormField } from "@/components/design/form-field";
import { SectionHeader } from "@/components/design/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { classError } from "@/domain/classes";
import { formatDate } from "@/domain/school-settings";
import { assignToClass, learnerClassHistory, listClasses } from "@/lib/classes";

import { classesKey } from "./use-learner-options";

/** A learner's class now, moving them, and their class history (P3-08). */
export function ClassPanel({
  learnerId,
  institutionId,
  gradeCode,
  enrolled,
  onChanged,
}: {
  learnerId: string;
  institutionId: string;
  gradeCode: string;
  enrolled: boolean;
  onChanged: () => Promise<void>;
}) {
  const queryClient = useQueryClient();
  const historyKey = ["learner-class-history", institutionId, learnerId] as const;
  const history = useQuery({
    queryKey: historyKey,
    retry: false,
    queryFn: () => learnerClassHistory(learnerId, institutionId),
  });
  const classes = useQuery({
    queryKey: classesKey(institutionId),
    retry: false,
    queryFn: () => listClasses(institutionId),
  });
  const [target, setTarget] = useState("");
  const [reason, setReason] = useState("");
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const move = useMutation({
    mutationFn: () => assignToClass(institutionId, [learnerId], target || null, reason),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: historyKey });
      await queryClient.invalidateQueries({ queryKey: classesKey(institutionId) });
      await onChanged();
      setTarget("");
      setReason("");
      setMessage({ ok: true, text: "Class changed. The old class stays in the history." });
    },
    onError: (e) => setMessage({ ok: false, text: classError(e).message }),
  });

  const now = (history.data ?? []).find((h) => h.endedOn === null);
  const options = (classes.data ?? []).filter(
    (c) =>
      c.status === "active" &&
      c.yearIsCurrent &&
      c.gradeCode === gradeCode &&
      c.id !== now?.classId,
  );

  return (
    <section className="workspace-panel" aria-label="Class">
      <SectionHeader eyebrow="SCHOOL" title="Class" />
      <p>
        {now ? (
          <>
            In{" "}
            <Link to="/school/classes/$classId" params={{ classId: now.classId }}>
              {now.className}
            </Link>{" "}
            <span className="people-note">since {formatDate(now.startedOn)}</span>
          </>
        ) : (
          "Not in a class."
        )}
      </p>
      {enrolled && (options.length > 0 || now) ? (
        <div className="parents-toolbar">
          <FormField id={`move-${learnerId}`} label={now ? "Move to" : "Put in"}>
            <select
              className="native-select"
              value={target}
              onChange={(e) => setTarget(e.currentTarget.value)}
            >
              <option value="">{now ? "No class (take out)" : "Choose a class…"}</option>
              {options.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </FormField>
          <FormField id={`move-reason-${learnerId}`} label="Reason" hint="Optional">
            <Input
              value={reason}
              maxLength={200}
              onChange={(e) => setReason(e.currentTarget.value)}
            />
          </FormField>
          <Button disabled={move.isPending || (!target && !now)} onClick={() => move.mutate()}>
            {target ? "Change class" : "Take out of class"}
          </Button>
        </div>
      ) : null}
      {message ? (
        <p
          className={`form-message ${message.ok ? "form-message--success" : "form-message--error"}`}
          role={message.ok ? "status" : "alert"}
        >
          {message.text}
        </p>
      ) : null}
      {(history.data ?? []).length > 0 ? (
        <ul className="learner-plain-list" aria-label="Class history">
          {(history.data ?? []).map((h, i) => (
            <li key={`${h.classId}-${h.startedOn}-${i}`}>
              <strong>{h.className}</strong>{" "}
              <span className="people-note">
                {h.academicYear} · {formatDate(h.startedOn)}
                {h.endedOn ? ` to ${formatDate(h.endedOn)}` : " to now"}
                {h.endedReason ? ` · ${h.endedReason}` : ""}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
