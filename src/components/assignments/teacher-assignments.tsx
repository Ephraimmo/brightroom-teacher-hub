import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ClipboardList } from "lucide-react";
import { useState } from "react";

import { useAuth } from "@/components/auth/auth-provider";
import { FormField } from "@/components/design/form-field";
import { SectionHeader } from "@/components/design/page-header";
import { EmptyState, ErrorState, LoadingState } from "@/components/design/states";
import { StatusPill } from "@/components/design/status-pill";
import { FileButton } from "@/components/resources/file-button";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  assignmentError,
  assignmentStage,
  STAGE_LABELS,
  STAGE_TONES,
  whenText,
} from "@/domain/assignments";
import { reasonProblem } from "@/domain/role-assignment";
import {
  assignmentsKey,
  cancelAssignment,
  listTeacherAssignments,
  type TeacherAssignment,
} from "@/lib/assignments";
import { myTeaching, type MyTeaching } from "@/lib/teaching";

import { AssignmentEditor } from "./assignment-editor";
import { MarkingPanel } from "./marking-panel";

/** Teaching → Homework & tests: set and manage assignments (P7-01). */
export function TeacherAssignments() {
  const { user } = useAuth();
  const key = user?.id ?? "signed-out";
  const assignments = useQuery({
    queryKey: [...assignmentsKey, key],
    enabled: Boolean(user),
    retry: false,
    queryFn: listTeacherAssignments,
  });
  const teaching = useQuery({
    queryKey: ["my-teaching", key],
    enabled: Boolean(user),
    queryFn: myTeaching,
  });
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  if (assignments.isLoading || teaching.isLoading) {
    return <LoadingState label="Loading your assignments…" rows={3} />;
  }
  if (assignments.isError || teaching.isError) {
    return (
      <ErrorState
        title="Assignments didn't load"
        description={assignmentError(assignments.error ?? teaching.error).message}
        onRetry={() => void assignments.refetch()}
      />
    );
  }
  if (assignments.data === null) {
    return (
      <EmptyState
        icon={ClipboardList}
        title="Assignments aren't switched on yet"
        description={assignmentError({ code: "PGRST202" }).message}
      />
    );
  }
  const today = new Date().toISOString().slice(0, 10);
  const current: MyTeaching[] = (teaching.data ?? []).filter((t) => t.startsOn <= today);
  const list = assignments.data ?? [];
  const done = (message: string) => {
    setEditing(null);
    setNotice(message);
  };

  return (
    <>
      {notice ? (
        <p className="form-message form-message--success" role="status">
          {notice}
        </p>
      ) : null}
      {editing === "new" ? (
        <section className="workspace-panel people-panel" aria-label="New assignment">
          <SectionHeader eyebrow="NEW" title="Set an assignment" />
          <AssignmentEditor teaching={current} onDone={done} onCancel={() => setEditing(null)} />
        </section>
      ) : (
        <div className="parents-toolbar">
          <Button
            disabled={current.length === 0}
            onClick={() => {
              setNotice(null);
              setEditing("new");
            }}
          >
            New assignment
          </Button>
        </div>
      )}

      {list.length === 0 ? (
        <EmptyState
          icon={ClipboardList}
          title="No assignments yet"
          description={
            current.length === 0
              ? "Your school assigns you to classes and subjects first."
              : "Set your first assignment. Learners see it from the release time you choose."
          }
        />
      ) : (
        <ul className="school-list" aria-label="Assignments">
          {list.map((a) => (
            <AssignmentRow
              key={a.id}
              assignment={a}
              teaching={current}
              editing={editing === a.id}
              onEdit={() => {
                setNotice(null);
                setEditing(a.id);
              }}
              onClose={() => setEditing(null)}
              onDone={done}
            />
          ))}
        </ul>
      )}
    </>
  );
}

function AssignmentRow({
  assignment: a,
  teaching,
  editing,
  onEdit,
  onClose,
  onDone,
}: {
  assignment: TeacherAssignment;
  teaching: MyTeaching[];
  editing: boolean;
  onEdit: () => void;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const queryClient = useQueryClient();
  const [cancelling, setCancelling] = useState(false);
  const [marking, setMarking] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const stage = assignmentStage(a);

  const cancel = useMutation({
    mutationFn: () => cancelAssignment(a.id, reason),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: assignmentsKey });
      onDone(`"${a.title}" cancelled.`);
    },
    onError: (e) => setError(assignmentError(e).message),
  });

  return (
    <li className="workspace-panel school-row" aria-label={a.title}>
      <div className="school-row-main">
        <div>
          <h2>{a.title}</h2>
          <p className="people-note">
            {a.subjectName} ·{" "}
            {a.targets
              .map((t) =>
                t.learnerIds ? `${t.className} (${t.learnerIds.length} chosen)` : t.className,
              )
              .join(", ")}{" "}
            · {a.learnerCount} learner{a.learnerCount === 1 ? "" : "s"}
            {a.maxMarks ? ` · ${a.maxMarks} marks` : ""}
          </p>
          <p className="people-note">
            Releases {whenText(a.releaseAt)} · Due {whenText(a.dueAt)}
            {a.cancelledReason ? ` · Cancelled: ${a.cancelledReason}` : ""}
          </p>
        </div>
        <StatusPill tone={STAGE_TONES[stage]}>{STAGE_LABELS[stage]}</StatusPill>
        {a.status !== "cancelled" && !editing ? (
          <span className="people-confirm">
            <Button size="sm" variant="outline" onClick={onEdit}>
              Edit
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setCancelling(true)}>
              Cancel assignment
            </Button>
          </span>
        ) : null}
      </div>
      {!editing && a.files.length > 0 ? (
        <ul className="learner-plain-list" aria-label={`Files for ${a.title}`}>
          {a.files.map((f) => (
            <li key={f.id}>
              {f.name} <FileButton file={f} />
            </li>
          ))}
        </ul>
      ) : null}
      {a.status === "published" ? (
        <p>
          <Button
            size="sm"
            variant="outline"
            aria-expanded={marking}
            onClick={() => setMarking((m) => !m)}
          >
            {marking ? "Close marking" : "Mark work"}
          </Button>
        </p>
      ) : null}
      {marking && a.status === "published" ? <MarkingPanel assignmentId={a.id} /> : null}
      {editing ? (
        <AssignmentEditor teaching={teaching} existing={a} onDone={onDone} onCancel={onClose} />
      ) : null}
      {cancelling && a.status !== "cancelled" ? (
        <div className="people-confirm-panel" role="group" aria-label={`Cancel ${a.title}`}>
          <p>
            <strong>Cancel this assignment?</strong> Learners no longer see it. The record is kept.
          </p>
          <FormField id={`cancel-reason-${a.id}`} label="Reason" required>
            <Input
              value={reason}
              maxLength={200}
              onChange={(e) => setReason(e.currentTarget.value)}
            />
          </FormField>
          <span className="people-confirm">
            <Button
              size="sm"
              variant="destructive"
              disabled={cancel.isPending}
              onClick={() => {
                const problem = reasonProblem(reason);
                if (problem) {
                  setError(problem);
                  return;
                }
                cancel.mutate();
              }}
            >
              Confirm: cancel it
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setCancelling(false)}>
              Keep it
            </Button>
          </span>
        </div>
      ) : null}
      {error ? (
        <p className="form-message form-message--error" role="alert">
          {error}
        </p>
      ) : null}
    </li>
  );
}
