/**
 * In-app notifications (tracker P4-07). The database applies the same rules
 * (db/pending/P4-07-notifications.sql); demo mode uses these functions directly.
 */
import type { PlatformRole } from "./permissions";

export type NotificationCategory =
  
  | "account"
  | "school"
  | "family"
  | "learning"
  | "announcements"
  | "messages"
  | "summaries";
export type NotificationChannel = "in_app" | "email" | "sms" | "whatsapp";
export type DeliveryStatus = "delivered" | "queued" | "sent" | "failed" | "skipped";
export type SkipReason = "preference_off" | "contact_off" | "account_inactive";

export interface CategoryInfo {
  code: NotificationCategory;
  label: string;
  description: string;
  /** Always shown in the app; can still be kept out of email and SMS. */
  mandatory: boolean;
  defaultEmail: boolean;
}

/** Same rows, in the same order, as public.notification_categories. */
export const NOTIFICATION_CATEGORIES: readonly CategoryInfo[] = [
  {
    code: "account",
    label: "Your account",
    description: "Roles, sign-in security and account changes.",
    mandatory: true,
    defaultEmail: true,
  },
  {
    code: "school",
    label: "School and staff",
    description: "Invitations to join a school and changes to your staff role.",
    mandatory: false,
    defaultEmail: true,
  },
  {
    code: "family",
    label: "My children",
    description: "Children linked to your account and parent records to confirm.",
    mandatory: false,
    defaultEmail: true,
  },
  {
    code: "learning",
    label: "Classes and learning",
    description: "Class placements, and later homework, lessons and results.",
    mandatory: false,
    defaultEmail: false,
  },
  {
    code: "announcements",
    label: "Notices",
    description: "Notices from your school or from LearnBridge.",
    mandatory: false,
    defaultEmail: true,
  },
  // Added by P7-05 (messaging).
  {
    code: "messages",
    label: "Messages",
    description: "Messages from teachers, parents and learners.",
    mandatory: false,
    defaultEmail: true,
  },
  // Added by P9-09 (parent academic summaries and alerts).
  {
    code: "summaries",
    label: "Weekly summaries and alerts",
    description: "Each child's week at school, missed homework and low marks.",
    mandatory: false,
    defaultEmail: true,
  },
];

export const CHANNELS: readonly { code: NotificationChannel; label: string }[] = [
  { code: "in_app", label: "In the app" },
  { code: "email", label: "Email" },
  { code: "sms", label: "SMS" },
  { code: "whatsapp", label: "WhatsApp" },
];

export const categoryInfo = (code: string): CategoryInfo | undefined =>
  NOTIFICATION_CATEGORIES.find((c) => c.code === code);

/** What applies when the person hasn't chosen: in-app on, email per category, SMS and WhatsApp off. */
export function defaultPreference(category: CategoryInfo, channel: NotificationChannel): boolean {
  if (channel === "in_app") return true;
  if (channel === "email") return category.defaultEmail;
  return false;
}

/** The person's contact choices from My profile (P2-04). */
export interface ContactChoices {
  email: boolean;
  sms: boolean;
  whatsapp: boolean;
  hasPhone: boolean;
}

export type Preferences = Partial<
  Record<`${NotificationCategory}:${NotificationChannel}`, boolean>
>;

export const prefKey = (
  category: NotificationCategory,
  channel: NotificationChannel,
): `${NotificationCategory}:${NotificationChannel}` => `${category}:${channel}`;

export function preferenceFor(
  prefs: Preferences,
  category: CategoryInfo,
  channel: NotificationChannel,
): boolean {
  if (channel === "in_app" && category.mandatory) return true;
  return prefs[prefKey(category.code, channel)] ?? defaultPreference(category, channel);
}

export interface PlannedDelivery {
  channel: NotificationChannel;
  status: DeliveryStatus;
  reason: SkipReason | null;
}

/**
 * Which channels a new notification goes out on, as notify_user() decides:
 * in-app is delivered unless switched off; email, SMS and WhatsApp are queued
 * for the senders (P4-08) only when the person wants that channel for this
 * kind, has agreed to be contacted that way, and their account is active.
 */
export function planDeliveries(
  category: CategoryInfo,
  prefs: Preferences,
  contact: ContactChoices,
  accountActive: boolean,
): PlannedDelivery[] {
  const inApp = preferenceFor(prefs, category, "in_app");
  const plan: PlannedDelivery[] = [
    {
      channel: "in_app",
      status: inApp ? "delivered" : "skipped",
      reason: inApp ? null : "preference_off",
    },
  ];
  for (const channel of ["email", "sms", "whatsapp"] as const) {
    const wanted = preferenceFor(prefs, category, channel);
    const allowed = channel === "email" ? contact.email : contact[channel] && contact.hasPhone;
    const reason: SkipReason | null = !wanted
      ? "preference_off"
      : !accountActive
        ? "account_inactive"
        : !allowed
          ? "contact_off"
          : null;
    plan.push({ channel, status: reason ? "skipped" : "queued", reason });
  }
  return plan;
}

/** A path inside LearnBridge (the same pattern the database checks). */
export function isSafeNotificationLink(path: string): boolean {
  return path.length <= 300 && /^\/[A-Za-z0-9/_.~?=&%#-]*$/.test(path) && !path.startsWith("//");
}

// ---------------------------------------------------------------------------
// Notices sent to roles

export type NoticeScope = "school" | "platform";

export const NOTICE_AUDIENCES: Record<
  NoticeScope,
  readonly { role: PlatformRole; label: string }[]
> = {
  school: [
    { role: "teacher", label: "Teachers" },
    { role: "school_admin", label: "School admins" },
    { role: "parent", label: "Parents and guardians" },
    { role: "learner", label: "Learners with a login" },
  ],
  platform: [
    { role: "school_admin", label: "School admins" },
    { role: "teacher", label: "Teachers" },
    { role: "parent", label: "Parents and guardians" },
    { role: "learner", label: "Learners with a login" },
    { role: "platform_admin", label: "Platform admins" },
  ],
};

export const NOTICE_HOURLY_LIMIT = 10;

export interface NoticeForm {
  roles: PlatformRole[];
  title: string;
  body: string;
  /** Optional page inside LearnBridge, e.g. /family. */
  link: string;
}

export const EMPTY_NOTICE: NoticeForm = { roles: [], title: "", body: "", link: "" };

export type NoticeField = "roles" | "title" | "body" | "link";
export type NoticeErrors = Partial<Record<NoticeField, string>>;

export const NOTICE_MESSAGES: Record<NoticeField, string> = {
  roles: "Choose who should get the notice.",
  title: "Give the notice a title of 3 to 120 characters.",
  body: "Write a message of up to 1,000 characters.",
  link: "Links must be a page inside LearnBridge, starting with / (for example /family).",
};

export function validateNotice(form: NoticeForm, scope: NoticeScope): NoticeErrors {
  const errors: NoticeErrors = {};
  const allowed = NOTICE_AUDIENCES[scope].map((a) => a.role);
  if (form.roles.length === 0 || form.roles.some((r) => !allowed.includes(r))) {
    errors.roles = NOTICE_MESSAGES.roles;
  }
  const title = form.title.trim();
  if (title.length < 3 || title.length > 120) errors.title = NOTICE_MESSAGES.title;
  const body = form.body.trim();
  if (body.length < 1 || body.length > 1000) errors.body = NOTICE_MESSAGES.body;
  const link = form.link.trim();
  if (link && !isSafeNotificationLink(link)) errors.link = NOTICE_MESSAGES.link;
  return errors;
}

const SETUP_MISSING =
  "Notifications aren't switched on in the database yet. The pending database updates (db/pending) need to be applied in Lovable.";

/** A message (and the field it belongs to) for an error from the notification calls. */
export function notificationError(error: unknown): { field: NoticeField | null; message: string } {
  const e = error && typeof error === "object" ? (error as Record<string, unknown>) : {};
  const hint = String(e["hint"] ?? "");
  switch (String(e["code"] ?? "")) {
    case "LBRN1": {
      const field: NoticeField =
        hint === "audience"
          ? "roles"
          : hint === "title" || hint === "body" || hint === "link"
            ? hint
            : "body";
      return { field, message: NOTICE_MESSAGES[field] };
    }
    case "LBRN2":
      return {
        field: null,
        message: `You've sent ${NOTICE_HOURLY_LIMIT} notices in the last hour. Please wait a while before sending another.`,
      };
    case "LBRN3":
      return { field: null, message: "Account notifications always show in the app." };
    case "LBRN4":
      return { field: null, message: "That kind of notification isn't recognised." };
    case "LBR03":
      return { field: null, message: "That notification couldn't be found." };
    case "42501":
      return { field: null, message: "You don't have permission to do that." };
    case "PGRST202":
    case "42P01":
      return { field: null, message: SETUP_MISSING };
    default:
      return { field: null, message: "That didn't work. Please try again." };
  }
}

/** "just now", "5 min ago", "3 h ago", "yesterday", then a date. */
export function formatWhen(iso: string, now: Date = new Date()): string {
  const then = new Date(iso);
  const seconds = Math.round((now.getTime() - then.getTime()) / 1000);
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  if (hours < 48) return "yesterday";
  return then.toLocaleDateString("en-ZA", {
    day: "numeric",
    month: "short",
    ...(then.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  });
}

/** Badge text for an unread count. */
export const unreadBadge = (count: number): string => (count > 99 ? "99+" : String(count));
