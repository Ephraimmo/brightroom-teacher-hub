import { useMutation, useQuery } from "@tanstack/react-query";
import { Sparkles } from "lucide-react";
import { useState, type FormEvent } from "react";

import { AppShell } from "@/components/app-shell/app-shell";
import { FormField } from "@/components/design/form-field";
import { SectionHeader } from "@/components/design/page-header";
import { EmptyState, ErrorState, LoadingState } from "@/components/design/states";
import { SchoolSwitcher } from "@/components/school/school-switcher";
import { useCurrentSchool } from "@/components/school/use-current-school";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  ASSISTANT_TOOLS,
  MAX_PASTED_CHARS,
  validateAssistantRequest,
  type AssistantErrors,
  type AssistantRequest,
  type AssistantTool,
} from "@/domain/ai-assistant";
import { aiUnavailableText } from "@/domain/ai-safety";
import { splitTarget, targetKey } from "@/domain/resources";
import { assistTeacher, saveDraftAsNotes } from "@/lib/ai";
import { listResourceTargets, listSchoolResources } from "@/lib/resources";

import { AiLabel } from "./ai-label";

/**
 * The teacher AI assistant (P10-04): lesson plans, summaries and draft
 * feedback. Each answer is an editable draft on this page only. The teacher
 * copies it, keeps it as staff-only notes, or throws it away; nothing is
 * published or sent to learners from here. No learner records are looked up
 * or sent: feedback works only from the work the teacher pastes in.
 */
export function AssistantPage() {
  const { schools, current, choose, isLoading, isError, refetch } = useCurrentSchool("teacher");
  return (
    <AppShell
      role="teacher"
      eyebrow="TEACHING WORKSPACE"
      title="AI assistant"
      description="Draft lesson plans, summaries and feedback with AI. Everything is a draft: you check and edit it, and nothing is published or sent for you."
      topbarExtras={<SchoolSwitcher schools={schools} current={current} onChoose={choose} />}
    >
      {isLoading ? (
        <LoadingState label="Loading your school…" rows={2} />
      ) : isError ? (
        <ErrorState title="Your school didn't load" onRetry={() => void refetch()} />
      ) : !current ? (
        <EmptyState icon={Sparkles} title="No school linked to your account yet" />
      ) : (
        <Assistant key={current.institutionId} institutionId={current.institutionId} />
      )}
    </AppShell>
  );
}

interface Draft {
  request: AssistantRequest;
  text: string;
  label: string;
  savedId: string | null;
}

function Assistant({ institutionId }: { institutionId: string }) {
  const targets = useQuery({
    queryKey: ["resource-targets", institutionId],
    queryFn: () => listResourceTargets(institutionId),
    retry: false,
  });
  const [tool, setTool] = useState<AssistantTool>("lesson_plan");
  const [target, setTarget] = useState("");
  const [topic, setTopic] = useState("");
  const [minutes, setMinutes] = useState("60");
  const [resourceId, setResourceId] = useState("");
  const [work, setWork] = useState("");
  const [criteria, setCriteria] = useState("");
  const [errors, setErrors] = useState<AssistantErrors>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const list = targets.data ?? [];
  const chosen = list.find((t) => targetKey(t.gradeCode, t.subjectCode) === target) ?? null;
  const split = splitTarget(target);
  const notes = useQuery({
    queryKey: ["quiz-sources", institutionId, target],
    enabled: Boolean(split) && tool !== "feedback",
    queryFn: () =>
      listSchoolResources(institutionId, {
        query: "",
        gradeCode: split!.gradeCode,
        subjectCode: split!.subjectCode,
        folderId: null,
        archived: false,
      }),
    retry: false,
  });

  const request = (): AssistantRequest => ({
    tool,
    institutionId,
    gradeCode: chosen?.gradeCode ?? "",
    gradeLabel: chosen?.gradeLabel ?? "",
    subjectCode: chosen?.subjectCode ?? "",
    subjectName: chosen?.subjectName ?? "",
    topic,
    minutes: tool === "lesson_plan" ? Number(minutes) : null,
    resourceId: tool === "feedback" ? null : resourceId || null,
    work: tool === "feedback" ? work : "",
    criteria: tool === "feedback" ? criteria : "",
  });

  const ask = useMutation({
    mutationFn: assistTeacher,
    onMutate: () => {
      setProblem(null);
      setNotice(null);
    },
    onSuccess: (result, sent) => {
      if (!result.ok) {
        setProblem(aiUnavailableText(result.reason));
        return;
      }
      setDraft({ request: sent, text: result.text, label: result.label, savedId: null });
    },
    onError: () => setProblem(aiUnavailableText("unavailable")),
  });

  const save = useMutation({
    mutationFn: (d: Draft) => saveDraftAsNotes(d.request, d.text),
    onMutate: () => setNotice(null),
    onSuccess: (id) => {
      setDraft((d) => (d ? { ...d, savedId: id } : d));
      setNotice("Saved to your resources as staff-only notes. Learners can't see it.");
    },
    onError: () => setNotice("The draft wasn't saved. Try again, or copy it instead."),
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const r = request();
    const found = validateAssistantRequest(r);
    setErrors(found);
    if (Object.keys(found).length === 0) ask.mutate(r);
  }

  async function copy() {
    if (!draft) return;
    try {
      await navigator.clipboard.writeText(draft.text);
      setNotice("Copied.");
    } catch {
      setNotice("Copying didn't work here: select the text and copy it yourself.");
    }
  }

  if (targets.isLoading) return <LoadingState label="Loading what you teach…" rows={2} />;
  if (targets.isError) {
    return <ErrorState title="What you teach didn't load" onRetry={() => void targets.refetch()} />;
  }
  if (list.length === 0) {
    return (
      <EmptyState
        icon={Sparkles}
        title="Nothing to draft for yet"
        description="You can use the assistant once you're assigned to teach a class and subject."
      />
    );
  }

  const toolInfo = ASSISTANT_TOOLS.find((t) => t.value === tool)!;

  return (
    <>
      <section className="workspace-panel" aria-labelledby="assistant-request-title">
        <SectionHeader
          eyebrow="REQUEST"
          title={<span id="assistant-request-title">What do you need?</span>}
        />
        <form onSubmit={submit} noValidate className="ai-settings-form">
          <fieldset className="ai-switches">
            <legend>Draft a…</legend>
            {ASSISTANT_TOOLS.map((t) => (
              <label key={t.value} className="resource-archived-toggle" htmlFor={`tool-${t.value}`}>
                <input
                  id={`tool-${t.value}`}
                  type="radio"
                  name="assistant-tool"
                  checked={tool === t.value}
                  onChange={() => {
                    setTool(t.value);
                    setErrors({});
                  }}
                />
                {t.label}
              </label>
            ))}
            <p className="resource-meta">{toolInfo.hint}</p>
          </fieldset>
          <FormField id="assistant-target" label="Grade and subject" required error={errors.target}>
            <select
              className="native-select"
              value={target}
              onChange={(e) => {
                setTarget(e.currentTarget.value);
                setResourceId("");
              }}
            >
              <option value="">Choose…</option>
              {list.map((t) => (
                <option
                  key={targetKey(t.gradeCode, t.subjectCode)}
                  value={targetKey(t.gradeCode, t.subjectCode)}
                >
                  {t.gradeLabel} {t.subjectName}
                </option>
              ))}
            </select>
          </FormField>
          <FormField
            id="assistant-topic"
            label="Topic"
            hint={
              tool === "feedback"
                ? "Optional: what the task was about."
                : "For example: photosynthesis. Needed unless you choose notes."
            }
            error={errors.topic}
          >
            <Input
              value={topic}
              maxLength={200}
              onChange={(e) => setTopic(e.currentTarget.value)}
            />
          </FormField>
          {tool === "lesson_plan" ? (
            <FormField
              id="assistant-minutes"
              label="Lesson length (minutes)"
              error={errors.minutes}
            >
              <Input
                inputMode="numeric"
                maxLength={3}
                value={minutes}
                onChange={(e) => setMinutes(e.currentTarget.value)}
              />
            </FormField>
          ) : null}
          {tool !== "feedback" ? (
            <FormField
              id="assistant-source"
              label="Work from notes (optional)"
              hint="Your own resources, or ones with a licence recorded in the library. Their teacher notes and description are sent to the AI service."
            >
              <select
                className="native-select"
                value={resourceId}
                disabled={!split || notes.isLoading}
                onChange={(e) => setResourceId(e.currentTarget.value)}
              >
                <option value="">No notes: use the topic</option>
                {(notes.data ?? []).map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.title}
                    {r.isMine ? " (mine)" : ` (${r.ownerName})`}
                  </option>
                ))}
              </select>
            </FormField>
          ) : (
            <>
              <FormField
                id="assistant-work"
                label="The learner's work"
                required
                hint={`Paste the answer only, up to ${MAX_PASTED_CHARS} characters. Leave out the learner's name and any other personal details: the AI doesn't need them, and the feedback will say "you".`}
                error={errors.work}
              >
                <Textarea
                  rows={8}
                  maxLength={MAX_PASTED_CHARS}
                  value={work}
                  onChange={(e) => setWork(e.currentTarget.value)}
                />
              </FormField>
              <FormField
                id="assistant-criteria"
                label="Criteria or memo (optional)"
                hint="What a good answer includes. The AI won't give a mark: that stays your decision."
                error={errors.criteria}
              >
                <Textarea
                  rows={4}
                  maxLength={2000}
                  value={criteria}
                  onChange={(e) => setCriteria(e.currentTarget.value)}
                />
              </FormField>
            </>
          )}
          {problem ? (
            <p className="form-message form-message--error" role="alert">
              {problem}
            </p>
          ) : null}
          <div className="timetable-form-actions">
            <Button type="submit" disabled={ask.isPending}>
              <Sparkles aria-hidden="true" />
              {ask.isPending ? "Drafting…" : `Draft ${toolInfo.label.toLowerCase()}`}
            </Button>
          </div>
        </form>
      </section>

      {draft ? (
        <section className="workspace-panel" aria-labelledby="assistant-draft-title">
          <SectionHeader
            eyebrow="DRAFT"
            title={<span id="assistant-draft-title">Check and edit before you use it</span>}
          />
          <AiLabel text={draft.label} />
          <FormField
            id="assistant-draft"
            label="Draft"
            hint="This draft is only on this page: leaving it throws it away unless you copy or save it."
          >
            <Textarea
              rows={16}
              value={draft.text}
              onChange={(e) => {
                const text = e.currentTarget.value;
                setDraft((d) => (d ? { ...d, text } : d));
              }}
            />
          </FormField>
          {notice ? (
            <p className="resource-meta" role="status">
              {notice}
            </p>
          ) : null}
          <div className="timetable-form-actions">
            <Button type="button" variant="outline" onClick={() => void copy()}>
              Copy
            </Button>
            {draft.request.tool !== "feedback" ? (
              <Button
                type="button"
                variant="outline"
                disabled={save.isPending || Boolean(draft.savedId) || !draft.text.trim()}
                onClick={() => save.mutate(draft)}
              >
                {draft.savedId ? "Saved" : save.isPending ? "Saving…" : "Save as staff notes"}
              </Button>
            ) : null}
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setDraft(null);
                setNotice(null);
              }}
            >
              Discard
            </Button>
          </div>
        </section>
      ) : null}
    </>
  );
}
