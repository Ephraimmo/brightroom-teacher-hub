import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { SectionHeader } from "@/components/design/page-header";
import { Button } from "@/components/ui/button";
import { applyClassSubjects, classSubjects, setClassSubjects, subjectError } from "@/lib/subjects";

import { learnersKey, type LearnerOptions } from "./use-learner-options";

/** The subjects a class takes, and giving them to every learner in it (P3-09). */
export function ClassSubjectsPanel({
  classId,
  className,
  gradeCode,
  institutionId,
  options,
  learnerCount,
}: {
  classId: string;
  className: string;
  gradeCode: string;
  institutionId: string;
  options: LearnerOptions;
  learnerCount: number;
}) {
  const queryClient = useQueryClient();
  const key = ["class-subjects", classId] as const;
  const saved = useQuery({ queryKey: key, retry: false, queryFn: () => classSubjects(classId) });
  const [chosen, setChosen] = useState<string[] | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    if (saved.data && chosen === null) setChosen(saved.data);
  }, [saved.data, chosen]);

  const available = options.subjects.filter((s) => options.offeredFor(gradeCode).includes(s.code));
  const current = chosen ?? [];
  const dirty =
    saved.data !== undefined && [...current].sort().join() !== [...saved.data].sort().join();

  const save = useMutation({
    mutationFn: () => setClassSubjects(classId, current),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: key });
      setMessage({ ok: true, text: `${className}'s subjects saved.` });
    },
    onError: (e) => setMessage({ ok: false, text: subjectError(e) }),
  });
  const apply = useMutation({
    mutationFn: () => applyClassSubjects(classId),
    onSuccess: async (n) => {
      await queryClient.invalidateQueries({ queryKey: learnersKey(institutionId) });
      setMessage({
        ok: true,
        text:
          n === 0
            ? "Every learner already takes these subjects."
            : `${n} learner${n === 1 ? "" : "s"} now take the class subjects. Their other subjects are kept.`,
      });
    },
    onError: (e) => setMessage({ ok: false, text: subjectError(e) }),
  });

  return (
    <section className="workspace-panel" aria-label="Class subjects">
      <SectionHeader eyebrow="LEARNING" title="Class subjects" />
      {available.length === 0 ? (
        <p className="people-note">
          No subjects are offered for this grade yet.{" "}
          <Link to="/school/subjects">Choose them on Subjects</Link>.
        </p>
      ) : (
        <ul
          className="learner-choices learner-choices--grid"
          aria-label={`Subjects for ${className}`}
        >
          {available.map((s) => (
            <li key={s.code}>
              <label>
                <input
                  type="checkbox"
                  checked={current.includes(s.code)}
                  onChange={(e) => {
                    const on = e.currentTarget.checked;
                    setMessage(null);
                    setChosen((c) =>
                      on ? [...(c ?? []), s.code] : (c ?? []).filter((x) => x !== s.code),
                    );
                  }}
                />
                {s.name}
              </label>
            </li>
          ))}
        </ul>
      )}
      <span className="people-confirm">
        {dirty ? (
          <Button size="sm" disabled={save.isPending} onClick={() => save.mutate()}>
            Save subjects
          </Button>
        ) : null}
        {!dirty && current.length > 0 && learnerCount > 0 ? (
          <Button
            size="sm"
            variant="outline"
            disabled={apply.isPending}
            onClick={() => apply.mutate()}
          >
            Give these subjects to every learner in {className}
          </Button>
        ) : null}
      </span>
      {message ? (
        <p
          className={`form-message ${message.ok ? "form-message--success" : "form-message--error"}`}
          role={message.ok ? "status" : "alert"}
        >
          {message.text}
        </p>
      ) : null}
    </section>
  );
}
