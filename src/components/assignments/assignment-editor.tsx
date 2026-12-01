import { useMutation, useQueries, useQueryClient } from "@tanstack/react-query";
import { Paperclip, X } from "lucide-react";
import { useState, type ChangeEvent } from "react";

import { FormField } from "@/components/design/form-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  assignmentError,
  EMPTY_ASSIGNMENT,
  localFromInstant,
  MAX_ATTACHMENTS,
  validateAssignment,
  type AssignmentErrors,
  type AssignmentForm,
} from "@/domain/assignments";
import { ALLOWED_FILES_TEXT, FILE_ACCEPT, uploadErrorMessage } from "@/domain/files";
import { assignmentsKey, saveAssignment, type TeacherAssignment } from "@/lib/assignments";
import { FileCheckError, uploadLearningFile } from "@/lib/files";
import { myClassList, type MyTeaching } from "@/lib/teaching";

function toForm(a: TeacherAssignment): AssignmentForm {
  return {
    subjectKey: `${a.institutionId}|${a.subjectCode}`,
    title: a.title,
    instructions: a.instructions,
    maxMarks: a.maxMarks ? String(a.maxMarks) : "",
    releaseAt: localFromInstant(a.releaseAt),
    dueAt: localFromInstant(a.dueAt),
    targets: a.targets.map((t) => ({ classId: t.classId, learnerIds: t.learnerIds })),
  };
}

/** Create or change an assignment (P7-01). */
export function AssignmentEditor({
  teaching,
  existing,
  onDone,
  onCancel,
}: {
  /** The teacher's current classes and subjects. */
  teaching: MyTeaching[];
  existing?: TeacherAssignment;
  onDone: (message: string) => void;
  onCancel: () => void;
}) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<AssignmentForm>(existing ? toForm(existing) : EMPTY_ASSIGNMENT);
  const [attached, setAttached] = useState<{ id: string; name: string }[]>(
    existing?.files.map((f) => ({ id: f.id, name: f.name })) ?? [],
  );
  const [errors, setErrors] = useState<AssignmentErrors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const set = <K extends keyof AssignmentForm>(k: K, v: AssignmentForm[K]) =>
    setForm((f) => ({ ...f, [k]: v }));
  const released = existing?.status === "published" && Date.parse(existing.releaseAt) <= Date.now();
  const published = existing?.status === "published";

  const subjects = new Map(
    teaching.map((t) => [
      `${t.institutionId}|${t.subjectCode}`,
      `${t.subjectName} (${t.institutionName})`,
    ]),
  );
  const [institutionId = "", subjectCode = ""] = form.subjectKey.split("|");
  const classes = teaching.filter(
    (t) => t.institutionId === institutionId && t.subjectCode === subjectCode,
  );
  const selected = form.targets.filter((t) => t.learnerIds !== null).map((t) => t.classId);
  const lists = useQueries({
    queries: selected.map((classId) => ({
      queryKey: ["my-class-list", classId],
      queryFn: () => myClassList(classId),
      retry: false,
    })),
  });
  const listFor = (classId: string) => lists[selected.indexOf(classId)]?.data ?? [];

  function toggleClass(classId: string, on: boolean) {
    set(
      "targets",
      on
        ? [...form.targets, { classId, learnerIds: null }]
        : form.targets.filter((t) => t.classId !== classId),
    );
  }

  function setLearners(classId: string, learnerIds: string[] | null) {
    set(
      "targets",
      form.targets.map((t) => (t.classId === classId ? { classId, learnerIds } : t)),
    );
  }

  const upload = useMutation({
    mutationFn: (file: File) => uploadLearningFile(institutionId, file),
    onSuccess: (f) => {
      setFailure(null);
      setAttached((list) => [...list, { id: f.id, name: f.name }]);
    },
    onError: (e) => setFailure(e instanceof FileCheckError ? e.message : uploadErrorMessage(e)),
  });

  function chooseFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (file) upload.mutate(file);
  }

  const save = useMutation({
    mutationFn: (publish: boolean) =>
      saveAssignment(
        existing?.id ?? null,
        form,
        attached.map((f) => f.id),
        publish,
      ),
    onSuccess: async (_id, publish) => {
      await queryClient.invalidateQueries({ queryKey: assignmentsKey });
      onDone(
        publish && !published
          ? `"${form.title.trim()}" published.`
          : `"${form.title.trim()}" saved.`,
      );
    },
    onError: (e) => {
      const { field, message } = assignmentError(e);
      if (field) setErrors({ [field]: message });
      else setFailure(message);
    },
  });

  function submit(publish: boolean) {
    setFailure(null);
    const problems = validateAssignment(form, { publishing: publish && !released });
    setErrors(problems);
    if (Object.keys(problems).length === 0) save.mutate(publish);
  }

  const prefix = existing ? `assignment-${existing.id}` : "assignment-new";

  return (
    <form
      className="learner-form"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        submit(published ? true : false);
      }}
    >
      <div className="school-form">
        <FormField id={`${prefix}-subject`} label="Subject" error={errors.subject} required>
          <select
            className="native-select"
            value={form.subjectKey}
            disabled={Boolean(existing)}
            onChange={(e) => {
              set("subjectKey", e.currentTarget.value);
              set("targets", []);
              setAttached([]);
            }}
          >
            <option value="">Choose…</option>
            {[...subjects].map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </FormField>
        <FormField id={`${prefix}-title`} label="Title" error={errors.title} required>
          <Input
            value={form.title}
            maxLength={150}
            onChange={(e) => set("title", e.currentTarget.value)}
          />
        </FormField>
        <FormField id={`${prefix}-marks`} label="Marks" hint="Optional" error={errors.maxMarks}>
          <Input
            inputMode="numeric"
            value={form.maxMarks}
            onChange={(e) => set("maxMarks", e.currentTarget.value)}
          />
        </FormField>
        <FormField
          id={`${prefix}-release`}
          label="Release to learners"
          hint={released ? "Already released" : "South African time. Empty means now."}
          error={errors.releaseAt}
        >
          <Input
            type="datetime-local"
            value={form.releaseAt}
            disabled={released}
            onChange={(e) => set("releaseAt", e.currentTarget.value)}
          />
        </FormField>
        <FormField id={`${prefix}-due`} label="Due" error={errors.dueAt} required>
          <Input
            type="datetime-local"
            value={form.dueAt}
            onChange={(e) => set("dueAt", e.currentTarget.value)}
          />
        </FormField>
      </div>

      <FormField id={`${prefix}-instructions`} label="Instructions" error={errors.instructions}>
        <Textarea
          rows={5}
          value={form.instructions}
          maxLength={10_000}
          onChange={(e) => set("instructions", e.currentTarget.value)}
        />
      </FormField>

      <fieldset className="learner-form-section">
        <legend>Who gets it</legend>
        {!form.subjectKey ? (
          <p className="people-note">Choose a subject to see your classes.</p>
        ) : (
          <ul className="learner-choices">
            {classes.map((c) => {
              const target = form.targets.find((t) => t.classId === c.classId);
              return (
                <li key={c.classId} className="assignment-target">
                  <label>
                    <input
                      type="checkbox"
                      checked={Boolean(target)}
                      onChange={(e) => toggleClass(c.classId, e.currentTarget.checked)}
                    />
                    {c.className}
                  </label>
                  {target ? (
                    <label className="learner-primary">
                      <input
                        type="checkbox"
                        checked={target.learnerIds !== null}
                        onChange={(e) =>
                          setLearners(c.classId, e.currentTarget.checked ? [] : null)
                        }
                      />
                      Only chosen learners
                    </label>
                  ) : null}
                  {target && target.learnerIds !== null ? (
                    <ul
                      className="learner-choices learner-choices--grid"
                      aria-label={`Learners in ${c.className}`}
                    >
                      {listFor(c.classId).map((l) => (
                        <li key={l.learnerId}>
                          <label>
                            <input
                              type="checkbox"
                              checked={target.learnerIds!.includes(l.learnerId)}
                              onChange={(e) =>
                                setLearners(
                                  c.classId,
                                  e.currentTarget.checked
                                    ? [...target.learnerIds!, l.learnerId]
                                    : target.learnerIds!.filter((x) => x !== l.learnerId),
                                )
                              }
                            />
                            {l.preferredName ?? l.firstName} {l.lastName}
                          </label>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
        {errors.targets ? <p className="form-error">{errors.targets}</p> : null}
      </fieldset>

      <fieldset className="learner-form-section">
        <legend>Attachments</legend>
        {attached.length > 0 ? (
          <ul className="learner-plain-list" aria-label="Attached files">
            {attached.map((f) => (
              <li key={f.id} className="class-member">
                <span>
                  <Paperclip aria-hidden="true" className="inline-icon" /> {f.name}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  aria-label={`Remove ${f.name}`}
                  onClick={() => setAttached((list) => list.filter((x) => x.id !== f.id))}
                >
                  <X aria-hidden="true" />
                </Button>
              </li>
            ))}
          </ul>
        ) : null}
        <input
          type="file"
          accept={FILE_ACCEPT}
          aria-label="Attach a file"
          disabled={!institutionId || upload.isPending || attached.length >= MAX_ATTACHMENTS}
          onChange={chooseFile}
        />
        <p className="people-note">{upload.isPending ? "Uploading…" : `${ALLOWED_FILES_TEXT}.`}</p>
        {errors.files ? <p className="form-error">{errors.files}</p> : null}
      </fieldset>

      {failure ? (
        <p className="form-message form-message--error" role="alert">
          {failure}
        </p>
      ) : null}
      <span className="people-confirm">
        {published ? (
          <Button type="submit" disabled={save.isPending || upload.isPending}>
            Save changes
          </Button>
        ) : (
          <>
            <Button
              type="button"
              disabled={save.isPending || upload.isPending}
              onClick={() => submit(true)}
            >
              Publish
            </Button>
            <Button type="submit" variant="outline" disabled={save.isPending || upload.isPending}>
              Save as draft
            </Button>
          </>
        )}
        <Button type="button" variant="ghost" onClick={onCancel}>
          Close
        </Button>
      </span>
    </form>
  );
}
