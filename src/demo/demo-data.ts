/**
 * The sample dataset behind demo mode (see docs/demo.md). Everything here is
 * invented: names, emails (@demo.learnbridge.test can't receive mail), EMIS
 * numbers and phone numbers. Replace or extend it freely; nothing in the real
 * database depends on it.
 *
 * Greenridge Learning Centre matches the teacher screens' sample data
 * (src/domain/teacher-sample-data.ts), so the whole demo tells one story.
 */
import type { AccountStatus } from "@/domain/account-status";
import type { AuditEntry } from "@/domain/audit";
import type { Relationship } from "@/domain/guardians";
import { formatLearnerNumber } from "@/domain/learner-number";
import type { LearnerCategory, LearningMode } from "@/domain/learners";
import type { PlatformRole } from "@/domain/permissions";
import type { LanguageCode } from "@/domain/profile";
import type { InstitutionStatus, InstitutionType, MembershipRole } from "@/domain/schools";
import type { StaffStatus } from "@/domain/staff";
import type { DrawItem } from "@/domain/drawing";
import type { ContentLicence } from "@/domain/library";
import type { ResourceAudience, ResourceKind } from "@/domain/resources";

import {
  demoNotifications,
  type DemoNotice,
  type DemoNotification,
  type DemoNotificationPref,
} from "./demo-notification-data";
import {
  demoTimetable,
  type DemoCalendarEvent,
  type DemoLessonCancellation,
  type DemoSlot,
} from "./demo-timetable-data";
import {
  demoMessaging,
  type DemoAnnouncement,
  type DemoConversation,
  type DemoMessage,
  type DemoMessageReport,
} from "./demo-messaging-data";
import { demoMeetings, type DemoMeetingBooking, type DemoMeetingSlot } from "./demo-meetings-data";
import { demoPlans } from "./demo-plans-data";
import {
  demoLiveParticipants,
  demoLiveLessons,
  type DemoLiveLesson,
  type DemoLiveParticipant,
  type DemoLiveChatMessage,
  type DemoLiveRecording,
} from "./demo-live-lessons-data";
import type { LearnerSuspension } from "@/domain/learner-suspensions";
import {
  demoSubscriptions,
  type DemoSubscription,
  type DemoSubscriptionEvent,
} from "./demo-subscriptions-data";
import type { Plan } from "@/domain/plans";

export type DemoRole = Extract<
  PlatformRole,
  "platform_admin" | "school_admin" | "teacher" | "parent" | "learner"
>;

export interface DemoUser {
  id: string;
  email: string;
  fullName: string;
  displayName: string;
  phone: string | null;
  language: LanguageCode;
  contactEmail: boolean;
  contactSms: boolean;
  contactWhatsapp: boolean;
  avatarPath: string | null;
  /** Roles held directly (user_roles), not through a school. */
  globalRoles: PlatformRole[];
  accountStatus: AccountStatus;
  mfaFactors: number;
  /** When the account signed up (P4-01 dashboard); older sample accounts leave it out. */
  createdAt?: string;
}

export interface DemoSchool {
  id: string;
  name: string;
  type: InstitutionType;
  status: InstitutionStatus;
  emisNumber: string | null;
  province: string | null;
  district: string | null;
  address: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  createdAt: string;
  policies: Record<string, boolean>;
  grades: string[];
}

export interface DemoMembership {
  id: string;
  institutionId: string;
  userId: string;
  role: MembershipRole;
  status: StaffStatus;
  title: string | null;
  grades: string[];
}

export interface DemoInvitation {
  id: string;
  institutionId: string;
  email: string;
  role: MembershipRole;
  title: string | null;
  expiresAt: string;
  status: "open" | "accepted" | "revoked";
}

export interface DemoYear {
  id: string;
  institutionId: string;
  label: string;
  startsOn: string;
  endsOn: string;
  isCurrent: boolean;
}

export interface DemoTerm {
  id: string;
  yearId: string;
  number: number;
  startsOn: string;
  endsOn: string;
}

export interface DemoGuardian {
  id: string;
  institutionId: string;
  firstName: string;
  lastName: string;
  relationship: Relationship;
  email: string | null;
  phone: string | null;
  language: LanguageCode;
  contactEmail: boolean;
  contactSms: boolean;
  contactWhatsapp: boolean;
  status: "active" | "archived";
  /** The account that claimed this record, if any. */
  userId: string | null;
}

export interface DemoAuditEntry extends AuditEntry {
  /** The school the change belongs to, if any. */
  institutionId: string | null;
}

export interface DemoLearner {
  id: string;
  learnerNumber: string;
  firstName: string;
  lastName: string;
  preferredName: string | null;
  dateOfBirth: string;
  gradeCode: string;
  category: LearnerCategory;
  learningMode: LearningMode;
  homeLanguage: LanguageCode | null;
  /** The learner's own login, once issued. */
  userId: string | null;
  createdAt: string;
  subjects: string[];
}

export interface DemoEnrolment {
  id: string;
  learnerId: string;
  institutionId: string;
  academicYear: string | null;
  status: "active" | "withdrawn";
  enrolledOn: string;
  endedOn: string | null;
  endedReason: string | null;
}

export interface DemoLearnerGuardian {
  learnerId: string;
  guardianId: string;
  isPrimary: boolean;
  relationship?: Relationship;
  linkedVia?: "school" | "code";
}

export interface DemoLinkCode {
  id: string;
  learnerId: string;
  institutionId: string;
  /** Demo only: real codes are stored as hashes. */
  code: string;
  expiresAt: string;
  usedAt: string | null;
  usedBy: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface DemoImport {
  id: string;
  institutionId: string;
  fileName: string;
  totalRows: number;
  createdCount: number;
  failedCount: number;
  createdAt: string;
  finishedAt: string | null;
  createdBy: string;
}

export interface DemoImportRow {
  importId: string;
  line: number;
  status: "created" | "failed";
  learnerId: string | null;
  errorCode: string | null;
  errorHint: string | null;
}

export interface DemoClass {
  id: string;
  institutionId: string;
  academicYearId: string;
  gradeCode: string;
  name: string;
  capacity: number | null;
  room: string | null;
  status: "active" | "archived";
}

export interface DemoClassMembership {
  id: string;
  classId: string;
  learnerId: string;
  institutionId: string;
  startedOn: string;
  endedOn: string | null;
  endedReason: string | null;
}

export interface DemoWhiteboard {
  id: string;
  institutionId: string;
  ownerUserId: string;
  title: string;
  shared: boolean;
  archived: boolean;
  updatedAt: string;
  pages: { id: string; items: DrawItem[]; version: number }[];
}

export interface DemoAnnotation {
  paperId: string;
  filePosition: number;
  page: number;
  userId: string;
  items: DrawItem[];
  shared: boolean;
  version: number;
}

export interface DemoQuestionPaper {
  id: string;
  institutionId: string;
  title: string;
  gradeCode: string;
  subjectCode: string;
  examYear: number | null;
  paperLabel: string | null;
  source: string | null;
  pageCount: number | null;
  archived: boolean;
  ownerUserId: string | null;
  createdAt: string;
  /** P5-11: licence and library approval. */
  licence?: ContentLicence;
  copyrightHolder?: string;
  licenceNote?: string;
  approvedAt?: string;
  /** The originals in page order; never changed. */
  files: { path: string; name: string; type: string; size: number }[];
}

export interface DemoResourcePublication {
  resourceId: string;
  classId: string;
  publishAt: string;
  unpublishAt: string | null;
}

export interface DemoResourceFolder {
  id: string;
  institutionId: string;
  name: string;
  gradeCode: string | null;
  subjectCode: string | null;
  createdBy: string | null;
}

export interface DemoResource {
  id: string;
  institutionId: string;
  folderId: string | null;
  title: string;
  description: string | null;
  kind: ResourceKind;
  gradeCode: string;
  subjectCode: string;
  topic: string | null;
  linkUrl: string | null;
  audience: ResourceAudience;
  ownerUserId: string | null;
  archived: boolean;
  updatedAt: string;
  /** P5-04: notes written in the app. */
  notes?: string;
  /** P5-11: licence and library approval. */
  licence?: ContentLicence;
  copyrightHolder?: string;
  licenceNote?: string;
  approvedAt?: string;
  /** P5-02: the attached file. Sample files open a generated PDF in the demo. */
  file?: { id: string; path: string; name: string; type: string; size: number };
}

export interface DemoTeaching {
  id: string;
  institutionId: string;
  classId: string;
  subjectCode: string;
  membershipId: string;
  role: "lead" | "co_teacher";
  canMark: boolean;
  startsOn: string;
  endsOn: string | null;
  endedReason: string | null;
}

export interface DemoAssignment {
  id: string;
  institutionId: string;
  subjectCode: string;
  title: string;
  instructions: string;
  maxMarks: number | null;
  releaseAt: string;
  dueAt: string;
  status: "draft" | "published" | "cancelled";
  cancelledReason: string | null;
  createdBy: string;
  targets: { classId: string; learnerIds: string[] | null }[];
  files: { id: string; path: string; name: string; type: string; size: number }[];
}

export interface DemoSubmissionFile {
  id: string;
  path: string;
  name: string;
  type: string;
  size: number;
}

export interface DemoSubmission {
  id: string;
  assignmentId: string;
  learnerId: string;
  classId: string;
  status: "draft" | "submitted" | "returned" | "marked";
  version: number;
  draftText: string;
  draftFiles: DemoSubmissionFile[];
  submittedAt: string | null;
  late: boolean;
  versions: {
    version: number;
    submittedAt: string;
    late: boolean;
    text: string;
    files: DemoSubmissionFile[];
  }[];
}

export interface DemoMark {
  submissionId: string;
  version: number;
  score: number | null;
  rubricScores: number[] | null;
  comment: string;
  returned: boolean;
  releasedAt: string | null;
}

export interface DemoQuestion {
  id: string;
  institutionId: string;
  gradeCode: string;
  subjectCode: string;
  topic: string;
  difficulty: "easy" | "medium" | "hard";
  type:
    | "multiple_choice"
    | "multiple_select"
    | "true_false"
    | "short_answer"
    | "numeric"
    | "long_answer";
  prompt: string;
  marks: number;
  body: Record<string, unknown>;
  ownerUserId: string;
  archived: boolean;
  updatedAt: string;
}

export interface DemoAssessmentQuestion {
  id: string;
  sourceQuestionId: string | null;
  type: DemoQuestion["type"];
  prompt: string;
  marks: number;
  body: Record<string, unknown>;
}

export interface DemoAssessment {
  id: string;
  institutionId: string;
  gradeCode: string;
  subjectCode: string;
  kind: "quiz" | "test" | "exam";
  title: string;
  instructions: string;
  durationMinutes: number;
  rules: Record<string, unknown>;
  status: "draft" | "published" | "archived";
  version: number;
  publishedAt: string | null;
  ownerUserId: string;
  questions: DemoAssessmentQuestion[];
  /** Frozen copies, one per published version. */
  versions: { version: number; publishedAt: string; content: Record<string, unknown> }[];
  updatedAt: string;
}

export interface DemoSitting {
  id: string;
  assessmentId: string;
  assessmentVersion: number;
  classId: string;
  institutionId: string;
  opensAt: string;
  closesAt: string;
  lateEntryMinutes: number | null;
  cancelled: boolean;
  adjustments: {
    learnerId: string;
    extraMinutes: number;
    excluded: boolean;
    note: string | null;
  }[];
  /** P8-07: when results reached learners. */
  resultsReleasedAt?: string | null;
}

export interface DemoAttempt {
  id: string;
  sittingId: string;
  learnerId: string;
  startedAt: string;
  deadlineAt: string;
  submittedAt: string | null;
  submitReason: "learner" | "time_up" | null;
  answers: Record<string, { answer: Record<string, unknown>; savedAt: string; seq?: number }>;
  /** P8-05: the server's last save. */
  lastSavedAt?: string | null;
  /** P8-09: what the test page saw, and teacher actions. */
  events?: {
    kind: string;
    at: string;
    clientAt: string | null;
    detail: Record<string, unknown> | null;
  }[];
  /** P8-07: overall feedback and every mark change. */
  feedback?: string | null;
  markChanges?: {
    questionId: string;
    before: number | null;
    after: number | null;
    reason: string | null;
    moderation: boolean;
    at: string;
    by: string;
  }[];
  /** P8-06/P8-07: each question's marks once handed in. */
  marks?: Record<
    string,
    {
      maxMarks: number;
      autoMarks: number | null;
      needsReview: boolean;
      manualMarks: number | null;
      feedback: string | null;
      markedBy: string | null;
      markedAt: string | null;
    }
  >;
}

export interface DemoState {
  version: 34;
  users: DemoUser[];
  schools: DemoSchool[];
  memberships: DemoMembership[];
  invitations: DemoInvitation[];
  years: DemoYear[];
  terms: DemoTerm[];
  guardians: DemoGuardian[];
  audit: DemoAuditEntry[];
  learners: DemoLearner[];
  enrolments: DemoEnrolment[];
  learnerGuardians: DemoLearnerGuardian[];
  /** Data-processing consent, recorded when a learner is registered. */
  consents: { learnerId: string; granted: boolean; recordedAt: string; source: string }[];
  linkCodes: DemoLinkCode[];
  linkAttempts: { userId: string; at: string; ok: boolean }[];
  imports: DemoImport[];
  importRows: DemoImportRow[];
  classes: DemoClass[];
  classMemberships: DemoClassMembership[];
  /** P3-09: the school's own subjects, what's offered in which grade, and class subjects. */
  ownSubjects: { code: string; name: string; institutionId: string }[];
  offering: { institutionId: string; subjectCode: string; gradeCode: string }[];
  classSubjects: { classId: string; subjectCode: string }[];
  /** P3-10: who teaches which subject to which class. */
  teaching: DemoTeaching[];
  /** P4-07: notifications, notification settings and notices sent to roles. */
  notifications: DemoNotification[];
  notificationPrefs: DemoNotificationPref[];
  notices: DemoNotice[];
  /** P5-01: the resource library. */
  resources: DemoResource[];
  resourceFolders: DemoResourceFolder[];
  /** P4-06: recurring lessons, single-date cancellations and the school calendar. */
  timetableSlots: DemoSlot[];
  lessonCancellations: DemoLessonCancellation[];
  calendarEvents: DemoCalendarEvent[];
  /** P7-05: class announcements, teacher-parent/learner conversations and reports. */
  announcements: DemoAnnouncement[];
  conversations: DemoConversation[];
  messages: DemoMessage[];
  conversationReads: { conversationId: string; userId: string; lastReadAt: string }[];
  messageReports: DemoMessageReport[];
  /** P7-01: assignments teachers set. */
  assignments: DemoAssignment[];
  /** P5-04: which classes see which resource, and when. */
  resourcePublications: DemoResourcePublication[];
  /** P7-02: learners' answers to assignments. */
  submissions: DemoSubmission[];
  /** P5-05: imported question papers. */
  questionPapers: DemoQuestionPaper[];
  /** P7-03: marks per handed-in version, and assignment rubrics. */
  marks: DemoMark[];
  rubrics: { assignmentId: string; rows: { criterion: string; marks: number }[] }[];
  /** P5-07: staff drawings over question papers. */
  paperAnnotations: DemoAnnotation[];
  /** P8-01: the school question bank. */
  questions: DemoQuestion[];
  /** P5-08: whiteboards and their pages. */
  whiteboards: DemoWhiteboard[];
  /** P7-06: parent-teacher meeting slots and bookings. */
  meetingSlots: DemoMeetingSlot[];
  meetingBookings: DemoMeetingBooking[];
  /** P9-01: subscription plans (platform plans and schools' own packages). */
  plans: Plan[];
  /** P8-02: tests and exams. */
  assessments: DemoAssessment[];
  /** P8-03: when each class sits an assessment. */
  sittings: DemoSitting[];
  /** P8-04: learners' attempts and answers. */
  attempts: DemoAttempt[];
  /** P9-02: each learner's own subscriptions and their billing history. */
  subscriptions: DemoSubscription[];
  subscriptionEvents: DemoSubscriptionEvent[];
  /** P9-07/P9-08: pauses of a learner's access, by a parent, a school or the platform. */
  learnerSuspensions: LearnerSuspension[];
  /** P6-02: live lesson sessions. */
  liveLessons: DemoLiveLesson[];
  /** P6-03: who has asked to join which live lesson, and where they stand. */
  liveParticipants: DemoLiveParticipant[];
  /** P6-08: chat messages and questions in live lessons. */
  liveChat: DemoLiveChatMessage[];
  /** P6-11: learners marked as physically in the room for a hybrid lesson. */
  liveInRoom: { lessonId: string; learnerId: string }[];
  /** P6-13: recordings of live lessons. */
  liveRecordings: DemoLiveRecording[];
  nextId: number;
}

export interface DemoPersona {
  role: DemoRole;
  userId: string;
  title: string;
  summary: string;
}

const PLATFORM = "demo-user-platform";
const HEAD = "demo-user-head";
const DEPUTY = "demo-user-deputy";
const TEACHER = "demo-user-teacher";
const TEACHER_2 = "demo-user-teacher-2";
const TEACHER_3 = "demo-user-teacher-3";
const PARENT = "demo-user-parent";
const LEARNER = "demo-user-learner";
const RIVERSIDE_HEAD = "demo-user-riverside";
const NEW_USER = "demo-user-new";

export const GREENRIDGE = "demo-school-greenridge";
export const RIVERSIDE = "demo-school-riverside";
const BRIGHT = "demo-school-bright";

/** The people you can explore the demo as, in the order the picker shows them. */
export const DEMO_PERSONAS: readonly DemoPersona[] = [
  {
    role: "platform_admin",
    userId: PLATFORM,
    title: "Platform admin",
    summary:
      "See the platform overview, register and approve schools, give people roles, and read the audit log.",
  },
  {
    role: "school_admin",
    userId: HEAD,
    title: "School admin",
    summary: "Run Greenridge Learning Centre: staff, parents, terms, grades and policies.",
  },
  {
    role: "teacher",
    userId: TEACHER,
    title: "Teacher",
    summary: "Amina's classes, timetable, homework and resources at Greenridge.",
  },
  {
    role: "parent",
    userId: PARENT,
    title: "Parent",
    summary: "Mpho's family account, profile, and a second school's parent record to confirm.",
  },
  {
    role: "learner",
    userId: LEARNER,
    title: "Learner",
    summary: "Ayanda's own learning space: school, class, term, and subjects with their teachers.",
  },
];

export const personaFor = (role: DemoRole): DemoPersona =>
  DEMO_PERSONAS.find((p) => p.role === role) ?? DEMO_PERSONAS[0]!;

const email = (name: string) => `${name}@demo.learnbridge.test`;

function user(
  id: string,
  name: string,
  mail: string,
  globalRoles: PlatformRole[] = [],
  extra: Partial<DemoUser> = {},
): DemoUser {
  return {
    id,
    email: email(mail),
    fullName: name,
    displayName: name.split(" ")[0] ?? name,
    phone: null,
    language: "en",
    contactEmail: true,
    contactSms: false,
    contactWhatsapp: false,
    avatarPath: null,
    globalRoles,
    accountStatus: "active",
    mfaFactors: 0,
    ...extra,
  };
}

const ALL_POLICIES_ON = {
  lesson_recording: true,
  ai_assistance: true,
  parent_messaging: true,
  learner_messaging: false,
};

function guardian(
  id: string,
  institutionId: string,
  firstName: string,
  lastName: string,
  relationship: Relationship,
  details: Partial<DemoGuardian>,
): DemoGuardian {
  return {
    id,
    institutionId,
    firstName,
    lastName,
    relationship,
    email: null,
    phone: null,
    language: "en",
    contactEmail: false,
    contactSms: false,
    contactWhatsapp: false,
    status: "active",
    userId: null,
    ...details,
  };
}

let auditId = 0;
function audit(
  occurredAt: string,
  action: string,
  actor: string | null,
  target: string | null,
  entity: [type: string, id: string],
  institutionId: string | null,
  change: { before?: Record<string, unknown>; after?: Record<string, unknown>; reason?: string },
): DemoAuditEntry {
  auditId += 1;
  return {
    id: auditId,
    occurredAt,
    action,
    actorEmail: actor ? email(actor) : null,
    actorRole: actor ? "platform_admin" : null,
    entityType: entity[0],
    entityId: entity[1],
    targetEmail: target ? email(target) : null,
    before: change.before ?? null,
    after: change.after ?? null,
    reason: change.reason ?? null,
    institutionId,
  };
}

/** Thando Mahlangu's link code in the demo (docs/demo.md). */
export const DEMO_LINK_CODE = "GRNR-TJ26";

/** Invitations stay open whenever the demo is started. */
const daysFromNow = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();

/** A fresh copy of the sample data. */
export function createDemoSeed(): DemoState {
  auditId = 0;
  return {
    version: 34,
    users: [
      user(PLATFORM, "Thandi Nkosi", "thandi.nkosi", ["platform_admin"], { mfaFactors: 1 }),
      user(HEAD, "Lerato Mokoena", "lerato.mokoena", [], {
        phone: "+27821230001",
        contactSms: true,
        mfaFactors: 1,
      }),
      user(DEPUTY, "Johan van Wyk", "johan.vanwyk", [], { language: "af", mfaFactors: 1 }),
      user(TEACHER, "Amina Dlamini", "amina.dlamini", [], {
        phone: "+27831230002",
        language: "zu",
        contactWhatsapp: true,
      }),
      user(TEACHER_2, "Sibusiso Ndlovu", "sibusiso.ndlovu"),
      user(TEACHER_3, "Priya Naidoo", "priya.naidoo"),
      user(PARENT, "Mpho Khumalo", "mpho.khumalo", [], {
        phone: "+27841230003",
        language: "zu",
        contactWhatsapp: true,
      }),
      user(LEARNER, "Ayanda Khumalo", "ayanda.khumalo", ["learner"]),
      user(RIVERSIDE_HEAD, "Nomsa Zulu", "nomsa.zulu", [], { mfaFactors: 1 }),
      user(NEW_USER, "Kagiso Molefe", "kagiso.molefe", [], { createdAt: daysFromNow(-3) }),
    ],
    schools: [
      {
        id: GREENRIDGE,
        name: "Greenridge Learning Centre",
        type: "school",
        status: "active",
        emisNumber: "700400123",
        province: "GP",
        district: "Johannesburg East",
        address: "14 Acacia Road, Bedfordview, 2008",
        contactEmail: email("office.greenridge"),
        contactPhone: "+27115550101",
        createdAt: "2026-01-08T08:00:00Z",
        policies: ALL_POLICIES_ON,
        grades: ["G08", "G09", "G10", "G11", "G12"],
      },
      {
        id: RIVERSIDE,
        name: "Riverside High School",
        type: "school",
        status: "active",
        emisNumber: "500200456",
        province: "KZN",
        district: "uMgungundlovu",
        address: "2 River Drive, Pietermaritzburg, 3201",
        contactEmail: email("office.riverside"),
        contactPhone: "+27335550202",
        createdAt: "2026-02-02T08:00:00Z",
        policies: { ...ALL_POLICIES_ON, ai_assistance: false },
        grades: ["G08", "G09", "G10", "G11", "G12"],
      },
      {
        id: BRIGHT,
        name: "Bright Futures Tutoring",
        type: "tutoring_centre",
        status: "pending",
        emisNumber: null,
        province: "WC",
        district: null,
        address: null,
        contactEmail: email("hello.brightfutures"),
        contactPhone: null,
        createdAt: "2026-11-20T10:30:00Z",
        policies: {},
        grades: ["G10", "G11", "G12", "MATRIC_REWRITE"],
      },
    ],
    memberships: [
      m("demo-member-head", GREENRIDGE, HEAD, "school_admin", "active", "Principal"),
      m("demo-member-deputy", GREENRIDGE, DEPUTY, "school_admin", "active", "Deputy principal"),
      m("demo-member-amina", GREENRIDGE, TEACHER, "teacher", "active", "Mathematics teacher", [
        "G08",
        "G09",
      ]),
      m(
        "demo-member-sibusiso",
        GREENRIDGE,
        TEACHER_2,
        "teacher",
        "active",
        "Natural Sciences teacher",
        ["G10", "G11"],
      ),
      m("demo-member-priya", GREENRIDGE, TEACHER_3, "teacher", "suspended", "English teacher", [
        "G12",
      ]),
      m("demo-member-nomsa", RIVERSIDE, RIVERSIDE_HEAD, "school_admin", "active", "Principal"),
    ],
    invitations: [
      {
        id: "demo-invite-thabo",
        institutionId: GREENRIDGE,
        email: email("thabo.mthembu"),
        role: "teacher",
        title: "History teacher",
        expiresAt: daysFromNow(10),
        status: "open",
      },
      {
        id: "demo-invite-amina-riverside",
        institutionId: RIVERSIDE,
        email: email("amina.dlamini"),
        role: "teacher",
        title: "Extra maths classes",
        expiresAt: daysFromNow(12),
        status: "open",
      },
    ],
    years: [
      year("demo-year-g-2026", GREENRIDGE, "2026", "2026-01-14", "2026-12-09", true),
      year("demo-year-g-2027", GREENRIDGE, "2027", "2027-01-13", "2027-12-08", false),
      year("demo-year-r-2026", RIVERSIDE, "2026", "2026-01-14", "2026-12-09", true),
    ],
    terms: [...termsFor("demo-year-g-2026"), ...termsFor("demo-year-r-2026")],
    guardians: [
      guardian("demo-guardian-mpho", GREENRIDGE, "Mpho", "Khumalo", "mother", {
        email: email("mpho.khumalo"),
        phone: "+27841230003",
        language: "zu",
        contactEmail: true,
        contactWhatsapp: true,
        userId: PARENT,
      }),
      guardian("demo-guardian-bongani", GREENRIDGE, "Bongani", "Khumalo", "father", {
        phone: "+27721230004",
        language: "zu",
        contactSms: true,
      }),
      guardian("demo-guardian-zanele", GREENRIDGE, "Zanele", "Mahlangu", "guardian", {
        email: email("zanele.mahlangu"),
        contactEmail: true,
      }),
      guardian("demo-guardian-pieter", GREENRIDGE, "Pieter", "Botha", "father", {
        email: email("pieter.botha"),
        phone: "+27611230005",
        language: "af",
        contactEmail: true,
        contactWhatsapp: true,
      }),
      guardian("demo-guardian-nomvula", GREENRIDGE, "Nomvula", "Sithole", "grandparent", {
        phone: "+27791230006",
        language: "xh",
        contactWhatsapp: true,
      }),
      guardian("demo-guardian-kevin", GREENRIDGE, "Kevin", "Adams", "foster_parent", {
        email: email("kevin.adams"),
        contactEmail: true,
        status: "archived",
      }),
      // An unclaimed record at a second school, so the parent can try "confirm".
      guardian("demo-guardian-mpho-riverside", RIVERSIDE, "Mpho", "Khumalo", "mother", {
        email: email("mpho.khumalo"),
        contactEmail: true,
      }),
    ],
    audit: [
      audit(
        "2026-01-08T08:00:00Z",
        "institution.register",
        "thandi.nkosi",
        "lerato.mokoena",
        ["institution", GREENRIDGE],
        GREENRIDGE,
        {
          after: { name: "Greenridge Learning Centre" },
          reason: "Signed school agreement",
        },
      ),
      audit(
        "2026-01-09T07:30:00Z",
        "role.grant",
        "thandi.nkosi",
        "ayanda.khumalo",
        ["user", LEARNER],
        null,
        {
          after: { role: "learner" },
          reason: "Enrolled at Greenridge",
        },
      ),
      audit(
        "2026-02-02T08:00:00Z",
        "institution.register",
        "thandi.nkosi",
        "nomsa.zulu",
        ["institution", RIVERSIDE],
        RIVERSIDE,
        {
          after: { name: "Riverside High School" },
          reason: "Pilot school for KwaZulu-Natal",
        },
      ),
      audit(
        "2026-06-12T11:15:00Z",
        "account.suspend",
        "thandi.nkosi",
        "kagiso.molefe",
        ["user", NEW_USER],
        null,
        {
          before: { status: "active" },
          after: { status: "suspended" },
          reason: "Reported shared password",
        },
      ),
      audit(
        "2026-06-13T09:00:00Z",
        "account.reactivate",
        "thandi.nkosi",
        "kagiso.molefe",
        ["user", NEW_USER],
        null,
        {
          before: { status: "suspended" },
          after: { status: "active" },
          reason: "Password changed, confirmed by phone",
        },
      ),
      audit("2026-10-20T13:40:00Z", "profile.update", null, null, ["profile", TEACHER], null, {
        after: { fields: ["phone", "contact_whatsapp"] },
      }),
      audit(
        "2026-11-02T10:05:00Z",
        "staff.suspend",
        "lerato.mokoena",
        "priya.naidoo",
        ["membership", "demo-member-priya"],
        GREENRIDGE,
        {
          before: { status: "active" },
          after: { status: "suspended" },
          reason: "On extended leave until January",
        },
      ),
      audit(
        "2026-11-24T08:20:00Z",
        "invitation.create",
        "lerato.mokoena",
        "thabo.mthembu",
        ["invitation", "demo-invite-thabo"],
        GREENRIDGE,
        {
          after: { role: "teacher" },
        },
      ),
    ].map((e) =>
      // The person's own profile edits are recorded as "self".
      e.action === "profile.update"
        ? { ...e, actorRole: "self", actorEmail: email("amina.dlamini") }
        : e.actorEmail === email("lerato.mokoena")
          ? { ...e, actorRole: "school_admin" }
          : e,
    ),
    ...demoLearners(),
    // An open code for Thando, so the parent can try linking a child.
    linkCodes: [
      {
        id: "demo-code-thando",
        learnerId: "demo-learner-3",
        institutionId: GREENRIDGE,
        code: DEMO_LINK_CODE,
        expiresAt: daysFromNow(14),
        usedAt: null,
        usedBy: null,
        revokedAt: null,
        createdAt: new Date().toISOString(),
      },
    ],
    linkAttempts: [],
    imports: [],
    importRows: [],
    ...demoClasses(),
    ...demoSubjects(),
    teaching: demoTeaching(),
    ...demoNotifications(),
    ...demoResources(),
    ...demoTimetable(),
    ...demoMessaging(),
    assignments: demoAssignments(),
    resourcePublications: demoPublications(),
    submissions: demoSubmissions(),
    questionPapers: demoQuestionPapers(),
    marks: [],
    rubrics: [],
    paperAnnotations: [],
    questions: demoQuestions(),
    whiteboards: demoWhiteboards(),
    ...demoMeetings(),
    ...demoPlans(),
    assessments: demoAssessments(),
    attempts: [],
    sittings: [
      {
        id: "demo-sitting-1",
        assessmentId: "demo-assessment-1",
        assessmentVersion: 1,
        classId: "demo-class-9a",
        institutionId: GREENRIDGE,
        opensAt: daysFromNow(-1 / 24),
        closesAt: daysFromNow(2),
        lateEntryMinutes: null,
        cancelled: false,
        adjustments: [],
      },
    ],
    ...demoSubscriptions(),
    learnerSuspensions: [],
    ...demoLiveLessons(),
    liveParticipants: demoLiveParticipants(),
    liveChat: [],
    liveInRoom: [],
    liveRecordings: [],
    nextId: 100,
  };
}

const JUNIOR = ["HL", "FAL", "MATH", "NS", "SS", "TECH", "EMS", "LO", "CA"];

function learner(
  n: number,
  firstName: string,
  lastName: string,
  dateOfBirth: string,
  gradeCode: string,
  subjects: string[],
  extra: Partial<DemoLearner> = {},
): DemoLearner {
  return {
    id: `demo-learner-${n}`,
    learnerNumber: formatLearnerNumber(2026, 4200 + n),
    firstName,
    lastName,
    preferredName: null,
    dateOfBirth,
    gradeCode,
    category: "school_learner",
    learningMode: "in_person",
    homeLanguage: null,
    userId: null,
    createdAt: "2026-01-14T08:00:00Z",
    subjects,
    ...extra,
  };
}

/** Learners at Greenridge (P3-05), with enrolments, parent links and consent. */
function demoLearners() {
  const learners = [
    learner(1, "Ayanda", "Khumalo", "2012-05-09", "G09", JUNIOR, {
      homeLanguage: "zu",
      learningMode: "hybrid",
      userId: LEARNER,
    }),
    learner(
      2,
      "Lwazi",
      "Khumalo",
      "2010-02-17",
      "G11",
      ["HL", "FAL", "MATH", "PHSC", "LFSC", "LO"],
      {
        homeLanguage: "zu",
      },
    ),
    learner(3, "Thando", "Mahlangu", "2013-08-30", "G08", JUNIOR, { preferredName: "TJ" }),
    learner(4, "Lize", "Botha", "2008-11-03", "G12", ["HL", "FAL", "MLIT", "ACC", "BSTD", "LO"], {
      homeLanguage: "af",
    }),
    learner(
      5,
      "Sizwe",
      "Sithole",
      "2011-04-22",
      "G10",
      ["HL", "FAL", "MATH", "GEOG", "HIST", "LO"],
      {
        homeLanguage: "xh",
        learningMode: "online",
      },
    ),
    learner(6, "Jason", "Adams", "2011-01-15", "G10", ["HL", "FAL", "MATH", "CAT", "LO"]),
  ];
  const enrolment = (n: number, extra: Partial<DemoEnrolment> = {}): DemoEnrolment => ({
    id: `demo-enrolment-${n}`,
    learnerId: `demo-learner-${n}`,
    institutionId: GREENRIDGE,
    academicYear: "2026",
    status: "active",
    enrolledOn: "2026-01-14",
    endedOn: null,
    endedReason: null,
    ...extra,
  });
  const link = (n: number, guardianId: string, isPrimary = true): DemoLearnerGuardian => ({
    learnerId: `demo-learner-${n}`,
    guardianId,
    isPrimary,
  });
  return {
    learners,
    enrolments: [
      ...[1, 2, 3, 4, 5].map((n) => enrolment(n)),
      enrolment(6, {
        status: "withdrawn",
        endedOn: "2026-09-30",
        endedReason: "Family moved to Cape Town",
      }),
    ],
    learnerGuardians: [
      link(1, "demo-guardian-mpho"),
      link(1, "demo-guardian-bongani", false),
      link(2, "demo-guardian-mpho"),
      link(3, "demo-guardian-zanele"),
      link(4, "demo-guardian-pieter"),
      link(5, "demo-guardian-nomvula"),
      link(6, "demo-guardian-kevin"),
    ],
    consents: learners.map((l) => ({
      learnerId: l.id,
      granted: true,
      recordedAt: l.createdAt,
      source: "school",
    })),
  };
}

function m(
  id: string,
  institutionId: string,
  userId: string,
  role: MembershipRole,
  status: StaffStatus,
  title: string,
  grades: string[] = [],
): DemoMembership {
  return { id, institutionId, userId, role, status, title, grades };
}

function year(
  id: string,
  institutionId: string,
  label: string,
  startsOn: string,
  endsOn: string,
  isCurrent: boolean,
): DemoYear {
  return { id, institutionId, label, startsOn, endsOn, isCurrent };
}

/** The 2026 public-school terms. */
function termsFor(yearId: string): DemoTerm[] {
  const dates: [string, string][] = [
    ["2026-01-14", "2026-03-27"],
    ["2026-04-08", "2026-06-26"],
    ["2026-07-21", "2026-10-02"],
    ["2026-10-13", "2026-12-09"],
  ];
  return dates.map(([startsOn, endsOn], i) => ({
    id: `${yearId}-term-${i + 1}`,
    yearId,
    number: i + 1,
    startsOn,
    endsOn,
  }));
}

/** grade_levels as seeded by db/pending/P3-02-school-settings.sql. */
/** Greenridge's 2026 classes (P3-08), with Jason's history ending when he left. */
function demoClasses() {
  const year = "demo-year-g-2026";
  const cls = (
    id: string,
    gradeCode: string,
    name: string,
    capacity: number,
    room: string,
  ): DemoClass => ({
    id,
    institutionId: GREENRIDGE,
    academicYearId: year,
    gradeCode,
    name,
    capacity,
    room,
    status: "active",
  });
  const member = (
    n: number,
    classId: string,
    extra: Partial<DemoClassMembership> = {},
  ): DemoClassMembership => ({
    id: `demo-class-member-${n}`,
    classId,
    learnerId: `demo-learner-${n}`,
    institutionId: GREENRIDGE,
    startedOn: "2026-01-14",
    endedOn: null,
    endedReason: null,
    ...extra,
  });
  return {
    classes: [
      cls("demo-class-8a", "G08", "8A", 35, "B12"),
      cls("demo-class-9a", "G09", "9A", 35, "B14"),
      cls("demo-class-9b", "G09", "9B", 35, "B15"),
      cls("demo-class-10a", "G10", "10A", 32, "C03"),
      cls("demo-class-11a", "G11", "11A", 30, "C07"),
      cls("demo-class-12a", "G12", "12A", 30, "C09"),
    ],
    classMemberships: [
      member(1, "demo-class-9a", {
        endedOn: "2026-04-07",
        endedReason: "Balancing class sizes",
        id: "demo-class-member-1-old",
        classId: "demo-class-9b",
      }),
      member(1, "demo-class-9a", { startedOn: "2026-04-08" }),
      member(2, "demo-class-11a"),
      member(3, "demo-class-8a"),
      member(4, "demo-class-12a"),
      member(5, "demo-class-10a"),
      member(6, "demo-class-10a", {
        endedOn: "2026-09-30",
        endedReason: "Family moved to Cape Town",
      }),
    ],
  };
}

/** One handed-in answer waiting for Amina to mark (P7-02). */
function demoSubmissions(): DemoSubmission[] {
  const text = "1) 3/4  2) 5/8  3) 1 1/2. I used a number line for question 3.";
  const submittedAt = daysFromNow(-4);
  return [
    {
      id: "demo-submission-1",
      assignmentId: "demo-assignment-2",
      learnerId: "demo-learner-3",
      classId: "demo-class-8a",
      status: "submitted",
      version: 1,
      draftText: text,
      draftFiles: [],
      submittedAt,
      late: false,
      versions: [{ version: 1, submittedAt, late: false, text, files: [] }],
    },
  ];
}

/** A published Grade 9 Mathematics test and a draft quiz (P8-02). */
function demoAssessments(): DemoAssessment[] {
  const bank = demoQuestions();
  const copy = (ids: number[]): DemoAssessmentQuestion[] =>
    ids.map((n, i) => {
      const q = bank.find((b) => b.id === `demo-question-${n}`)!;
      return {
        id: `demo-aq-${n}-${i}`,
        sourceQuestionId: q.id,
        type: q.type,
        prompt: q.prompt,
        marks: q.marks,
        body: q.body,
      };
    });
  const testQuestions = copy([1, 2, 3, 4, 5, 6]);
  const instructions =
    "Answer every question. Show your working for the long answer. Calculators are allowed.";
  return [
    {
      id: "demo-assessment-1",
      institutionId: GREENRIDGE,
      gradeCode: "G09",
      subjectCode: "MATH",
      kind: "test",
      title: "Term 4 test: algebra and geometry",
      instructions,
      durationMinutes: 45,
      rules: {
        allow_back: true,
        shuffle_questions: false,
        shuffle_options: true,
        release: "manual",
      },
      status: "published",
      version: 1,
      publishedAt: daysFromNow(-2),
      ownerUserId: TEACHER,
      questions: testQuestions,
      versions: [
        {
          version: 1,
          publishedAt: daysFromNow(-2),
          content: {
            title: "Term 4 test: algebra and geometry",
            kind: "test",
            instructions,
            duration_minutes: 45,
            total_marks: testQuestions.reduce((n, q) => n + q.marks, 0),
            questions: testQuestions,
          },
        },
      ],
      updatedAt: daysFromNow(-2),
    },
    {
      id: "demo-assessment-2",
      institutionId: GREENRIDGE,
      gradeCode: "G09",
      subjectCode: "MATH",
      kind: "quiz",
      title: "Number warm-up quiz",
      instructions: "",
      durationMinutes: 15,
      rules: { allow_back: true, release: "on_submit" },
      status: "draft",
      version: 0,
      publishedAt: null,
      ownerUserId: TEACHER,
      questions: copy([3, 5]),
      versions: [],
      updatedAt: daysFromNow(-1),
    },
  ];
}

/** Sample Grade 9 Mathematics questions (P8-01). */
function demoQuestions(): DemoQuestion[] {
  const q = (
    n: number,
    type: DemoQuestion["type"],
    difficulty: DemoQuestion["difficulty"],
    topic: string,
    prompt: string,
    marks: number,
    body: Record<string, unknown>,
  ): DemoQuestion => ({
    id: `demo-question-${n}`,
    institutionId: GREENRIDGE,
    gradeCode: "G09",
    subjectCode: "MATH",
    topic,
    difficulty,
    type,
    prompt,
    marks,
    body,
    ownerUserId: TEACHER,
    archived: false,
    updatedAt: daysFromNow(-n),
  });
  return [
    q(1, "multiple_choice", "easy", "Algebra", "Solve 2x + 3 = 11.", 2, {
      options: [
        { text: "x = 4", correct: true },
        { text: "x = 7", correct: false },
        { text: "x = 8", correct: false },
      ],
    }),
    q(
      2,
      "numeric",
      "medium",
      "Geometry",
      "A square has sides of 3.5 cm. What is its area in cm²?",
      2,
      {
        value: 12.25,
        tolerance: 0.01,
      },
    ),
    q(3, "true_false", "easy", "Number", "Every prime number is odd.", 1, { answer: false }),
    q(
      4,
      "short_answer",
      "medium",
      "Geometry",
      "What do we call a triangle with all sides equal?",
      1,
      {
        accepted: ["equilateral", "equilateral triangle"],
      },
    ),
    q(5, "multiple_select", "medium", "Number", "Which of these are factors of 24?", 3, {
      options: [
        { text: "3", correct: true },
        { text: "5", correct: false },
        { text: "8", correct: true },
        { text: "12", correct: true },
      ],
    }),
    q(
      6,
      "long_answer",
      "hard",
      "Algebra",
      "Explain why the sum of two odd numbers is always even.",
      4,
      {
        guide: "Write the numbers as 2a+1 and 2b+1; the sum is 2(a+b+1).",
      },
    ),
  ];
}

/** Amina's sample assignments (P7-01), dated around today. */
function demoAssignments(): DemoAssignment[] {
  const task = (
    id: string,
    classId: string,
    title: string,
    instructions: string,
    release: number,
    due: number,
    status: DemoAssignment["status"] = "published",
  ): DemoAssignment => ({
    id,
    institutionId: GREENRIDGE,
    subjectCode: "MATH",
    title,
    instructions,
    maxMarks: 20,
    releaseAt: daysFromNow(release),
    dueAt: daysFromNow(due),
    status,
    cancelledReason: null,
    createdBy: TEACHER,
    targets: [{ classId, learnerIds: null }],
    files: [],
  });
  return [
    task(
      "demo-assignment-1",
      "demo-class-9a",
      "Linear equations worksheet",
      "Solve questions 1 to 10. Show your working.",
      -2,
      5,
    ),
    task(
      "demo-assignment-2",
      "demo-class-8a",
      "Fractions practice",
      "Complete the practice page.",
      -12,
      -3,
    ),
    task(
      "demo-assignment-3",
      "demo-class-9a",
      "Graphs investigation",
      "Plot the three functions and compare them.",
      3,
      12,
      "draft",
    ),
  ];
}

/** Greenridge's teaching assignments (P3-10). */
function demoTeaching(): DemoTeaching[] {
  const t = (
    id: string,
    classId: string,
    subjectCode: string,
    membershipId: string,
    extra: Partial<DemoTeaching> = {},
  ): DemoTeaching => ({
    id,
    institutionId: GREENRIDGE,
    classId,
    subjectCode,
    membershipId,
    role: "lead",
    canMark: true,
    startsOn: "2026-01-14",
    endsOn: null,
    endedReason: null,
    ...extra,
  });
  return [
    t("demo-teach-1", "demo-class-8a", "MATH", "demo-member-amina"),
    t("demo-teach-2", "demo-class-9a", "MATH", "demo-member-amina"),
    t("demo-teach-3", "demo-class-9b", "MATH", "demo-member-amina", { role: "co_teacher" }),
    t("demo-teach-4", "demo-class-10a", "PHSC", "demo-member-sibusiso"),
    t("demo-teach-5", "demo-class-11a", "PHSC", "demo-member-sibusiso"),
    t("demo-teach-6", "demo-class-12a", "HL", "demo-member-priya", {
      endsOn: "2026-11-01",
      endedReason: "Suspended",
    }),
  ];
}

/** Greenridge's subject offering (P3-09), including its own Robotics. */
function demoSubjects() {
  const junior = ["HL", "FAL", "MATH", "NS", "SS", "TECH", "EMS", "LO", "CA", "SROBOTICS"];
  const fet = [
    "HL",
    "FAL",
    "MATH",
    "MLIT",
    "PHSC",
    "LFSC",
    "GEOG",
    "HIST",
    "ACC",
    "BSTD",
    "CAT",
    "LO",
  ];
  const offering = [
    ...["G08", "G09"].flatMap((g) =>
      junior.map((c) => ({ institutionId: GREENRIDGE, subjectCode: c, gradeCode: g })),
    ),
    ...["G10", "G11", "G12"].flatMap((g) =>
      fet.map((c) => ({ institutionId: GREENRIDGE, subjectCode: c, gradeCode: g })),
    ),
  ];
  return {
    ownSubjects: [{ code: "SROBOTICS", name: "Robotics", institutionId: GREENRIDGE }],
    offering,
    classSubjects: [
      ...["demo-class-8a", "demo-class-9a", "demo-class-9b"].flatMap((classId) =>
        junior.filter((c) => c !== "SROBOTICS").map((subjectCode) => ({ classId, subjectCode })),
      ),
    ],
  };
}

/** The CAPS subject catalogue, as seeded by db/pending/P3-05-learners.sql. */
export const DEMO_SUBJECTS = [
  { code: "HL", name: "Home Language", phases: ["foundation", "intermediate", "senior", "fet"] },
  {
    code: "FAL",
    name: "First Additional Language",
    phases: ["foundation", "intermediate", "senior", "fet"],
  },
  { code: "SAL", name: "Second Additional Language", phases: ["intermediate", "senior"] },
  { code: "MATH", name: "Mathematics", phases: ["foundation", "intermediate", "senior", "fet"] },
  { code: "MLIT", name: "Mathematical Literacy", phases: ["fet"] },
  { code: "TMATH", name: "Technical Mathematics", phases: ["fet"] },
  { code: "LSK", name: "Life Skills", phases: ["foundation", "intermediate"] },
  { code: "NST", name: "Natural Sciences and Technology", phases: ["intermediate"] },
  { code: "SS", name: "Social Sciences", phases: ["intermediate", "senior"] },
  { code: "NS", name: "Natural Sciences", phases: ["senior"] },
  { code: "TECH", name: "Technology", phases: ["senior"] },
  { code: "EMS", name: "Economic and Management Sciences", phases: ["senior"] },
  { code: "CA", name: "Creative Arts", phases: ["senior"] },
  { code: "LO", name: "Life Orientation", phases: ["senior", "fet"] },
  { code: "PHSC", name: "Physical Sciences", phases: ["fet"] },
  { code: "LFSC", name: "Life Sciences", phases: ["fet"] },
  { code: "GEOG", name: "Geography", phases: ["fet"] },
  { code: "HIST", name: "History", phases: ["fet"] },
  { code: "ACC", name: "Accounting", phases: ["fet"] },
  { code: "BSTD", name: "Business Studies", phases: ["fet"] },
  { code: "ECON", name: "Economics", phases: ["fet"] },
  { code: "CAT", name: "Computer Applications Technology", phases: ["fet"] },
  { code: "IT", name: "Information Technology", phases: ["fet"] },
  { code: "EGD", name: "Engineering Graphics and Design", phases: ["fet"] },
  { code: "AGRS", name: "Agricultural Sciences", phases: ["fet"] },
  { code: "TOUR", name: "Tourism", phases: ["fet"] },
  { code: "CSTD", name: "Consumer Studies", phases: ["fet"] },
  { code: "VA", name: "Visual Arts", phases: ["fet"] },
  { code: "DRAM", name: "Dramatic Arts", phases: ["fet"] },
];

export const DEMO_GRADE_LEVELS = [
  { code: "G00", label: "Grade R", phase: "foundation" },
  { code: "G01", label: "Grade 1", phase: "foundation" },
  { code: "G02", label: "Grade 2", phase: "foundation" },
  { code: "G03", label: "Grade 3", phase: "foundation" },
  { code: "G04", label: "Grade 4", phase: "intermediate" },
  { code: "G05", label: "Grade 5", phase: "intermediate" },
  { code: "G06", label: "Grade 6", phase: "intermediate" },
  { code: "G07", label: "Grade 7", phase: "senior" },
  { code: "G08", label: "Grade 8", phase: "senior" },
  { code: "G09", label: "Grade 9", phase: "senior" },
  { code: "G10", label: "Grade 10", phase: "fet" },
  { code: "G11", label: "Grade 11", phase: "fet" },
  { code: "G12", label: "Grade 12", phase: "fet" },
  { code: "MATRIC_REWRITE", label: "Matric rewrite", phase: "adult" },
  { code: "MATRIC_UPGRADE", label: "Matric upgrade", phase: "adult" },
  { code: "EXAM_PREP", label: "Exam preparation", phase: "adult" },
] as const;

/** Greenridge's sample library (P5-01). Links point at example.test, which never resolves. */
function demoResources(): Pick<DemoState, "resources" | "resourceFolders"> {
  const r = (
    id: string,
    title: string,
    details: Partial<DemoResource> & Pick<DemoResource, "gradeCode" | "subjectCode">,
  ): DemoResource => ({
    id,
    institutionId: GREENRIDGE,
    folderId: null,
    title,
    description: null,
    kind: "notes",
    topic: null,
    linkUrl: null,
    audience: "learners",
    ownerUserId: TEACHER,
    archived: false,
    updatedAt: "2026-11-20T09:00:00Z",
    ...details,
  });
  return {
    resourceFolders: [
      {
        id: "demo-folder-g9-maths",
        institutionId: GREENRIDGE,
        name: "Grade 9 Mathematics",
        gradeCode: "G09",
        subjectCode: "MATH",
        createdBy: TEACHER,
      },
      {
        id: "demo-folder-exams",
        institutionId: GREENRIDGE,
        name: "Exam preparation",
        gradeCode: null,
        subjectCode: null,
        createdBy: HEAD,
      },
    ],
    resources: [
      r("demo-resource-1", "Algebraic expressions: lesson notes", {
        licence: "own_work",
        copyrightHolder: "Greenridge Learning Centre",
        approvedAt: "2026-11-28T08:00:00Z",
        notes: "Expand brackets first, then collect like terms.\n\nExample: 3(x + 2) = 3x + 6.",
        file: {
          id: "demo-file-1",
          path: "demo/greenridge/algebra-notes.pdf",
          name: "Algebra notes.pdf",
          type: "application/pdf",
          size: 48_213,
        },
        gradeCode: "G09",
        subjectCode: "MATH",
        folderId: "demo-folder-g9-maths",
        topic: "Algebra",
        description: "Notes and worked examples from this week's lessons.",
        linkUrl: "https://resources.example.test/g9-algebra-notes",
        updatedAt: "2026-11-27T10:00:00Z",
      }),
      r("demo-resource-2", "Algebra practice worksheet", {
        gradeCode: "G09",
        subjectCode: "MATH",
        folderId: "demo-folder-g9-maths",
        kind: "worksheet",
        topic: "Algebra",
        updatedAt: "2026-11-25T10:00:00Z",
      }),
      r("demo-resource-3", "Algebra worksheet memo", {
        gradeCode: "G09",
        subjectCode: "MATH",
        folderId: "demo-folder-g9-maths",
        kind: "memo",
        topic: "Algebra",
        audience: "staff",
        description: "Answers for teachers only.",
      }),
      r("demo-resource-4", "Linear equations: worked examples", {
        gradeCode: "G08",
        subjectCode: "MATH",
        kind: "study_guide",
        topic: "Equations",
      }),
      r("demo-resource-5", "Energy transfer practical", {
        gradeCode: "G09",
        subjectCode: "NS",
        kind: "worksheet",
        topic: "Energy",
        ownerUserId: HEAD,
        updatedAt: "2026-11-18T10:00:00Z",
      }),
      r("demo-resource-6", "November 2025 Physical Sciences paper 1", {
        gradeCode: "G12",
        subjectCode: "PHSC",
        folderId: "demo-folder-exams",
        kind: "past_paper",
        ownerUserId: TEACHER_2,
        linkUrl: "https://resources.example.test/phsc-p1-2025",
      }),
    ],
  };
}

/** Greenridge's published material (P5-04): Ayanda's class, 9A, sees these. */
function demoPublications(): DemoResourcePublication[] {
  const live = (resourceId: string, classId: string): DemoResourcePublication => ({
    resourceId,
    classId,
    publishAt: "2026-11-20T06:00:00Z",
    unpublishAt: null,
  });
  return [
    live("demo-resource-1", "demo-class-9a"),
    live("demo-resource-1", "demo-class-9b"),
    live("demo-resource-2", "demo-class-9a"),
    live("demo-resource-5", "demo-class-9a"),
    live("demo-resource-4", "demo-class-8a"),
  ];
}

/** A sample paper (P5-05); the demo generates its PDF when opened. */
function demoQuestionPapers(): DemoQuestionPaper[] {
  return [
    {
      id: "demo-paper-1",
      institutionId: GREENRIDGE,
      title: "Grade 9 Mathematics June examination",
      gradeCode: "G09",
      subjectCode: "MATH",
      examYear: 2026,
      paperLabel: "Paper 1",
      source: "Greenridge Learning Centre",
      licence: "own_work",
      copyrightHolder: "Greenridge Learning Centre",
      approvedAt: "2026-06-10T08:00:00Z",
      pageCount: 1,
      archived: false,
      ownerUserId: TEACHER,
      createdAt: "2026-06-02T08:00:00Z",
      files: [
        {
          path: "demo/greenridge/g9-maths-june.pdf",
          name: "G9 Maths June 2026.pdf",
          type: "application/pdf",
          size: 91_204,
        },
      ],
    },
  ];
}

/** Amina's sample board (P5-08). */
function demoWhiteboards(): DemoWhiteboard[] {
  return [
    {
      id: "demo-board-1",
      institutionId: GREENRIDGE,
      ownerUserId: TEACHER,
      title: "Grade 9 algebra: expanding brackets",
      shared: false,
      archived: false,
      updatedAt: "2026-11-27T10:30:00Z",
      pages: [
        {
          id: "demo-board-page-1",
          version: 1,
          items: [
            {
              id: "t1",
              type: "text",
              color: "#111827",
              size: 8,
              x: 80,
              y: 120,
              text: "3(x + 2) = ?",
            },
            {
              id: "a1",
              type: "arrow",
              color: "#1d4ed8",
              size: 4,
              x1: 150,
              y1: 150,
              x2: 320,
              y2: 250,
            },
            { id: "t2", type: "text", color: "#15803d", size: 8, x: 340, y: 280, text: "3x + 6" },
          ],
        },
      ],
    },
  ];
}
