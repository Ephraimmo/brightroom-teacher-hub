import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Megaphone } from "lucide-react";
import { useState, type FormEvent } from "react";

import { FormField } from "@/components/design/form-field";
import { SectionHeader } from "@/components/design/page-header";
import { EmptyState, ErrorState, LoadingState } from "@/components/design/states";
import { StatusPill } from "@/components/design/status-pill";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  EMPTY_NOTICE,
  formatWhen,
  NOTICE_AUDIENCES,
  NOTICE_HOURLY_LIMIT,
  notificationError,
  validateNotice,
  type NoticeErrors,
  type NoticeForm,
  type NoticeScope,
} from "@/domain/notifications";
import type { PlatformRole } from "@/domain/permissions";
import { listSentNotices, sendNotice } from "@/lib/notifications";

const sentKey = (institutionId: string | null) => ["sent-notices", institutionId ?? "platform"];

/**
 * Send a notice to roles, and see the notices already sent. With an
 * institution it's that school's notices; with null, platform notices.
 */
export function NoticesPanel({ institutionId }: { institutionId: string | null }) {
  const scope: NoticeScope = institutionId ? "school" : "platform";
  return (
    <div className="notices-layout">
      <NoticeComposer institutionId={institutionId} scope={scope} />
      <SentNotices institutionId={institutionId} scope={scope} />
    </div>
  );
}

function NoticeComposer({
  institutionId,
  scope,
}: {
  institutionId: string | null;
  scope: NoticeScope;
}) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<NoticeForm>(EMPTY_NOTICE);
  const [errors, setErrors] = useState<NoticeErrors>({});
  const [sent, setSent] = useState<number | null>(null);
  const send = useMutation({
    mutationFn: (f: NoticeForm) => sendNotice(institutionId, f),
    onSuccess: (result) => {
      setSent(result.recipientCount);
      setForm(EMPTY_NOTICE);
      void queryClient.invalidateQueries({ queryKey: sentKey(institutionId) });
    },
    onError: (error) => {
      const { field, message } = notificationError(error);
      if (field) setErrors({ [field]: message });
    },
  });
  const serverError = send.error ? notificationError(send.error) : null;

  const toggleRole = (role: PlatformRole, on: boolean) =>
    setForm((f) => ({ ...f, roles: on ? [...f.roles, role] : f.roles.filter((r) => r !== role) }));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setSent(null);
    const found = validateNotice(form, scope);
    setErrors(found);
    if (Object.keys(found).length === 0) send.mutate(form);
  };

  return (
    <section className="workspace-panel" aria-labelledby="notice-compose-title">
      <SectionHeader
        eyebrow="NEW NOTICE"
        title={<span id="notice-compose-title">Send a notice</span>}
      />
      <p className="form-hint">
        {scope === "school"
          ? "Everyone with the chosen roles at this school gets it in their LearnBridge notifications."
          : "Everyone with the chosen roles at every school gets it in their LearnBridge notifications."}{" "}
        Up to {NOTICE_HOURLY_LIMIT} notices an hour.
      </p>
      <form className="notice-form" onSubmit={submit} noValidate>
        <fieldset
          className="contact-choices"
          aria-describedby={errors.roles ? "notice-roles-error" : undefined}
        >
          <legend>Who should get it</legend>
          {NOTICE_AUDIENCES[scope].map((a) => (
            <label key={a.role}>
              <input
                type="checkbox"
                checked={form.roles.includes(a.role)}
                onChange={(e) => toggleRole(a.role, e.target.checked)}
              />
              {a.label}
            </label>
          ))}
          {errors.roles ? (
            <p id="notice-roles-error" className="form-error">
              {errors.roles}
            </p>
          ) : null}
        </fieldset>
        <FormField id="notice-title" label="Title" error={errors.title} required>
          <Input
            value={form.title}
            maxLength={120}
            onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
          />
        </FormField>
        <FormField id="notice-body" label="Message" error={errors.body} required>
          <Textarea
            rows={4}
            value={form.body}
            maxLength={1000}
            onChange={(e) => setForm((f) => ({ ...f, body: e.target.value }))}
          />
        </FormField>
        <FormField
          id="notice-link"
          label="Link to a page (optional)"
          hint="A page inside LearnBridge, for example /family or /teach/timetable."
          error={errors.link}
        >
          <Input
            value={form.link}
            placeholder="/family"
            onChange={(e) => setForm((f) => ({ ...f, link: e.target.value }))}
          />
        </FormField>
        {serverError && !serverError.field ? (
          <p className="form-message form-message--error" role="alert">
            {serverError.message}
          </p>
        ) : null}
        {sent !== null ? (
          <p className="form-message form-message--success" role="status">
            {sent === 0
              ? "Notice saved, but nobody has those roles yet."
              : `Notice sent to ${sent} ${sent === 1 ? "person" : "people"}.`}
          </p>
        ) : null}
        <Button type="submit" disabled={send.isPending}>
          {send.isPending ? "Sending…" : "Send notice"}
        </Button>
      </form>
    </section>
  );
}

function SentNotices({
  institutionId,
  scope,
}: {
  institutionId: string | null;
  scope: NoticeScope;
}) {
  const notices = useQuery({
    queryKey: sentKey(institutionId),
    retry: false,
    queryFn: () => listSentNotices(institutionId),
  });
  const label = (role: PlatformRole) =>
    NOTICE_AUDIENCES[scope].find((a) => a.role === role)?.label ?? role;

  return (
    <section className="workspace-panel" aria-labelledby="notice-sent-title">
      <SectionHeader eyebrow="HISTORY" title={<span id="notice-sent-title">Sent notices</span>} />
      {notices.isLoading ? (
        <LoadingState label="Loading sent notices…" rows={3} />
      ) : notices.isError || !notices.data ? (
        <ErrorState
          title="Sent notices didn't load"
          description={notificationError(notices.error).message}
          onRetry={() => void notices.refetch()}
        />
      ) : notices.data.length === 0 ? (
        <EmptyState icon={Megaphone} title="No notices sent yet" />
      ) : (
        <ul className="sent-notice-list">
          {notices.data.map((n) => (
            <li key={n.id}>
              <div className="sent-notice-head">
                <strong>{n.title}</strong>
                <small>{formatWhen(n.sentAt)}</small>
              </div>
              <p>{n.body}</p>
              <div className="sent-notice-meta">
                {n.audienceRoles.map((r) => (
                  <StatusPill key={r} tone="info">
                    {label(r)}
                  </StatusPill>
                ))}
                <span>
                  Read by {n.readCount} of {n.recipientCount}
                </span>
                {n.sentByEmail ? <span>Sent by {n.sentByEmail}</span> : null}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
