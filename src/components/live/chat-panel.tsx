import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MessageCircleQuestion, MessagesSquare } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";

import { StatusPill } from "@/components/design/status-pill";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  CHAT_MAX,
  chatError,
  openQuestions,
  validateChat,
  type ChatMessage,
} from "@/domain/live-chat";
import { formatWhen } from "@/domain/notifications";
import { answerQuestion, getChat, hideChat, sendChat, setChatEnabled } from "@/lib/live-chat";

/**
 * Chat and questions for one live lesson (P6-08). Learners chat with the room and
 * send questions; the teacher answers questions in writing, hides messages and
 * can switch learner chat off. Refreshes at once when anyone in the room says
 * something changed (`refreshKey`) and every few seconds anyway.
 */
export function ChatPanel({
  lessonId,
  host,
  refreshKey,
  onChanged,
}: {
  lessonId: string;
  host: boolean;
  refreshKey: number;
  onChanged: () => void;
}) {
  const queryClient = useQueryClient();
  const key = ["live-chat", lessonId];
  const chat = useQuery({
    queryKey: [...key, refreshKey],
    retry: false,
    refetchInterval: 4_000,
    queryFn: () => getChat(lessonId),
  });
  const [tab, setTab] = useState<"chat" | "questions">("chat");
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const done = () => {
    void queryClient.invalidateQueries({ queryKey: key });
    onChanged();
  };
  const send = useMutation({
    mutationFn: (kind: "chat" | "question") => sendChat(lessonId, kind, text),
    onSuccess: () => {
      setText("");
      done();
    },
  });
  const toggle = useMutation({
    mutationFn: (on: boolean) => setChatEnabled(lessonId, on),
    onSuccess: done,
  });
  const messages = chat.data?.messages ?? [];
  const chatEnabled = chat.data?.chatEnabled ?? true;
  const questions = messages.filter((m) => m.kind === "question");
  const open = openQuestions(messages);
  const list =
    tab === "chat" ? messages.filter((m) => m.kind === "chat" || tab !== "chat") : questions;
  const end = useRef<HTMLLIElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView?.({ block: "nearest" });
  }, [list.length]);

  const submit = (kind: "chat" | "question") => (e: FormEvent) => {
    e.preventDefault();
    const error = validateChat(text, host);
    setProblem(error);
    if (!error) send.mutate(kind);
  };
  const canChat = host || chatEnabled;

  return (
    <div className="chat-panel" role="region" aria-label="Chat and questions">
      <div className="sent-notice-head">
        <div className="segmented-control" role="group" aria-label="Show">
          <Button
            type="button"
            size="sm"
            variant={tab === "chat" ? "default" : "ghost"}
            aria-pressed={tab === "chat"}
            onClick={() => setTab("chat")}
          >
            <MessagesSquare aria-hidden="true" /> Chat
          </Button>
          <Button
            type="button"
            size="sm"
            variant={tab === "questions" ? "default" : "ghost"}
            aria-pressed={tab === "questions"}
            onClick={() => setTab("questions")}
          >
            <MessageCircleQuestion aria-hidden="true" /> Questions
            {open.length > 0 ? ` (${open.length})` : ""}
          </Button>
        </div>
        {host ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={toggle.isPending}
            onClick={() => toggle.mutate(!chatEnabled)}
          >
            {chatEnabled ? "Switch learner chat off" : "Switch learner chat on"}
          </Button>
        ) : null}
      </div>
      {!chatEnabled ? (
        <p className="form-hint">
          {host
            ? "Learner chat is off. Questions are still open."
            : "Your teacher has switched chat off. You can still send a question."}
        </p>
      ) : null}

      <ul className="chat-list" aria-label={tab === "chat" ? "Chat messages" : "Questions"}>
        {list.length === 0 ? (
          <li className="form-hint">{tab === "chat" ? "No messages yet." : "No questions yet."}</li>
        ) : null}
        {list.map((m) => (
          <ChatRow key={m.id} message={m} host={host} lessonId={lessonId} onChanged={done} />
        ))}
        <li ref={end} aria-hidden="true" />
      </ul>

      {canChat || tab === "questions" ? (
        <form
          className="thread-compose"
          onSubmit={submit(tab === "questions" && !host ? "question" : "chat")}
          noValidate
        >
          <label htmlFor={`chat-${lessonId}`} className="sr-only">
            {tab === "questions" ? "Your question" : "Your message"}
          </label>
          <Input
            id={`chat-${lessonId}`}
            value={text}
            maxLength={CHAT_MAX}
            placeholder={
              tab === "questions" && !host ? "Ask your teacher a question" : "Write a message"
            }
            onChange={(e) => setText(e.target.value)}
          />
          {problem || send.error ? (
            <p className="form-error" role="alert">
              {problem ?? chatError(send.error)}
            </p>
          ) : null}
          <div>
            <Button type="submit" size="sm" disabled={send.isPending}>
              {tab === "questions" && !host ? "Send question" : "Send"}
            </Button>
            {!host && tab === "chat" && canChat ? (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={send.isPending}
                onClick={submit("question")}
              >
                Send as a question
              </Button>
            ) : null}
          </div>
        </form>
      ) : null}
    </div>
  );
}

function ChatRow({
  message: m,
  host,
  lessonId,
  onChanged,
}: {
  message: ChatMessage;
  host: boolean;
  lessonId: string;
  onChanged: () => void;
}) {
  const [mode, setMode] = useState<"answer" | "hide" | null>(null);
  const [value, setValue] = useState("");
  const act = useMutation({
    mutationFn: () =>
      mode === "answer" ? answerQuestion(lessonId, m.id, value) : hideChat(lessonId, m.id, value),
    onSuccess: () => {
      setMode(null);
      setValue("");
      onChanged();
    },
  });
  return (
    <li className={`chat-row${m.mine ? " is-mine" : ""}${m.hidden ? " is-hidden" : ""}`}>
      <small>
        {m.senderName}
        {m.senderIsHost ? " (teacher)" : ""} · {formatWhen(m.createdAt)}
        {m.kind === "question" ? " · question" : ""}
      </small>
      <p>{m.hidden && m.body === null ? "A teacher hid this message." : m.body}</p>
      {m.hidden && host ? <StatusPill tone="warning">Hidden from learners</StatusPill> : null}
      {m.answer ? (
        <p className="chat-answer">
          <strong>{m.answeredByName ?? "Teacher"}:</strong> {m.answer}
        </p>
      ) : m.kind === "question" && !m.hidden ? (
        <small>Waiting for an answer</small>
      ) : null}
      {host && mode === null && !m.hidden ? (
        <div className="timetable-slot-actions">
          {m.kind === "question" ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setMode("answer")}
              aria-label={`${m.answer ? "Change the answer to" : "Answer"} ${m.senderName}'s question`}
            >
              {m.answer ? "Change answer" : "Answer"}
            </Button>
          ) : null}
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => setMode("hide")}
            aria-label={`Hide the message from ${m.senderName}`}
          >
            Hide
          </Button>
        </div>
      ) : null}
      {mode ? (
        <form
          className="lesson-cancel-form"
          onSubmit={(e) => {
            e.preventDefault();
            act.mutate();
          }}
        >
          <label htmlFor={`act-${m.id}`}>
            {mode === "answer" ? "Your answer" : "Why are you hiding it?"}
          </label>
          <Input id={`act-${m.id}`} value={value} onChange={(e) => setValue(e.target.value)} />
          {act.error ? (
            <p className="form-error" role="alert">
              {chatError(act.error)}
            </p>
          ) : null}
          <div>
            <Button type="submit" size="sm" disabled={act.isPending}>
              {mode === "answer" ? "Send answer" : "Hide message"}
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setMode(null)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : null}
    </li>
  );
}
