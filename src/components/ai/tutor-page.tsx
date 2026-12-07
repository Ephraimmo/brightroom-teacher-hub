import { useMutation, useQuery } from "@tanstack/react-query";
import { Send, Sparkles } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";

import { AppShell } from "@/components/app-shell/app-shell";
import { SectionHeader } from "@/components/design/page-header";
import { EmptyState, ErrorState, LoadingState } from "@/components/design/states";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  aiUnavailableText,
  MAX_MESSAGE_CHARS,
  type AiMessage,
  type TutorMode,
} from "@/domain/ai-safety";
import { askAi, getMyAiAccess } from "@/lib/ai";
import { mySubjects, type MySubject } from "@/lib/subjects";

import { AiLabel } from "./ai-label";

interface Turn extends AiMessage {
  /** The label under an AI answer. */
  label?: string;
}

const MODES: { id: TutorMode; label: string; hint: string }[] = [
  { id: "explain", label: "Explain it", hint: "Ask about something you're learning." },
  { id: "practice", label: "Practise", hint: "Get practice questions one at a time." },
];

/**
 * The learner AI tutor (P10-02): guided explanations and practice for one of
 * the learner's own subjects, pitched at their grade. The conversation stays
 * in this tab only: it isn't saved anywhere.
 */
export function TutorPage() {
  const subjects = useQuery({ queryKey: ["my-subjects"], queryFn: mySubjects, retry: false });
  const [subjectKey, setSubjectKey] = useState<string | null>(null);
  const list = subjects.data ?? [];
  const subject =
    list.find((s) => `${s.institutionId}|${s.code}` === subjectKey) ?? list[0] ?? null;

  return (
    <AppShell
      role="learner"
      eyebrow="MY LEARNING"
      title="AI tutor"
      description="Explanations and practice for your subjects, written for your grade. Answers come from AI and can be wrong: check with your teacher when you're unsure."
    >
      {subjects.isLoading ? (
        <LoadingState label="Loading your subjects…" rows={2} />
      ) : subjects.isError ? (
        <ErrorState title="Your subjects didn't load" onRetry={() => void subjects.refetch()} />
      ) : !subject ? (
        <EmptyState
          icon={Sparkles}
          title="No subjects yet"
          description="The AI tutor helps with your own subjects. They appear once your school has added them."
        />
      ) : (
        <>
          <section className="workspace-panel" aria-labelledby="tutor-subject-title">
            <SectionHeader
              eyebrow="SUBJECT"
              title={<span id="tutor-subject-title">What are you working on?</span>}
            />
            <div className="resource-actions" role="group" aria-label="Subject">
              {list.map((s) => {
                const key = `${s.institutionId}|${s.code}`;
                const on = s === subject;
                return (
                  <Button
                    key={key}
                    size="sm"
                    variant={on ? "secondary" : "outline"}
                    aria-pressed={on}
                    onClick={() => setSubjectKey(key)}
                  >
                    {s.name}
                  </Button>
                );
              })}
            </div>
          </section>
          <Conversation key={`${subject.institutionId}|${subject.code}`} subject={subject} />
        </>
      )}
    </AppShell>
  );
}

function Conversation({ subject }: { subject: MySubject }) {
  const [mode, setMode] = useState<TutorMode>("explain");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const endRef = useRef<HTMLLIElement | null>(null);
  const access = useQuery({
    queryKey: ["ai-access", "tutor", subject.institutionId, subject.code],
    queryFn: () => getMyAiAccess("tutor", subject.institutionId, "learner", subject.code),
    retry: false,
  });
  const ask = useMutation({
    mutationFn: (messages: AiMessage[]) =>
      askAi({
        feature: "tutor",
        audience: "learner",
        institutionId: subject.institutionId,
        subject: subject.name,
        subjectCode: subject.code,
        mode,
        messages,
      }),
    onSuccess: (result) => {
      if (result.ok) {
        setTurns((t) => [...t, { role: "assistant", content: result.text, label: result.label }]);
      } else {
        setProblem(aiUnavailableText(result.reason));
      }
      void access.refetch();
    },
    onError: () => setProblem(aiUnavailableText("unavailable")),
  });

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "nearest" });
  }, [turns.length]);

  function changeMode(next: TutorMode) {
    setMode(next);
    setTurns([]);
    setProblem(null);
  }

  function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = draft.trim();
    if (!text || ask.isPending) return;
    if (text.length > MAX_MESSAGE_CHARS) {
      setProblem(aiUnavailableText("too_long"));
      return;
    }
    const next: Turn[] = [...turns, { role: "user", content: text }];
    setTurns(next);
    setDraft("");
    setProblem(null);
    ask.mutate(next.map(({ role, content }) => ({ role, content })));
  }

  const a = access.data;
  const blocked = a ? !a.allowed : false;
  const left = a && a.monthLimit > 0 ? Math.max(a.monthLimit - a.monthUsed, 0) : null;

  return (
    <section className="workspace-panel tutor-panel" aria-labelledby="tutor-title">
      <SectionHeader
        eyebrow={subject.institutionName.toUpperCase()}
        title={<span id="tutor-title">{subject.name}</span>}
      />
      <div className="resource-actions" role="group" aria-label="How should the tutor help?">
        {MODES.map((m) => (
          <Button
            key={m.id}
            size="sm"
            variant={mode === m.id ? "secondary" : "ghost"}
            aria-pressed={mode === m.id}
            onClick={() => changeMode(m.id)}
          >
            {m.label}
          </Button>
        ))}
        <span className="resource-meta">{MODES.find((m) => m.id === mode)?.hint}</span>
      </div>
      {access.isLoading ? (
        <LoadingState label="Checking the tutor is available…" rows={1} />
      ) : blocked ? (
        <p className="people-note" role="status">
          {aiUnavailableText(a?.reason)}
        </p>
      ) : null}
      <p className="form-hint">
        Don't share personal details like your phone number or address. Your conversation isn't
        saved: it's gone when you close this page.
      </p>
      {turns.length > 0 ? (
        <ol className="tutor-turns" aria-label="Conversation" aria-live="polite">
          {turns.map((t, i) => (
            <li
              key={i}
              className={t.role === "user" ? "tutor-turn tutor-turn--me" : "tutor-turn"}
              ref={i === turns.length - 1 ? endRef : undefined}
            >
              <span className="sr-only">{t.role === "user" ? "You:" : "AI tutor:"}</span>
              <p className="tutor-text">{t.content}</p>
              {t.label ? <AiLabel text={t.label} /> : null}
            </li>
          ))}
          {ask.isPending ? (
            <li className="tutor-turn" role="status">
              <p className="tutor-text">Thinking…</p>
            </li>
          ) : null}
        </ol>
      ) : null}
      {problem ? (
        <p className="form-message form-message--error" role="alert">
          {problem}
        </p>
      ) : null}
      <form onSubmit={send} className="tutor-form">
        <label htmlFor="tutor-input" className="sr-only">
          Your message
        </label>
        <Textarea
          id="tutor-input"
          rows={3}
          value={draft}
          disabled={blocked}
          maxLength={MAX_MESSAGE_CHARS}
          placeholder={
            mode === "practice"
              ? "For example: give me a question on equations"
              : "For example: how do I find the area of a triangle?"
          }
          onChange={(e) => setDraft(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }
          }}
        />
        <div className="resource-actions">
          <Button type="submit" disabled={blocked || ask.isPending || !draft.trim()}>
            <Send aria-hidden="true" /> {ask.isPending ? "Sending…" : "Send"}
          </Button>
          {left !== null ? (
            <span className="resource-meta">{left} AI questions left this month</span>
          ) : null}
          {turns.length > 0 ? (
            <Button type="button" variant="ghost" onClick={() => changeMode(mode)}>
              Start again
            </Button>
          ) : null}
        </div>
      </form>
    </section>
  );
}
