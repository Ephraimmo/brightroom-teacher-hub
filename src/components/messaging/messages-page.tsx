import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Flag, MessageSquare, Megaphone } from "lucide-react";
import { useState, type FormEvent } from "react";

import { useAuth } from "@/components/auth/auth-provider";
import { AppShell } from "@/components/app-shell/app-shell";
import { FormField } from "@/components/design/form-field";
import { SectionHeader } from "@/components/design/page-header";
import { EmptyState, ErrorState, LoadingState } from "@/components/design/states";
import { StatusPill } from "@/components/design/status-pill";
import { TeacherWorkspace } from "@/components/teacher/teacher-workspace";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  ANNOUNCEMENT_MESSAGES,
  AUDIENCES,
  EMPTY_ANNOUNCEMENT,
  messagingError,
  MESSAGE_MAX,
  validateAnnouncement,
  validateMessage,
  type AnnouncementErrors,
  type AnnouncementForm,
} from "@/domain/messaging";
import { formatWhen } from "@/domain/notifications";
import {
  listMessageContacts,
  listMessages,
  listMyAnnouncements,
  listMyConversations,
  markConversationRead,
  postAnnouncement,
  removeAnnouncement,
  reportMessage,
  sendMessage,
  startConversation,
  type ClassAnnouncement,
  type Conversation,
  type Message,
  type MessageContact,
} from "@/lib/messaging";
import { myTeaching } from "@/lib/teaching";

export type MessagesAudience = "teacher" | "learner" | "parent";

const COPY: Record<MessagesAudience, { eyebrow: string; description: string }> = {
  teacher: {
    eyebrow: "TEACHING",
    description:
      "Post announcements to your classes and talk to parents about the learners you teach. The school can read reported messages.",
  },
  learner: {
    eyebrow: "MY LEARNING",
    description:
      "Announcements from your teachers, and messages with them if your school allows it. Keep messages about schoolwork.",
  },
  parent: {
    eyebrow: "MY FAMILY",
    description:
      "Announcements for your children's classes, and messages with their teachers. You can report a message to the school.",
  },
};

/** Messages and class announcements for teachers, learners and parents (P7-05). */
export function MessagesPage({ audience }: { audience: MessagesAudience }) {
  const body = (
    <>
      <AnnouncementsPanel audience={audience} />
      <ConversationsPanel audience={audience} />
    </>
  );
  if (audience === "teacher") {
    return (
      <TeacherWorkspace title="Messages" description={COPY.teacher.description} sample={false}>
        {body}
      </TeacherWorkspace>
    );
  }
  return (
    <AppShell
      role={audience}
      eyebrow={COPY[audience].eyebrow}
      title="Messages"
      description={COPY[audience].description}
    >
      {body}
    </AppShell>
  );
}

const useUserKey = () => useAuth().user?.id ?? "signed-out";

// ---------------------------------------------------------------------------
// Announcements

function AnnouncementsPanel({ audience }: { audience: MessagesAudience }) {
  const key = ["announcements", useUserKey()];
  const list = useQuery({ queryKey: key, retry: false, queryFn: listMyAnnouncements });
  const queryClient = useQueryClient();
  const remove = useMutation({
    mutationFn: (a: ClassAnnouncement) => removeAnnouncement(a.id, "Removed by the author"),
    onSettled: () => queryClient.invalidateQueries({ queryKey: key }),
  });

  return (
    <section className="workspace-panel" aria-labelledby="announcements-title">
      <SectionHeader
        eyebrow="CLASSES"
        title={<span id="announcements-title">Class announcements</span>}
      />
      {audience === "teacher" ? (
        <AnnouncementComposer onPosted={() => queryClient.invalidateQueries({ queryKey: key })} />
      ) : null}
      {list.isLoading ? (
        <LoadingState label="Loading announcements…" rows={2} />
      ) : list.isError ? (
        <ErrorState
          title="Announcements didn't load"
          description={messagingError(list.error)}
          onRetry={() => void list.refetch()}
        />
      ) : (list.data ?? []).length === 0 ? (
        <EmptyState
          icon={Megaphone}
          title="No announcements"
          description="Announcements from the last 90 days appear here."
        />
      ) : (
        <ul className="message-announcements" aria-label="Announcements">
          {list.data!.map((a) => (
            <li key={a.id}>
              <div className="sent-notice-head">
                <strong>{a.title}</strong>
                <small>{formatWhen(a.createdAt)}</small>
              </div>
              <p>{a.body}</p>
              <div className="sent-notice-meta">
                <StatusPill tone="info">{a.className}</StatusPill>
                <span>
                  {a.authorName} · {a.institutionName}
                </span>
                {a.mine ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={remove.isPending}
                    onClick={() => remove.mutate(a)}
                    aria-label={`Remove ${a.title}`}
                  >
                    Remove
                  </Button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
      {remove.error ? (
        <p className="form-message form-message--error" role="alert">
          {messagingError(remove.error)}
        </p>
      ) : null}
    </section>
  );
}

function AnnouncementComposer({ onPosted }: { onPosted: () => void }) {
  const teaching = useQuery({
    queryKey: ["my-teaching-classes"],
    retry: false,
    queryFn: myTeaching,
  });
  const [form, setForm] = useState<AnnouncementForm>(EMPTY_ANNOUNCEMENT);
  const [errors, setErrors] = useState<AnnouncementErrors>({});
  const [sent, setSent] = useState<number | null>(null);
  const post = useMutation({
    mutationFn: postAnnouncement,
    onSuccess: (count) => {
      setSent(count);
      setForm({ ...EMPTY_ANNOUNCEMENT, classId: form.classId });
      onPosted();
    },
  });
  const classes = [
    ...new Map((teaching.data ?? []).map((t) => [t.classId, t.className])).entries(),
  ];

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setSent(null);
    const found = validateAnnouncement(form);
    setErrors(found);
    if (Object.keys(found).length === 0) post.mutate(form);
  };

  if (teaching.isSuccess && classes.length === 0) {
    return <p className="form-hint">You can post announcements once you're assigned to a class.</p>;
  }
  return (
    <form className="notice-form" onSubmit={submit} noValidate aria-label="New announcement">
      <div className="timetable-form-grid">
        <FormField id="ann-class" label="Class" error={errors.classId} required>
          <select
            value={form.classId}
            onChange={(e) => setForm({ ...form, classId: e.target.value })}
          >
            <option value="">Choose…</option>
            {classes.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </FormField>
        <FormField id="ann-audience" label="Who sees it" error={errors.audience} required>
          <select
            value={form.audience}
            onChange={(e) =>
              setForm({ ...form, audience: e.target.value as AnnouncementForm["audience"] })
            }
          >
            {AUDIENCES.map((a) => (
              <option key={a.code} value={a.code}>
                {a.label}
              </option>
            ))}
          </select>
        </FormField>
      </div>
      <FormField id="ann-title" label="Title" error={errors.title} required>
        <Input
          value={form.title}
          maxLength={120}
          onChange={(e) => setForm({ ...form, title: e.target.value })}
        />
      </FormField>
      <FormField
        id="ann-body"
        label="Message"
        error={errors.body}
        hint={ANNOUNCEMENT_MESSAGES.body}
        required
      >
        <Textarea
          rows={3}
          value={form.body}
          maxLength={MESSAGE_MAX}
          onChange={(e) => setForm({ ...form, body: e.target.value })}
        />
      </FormField>
      {post.error ? (
        <p className="form-message form-message--error" role="alert">
          {messagingError(post.error)}
        </p>
      ) : null}
      {sent !== null ? (
        <p className="form-message form-message--success" role="status">
          Announcement posted
          {sent > 0 ? ` and sent to ${sent} ${sent === 1 ? "person" : "people"}` : ""}.
        </p>
      ) : null}
      <Button type="submit" disabled={post.isPending}>
        {post.isPending ? "Posting…" : "Post announcement"}
      </Button>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Conversations

function ConversationsPanel({ audience }: { audience: MessagesAudience }) {
  const userKey = useUserKey();
  const key = ["conversations", userKey];
  const queryClient = useQueryClient();
  const list = useQuery({
    queryKey: key,
    retry: false,
    refetchInterval: 30_000,
    queryFn: listMyConversations,
  });
  const [openId, setOpenId] = useState<string | null>(null);
  const open = (list.data ?? []).find((c) => c.id === openId) ?? null;

  return (
    <section className="workspace-panel" aria-labelledby="conversations-title">
      <SectionHeader
        eyebrow="CONVERSATIONS"
        title={<span id="conversations-title">Messages</span>}
      />
      <NewConversation
        audience={audience}
        onStarted={(id) => {
          void queryClient.invalidateQueries({ queryKey: key });
          setOpenId(id);
        }}
      />
      {list.isLoading ? (
        <LoadingState label="Loading messages…" rows={3} />
      ) : list.isError ? (
        <ErrorState
          title="Messages didn't load"
          description={messagingError(list.error)}
          onRetry={() => void list.refetch()}
        />
      ) : (list.data ?? []).length === 0 ? (
        <EmptyState
          icon={MessageSquare}
          title="No conversations yet"
          description="Start one with the form above when your school allows messages."
        />
      ) : (
        <div className="message-layout">
          <ul className="conversation-list" aria-label="Conversations">
            {list.data!.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  className={c.id === openId ? "is-open" : undefined}
                  aria-label={`Open conversation with ${c.withName} about ${c.learnerName}`}
                  onClick={() => setOpenId(c.id)}
                >
                  <strong>
                    {c.withName}
                    {c.unreadCount > 0 ? (
                      <span className="notification-badge-inline">{c.unreadCount}</span>
                    ) : null}
                  </strong>
                  <small>About {c.learnerName}</small>
                  {c.lastMessage ? <small>{c.lastMessage}</small> : null}
                </button>
              </li>
            ))}
          </ul>
          {open ? (
            <Thread
              key={open.id}
              conversation={open}
              onChanged={() => queryClient.invalidateQueries({ queryKey: key })}
            />
          ) : (
            <p className="timetable-none">Choose a conversation.</p>
          )}
        </div>
      )}
    </section>
  );
}

function NewConversation({
  audience,
  onStarted,
}: {
  audience: MessagesAudience;
  onStarted: (id: string) => void;
}) {
  const contacts = useQuery({
    queryKey: ["message-contacts", useUserKey()],
    retry: false,
    queryFn: listMessageContacts,
  });
  const [pick, setPick] = useState("");
  const start = useMutation({ mutationFn: startConversation, onSuccess: onStarted });
  const options = contacts.data ?? [];
  const label = (c: MessageContact) =>
    audience === "teacher"
      ? `${c.otherName} (${c.kind === "learner" ? "learner" : "parent"}) about ${c.learnerName}`
      : `${c.teacherName} about ${c.learnerName}`;
  if (contacts.isSuccess && options.length === 0) return null;
  return (
    <div className="new-conversation">
      <label htmlFor="new-conversation-pick">Start a conversation</label>
      <select id="new-conversation-pick" value={pick} onChange={(e) => setPick(e.target.value)}>
        <option value="">Choose someone…</option>
        {options.map((c, i) => (
          <option key={i} value={String(i)}>
            {label(c)}
          </option>
        ))}
      </select>
      <Button
        type="button"
        disabled={pick === "" || start.isPending}
        onClick={() => options[Number(pick)] && start.mutate(options[Number(pick)]!)}
      >
        Start
      </Button>
      {start.error ? (
        <p className="form-error" role="alert">
          {messagingError(start.error)}
        </p>
      ) : null}
    </div>
  );
}

function Thread({
  conversation: c,
  onChanged,
}: {
  conversation: Conversation;
  onChanged: () => void;
}) {
  const key = ["messages", c.id];
  const queryClient = useQueryClient();
  const thread = useQuery({
    queryKey: key,
    retry: false,
    refetchInterval: 15_000,
    queryFn: async () => {
      const messages = await listMessages(c.id);
      if (c.unreadCount > 0) {
        await markConversationRead(c.id);
        onChanged();
      }
      return messages;
    },
  });
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const send = useMutation({
    mutationFn: () => sendMessage(c.id, text),
    onSuccess: () => {
      setText("");
      void queryClient.invalidateQueries({ queryKey: key });
      onChanged();
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const error = validateMessage(text, c.kind);
    setProblem(error);
    if (!error) send.mutate();
  };

  return (
    <div className="thread" role="region" aria-label={`Conversation with ${c.withName}`}>
      <h3>
        {c.withName} <small>about {c.learnerName}</small>
      </h3>
      {thread.isLoading ? (
        <LoadingState label="Loading messages…" rows={2} />
      ) : thread.isError ? (
        <ErrorState
          title="Messages didn't load"
          description={messagingError(thread.error)}
          onRetry={() => void thread.refetch()}
        />
      ) : (
        <ul className="thread-messages" aria-label="Messages">
          {(thread.data ?? []).map((m) => (
            <MessageBubble key={m.id} message={m} />
          ))}
        </ul>
      )}
      {c.canSend ? (
        <form onSubmit={submit} noValidate className="thread-compose">
          <label htmlFor={`reply-${c.id}`} className="sr-only">
            Your message
          </label>
          <Textarea
            id={`reply-${c.id}`}
            rows={2}
            value={text}
            maxLength={MESSAGE_MAX}
            onChange={(e) => setText(e.target.value)}
          />
          {problem || send.error ? (
            <p className="form-error" role="alert">
              {problem ?? messagingError(send.error)}
            </p>
          ) : null}
          <Button type="submit" disabled={send.isPending}>
            Send
          </Button>
        </form>
      ) : (
        <p className="form-hint">
          You can't send new messages here: the teacher no longer teaches this learner, or the
          school has switched these messages off. You can still read the history.
        </p>
      )}
    </div>
  );
}

function MessageBubble({ message: m }: { message: Message }) {
  const [reporting, setReporting] = useState(false);
  const [reason, setReason] = useState("");
  const report = useMutation({
    mutationFn: () => reportMessage(m.id, reason),
    onSuccess: () => setReporting(false),
  });
  return (
    <li className={`bubble${m.mine ? " is-mine" : ""}${m.hidden ? " is-hidden" : ""}`}>
      <small>
        {m.senderName} · {formatWhen(m.createdAt)}
      </small>
      <p>{m.hidden && m.body === null ? "This message was removed by the school." : m.body}</p>
      {!m.mine && !m.hidden ? (
        reporting ? (
          <form
            className="lesson-cancel-form"
            onSubmit={(e) => {
              e.preventDefault();
              report.mutate();
            }}
          >
            <label htmlFor={`report-${m.id}`}>Why are you reporting it?</label>
            <Input
              id={`report-${m.id}`}
              value={reason}
              maxLength={500}
              onChange={(e) => setReason(e.target.value)}
            />
            {report.error ? (
              <p className="form-error" role="alert">
                {messagingError(report.error)}
              </p>
            ) : null}
            <div>
              <Button type="submit" size="sm" disabled={report.isPending}>
                Send report
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setReporting(false)}>
                Cancel
              </Button>
            </div>
          </form>
        ) : report.isSuccess ? (
          <small>Reported. The school's admins will review it.</small>
        ) : (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => setReporting(true)}
            aria-label={`Report message from ${m.senderName}`}
          >
            <Flag aria-hidden="true" /> Report
          </Button>
        )
      ) : null}
    </li>
  );
}
