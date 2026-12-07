import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { SectionHeader } from "@/components/design/page-header";
import { ErrorState, LoadingState } from "@/components/design/states";
import { useAuth } from "@/components/auth/auth-provider";
import {
  CHANNELS,
  notificationError,
  type NotificationCategory,
  type NotificationChannel,
} from "@/domain/notifications";
import { notificationsKey } from "@/hooks/use-notifications";
import {
  myNotificationPreferences,
  setNotificationPreference,
  type PreferenceRow,
} from "@/lib/notifications";
import { loadMyProfile } from "@/lib/profile-service";

/** Which kinds of notification arrive where: one row per kind, one column per channel. */
export function NotificationSettings() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const key = [...notificationsKey(user?.id), "preferences"];
  const prefs = useQuery({
    queryKey: key,
    enabled: Boolean(user),
    retry: false,
    queryFn: myNotificationPreferences,
  });
  // Same cache entry as My profile.
  const profile = useQuery({
    queryKey: ["my-profile", user?.id ?? ""],
    enabled: Boolean(user),
    retry: false,
    queryFn: () => loadMyProfile(user!.id),
  });
  const save = useMutation({
    mutationFn: (v: {
      category: NotificationCategory;
      channel: NotificationChannel;
      enabled: boolean;
    }) => setNotificationPreference(v.category, v.channel, v.enabled),
    onSettled: () => queryClient.invalidateQueries({ queryKey: key }),
  });

  if (prefs.isLoading) return <LoadingState label="Loading notification settings…" rows={4} />;
  if (prefs.isError || !prefs.data) {
    return (
      <ErrorState
        title="Notification settings didn't load"
        description={notificationError(prefs.error).message}
        onRetry={() => void prefs.refetch()}
      />
    );
  }

  const rows = new Map<NotificationCategory, PreferenceRow[]>();
  for (const r of prefs.data) rows.set(r.category, [...(rows.get(r.category) ?? []), r]);
  const contact = profile.data;
  const contactOff: Partial<Record<NotificationChannel, boolean>> = contact
    ? {
        email: !contact.contactEmail,
        sms: !contact.contactSms || !contact.phone,
        whatsapp: !contact.contactWhatsapp || !contact.phone,
      }
    : {};

  return (
    <section
      className="workspace-panel notification-settings"
      aria-labelledby="notification-settings-title"
    >
      <SectionHeader
        eyebrow="SETTINGS"
        title={<span id="notification-settings-title">How you're notified</span>}
      />
      <p className="form-hint">
        LearnBridge doesn't send email, SMS or WhatsApp messages yet. Your choices are saved now and
        apply once sending is switched on.
      </p>
      {save.isError ? (
        <p className="form-message form-message--error" role="alert">
          {notificationError(save.error).message}
        </p>
      ) : null}
      <div className="notification-settings-table-wrap">
        <table className="notification-settings-table">
          <thead>
            <tr>
              <th scope="col">Kind</th>
              {CHANNELS.map((c) => (
                <th scope="col" key={c.code}>
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {[...rows.entries()].map(([category, cells]) => {
              const first = cells[0]!;
              return (
                <tr key={category}>
                  <th scope="row">
                    <strong>{first.label}</strong>
                    <small>{first.description}</small>
                  </th>
                  {CHANNELS.map((c) => {
                    const cell = cells.find((x) => x.channel === c.code);
                    const locked = first.mandatory && c.code === "in_app";
                    return (
                      <td key={c.code}>
                        <input
                          type="checkbox"
                          aria-label={`${first.label}: ${c.label}`}
                          checked={cell?.enabled ?? false}
                          disabled={locked || save.isPending}
                          onChange={(e) =>
                            save.mutate({ category, channel: c.code, enabled: e.target.checked })
                          }
                        />
                        {locked ? <small>Always on</small> : null}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {Object.values(contactOff).some(Boolean) ? (
        <p className="form-hint" data-testid="contact-off-note">
          Not switched on in your contact choices:{" "}
          {[
            contactOff.email ? "email" : null,
            contactOff.sms ? "SMS" : null,
            contactOff.whatsapp ? "WhatsApp" : null,
          ]
            .filter(Boolean)
            .join(", ")}
          . Nothing is sent that way, even if ticked here. SMS and WhatsApp also need a mobile
          number. Change this on <Link to="/account">My profile</Link>.
        </p>
      ) : null}
    </section>
  );
}
