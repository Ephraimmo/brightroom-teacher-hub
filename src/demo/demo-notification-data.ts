/**
 * Demo mode's sample notifications and notices (P4-07). Kept beside
 * demo-data.ts, which spreads demoNotifications() into the seed.
 */
import type {
  NotificationCategory,
  NotificationChannel,
  PlannedDelivery,
} from "@/domain/notifications";
import type { PlatformRole } from "@/domain/permissions";

export interface DemoNotification {
  id: string;
  userId: string;
  category: NotificationCategory;
  title: string;
  body: string;
  link: string | null;
  entityType: string | null;
  entityId: string | null;
  institutionId: string | null;
  audienceRoles: PlatformRole[] | null;
  createdAt: string;
  readAt: string | null;
  archivedAt: string | null;
  deliveries: PlannedDelivery[];
}

export interface DemoNotificationPref {
  userId: string;
  category: NotificationCategory;
  channel: NotificationChannel;
  enabled: boolean;
}

export interface DemoNotice {
  id: string;
  /** null: a platform notice. */
  institutionId: string | null;
  audienceRoles: PlatformRole[];
  title: string;
  body: string;
  link: string | null;
  sentBy: string;
  sentAt: string;
  recipientCount: number;
}

// The same ids as demo-data.ts.
const PLATFORM = "demo-user-platform";
const HEAD = "demo-user-head";
const DEPUTY = "demo-user-deputy";
const TEACHER = "demo-user-teacher";
const TEACHER_2 = "demo-user-teacher-2";
const PARENT = "demo-user-parent";
const LEARNER = "demo-user-learner";
const RIVERSIDE_HEAD = "demo-user-riverside";
const GREENRIDGE = "demo-school-greenridge";
const RIVERSIDE = "demo-school-riverside";

const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
const IN_APP_ONLY: PlannedDelivery[] = [{ channel: "in_app", status: "delivered", reason: null }];

export function demoNotifications(): {
  notifications: DemoNotification[];
  notificationPrefs: DemoNotificationPref[];
  notices: DemoNotice[];
} {
  const notices: DemoNotice[] = [
    {
      id: "demo-notice-maintenance",
      institutionId: null,
      audienceRoles: ["school_admin"],
      title: "Planned maintenance on Sunday",
      body: "LearnBridge will be unavailable on Sunday from 02:00 to 04:00 while we upgrade the servers.",
      link: null,
      sentBy: PLATFORM,
      sentAt: hoursAgo(20),
      recipientCount: 3,
    },
    {
      id: "demo-notice-staff-meeting",
      institutionId: GREENRIDGE,
      audienceRoles: ["teacher"],
      title: "Staff meeting on Thursday",
      body: "Please join us in the staff room at 14:30 to plan the Term 4 exams.",
      link: "/teach/timetable",
      sentBy: HEAD,
      sentAt: hoursAgo(3),
      recipientCount: 2,
    },
    {
      id: "demo-notice-sports-day",
      institutionId: GREENRIDGE,
      audienceRoles: ["parent", "learner"],
      title: "Sports day on Friday",
      body: "Learners wear their house colours. Parents are welcome from 09:00 at the main field.",
      link: null,
      sentBy: DEPUTY,
      sentAt: hoursAgo(26),
      recipientCount: 2,
    },
  ];

  let n = 0;
  const note = (
    userId: string,
    category: NotificationCategory,
    title: string,
    body: string,
    extra: Partial<DemoNotification> & { hours: number; read?: boolean },
  ): DemoNotification => {
    n += 1;
    const createdAt = hoursAgo(extra.hours);
    const { hours: _hours, read, ...rest } = extra;
    return {
      id: `demo-notification-${n}`,
      userId,
      category,
      title,
      body,
      link: null,
      entityType: null,
      entityId: null,
      institutionId: null,
      audienceRoles: null,
      createdAt,
      readAt: read ? createdAt : null,
      archivedAt: null,
      deliveries: IN_APP_ONLY,
      ...rest,
    };
  };
  const fromNotice = (userId: string, noticeId: string, read = false) => {
    const notice = notices.find((x) => x.id === noticeId)!;
    const hours = (Date.now() - new Date(notice.sentAt).getTime()) / 3_600_000;
    return note(userId, "announcements", notice.title, notice.body, {
      hours,
      read,
      link: notice.link,
      entityType: "notice",
      entityId: notice.id,
      institutionId: notice.institutionId,
      audienceRoles: notice.audienceRoles,
    });
  };

  const notifications: DemoNotification[] = [
    // Platform admin
    note(
      PLATFORM,
      "account",
      "You now have the platform administrator role",
      "Your account was given new access. Open it from the menu or the role switcher.",
      {
        hours: 24 * 40,
        read: true,
        link: "/admin",
        entityType: "role",
        entityId: "platform_admin",
      },
    ),
    // School admins
    note(
      HEAD,
      "school",
      "Invitation to join Greenridge Learning Centre",
      "You've been invited as a school administrator. Accept it on My profile.",
      {
        hours: 24 * 30,
        read: true,
        link: "/account",
        entityType: "invitation",
        entityId: "demo-invite-head",
        institutionId: GREENRIDGE,
      },
    ),
    fromNotice(HEAD, "demo-notice-maintenance"),
    fromNotice(DEPUTY, "demo-notice-maintenance", true),
    fromNotice(RIVERSIDE_HEAD, "demo-notice-maintenance"),
    // Teachers
    note(
      TEACHER,
      "school",
      "Invitation to join Greenridge Learning Centre",
      "You've been invited as a teacher. Accept it on My profile.",
      {
        hours: 24 * 28,
        read: true,
        link: "/account",
        entityType: "invitation",
        entityId: "demo-invite-amina",
        institutionId: GREENRIDGE,
      },
    ),
    fromNotice(TEACHER, "demo-notice-staff-meeting"),
    fromNotice(TEACHER_2, "demo-notice-staff-meeting", true),
    // Parent
    note(
      PARENT,
      "family",
      "Ayanda is now linked to your account",
      "You can follow their school details on My family.",
      {
        hours: 24 * 21,
        read: true,
        link: "/family",
        entityType: "learner",
        entityId: "demo-learner-1",
        institutionId: GREENRIDGE,
        audienceRoles: ["parent"],
      },
    ),
    note(
      PARENT,
      "family",
      "Riverside High School added you as a parent or guardian",
      "Confirm it on My profile to see your children's school details.",
      { hours: 5, link: "/account", entityType: "guardian", institutionId: RIVERSIDE },
    ),
    fromNotice(PARENT, "demo-notice-sports-day"),
    // Learner
    note(
      LEARNER,
      "learning",
      "You're in class 9A",
      "Your school placed you in a class. Your subjects and timetable follow from it.",
      {
        hours: 24 * 14,
        read: true,
        link: "/learn",
        entityType: "class",
        entityId: "demo-class-9a",
        institutionId: GREENRIDGE,
        audienceRoles: ["learner"],
      },
    ),
    fromNotice(LEARNER, "demo-notice-sports-day"),
  ];

  return { notifications, notificationPrefs: [], notices };
}
