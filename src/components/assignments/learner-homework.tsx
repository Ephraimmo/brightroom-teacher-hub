import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ClipboardList, Paperclip, X } from "lucide-react";
import { useEffect, useRef, useState, type ChangeEvent } from "react";

import { useAuth } from "@/components/auth/auth-provider";
import { FormField } from "@/components/design/form-field";
import { EmptyState, ErrorState, LoadingState } from "@/components/design/states";
import { StatusPill } from "@/components/design/status-pill";
import { FileButton } from "@/components/resources/file-button";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { whenText } from "@/domain/assignments";
import { ALLOWED_FILES_TEXT, FILE_ACCEPT, uploadErrorMessage } from "@/domain/files";
import {
  MAX_ANSWER_FILES,
  MAX_ANSWER_LENGTH,
  submissionError,
  submissionOpen,
  submissionSummary,
} from "@/domain/submissions";
import { listMyAssignments, type LearnerAssignment } from "@/lib/assignments";
import { FileCheckError } from "@/lib/files";
import { scoreText } from "@/domain/marking";
import { myLearnerId } from "@/lib/learner-profile";
import { learnerResults } from "@/lib/marking";
import {
  listMySubmissions,
  saveSubmissionDraft,
  submitAssignment,
  uploadSubmissionFile,
  type MySubmission,
} from "@/lib/submissions";

const submissionsKey = ["my-submissions"] as const;
/** How long after the last keystroke a draft is saved. */
const AUTOSAVE_MS = 1500;

/** My learning → Homework: released assignments, and handing them in (P7-02). */
export function LearnerHomework() {
  const { user } = useAuth();
  const key = user?.id ?? "signed-out";
  const assignments = useQuery({
    queryKey: ["my-assignments", key],
    enabled: Boolean(user),
    retry: false,
    queryFn: listMyAssignments,
  });
  const submissions = useQuery({
    queryKey: [...submissionsKey, key],
    enabled: Boolean(user),
    retry: false,
    queryFn: listMySubmissions,
  });
  const [open, setOpen] = useState<string | null>(null);

  if (assignments.isLoading || submissions.isLoading) {
    return <LoadingState label="Loading your homework…" rows={3} />;
  }
  if (assignments.isError || submissions.isError) {
    return (
      <ErrorState
        title="Your homework didn't load"
        description={submissionError(assignments.error ?? submissions.error)}
        onRetry={() => {
          void assignments.refetch();
          void submissions.refetch();
        }}
      />
    );
  }
  const list = assignments.data ?? [];
  if (list.length === 0) {
    return (
      <EmptyState
        icon={ClipboardList}
        title={
          assignments.data === null ? "Homework isn't switched on yet" : "No homework right now"
        }
        description="Assignments your teachers set appear here from their release time."
      />
    );
  }

  return (
    <ul className="school-list" aria-label="My homework">
      {list.map((a) => {
        const mine = submissions.data?.find((s) => s.assignmentId === a.id) ?? null;
        const summary = submissionSummary(mine, a.dueAt);
        return (
          <li key={a.id} className="workspace-panel school-row" aria-label={a.title}>
            <div className="school-row-main">
              <div>
                <h2>{a.title}</h2>
                <p className="people-note">
                  {a.subjectName} · {a.institutionName} · Due {whenText(a.dueAt)}
                  {a.maxMarks ? ` · ${a.maxMarks} marks` : ""}
                </p>
              </div>
              <StatusPill tone={summary.tone}>{summary.label}</StatusPill>
              <Button
                size="sm"
                variant="outline"
                aria-expanded={open === a.id}
                onClick={() => setOpen((x) => (x === a.id ? null : a.id))}
              >
                {open === a.id ? "Close" : "Open"}
              </Button>
            </div>
            {open === a.id ? <Answer assignment={a} submission={mine} /> : null}
          </li>
        );
      })}
    </ul>
  );
}

function Answer({
  assignment: a,
  submission,
}: {
  assignment: LearnerAssignment;
  submission: MySubmission | null;
}) {
  const queryClient = useQueryClient();
  const [text, setText] = useState(submission?.draftText ?? "");
  const [files, setFiles] = useState(
    () => submission?.draftFiles.map((f) => ({ id: f.id, name: f.name })) ?? [],
  );
  const [saved, setSaved] = useState<"saved" | "saving" | "unsaved">("saved");
  const [confirming, setConfirming] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const dirty = useRef(false);
  const canChange = submissionOpen(submission?.status ?? null, a.dueAt);
  const fileIds = files.map((f) => f.id);
  const idsKey = fileIds.join(",");

  const change = (next: () => void) => {
    dirty.current = true;
    setSaved("unsaved");
    setMessage(null);
    next();
  };

  // Save the draft shortly after the learner stops typing.
  useEffect(() => {
    if (!dirty.current || !canChange) return;
    const timer = setTimeout(() => {
      dirty.current = false;
      setSaved("saving");
      saveSubmissionDraft(a.id, text, idsKey ? idsKey.split(",") : [])
        .then(() => {
          if (!dirty.current) setSaved("saved");
          void queryClient.invalidateQueries({ queryKey: submissionsKey });
        })
        .catch((e: unknown) => {
          dirty.current = true;
          setSaved("unsaved");
          setMessage({ ok: false, text: submissionError(e) });
        });
    }, AUTOSAVE_MS);
    return () => clearTimeout(timer);
  }, [a.id, text, idsKey, canChange, queryClient]);

  const upload = useMutation({
    mutationFn: (file: File) => uploadSubmissionFile(a.id, file),
    onSuccess: (f) => change(() => setFiles((list) => [...list, { id: f.id, name: f.name }])),
    onError: (e) =>
      setMessage({
        ok: false,
        text: e instanceof FileCheckError ? e.message : uploadErrorMessage(e),
      }),
  });

  function chooseFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (file) upload.mutate(file);
  }

  const submit = useMutation({
    mutationFn: () => submitAssignment(a.id, text, fileIds),
    onSuccess: async (version) => {
      dirty.current = false;
      setSaved("saved");
      setConfirming(false);
      setMessage({ ok: true, text: `Handed in (version ${version}).` });
      await queryClient.invalidateQueries({ queryKey: submissionsKey });
    },
    onError: (e) => {
      setConfirming(false);
      setMessage({ ok: false, text: submissionError(e) });
    },
  });
  const overdue = Date.now() > Date.parse(a.dueAt);

  return (
    <div className="homework-answer">
      {a.instructions ? <p className="homework-instructions">{a.instructions}</p> : null}
      {a.files.length > 0 ? (
        <ul className="learner-plain-list" aria-label="From your teacher">
          {a.files.map((f) => (
            <li key={f.id}>
              {f.name} <FileButton file={f} />
            </li>
          ))}
        </ul>
      ) : null}

      <Feedback assignmentId={a.id} />

      {canChange ? (
        <>
          <FormField id={`answer-${a.id}`} label="Your answer">
            <Textarea
              rows={6}
              value={text}
              maxLength={MAX_ANSWER_LENGTH}
              onChange={(e) => {
                const value = e.currentTarget.value;
                change(() => setText(value));
              }}
            />
          </FormField>
          {files.length > 0 ? (
            <ul className="learner-plain-list" aria-label="Your files">
              {files.map((f) => (
                <li key={f.id} className="class-member">
                  <span>
                    <Paperclip aria-hidden="true" className="inline-icon" /> {f.name}
                  </span>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Remove ${f.name}`}
                    onClick={() => change(() => setFiles((l) => l.filter((x) => x.id !== f.id)))}
                  >
                    <X aria-hidden="true" />
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}
          <div className="homework-attach">
            <label>
              Add a file
              <input
                type="file"
                accept={FILE_ACCEPT}
                disabled={upload.isPending || files.length >= MAX_ANSWER_FILES}
                onChange={chooseFile}
              />
            </label>
            <label>
              Take a photo
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                capture="environment"
                disabled={upload.isPending || files.length >= MAX_ANSWER_FILES}
                onChange={chooseFile}
              />
            </label>
          </div>
          <p className="people-note" aria-live="polite">
            {upload.isPending
              ? "Uploading…"
              : saved === "saving"
                ? "Saving your draft…"
                : saved === "unsaved"
                  ? "Not saved yet"
                  : "Draft saved. Your teacher sees it only when you hand it in."}{" "}
            {ALLOWED_FILES_TEXT}.
          </p>
          {!confirming ? (
            <Button
              disabled={upload.isPending || (!text.trim() && files.length === 0)}
              onClick={() => setConfirming(true)}
            >
              {submission && submission.version > 0 ? "Hand in again" : "Hand in"}
            </Button>
          ) : (
            <div className="people-confirm-panel" role="group" aria-label="Confirm handing in">
              <p>
                <strong>Hand this in?</strong>{" "}
                {overdue
                  ? "It's past the due time, so it will be marked late, and you can't change it afterwards."
                  : "You can hand in again until the due time."}
              </p>
              <span className="people-confirm">
                <Button size="sm" disabled={submit.isPending} onClick={() => submit.mutate()}>
                  Yes, hand in
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setConfirming(false)}>
                  Not yet
                </Button>
              </span>
            </div>
          )}
        </>
      ) : (
        <p className="people-note">This is closed. You can still read what you handed in.</p>
      )}
      {message ? (
        <p
          className={`form-message ${message.ok ? "form-message--success" : "form-message--error"}`}
          role={message.ok ? "status" : "alert"}
        >
          {message.text}
        </p>
      ) : null}
      {submission && submission.versions.length > 0 ? (
        <details className="class-past">
          <summary>What you handed in ({submission.versions.length})</summary>
          <ul className="learner-plain-list">
            {submission.versions.map((v) => (
              <li key={v.version}>
                <strong>Version {v.version}</strong>{" "}
                <span className="people-note">
                  {whenText(v.submittedAt)}
                  {v.late ? " · late" : ""}
                </span>
                {v.text ? <p className="homework-instructions">{v.text}</p> : null}
                {v.files.map((f) => (
                  <p key={f.id}>
                    {f.name} <FileButton file={f} />
                  </p>
                ))}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}

/** The teacher's released feedback on this assignment, newest first (P7-03). */
function Feedback({ assignmentId }: { assignmentId: string }) {
  const { user } = useAuth();
  const results = useQuery({
    queryKey: ["my-results", user?.id ?? "signed-out"],
    enabled: Boolean(user),
    retry: false,
    queryFn: async () => {
      const id = await myLearnerId();
      return id ? learnerResults(id) : [];
    },
  });
  const mine = (results.data ?? []).filter((r) => r.assignmentId === assignmentId);
  if (mine.length === 0) return null;
  return (
    <div className="people-confirm-panel" role="region" aria-label="Feedback">
      {mine.map((r) => (
        <div key={r.version}>
          <p>
            <strong>{r.returned ? "Sent back to correct" : scoreText(r.score, r.maxMarks)}</strong>{" "}
            <span className="people-note">
              Version {r.version} · {whenText(r.releasedAt)}
            </span>
          </p>
          {r.rubricScores ? (
            <ul className="learner-plain-list">
              {r.rubric.map((row, i) => (
                <li key={row.criterion}>
                  {row.criterion}: {r.rubricScores?.[i] ?? 0} / {row.marks}
                </li>
              ))}
            </ul>
          ) : null}
          {r.comment ? <p className="homework-instructions">{r.comment}</p> : null}
        </div>
      ))}
    </div>
  );
}
