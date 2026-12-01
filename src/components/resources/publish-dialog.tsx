import { useMutation, useQuery } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";

import { FormField } from "@/components/design/form-field";
import { ErrorState, LoadingState } from "@/components/design/states";
import { StatusPill } from "@/components/design/status-pill";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { auditWhen } from "@/domain/audit";
import {
  EMPTY_PUBLISH,
  PUBLICATION_LABELS,
  PUBLICATION_TONES,
  publicationState,
  publishErrorMessage,
  publishFormProblem,
  type PublishForm,
} from "@/domain/publishing";
import {
  listPublishing,
  publishResource,
  unpublishResource,
  type ClassPublication,
} from "@/lib/publishing";

/**
 * Publish a resource to classes, now or on a date (P5-04). The database only
 * allows the classes where you teach the subject (or any class, for admins).
 */
export function PublishDialog({
  resourceId,
  title,
  onClose,
}: {
  resourceId: string;
  title: string;
  onClose: (changed: boolean) => void;
}) {
  const [changed, setChanged] = useState(false);
  const [form, setForm] = useState<PublishForm>(EMPTY_PUBLISH);
  const [problem, setProblem] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const classes = useQuery({
    queryKey: ["resource-publishing", resourceId],
    queryFn: () => listPublishing(resourceId),
    retry: false,
  });

  const done = (message: string) => {
    setChanged(true);
    setNotice(message);
    setProblem(null);
    void classes.refetch();
  };

  const publish = useMutation({
    mutationFn: () => publishResource(resourceId, form),
    onSuccess: (count) => {
      done(
        `${form.from ? "Scheduled" : "Published"} for ${count} ${count === 1 ? "class" : "classes"}.`,
      );
      setForm(EMPTY_PUBLISH);
    },
    onError: (error) => setProblem(publishErrorMessage(error)),
  });

  const takeDown = useMutation({
    mutationFn: (c: ClassPublication) => unpublishResource(resourceId, c.classId),
    onSuccess: (_ok, c) => done(`Taken down from ${c.className}.`),
    onError: (error) => setProblem(publishErrorMessage(error)),
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice(null);
    const found = publishFormProblem(form);
    setProblem(found);
    if (!found) publish.mutate();
  }

  const rows = classes.data ?? [];
  const choosable = rows.filter((c) => c.canChange);
  const toggle = (id: string, on: boolean) =>
    setForm((f) => ({
      ...f,
      classIds: on ? [...f.classIds, id] : f.classIds.filter((x) => x !== id),
    }));

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose(changed))}>
      <DialogContent className="publish-dialog">
        <DialogHeader>
          <DialogTitle>Publish “{title}”</DialogTitle>
          <DialogDescription>
            Learners see it only while it's published to their class, if they take the subject.
            Times are South African time.
          </DialogDescription>
        </DialogHeader>
        {classes.isLoading ? (
          <LoadingState label="Loading classes…" rows={2} />
        ) : classes.isError ? (
          <ErrorState
            title="Classes didn't load"
            description={publishErrorMessage(classes.error)}
            onRetry={() => void classes.refetch()}
          />
        ) : rows.length === 0 ? (
          <p className="people-note">
            There's no class for this grade where you teach the subject this year.
          </p>
        ) : (
          <form className="publish-form" onSubmit={submit} noValidate>
            <fieldset>
              <legend>Classes</legend>
              <ul aria-label="Classes">
                {rows.map((c) => {
                  const state = publicationState(c.publishAt, c.unpublishAt);
                  return (
                    <li key={c.classId} aria-label={c.className}>
                      <label>
                        <input
                          type="checkbox"
                          checked={form.classIds.includes(c.classId)}
                          disabled={!c.canChange}
                          onChange={(e) => toggle(c.classId, e.currentTarget.checked)}
                        />
                        {c.className}
                      </label>
                      <StatusPill tone={PUBLICATION_TONES[state]}>
                        {PUBLICATION_LABELS[state]}
                      </StatusPill>
                      <span className="resource-meta">
                        {state === "scheduled" && c.publishAt
                          ? `from ${auditWhen(c.publishAt)}`
                          : null}
                        {(state === "live" || state === "scheduled") && c.unpublishAt
                          ? ` until ${auditWhen(c.unpublishAt)}`
                          : null}
                      </span>
                      {c.canChange && (state === "live" || state === "scheduled") ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={takeDown.isPending}
                          onClick={() => takeDown.mutate(c)}
                        >
                          {state === "live" ? "Take down" : "Cancel"}
                          <span className="sr-only"> {c.className}</span>
                        </Button>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </fieldset>
            {choosable.length > 0 ? (
              <>
                <div className="publish-dates">
                  <FormField id="publish-from" label="From" hint="Leave empty to publish now.">
                    <Input
                      type="datetime-local"
                      value={form.from}
                      onChange={(e) => setForm({ ...form, from: e.currentTarget.value })}
                    />
                  </FormField>
                  <FormField id="publish-until" label="Until" hint="Optional.">
                    <Input
                      type="datetime-local"
                      value={form.until}
                      onChange={(e) => setForm({ ...form, until: e.currentTarget.value })}
                    />
                  </FormField>
                </div>
                <Button type="submit" disabled={publish.isPending}>
                  {publish.isPending
                    ? "Publishing…"
                    : form.from
                      ? "Schedule"
                      : "Publish to chosen classes"}
                </Button>
              </>
            ) : null}
          </form>
        )}
        {problem ? (
          <p className="form-message" role="alert">
            {problem}
          </p>
        ) : null}
        {notice ? (
          <p className="form-message" role="status">
            {notice}
          </p>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
