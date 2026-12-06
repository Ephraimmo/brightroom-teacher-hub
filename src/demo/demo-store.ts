/**
 * Demo mode's stand-in for the database. Each function mirrors one in
 * src/lib, with the same arguments and results, and applies the main rules of
 * the db/pending SQL (who may do what, required reasons, duplicates, error
 * codes) so the screens behave as they will for real.
 *
 * Changes are kept in this tab's sessionStorage until "Reset demo data" or
 * the tab closes. Nothing is ever sent to the server.
 */
import type { AccountStatus } from "@/domain/account-status";
import type { AuditEntry } from "@/domain/audit";
import { validateGuardian, type GuardianField, type GuardianForm } from "@/domain/guardians";
import { formatLearnerNumber } from "@/domain/learner-number";
import { LINK_CODE_ALPHABET, normalizeLinkCode } from "@/domain/link-codes";
import {
  importErrorMessage,
  type CleanImportRow,
  type ImportResult,
} from "@/domain/learner-import";
import type { Relationship } from "@/domain/guardians";
import { ageOn, subjectsForGrade, type LearnerForm, type Subject } from "@/domain/learners";
import type { MfaInfo } from "@/hooks/use-mfa";
import type { PlatformRole } from "@/domain/permissions";
import type { PlatformSummary } from "@/domain/platform-dashboard";
import type { SchoolSummary } from "@/domain/school-dashboard";
import type { LearningOverview } from "@/domain/learner-dashboard";
import {
  splitTarget,
  validateResource,
  type ResourceForm,
  type ResourceTarget,
} from "@/domain/resources";
import type { MyResource, ResourceFilter, ResourceFolder, SchoolResource } from "@/lib/resources";
import type { ClassPublication, PublicationSummary } from "@/lib/publishing";
import type { QuestionPaper } from "@/lib/question-papers";
import type { AnnotationLayer, PageRef } from "@/lib/annotations";
import type { Whiteboard, WhiteboardPage } from "@/lib/whiteboards";
import { nextPeriodEnd } from "@/domain/plans";
import type { PaymentRecord, ReconciliationRow } from "@/lib/payments/payments";
import { mergeProgress, type ProgressTick } from "@/domain/offline";
import type { ItemKind, LibraryFilter, LibraryItem } from "@/lib/library";
import { licenceProblems, type LicenceForm } from "@/domain/library";
import { parseItems, type DrawItem } from "@/domain/drawing";
import { paperFilesProblem, validatePaper, type PaperForm } from "@/domain/question-papers";
import { normalizeSaMobile, validateProfile, type ProfileForm } from "@/domain/profile";
import {
  groupPeriods,
  validateTerm,
  validateYear,
  type AcademicYear,
  type PeriodRow,
  type Policies,
  type TermForm,
  type YearForm,
} from "@/domain/school-settings";
import {
  isEmail,
  normalizeSaPhone,
  validateSchool,
  type InstitutionStatus,
  type MembershipRole,
  type SchoolForm,
} from "@/domain/schools";
import type { FoundUser, RoleChange } from "@/lib/admin-people";
import type { AuditQuery } from "@/lib/admin-audit";
import type { Guardian, GuardianInvitation } from "@/lib/guardians";
import type { LearnerDetail, LearnerSummary, MyChild } from "@/lib/learners";
import type { IssuedCode, LinkResult, OpenCode } from "@/lib/link-codes";
import type { PastImport, ReportLine } from "@/lib/learner-import";
import type { ClassHistoryEntry, ClassListEntry, SchoolClass } from "@/lib/classes";
import type { MySubject, OfferedSubject } from "@/lib/subjects";
import type { ClassTeaching, MyTeaching, TaughtLearner, TeachingRole } from "@/lib/teaching";
import type { LearnerProfile, ProfileView } from "@/lib/learner-profile";
import type { FamilyChild } from "@/domain/family-dashboard";
import type { TeachingAlert } from "@/lib/teacher-dashboard";
import type { LearnerAssignment, TeacherAssignment } from "@/lib/assignments";
import type { MySubmission } from "@/lib/submissions";
import type { Marking, Result } from "@/lib/marking";
import type { AssignmentProgress, HomeworkItem } from "@/lib/homework";
import type { Question, QuestionFilter } from "@/lib/questions";
import type { Assessment } from "@/lib/assessments";
import type { MySitting, Sitting } from "@/lib/sittings";
import type { ExamAnswer, ExamPaper, PaperQuestion } from "@/domain/exams";
import { autoMark } from "@/domain/auto-marking";
import type { SittingResult } from "@/lib/exam-results";
import type { AttemptMarking } from "@/lib/exam-marking";
import type { ExamResults } from "@/lib/exam-reports";
import type { AttemptEventKind, DeviceEvent, SittingMonitor } from "@/lib/exam-integrity";
import { achievementLevel, percentOf } from "@/domain/results";
import { sittingAccess } from "@/domain/sittings";
import { validateAssessment, type AssessmentForm } from "@/domain/assessments";
import {
  bodyFromForm,
  validateQuestion,
  type QuestionBody,
  type QuestionForm,
} from "@/domain/questions";
import { homeworkState } from "@/domain/homework";
import { rubricProblem, rubricTotal, type RubricRow } from "@/domain/marking";
import { submissionOpen } from "@/domain/submissions";
import { instantFromLocal, validateAssignment, type AssignmentForm } from "@/domain/assignments";
import type { ClassForm } from "@/domain/classes";
import type { MyProfile } from "@/lib/profile-service";
import type { SchoolDetailsForm, SchoolSettings, GradeLevel } from "@/lib/school-settings";
import type { Institution, MyInvitation, MySchool } from "@/lib/schools";
import type { OpenInvitation, StaffMember } from "@/lib/staff";
import {
  categoryInfo,
  CHANNELS,
  NOTICE_HOURLY_LIMIT,
  NOTIFICATION_CATEGORIES,
  planDeliveries,
  preferenceFor,
  prefKey,
  validateNotice,
  type NoticeForm,
  type NotificationCategory,
  type NotificationChannel,
  type Preferences,
} from "@/domain/notifications";
import type {
  AppNotification,
  NotificationPage,
  PreferenceRow,
  SentNotice,
} from "@/lib/notifications";

import type { DemoNotification } from "./demo-notification-data";
import type { DemoCalendarEvent, DemoSlot } from "./demo-timetable-data";
import type { DemoConversation } from "./demo-messaging-data";
import type { DemoMeetingSlot } from "./demo-meetings-data";
import type { DemoLiveLesson, DemoLiveParticipant } from "./demo-live-lessons-data";
import {
  joinWindow,
  LATE_AFTER_MINUTES,
  learnerJoinDenial,
  type HandState,
  type JoinState,
  type RosterEntry,
} from "@/domain/join-lesson";
import type { LessonRoomAccess } from "@/lib/join-lesson";
import type { ModerationAction } from "@/lib/video.functions";
import { summarizeAttendance, type AttendanceRow } from "@/domain/attendance";
import type { LessonBoardChoice, LiveBoardState } from "@/lib/live-board";
import type { LessonRecording, RecordingState } from "@/domain/recording";
import {
  ANSWER_MAX,
  CHAT_MAX,
  CHAT_PER_MINUTE,
  type ChatKind,
  type ChatMessage,
  type ChatState,
} from "@/domain/live-chat";
import {
  lessonStart,
  overlaps,
  validateLiveLesson,
  type LiveLessonForm,
  type LiveLessonRelation,
} from "@/domain/live-lessons";
import type { LiveLesson } from "@/lib/live-lessons";
import type { DemoSubscription } from "./demo-subscriptions-data";
import { evaluateLearnerAccess } from "@/domain/learner-access";
import {
  canLiftSuspension,
  createSuspension,
  openSuspensionsFor,
  type LearnerSuspension,
} from "@/domain/learner-suspensions";
import type { LearnerAccessView, SuspensionHistoryEntry } from "@/domain/parent-suspension";
import {
  isLive,
  type LearnerSubscriptionView,
  type SubscriptionEventType,
  type SubscriptionHistoryEntry,
} from "@/domain/subscriptions";
import {
  featuresOf,
  parsePriceCents,
  planCoversGrade,
  validatePlan,
  type Plan,
  type PlanForm,
} from "@/domain/plans";
import {
  rangesOverlap,
  slotInstant,
  validateMeetingSlot,
  type MeetingSlotForm,
} from "@/domain/meetings";
import type { AvailableMeeting, MeetingSlot, MyMeeting } from "@/lib/meetings";
import {
  hasContactDetails,
  MESSAGE_MAX,
  MESSAGES_PER_10_MIN,
  validateAnnouncement,
  type AnnouncementForm,
  type ConversationKind,
} from "@/domain/messaging";
import type {
  ClassAnnouncement,
  Conversation,
  Message,
  MessageContact,
  MessageReport,
} from "@/lib/messaging";
import {
  addDays,
  daysBetween,
  DEFAULT_TIMEZONE,
  findClash,
  lessonDates,
  localToInstant,
  MAX_RANGE_DAYS,
  validateEvent,
  validateSlot,
  type EventForm,
  type SlotForm,
  type SlotTimes,
} from "@/domain/timetable";
import type { CalendarEvent, Lesson, LessonRelation, TimetableSlot } from "@/lib/timetable";
import {
  createDemoSeed,
  DEMO_GRADE_LEVELS,
  DEMO_SUBJECTS,
  type DemoClass,
  type DemoLearner,
  type DemoAuditEntry,
  type DemoGuardian,
  type DemoState,
  type DemoResource,
  type DemoUser,
} from "./demo-data";
import { demoUserId } from "./demo-session";
import { attentionReasons } from "@/domain/analytics";
import {
  normaliseCertificateCode,
  type CertificateKind,
  type ReportFigures,
} from "@/domain/reports";
import type { Certificate, CertificateCheck, IssueInput, LearnerReport } from "@/lib/reports";
import type {
  ClassAnalytics,
  ClassLearnerAnalytics,
  LearnerAnalytics,
  Period as AnalyticsPeriod,
  SchoolAnalytics as SchoolAnalyticsResult,
} from "@/lib/analytics";

const DATA_KEY = "learnbridge.demo.data";
const AUDIT_PAGE_SIZE = 50;

// ---------------------------------------------------------------------------
// State

let cache: DemoState | null = null;

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

function state(): DemoState {
  if (cache) return cache;
  const raw = storage()?.getItem(DATA_KEY);
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as DemoState;
      if (parsed.version === 34) return (cache = parsed);
    } catch {
      // Unreadable: start again from the sample data.
    }
  }
  cache = createDemoSeed();
  return cache;
}

function save() {
  try {
    storage()?.setItem(DATA_KEY, JSON.stringify(state()));
  } catch {
    // Storage full or blocked: changes last until the page reloads.
  }
}

/** Put the sample data back as it started. */
export function resetDemoData(): void {
  cache = createDemoSeed();
  avatarUrls.clear();
  save();
}

/** Drop the in-memory copy, so the next read comes from sessionStorage (as after a reload). */
export function reloadDemoData(): void {
  cache = null;
}

/** Forget demo changes (when leaving demo mode). */
export function clearDemoData(): void {
  cache = null;
  avatarUrls.clear();
  storage()?.removeItem(DATA_KEY);
}

/** Run a change and save it. */
function change<T>(fn: (s: DemoState) => T): T {
  const result = fn(state());
  save();
  return result;
}

const read = <T>(fn: (s: DemoState) => T): T => fn(state());

// ---------------------------------------------------------------------------
// Errors shaped like the database's (code, message, hint)

function fail(code: string, message: string, hint?: string): never {
  throw Object.assign(new Error(message), { code, ...(hint ? { hint } : {}) });
}
const notAllowed = () => fail("42501", "permission denied");
const notFound = () => fail("LBR03", "Not found");
/** Same rule as require_reason() in the SQL: at least 3 characters. */
function needReason(reason: string) {
  if (reason.trim().length < 3) fail("LBR02", "A reason is required");
}

// ---------------------------------------------------------------------------
// Who is acting

function me(s: DemoState): DemoUser {
  const id = demoUserId();
  return s.users.find((u) => u.id === id) ?? notAllowed();
}

const isActive = (u: DemoUser) => u.accountStatus === "active";
const isPlatformAdmin = (u: DemoUser) => isActive(u) && u.globalRoles.includes("platform_admin");

function requirePlatform(s: DemoState): DemoUser {
  const u = me(s);
  return isPlatformAdmin(u) ? u : notAllowed();
}

function schoolRoleOf(s: DemoState, u: DemoUser, institutionId: string): MembershipRole | null {
  if (!isActive(u)) return null;
  const school = s.schools.find((x) => x.id === institutionId);
  if (school?.status !== "active") return null;
  const membership = s.memberships.find(
    (m) => m.institutionId === institutionId && m.userId === u.id && m.status === "active",
  );
  return membership?.role ?? null;
}

/** A platform admin or this school's admin; returns how they're acting. */
function requireSchoolAdmin(s: DemoState, institutionId: string) {
  const u = me(s);
  if (isPlatformAdmin(u)) return { u, actorRole: "platform_admin" };
  if (schoolRoleOf(s, u, institutionId) === "school_admin") return { u, actorRole: "school_admin" };
  return notAllowed();
}

function requireMember(s: DemoState, institutionId: string): DemoUser {
  const u = me(s);
  if (isPlatformAdmin(u) || schoolRoleOf(s, u, institutionId)) return u;
  return notAllowed();
}

function log(
  s: DemoState,
  actor: { u: DemoUser; actorRole: string },
  entry: Omit<DemoAuditEntry, "id" | "occurredAt" | "actorEmail" | "actorRole">,
) {
  const id = s.audit.reduce((max, e) => Math.max(max, e.id), 0) + 1;
  s.audit.push({
    ...entry,
    id,
    occurredAt: new Date().toISOString(),
    actorEmail: actor.u.email,
    actorRole: actor.actorRole,
  });
}

function newId(s: DemoState, kind: string): string {
  s.nextId += 1;
  return `demo-${kind}-${s.nextId}`;
}

const emailOf = (s: DemoState, userId: string | null) =>
  s.users.find((u) => u.id === userId)?.email ?? null;

// ---------------------------------------------------------------------------
// The signed-in demo person

export const demoUser = () =>
  read((s) => {
    const u = s.users.find((x) => x.id === demoUserId());
    return u ? { id: u.id, email: u.email } : null;
  });

/** my_roles(): direct roles, school roles and claimed parent records. */
export const myRoles = async (): Promise<PlatformRole[]> =>
  read((s) => {
    const u = me(s);
    if (!isActive(u)) return [];
    const roles = new Set<PlatformRole>(u.globalRoles);
    for (const m of s.memberships) {
      if (m.userId === u.id && schoolRoleOf(s, u, m.institutionId) === m.role) roles.add(m.role);
    }
    const parent = s.guardians.some(
      (g) =>
        g.userId === u.id &&
        g.status === "active" &&
        s.schools.find((x) => x.id === g.institutionId)?.status === "active",
    );
    if (parent) roles.add("parent");
    return [...roles];
  });

export const myAccountStatus = async (): Promise<AccountStatus> => read((s) => me(s).accountStatus);

/** Demo accounts count as already past two-step sign-in. */
export const myMfa = async (): Promise<MfaInfo> =>
  read((s) => {
    const count = Math.max(me(s).mfaFactors, 1);
    return {
      currentLevel: "aal2",
      nextLevel: "aal2",
      verifiedFactors: count,
      factors: Array.from({ length: count }, (_, i) => ({
        id: `demo-factor-${i + 1}`,
        friendlyName: i === 0 ? "Authenticator app (demo)" : "Backup authenticator (demo)",
        createdAt: "2026-01-10T08:00:00Z",
      })),
    };
  });

// ---------------------------------------------------------------------------
// Admin → People (P2-03, P2-05, P2-06)

export const findUserByEmail = async (email: string): Promise<FoundUser | null> =>
  read((s) => {
    requirePlatform(s);
    const target = s.users.find((u) => u.email === email.trim().toLowerCase());
    return target
      ? {
          userId: target.id,
          email: target.email,
          fullName: target.fullName,
          roles: [...target.globalRoles],
        }
      : null;
  });

export const grantRole = async ({ userId, role, reason }: RoleChange): Promise<boolean> =>
  change((s) => {
    const u = requirePlatform(s);
    needReason(reason);
    const target = s.users.find((x) => x.id === userId) ?? notFound();
    if (target.globalRoles.includes(role)) return false;
    target.globalRoles.push(role);
    notifyRoleGranted(s, target.id, role);
    log(
      s,
      { u, actorRole: "platform_admin" },
      {
        action: "role.grant",
        entityType: "user",
        entityId: userId,
        targetEmail: target.email,
        before: null,
        after: { role },
        reason: reason.trim(),
        institutionId: null,
      },
    );
    return true;
  });

export const revokeRole = async ({ userId, role, reason }: RoleChange): Promise<boolean> =>
  change((s) => {
    const u = requirePlatform(s);
    needReason(reason);
    if (userId === u.id && role === "platform_admin") {
      fail("LBR01", "You can't remove your own platform administrator role");
    }
    const target = s.users.find((x) => x.id === userId) ?? notFound();
    if (!target.globalRoles.includes(role)) return false;
    target.globalRoles = target.globalRoles.filter((r) => r !== role);
    log(
      s,
      { u, actorRole: "platform_admin" },
      {
        action: "role.revoke",
        entityType: "user",
        entityId: userId,
        targetEmail: target.email,
        before: { role },
        after: null,
        reason: reason.trim(),
        institutionId: null,
      },
    );
    return true;
  });

export const getAccountStatus = async (userId: string): Promise<AccountStatus> =>
  read((s) => {
    requirePlatform(s);
    return s.users.find((x) => x.id === userId)?.accountStatus ?? "active";
  });

const STATUS_ACTIONS: Record<AccountStatus, string> = {
  active: "account.reactivate",
  suspended: "account.suspend",
  deactivated: "account.deactivate",
};

export const setAccountStatus = async (
  userId: string,
  status: AccountStatus,
  reason: string,
): Promise<boolean> =>
  change((s) => {
    const u = requirePlatform(s);
    needReason(reason);
    if (userId === u.id) fail("LBR20", "You can't change your own account");
    const target = s.users.find((x) => x.id === userId) ?? notFound();
    if (target.accountStatus === status) return false;
    const before = target.accountStatus;
    target.accountStatus = status;
    log(
      s,
      { u, actorRole: "platform_admin" },
      {
        action: STATUS_ACTIONS[status],
        entityType: "user",
        entityId: userId,
        targetEmail: target.email,
        before: { status: before },
        after: { status },
        reason: reason.trim(),
        institutionId: null,
      },
    );
    return true;
  });

export const getMfaFactorCount = async (userId: string): Promise<number> =>
  read((s) => {
    requirePlatform(s);
    return s.users.find((x) => x.id === userId)?.mfaFactors ?? 0;
  });

export const resetMfa = async (userId: string, reason: string): Promise<number> =>
  change((s) => {
    const u = requirePlatform(s);
    needReason(reason);
    if (userId === u.id) fail("LBR20", "You can't reset your own two-step sign-in");
    const target = s.users.find((x) => x.id === userId) ?? notFound();
    const removed = target.mfaFactors;
    target.mfaFactors = 0;
    log(
      s,
      { u, actorRole: "platform_admin" },
      {
        action: "mfa.reset",
        entityType: "user",
        entityId: userId,
        targetEmail: target.email,
        before: { factors: removed },
        after: { factors: 0 },
        reason: reason.trim(),
        institutionId: null,
      },
    );
    return removed;
  });

// ---------------------------------------------------------------------------
// Admin → Audit log (P2-05)

export const loadAuditPage = async ({
  group,
  userId,
  beforeId,
}: AuditQuery): Promise<AuditEntry[]> =>
  read((s) => {
    requirePlatform(s);
    const email = emailOf(s, userId);
    return s.audit
      .filter((e) => !group || e.action.startsWith(group))
      .filter(
        (e) =>
          !userId || e.entityId === userId || e.actorEmail === email || e.targetEmail === email,
      )
      .filter((e) => beforeId === null || e.id < beforeId)
      .sort((a, b) => b.id - a.id)
      .slice(0, AUDIT_PAGE_SIZE)
      .map(({ institutionId: _school, ...entry }) => entry);
  });

// ---------------------------------------------------------------------------
// Admin → Home, the platform dashboard (P4-01)

/** admin_platform_summary(): counts only, worked out like the SQL. */
export const platformSummary = async (): Promise<PlatformSummary> =>
  read((s) => {
    requirePlatform(s);
    const now = Date.now();
    const within = (iso: string | undefined, days: number) =>
      iso !== undefined && now - Date.parse(iso) <= days * 86_400_000;
    const schoolActive = (id: string) => s.schools.find((x) => x.id === id)?.status === "active";

    // Who holds which role, as my_roles() works it out.
    const holders = new Map<string, Set<PlatformRole>>();
    const hold = (userId: string, role: PlatformRole) =>
      holders.set(userId, (holders.get(userId) ?? new Set()).add(role));
    for (const u of s.users) for (const r of u.globalRoles) hold(u.id, r);
    for (const m of s.memberships) {
      if (m.status === "active" && schoolActive(m.institutionId)) hold(m.userId, m.role);
    }
    for (const g of s.guardians) {
      if (g.userId && g.status === "active" && schoolActive(g.institutionId)) {
        hold(g.userId, "parent");
      }
    }
    for (const l of s.learners) if (l.userId) hold(l.userId, "learner");

    const active = s.users.filter(isActive);
    const roleCount = (role: PlatformRole) =>
      active.filter((u) => holders.get(u.id)?.has(role)).length;
    const privileged = active.filter((u) => {
      const roles = holders.get(u.id);
      return roles?.has("platform_admin") || roles?.has("school_admin");
    });
    const openInvitations = s.invitations.filter(
      (i) => i.status === "open" && Date.parse(i.expiresAt) > now,
    );
    const enrolledIn = (learnerId: string) =>
      s.enrolments.some((e) => e.learnerId === learnerId && e.status === "active");
    const auditTimes = s.audit.map((e) => e.occurredAt).sort();

    return {
      generatedAt: new Date(now).toISOString(),
      accounts: {
        total: s.users.length,
        active: active.length,
        suspended: s.users.filter((u) => u.accountStatus === "suspended").length,
        deactivated: s.users.filter((u) => u.accountStatus === "deactivated").length,
        newLast30Days: s.users.filter((u) => within(u.createdAt, 30)).length,
        withoutRole: active.filter((u) => !holders.get(u.id)?.size).length,
      },
      roles: {
        platform_admin: roleCount("platform_admin"),
        school_admin: roleCount("school_admin"),
        teacher: roleCount("teacher"),
        parent: roleCount("parent"),
        learner: roleCount("learner"),
      },
      security: {
        privileged: privileged.length,
        privilegedWithoutMfa: privileged.filter((u) => u.mfaFactors === 0).length,
      },
      schools: {
        total: s.schools.length,
        pending: s.schools.filter((x) => x.status === "pending").length,
        active: s.schools.filter((x) => x.status === "active").length,
        suspended: s.schools.filter((x) => x.status === "suspended").length,
        closed: s.schools.filter((x) => x.status === "closed").length,
        newLast30Days: s.schools.filter((x) => within(x.createdAt, 30)).length,
      },
      invitations: {
        open: openInvitations.length,
        expiringSoon: openInvitations.filter((i) => Date.parse(i.expiresAt) < now + 3 * 86_400_000)
          .length,
      },
      learners: {
        total: s.learners.length,
        enrolled: s.learners.filter((l) => enrolledIn(l.id)).length,
        withLogin: s.learners.filter((l) => l.userId).length,
        withoutParent: s.learners.filter(
          (l) => !s.learnerGuardians.some((lg) => lg.learnerId === l.id),
        ).length,
      },
      classes: s.classes.filter((c) => c.status === "active").length,
      activity: {
        last24Hours: s.audit.filter((e) => within(e.occurredAt, 1)).length,
        last7Days: s.audit.filter((e) => within(e.occurredAt, 7)).length,
        lastChangeAt: auditTimes[auditTimes.length - 1] ?? null,
      },
      institutions: [...s.schools]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((x) => ({
          id: x.id,
          name: x.name,
          type: x.type,
          status: x.status,
          province: x.province,
          createdAt: x.createdAt,
          staff: new Set(
            s.memberships
              .filter((m) => m.institutionId === x.id && m.status === "active")
              .map((m) => m.userId),
          ).size,
          learners: s.enrolments.filter((e) => e.institutionId === x.id && e.status === "active")
            .length,
          classes: s.classes.filter((c) => c.institutionId === x.id && c.status === "active")
            .length,
        })),
    };
  });

// ---------------------------------------------------------------------------
// School → Home, the school dashboard (P4-02)

/** school_dashboard_summary(): one school's counts, worked out like the SQL. */
export const schoolSummary = async (institutionId: string): Promise<SchoolSummary> =>
  read((s) => {
    requireSchoolAdmin(s, institutionId);
    const now = Date.now();
    const daysAgo = (iso: string | null | undefined) =>
      iso ? (now - Date.parse(iso)) / 86_400_000 : Infinity;
    const year = s.years.find((y) => y.institutionId === institutionId && y.isCurrent) ?? null;

    const enrolments = s.enrolments.filter((e) => e.institutionId === institutionId);
    const enrolled = enrolments
      .filter((e) => e.status === "active")
      .flatMap((e) => {
        const l = s.learners.find((x) => x.id === e.learnerId);
        return l ? [{ learner: l, enrolledOn: e.enrolledOn }] : [];
      });
    const placed = new Set(
      s.classMemberships
        .filter((m) => m.institutionId === institutionId && m.endedOn === null)
        .map((m) => m.learnerId),
    );
    const hasParent = (learnerId: string) =>
      s.learnerGuardians.some(
        (lg) =>
          lg.learnerId === learnerId &&
          s.guardians.some(
            (g) =>
              g.id === lg.guardianId && g.institutionId === institutionId && g.status === "active",
          ),
      );
    const classes = s.classes
      .filter(
        (c) =>
          c.institutionId === institutionId &&
          c.status === "active" &&
          (year === null || c.academicYearId === year.id),
      )
      .map((c) => ({
        ...c,
        size: s.classMemberships.filter((m) => m.classId === c.id && m.endedOn === null).length,
      }));
    const staff = s.memberships.filter((m) => m.institutionId === institutionId);
    const distinct = (list: typeof staff) => new Set(list.map((m) => m.userId)).size;
    const activeAdmins = staff.filter((m) => m.role === "school_admin" && m.status === "active");
    const openInvitations = s.invitations.filter(
      (i) =>
        i.institutionId === institutionId && i.status === "open" && Date.parse(i.expiresAt) > now,
    );
    const school = s.schools.find((x) => x.id === institutionId);
    const gradeCodes = new Set([
      ...(school?.grades ?? []),
      ...enrolled.map((e) => e.learner.gradeCode),
    ]);
    const guardians = s.guardians.filter(
      (g) => g.institutionId === institutionId && g.status === "active",
    );
    const audit = s.audit.filter((e) => e.institutionId === institutionId);
    const auditTimes = audit.map((e) => e.occurredAt).sort();

    return {
      generatedAt: new Date(now).toISOString(),
      academicYear: year?.label ?? null,
      learners: {
        enrolled: enrolled.length,
        newLast30Days: enrolled.filter((e) => daysAgo(e.enrolledOn) <= 30).length,
        notInClass: enrolled.filter((e) => !placed.has(e.learner.id)).length,
        withoutParent: enrolled.filter((e) => !hasParent(e.learner.id)).length,
        withoutSubjects: enrolled.filter((e) => e.learner.subjects.length === 0).length,
        withLogin: enrolled.filter((e) => e.learner.userId).length,
        leftLast30Days: enrolments.filter((e) => e.status !== "active" && daysAgo(e.endedOn) <= 30)
          .length,
      },
      grades: DEMO_GRADE_LEVELS.filter((g) => gradeCodes.has(g.code)).map((g) => ({
        gradeCode: g.code,
        label: g.label,
        learners: enrolled.filter((e) => e.learner.gradeCode === g.code).length,
        classes: classes.filter((c) => c.gradeCode === g.code).length,
      })),
      staff: {
        teachers: distinct(staff.filter((m) => m.role === "teacher" && m.status === "active")),
        admins: distinct(activeAdmins),
        suspended: distinct(staff.filter((m) => m.status === "suspended")),
        adminsWithoutMfa: distinct(
          activeAdmins.filter(
            (m) => (s.users.find((u) => u.id === m.userId)?.mfaFactors ?? 0) === 0,
          ),
        ),
      },
      invitations: {
        open: openInvitations.length,
        expiringSoon: openInvitations.filter((i) => Date.parse(i.expiresAt) < now + 3 * 86_400_000)
          .length,
      },
      classes: {
        active: classes.length,
        withoutSubjects: classes.filter((c) => !s.classSubjects.some((cs) => cs.classId === c.id))
          .length,
        full: classes.filter((c) => c.capacity !== null && c.size >= c.capacity).length,
        learnersPlaced: classes.reduce((sum, c) => sum + c.size, 0),
      },
      parents: {
        records: guardians.length,
        withAccount: guardians.filter((g) => g.userId).length,
      },
      subjectsOffered: new Set(
        s.offering.filter((o) => o.institutionId === institutionId).map((o) => o.subjectCode),
      ).size,
      activity: {
        last7Days: audit.filter((e) => daysAgo(e.occurredAt) <= 7).length,
        lastChangeAt: auditTimes[auditTimes.length - 1] ?? null,
      },
    };
  });

// ---------------------------------------------------------------------------
// My learning, the learner dashboard (P4-04)

/** my_learning_overview(): only the signed-in learner's own record, like the SQL. */
export const myLearningOverview = async (): Promise<LearningOverview | null> =>
  read((s) => {
    const u = me(s);
    const learner = s.learners.find((l) => l.userId === u.id);
    if (!isActive(u) || !learner) return null;
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Johannesburg" }).format(
      new Date(),
    );
    const termOf = (t: { number: number; startsOn: string; endsOn: string } | undefined) =>
      t ? { number: t.number, startsOn: t.startsOn, endsOn: t.endsOn } : null;
    const teacherName = (membershipId: string) => {
      const m = s.memberships.find((x) => x.id === membershipId && x.status === "active");
      const person = m ? s.users.find((x) => x.id === m.userId) : undefined;
      return m ? person?.fullName.trim() || "Your teacher" : null;
    };

    const schools = s.enrolments
      .filter((e) => e.learnerId === learner.id && e.status === "active")
      .flatMap((e) => {
        const school = s.schools.find((x) => x.id === e.institutionId);
        if (school?.status !== "active") return [];
        const year = s.years.find((y) => y.institutionId === school.id && y.isCurrent);
        const membership = s.classMemberships.find(
          (m) => m.learnerId === learner.id && m.institutionId === school.id && m.endedOn === null,
        );
        const cls = membership ? s.classes.find((c) => c.id === membership.classId) : undefined;
        const schoolTerms = s.terms
          .filter((t) => s.years.some((y) => y.id === t.yearId && y.institutionId === school.id))
          .sort((a, b) => a.startsOn.localeCompare(b.startsOn));
        const names = new Map(visibleSubjects(s, school.id).map((x) => [x.code, x]));
        const subjects = learner.subjects
          .map((code) => names.get(code))
          .filter((x): x is NonNullable<typeof x> => Boolean(x))
          .sort((a, b) => a.name.localeCompare(b.name))
          .map((x) => ({
            code: x.code,
            name: x.name,
            teachers: cls
              ? s.teaching
                  .filter(
                    (a) =>
                      a.classId === cls.id &&
                      a.subjectCode === x.code &&
                      a.startsOn <= today &&
                      (a.endsOn === null || a.endsOn >= today),
                  )
                  // Lead teachers first, as in the SQL.
                  .sort((a, b) => Number(a.role !== "lead") - Number(b.role !== "lead"))
                  .flatMap((a) => teacherName(a.membershipId) ?? [])
              : [],
          }));
        return [
          {
            institutionId: school.id,
            name: school.name,
            className: cls?.name ?? null,
            academicYear: year?.label ?? null,
            term: termOf(
              schoolTerms.find(
                (t) => t.yearId === year?.id && t.startsOn <= today && today <= t.endsOn,
              ),
            ),
            nextTerm: termOf(schoolTerms.find((t) => t.startsOn > today)),
            subjects,
          },
        ];
      })
      .sort((a, b) => a.name.localeCompare(b.name));

    return {
      learner: {
        firstName: learner.firstName,
        preferredName: learner.preferredName,
        learnerNumber: learner.learnerNumber,
        gradeLabel: DEMO_GRADE_LEVELS.find((g) => g.code === learner.gradeCode)?.label ?? "",
      },
      schools,
    };
  });

// ---------------------------------------------------------------------------
// My profile (P2-04)

/** Photos chosen in the demo live only in this page's memory. */
const avatarUrls = new Map<string, string>();

export const loadMyProfile = async (): Promise<MyProfile> =>
  read((s) => {
    const u = me(s);
    return {
      fullName: u.fullName,
      displayName: u.displayName,
      phone: u.phone ?? "",
      language: u.language,
      contactEmail: u.contactEmail,
      contactSms: u.contactSms,
      contactWhatsapp: u.contactWhatsapp,
      avatarPath: u.avatarPath,
      extended: true,
    };
  });

const PROFILE_HINTS: Record<string, [code: string, column: string]> = {
  fullName: ["LBR10", "full_name"],
  displayName: ["LBR11", "display_name"],
  phone: ["LBR12", "phone"],
  language: ["LBR13", "preferred_language"],
  contact: ["LBR14", "contact"],
};

export const saveMyProfile = async (form: ProfileForm): Promise<boolean> =>
  change((s) => {
    const u = me(s);
    const problem = Object.keys(validateProfile(form))[0];
    if (problem) {
      const [code, hint] = PROFILE_HINTS[problem] ?? ["LBR10", problem];
      fail(code, "Invalid profile", hint);
    }
    const next = {
      full_name: form.fullName.trim(),
      display_name: form.displayName.trim(),
      phone: form.phone.trim() ? normalizeSaMobile(form.phone) : null,
      preferred_language: form.language,
      contact_email: form.contactEmail,
      contact_sms: form.contactSms,
      contact_whatsapp: form.contactWhatsapp,
    };
    const now = {
      full_name: u.fullName,
      display_name: u.displayName,
      phone: u.phone,
      preferred_language: u.language,
      contact_email: u.contactEmail,
      contact_sms: u.contactSms,
      contact_whatsapp: u.contactWhatsapp,
    };
    const fields = (Object.keys(next) as (keyof typeof next)[]).filter((k) => next[k] !== now[k]);
    if (fields.length === 0) return false;
    Object.assign(u, {
      fullName: next.full_name,
      displayName: next.display_name,
      phone: next.phone,
      language: next.preferred_language,
      contactEmail: next.contact_email,
      contactSms: next.contact_sms,
      contactWhatsapp: next.contact_whatsapp,
    });
    log(
      s,
      { u, actorRole: "self" },
      {
        action: "profile.update",
        entityType: "profile",
        entityId: u.id,
        targetEmail: u.email,
        before: null,
        after: { fields },
        reason: null,
        institutionId: null,
      },
    );
    return true;
  });

export const replaceMyAvatar = async (file: File): Promise<string> =>
  change((s) => {
    const u = me(s);
    const path = `${u.id}/${Date.now()}`;
    if (typeof URL.createObjectURL === "function") {
      avatarUrls.set(path, URL.createObjectURL(file));
    }
    u.avatarPath = path;
    log(
      s,
      { u, actorRole: "self" },
      {
        action: "profile.photo_set",
        entityType: "profile",
        entityId: u.id,
        targetEmail: u.email,
        before: null,
        after: null,
        reason: null,
        institutionId: null,
      },
    );
    return path;
  });

export const removeMyAvatar = async (): Promise<void> =>
  change((s) => {
    const u = me(s);
    u.avatarPath = null;
    log(
      s,
      { u, actorRole: "self" },
      {
        action: "profile.photo_remove",
        entityType: "profile",
        entityId: u.id,
        targetEmail: u.email,
        before: null,
        after: null,
        reason: null,
        institutionId: null,
      },
    );
  });

/** The chosen photo, or the person's initials if the page was reloaded since. */
export const avatarLink = async (path: string): Promise<string> =>
  read((s) => {
    const url = avatarUrls.get(path);
    if (url) return url;
    const initials = me(s)
      .fullName.split(" ")
      .map((w) => w[0] ?? "")
      .join("")
      .slice(0, 2);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"><rect width="96" height="96" fill="#dbeafe"/><text x="48" y="58" font-family="sans-serif" font-size="36" text-anchor="middle" fill="#1e3a8a">${initials}</text></svg>`;
    return `data:image/svg+xml,${encodeURIComponent(svg)}`;
  });

// ---------------------------------------------------------------------------
// Schools and invitations (P3-01)

export const listInstitutions = async (): Promise<Institution[]> =>
  read((s) => {
    const u = me(s);
    return s.schools
      .filter((x) => isPlatformAdmin(u) || schoolRoleOf(s, u, x.id))
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((x) => ({
        id: x.id,
        name: x.name,
        type: x.type,
        status: x.status,
        emisNumber: x.emisNumber,
        province: x.province,
        contactEmail: x.contactEmail,
        contactPhone: x.contactPhone,
        createdAt: x.createdAt,
      }));
  });

const SCHOOL_HINTS: Record<string, string> = {
  name: "name",
  type: "type",
  province: "province",
  emisNumber: "emis_number",
  contactEmail: "contact_email",
  contactPhone: "contact_phone",
  firstAdminEmail: "first_admin_email",
};

const inTwoWeeks = () => new Date(Date.now() + 14 * 86_400_000).toISOString();

export const registerInstitution = async (form: SchoolForm, reason: string): Promise<string> =>
  change((s) => {
    const u = requirePlatform(s);
    needReason(reason);
    const problem = Object.keys(validateSchool(form))[0];
    if (problem) fail("LBR30", "Invalid school details", SCHOOL_HINTS[problem] ?? problem);
    const emis = form.emisNumber.trim() || null;
    if (emis && s.schools.some((x) => x.emisNumber === emis)) {
      fail("23505", "duplicate key value violates unique constraint");
    }
    const id = newId(s, "school");
    const phone = form.contactPhone.trim();
    s.schools.push({
      id,
      name: form.name.trim(),
      type: form.type,
      status: "active",
      emisNumber: emis,
      province: form.province || null,
      district: null,
      address: null,
      contactEmail: form.contactEmail.trim().toLowerCase() || null,
      contactPhone: phone ? normalizeSaPhone(phone) : null,
      createdAt: new Date().toISOString(),
      policies: {},
      grades: [],
    });
    const adminEmail = form.firstAdminEmail.trim().toLowerCase();
    const inviteId = newId(s, "invite");
    s.invitations.push({
      id: inviteId,
      institutionId: id,
      email: adminEmail,
      role: "school_admin",
      title: null,
      expiresAt: inTwoWeeks(),
      status: "open",
    });
    notifyInvitation(s, {
      id: inviteId,
      institutionId: id,
      email: adminEmail,
      role: "school_admin",
    });
    log(
      s,
      { u, actorRole: "platform_admin" },
      {
        action: "institution.register",
        entityType: "institution",
        entityId: id,
        targetEmail: adminEmail,
        before: null,
        after: { name: form.name.trim() },
        reason: reason.trim(),
        institutionId: id,
      },
    );
    return id;
  });

export const setInstitutionStatus = async (
  institutionId: string,
  status: InstitutionStatus,
  reason: string,
): Promise<boolean> =>
  change((s) => {
    const u = requirePlatform(s);
    needReason(reason);
    const school = s.schools.find((x) => x.id === institutionId) ?? notFound();
    if (school.status === status) return false;
    const before = school.status;
    school.status = status;
    log(
      s,
      { u, actorRole: "platform_admin" },
      {
        action: "institution.status",
        entityType: "institution",
        entityId: institutionId,
        targetEmail: null,
        before: { status: before },
        after: { status },
        reason: reason.trim(),
        institutionId,
      },
    );
    return true;
  });

export const myInstitutions = async (): Promise<MySchool[]> =>
  read((s) => {
    const u = me(s);
    return s.memberships
      .filter((m) => m.userId === u.id && schoolRoleOf(s, u, m.institutionId) === m.role)
      .map((m) => ({
        institutionId: m.institutionId,
        name: s.schools.find((x) => x.id === m.institutionId)?.name ?? "",
        role: m.role,
        title: m.title,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  });

const isOpen = (i: { status: string; expiresAt: string }) =>
  i.status === "open" && i.expiresAt > new Date().toISOString();

export const myInvitations = async (): Promise<MyInvitation[]> =>
  read((s) => {
    const u = me(s);
    if (!isActive(u)) return [];
    return s.invitations
      .filter(
        (i) =>
          isOpen(i) &&
          i.email === u.email &&
          s.schools.find((x) => x.id === i.institutionId)?.status === "active",
      )
      .map((i) => ({
        id: i.id,
        institutionName: s.schools.find((x) => x.id === i.institutionId)?.name ?? "",
        role: i.role,
        title: i.title,
        expiresAt: i.expiresAt,
      }));
  });

export const acceptInvitation = async (id: string): Promise<void> =>
  change((s) => {
    const u = me(s);
    const invitation = s.invitations.find((i) => i.id === id);
    if (!invitation || !isOpen(invitation) || invitation.email !== u.email || !isActive(u)) {
      fail("LBR35", "This invitation can't be used");
    }
    const existing = s.memberships.find(
      (m) => m.institutionId === invitation.institutionId && m.userId === u.id,
    );
    if (existing?.status === "active" && existing.role === invitation.role) {
      fail("LBR36", "Already a member");
    }
    if (existing) {
      Object.assign(existing, { role: invitation.role, status: "active", title: invitation.title });
    } else {
      s.memberships.push({
        id: newId(s, "member"),
        institutionId: invitation.institutionId,
        userId: u.id,
        role: invitation.role,
        status: "active",
        title: invitation.title,
        grades: [],
      });
    }
    invitation.status = "accepted";
    log(
      s,
      { u, actorRole: "self" },
      {
        action: "invitation.accept",
        entityType: "invitation",
        entityId: id,
        targetEmail: u.email,
        before: null,
        after: { role: invitation.role },
        reason: null,
        institutionId: invitation.institutionId,
      },
    );
  });

export const createInvitation = async (
  institutionId: string,
  email: string,
  role: MembershipRole,
  title: string | null,
): Promise<string> =>
  change((s) => {
    const actor = requireSchoolAdmin(s, institutionId);
    const address = email.trim().toLowerCase();
    if (!isEmail(address)) fail("LBR30", "Invalid email", "email");
    const invitee = s.users.find((x) => x.email === address);
    const member =
      invitee &&
      s.memberships.find(
        (m) =>
          m.institutionId === institutionId &&
          m.userId === invitee.id &&
          m.role === role &&
          m.status === "active",
      );
    if (member) fail("LBR36", "Already a member");
    const open = s.invitations.find(
      (i) =>
        i.institutionId === institutionId && i.email === address && i.role === role && isOpen(i),
    );
    if (open) return open.id;
    const id = newId(s, "invite");
    s.invitations.push({
      id,
      institutionId,
      email: address,
      role,
      title: title?.trim() || null,
      expiresAt: inTwoWeeks(),
      status: "open",
    });
    notifyInvitation(s, { id, institutionId, email: address, role });
    log(s, actor, {
      action: "invitation.create",
      entityType: "invitation",
      entityId: id,
      targetEmail: address,
      before: null,
      after: { role },
      reason: null,
      institutionId,
    });
    return id;
  });

// ---------------------------------------------------------------------------
// School settings (P3-02)

export const getSchoolSettings = async (institutionId: string): Promise<SchoolSettings> =>
  read((s) => {
    requireMember(s, institutionId);
    const x = s.schools.find((school) => school.id === institutionId) ?? notFound();
    return {
      id: x.id,
      name: x.name,
      type: x.type,
      emisNumber: x.emisNumber ?? "",
      province: x.province ?? "",
      district: x.district ?? "",
      address: x.address ?? "",
      contactEmail: x.contactEmail ?? "",
      contactPhone: x.contactPhone ?? "",
      policies: { ...x.policies },
      grades: [...x.grades],
    };
  });

export const updateSchoolDetails = async (
  institutionId: string,
  form: SchoolDetailsForm,
): Promise<boolean> =>
  change((s) => {
    const actor = requireSchoolAdmin(s, institutionId);
    const x = s.schools.find((school) => school.id === institutionId) ?? notFound();
    if (form.name.trim().length < 2) fail("LBR40", "Invalid name", "name");
    const email = form.contactEmail.trim().toLowerCase();
    if (email && !isEmail(email)) fail("LBR40", "Invalid email", "contact_email");
    const phoneText = form.contactPhone.trim();
    const phone = phoneText ? normalizeSaPhone(phoneText) : null;
    if (phoneText && !phone) fail("LBR40", "Invalid phone", "contact_phone");
    const emis = form.emisNumber.trim() || null;
    if (emis && s.schools.some((o) => o.id !== x.id && o.emisNumber === emis)) {
      fail("23505", "duplicate key value violates unique constraint");
    }
    const next = {
      name: form.name.trim(),
      emisNumber: emis,
      province: form.province || null,
      district: form.district.trim() || null,
      address: form.address.trim() || null,
      contactEmail: email || null,
      contactPhone: phone,
    };
    const fields = (Object.keys(next) as (keyof typeof next)[]).filter((k) => next[k] !== x[k]);
    if (fields.length === 0) return false;
    Object.assign(x, next);
    log(s, actor, {
      action: "school.profile_update",
      entityType: "institution",
      entityId: institutionId,
      targetEmail: null,
      before: null,
      after: { fields },
      reason: null,
      institutionId,
    });
    return true;
  });

export const updatePolicies = async (institutionId: string, policies: Policies): Promise<void> =>
  change((s) => {
    const actor = requireSchoolAdmin(s, institutionId);
    const x = s.schools.find((school) => school.id === institutionId) ?? notFound();
    const before = { ...x.policies };
    x.policies = { ...policies };
    log(s, actor, {
      action: "school.policies_update",
      entityType: "institution",
      entityId: institutionId,
      targetEmail: null,
      before,
      after: { ...policies },
      reason: null,
      institutionId,
    });
  });

export const listGradeLevels = async (): Promise<GradeLevel[]> =>
  DEMO_GRADE_LEVELS.map((g) => ({ ...g }));

export const setGrades = async (institutionId: string, codes: string[]): Promise<void> =>
  change((s) => {
    const actor = requireSchoolAdmin(s, institutionId);
    const x = s.schools.find((school) => school.id === institutionId) ?? notFound();
    const known = DEMO_GRADE_LEVELS.map((g) => g.code as string);
    if (codes.some((c) => !known.includes(c))) fail("LBR40", "Unknown grade", "grades");
    const before = x.grades;
    x.grades = known.filter((c) => codes.includes(c));
    log(s, actor, {
      action: "school.grades_update",
      entityType: "institution",
      entityId: institutionId,
      targetEmail: null,
      before: { grades: before },
      after: { grades: x.grades },
      reason: null,
      institutionId,
    });
  });

const today = () => {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

function yearsOf(s: DemoState, institutionId: string): AcademicYear[] {
  const now = today();
  const years = s.years
    .filter((y) => y.institutionId === institutionId)
    .sort((a, b) => b.startsOn.localeCompare(a.startsOn));
  // The current term: in the current year, the one under way, else the next one.
  const currentYear = years.find((y) => y.isCurrent);
  const currentTerm = currentYear
    ? s.terms
        .filter((t) => t.yearId === currentYear.id && t.endsOn >= now)
        .sort(
          (a, b) =>
            Number(b.startsOn <= now) - Number(a.startsOn <= now) ||
            a.startsOn.localeCompare(b.startsOn),
        )[0]
    : undefined;
  const rows: PeriodRow[] = years.flatMap((y): PeriodRow[] => {
    const terms = s.terms.filter((t) => t.yearId === y.id).sort((a, b) => a.number - b.number);
    const base = {
      year_id: y.id,
      year_label: y.label,
      year_starts_on: y.startsOn,
      year_ends_on: y.endsOn,
      year_is_current: y.isCurrent,
    };
    if (terms.length === 0) {
      return [
        {
          ...base,
          term_id: null,
          term_number: null,
          term_starts_on: null,
          term_ends_on: null,
          term_is_current: false,
        },
      ];
    }
    return terms.map((t) => ({
      ...base,
      term_id: t.id,
      term_number: t.number,
      term_starts_on: t.startsOn,
      term_ends_on: t.endsOn,
      term_is_current: t.id === currentTerm?.id,
    }));
  });
  return groupPeriods(rows);
}

export const getAcademicPeriods = async (institutionId: string): Promise<AcademicYear[]> =>
  read((s) => {
    requireMember(s, institutionId);
    return yearsOf(s, institutionId);
  });

export const saveAcademicYear = async (
  institutionId: string,
  yearId: string | null,
  form: YearForm,
): Promise<string> =>
  change((s) => {
    const actor = requireSchoolAdmin(s, institutionId);
    const others = yearsOf(s, institutionId).filter((y) => y.id !== yearId);
    const errors = validateYear(form, others);
    if (errors.label) fail("LBR40", "Invalid label", "label");
    if (errors.endsOn) fail("LBR40", "Invalid dates", "ends_on");
    if (errors.startsOn) fail("LBR41", "Overlapping years", "starts_on");
    let id = yearId;
    if (id) {
      const y = s.years.find((x) => x.id === id && x.institutionId === institutionId) ?? notFound();
      Object.assign(y, { label: form.label.trim(), startsOn: form.startsOn, endsOn: form.endsOn });
    } else {
      id = newId(s, "year");
      s.years.push({
        id,
        institutionId,
        label: form.label.trim(),
        startsOn: form.startsOn,
        endsOn: form.endsOn,
        isCurrent: false,
      });
    }
    if (form.makeCurrent) {
      for (const y of s.years) {
        if (y.institutionId === institutionId) y.isCurrent = y.id === id;
      }
    }
    log(s, actor, {
      action: yearId ? "school.year_update" : "school.year_create",
      entityType: "academic_year",
      entityId: id,
      targetEmail: null,
      before: null,
      after: { label: form.label.trim(), starts_on: form.startsOn, ends_on: form.endsOn },
      reason: null,
      institutionId,
    });
    return id;
  });

export const saveTerm = async (yearId: string, form: TermForm): Promise<string> =>
  change((s) => {
    const y = s.years.find((x) => x.id === yearId) ?? notFound();
    const actor = requireSchoolAdmin(s, y.institutionId);
    const year = yearsOf(s, y.institutionId).find((x) => x.id === yearId) ?? notFound();
    if (!Number.isInteger(form.number) || form.number < 1 || form.number > 4) {
      fail("LBR40", "Invalid term number", "number");
    }
    const errors = validateTerm(form, year);
    if (errors.endsOn) fail("LBR40", "Invalid dates", "ends_on");
    if (errors.startsOn) {
      const outside = form.startsOn < year.startsOn || form.endsOn > year.endsOn;
      fail(outside ? "LBR42" : "LBR41", "Invalid term dates", "starts_on");
    }
    let term = s.terms.find((t) => t.yearId === yearId && t.number === form.number);
    if (term) {
      Object.assign(term, { startsOn: form.startsOn, endsOn: form.endsOn });
    } else {
      term = {
        id: newId(s, "term"),
        yearId,
        number: form.number,
        startsOn: form.startsOn,
        endsOn: form.endsOn,
      };
      s.terms.push(term);
    }
    log(s, actor, {
      action: "school.term_save",
      entityType: "term",
      entityId: term.id,
      targetEmail: null,
      before: null,
      after: { number: form.number, starts_on: form.startsOn, ends_on: form.endsOn },
      reason: null,
      institutionId: y.institutionId,
    });
    return term.id;
  });

// ---------------------------------------------------------------------------
// Staff (P3-03)

const ROLE_ORDER: Record<MembershipRole, number> = { school_admin: 0, teacher: 1 };

export const listStaff = async (institutionId: string): Promise<StaffMember[]> =>
  read((s) => {
    requireSchoolAdmin(s, institutionId);
    return s.memberships
      .filter((m) => m.institutionId === institutionId)
      .map((m) => {
        const person = s.users.find((x) => x.id === m.userId);
        return {
          membershipId: m.id,
          userId: m.userId,
          email: person?.email ?? "",
          fullName: person?.fullName ?? "",
          role: m.role,
          status: m.status,
          title: m.title,
          grades: [...m.grades],
        };
      })
      .sort(
        (a, b) =>
          Number(a.status === "removed") - Number(b.status === "removed") ||
          ROLE_ORDER[a.role] - ROLE_ORDER[b.role] ||
          (a.fullName || a.email).localeCompare(b.fullName || b.email),
      );
  });

export const listOpenInvitations = async (institutionId: string): Promise<OpenInvitation[]> =>
  read((s) => {
    requireSchoolAdmin(s, institutionId);
    return s.invitations
      .filter((i) => i.institutionId === institutionId && isOpen(i))
      .reverse()
      .map((i) => ({
        id: i.id,
        email: i.email,
        role: i.role,
        title: i.title,
        expiresAt: i.expiresAt,
      }));
  });

export const revokeInvitation = async (id: string): Promise<boolean> =>
  change((s) => {
    const invitation = s.invitations.find((i) => i.id === id) ?? notFound();
    const actor = requireSchoolAdmin(s, invitation.institutionId);
    if (!isOpen(invitation)) return false;
    invitation.status = "revoked";
    log(s, actor, {
      action: "invitation.revoke",
      entityType: "invitation",
      entityId: id,
      targetEmail: invitation.email,
      before: null,
      after: null,
      reason: null,
      institutionId: invitation.institutionId,
    });
    return true;
  });

/** A membership this person may manage; other schools get "not found". */
function managedMembership(s: DemoState, membershipId: string) {
  const membership = s.memberships.find((m) => m.id === membershipId) ?? notFound();
  try {
    return { membership, actor: requireSchoolAdmin(s, membership.institutionId) };
  } catch {
    return notFound();
  }
}

export const updateStaffMember = async (
  membershipId: string,
  title: string,
  grades: string[],
): Promise<void> =>
  change((s) => {
    const { membership, actor } = managedMembership(s, membershipId);
    if (title.trim().length > 80) fail("LBR30", "Title too long", "title");
    const offered = s.schools.find((x) => x.id === membership.institutionId)?.grades ?? [];
    if (grades.some((g) => !offered.includes(g))) fail("LBR52", "Grade not offered", "grades");
    membership.title = title.trim() || null;
    membership.grades = offered.filter((g) => grades.includes(g));
    log(s, actor, {
      action: "staff.update",
      entityType: "membership",
      entityId: membershipId,
      targetEmail: emailOf(s, membership.userId),
      before: null,
      after: { fields: ["title", "grades"] },
      reason: null,
      institutionId: membership.institutionId,
    });
  });

const STAFF_ACTIONS = {
  active: "staff.reactivate",
  suspended: "staff.suspend",
  removed: "staff.remove",
} as const;

export const setStaffStatus = async (
  membershipId: string,
  status: "active" | "suspended" | "removed",
  reason: string,
): Promise<boolean> =>
  change((s) => {
    const { membership, actor } = managedMembership(s, membershipId);
    needReason(reason);
    if (membership.userId === actor.u.id) fail("LBR50", "You can't change your own access");
    if (membership.status === status) return false;
    if (membership.role === "school_admin" && membership.status === "active") {
      const otherAdmins = s.memberships.filter(
        (m) =>
          m.institutionId === membership.institutionId &&
          m.role === "school_admin" &&
          m.status === "active" &&
          m.id !== membership.id,
      );
      if (otherAdmins.length === 0) fail("LBR51", "A school needs at least one administrator");
    }
    const before = membership.status;
    membership.status = status;
    // Staff who are suspended or removed stop teaching from today (P3-10).
    if (status !== "active") {
      const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
      for (const a of s.teaching) {
        if (a.membershipId === membership.id && (a.endsOn === null || a.endsOn >= todayDate())) {
          a.endsOn = a.startsOn > yesterday ? a.startsOn : yesterday;
          a.endedReason = status === "removed" ? "Left the school" : "Suspended";
        }
      }
    }
    log(s, actor, {
      action: STAFF_ACTIONS[status],
      entityType: "membership",
      entityId: membershipId,
      targetEmail: emailOf(s, membership.userId),
      before: { status: before },
      after: { status },
      reason: reason.trim(),
      institutionId: membership.institutionId,
    });
    return true;
  });

// ---------------------------------------------------------------------------
// Parents and guardians (P3-04)

const toGuardian = (g: DemoGuardian): Guardian => ({
  id: g.id,
  firstName: g.firstName,
  lastName: g.lastName,
  relationship: g.relationship,
  email: g.email,
  phone: g.phone,
  language: g.language,
  contactEmail: g.contactEmail,
  contactSms: g.contactSms,
  contactWhatsapp: g.contactWhatsapp,
  status: g.status,
  hasAccount: g.userId !== null,
});

export const listGuardians = async (institutionId: string): Promise<Guardian[]> =>
  read((s) => {
    requireSchoolAdmin(s, institutionId);
    return s.guardians
      .filter((g) => g.institutionId === institutionId)
      .sort(
        (a, b) =>
          Number(a.status === "archived") - Number(b.status === "archived") ||
          a.lastName.localeCompare(b.lastName) ||
          a.firstName.localeCompare(b.firstName),
      )
      .map(toGuardian);
  });

const GUARDIAN_HINTS: Record<GuardianField, string> = {
  firstName: "first_name",
  lastName: "last_name",
  relationship: "relationship",
  email: "email",
  phone: "phone",
  language: "language",
  contact: "contact",
};

function guardianDetails(form: GuardianForm) {
  const problem = Object.keys(validateGuardian(form))[0] as GuardianField | undefined;
  if (problem) fail("LBR60", "Invalid guardian details", GUARDIAN_HINTS[problem]);
  const phone = form.phone.trim();
  return {
    firstName: form.firstName.trim(),
    lastName: form.lastName.trim(),
    relationship: form.relationship as DemoGuardian["relationship"],
    email: form.email.trim().toLowerCase() || null,
    phone: phone ? normalizeSaMobile(phone) : null,
    language: form.language,
    contactEmail: form.contactEmail,
    contactSms: form.contactSms,
    contactWhatsapp: form.contactWhatsapp,
  };
}

function emailTaken(s: DemoState, institutionId: string, email: string | null, except?: string) {
  return (
    email !== null &&
    s.guardians.some(
      (g) =>
        g.institutionId === institutionId &&
        g.status === "active" &&
        g.email === email &&
        g.id !== except,
    )
  );
}

export const addGuardian = async (institutionId: string, form: GuardianForm): Promise<string> =>
  change((s) => {
    const actor = requireSchoolAdmin(s, institutionId);
    const details = guardianDetails(form);
    if (emailTaken(s, institutionId, details.email)) {
      fail("LBR61", "Email already on another record", "email");
    }
    const id = newId(s, "guardian");
    s.guardians.push({ id, institutionId, ...details, status: "active", userId: null });
    notifyGuardianRecord(s, { id, institutionId, email: details.email });
    log(s, actor, {
      action: "guardian.add",
      entityType: "guardian",
      entityId: id,
      targetEmail: null,
      before: null,
      after: { relationship: details.relationship },
      reason: null,
      institutionId,
    });
    return id;
  });

function managedGuardian(s: DemoState, id: string) {
  const guardian = s.guardians.find((g) => g.id === id) ?? notFound();
  try {
    return { guardian, actor: requireSchoolAdmin(s, guardian.institutionId) };
  } catch {
    return notFound();
  }
}

export const updateGuardian = async (id: string, form: GuardianForm): Promise<boolean> =>
  change((s) => {
    const { guardian, actor } = managedGuardian(s, id);
    const details = guardianDetails(form);
    if (guardian.userId && details.email !== guardian.email) {
      fail("LBR60", "The email is fixed once the parent has an account", "email");
    }
    if (guardian.status === "active" && emailTaken(s, guardian.institutionId, details.email, id)) {
      fail("LBR61", "Email already on another record", "email");
    }
    const COLUMNS: Record<keyof typeof details, string> = {
      firstName: "first_name",
      lastName: "last_name",
      relationship: "relationship",
      email: "email",
      phone: "phone",
      language: "preferred_language",
      contactEmail: "contact_email",
      contactSms: "contact_sms",
      contactWhatsapp: "contact_whatsapp",
    };
    const changed = (Object.keys(details) as (keyof typeof details)[]).filter(
      (k) => details[k] !== guardian[k],
    );
    if (changed.length === 0) return false;
    Object.assign(guardian, details);
    log(s, actor, {
      action: "guardian.update",
      entityType: "guardian",
      entityId: id,
      targetEmail: null,
      before: null,
      // Field names only: the audit log never holds contact details.
      after: { fields: changed.map((k) => COLUMNS[k]) },
      reason: null,
      institutionId: guardian.institutionId,
    });
    return true;
  });

export const setGuardianStatus = async (
  id: string,
  status: "active" | "archived",
  reason: string,
): Promise<boolean> =>
  change((s) => {
    const { guardian, actor } = managedGuardian(s, id);
    needReason(reason);
    if (guardian.status === status) return false;
    if (status === "active" && emailTaken(s, guardian.institutionId, guardian.email, id)) {
      fail("LBR61", "Email already on another record", "email");
    }
    guardian.status = status;
    log(s, actor, {
      action: status === "archived" ? "guardian.archive" : "guardian.restore",
      entityType: "guardian",
      entityId: id,
      targetEmail: null,
      before: null,
      after: { status },
      reason: reason.trim(),
      institutionId: guardian.institutionId,
    });
    return true;
  });

export const myGuardianInvitations = async (): Promise<GuardianInvitation[]> =>
  read((s) => {
    const u = me(s);
    if (!isActive(u)) return [];
    return s.guardians
      .filter(
        (g) =>
          g.status === "active" &&
          g.userId === null &&
          g.email === u.email &&
          s.schools.find((x) => x.id === g.institutionId)?.status === "active",
      )
      .map((g) => ({
        id: g.id,
        institutionName: s.schools.find((x) => x.id === g.institutionId)?.name ?? "",
      }));
  });

export const claimGuardianRecord = async (id: string): Promise<void> =>
  change((s) => {
    const u = me(s);
    const guardian = s.guardians.find((g) => g.id === id);
    if (
      !guardian ||
      guardian.status !== "active" ||
      guardian.userId !== null ||
      guardian.email !== u.email ||
      !isActive(u)
    ) {
      fail("LBR62", "This parent record can't be claimed");
    }
    guardian.userId = u.id;
    log(
      s,
      { u, actorRole: "self" },
      {
        action: "guardian.claim",
        entityType: "guardian",
        entityId: id,
        targetEmail: null,
        before: null,
        after: null,
        reason: null,
        institutionId: guardian.institutionId,
      },
    );
  });

// ---------------------------------------------------------------------------
// Learners (P3-05)

export const listSubjects = async (): Promise<Subject[]> =>
  DEMO_SUBJECTS.map((x) => ({ ...x, phases: [...x.phases] }));

const isEnrolledAt = (s: DemoState, learnerId: string, institutionId: string) =>
  s.enrolments.some(
    (e) => e.learnerId === learnerId && e.institutionId === institutionId && e.status === "active",
  );

const everEnrolledAt = (s: DemoState, learnerId: string, institutionId: string) =>
  s.enrolments.some((e) => e.learnerId === learnerId && e.institutionId === institutionId);

const gradeOrder = (code: string) => DEMO_GRADE_LEVELS.findIndex((g) => g.code === code);

export const listLearners = async (institutionId: string): Promise<LearnerSummary[]> =>
  read((s) => {
    requireSchoolAdmin(s, institutionId);
    const schoolGuardians = new Set(
      s.guardians.filter((g) => g.institutionId === institutionId).map((g) => g.id),
    );
    return s.learners
      .filter((l) => everEnrolledAt(s, l.id, institutionId))
      .map((l) => ({
        id: l.id,
        learnerNumber: l.learnerNumber,
        firstName: l.firstName,
        lastName: l.lastName,
        preferredName: l.preferredName,
        dateOfBirth: l.dateOfBirth,
        gradeCode: l.gradeCode,
        category: l.category,
        learningMode: l.learningMode,
        enrolled: isEnrolledAt(s, l.id, institutionId),
        guardianCount: s.learnerGuardians.filter(
          (lg) => lg.learnerId === l.id && schoolGuardians.has(lg.guardianId),
        ).length,
        subjectCount: l.subjects.length,
        hasLogin: l.userId !== null,
        ...currentClassOf(s, l.id, institutionId),
      }))
      .sort(
        (a, b) =>
          Number(b.enrolled) - Number(a.enrolled) ||
          gradeOrder(a.gradeCode) - gradeOrder(b.gradeCode) ||
          a.lastName.localeCompare(b.lastName) ||
          a.firstName.localeCompare(b.firstName),
      );
  });

function managedLearner(s: DemoState, learnerId: string, institutionId: string) {
  const l = s.learners.find((x) => x.id === learnerId);
  let actor: ReturnType<typeof requireSchoolAdmin>;
  try {
    actor = requireSchoolAdmin(s, institutionId);
  } catch {
    return notFound();
  }
  if (!l || !everEnrolledAt(s, l.id, institutionId)) return notFound();
  return { l, actor };
}

export const getLearner = async (
  learnerId: string,
  institutionId: string,
): Promise<LearnerDetail> =>
  read((s) => {
    requireSchoolAdmin(s, institutionId);
    const l = s.learners.find((x) => x.id === learnerId);
    if (!l || !everEnrolledAt(s, l.id, institutionId)) return notFound();
    const consent = s.consents
      .filter((c) => c.learnerId === l.id)
      .sort((a, b) => b.recordedAt.localeCompare(a.recordedAt))[0];
    return {
      id: l.id,
      learnerNumber: l.learnerNumber,
      firstName: l.firstName,
      lastName: l.lastName,
      preferredName: l.preferredName,
      dateOfBirth: l.dateOfBirth,
      gradeCode: l.gradeCode,
      category: l.category,
      learningMode: l.learningMode,
      homeLanguage: l.homeLanguage,
      hasLogin: l.userId !== null,
      createdAt: l.createdAt,
      guardians: s.learnerGuardians
        .filter((lg) => lg.learnerId === l.id)
        .flatMap((lg) => {
          const g = s.guardians.find((x) => x.id === lg.guardianId);
          return g && g.institutionId === institutionId
            ? [
                {
                  id: g.id,
                  firstName: g.firstName,
                  lastName: g.lastName,
                  relationship: lg.relationship ?? g.relationship,
                  isPrimary: lg.isPrimary,
                  hasAccount: g.userId !== null,
                  linkedVia: lg.linkedVia ?? "school",
                },
              ]
            : [];
        })
        .sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary)),
      subjects: DEMO_SUBJECTS.map((x) => x.code).filter((c) => l.subjects.includes(c)),
      enrolments: s.enrolments
        .filter((e) => e.learnerId === l.id && e.institutionId === institutionId)
        .map((e) => ({
          status: e.status,
          enrolledOn: e.enrolledOn,
          endedOn: e.endedOn,
          endedReason: e.endedReason,
          academicYear: e.academicYear,
        }))
        .reverse(),
      consent: consent
        ? { granted: consent.granted, recordedAt: consent.recordedAt, source: consent.source }
        : null,
      history: s.audit
        .filter(
          (e) =>
            e.entityType === "learner" && e.entityId === l.id && e.institutionId === institutionId,
        )
        .sort((a, b) => b.id - a.id)
        .map((e) => ({
          action: e.action,
          occurredAt: e.occurredAt,
          actorEmail: e.actorEmail,
          reason: e.reason,
          after: e.after,
        })),
    };
  });

/** check_learner_details() from the SQL. */
function checkLearner(s: DemoState, institutionId: string, form: LearnerForm) {
  const today = new Date().toISOString().slice(0, 10);
  if (!form.firstName.trim() || form.firstName.trim().length > 80) {
    fail("LBR70", "Invalid first name", "first_name");
  }
  if (!form.lastName.trim() || form.lastName.trim().length > 80) {
    fail("LBR70", "Invalid surname", "last_name");
  }
  if (form.preferredName.trim().length > 80) fail("LBR70", "Invalid name", "preferred_name");
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(form.dateOfBirth) ||
    form.dateOfBirth < "1940-01-01" ||
    ageOn(form.dateOfBirth, today) < 3
  ) {
    fail("LBR70", "Invalid date of birth", "date_of_birth");
  }
  const school = s.schools.find((x) => x.id === institutionId) ?? notFound();
  if (!school.grades.includes(form.gradeCode)) fail("LBR72", "Grade not offered", "grade");
  if (form.guardianIds.length === 0 && ageOn(form.dateOfBirth, today) < 18) {
    fail("LBR74", "A parent or guardian is needed", "guardians");
  }
  for (const id of form.guardianIds) {
    const g = s.guardians.find((x) => x.id === id);
    if (!g || g.institutionId !== institutionId || g.status !== "active") {
      fail("LBR74", "Guardian not at this school", "guardians");
    }
  }
  if (form.primaryGuardianId && !form.guardianIds.includes(form.primaryGuardianId)) {
    fail("LBR74", "Primary contact must be linked", "guardians");
  }
  if (form.subjectCodes.some((c) => !subjectOffered(s, institutionId, c, form.gradeCode))) {
    fail("LBR75", "Subject does not fit the grade", "subjects");
  }
}

function setLinks(s: DemoState, learnerId: string, institutionId: string, form: LearnerForm) {
  const ids = [...new Set(form.guardianIds)];
  const primary = form.primaryGuardianId ?? ids[0] ?? null;
  const schoolGuardian = (id: string) =>
    s.guardians.find((g) => g.id === id)?.institutionId === institutionId;
  const linkedBefore = new Set(
    s.learnerGuardians.filter((lg) => lg.learnerId === learnerId).map((lg) => lg.guardianId),
  );
  // Links to another school's guardians stay.
  s.learnerGuardians = s.learnerGuardians.filter(
    (lg) => lg.learnerId !== learnerId || !schoolGuardian(lg.guardianId),
  );
  for (const lg of s.learnerGuardians) if (lg.learnerId === learnerId) lg.isPrimary = false;
  for (const id of ids) {
    s.learnerGuardians.push({ learnerId, guardianId: id, isPrimary: id === primary });
    // Only new links notify (the database's ON CONFLICT keeps existing ones).
    if (!linkedBefore.has(id)) notifyChildLinked(s, learnerId, id);
  }
}

export const registerLearner = async (
  institutionId: string,
  form: LearnerForm,
): Promise<{ id: string; learnerNumber: string }> =>
  change((s) => {
    const actor = requireSchoolAdmin(s, institutionId);
    checkLearner(s, institutionId, form);
    if (!form.consent) fail("LBR73", "Consent not confirmed", "consent");
    const same = s.learners.find(
      (l) =>
        isEnrolledAt(s, l.id, institutionId) &&
        l.firstName.toLowerCase() === form.firstName.trim().toLowerCase() &&
        l.lastName.toLowerCase() === form.lastName.trim().toLowerCase() &&
        l.dateOfBirth === form.dateOfBirth,
    );
    if (same) fail("LBR71", `Already registered as ${same.learnerNumber}`, same.learnerNumber);

    const id = newId(s, "learner");
    const sequence = 4200 + s.learners.length + 1 + s.nextId;
    const learnerNumber = formatLearnerNumber(new Date().getFullYear(), sequence);
    const now = new Date().toISOString();
    const year = s.years.find((y) => y.institutionId === institutionId && y.isCurrent);
    const record: DemoLearner = {
      id,
      learnerNumber,
      firstName: form.firstName.trim(),
      lastName: form.lastName.trim(),
      preferredName: form.preferredName.trim() || null,
      dateOfBirth: form.dateOfBirth,
      gradeCode: form.gradeCode,
      category: form.category,
      learningMode: form.learningMode,
      homeLanguage: form.homeLanguage || null,
      userId: null,
      createdAt: now,
      subjects: [...new Set(form.subjectCodes)],
    };
    s.learners.push(record);
    s.enrolments.push({
      id: newId(s, "enrolment"),
      learnerId: id,
      institutionId,
      academicYear: year?.label ?? null,
      status: "active",
      enrolledOn: now.slice(0, 10),
      endedOn: null,
      endedReason: null,
    });
    setLinks(s, id, institutionId, form);
    s.consents.push({ learnerId: id, granted: true, recordedAt: now, source: "school" });
    log(s, actor, {
      action: "learner.register",
      entityType: "learner",
      entityId: id,
      targetEmail: null,
      before: null,
      after: {
        learner_number: learnerNumber,
        grade: form.gradeCode,
        guardians: form.guardianIds.length,
        subjects: form.subjectCodes.length,
      },
      reason: null,
      institutionId,
    });
    return { id, learnerNumber };
  });

export const updateLearner = async (
  learnerId: string,
  institutionId: string,
  form: LearnerForm,
): Promise<boolean> =>
  change((s) => {
    const { l, actor } = managedLearner(s, learnerId, institutionId);
    checkLearner(s, institutionId, form);
    const sameSet = (a: string[], b: string[]) =>
      a.length === b.length && [...a].sort().join() === [...b].sort().join();
    const ownLinks = s.learnerGuardians.filter(
      (lg) =>
        lg.learnerId === l.id &&
        s.guardians.find((g) => g.id === lg.guardianId)?.institutionId === institutionId,
    );
    const oldPrimary = ownLinks.find((lg) => lg.isPrimary)?.guardianId ?? null;
    const preferred = form.preferredName.trim() || null;
    const language = form.homeLanguage || null;
    const changed: string[] = [];
    if (l.firstName !== form.firstName.trim()) changed.push("first_name");
    if (l.lastName !== form.lastName.trim()) changed.push("last_name");
    if (l.preferredName !== preferred) changed.push("preferred_name");
    if (l.dateOfBirth !== form.dateOfBirth) changed.push("date_of_birth");
    if (l.gradeCode !== form.gradeCode) changed.push("grade");
    if (l.category !== form.category) changed.push("category");
    if (l.learningMode !== form.learningMode) changed.push("learning_mode");
    if (l.homeLanguage !== language) changed.push("home_language");
    if (
      !sameSet(
        ownLinks.map((lg) => lg.guardianId),
        [...new Set(form.guardianIds)],
      ) ||
      (form.primaryGuardianId !== null && oldPrimary !== form.primaryGuardianId)
    ) {
      changed.push("guardians");
    }
    if (!sameSet(l.subjects, [...new Set(form.subjectCodes)])) changed.push("subjects");
    if (changed.length === 0) return false;

    Object.assign(l, {
      firstName: form.firstName.trim(),
      lastName: form.lastName.trim(),
      preferredName: preferred,
      dateOfBirth: form.dateOfBirth,
      gradeCode: form.gradeCode,
      category: form.category,
      learningMode: form.learningMode,
      homeLanguage: language,
      subjects: [...new Set(form.subjectCodes)],
    });
    if (changed.includes("guardians")) setLinks(s, l.id, institutionId, form);
    if (changed.includes("grade")) endClasses(s, l.id, null, "Grade changed", l.gradeCode);
    log(s, actor, {
      action: "learner.update",
      entityType: "learner",
      entityId: l.id,
      targetEmail: null,
      before: null,
      after: { fields: changed },
      reason: null,
      institutionId,
    });
    return true;
  });

export const setLearnerEnrolment = async (
  learnerId: string,
  institutionId: string,
  active: boolean,
  reason: string,
): Promise<boolean> =>
  change((s) => {
    const { l, actor } = managedLearner(s, learnerId, institutionId);
    needReason(reason);
    const current = s.enrolments.find(
      (e) => e.learnerId === l.id && e.institutionId === institutionId && e.status === "active",
    );
    if (active === Boolean(current)) return false;
    const today = new Date().toISOString().slice(0, 10);
    if (active) {
      const year = s.years.find((y) => y.institutionId === institutionId && y.isCurrent);
      s.enrolments.push({
        id: newId(s, "enrolment"),
        learnerId: l.id,
        institutionId,
        academicYear: year?.label ?? null,
        status: "active",
        enrolledOn: today,
        endedOn: null,
        endedReason: null,
      });
    } else if (current) {
      Object.assign(current, {
        status: "withdrawn",
        endedOn: today,
        endedReason: reason.trim(),
      });
      endClasses(s, l.id, institutionId, reason.trim());
    }
    log(s, actor, {
      action: active ? "learner.reinstate" : "learner.withdraw",
      entityType: "learner",
      entityId: l.id,
      targetEmail: null,
      before: { enrolled: !active },
      after: { enrolled: active },
      reason: reason.trim(),
      institutionId,
    });
    return true;
  });

/** my_children(): learners linked to the parent's claimed, active records. */
export const myChildren = async (): Promise<MyChild[]> =>
  read((s) => {
    const u = me(s);
    if (!isActive(u)) return [];
    const children = new Map<string, MyChild>();
    for (const g of s.guardians) {
      const school = s.schools.find((x) => x.id === g.institutionId);
      if (g.userId !== u.id || g.status !== "active" || school?.status !== "active") continue;
      for (const lg of s.learnerGuardians.filter((x) => x.guardianId === g.id)) {
        const l = s.learners.find((x) => x.id === lg.learnerId);
        if (!l) continue;
        const enrolled = isEnrolledAt(s, l.id, school.id);
        const existing = children.get(l.id);
        if (existing && existing.enrolled) continue;
        children.set(l.id, {
          id: l.id,
          learnerNumber: l.learnerNumber,
          firstName: l.firstName,
          lastName: l.lastName,
          preferredName: l.preferredName,
          gradeCode: l.gradeCode,
          institutionName: school.name,
          enrolled,
          relationship: lg.relationship ?? g.relationship,
        });
      }
    }
    return [...children.values()].sort((a, b) => a.firstName.localeCompare(b.firstName));
  });

// ---------------------------------------------------------------------------
// Parent link codes (P3-06)

const openCodeFor = (s: DemoState, learnerId: string, institutionId: string) =>
  s.linkCodes.find(
    (c) =>
      c.learnerId === learnerId &&
      c.institutionId === institutionId &&
      !c.usedAt &&
      !c.revokedAt &&
      c.expiresAt > new Date().toISOString(),
  );

export const issueLinkCode = async (
  learnerId: string,
  institutionId: string,
): Promise<IssuedCode> =>
  change((s) => {
    const { l, actor } = managedLearner(s, learnerId, institutionId);
    if (!isEnrolledAt(s, l.id, institutionId)) fail("LBR80", "Learner is not enrolled here");
    const now = new Date().toISOString();
    for (const c of s.linkCodes) {
      if (c.learnerId === l.id && c.institutionId === institutionId && !c.usedAt && !c.revokedAt) {
        c.revokedAt = now;
      }
    }
    const bytes = new Uint8Array(8);
    crypto.getRandomValues(bytes);
    const raw = Array.from(bytes, (b) => LINK_CODE_ALPHABET[b % 32]).join("");
    const code = `${raw.slice(0, 4)}-${raw.slice(4)}`;
    const expiresAt = new Date(Date.now() + 14 * 86_400_000).toISOString();
    s.linkCodes.push({
      id: newId(s, "code"),
      learnerId: l.id,
      institutionId,
      code,
      expiresAt,
      usedAt: null,
      usedBy: null,
      revokedAt: null,
      createdAt: now,
    });
    log(s, actor, {
      action: "learner.link_code_issue",
      entityType: "learner",
      entityId: l.id,
      targetEmail: null,
      before: null,
      after: { expires_at: expiresAt },
      reason: null,
      institutionId,
    });
    return { code, expiresAt };
  });

export const openLinkCode = async (
  learnerId: string,
  institutionId: string,
): Promise<OpenCode | null> =>
  read((s) => {
    requireSchoolAdmin(s, institutionId);
    const c = openCodeFor(s, learnerId, institutionId);
    return c ? { id: c.id, createdAt: c.createdAt, expiresAt: c.expiresAt } : null;
  });

export const revokeLinkCode = async (id: string): Promise<boolean> =>
  change((s) => {
    const c = s.linkCodes.find((x) => x.id === id) ?? notFound();
    let actor: ReturnType<typeof requireSchoolAdmin>;
    try {
      actor = requireSchoolAdmin(s, c.institutionId);
    } catch {
      return notFound();
    }
    if (c.usedAt || c.revokedAt) return false;
    c.revokedAt = new Date().toISOString();
    log(s, actor, {
      action: "learner.link_code_revoke",
      entityType: "learner",
      entityId: c.learnerId,
      targetEmail: null,
      before: null,
      after: null,
      reason: null,
      institutionId: c.institutionId,
    });
    return true;
  });

/** link_child_with_code(): returns a status rather than failing, like the SQL. */
export const linkChildWithCode = async (
  code: string,
  relationship: Relationship,
): Promise<LinkResult> =>
  change((s) => {
    const u = me(s);
    if (!isActive(u)) return notAllowed();
    const nothing = { learnerFirstName: null, institutionName: null };
    const hourAgo = new Date(Date.now() - 3_600_000).toISOString();
    const failures = s.linkAttempts.filter((a) => a.userId === u.id && !a.ok && a.at > hourAgo);
    if (failures.length >= 5) return { status: "locked", ...nothing };

    const wanted = normalizeLinkCode(code);
    const now = new Date().toISOString();
    const c = s.linkCodes.find(
      (x) =>
        x.code === wanted &&
        !x.usedAt &&
        !x.revokedAt &&
        x.expiresAt > now &&
        s.schools.find((sc) => sc.id === x.institutionId)?.status === "active" &&
        isEnrolledAt(s, x.learnerId, x.institutionId),
    );
    if (!c) {
      s.linkAttempts.push({ userId: u.id, at: now, ok: false });
      return { status: "invalid", ...nothing };
    }
    const l = s.learners.find((x) => x.id === c.learnerId) ?? notFound();
    const school = s.schools.find((x) => x.id === c.institutionId) ?? notFound();
    const childName = l.preferredName ?? l.firstName;
    const already = s.learnerGuardians.some(
      (lg) =>
        lg.learnerId === l.id &&
        s.guardians.some(
          (g) => g.id === lg.guardianId && g.userId === u.id && g.status === "active",
        ),
    );
    if (already)
      return {
        status: "already_linked",
        learnerFirstName: childName,
        institutionName: school.name,
      };

    let guardian =
      s.guardians.find(
        (g) => g.institutionId === school.id && g.userId === u.id && g.status === "active",
      ) ??
      s.guardians.find(
        (g) =>
          g.institutionId === school.id &&
          g.userId === null &&
          g.status === "active" &&
          g.email === u.email,
      );
    if (guardian) {
      guardian.userId = u.id;
    } else {
      const parts = u.fullName.trim().split(/\s+/);
      const last = parts.length > 1 ? parts.pop()! : (parts[0] ?? u.email);
      guardian = {
        id: newId(s, "guardian"),
        institutionId: school.id,
        firstName: parts.join(" ") || last,
        lastName: last,
        relationship,
        email: u.email,
        phone: null,
        language: u.language,
        contactEmail: true,
        contactSms: false,
        contactWhatsapp: false,
        status: "active",
        userId: u.id,
      };
      s.guardians.push(guardian);
    }
    const hasPrimary = s.learnerGuardians.some((lg) => lg.learnerId === l.id && lg.isPrimary);
    s.learnerGuardians.push({
      learnerId: l.id,
      guardianId: guardian.id,
      isPrimary: !hasPrimary,
      relationship,
      linkedVia: "code",
    });
    c.usedAt = now;
    c.usedBy = u.id;
    s.linkAttempts.push({ userId: u.id, at: now, ok: true });
    log(
      s,
      { u, actorRole: "self" },
      {
        action: "learner.parent_link",
        entityType: "learner",
        entityId: l.id,
        targetEmail: null,
        before: null,
        after: { relationship, via: "code" },
        reason: null,
        institutionId: school.id,
      },
    );
    return { status: "linked", learnerFirstName: childName, institutionName: school.name };
  });

// ---------------------------------------------------------------------------
// Bulk learner import (P3-07)

/** Put the whole demo back to a saved copy (a failed import row is undone). */
function restore(snapshot: string) {
  cache = JSON.parse(snapshot) as DemoState;
  save();
}

export const startImport = async (
  institutionId: string,
  fileName: string,
  totalRows: number,
  rejectedLines: number[],
): Promise<string> =>
  change((s) => {
    const actor = requireSchoolAdmin(s, institutionId);
    const rejected = [...new Set(rejectedLines)];
    if (totalRows < 1 || totalRows > 1000 || rejected.length > totalRows) {
      fail("LBR76", "An import holds 1 to 1000 rows");
    }
    const id = newId(s, "import");
    s.imports.push({
      id,
      institutionId,
      fileName: fileName.trim().slice(0, 200) || "learners.csv",
      totalRows,
      createdCount: 0,
      failedCount: rejected.length,
      createdAt: new Date().toISOString(),
      finishedAt: null,
      createdBy: actor.u.id,
    });
    for (const line of rejected) {
      s.importRows.push({
        importId: id,
        line,
        status: "failed",
        learnerId: null,
        errorCode: "LBR79",
        errorHint: null,
      });
    }
    log(s, actor, {
      action: "learner.import_start",
      entityType: "learner_import",
      entityId: id,
      targetEmail: null,
      before: null,
      after: { rows: totalRows, rejected: rejected.length },
      reason: null,
      institutionId,
    });
    return id;
  });

/** import_guardian(): the school's record with this email or mobile, or a new one. */
async function importGuardian(
  institutionId: string,
  g: NonNullable<CleanImportRow["guardian"]>,
): Promise<string> {
  const found = read((s) =>
    s.guardians.find(
      (x) =>
        x.institutionId === institutionId &&
        x.status === "active" &&
        ((g.email && x.email === g.email) || (!g.email && g.phone && x.phone === g.phone)),
    ),
  );
  if (found) return found.id;
  if (!g.firstName || !g.lastName || !g.relationship) {
    fail("LBR74", "New parent needs a name and relationship", "guardian");
  }
  return addGuardian(institutionId, {
    firstName: g.firstName,
    lastName: g.lastName,
    relationship: g.relationship,
    email: g.email ?? "",
    phone: g.phone ?? "",
    language: "en",
    contactEmail: Boolean(g.email),
    contactSms: !g.email,
    contactWhatsapp: false,
  });
}

export async function importRows(
  importId: string,
  rows: CleanImportRow[],
  makeCodes: boolean,
): Promise<ImportResult[]> {
  const imp = read((s) => {
    const i = s.imports.find((x) => x.id === importId);
    if (!i || i.finishedAt) return fail("LBR76", "Import not found or finished");
    try {
      requireSchoolAdmin(s, i.institutionId);
    } catch {
      fail("LBR76", "Import not found or finished");
    }
    return i;
  });
  if (rows.length > 100) fail("LBR76", "Send at most 100 rows at a time");
  const results: ImportResult[] = [];
  let created = 0;
  let failed = 0;
  for (const row of rows) {
    const done = read((s) =>
      s.importRows.some((r) => r.importId === importId && r.line === row.line),
    );
    if (done) continue;
    const snapshot = JSON.stringify(state());
    try {
      const guardianId = row.guardian
        ? await importGuardian(imp.institutionId, row.guardian)
        : null;
      const { id, learnerNumber } = await registerLearner(imp.institutionId, {
        firstName: row.firstName,
        lastName: row.lastName,
        preferredName: row.preferredName ?? "",
        dateOfBirth: row.dateOfBirth,
        gradeCode: row.gradeCode,
        category: row.category,
        learningMode: row.learningMode,
        homeLanguage: row.homeLanguage ?? "",
        guardianIds: guardianId ? [guardianId] : [],
        primaryGuardianId: guardianId,
        subjectCodes: row.subjectCodes,
        consent: true,
      });
      const linkCode = makeCodes ? (await issueLinkCode(id, imp.institutionId)).code : null;
      change((s) => {
        s.importRows.push({
          importId,
          line: row.line,
          status: "created",
          learnerId: id,
          errorCode: null,
          errorHint: null,
        });
      });
      created += 1;
      results.push({ line: row.line, status: "created", learnerNumber, linkCode, error: null });
    } catch (e) {
      restore(snapshot);
      const err = e && typeof e === "object" ? (e as { code?: string; hint?: string }) : {};
      change((s) => {
        s.importRows.push({
          importId,
          line: row.line,
          status: "failed",
          learnerId: null,
          errorCode: err.code ?? null,
          errorHint: err.hint ?? null,
        });
      });
      failed += 1;
      results.push({
        line: row.line,
        status: "failed",
        learnerNumber: null,
        linkCode: null,
        error: importErrorMessage(err.code ?? null, err.hint ?? null),
      });
    }
  }
  change((s) => {
    const i = s.imports.find((x) => x.id === importId);
    if (!i) return;
    i.createdCount += created;
    i.failedCount += failed;
    if (s.importRows.filter((r) => r.importId === importId).length >= i.totalRows) {
      i.finishedAt = new Date().toISOString();
    }
    log(s, requireSchoolAdmin(s, i.institutionId), {
      action: "learner.import_batch",
      entityType: "learner_import",
      entityId: importId,
      targetEmail: null,
      before: null,
      after: { created, failed },
      reason: null,
      institutionId: i.institutionId,
    });
  });
  return results;
}

export const listImports = async (institutionId: string): Promise<PastImport[]> =>
  read((s) => {
    requireSchoolAdmin(s, institutionId);
    return s.imports
      .filter((i) => i.institutionId === institutionId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((i) => ({
        id: i.id,
        fileName: i.fileName,
        totalRows: i.totalRows,
        createdCount: i.createdCount,
        failedCount: i.failedCount,
        createdAt: i.createdAt,
        finishedAt: i.finishedAt,
        createdByEmail: emailOf(s, i.createdBy),
      }));
  });

export const importReport = async (importId: string): Promise<ReportLine[]> =>
  read((s) => {
    const i = s.imports.find((x) => x.id === importId) ?? notFound();
    try {
      requireSchoolAdmin(s, i.institutionId);
    } catch {
      notFound();
    }
    return s.importRows
      .filter((r) => r.importId === importId)
      .sort((a, b) => a.line - b.line)
      .map((r) => {
        const l = s.learners.find((x) => x.id === r.learnerId);
        return {
          line: r.line,
          status: r.status,
          learnerNumber: l?.learnerNumber ?? null,
          name: l ? `${l.firstName} ${l.lastName}` : null,
          error:
            r.status === "created"
              ? null
              : r.errorCode === "LBR79"
                ? "Failed the check before import."
                : importErrorMessage(r.errorCode, r.errorHint),
        };
      });
  });

// ---------------------------------------------------------------------------
// Classes and class lists (P3-08)

const todayDate = () => new Date().toISOString().slice(0, 10);

function currentClassOf(s: DemoState, learnerId: string, institutionId: string) {
  const m = s.classMemberships.find(
    (x) => x.learnerId === learnerId && x.institutionId === institutionId && x.endedOn === null,
  );
  const c = m ? s.classes.find((x) => x.id === m.classId) : undefined;
  return { classId: c?.id ?? null, className: c?.name ?? null };
}

/** End current class memberships (at one school, or wherever the grade no longer fits). */
function endClasses(
  s: DemoState,
  learnerId: string,
  institutionId: string | null,
  reason: string,
  newGrade?: string,
) {
  for (const m of s.classMemberships) {
    if (m.learnerId !== learnerId || m.endedOn !== null) continue;
    if (institutionId && m.institutionId !== institutionId) continue;
    if (newGrade && s.classes.find((c) => c.id === m.classId)?.gradeCode === newGrade) continue;
    m.endedOn = m.startedOn > todayDate() ? m.startedOn : todayDate();
    m.endedReason = reason;
  }
}

const countIn = (s: DemoState, classId: string) =>
  s.classMemberships.filter((m) => m.classId === classId && m.endedOn === null).length;

export const listClasses = async (institutionId: string): Promise<SchoolClass[]> =>
  read((s) => {
    requireSchoolAdmin(s, institutionId);
    return s.classes
      .filter((c) => c.institutionId === institutionId)
      .map((c) => {
        const y = s.years.find((x) => x.id === c.academicYearId);
        return {
          id: c.id,
          name: c.name,
          gradeCode: c.gradeCode,
          academicYearId: c.academicYearId,
          academicYear: y?.label ?? "",
          yearIsCurrent: y?.isCurrent ?? false,
          capacity: c.capacity,
          room: c.room,
          status: c.status,
          learnerCount: countIn(s, c.id),
          yearStarts: y?.startsOn ?? "",
        };
      })
      .sort(
        (a, b) =>
          b.yearStarts.localeCompare(a.yearStarts) ||
          Number(a.status === "archived") - Number(b.status === "archived") ||
          gradeOrder(a.gradeCode) - gradeOrder(b.gradeCode) ||
          a.name.localeCompare(b.name, undefined, { numeric: true }),
      )
      .map(({ yearStarts: _y, ...c }) => c);
  });

export const saveClass = async (
  institutionId: string,
  classId: string | null,
  form: ClassForm,
): Promise<string> =>
  change((s) => {
    const actor = requireSchoolAdmin(s, institutionId);
    const name = form.name.trim();
    const capacity = form.capacity.trim() ? Number(form.capacity) : null;
    const room = form.room.trim() || null;
    if (!name || name.length > 40) fail("LBR85", "Invalid class name", "name");
    if (capacity !== null && !(Number.isInteger(capacity) && capacity >= 1 && capacity <= 200)) {
      fail("LBR85", "Invalid capacity", "capacity");
    }
    if (!s.years.some((y) => y.id === form.academicYearId && y.institutionId === institutionId)) {
      fail("LBR85", "Choose one of your school's academic years", "year");
    }
    const school = s.schools.find((x) => x.id === institutionId) ?? notFound();
    if (!school.grades.includes(form.gradeCode)) fail("LBR85", "Grade not offered", "grade");
    if (
      s.classes.some(
        (c) =>
          c.academicYearId === form.academicYearId &&
          c.name.toLowerCase() === name.toLowerCase() &&
          c.id !== classId,
      )
    ) {
      fail("LBR86", "Class name already used this year", "name");
    }
    if (!classId) {
      const id = newId(s, "class");
      s.classes.push({
        id,
        institutionId,
        academicYearId: form.academicYearId,
        gradeCode: form.gradeCode,
        name,
        capacity,
        room,
        status: "active",
      });
      log(s, actor, {
        action: "class.create",
        entityType: "class",
        entityId: id,
        targetEmail: null,
        before: null,
        after: { name, grade: form.gradeCode },
        reason: null,
        institutionId,
      });
      return id;
    }
    const c =
      s.classes.find((x) => x.id === classId && x.institutionId === institutionId) ?? notFound();
    const count = countIn(s, c.id);
    if (c.gradeCode !== form.gradeCode && count > 0) {
      fail("LBR85", "Move the learners out before changing the grade", "grade");
    }
    if (capacity !== null && capacity < count)
      fail("LBR85", "More learners than the new capacity", "capacity");
    const before = { name: c.name, grade: c.gradeCode, capacity: c.capacity, room: c.room };
    Object.assign(c, {
      academicYearId: form.academicYearId,
      gradeCode: form.gradeCode,
      name,
      capacity,
      room,
    });
    log(s, actor, {
      action: "class.update",
      entityType: "class",
      entityId: c.id,
      targetEmail: null,
      before,
      after: { name, grade: form.gradeCode, capacity, room },
      reason: null,
      institutionId,
    });
    return c.id;
  });

export const setClassStatus = async (
  classId: string,
  status: "active" | "archived",
): Promise<boolean> =>
  change((s) => {
    const c = s.classes.find((x) => x.id === classId) ?? notFound();
    let actor: ReturnType<typeof requireSchoolAdmin>;
    try {
      actor = requireSchoolAdmin(s, c.institutionId);
    } catch {
      return notFound();
    }
    if (c.status === status) return false;
    if (status === "archived" && countIn(s, c.id) > 0) fail("LBR88", "Move the learners out first");
    const before = c.status;
    c.status = status;
    log(s, actor, {
      action: status === "archived" ? "class.archive" : "class.restore",
      entityType: "class",
      entityId: c.id,
      targetEmail: null,
      before: { status: before },
      after: { status },
      reason: null,
      institutionId: c.institutionId,
    });
    return true;
  });

/** assign_learners_to_class(): all or nothing, like the SQL. */
export const assignToClass = async (
  institutionId: string,
  learnerIds: string[],
  classId: string | null,
  reason: string,
): Promise<number> => {
  const snapshot = JSON.stringify(state());
  try {
    return change((s) => {
      const actor = requireSchoolAdmin(s, institutionId);
      const target = classId
        ? (s.classes.find((c) => c.id === classId && c.institutionId === institutionId) ??
          notFound())
        : null;
      if (target && target.status !== "active") fail("LBR88", "Class is archived", "archived");
      const why = reason.trim() || null;
      let changed = 0;
      for (const id of [...new Set(learnerIds)]) {
        if (!isEnrolledAt(s, id, institutionId))
          fail("LBR87", "Learner not enrolled here", "enrolment");
        const l = s.learners.find((x) => x.id === id) ?? notFound();
        if (target && l.gradeCode !== target.gradeCode)
          fail("LBR87", "Learner is in another grade", "grade");
        const current = s.classMemberships.find(
          (m) => m.learnerId === id && m.institutionId === institutionId && m.endedOn === null,
        );
        if ((current?.classId ?? null) === classId) continue;
        if (current) {
          if (current.startedOn === todayDate()) {
            s.classMemberships = s.classMemberships.filter((m) => m !== current);
          } else {
            current.endedOn = todayDate();
            current.endedReason = why ?? (classId ? "Moved class" : "Taken out of class");
          }
        }
        if (target) {
          s.classMemberships.push({
            id: newId(s, "class-member"),
            classId: target.id,
            learnerId: id,
            institutionId,
            startedOn: todayDate(),
            endedOn: null,
            endedReason: null,
          });
          notifyClassPlacement(s, id, target.id);
        }
        changed += 1;
        log(s, actor, {
          action: "learner.class_change",
          entityType: "learner",
          entityId: id,
          targetEmail: null,
          before: { class_id: current?.classId ?? null },
          after: { class_id: classId },
          reason: why,
          institutionId,
        });
      }
      if (target?.capacity && countIn(s, target.id) > target.capacity)
        fail("LBR88", "Class is full", "full");
      return changed;
    });
  } catch (e) {
    restore(snapshot);
    throw e;
  }
};

export const promoteClass = async (fromClassId: string, toClassId: string): Promise<number> => {
  const { from, to, ids, label } = read((s) => {
    const f = s.classes.find((c) => c.id === fromClassId);
    const t = s.classes.find((c) => c.id === toClassId);
    if (!f || !t || f.institutionId !== t.institutionId) return notFound();
    requireSchoolAdmin(s, f.institutionId);
    const fy = s.years.find((y) => y.id === f.academicYearId);
    const ty = s.years.find((y) => y.id === t.academicYearId);
    if (!fy || !ty || ty.startsOn <= fy.startsOn)
      fail("LBR85", "Promote into a later year", "year");
    return {
      from: f,
      to: t,
      label: ty.label,
      ids: s.classMemberships
        .filter((m) => m.classId === f.id && m.endedOn === null)
        .map((m) => m.learnerId),
    };
  });
  const snapshot = JSON.stringify(state());
  try {
    change((s) => {
      for (const l of s.learners) if (ids.includes(l.id)) l.gradeCode = to.gradeCode;
    });
    const moved = await assignToClass(
      from.institutionId,
      ids,
      to.id,
      `Promoted to ${to.name} (${label})`,
    );
    change((s) =>
      log(s, requireSchoolAdmin(s, from.institutionId), {
        action: "class.promote",
        entityType: "class",
        entityId: from.id,
        targetEmail: null,
        before: { class: from.name, grade: from.gradeCode },
        after: { class: to.name, grade: to.gradeCode, learners: moved },
        reason: null,
        institutionId: from.institutionId,
      }),
    );
    return moved;
  } catch (e) {
    restore(snapshot);
    throw e;
  }
};

export const classList = async (classId: string): Promise<ClassListEntry[]> =>
  read((s) => {
    const c = s.classes.find((x) => x.id === classId) ?? notFound();
    try {
      requireSchoolAdmin(s, c.institutionId);
    } catch {
      notFound();
    }
    return s.classMemberships
      .filter((m) => m.classId === classId)
      .flatMap((m) => {
        const l = s.learners.find((x) => x.id === m.learnerId);
        return l
          ? [
              {
                learnerId: l.id,
                learnerNumber: l.learnerNumber,
                firstName: l.firstName,
                lastName: l.lastName,
                preferredName: l.preferredName,
                gradeCode: l.gradeCode,
                startedOn: m.startedOn,
                endedOn: m.endedOn,
                endedReason: m.endedReason,
              },
            ]
          : [];
      })
      .sort(
        (a, b) =>
          Number(a.endedOn !== null) - Number(b.endedOn !== null) ||
          a.lastName.localeCompare(b.lastName) ||
          a.firstName.localeCompare(b.firstName),
      );
  });

export const learnerClassHistory = async (
  learnerId: string,
  institutionId: string,
): Promise<ClassHistoryEntry[]> =>
  read((s) => {
    requireSchoolAdmin(s, institutionId);
    return s.classMemberships
      .filter((m) => m.learnerId === learnerId && m.institutionId === institutionId)
      .sort((a, b) => b.startedOn.localeCompare(a.startedOn))
      .map((m) => {
        const c = s.classes.find((x) => x.id === m.classId);
        return {
          classId: m.classId,
          className: c?.name ?? "",
          gradeCode: c?.gradeCode ?? "",
          academicYear: s.years.find((y) => y.id === c?.academicYearId)?.label ?? "",
          startedOn: m.startedOn,
          endedOn: m.endedOn,
          endedReason: m.endedReason,
        };
      });
  });

// ---------------------------------------------------------------------------
// Subject offering (P3-09)

/** subject_offered(): the school's offering, or the CAPS phases if it has none. */
function subjectOffered(
  s: DemoState,
  institutionId: string,
  code: string,
  gradeCode: string,
): boolean {
  const own = s.offering.filter((o) => o.institutionId === institutionId);
  if (own.length > 0) return own.some((o) => o.subjectCode === code && o.gradeCode === gradeCode);
  const grade = DEMO_GRADE_LEVELS.find((g) => g.code === gradeCode);
  return subjectsForGrade(DEMO_SUBJECTS, grade).some((x) => x.code === code);
}

const visibleSubjects = (s: DemoState, institutionId: string) => [
  ...DEMO_SUBJECTS.map((x) => ({ ...x, phases: [...x.phases], isOwn: false })),
  ...s.ownSubjects
    .filter((o) => o.institutionId === institutionId)
    .map((o) => ({
      code: o.code,
      name: o.name,
      phases: ["foundation", "intermediate", "senior", "fet"],
      isOwn: true,
    })),
];

export const listSchoolSubjects = async (institutionId: string): Promise<OfferedSubject[]> =>
  read((s) => {
    requireMember(s, institutionId);
    return visibleSubjects(s, institutionId).map((x) => ({
      code: x.code,
      name: x.name,
      phases: x.phases,
      isOwn: x.isOwn,
      grades: DEMO_GRADE_LEVELS.map((g) => g.code as string).filter((g) =>
        s.offering.some(
          (o) => o.institutionId === institutionId && o.subjectCode === x.code && o.gradeCode === g,
        ),
      ),
      learnerCount: s.learners.filter(
        (l) => l.subjects.includes(x.code) && isEnrolledAt(s, l.id, institutionId),
      ).length,
    }));
  });

export const setSubjectOffering = async (
  institutionId: string,
  subjectCode: string,
  grades: string[],
): Promise<void> =>
  change((s) => {
    const actor = requireSchoolAdmin(s, institutionId);
    const subject =
      visibleSubjects(s, institutionId).find((x) => x.code === subjectCode) ?? notFound();
    const school = s.schools.find((x) => x.id === institutionId) ?? notFound();
    const wanted = [...new Set(grades)].sort();
    if (wanted.some((g) => !school.grades.includes(g)))
      fail("LBR90", "Grade not offered by the school", "grades");
    if (!subject.isOwn) {
      const fits = (g: string) =>
        subjectsForGrade(
          DEMO_SUBJECTS,
          DEMO_GRADE_LEVELS.find((x) => x.code === g),
        ).some((x) => x.code === subjectCode);
      if (wanted.some((g) => !fits(g)))
        fail("LBR90", "Not a CAPS subject for that grade", "grades");
    }
    const before = s.offering
      .filter((o) => o.institutionId === institutionId && o.subjectCode === subjectCode)
      .map((o) => o.gradeCode)
      .sort();
    if (before.join() === wanted.join()) return;
    s.offering = s.offering.filter(
      (o) => !(o.institutionId === institutionId && o.subjectCode === subjectCode),
    );
    for (const g of wanted) s.offering.push({ institutionId, subjectCode, gradeCode: g });
    log(s, actor, {
      action: "subject.offering",
      entityType: "subject",
      entityId: subjectCode,
      targetEmail: null,
      before: { grades: before },
      after: { grades: wanted },
      reason: null,
      institutionId,
    });
  });

export const addSchoolSubject = async (
  institutionId: string,
  name: string,
  grades: string[],
): Promise<string> => {
  const code = change((s) => {
    const actor = requireSchoolAdmin(s, institutionId);
    const clean = name.trim();
    if (clean.length < 2 || clean.length > 60) fail("LBR90", "Invalid subject name", "name");
    if (
      visibleSubjects(s, institutionId).some((x) => x.name.toLowerCase() === clean.toLowerCase())
    ) {
      fail("LBR91", "Subject already exists", "name");
    }
    const id = `S${clean
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, "")
      .slice(0, 8)}${s.nextId + 1}`;
    s.nextId += 1;
    s.ownSubjects.push({ code: id, name: clean, institutionId });
    log(s, actor, {
      action: "subject.create",
      entityType: "subject",
      entityId: id,
      targetEmail: null,
      before: null,
      after: { name: clean },
      reason: null,
      institutionId,
    });
    return id;
  });
  await setSubjectOffering(institutionId, code, grades);
  return code;
};

function managedClass(s: DemoState, classId: string) {
  const c = s.classes.find((x) => x.id === classId) ?? notFound();
  try {
    return { c, actor: requireSchoolAdmin(s, c.institutionId) };
  } catch {
    return notFound();
  }
}

export const classSubjects = async (classId: string): Promise<string[]> =>
  read((s) => {
    managedClass(s, classId);
    return s.classSubjects
      .filter((x) => x.classId === classId)
      .map((x) => x.subjectCode)
      .sort();
  });

export const setClassSubjects = async (classId: string, codes: string[]): Promise<void> =>
  change((s) => {
    const { c, actor } = managedClass(s, classId);
    const wanted = [...new Set(codes)].sort();
    const bad = wanted.find((code) => !subjectOffered(s, c.institutionId, code, c.gradeCode));
    if (bad) fail("LBR92", "Subject not offered for the class grade", bad);
    const before = s.classSubjects
      .filter((x) => x.classId === classId)
      .map((x) => x.subjectCode)
      .sort();
    if (before.join() === wanted.join()) return;
    s.classSubjects = [
      ...s.classSubjects.filter((x) => x.classId !== classId),
      ...wanted.map((subjectCode) => ({ classId, subjectCode })),
    ];
    log(s, actor, {
      action: "class.subjects",
      entityType: "class",
      entityId: classId,
      targetEmail: null,
      before: { subjects: before },
      after: { subjects: wanted },
      reason: null,
      institutionId: c.institutionId,
    });
  });

export const applyClassSubjects = async (classId: string): Promise<number> =>
  change((s) => {
    const { c, actor } = managedClass(s, classId);
    const codes = s.classSubjects.filter((x) => x.classId === classId).map((x) => x.subjectCode);
    let changed = 0;
    for (const m of s.classMemberships.filter((x) => x.classId === classId && x.endedOn === null)) {
      const l = s.learners.find((x) => x.id === m.learnerId);
      if (!l) continue;
      const missing = codes.filter((code) => !l.subjects.includes(code));
      if (missing.length > 0) {
        l.subjects.push(...missing);
        changed += 1;
      }
    }
    log(s, actor, {
      action: "class.subjects_applied",
      entityType: "class",
      entityId: classId,
      targetEmail: null,
      before: null,
      after: { learners: changed },
      reason: null,
      institutionId: c.institutionId,
    });
    return changed;
  });

/** my_subjects(): only the signed-in learner's own subjects, while enrolled. */
export const mySubjects = async (): Promise<MySubject[]> =>
  read((s) => {
    const u = me(s);
    if (!isActive(u)) return [];
    return s.learners
      .filter((l) => l.userId === u.id)
      .flatMap((l) =>
        s.enrolments
          .filter((e) => e.learnerId === l.id && e.status === "active")
          .flatMap((e) => {
            const school = s.schools.find((x) => x.id === e.institutionId);
            if (school?.status !== "active") return [];
            return visibleSubjects(s, school.id)
              .filter((x) => l.subjects.includes(x.code))
              .map((x) => ({
                code: x.code,
                name: x.name,
                institutionId: school.id,
                institutionName: school.name,
              }));
          }),
      )
      .sort((a, b) => a.name.localeCompare(b.name));
  });

// ---------------------------------------------------------------------------
// Teaching assignments (P3-10)

const isCurrentTeaching = (a: { startsOn: string; endsOn: string | null }, day = todayDate()) =>
  a.startsOn <= day && (a.endsOn === null || a.endsOn >= day);
const overlapsFrom = (a: { startsOn: string; endsOn: string | null }, from: string) =>
  a.endsOn === null || a.endsOn >= from;

function teacherName(s: DemoState, membershipId: string) {
  const m = s.memberships.find((x) => x.id === membershipId);
  const u = s.users.find((x) => x.id === m?.userId);
  return { name: u?.fullName || u?.email || "", email: u?.email ?? "" };
}

export const classTeaching = async (classId: string): Promise<ClassTeaching[]> =>
  read((s) => {
    managedClass(s, classId);
    const subjects = visibleSubjects(
      s,
      s.classes.find((c) => c.id === classId)?.institutionId ?? "",
    );
    return s.teaching
      .filter((a) => a.classId === classId)
      .map((a) => {
        const who = teacherName(s, a.membershipId);
        return {
          id: a.id,
          subjectCode: a.subjectCode,
          subjectName: subjects.find((x) => x.code === a.subjectCode)?.name ?? a.subjectCode,
          membershipId: a.membershipId,
          teacherName: who.name,
          teacherEmail: who.email,
          role: a.role,
          canMark: a.canMark,
          startsOn: a.startsOn,
          endsOn: a.endsOn,
          endedReason: a.endedReason,
        };
      })
      .sort(
        (a, b) =>
          Number(a.endsOn !== null && a.endsOn < todayDate()) -
            Number(b.endsOn !== null && b.endsOn < todayDate()) ||
          a.subjectName.localeCompare(b.subjectName) ||
          (a.role === b.role ? 0 : a.role === "lead" ? -1 : 1),
      );
  });

export const assignTeacher = async (
  classId: string,
  subjectCode: string,
  membershipId: string,
  role: TeachingRole,
  startsOn: string | null,
  canMark: boolean,
): Promise<string> =>
  change((s) => {
    const c = s.classes.find((x) => x.id === classId) ?? notFound();
    const actor = requireSchoolAdmin(s, c.institutionId);
    if (c.status !== "active") fail("LBR95", "Class is archived", "class");
    const m = s.memberships.find((x) => x.id === membershipId);
    if (!m || m.institutionId !== c.institutionId || m.status !== "active") {
      fail("LBR95", "Not an active member of staff here", "teacher");
    }
    if (m.grades.length > 0 && !m.grades.includes(c.gradeCode)) {
      fail("LBR96", "Teacher does not teach this grade", "teacher");
    }
    const classCodes = s.classSubjects.filter((x) => x.classId === c.id).map((x) => x.subjectCode);
    const takes =
      classCodes.length > 0
        ? classCodes.includes(subjectCode)
        : subjectOffered(s, c.institutionId, subjectCode, c.gradeCode);
    if (!takes) fail("LBR95", "Class does not take this subject", "subject");
    const start = startsOn || todayDate();
    const year = s.years.find((y) => y.id === c.academicYearId);
    if (year && start > year.endsOn)
      fail("LBR95", "Starts after the academic year ends", "starts_on");
    const same = s.teaching.filter(
      (a) => a.classId === c.id && a.subjectCode === subjectCode && overlapsFrom(a, start),
    );
    if (same.some((a) => a.membershipId === m.id)) fail("LBR98", "Already assigned", "teacher");
    if (role === "lead" && same.some((a) => a.role === "lead")) {
      fail("LBR97", "Class already has a lead teacher for this subject", "role");
    }
    const id = newId(s, "teach");
    s.teaching.push({
      id,
      institutionId: c.institutionId,
      classId: c.id,
      subjectCode,
      membershipId: m.id,
      role,
      canMark,
      startsOn: start,
      endsOn: null,
      endedReason: null,
    });
    log(s, actor, {
      action: "teaching.assign",
      entityType: "class",
      entityId: c.id,
      targetEmail: emailOf(s, m.userId),
      before: null,
      after: { subject: subjectCode, role, starts_on: start },
      reason: null,
      institutionId: c.institutionId,
    });
    return id;
  });

export const endTeaching = async (
  assignmentId: string,
  endsOn: string | null,
  reason: string,
): Promise<boolean> =>
  change((s) => {
    const a = s.teaching.find((x) => x.id === assignmentId) ?? notFound();
    let actor: ReturnType<typeof requireSchoolAdmin>;
    try {
      actor = requireSchoolAdmin(s, a.institutionId);
    } catch {
      return notFound();
    }
    needReason(reason);
    let end = endsOn || todayDate();
    if (a.endsOn !== null && a.endsOn <= end) return false;
    if (end < a.startsOn) {
      end = new Date(Date.parse(a.startsOn) - 86_400_000).toISOString().slice(0, 10);
    }
    a.endsOn = end;
    a.endedReason = reason.trim();
    log(s, actor, {
      action: "teaching.end",
      entityType: "class",
      entityId: a.classId,
      targetEmail: null,
      before: null,
      after: { ends_on: end, subject: a.subjectCode },
      reason: reason.trim(),
      institutionId: a.institutionId,
    });
    return true;
  });

/** my_teaching(): the signed-in teacher's current and upcoming classes. */
export const myTeaching = async (): Promise<MyTeaching[]> =>
  read((s) => {
    const u = me(s);
    if (!isActive(u)) return [];
    return s.teaching
      .filter((a) => {
        const m = s.memberships.find((x) => x.id === a.membershipId);
        const school = s.schools.find((x) => x.id === a.institutionId);
        return (
          m?.userId === u.id &&
          m.status === "active" &&
          school?.status === "active" &&
          (a.endsOn === null || a.endsOn >= todayDate())
        );
      })
      .map((a) => {
        const c = s.classes.find((x) => x.id === a.classId)!;
        const school = s.schools.find((x) => x.id === a.institutionId)!;
        return {
          id: a.id,
          institutionId: school.id,
          institutionName: school.name,
          classId: c.id,
          className: c.name,
          gradeCode: c.gradeCode,
          subjectCode: a.subjectCode,
          subjectName:
            visibleSubjects(s, school.id).find((x) => x.code === a.subjectCode)?.name ??
            a.subjectCode,
          role: a.role,
          canMark: a.canMark,
          startsOn: a.startsOn,
          endsOn: a.endsOn,
          learnerCount: countIn(s, c.id),
        };
      })
      .sort(
        (a, b) =>
          a.className.localeCompare(b.className, undefined, { numeric: true }) ||
          a.subjectName.localeCompare(b.subjectName),
      );
  });

/** my_class_list(): only for a current teacher of the class; names and numbers only. */
export const myClassList = async (classId: string): Promise<TaughtLearner[]> =>
  read((s) => {
    const u = me(s);
    const teaches = s.teaching.some((a) => {
      const m = s.memberships.find((x) => x.id === a.membershipId);
      return (
        a.classId === classId && m?.userId === u.id && m.status === "active" && isCurrentTeaching(a)
      );
    });
    if (!teaches || !isActive(u)) fail("42501", "You don't teach this class");
    return s.classMemberships
      .filter((m) => m.classId === classId && m.endedOn === null)
      .flatMap((m) => {
        const l = s.learners.find((x) => x.id === m.learnerId);
        return l
          ? [
              {
                learnerId: l.id,
                learnerNumber: l.learnerNumber,
                firstName: l.firstName,
                lastName: l.lastName,
                preferredName: l.preferredName,
              },
            ]
          : [];
      })
      .sort(
        (a, b) => a.lastName.localeCompare(b.lastName) || a.firstName.localeCompare(b.firstName),
      );
  });

// ---------------------------------------------------------------------------
// Notifications (P4-07)

/** holds_role(): direct roles, school memberships, claimed parent records, enrolled learner logins. */
function holdsRole(
  s: DemoState,
  userId: string,
  role: PlatformRole,
  institutionId: string | null,
): boolean {
  const u = s.users.find((x) => x.id === userId);
  if (!u || !isActive(u)) return false;
  const activeSchool = (id: string) => s.schools.find((x) => x.id === id)?.status === "active";
  const here = (id: string) => institutionId === null || id === institutionId;
  if (institutionId === null && u.globalRoles.includes(role)) return true;
  if (role === "school_admin" || role === "teacher") {
    return s.memberships.some(
      (m) =>
        m.userId === userId &&
        m.role === role &&
        m.status === "active" &&
        activeSchool(m.institutionId) &&
        here(m.institutionId),
    );
  }
  if (role === "parent") {
    return s.guardians.some(
      (g) =>
        g.userId === userId &&
        g.status === "active" &&
        activeSchool(g.institutionId) &&
        here(g.institutionId),
    );
  }
  if (role === "learner") {
    return s.learners.some(
      (l) =>
        l.userId === userId &&
        s.enrolments.some(
          (e) =>
            e.learnerId === l.id &&
            e.status === "active" &&
            activeSchool(e.institutionId) &&
            here(e.institutionId),
        ),
    );
  }
  return false;
}

const canSee = (s: DemoState, userId: string, n: DemoNotification) =>
  n.userId === userId &&
  n.archivedAt === null &&
  (n.audienceRoles === null ||
    n.audienceRoles.some((r) => holdsRole(s, userId, r, n.institutionId)));

function demoPrefs(s: DemoState, userId: string): Preferences {
  const prefs: Preferences = {};
  for (const p of s.notificationPrefs) {
    if (p.userId === userId) prefs[prefKey(p.category, p.channel)] = p.enabled;
  }
  return prefs;
}

/** notify_user(): one notification with its delivery events, following the person's settings. */
function notifyDemo(
  s: DemoState,
  userId: string | null,
  category: NotificationCategory,
  title: string,
  body: string,
  extra: Partial<
    Pick<DemoNotification, "link" | "entityType" | "entityId" | "institutionId" | "audienceRoles">
  > = {},
): void {
  const u = s.users.find((x) => x.id === userId);
  const info = categoryInfo(category);
  if (!u || !info) return;
  const deliveries = planDeliveries(
    info,
    demoPrefs(s, u.id),
    {
      email: u.contactEmail,
      sms: u.contactSms,
      whatsapp: u.contactWhatsapp,
      hasPhone: u.phone !== null,
    },
    isActive(u),
  );
  const now = new Date().toISOString();
  s.notifications.push({
    id: newId(s, "notification"),
    userId: u.id,
    category,
    title,
    body,
    link: extra.link ?? null,
    entityType: extra.entityType ?? null,
    entityId: extra.entityId ?? null,
    institutionId: extra.institutionId ?? null,
    audienceRoles: extra.audienceRoles ?? null,
    createdAt: now,
    readAt: null,
    archivedAt: deliveries[0]?.status === "delivered" ? null : now,
    deliveries,
  });
}

const userByEmail = (s: DemoState, address: string | null) =>
  address ? s.users.find((x) => x.email.toLowerCase() === address.toLowerCase()) : undefined;
const schoolName = (s: DemoState, id: string) => s.schools.find((x) => x.id === id)?.name;

const ROLE_NOTICE: Record<PlatformRole, { label: string; path: string }> = {
  platform_admin: { label: "platform administrator", path: "/admin" },
  school_admin: { label: "school administrator", path: "/school" },
  teacher: { label: "teacher", path: "/teach" },
  learner: { label: "learner", path: "/learn" },
  parent: { label: "parent or guardian", path: "/family" },
};

// The database triggers' notifications, called where demo mode makes the same change.
function notifyRoleGranted(s: DemoState, userId: string, role: PlatformRole) {
  notifyDemo(
    s,
    userId,
    "account",
    `You now have the ${ROLE_NOTICE[role].label} role`,
    "Your account was given new access. Open it from the menu or the role switcher.",
    { link: ROLE_NOTICE[role].path, entityType: "role", entityId: role },
  );
}

function notifyInvitation(
  s: DemoState,
  invitation: { id: string; institutionId: string; email: string; role: MembershipRole },
) {
  notifyDemo(
    s,
    userByEmail(s, invitation.email)?.id ?? null,
    "school",
    `Invitation to join ${schoolName(s, invitation.institutionId) ?? "a school"}`,
    `You've been invited as ${invitation.role === "school_admin" ? "a school administrator" : "a teacher"}. Accept it on My profile.`,
    {
      link: "/account",
      entityType: "invitation",
      entityId: invitation.id,
      institutionId: invitation.institutionId,
    },
  );
}

function notifyGuardianRecord(
  s: DemoState,
  guardian: { id: string; institutionId: string; email: string | null },
) {
  notifyDemo(
    s,
    userByEmail(s, guardian.email)?.id ?? null,
    "family",
    `${schoolName(s, guardian.institutionId) ?? "A school"} added you as a parent or guardian`,
    "Confirm it on My profile to see your children's school details.",
    {
      link: "/account",
      entityType: "guardian",
      entityId: guardian.id,
      institutionId: guardian.institutionId,
    },
  );
}

function notifyChildLinked(s: DemoState, learnerId: string, guardianId: string) {
  const g = s.guardians.find((x) => x.id === guardianId);
  const l = s.learners.find((x) => x.id === learnerId);
  // A parent who linked the child themselves isn't told about it.
  if (!g?.userId || g.userId === demoUserId()) return;
  notifyDemo(
    s,
    g.userId,
    "family",
    `${l?.preferredName ?? l?.firstName ?? "A child"} is now linked to your account`,
    "You can follow their school details on My family.",
    {
      link: "/family",
      entityType: "learner",
      entityId: learnerId,
      institutionId: g.institutionId,
      audienceRoles: ["parent"],
    },
  );
}

function notifyClassPlacement(s: DemoState, learnerId: string, classId: string) {
  const l = s.learners.find((x) => x.id === learnerId);
  const c = s.classes.find((x) => x.id === classId);
  if (!l?.userId || !c) return;
  notifyDemo(
    s,
    l.userId,
    "learning",
    `You're in class ${c.name}`,
    "Your school placed you in a class. Your subjects and timetable follow from it.",
    {
      link: "/learn",
      entityType: "class",
      entityId: classId,
      institutionId: c.institutionId,
      audienceRoles: ["learner"],
    },
  );
}

function toAppNotification(s: DemoState, n: DemoNotification): AppNotification {
  return {
    id: n.id,
    category: n.category,
    title: n.title,
    body: n.body,
    link: n.link,
    entityType: n.entityType,
    entityId: n.entityId,
    institutionId: n.institutionId,
    institutionName: n.institutionId ? (schoolName(s, n.institutionId) ?? null) : null,
    audienceRoles: n.audienceRoles,
    createdAt: n.createdAt,
    readAt: n.readAt,
  };
}

const newestFirst = (a: DemoNotification, b: DemoNotification) =>
  b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id);

function activeMe(s: DemoState): DemoUser {
  const u = me(s);
  return isActive(u) ? u : notAllowed();
}

export const listMyNotifications = async ({
  unreadOnly = false,
  before = null,
  limit = 20,
}: {
  unreadOnly?: boolean;
  before?: { createdAt: string; id: string } | null;
  limit?: number;
}): Promise<NotificationPage> =>
  read((s) => {
    const u = activeMe(s);
    const all = s.notifications
      .filter((n) => canSee(s, u.id, n) && (!unreadOnly || n.readAt === null))
      .sort(newestFirst)
      .filter(
        (n) =>
          !before ||
          n.createdAt < before.createdAt ||
          (n.createdAt === before.createdAt && n.id < before.id),
      );
    const items = all.slice(0, limit).map((n) => toAppNotification(s, n));
    const last = items[items.length - 1];
    return {
      items,
      next: all.length > limit && last ? { createdAt: last.createdAt, id: last.id } : null,
    };
  });

export const unreadNotificationCount = async (): Promise<number> =>
  read((s) => {
    const u = me(s);
    if (!isActive(u)) return 0;
    return s.notifications.filter((n) => canSee(s, u.id, n) && n.readAt === null).length;
  });

export const markNotificationsRead = async (ids: string[] | null): Promise<number> =>
  change((s) => {
    const u = activeMe(s);
    const now = new Date().toISOString();
    let changed = 0;
    for (const n of s.notifications) {
      if (n.userId !== u.id || n.readAt !== null || n.archivedAt !== null) continue;
      if (ids && !ids.includes(n.id)) continue;
      n.readAt = now;
      changed += 1;
    }
    return changed;
  });

export const markNotificationUnread = async (id: string): Promise<void> =>
  change((s) => {
    const u = activeMe(s);
    const n =
      s.notifications.find((x) => x.id === id && x.userId === u.id && !x.archivedAt) ?? notFound();
    n.readAt = null;
  });

export const archiveNotifications = async (ids: string[]): Promise<number> =>
  change((s) => {
    const u = activeMe(s);
    const now = new Date().toISOString();
    let changed = 0;
    for (const n of s.notifications) {
      if (n.userId !== u.id || n.archivedAt !== null || !ids.includes(n.id)) continue;
      n.archivedAt = now;
      n.readAt ??= now;
      changed += 1;
    }
    return changed;
  });

export const myNotificationPreferences = async (): Promise<PreferenceRow[]> =>
  read((s) => {
    const u = me(s);
    const prefs = demoPrefs(s, u.id);
    return NOTIFICATION_CATEGORIES.flatMap((c) =>
      CHANNELS.map((ch) => ({
        category: c.code,
        label: c.label,
        description: c.description,
        mandatory: c.mandatory,
        channel: ch.code,
        enabled: preferenceFor(prefs, c, ch.code),
      })),
    );
  });

export const setNotificationPreference = async (
  category: NotificationCategory,
  channel: NotificationChannel,
  enabled: boolean,
): Promise<void> =>
  change((s) => {
    const u = activeMe(s);
    const info = categoryInfo(category) ?? fail("LBRN4", "Unknown category", "category");
    if (!CHANNELS.some((c) => c.code === channel)) fail("LBRN4", "Unknown channel", "channel");
    if (info.mandatory && channel === "in_app" && !enabled) {
      fail("LBRN3", "This kind of notification always shows in the app");
    }
    const existing = s.notificationPrefs.find(
      (p) => p.userId === u.id && p.category === category && p.channel === channel,
    );
    if (existing) existing.enabled = enabled;
    else s.notificationPrefs.push({ userId: u.id, category, channel, enabled });
  });

/** Everyone holding one of these roles (at this school, or anywhere when null). */
function roleRecipients(s: DemoState, roles: PlatformRole[], institutionId: string | null) {
  return s.users
    .filter((x) => roles.some((r) => holdsRole(s, x.id, r, institutionId)))
    .map((x) => x.id);
}

export const sendNotice = async (
  institutionId: string | null,
  form: NoticeForm,
): Promise<{ noticeId: string; recipientCount: number }> =>
  change((s) => {
    const actor = institutionId
      ? requireSchoolAdmin(s, institutionId)
      : { u: requirePlatform(s), actorRole: "platform_admin" };
    const scope = institutionId ? "school" : "platform";
    const roles = [...new Set(form.roles)];
    if (institutionId && roles.includes("platform_admin")) {
      fail("LBRN1", "Schools can't send notices to platform admins", "audience");
    }
    const errors = validateNotice({ ...form, roles }, scope);
    const first = (["roles", "title", "body", "link"] as const).find((f) => errors[f]);
    if (first) fail("LBRN1", "Invalid notice", first === "roles" ? "audience" : first);
    const hourAgo = new Date(Date.now() - 3_600_000).toISOString();
    if (
      s.notices.filter((n) => n.sentBy === actor.u.id && n.sentAt > hourAgo).length >=
      NOTICE_HOURLY_LIMIT
    ) {
      fail("LBRN2", "Too many notices this hour");
    }
    const id = newId(s, "notice");
    const title = form.title.trim();
    const body = form.body.trim();
    const link = form.link.trim() || null;
    const recipients = roleRecipients(s, roles, institutionId).filter((x) => x !== actor.u.id);
    for (const userId of recipients) {
      notifyDemo(s, userId, "announcements", title, body, {
        link,
        entityType: "notice",
        entityId: id,
        institutionId,
        audienceRoles: roles,
      });
    }
    s.notices.push({
      id,
      institutionId,
      audienceRoles: roles,
      title,
      body,
      link,
      sentBy: actor.u.id,
      sentAt: new Date().toISOString(),
      recipientCount: recipients.length,
    });
    log(s, actor, {
      action: "notice.send",
      entityType: "notice",
      entityId: id,
      targetEmail: null,
      before: null,
      after: { roles, recipients: recipients.length },
      reason: null,
      institutionId,
    });
    return { noticeId: id, recipientCount: recipients.length };
  });

export const listSentNotices = async (institutionId: string | null): Promise<SentNotice[]> =>
  read((s) => {
    if (institutionId) requireSchoolAdmin(s, institutionId);
    else requirePlatform(s);
    return s.notices
      .filter((n) => n.institutionId === institutionId)
      .sort((a, b) => b.sentAt.localeCompare(a.sentAt))
      .map((n) => ({
        id: n.id,
        audienceRoles: n.audienceRoles,
        title: n.title,
        body: n.body,
        link: n.link,
        sentAt: n.sentAt,
        sentByEmail: emailOf(s, n.sentBy),
        recipientCount: n.recipientCount,
        readCount: s.notifications.filter(
          (x) => x.entityType === "notice" && x.entityId === n.id && x.readAt !== null,
        ).length,
      }));
  });

// ---------------------------------------------------------------------------
// Learner profiles (P3-11)

/** Schools where this person currently teaches the learner. */
function teachingSchools(s: DemoState, userId: string, learnerId: string): string[] {
  return s.teaching
    .filter((a) => {
      const m = s.memberships.find((x) => x.id === a.membershipId);
      return (
        m?.userId === userId &&
        m.status === "active" &&
        isCurrentTeaching(a) &&
        s.classMemberships.some(
          (cm) => cm.classId === a.classId && cm.learnerId === learnerId && cm.endedOn === null,
        )
      );
    })
    .map((a) => a.institutionId);
}

/** learner_profile(): one learner, shaped by who's asking; others get "not found". */
export const learnerProfile = async (learnerId: string): Promise<LearnerProfile> =>
  read((s) => {
    const u = me(s);
    const l = s.learners.find((x) => x.id === learnerId);
    if (!l || !isActive(u)) return notFound();
    const enrolledAt = [
      ...new Set(s.enrolments.filter((e) => e.learnerId === l.id).map((e) => e.institutionId)),
    ];
    const adminAt = enrolledAt.filter(
      (id) => isPlatformAdmin(u) || schoolRoleOf(s, u, id) === "school_admin",
    );
    const parentAt = s.guardians
      .filter(
        (g) =>
          g.userId === u.id &&
          g.status === "active" &&
          s.learnerGuardians.some((lg) => lg.learnerId === l.id && lg.guardianId === g.id),
      )
      .map((g) => g.institutionId);
    const teachAt = teachingSchools(s, u.id, l.id);
    let view: ProfileView;
    let schools: string[];
    if (adminAt.length > 0) {
      view = "school";
      schools = adminAt;
    } else if (l.userId === u.id) {
      view = "self";
      schools = s.enrolments
        .filter((e) => e.learnerId === l.id && e.status === "active")
        .map((e) => e.institutionId);
    } else if (parentAt.length > 0) {
      view = "parent";
      schools = [...new Set(parentAt)];
    } else if (teachAt.length > 0) {
      view = "teacher";
      schools = [...new Set(teachAt)];
    } else {
      return notFound();
    }

    const subjects = schools.flatMap((id) => visibleSubjects(s, id));
    const subjectName = (code: string) =>
      subjects.find((x) => x.code === code)?.name ??
      DEMO_SUBJECTS.find((x) => x.code === code)?.name ??
      code;
    return {
      view,
      id: l.id,
      learnerNumber: l.learnerNumber,
      firstName: l.firstName,
      lastName: l.lastName,
      preferredName: l.preferredName,
      gradeCode: l.gradeCode,
      learningMode: l.learningMode,
      dateOfBirth: view === "teacher" ? null : l.dateOfBirth,
      homeLanguage: view === "teacher" ? null : l.homeLanguage,
      schools: schools
        .flatMap((id) => s.schools.filter((x) => x.id === id))
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((school) => {
          const memberships = s.classMemberships
            .filter((cm) => cm.learnerId === l.id && cm.institutionId === school.id)
            .sort((a, b) => b.startedOn.localeCompare(a.startedOn));
          const current = memberships.find((cm) => cm.endedOn === null);
          return {
            institutionId: school.id,
            name: school.name,
            enrolled: isEnrolledAt(s, l.id, school.id),
            className: current
              ? (s.classes.find((c) => c.id === current.classId)?.name ?? null)
              : null,
            enrolments:
              view === "school"
                ? s.enrolments
                    .filter((e) => e.learnerId === l.id && e.institutionId === school.id)
                    .map((e) => ({
                      status: e.status,
                      enrolledOn: e.enrolledOn,
                      endedOn: e.endedOn,
                      endedReason: e.endedReason,
                    }))
                    .reverse()
                : [],
            classHistory:
              view === "teacher"
                ? []
                : memberships.map((cm) => {
                    const c = s.classes.find((x) => x.id === cm.classId);
                    return {
                      className: c?.name ?? "",
                      year: s.years.find((y) => y.id === c?.academicYearId)?.label ?? "",
                      startedOn: cm.startedOn,
                      endedOn: cm.endedOn,
                    };
                  }),
            taughtByMe:
              view === "teacher"
                ? [
                    ...new Set(
                      s.teaching
                        .filter((a) => {
                          const m = s.memberships.find((x) => x.id === a.membershipId);
                          return (
                            a.institutionId === school.id &&
                            m?.userId === u.id &&
                            isCurrentTeaching(a) &&
                            memberships.some(
                              (cm) => cm.classId === a.classId && cm.endedOn === null,
                            )
                          );
                        })
                        .map((a) => subjectName(a.subjectCode)),
                    ),
                  ]
                : [],
          };
        }),
      subjects: [...new Set(l.subjects.map(subjectName))],
      guardians:
        view === "school" || view === "parent"
          ? s.learnerGuardians
              .filter((lg) => lg.learnerId === l.id)
              .flatMap((lg) => {
                const g = s.guardians.find((x) => x.id === lg.guardianId);
                if (!g) return [];
                if (view === "school" && !schools.includes(g.institutionId)) return [];
                if (view === "parent" && g.userId !== u.id) return [];
                return [
                  {
                    name: `${g.firstName} ${g.lastName}`,
                    relationship: lg.relationship ?? g.relationship,
                    isPrimary: lg.isPrimary,
                  },
                ];
              })
              .sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary))
          : [],
      attendance: [],
      work: [],
      results: [],
    };
  });

export const myLearnerId = async (): Promise<string | null> =>
  read((s) => {
    const u = me(s);
    return isActive(u) ? (s.learners.find((l) => l.userId === u.id)?.id ?? null) : null;
  });

// ---------------------------------------------------------------------------
// Resource library (P5-01)

/** can_add_resource(): school admins for what the school offers; teachers for what they teach. */
function canAddResource(s: DemoState, institutionId: string, grade: string, subject: string) {
  const u = me(s);
  const role = schoolRoleOf(s, u, institutionId);
  if (role === "school_admin") {
    const school = s.schools.find((x) => x.id === institutionId);
    return (
      Boolean(school?.grades.includes(grade)) && subjectOffered(s, institutionId, subject, grade)
    );
  }
  if (!role) return false;
  const today = new Date().toISOString().slice(0, 10);
  return s.teaching.some((a) => {
    const m = s.memberships.find((x) => x.id === a.membershipId);
    const cls = s.classes.find((c) => c.id === a.classId);
    return (
      a.institutionId === institutionId &&
      m?.userId === u.id &&
      m.status === "active" &&
      cls?.gradeCode === grade &&
      a.subjectCode === subject &&
      (a.endsOn === null || a.endsOn >= today)
    );
  });
}

function requireStaff(s: DemoState, institutionId: string) {
  const u = me(s);
  const role = schoolRoleOf(s, u, institutionId);
  return role ? { u, admin: role === "school_admin" } : notAllowed();
}

const resourceSubjectName = (s: DemoState, institutionId: string, code: string) =>
  visibleSubjects(s, institutionId).find((x) => x.code === code)?.name ?? code;
const resourceGradeLabel = (code: string) =>
  DEMO_GRADE_LEVELS.find((g) => g.code === code)?.label ?? code;
const resourceOwnerName = (s: DemoState, userId: string | null, fallback: string) =>
  s.users.find((u) => u.id === userId)?.fullName.trim() || fallback;
const resourceMatches = (q: string, ...parts: (string | null)[]) =>
  !q.trim() || parts.join(" ").toLowerCase().includes(q.trim().toLowerCase());

export const listResourceTargets = async (institutionId: string): Promise<ResourceTarget[]> =>
  read((s) => {
    requireStaff(s, institutionId);
    const school = s.schools.find((x) => x.id === institutionId);
    return DEMO_GRADE_LEVELS.filter((g) => school?.grades.includes(g.code)).flatMap((g) =>
      visibleSubjects(s, institutionId)
        .filter((x) => canAddResource(s, institutionId, g.code, x.code))
        .map((x) => ({
          gradeCode: g.code,
          gradeLabel: g.label,
          subjectCode: x.code,
          subjectName: x.name,
        })),
    );
  });

export const listSchoolResources = async (
  institutionId: string,
  filter: ResourceFilter,
): Promise<SchoolResource[]> =>
  read((s) => {
    const { u, admin } = requireStaff(s, institutionId);
    return s.resources
      .filter((r) => r.institutionId === institutionId)
      .filter((r) =>
        filter.archived ? r.archived && (admin || r.ownerUserId === u.id) : !r.archived,
      )
      .filter((r) => !filter.gradeCode || r.gradeCode === filter.gradeCode)
      .filter((r) => !filter.subjectCode || r.subjectCode === filter.subjectCode)
      .filter((r) => !filter.folderId || r.folderId === filter.folderId)
      .filter((r) => resourceMatches(filter.query, r.title, r.description, r.topic))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.title.localeCompare(b.title))
      .map((r) => ({
        id: r.id,
        title: r.title,
        description: r.description,
        kind: r.kind,
        gradeCode: r.gradeCode,
        gradeLabel: resourceGradeLabel(r.gradeCode),
        subjectCode: r.subjectCode,
        subjectName: resourceSubjectName(s, institutionId, r.subjectCode),
        topic: r.topic,
        linkUrl: r.linkUrl,
        audience: r.audience,
        folderId: r.folderId,
        folderName: s.resourceFolders.find((f) => f.id === r.folderId)?.name ?? null,
        ownerName: resourceOwnerName(s, r.ownerUserId, "A colleague"),
        isMine: r.ownerUserId === u.id,
        canEdit: admin || r.ownerUserId === u.id,
        archived: r.archived,
        updatedAt: r.updatedAt,
        file: r.file ? { ...r.file, blocked: false } : null,
      }));
  });

export const listResourceFolders = async (institutionId: string): Promise<ResourceFolder[]> =>
  read((s) => {
    const { u, admin } = requireStaff(s, institutionId);
    return s.resourceFolders
      .filter((f) => f.institutionId === institutionId)
      .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()))
      .map((f) => ({
        id: f.id,
        name: f.name,
        gradeCode: f.gradeCode,
        subjectCode: f.subjectCode,
        resourceCount: s.resources.filter((r) => r.folderId === f.id && !r.archived).length,
        canEdit: admin || f.createdBy === u.id,
      }));
  });

export const saveResource = async (
  institutionId: string,
  id: string | null,
  form: ResourceForm,
): Promise<string> =>
  change((s) => {
    const { u, admin } = requireStaff(s, institutionId);
    const old = id
      ? s.resources.find((r) => r.id === id && r.institutionId === institutionId)
      : undefined;
    if (id && (!old || !(admin || old.ownerUserId === u.id))) notFound();
    const first = Object.keys(validateResource(form))[0];
    if (first) fail(first === "subject" ? "LBRR2" : "LBRR1", "Invalid detail", first);
    const target = splitTarget(form.target)!;
    if (!canAddResource(s, institutionId, target.gradeCode, target.subjectCode)) {
      fail("LBRR2", "Not a grade and subject you can add to", "subject");
    }
    if (form.folderId) {
      const f = s.resourceFolders.find(
        (x) => x.id === form.folderId && x.institutionId === institutionId,
      );
      if (
        !f ||
        (f.gradeCode !== null &&
          (f.gradeCode !== target.gradeCode || f.subjectCode !== target.subjectCode))
      ) {
        fail("LBRR3", "Folder is for another grade or subject", "folder");
      }
    }
    const values = {
      folderId: form.folderId || null,
      title: form.title.trim(),
      description: form.description.trim() || null,
      kind: form.kind,
      gradeCode: target.gradeCode,
      subjectCode: target.subjectCode,
      topic: form.topic.trim() || null,
      linkUrl: form.linkUrl.trim() || null,
      audience: form.audience,
      updatedAt: new Date().toISOString(),
    };
    let resourceId = id ?? "";
    const before = old ? { audience: old.audience } : null;
    if (old) Object.assign(old, values);
    else {
      resourceId = newId(s, "resource");
      s.resources.push({
        id: resourceId,
        institutionId,
        ownerUserId: u.id,
        archived: false,
        ...values,
      });
    }
    log(
      s,
      { u, actorRole: admin ? "school_admin" : "teacher" },
      {
        action: old ? "resource.update" : "resource.create",
        entityType: "resource",
        entityId: resourceId,
        targetEmail: null,
        before,
        after: { audience: form.audience, grade: target.gradeCode, subject: target.subjectCode },
        reason: null,
        institutionId,
      },
    );
    return resourceId;
  });

export const setResourceArchived = async (id: string, archived: boolean): Promise<boolean> =>
  change((s) => {
    const r = s.resources.find((x) => x.id === id) ?? notFound();
    const u = me(s);
    const role = schoolRoleOf(s, u, r.institutionId);
    if (!(role === "school_admin" || (role && r.ownerUserId === u.id))) notFound();
    if (r.archived === archived) return false;
    r.archived = archived;
    r.updatedAt = new Date().toISOString();
    log(
      s,
      { u, actorRole: role === "school_admin" ? "school_admin" : "teacher" },
      {
        action: archived ? "resource.archive" : "resource.restore",
        entityType: "resource",
        entityId: id,
        targetEmail: null,
        before: null,
        after: null,
        reason: null,
        institutionId: r.institutionId,
      },
    );
    return true;
  });

export const saveResourceFolder = async (
  institutionId: string,
  name: string,
  target: string,
): Promise<string> =>
  change((s) => {
    const { u, admin } = requireStaff(s, institutionId);
    const clean = name.trim();
    if (clean.length < 2 || clean.length > 80) fail("LBRR1", "Invalid folder name", "name");
    const t = target ? splitTarget(target) : null;
    if (!t && !admin) fail("LBRR2", "Teachers choose a grade and subject they teach", "subject");
    if (t && !canAddResource(s, institutionId, t.gradeCode, t.subjectCode)) {
      fail("LBRR2", "Not a grade and subject you can add to", "subject");
    }
    if (
      s.resourceFolders.some(
        (f) => f.institutionId === institutionId && f.name.toLowerCase() === clean.toLowerCase(),
      )
    ) {
      fail("LBRR4", "A folder with this name exists", "name");
    }
    const id = newId(s, "folder");
    s.resourceFolders.push({
      id,
      institutionId,
      name: clean,
      gradeCode: t?.gradeCode ?? null,
      subjectCode: t?.subjectCode ?? null,
      createdBy: u.id,
    });
    return id;
  });

/** my_resources(): learner material for the learner's grade and subjects, while enrolled. */
export const listMyResources = async (query: string): Promise<MyResource[]> =>
  read((s) => {
    const u = me(s);
    const learner = s.learners.find((l) => l.userId === u.id);
    if (!isActive(u) || !learner) return [];
    return s.enrolments
      .filter((e) => e.learnerId === learner.id && e.status === "active")
      .flatMap((e) => {
        const school = s.schools.find((x) => x.id === e.institutionId);
        if (school?.status !== "active") return [];
        return s.resources
          .filter(
            (r) =>
              r.institutionId === school.id &&
              learnerCanSeeResource(s, r, learner.id) &&
              resourceMatches(query, r.title, r.description, r.topic, r.notes ?? null),
          )
          .map((r) => ({
            id: r.id,
            title: r.title,
            description: r.description,
            kind: r.kind,
            subjectCode: r.subjectCode,
            subjectName: resourceSubjectName(s, school.id, r.subjectCode),
            topic: r.topic,
            linkUrl: r.linkUrl,
            institutionName: school.name,
            ownerName: resourceOwnerName(s, r.ownerUserId, "Your teacher"),
            updatedAt: r.updatedAt,
            file: r.file ? { ...r.file, blocked: false } : null,
            hasNotes: Boolean(r.notes),
          }));
      })
      .sort(
        (a, b) =>
          a.subjectName.localeCompare(b.subjectName) || b.updatedAt.localeCompare(a.updatedAt),
      );
  });

// ---------------------------------------------------------------------------
// The parent dashboard (P4-05)

/** my_family_overview(): only children linked to this parent's verified records. */
export const myFamilyOverview = async (): Promise<FamilyChild[]> =>
  read((s) => {
    const u = me(s);
    if (!isActive(u)) return [];
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Johannesburg" }).format(
      new Date(),
    );
    const records = s.guardians.filter(
      (g) =>
        g.userId === u.id &&
        g.status === "active" &&
        s.schools.find((x) => x.id === g.institutionId)?.status === "active",
    );
    const links = s.learnerGuardians.filter((lg) => records.some((g) => g.id === lg.guardianId));
    const termOf = (t: { number: number; startsOn: string; endsOn: string } | undefined) =>
      t ? { number: t.number, startsOn: t.startsOn, endsOn: t.endsOn } : null;
    const teacherName = (membershipId: string) => {
      const m = s.memberships.find((x) => x.id === membershipId && x.status === "active");
      const person = m ? s.users.find((x) => x.id === m.userId) : undefined;
      return m ? person?.fullName.trim() || "Teacher" : null;
    };

    return [...new Set(links.map((lg) => lg.learnerId))]
      .flatMap((learnerId) => s.learners.filter((l) => l.id === learnerId))
      .map((l) => {
        const mine = links.filter((lg) => lg.learnerId === l.id);
        const primary = mine.find((lg) => lg.isPrimary) ?? mine[0];
        const record = records.find((g) => g.id === primary?.guardianId);
        const schoolIds = [
          ...new Set(
            mine.flatMap((lg) =>
              records.filter((g) => g.id === lg.guardianId).map((g) => g.institutionId),
            ),
          ),
        ];
        const schools = schoolIds
          .flatMap((id) => s.schools.filter((x) => x.id === id))
          .map((school) => {
            const year = s.years.find((y) => y.institutionId === school.id && y.isCurrent);
            const membership = s.classMemberships.find(
              (m) => m.learnerId === l.id && m.institutionId === school.id && m.endedOn === null,
            );
            const cls = membership ? s.classes.find((c) => c.id === membership.classId) : undefined;
            const schoolTerms = s.terms
              .filter((t) =>
                s.years.some((y) => y.id === t.yearId && y.institutionId === school.id),
              )
              .sort((a, b) => a.startsOn.localeCompare(b.startsOn));
            const names = new Map(visibleSubjects(s, school.id).map((x) => [x.code, x]));
            return {
              institutionId: school.id,
              name: school.name,
              className: cls?.name ?? null,
              academicYear: year?.label ?? null,
              term: termOf(
                schoolTerms.find(
                  (t) => t.yearId === year?.id && t.startsOn <= today && today <= t.endsOn,
                ),
              ),
              nextTerm: termOf(schoolTerms.find((t) => t.startsOn > today)),
              subjects: l.subjects
                .map((code) => names.get(code))
                .filter((x): x is NonNullable<typeof x> => Boolean(x))
                .sort((a, b) => a.name.localeCompare(b.name))
                .map((x) => ({
                  code: x.code,
                  name: x.name,
                  teachers: cls
                    ? s.teaching
                        .filter(
                          (a) =>
                            a.classId === cls.id &&
                            a.subjectCode === x.code &&
                            a.startsOn <= today &&
                            (a.endsOn === null || a.endsOn >= today),
                        )
                        .sort((a, b) => Number(a.role !== "lead") - Number(b.role !== "lead"))
                        .flatMap((a) => teacherName(a.membershipId) ?? [])
                    : [],
                })),
            };
          })
          .sort((a, b) => a.name.localeCompare(b.name));
        return {
          learnerId: l.id,
          relationship: primary?.relationship ?? record?.relationship ?? null,
          overview: {
            learner: {
              firstName: l.firstName,
              preferredName: l.preferredName,
              learnerNumber: l.learnerNumber,
              gradeLabel: DEMO_GRADE_LEVELS.find((g) => g.code === l.gradeCode)?.label ?? "",
            },
            schools,
          },
        };
      })
      .sort((a, b) => a.overview.learner.firstName.localeCompare(b.overview.learner.firstName));
  });

// ---------------------------------------------------------------------------
// Timetable and school calendar (P4-06)

const demoSubjectName = (s: DemoState, code: string) =>
  s.ownSubjects.find((x) => x.code === code)?.name ??
  DEMO_SUBJECTS.find((x) => x.code === code)?.name ??
  code;

const slotTeacherUser = (s: DemoState, membershipId: string) =>
  s.memberships.find((m) => m.id === membershipId)?.userId ?? "";

function slotTimes(s: DemoState, x: DemoSlot): SlotTimes {
  return {
    id: x.id,
    classId: x.classId,
    teacherUserId: slotTeacherUser(s, x.membershipId),
    institutionId: x.institutionId,
    weekday: x.weekday,
    startsAt: x.startsAt,
    endsAt: x.endsAt,
    room: x.room,
    startsOn: x.startsOn,
    endsOn: x.endsOn,
  };
}

/** lesson_occurrences(): the dates a slot happens between two dates. */
function slotDates(s: DemoState, x: DemoSlot, from: string, to: string): string[] {
  const terms = s.terms.filter((t) => t.yearId === x.academicYearId);
  const closures = s.calendarEvents.filter(
    (e) => e.institutionId === x.institutionId && e.cancelsLessons,
  );
  return lessonDates(x, from, to, terms, closures);
}

export const listSchoolTimetable = async (institutionId: string): Promise<TimetableSlot[]> =>
  read((s) => {
    requireSchoolAdmin(s, institutionId);
    return s.timetableSlots
      .filter((x) => x.institutionId === institutionId && x.endsOn >= x.startsOn)
      .flatMap((x) => {
        const c = s.classes.find((k) => k.id === x.classId);
        if (!c) return [];
        return [
          {
            id: x.id,
            classId: c.id,
            className: c.name,
            gradeCode: c.gradeCode,
            subjectCode: x.subjectCode,
            subjectName: demoSubjectName(s, x.subjectCode),
            membershipId: x.membershipId,
            teacherName: teacherName(s, x.membershipId).name,
            weekday: x.weekday,
            startsAt: x.startsAt,
            endsAt: x.endsAt,
            room: x.room,
            startsOn: x.startsOn,
            endsOn: x.endsOn,
          },
        ];
      })
      .sort(
        (a, b) =>
          a.className.localeCompare(b.className) ||
          a.weekday - b.weekday ||
          a.startsAt.localeCompare(b.startsAt),
      );
  });

export const saveTimetableSlot = async (
  institutionId: string,
  slotId: string | null,
  form: SlotForm,
): Promise<string> =>
  change((s) => {
    const actor = requireSchoolAdmin(s, institutionId);
    const before = slotId
      ? (s.timetableSlots.find((x) => x.id === slotId && x.institutionId === institutionId) ??
        notFound())
      : null;
    const c =
      s.classes.find((k) => k.id === form.classId && k.institutionId === institutionId) ??
      notFound();
    if (c.status !== "active") fail("LBRT1", "Class is archived", "class");
    const year = s.years.find((y) => y.id === c.academicYearId) ?? notFound();
    const errors = validateSlot({ ...form, subjectCode: "x", membershipId: "x" }, year);
    const first = (["weekday", "times", "room", "dates"] as const).find((f) => errors[f]);
    if (first) fail("LBRT1", "Invalid lesson", first);
    const from = form.startsOn || year.startsOn;
    const to = form.endsOn || year.endsOn;
    const assigned = s.teaching.some((a) => {
      const m = s.memberships.find((x) => x.id === a.membershipId);
      return (
        a.classId === c.id &&
        a.subjectCode === form.subjectCode &&
        a.membershipId === form.membershipId &&
        m?.status === "active" &&
        m.institutionId === institutionId &&
        a.startsOn <= to &&
        (a.endsOn === null || a.endsOn >= from)
      );
    });
    if (!assigned) fail("LBRT3", "Not assigned to teach this", "teacher");
    const room = form.room.trim() || null;
    const candidate: SlotTimes = {
      id: slotId ?? "",
      classId: c.id,
      teacherUserId: slotTeacherUser(s, form.membershipId),
      institutionId,
      weekday: Number(form.weekday),
      startsAt: form.startsAt,
      endsAt: form.endsAt,
      room,
      startsOn: from,
      endsOn: to,
    };
    const clash = findClash(
      s.timetableSlots.map((x) => slotTimes(s, x)),
      candidate,
    );
    if (clash) {
      const other = s.timetableSlots.find((x) => x.id === clash.with.id)!;
      const detail =
        other.institutionId === institutionId || clash.kind !== "teacher"
          ? `${s.classes.find((k) => k.id === other.classId)?.name ?? ""} ${demoSubjectName(s, other.subjectCode)}, ${other.startsAt}-${other.endsAt}${other.room ? ` in ${other.room}` : ""}`
          : "a lesson at another school";
      throw Object.assign(new Error("Timetable clash"), {
        code: "LBRT2",
        hint: clash.kind,
        details: detail,
      });
    }
    const fields = {
      academicYearId: c.academicYearId,
      classId: c.id,
      subjectCode: form.subjectCode,
      membershipId: form.membershipId,
      weekday: Number(form.weekday),
      startsAt: form.startsAt,
      endsAt: form.endsAt,
      room,
      startsOn: from,
      endsOn: to,
    };
    let id: string;
    if (before) {
      Object.assign(before, fields);
      id = before.id;
    } else {
      id = newId(s, "slot");
      s.timetableSlots.push({ id, institutionId, ...fields });
    }
    log(s, actor, {
      action: before ? "timetable.update" : "timetable.add",
      entityType: "timetable_slot",
      entityId: id,
      targetEmail: null,
      before: null,
      after: { class_id: c.id, subject: form.subjectCode, weekday: fields.weekday },
      reason: null,
      institutionId,
    });
    return id;
  });

export const endTimetableSlot = async (slotId: string, from: string): Promise<void> =>
  change((s) => {
    const x = s.timetableSlots.find((k) => k.id === slotId) ?? notFound();
    let actor;
    try {
      actor = requireSchoolAdmin(s, x.institutionId);
    } catch {
      return notFound();
    }
    const last = addDays(from > x.startsOn ? from : x.startsOn, -1);
    if (last >= x.endsOn) return;
    const previous = x.endsOn;
    x.endsOn = last;
    log(s, actor, {
      action: "timetable.end",
      entityType: "timetable_slot",
      entityId: x.id,
      targetEmail: null,
      before: { ends_on: previous },
      after: { ends_on: last },
      reason: null,
      institutionId: x.institutionId,
    });
  });

/** my_lessons(): what I teach, my own class's lessons, and my children's. */
export const listMyLessons = async (from: string, to: string): Promise<Lesson[]> =>
  read((s) => {
    const u = me(s);
    if (!isActive(u)) notAllowed();
    if (to < from || daysBetween(from, to) > MAX_RANGE_DAYS) {
      fail("LBRT1", "Choose up to 62 days", "range");
    }
    const activeSchool = (id: string) => s.schools.find((x) => x.id === id)?.status === "active";
    type Mine = {
      slot: DemoSlot;
      relation: LessonRelation;
      learnerId: string | null;
      f: string | null;
      t: string | null;
    };
    const mine: Mine[] = [];
    for (const x of s.timetableSlots) {
      const m = s.memberships.find((k) => k.id === x.membershipId);
      if (m?.userId === u.id && m.status === "active" && activeSchool(m.institutionId)) {
        mine.push({ slot: x, relation: "teaching", learnerId: null, f: null, t: null });
      }
    }
    const placements = (learnerId: string, schoolFilter: string | null) =>
      s.classMemberships.filter(
        (cm) =>
          cm.learnerId === learnerId &&
          (schoolFilter === null || cm.institutionId === schoolFilter),
      );
    for (const l of s.learners.filter((k) => k.userId === u.id)) {
      for (const cm of placements(l.id, null)) {
        for (const x of s.timetableSlots.filter(
          (k) => k.classId === cm.classId && activeSchool(k.institutionId),
        )) {
          mine.push({
            slot: x,
            relation: "learning",
            learnerId: l.id,
            f: cm.startedOn,
            t: cm.endedOn,
          });
        }
      }
    }
    for (const g of s.guardians.filter(
      (k) => k.userId === u.id && k.status === "active" && activeSchool(k.institutionId),
    )) {
      for (const lg of s.learnerGuardians.filter((k) => k.guardianId === g.id)) {
        for (const cm of placements(lg.learnerId, g.institutionId)) {
          for (const x of s.timetableSlots.filter((k) => k.classId === cm.classId)) {
            mine.push({
              slot: x,
              relation: "child",
              learnerId: lg.learnerId,
              f: cm.startedOn,
              t: cm.endedOn,
            });
          }
        }
      }
    }
    const lessons: Lesson[] = [];
    for (const m of mine) {
      const x = m.slot;
      const c = s.classes.find((k) => k.id === x.classId);
      const school = s.schools.find((k) => k.id === x.institutionId);
      const l = m.learnerId ? s.learners.find((k) => k.id === m.learnerId) : undefined;
      if (!c || !school) continue;
      for (const date of slotDates(s, x, from, to)) {
        if ((m.f && date < m.f) || (m.t && date > m.t)) continue;
        const cancelled = s.lessonCancellations.find((k) => k.slotId === x.id && k.date === date);
        lessons.push({
          slotId: x.id,
          date,
          startsAt: localToInstant(date, x.startsAt, DEFAULT_TIMEZONE),
          endsAt: localToInstant(date, x.endsAt, DEFAULT_TIMEZONE),
          relation: m.relation,
          learnerId: m.learnerId,
          learnerName:
            m.relation === "child" && l ? `${l.preferredName ?? l.firstName} ${l.lastName}` : null,
          institutionId: school.id,
          institutionName: school.name,
          timezone: DEFAULT_TIMEZONE,
          classId: c.id,
          className: c.name,
          subjectCode: x.subjectCode,
          subjectName: demoSubjectName(s, x.subjectCode),
          teacherName: teacherName(s, x.membershipId).name,
          room: x.room,
          cancelled: Boolean(cancelled),
          cancelReason: cancelled?.reason ?? null,
        });
      }
    }
    return lessons.sort(
      (a, b) => a.startsAt.localeCompare(b.startsAt) || a.className.localeCompare(b.className),
    );
  });

/** can_change_lesson(): the school's admins or the lesson's own teacher. */
function changeableSlot(s: DemoState, slotId: string) {
  const x = s.timetableSlots.find((k) => k.id === slotId) ?? notFound();
  const u = me(s);
  if (isPlatformAdmin(u) || schoolRoleOf(s, u, x.institutionId) === "school_admin") {
    return { x, actor: { u, actorRole: isPlatformAdmin(u) ? "platform_admin" : "school_admin" } };
  }
  const m = s.memberships.find((k) => k.id === x.membershipId);
  if (
    isActive(u) &&
    m?.userId === u.id &&
    m.status === "active" &&
    schoolRoleOf(s, u, x.institutionId)
  ) {
    return { x, actor: { u, actorRole: "teacher" } };
  }
  return notFound();
}

export const cancelLesson = async (slotId: string, date: string, reason: string): Promise<void> =>
  change((s) => {
    const { x, actor } = changeableSlot(s, slotId);
    needReason(reason);
    if (reason.trim().length > 300) fail("LBRT1", "Reason too long", "reason");
    if (slotDates(s, x, date, date).length === 0) fail("LBRT1", "No lesson on that date", "date");
    const existing = s.lessonCancellations.find((k) => k.slotId === slotId && k.date === date);
    if (existing) existing.reason = reason.trim();
    else s.lessonCancellations.push({ slotId, date, reason: reason.trim() });
    log(s, actor, {
      action: "lesson.cancel",
      entityType: "timetable_slot",
      entityId: slotId,
      targetEmail: null,
      before: null,
      after: { on: date },
      reason: reason.trim(),
      institutionId: x.institutionId,
    });
  });

export const restoreLesson = async (slotId: string, date: string): Promise<void> =>
  change((s) => {
    const { x, actor } = changeableSlot(s, slotId);
    const before = s.lessonCancellations.length;
    s.lessonCancellations = s.lessonCancellations.filter(
      (k) => !(k.slotId === slotId && k.date === date),
    );
    if (s.lessonCancellations.length === before) return;
    log(s, actor, {
      action: "lesson.restore",
      entityType: "timetable_slot",
      entityId: slotId,
      targetEmail: null,
      before: null,
      after: { on: date },
      reason: null,
      institutionId: x.institutionId,
    });
  });

function toCalendarEvent(s: DemoState, e: DemoCalendarEvent): CalendarEvent {
  return {
    id: e.id,
    institutionId: e.institutionId,
    institutionName: s.schools.find((k) => k.id === e.institutionId)?.name ?? null,
    title: e.title,
    kind: e.kind,
    startsOn: e.startsOn,
    endsOn: e.endsOn,
    cancelsLessons: e.cancelsLessons,
    details: e.details,
  };
}

const byStart = (a: DemoCalendarEvent, b: DemoCalendarEvent) =>
  a.startsOn.localeCompare(b.startsOn) || a.title.localeCompare(b.title);

/** my_calendar_events(): events at schools where I'm staff, an enrolled learner, or a linked parent. */
export const listMyCalendarEvents = async (from: string, to: string): Promise<CalendarEvent[]> =>
  read((s) => {
    const u = me(s);
    if (!isActive(u)) return [];
    const belongs = (schoolId: string) =>
      s.memberships.some(
        (m) => m.institutionId === schoolId && m.userId === u.id && m.status === "active",
      ) ||
      s.learners.some(
        (l) =>
          l.userId === u.id &&
          s.enrolments.some(
            (e) => e.learnerId === l.id && e.institutionId === schoolId && e.status === "active",
          ),
      ) ||
      s.guardians.some(
        (g) => g.userId === u.id && g.institutionId === schoolId && g.status === "active",
      );
    return s.calendarEvents
      .filter(
        (e) =>
          e.startsOn <= to &&
          e.endsOn >= from &&
          s.schools.find((k) => k.id === e.institutionId)?.status === "active" &&
          belongs(e.institutionId),
      )
      .sort(byStart)
      .map((e) => toCalendarEvent(s, e));
  });

export const listSchoolCalendar = async (institutionId: string): Promise<CalendarEvent[]> =>
  read((s) => {
    requireMember(s, institutionId);
    return s.calendarEvents
      .filter((e) => e.institutionId === institutionId)
      .sort(byStart)
      .map((e) => toCalendarEvent(s, e));
  });

export const saveCalendarEvent = async (
  institutionId: string,
  eventId: string | null,
  form: EventForm,
): Promise<string> =>
  change((s) => {
    const actor = requireSchoolAdmin(s, institutionId);
    const errors = validateEvent(form);
    const first = (["title", "kind", "dates", "details"] as const).find((f) => errors[f]);
    if (first) fail("LBRT1", "Invalid event", first);
    const fields = {
      title: form.title.trim(),
      kind: form.kind,
      startsOn: form.startsOn,
      endsOn: form.endsOn || form.startsOn,
      cancelsLessons: form.cancelsLessons,
      details: form.details.trim() || null,
    };
    let id: string;
    if (eventId) {
      const e =
        s.calendarEvents.find((k) => k.id === eventId && k.institutionId === institutionId) ??
        notFound();
      Object.assign(e, fields);
      id = e.id;
    } else {
      id = newId(s, "event");
      s.calendarEvents.push({ id, institutionId, ...fields });
    }
    log(s, actor, {
      action: eventId ? "calendar.update" : "calendar.add",
      entityType: "calendar_event",
      entityId: id,
      targetEmail: null,
      before: null,
      after: { title: fields.title, kind: fields.kind, starts_on: fields.startsOn },
      reason: null,
      institutionId,
    });
    return id;
  });

export const deleteCalendarEvent = async (eventId: string): Promise<void> =>
  change((s) => {
    const e = s.calendarEvents.find((k) => k.id === eventId) ?? notFound();
    let actor;
    try {
      actor = requireSchoolAdmin(s, e.institutionId);
    } catch {
      return notFound();
    }
    s.calendarEvents = s.calendarEvents.filter((k) => k.id !== eventId);
    log(s, actor, {
      action: "calendar.delete",
      entityType: "calendar_event",
      entityId: eventId,
      targetEmail: null,
      before: { title: e.title, starts_on: e.startsOn },
      after: null,
      reason: null,
      institutionId: e.institutionId,
    });
  });

// ---------------------------------------------------------------------------
// The teacher dashboard (P4-03)

/** my_teaching_alerts(): only the signed-in teacher's current classes. */
export const myTeachingAlerts = async (days: number): Promise<TeachingAlert[]> =>
  read((s) => {
    const u = me(s);
    if (!isActive(u)) return [];
    const since = new Date(Date.now() - Math.max(days, 1) * 86_400_000).toISOString().slice(0, 10);
    const mine = s.teaching.filter((a) => {
      const m = s.memberships.find((x) => x.id === a.membershipId);
      return m?.userId === u.id && m.status === "active" && isCurrentTeaching(a);
    });
    const classIds = [...new Set(mine.map((a) => a.classId))];
    const learnerOf = (id: string) => s.learners.find((l) => l.id === id);
    const base = (m: { learnerId: string; classId: string }) => {
      const l = learnerOf(m.learnerId)!;
      return {
        learnerId: l.id,
        learnerName: `${l.preferredName ?? l.firstName} ${l.lastName}`,
        learnerNumber: l.learnerNumber,
        classId: m.classId,
        className: s.classes.find((c) => c.id === m.classId)?.name ?? "",
      };
    };
    const members = s.classMemberships.filter(
      (m) => classIds.includes(m.classId) && learnerOf(m.learnerId),
    );
    const alerts: TeachingAlert[] = [
      ...members
        .filter((m) => m.endedOn === null && m.startedOn >= since)
        .map((m) => ({
          kind: "joined" as const,
          onDate: m.startedOn,
          subjectName: null,
          ...base(m),
        })),
      ...members
        .filter((m) => m.endedOn !== null && m.endedOn >= since)
        .map((m) => ({ kind: "left" as const, onDate: m.endedOn, subjectName: null, ...base(m) })),
      ...mine.flatMap((a) =>
        members
          .filter((m) => m.classId === a.classId && m.endedOn === null)
          .filter((m) => !learnerOf(m.learnerId)!.subjects.includes(a.subjectCode))
          .map((m) => ({
            kind: "missing_subject" as const,
            onDate: null,
            subjectName:
              visibleSubjects(s, a.institutionId).find((x) => x.code === a.subjectCode)?.name ??
              a.subjectCode,
            ...base(m),
          })),
      ),
    ];
    return alerts.sort(
      (a, b) =>
        (b.onDate ?? "").localeCompare(a.onDate ?? "") ||
        a.className.localeCompare(b.className) ||
        a.learnerName.localeCompare(b.learnerName),
    );
  });

// ---------------------------------------------------------------------------
// Learning files (P5-02)
//
// Uploaded demo files stay in this tab's memory (object URLs), so they open
// until the page reloads. Sample files open a small generated PDF.

const demoFiles = new Map<
  string,
  {
    institutionId: string;
    uploadedBy: string;
    path: string;
    name: string;
    type: string;
    size: number;
    url: string;
  }
>();

/** begin_file_upload + upload + finish_file_upload, after the same checks. */
export const uploadLearningFile = async (
  institutionId: string,
  file: Blob,
  name: string,
  type: string,
): Promise<{ id: string; name: string; type: string; size: number }> =>
  change((s) => {
    const { u } = requireStaff(s, institutionId);
    const id = newId(s, "file");
    const path = `${institutionId}/${id}/${name}`;
    demoFiles.set(id, {
      institutionId,
      uploadedBy: u.id,
      path,
      name,
      type,
      size: file.size,
      url: URL.createObjectURL(file),
    });
    return { id, name, type, size: file.size };
  });

/** set_resource_file(): the owner or a school admin attaches a file they may use. */
export const setResourceFile = async (resourceId: string, fileId: string | null): Promise<void> =>
  change((s) => {
    const r = s.resources.find((x) => x.id === resourceId) ?? notFound();
    const u = me(s);
    const role = schoolRoleOf(s, u, r.institutionId);
    if (!(role === "school_admin" || (role && r.ownerUserId === u.id))) notFound();
    if (fileId === null) {
      delete r.file;
    } else {
      const f = demoFiles.get(fileId);
      if (
        !f ||
        f.institutionId !== r.institutionId ||
        !(role === "school_admin" || f.uploadedBy === u.id)
      ) {
        fail("LBRF5", "That file can't be attached");
      }
      r.file = { id: fileId, path: f.path, name: f.name, type: f.type, size: f.size };
    }
    r.updatedAt = new Date().toISOString();
  });

/** A link to open a file, if the demo person may see it (like the storage policy). */
export const learningFileLink = async (path: string): Promise<string> =>
  read((s) => {
    const attachedTo = s.resources.filter((x) => x.file?.path === path);
    const r = attachedTo[0];
    const u = me(s);
    const uploaded = [...demoFiles.values()].find((f) => f.path === path);
    const paper = s.questionPapers.find((q) => q.files.some((f) => f.path === path));
    const institutionId = r?.institutionId ?? uploaded?.institutionId ?? paper?.institutionId;
    const answer = uploaded ? submissionUploads.has(uploaded.path) : false;
    const staff = !answer && institutionId ? Boolean(schoolRoleOf(s, u, institutionId)) : false;
    const fromSubmission =
      answer && (uploaded?.uploadedBy === u.id || canReadSubmittedFile(s, u, path));
    const learner = s.learners.find((l) => l.userId === u.id);
    const learnerMay =
      learner !== undefined && attachedTo.some((x) => learnerCanSeeResource(s, x, learner.id));
    const fromAssignment = s.assignments.some(
      (a) =>
        a.files.some((f) => f.path === path) &&
        s.learners.some(
          (l) =>
            (l.userId === u.id || isParentOf(s, u.id, l.id)) && assignmentVisibleTo(s, a, l.id),
        ),
    );
    if (!isActive(u) || !(staff || learnerMay || fromAssignment || fromSubmission)) {
      fail("42501", "permission denied");
    }
    if (uploaded) return uploaded.url;
    return URL.createObjectURL(
      new Blob([samplePdf(r?.title ?? paper?.title ?? "Sample file")], { type: "application/pdf" }),
    );
  });

/** A one-page PDF saying this is demo material. */
function samplePdf(title: string): string {
  const text = `LearnBridge demo: ${title.replace(/[()\\]/g, "")}`;
  const stream = `BT /F1 18 Tf 72 720 Td (${text}) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("");
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return pdf;
}

// ---------------------------------------------------------------------------
// Class announcements and messaging (P7-05)

const policyOn = (s: DemoState, schoolId: string, key: string, fallback: boolean) => {
  const v = s.schools.find((x) => x.id === schoolId)?.policies[key];
  return typeof v === "boolean" ? v : fallback;
};

const nameOf = (s: DemoState, userId: string) => {
  const u = s.users.find((x) => x.id === userId);
  return u?.displayName || u?.fullName || "LearnBridge user";
};

const learnerFullName = (s: DemoState, learnerId: string) => {
  const l = s.learners.find((x) => x.id === learnerId);
  return l ? `${l.preferredName ?? l.firstName} ${l.lastName}` : "";
};

const currentClassMemberships = (s: DemoState, learnerId: string) =>
  s.classMemberships.filter((cm) => cm.learnerId === learnerId && cm.endedOn === null);

/** membership_teaches(): an active, current assignment to the learner's current class. */
function membershipTeaches(s: DemoState, membershipId: string, learnerId: string): boolean {
  const m = s.memberships.find((x) => x.id === membershipId);
  const teacher = s.users.find((x) => x.id === m?.userId);
  if (!m || m.status !== "active" || !teacher || !isActive(teacher)) return false;
  if (s.schools.find((x) => x.id === m.institutionId)?.status !== "active") return false;
  const classes = currentClassMemberships(s, learnerId).map((cm) => cm.classId);
  return s.teaching.some(
    (a) => a.membershipId === membershipId && classes.includes(a.classId) && isCurrentTeaching(a),
  );
}

/** conversation_kind(): 'parent', 'learner', or null when they may not talk. */
function conversationKind(
  s: DemoState,
  membershipId: string,
  otherUserId: string,
  learnerId: string,
): ConversationKind | null {
  const other = s.users.find((x) => x.id === otherUserId);
  if (!membershipTeaches(s, membershipId, learnerId) || !other || !isActive(other)) return null;
  const school = s.memberships.find((x) => x.id === membershipId)!.institutionId;
  const isParent = s.guardians.some(
    (g) =>
      g.userId === otherUserId &&
      g.status === "active" &&
      g.institutionId === school &&
      s.learnerGuardians.some((lg) => lg.learnerId === learnerId && lg.guardianId === g.id),
  );
  if (isParent && policyOn(s, school, "parent_messaging", true)) return "parent";
  const isLearner = s.learners.some((l) => l.id === learnerId && l.userId === otherUserId);
  if (isLearner && policyOn(s, school, "learner_messaging", false)) return "learner";
  return null;
}

const teacherUserOf = (s: DemoState, c: DemoConversation) =>
  s.memberships.find((m) => m.id === c.teacherMembershipId)?.userId ?? "";

function myConversation(s: DemoState, id: string): DemoConversation {
  const u = me(s);
  const c = s.conversations.find((x) => x.id === id);
  if (!c || !isActive(u) || (teacherUserOf(s, c) !== u.id && c.otherUserId !== u.id)) {
    return notFound();
  }
  return c;
}

/** teaches_class(): one of the class's current teachers. */
const teachesClass = (s: DemoState, userId: string, classId: string) =>
  s.teaching.some((a) => {
    const m = s.memberships.find((x) => x.id === a.membershipId);
    return (
      a.classId === classId && m?.userId === userId && m.status === "active" && isCurrentTeaching(a)
    );
  });

export const listMyAnnouncements = async (): Promise<ClassAnnouncement[]> =>
  read((s) => {
    const u = me(s);
    if (!isActive(u)) return [];
    const since = new Date(Date.now() - 90 * 86_400_000).toISOString();
    const inClass = (classId: string, learnerIds: string[]) =>
      s.classMemberships.some(
        (cm) => cm.classId === classId && cm.endedOn === null && learnerIds.includes(cm.learnerId),
      );
    const myLearners = s.learners.filter((l) => l.userId === u.id).map((l) => l.id);
    const myChildren = s.guardians
      .filter((g) => g.userId === u.id && g.status === "active")
      .flatMap((g) =>
        s.learnerGuardians.filter((lg) => lg.guardianId === g.id).map((lg) => lg.learnerId),
      );
    return s.announcements
      .filter(
        (a) =>
          a.removedAt === null &&
          a.createdAt > since &&
          (teachesClass(s, u.id, a.classId) ||
            (a.audience !== "parents" && inClass(a.classId, myLearners)) ||
            (a.audience !== "learners" && inClass(a.classId, myChildren))),
      )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((a) => ({
        id: a.id,
        classId: a.classId,
        className: s.classes.find((c) => c.id === a.classId)?.name ?? "",
        institutionName: s.schools.find((x) => x.id === a.institutionId)?.name ?? "",
        authorName: nameOf(s, a.authorUserId),
        title: a.title,
        body: a.body,
        audience: a.audience,
        createdAt: a.createdAt,
        mine: a.authorUserId === u.id,
      }));
  });

export const postAnnouncement = async (form: AnnouncementForm): Promise<number> =>
  change((s) => {
    const u = me(s);
    const c = s.classes.find((x) => x.id === form.classId) ?? notFound();
    let actorRole = "teacher";
    if (!teachesClass(s, u.id, c.id)) {
      try {
        actorRole = requireSchoolAdmin(s, c.institutionId).actorRole;
      } catch {
        return notFound();
      }
    }
    const errors = validateAnnouncement(form);
    const first = (["title", "body", "audience"] as const).find((f) => errors[f]);
    if (first) fail("LBRM1", "Invalid announcement", first);
    const id = newId(s, "announcement");
    const now = new Date().toISOString();
    s.announcements.push({
      id,
      institutionId: c.institutionId,
      classId: c.id,
      authorUserId: u.id,
      title: form.title.trim(),
      body: form.body.trim(),
      audience: form.audience,
      createdAt: now,
      removedAt: null,
    });
    const learners = s.classMemberships
      .filter((cm) => cm.classId === c.id && cm.endedOn === null)
      .map((cm) => cm.learnerId);
    const recipients = new Set<string>();
    if (form.audience !== "parents") {
      for (const l of s.learners) if (learners.includes(l.id) && l.userId) recipients.add(l.userId);
    }
    if (form.audience !== "learners") {
      for (const lg of s.learnerGuardians.filter((x) => learners.includes(x.learnerId))) {
        const g = s.guardians.find((x) => x.id === lg.guardianId);
        if (g?.userId && g.status === "active" && g.institutionId === c.institutionId)
          recipients.add(g.userId);
      }
    }
    recipients.delete(u.id);
    for (const userId of recipients) {
      notifyDemo(s, userId, "announcements", `${c.name}: ${form.title.trim()}`, form.body.trim(), {
        entityType: "class_announcement",
        entityId: id,
        institutionId: c.institutionId,
        audienceRoles: ["learner", "parent"],
      });
    }
    log(
      s,
      { u, actorRole },
      {
        action: "announcement.post",
        entityType: "class",
        entityId: c.id,
        targetEmail: null,
        before: null,
        after: { announcement: id, audience: form.audience, recipients: recipients.size },
        reason: null,
        institutionId: c.institutionId,
      },
    );
    return recipients.size;
  });

export const removeAnnouncement = async (id: string, reason: string): Promise<void> =>
  change((s) => {
    const u = me(s);
    const a = s.announcements.find((x) => x.id === id && x.removedAt === null) ?? notFound();
    let actorRole = "teacher";
    if (a.authorUserId !== u.id || !isActive(u)) {
      try {
        actorRole = requireSchoolAdmin(s, a.institutionId).actorRole;
      } catch {
        return notFound();
      }
    }
    needReason(reason);
    a.removedAt = new Date().toISOString();
    log(
      s,
      { u, actorRole },
      {
        action: "announcement.remove",
        entityType: "class_announcement",
        entityId: id,
        targetEmail: null,
        before: null,
        after: null,
        reason: reason.trim(),
        institutionId: a.institutionId,
      },
    );
  });

export const listMessageContacts = async (): Promise<MessageContact[]> =>
  read((s) => {
    const u = me(s);
    if (!isActive(u)) return [];
    const pairs: { learnerId: string; membershipId: string; other: string }[] = [];
    // As a teacher: parents and learners of the learners I teach.
    for (const a of s.teaching) {
      const m = s.memberships.find((x) => x.id === a.membershipId);
      if (m?.userId !== u.id) continue;
      for (const cm of s.classMemberships.filter(
        (x) => x.classId === a.classId && x.endedOn === null,
      )) {
        for (const lg of s.learnerGuardians.filter((x) => x.learnerId === cm.learnerId)) {
          const g = s.guardians.find((x) => x.id === lg.guardianId);
          if (g?.userId)
            pairs.push({ learnerId: cm.learnerId, membershipId: m.id, other: g.userId });
        }
        const l = s.learners.find((x) => x.id === cm.learnerId);
        if (l?.userId) pairs.push({ learnerId: l.id, membershipId: m.id, other: l.userId });
      }
    }
    // As a parent or a learner: the teachers of my children / of my class.
    const mine = [
      ...s.guardians
        .filter((g) => g.userId === u.id)
        .flatMap((g) =>
          s.learnerGuardians.filter((lg) => lg.guardianId === g.id).map((lg) => lg.learnerId),
        ),
      ...s.learners.filter((l) => l.userId === u.id).map((l) => l.id),
    ];
    for (const learnerId of mine) {
      for (const cm of currentClassMemberships(s, learnerId)) {
        for (const a of s.teaching.filter((x) => x.classId === cm.classId)) {
          pairs.push({ learnerId, membershipId: a.membershipId, other: u.id });
        }
      }
    }
    const seen = new Set<string>();
    const contacts: MessageContact[] = [];
    for (const p of pairs) {
      const key = `${p.learnerId}|${p.membershipId}|${p.other}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const kind = conversationKind(s, p.membershipId, p.other, p.learnerId);
      if (!kind) continue;
      const m = s.memberships.find((x) => x.id === p.membershipId)!;
      contacts.push({
        learnerId: p.learnerId,
        learnerName: learnerFullName(s, p.learnerId),
        teacherMembershipId: p.membershipId,
        teacherName: nameOf(s, m.userId),
        otherUserId: p.other,
        otherName: nameOf(s, p.other),
        kind,
        institutionName: s.schools.find((x) => x.id === m.institutionId)?.name ?? "",
      });
    }
    return contacts.sort(
      (a, b) =>
        a.learnerName.localeCompare(b.learnerName) ||
        a.teacherName.localeCompare(b.teacherName) ||
        a.otherName.localeCompare(b.otherName),
    );
  });

export const startConversation = async (contact: MessageContact): Promise<string> =>
  change((s) => {
    const u = me(s);
    const m = s.memberships.find((x) => x.id === contact.teacherMembershipId);
    if (!m || !isActive(u) || (u.id !== m.userId && u.id !== contact.otherUserId)) {
      fail("LBRM2", "Messaging isn't allowed here");
    }
    const kind = conversationKind(
      s,
      contact.teacherMembershipId,
      contact.otherUserId,
      contact.learnerId,
    );
    if (!kind) fail("LBRM2", "Messaging isn't allowed here");
    const existing = s.conversations.find(
      (c) =>
        c.teacherMembershipId === contact.teacherMembershipId &&
        c.otherUserId === contact.otherUserId &&
        c.learnerId === contact.learnerId,
    );
    if (existing) return existing.id;
    const id = newId(s, "conversation");
    s.conversations.push({
      id,
      institutionId: m!.institutionId,
      learnerId: contact.learnerId,
      teacherMembershipId: contact.teacherMembershipId,
      otherUserId: contact.otherUserId,
      kind: kind!,
      createdAt: new Date().toISOString(),
      lastMessageAt: null,
    });
    return id;
  });

export const listMyConversations = async (): Promise<Conversation[]> =>
  read((s) => {
    const u = me(s);
    if (!isActive(u)) return [];
    return s.conversations
      .filter((c) => teacherUserOf(s, c) === u.id || c.otherUserId === u.id)
      .map((c) => {
        const iAmTeacher = teacherUserOf(s, c) === u.id;
        const thread = s.messages
          .filter((x) => x.conversationId === c.id)
          .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        const last = thread[thread.length - 1];
        const readAt =
          s.conversationReads.find((r) => r.conversationId === c.id && r.userId === u.id)
            ?.lastReadAt ?? "";
        return {
          id: c.id,
          institutionName: s.schools.find((x) => x.id === c.institutionId)?.name ?? "",
          learnerId: c.learnerId,
          learnerName: learnerFullName(s, c.learnerId),
          kind: c.kind,
          withName: nameOf(s, iAmTeacher ? c.otherUserId : teacherUserOf(s, c)),
          iAmTeacher,
          lastMessageAt: c.lastMessageAt,
          lastMessage: last
            ? last.hiddenAt
              ? "Message removed by the school"
              : last.body.slice(0, 120)
            : null,
          unreadCount: thread.filter((x) => x.senderUserId !== u.id && x.createdAt > readAt).length,
          canSend: conversationKind(s, c.teacherMembershipId, c.otherUserId, c.learnerId) !== null,
        };
      })
      .sort((a, b) => (b.lastMessageAt ?? "").localeCompare(a.lastMessageAt ?? ""));
  });

export const listMessages = async (conversationId: string): Promise<Message[]> =>
  change((s) => {
    const u = me(s);
    const c = s.conversations.find((x) => x.id === conversationId) ?? notFound();
    let admin = false;
    if (teacherUserOf(s, c) !== u.id && c.otherUserId !== u.id) {
      let actor;
      try {
        actor = requireSchoolAdmin(s, c.institutionId);
      } catch {
        return notFound();
      }
      admin = true;
      log(s, actor, {
        action: "conversation.view",
        entityType: "conversation",
        entityId: c.id,
        targetEmail: null,
        before: null,
        after: null,
        reason: null,
        institutionId: c.institutionId,
      });
    }
    return s.messages
      .filter((x) => x.conversationId === conversationId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map((x) => ({
        id: x.id,
        senderName: nameOf(s, x.senderUserId),
        mine: x.senderUserId === u.id,
        body: x.hiddenAt && !admin ? null : x.body,
        createdAt: x.createdAt,
        hidden: x.hiddenAt !== null,
        hiddenReason: x.hiddenReason,
      }));
  });

export const sendMessage = async (conversationId: string, body: string): Promise<void> =>
  change((s) => {
    const u = me(s);
    const c = myConversation(s, conversationId);
    const text = body.trim();
    if (text.length < 1 || text.length > MESSAGE_MAX) fail("LBRM1", "Invalid message", "body");
    if (!conversationKind(s, c.teacherMembershipId, c.otherUserId, c.learnerId)) {
      fail("LBRM2", "Messaging isn't allowed here any more");
    }
    if (c.kind === "learner" && hasContactDetails(text)) {
      fail("LBRM3", "No contact details with learners", "body");
    }
    const since = new Date(Date.now() - 10 * 60_000).toISOString();
    if (
      s.messages.filter((x) => x.senderUserId === u.id && x.createdAt > since).length >=
      MESSAGES_PER_10_MIN
    ) {
      fail("LBRM4", "Too many messages");
    }
    const now = new Date().toISOString();
    s.messages.push({
      id: newId(s, "message"),
      conversationId,
      senderUserId: u.id,
      body: text,
      createdAt: now,
      hiddenAt: null,
      hiddenReason: null,
    });
    c.lastMessageAt = now;
    const read = s.conversationReads.find((r) => r.conversationId === c.id && r.userId === u.id);
    if (read) read.lastReadAt = now;
    else s.conversationReads.push({ conversationId: c.id, userId: u.id, lastReadAt: now });
    const teacher = teacherUserOf(s, c);
    const to = u.id === teacher ? c.otherUserId : teacher;
    const path =
      to === teacher
        ? "/teach/messages"
        : c.kind === "learner"
          ? "/learn/messages"
          : "/family/messages";
    notifyDemo(s, to, "messages", `New message from ${nameOf(s, u.id)}`, text.slice(0, 200), {
      link: path,
      entityType: "conversation",
      entityId: c.id,
      institutionId: c.institutionId,
    });
  });

export const markConversationRead = async (conversationId: string): Promise<void> =>
  change((s) => {
    const u = me(s);
    const c = myConversation(s, conversationId);
    const now = new Date().toISOString();
    const read = s.conversationReads.find((r) => r.conversationId === c.id && r.userId === u.id);
    if (read) read.lastReadAt = now;
    else s.conversationReads.push({ conversationId: c.id, userId: u.id, lastReadAt: now });
  });

export const reportMessage = async (messageId: string, reason: string): Promise<void> =>
  change((s) => {
    const u = me(s);
    const m = s.messages.find((x) => x.id === messageId) ?? notFound();
    const c = myConversation(s, m.conversationId);
    if (m.senderUserId === u.id) notFound();
    needReason(reason);
    if (reason.trim().length > 500) fail("LBRM1", "Reason too long", "reason");
    const id = newId(s, "report");
    s.messageReports.push({
      id,
      messageId,
      reportedBy: u.id,
      reason: reason.trim(),
      createdAt: new Date().toISOString(),
      status: "open",
      note: null,
    });
    log(
      s,
      { u, actorRole: "self" },
      {
        action: "message.report",
        entityType: "message",
        entityId: messageId,
        targetEmail: null,
        before: null,
        after: null,
        reason: reason.trim(),
        institutionId: c.institutionId,
      },
    );
    for (const admin of roleRecipients(s, ["school_admin"], c.institutionId)) {
      notifyDemo(
        s,
        admin,
        "school",
        "A message was reported",
        "Someone reported a message. Review it under Safeguarding.",
        {
          link: "/school/safeguarding",
          entityType: "message_report",
          entityId: id,
          institutionId: c.institutionId,
          audienceRoles: ["school_admin"],
        },
      );
    }
  });

export const listMessageReports = async (institutionId: string): Promise<MessageReport[]> =>
  read((s) => {
    requireSchoolAdmin(s, institutionId);
    return s.messageReports
      .flatMap((r) => {
        const m = s.messages.find((x) => x.id === r.messageId);
        const c = m && s.conversations.find((x) => x.id === m.conversationId);
        if (!m || !c || c.institutionId !== institutionId) return [];
        return [
          {
            id: r.id,
            messageId: m.id,
            conversationId: c.id,
            reason: r.reason,
            status: r.status,
            createdAt: r.createdAt,
            reportedByName: nameOf(s, r.reportedBy),
            senderName: nameOf(s, m.senderUserId),
            messageBody: m.body,
            messageHidden: m.hiddenAt !== null,
            learnerName: learnerFullName(s, c.learnerId),
            teacherName: nameOf(s, teacherUserOf(s, c)),
            otherName: nameOf(s, c.otherUserId),
            kind: c.kind,
            note: r.note,
          },
        ];
      })
      .sort(
        (a, b) =>
          Number(b.status === "open") - Number(a.status === "open") ||
          b.createdAt.localeCompare(a.createdAt),
      );
  });

export const resolveMessageReport = async (
  reportId: string,
  action: "dismiss" | "remove",
  note: string,
): Promise<void> =>
  change((s) => {
    const r = s.messageReports.find((x) => x.id === reportId) ?? notFound();
    const m = s.messages.find((x) => x.id === r.messageId) ?? notFound();
    const c = s.conversations.find((x) => x.id === m.conversationId) ?? notFound();
    let actor;
    try {
      actor = requireSchoolAdmin(s, c.institutionId);
    } catch {
      return notFound();
    }
    needReason(note);
    for (const x of s.messageReports.filter((k) => k.messageId === m.id && k.status === "open")) {
      x.status = action === "remove" ? "removed" : "dismissed";
      x.note = note.trim();
    }
    if (action === "remove" && !m.hiddenAt) {
      m.hiddenAt = new Date().toISOString();
      m.hiddenReason = note.trim();
    }
    log(s, actor, {
      action: `message.${action}`,
      entityType: "message",
      entityId: m.id,
      targetEmail: null,
      before: null,
      after: { report: reportId },
      reason: note.trim(),
      institutionId: c.institutionId,
    });
  });

// ---------------------------------------------------------------------------
// Assignments (P7-01)

type DemoAssignmentRow = DemoState["assignments"][number];

const isParentOf = (s: DemoState, userId: string, learnerId: string) =>
  s.learnerGuardians.some(
    (lg) =>
      lg.learnerId === learnerId &&
      s.guardians.some(
        (g) => g.id === lg.guardianId && g.userId === userId && g.status === "active",
      ),
  );

/** assignment_targets_learner(): in a targeted class and takes the subject, or chosen by name. */
function assignmentReaches(s: DemoState, a: DemoAssignmentRow, learnerId: string): boolean {
  if (!isEnrolledAt(s, learnerId, a.institutionId)) return false;
  const learner = s.learners.find((l) => l.id === learnerId);
  return a.targets.some(
    (t) =>
      s.classMemberships.some(
        (cm) => cm.classId === t.classId && cm.learnerId === learnerId && cm.endedOn === null,
      ) &&
      (t.learnerIds === null
        ? Boolean(learner?.subjects.includes(a.subjectCode))
        : t.learnerIds.includes(learnerId)),
  );
}

function assignmentVisibleTo(s: DemoState, a: DemoAssignmentRow, learnerId: string): boolean {
  return (
    a.status === "published" &&
    a.releaseAt <= new Date().toISOString() &&
    s.schools.find((x) => x.id === a.institutionId)?.status === "active" &&
    assignmentReaches(s, a, learnerId)
  );
}

function teachesClassSubject(s: DemoState, userId: string, classId: string, subjectCode: string) {
  return s.teaching.some((t) => {
    const m = s.memberships.find((x) => x.id === t.membershipId);
    return (
      t.classId === classId &&
      t.subjectCode === subjectCode &&
      m?.userId === userId &&
      m.status === "active" &&
      isCurrentTeaching(t)
    );
  });
}

const canManageAssignment = (s: DemoState, userId: string, a: DemoAssignmentRow) =>
  a.targets.length > 0 &&
  a.targets.every((t) => teachesClassSubject(s, userId, t.classId, a.subjectCode));

const subjectNameAt = (s: DemoState, institutionId: string, code: string) =>
  visibleSubjects(s, institutionId).find((x) => x.code === code)?.name ?? code;

const withBlocked = (files: DemoAssignmentRow["files"]) =>
  files.map((f) => ({ ...f, blocked: false }));

export const listTeacherAssignments = async (): Promise<TeacherAssignment[]> =>
  read((s) => {
    const u = me(s);
    if (!isActive(u)) return [];
    return s.assignments
      .filter((a) => canManageAssignment(s, u.id, a))
      .sort((a, b) => b.dueAt.localeCompare(a.dueAt))
      .map((a) => ({
        id: a.id,
        institutionId: a.institutionId,
        subjectCode: a.subjectCode,
        subjectName: subjectNameAt(s, a.institutionId, a.subjectCode),
        title: a.title,
        instructions: a.instructions,
        maxMarks: a.maxMarks,
        releaseAt: a.releaseAt,
        dueAt: a.dueAt,
        status: a.status,
        cancelledReason: a.cancelledReason,
        targets: a.targets.map((t) => ({
          classId: t.classId,
          className: s.classes.find((c) => c.id === t.classId)?.name ?? "",
          learnerIds: t.learnerIds ? [...t.learnerIds] : null,
        })),
        learnerCount: s.learners.filter((l) => assignmentReaches(s, a, l.id)).length,
        files: withBlocked(a.files),
      }));
  });

export const saveAssignment = async (
  id: string | null,
  form: AssignmentForm,
  fileIds: string[],
  publish: boolean,
): Promise<string> =>
  change((s) => {
    const u = me(s);
    const [institutionId = "", subjectCode = ""] = form.subjectKey.split("|");
    const old = id ? s.assignments.find((a) => a.id === id) : undefined;
    if (id && (!old || !canManageAssignment(s, u.id, old))) notFound();
    if (old?.status === "cancelled") fail("LBRA3", "Cancelled assignments cannot change");
    const released = old?.status === "published" && old.releaseAt <= new Date().toISOString();
    const problem = Object.keys(validateAssignment(form, { publishing: publish && !released }))[0];
    if (problem) {
      const hint: Record<string, string> = { maxMarks: "max_marks", dueAt: "due_at" };
      fail("LBRA1", "Invalid assignment", hint[problem] ?? problem);
    }
    for (const t of form.targets) {
      if (!teachesClassSubject(s, u.id, t.classId, subjectCode)) {
        fail("LBRA2", "You do not teach this subject to that class");
      }
    }
    const known = [
      ...(old?.files ?? []),
      ...fileIds.flatMap((fileId) => {
        const f = demoFiles.get(fileId);
        return f && f.institutionId === institutionId
          ? [{ id: fileId, path: f.path, name: f.name, type: f.type, size: f.size }]
          : [];
      }),
    ];
    const files = fileIds.flatMap((fileId) => known.find((f) => f.id === fileId) ?? []);
    if (files.length !== fileIds.length) fail("LBRA1", "A file cannot be attached", "files");

    const record: DemoAssignmentRow = {
      id: old?.id ?? newId(s, "assignment"),
      institutionId,
      subjectCode,
      title: form.title.trim(),
      instructions: form.instructions,
      maxMarks: form.maxMarks.trim() ? Number(form.maxMarks) : null,
      releaseAt: released
        ? old!.releaseAt
        : ((form.releaseAt ? instantFromLocal(form.releaseAt) : null) ?? new Date().toISOString()),
      dueAt: instantFromLocal(form.dueAt)!,
      status: publish || old?.status === "published" ? "published" : "draft",
      cancelledReason: null,
      createdBy: old?.createdBy ?? u.id,
      targets: form.targets.map((t) => ({
        classId: t.classId,
        learnerIds: t.learnerIds ? [...t.learnerIds] : null,
      })),
      files,
    };
    if (old) Object.assign(old, record);
    else s.assignments.push(record);
    log(
      s,
      { u, actorRole: "teacher" },
      {
        action: old ? "assignment.update" : "assignment.create",
        entityType: "assignment",
        entityId: record.id,
        targetEmail: null,
        before: null,
        after: { subject: subjectCode, published: publish },
        reason: null,
        institutionId,
      },
    );
    return record.id;
  });

export const cancelAssignment = async (id: string, reason: string): Promise<boolean> =>
  change((s) => {
    const u = me(s);
    const a = s.assignments.find((x) => x.id === id) ?? notFound();
    const admin = isPlatformAdmin(u) || schoolRoleOf(s, u, a.institutionId) === "school_admin";
    if (!admin && !canManageAssignment(s, u.id, a)) notFound();
    needReason(reason);
    if (a.status === "cancelled") return false;
    a.status = "cancelled";
    a.cancelledReason = reason.trim();
    log(
      s,
      { u, actorRole: admin ? "school_admin" : "teacher" },
      {
        action: "assignment.cancel",
        entityType: "assignment",
        entityId: a.id,
        targetEmail: null,
        before: null,
        after: null,
        reason: reason.trim(),
        institutionId: a.institutionId,
      },
    );
    return true;
  });

export const listMyAssignments = async (): Promise<LearnerAssignment[]> =>
  read((s) => {
    const u = me(s);
    const learner = s.learners.find((l) => l.userId === u.id);
    if (!isActive(u) || !learner) return [];
    return s.assignments
      .filter((a) => assignmentVisibleTo(s, a, learner.id))
      .sort((a, b) => a.dueAt.localeCompare(b.dueAt))
      .map((a) => ({
        id: a.id,
        institutionName: s.schools.find((x) => x.id === a.institutionId)?.name ?? "",
        subjectName: subjectNameAt(s, a.institutionId, a.subjectCode),
        title: a.title,
        instructions: a.instructions,
        maxMarks: a.maxMarks,
        releaseAt: a.releaseAt,
        dueAt: a.dueAt,
        files: withBlocked(a.files),
      }));
  });

// ---------------------------------------------------------------------------
// Publishing and teacher notes (P5-04)

/** learner_can_see_resource(): published to the learner's class now, for a subject they take. */
function learnerCanSeeResource(s: DemoState, r: DemoResource, learnerId: string): boolean {
  const learner = s.learners.find((l) => l.id === learnerId);
  if (!learner || r.audience !== "learners" || r.archived) return false;
  if (!learner.subjects.includes(r.subjectCode)) return false;
  const enrolled = s.enrolments.some(
    (e) =>
      e.learnerId === learnerId && e.institutionId === r.institutionId && e.status === "active",
  );
  if (!enrolled) return false;
  const now = Date.now();
  return s.classMemberships
    .filter(
      (m) => m.learnerId === learnerId && m.institutionId === r.institutionId && m.endedOn === null,
    )
    .some((m) => {
      const cls = s.classes.find((c) => c.id === m.classId);
      if (cls?.gradeCode !== r.gradeCode) return false;
      return s.resourcePublications.some(
        (p) =>
          p.resourceId === r.id &&
          p.classId === m.classId &&
          Date.parse(p.publishAt) <= now &&
          (p.unpublishAt === null || Date.parse(p.unpublishAt) > now),
      );
    });
}

/** can_publish_to_class(): school admins, or a teacher of that subject in that class. */
function canPublishToClass(s: DemoState, classId: string, subject: string): boolean {
  const cls = s.classes.find((c) => c.id === classId);
  if (!cls) return false;
  const u = me(s);
  const role = schoolRoleOf(s, u, cls.institutionId);
  if (role === "school_admin") return true;
  if (!role) return false;
  const today = new Date().toISOString().slice(0, 10);
  return s.teaching.some((a) => {
    const m = s.memberships.find((x) => x.id === a.membershipId);
    return (
      a.classId === classId &&
      a.subjectCode === subject &&
      m?.userId === u.id &&
      m.status === "active" &&
      (a.endsOn === null || a.endsOn >= today)
    );
  });
}

function staffResource(s: DemoState, resourceId: string) {
  const r = s.resources.find((x) => x.id === resourceId) ?? notFound();
  const u = me(s);
  const role = schoolRoleOf(s, u, r.institutionId);
  if (!role) notFound();
  return { r, u, admin: role === "school_admin" };
}

export const listPublishing = async (resourceId: string): Promise<ClassPublication[]> =>
  read((s) => {
    const { r } = staffResource(s, resourceId);
    const currentYear = s.years.find((y) => y.institutionId === r.institutionId && y.isCurrent);
    return s.classes
      .filter((c) => c.institutionId === r.institutionId && c.gradeCode === r.gradeCode)
      .flatMap((c) => {
        const p = s.resourcePublications.find((x) => x.resourceId === r.id && x.classId === c.id);
        const canChange = canPublishToClass(s, c.id, r.subjectCode);
        const offer = c.status === "active" && c.academicYearId === currentYear?.id && canChange;
        if (!p && !offer) return [];
        return [
          {
            classId: c.id,
            className: c.name,
            publishAt: p?.publishAt ?? null,
            unpublishAt: p?.unpublishAt ?? null,
            canChange,
          },
        ];
      })
      .sort((a, b) => a.className.localeCompare(b.className));
  });

export const listPublicationSummary = async (
  institutionId: string,
): Promise<PublicationSummary[]> =>
  read((s) => {
    requireStaff(s, institutionId);
    const now = Date.now();
    const names = (ids: string[]) =>
      ids
        .map((id) => s.classes.find((c) => c.id === id)?.name ?? "")
        .filter(Boolean)
        .sort();
    return s.resources
      .filter((r) => r.institutionId === institutionId)
      .map((r) => {
        const pubs = s.resourcePublications.filter((p) => p.resourceId === r.id);
        return {
          resourceId: r.id,
          liveClasses: names(
            pubs
              .filter(
                (p) =>
                  Date.parse(p.publishAt) <= now &&
                  (p.unpublishAt === null || Date.parse(p.unpublishAt) > now),
              )
              .map((p) => p.classId),
          ),
          scheduledClasses: names(
            pubs.filter((p) => Date.parse(p.publishAt) > now).map((p) => p.classId),
          ),
          hasNotes: Boolean(r.notes),
        };
      });
  });

export const publishResource = async (
  resourceId: string,
  classIds: string[],
  from: string | null,
  until: string | null,
): Promise<number> =>
  change((s) => {
    const { r, u, admin } = staffResource(s, resourceId);
    if (r.audience !== "learners" || r.archived) fail("LBRP3", "This resource can't be published");
    const now = Date.now();
    const start = from ? Date.parse(from) : now;
    if (start > now + 366 * 86_400_000) fail("LBRP1", "Too far ahead", "publish_at");
    if (until && Date.parse(until) <= Math.max(start, now)) {
      fail("LBRP1", "End must be after the start", "unpublish_at");
    }
    const ids = [...new Set(classIds)];
    if (ids.length === 0) fail("LBRP2", "Choose a class", "classes");
    for (const classId of ids) {
      const cls = s.classes.find((c) => c.id === classId);
      if (
        !cls ||
        cls.institutionId !== r.institutionId ||
        cls.gradeCode !== r.gradeCode ||
        cls.status !== "active" ||
        !canPublishToClass(s, classId, r.subjectCode)
      ) {
        fail("LBRP2", "You can't publish to that class", "classes");
      }
    }
    for (const classId of ids) {
      s.resourcePublications = s.resourcePublications.filter(
        (p) => !(p.resourceId === r.id && p.classId === classId),
      );
      s.resourcePublications.push({
        resourceId: r.id,
        classId,
        publishAt: new Date(start).toISOString(),
        unpublishAt: until,
      });
    }
    log(
      s,
      { u, actorRole: admin ? "school_admin" : "teacher" },
      {
        action: "resource.publish",
        entityType: "resource",
        entityId: r.id,
        targetEmail: null,
        before: null,
        after: { classes: ids.length, until },
        reason: null,
        institutionId: r.institutionId,
      },
    );
    return ids.length;
  });

export const unpublishResource = async (resourceId: string, classId: string): Promise<boolean> =>
  change((s) => {
    const { r, u, admin } = staffResource(s, resourceId);
    if (!canPublishToClass(s, classId, r.subjectCode)) notFound();
    const p = s.resourcePublications.find((x) => x.resourceId === r.id && x.classId === classId);
    const now = Date.now();
    if (!p || (p.unpublishAt !== null && Date.parse(p.unpublishAt) <= now)) return false;
    if (Date.parse(p.publishAt) > now) {
      s.resourcePublications = s.resourcePublications.filter((x) => x !== p);
    } else {
      p.unpublishAt = new Date(now).toISOString();
    }
    log(
      s,
      { u, actorRole: admin ? "school_admin" : "teacher" },
      {
        action: "resource.unpublish",
        entityType: "resource",
        entityId: r.id,
        targetEmail: null,
        before: null,
        after: null,
        reason: null,
        institutionId: r.institutionId,
      },
    );
    return true;
  });

export const getResourceNotes = async (resourceId: string): Promise<string> =>
  read((s) => {
    const r = s.resources.find((x) => x.id === resourceId);
    if (!r) return "";
    const u = me(s);
    const learner = s.learners.find((l) => l.userId === u.id);
    const allowed =
      Boolean(schoolRoleOf(s, u, r.institutionId)) ||
      (learner !== undefined && isActive(u) && learnerCanSeeResource(s, r, learner.id));
    return allowed ? (r.notes ?? "") : "";
  });

export const setResourceNotes = async (resourceId: string, notes: string): Promise<void> =>
  change((s) => {
    const { r, u, admin } = staffResource(s, resourceId);
    if (!(admin || r.ownerUserId === u.id)) notFound();
    const clean = notes.trim();
    if (clean.length > 20_000) fail("LBRR1", "Notes too long", "notes");
    if (clean) r.notes = clean;
    else delete r.notes;
    r.updatedAt = new Date().toISOString();
  });

// ---------------------------------------------------------------------------
// Submissions (P7-02)

/** Paths of files learners uploaded for answers (kept in memory like all demo files). */
const submissionUploads = new Set<string>();

function canReadSubmittedFile(s: DemoState, u: DemoUser, path: string): boolean {
  return s.submissions.some((sub) => {
    if (!sub.versions.some((v) => v.files.some((f) => f.path === path))) return false;
    const a = s.assignments.find((x) => x.id === sub.assignmentId);
    return Boolean(
      a &&
      (schoolRoleOf(s, u, a.institutionId) === "school_admin" ||
        teachesClassSubject(s, u.id, sub.classId, a.subjectCode)),
    );
  });
}

/** submitting_learner(): the signed-in learner this assignment has reached. */
function submittingLearner(s: DemoState, assignmentId: string) {
  const u = me(s);
  const learner = s.learners.find((l) => l.userId === u.id);
  const a = s.assignments.find((x) => x.id === assignmentId);
  if (!isActive(u) || !learner || !a || !assignmentVisibleTo(s, a, learner.id)) return notFound();
  return { u, learner, a };
}

export const uploadSubmissionFile = async (
  assignmentId: string,
  file: Blob,
  name: string,
  type: string,
): Promise<{ id: string; name: string; type: string; size: number }> =>
  change((s) => {
    const { u, a } = submittingLearner(s, assignmentId);
    const id = newId(s, "file");
    const path = `${a.institutionId}/${id}/${name}`;
    demoFiles.set(id, {
      institutionId: a.institutionId,
      uploadedBy: u.id,
      path,
      name,
      type,
      size: file.size,
      url: URL.createObjectURL(file),
    });
    submissionUploads.add(path);
    return { id, name, type, size: file.size };
  });

function writeDraft(s: DemoState, assignmentId: string, text: string, fileIds: string[]) {
  const { u, learner, a } = submittingLearner(s, assignmentId);
  if (text.length > 20_000) fail("LBRS1", "Too long", "text");
  const old = s.submissions.find(
    (x) => x.assignmentId === assignmentId && x.learnerId === learner.id,
  );
  if (!submissionOpen(old?.status ?? null, a.dueAt)) {
    fail("LBRS3", "This can no longer be changed");
  }
  const files = fileIds.map((id) => {
    const kept = old?.draftFiles.find((f) => f.id === id);
    if (kept) return kept;
    const f = demoFiles.get(id);
    if (!f || f.uploadedBy !== u.id) return fail("LBRS2", "A file cannot be used");
    return { id, path: f.path, name: f.name, type: f.type, size: f.size };
  });
  if (old) {
    old.draftText = text;
    old.draftFiles = files;
    return { u, a, sub: old };
  }
  const classId =
    a.targets.find((t) =>
      s.classMemberships.some(
        (m) => m.classId === t.classId && m.learnerId === learner.id && m.endedOn === null,
      ),
    )?.classId ?? "";
  const sub: DemoState["submissions"][number] = {
    id: newId(s, "submission"),
    assignmentId,
    learnerId: learner.id,
    classId,
    status: "draft",
    version: 0,
    draftText: text,
    draftFiles: files,
    submittedAt: null,
    late: false,
    versions: [],
  };
  s.submissions.push(sub);
  return { u, a, sub };
}

export const saveSubmissionDraft = async (
  assignmentId: string,
  text: string,
  fileIds: string[],
): Promise<void> =>
  change((s) => {
    writeDraft(s, assignmentId, text, fileIds);
  });

export const submitAssignment = async (
  assignmentId: string,
  text: string,
  fileIds: string[],
): Promise<number> =>
  change((s) => {
    if (!text.trim() && fileIds.length === 0) fail("LBRS1", "Nothing to submit");
    const { u, a, sub } = writeDraft(s, assignmentId, text, fileIds);
    const now = new Date().toISOString();
    sub.version += 1;
    sub.status = "submitted";
    sub.submittedAt = now;
    sub.late = now > a.dueAt;
    sub.versions.unshift({
      version: sub.version,
      submittedAt: now,
      late: sub.late,
      text: sub.draftText,
      files: [...sub.draftFiles],
    });
    log(
      s,
      { u, actorRole: "learner" },
      {
        action: "submission.submit",
        entityType: "submission",
        entityId: sub.id,
        targetEmail: null,
        before: null,
        after: { version: sub.version, late: sub.late },
        reason: null,
        institutionId: a.institutionId,
      },
    );
    return sub.version;
  });

export const listMySubmissions = async (): Promise<MySubmission[]> =>
  read((s) => {
    const u = me(s);
    const learner = s.learners.find((l) => l.userId === u.id);
    if (!isActive(u) || !learner) return [];
    return s.submissions
      .filter((x) => x.learnerId === learner.id)
      .map((x) => {
        const a = s.assignments.find((y) => y.id === x.assignmentId);
        return {
          assignmentId: x.assignmentId,
          status: x.status,
          version: x.version,
          submittedAt: x.submittedAt,
          late: x.late,
          open: submissionOpen(x.status, a?.dueAt ?? ""),
          draftText: x.draftText,
          draftFiles: withBlocked(x.draftFiles),
          versions: x.versions.map((v) => ({ ...v, files: withBlocked(v.files) })),
        };
      });
  });

// ---------------------------------------------------------------------------
// Question papers (P5-05)

export const listQuestionPapers = async (
  institutionId: string,
  query: string,
  archived: boolean,
): Promise<QuestionPaper[]> =>
  read((s) => {
    const { u, admin } = requireStaff(s, institutionId);
    return s.questionPapers
      .filter((p) => p.institutionId === institutionId && p.archived === archived)
      .map((p) => ({
        id: p.id,
        title: p.title,
        gradeCode: p.gradeCode,
        gradeLabel: resourceGradeLabel(p.gradeCode),
        subjectCode: p.subjectCode,
        subjectName: resourceSubjectName(s, institutionId, p.subjectCode),
        examYear: p.examYear,
        paperLabel: p.paperLabel,
        source: p.source,
        pageCount: p.pageCount,
        archived: p.archived,
        ownerName: resourceOwnerName(s, p.ownerUserId, "A colleague"),
        canEdit: admin || p.ownerUserId === u.id,
        files: p.files.map((f) => ({ ...f, blocked: false })),
        createdAt: p.createdAt,
      }))
      .filter((p) =>
        resourceMatches(
          query,
          p.title,
          p.source,
          p.paperLabel,
          p.subjectName,
          p.examYear ? String(p.examYear) : null,
        ),
      )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  });

export const createQuestionPaper = async (
  institutionId: string,
  form: PaperForm,
  fileIds: string[],
  pageCount: number | null,
): Promise<string> =>
  change((s) => {
    const { u, admin } = requireStaff(s, institutionId);
    const first = Object.keys(validatePaper(form))[0];
    if (first) fail(first === "subject" ? "LBRR2" : "LBRQ1", "Invalid detail", first);
    const target = splitTarget(form.target)!;
    if (!canAddResource(s, institutionId, target.gradeCode, target.subjectCode)) {
      fail("LBRR2", "Not a grade and subject you can add to", "subject");
    }
    const files = fileIds.map((id) => demoFiles.get(id));
    if (
      files.length === 0 ||
      files.some((f) => !f || f.institutionId !== institutionId || f.uploadedBy !== u.id) ||
      paperFilesProblem(files.map((f) => ({ name: f!.name, type: f!.type })))
    ) {
      fail("LBRQ2", "Those files can't be used", "files");
    }
    const id = newId(s, "paper");
    const allPictures = files.every((f) => f!.type.startsWith("image/"));
    s.questionPapers.push({
      id,
      institutionId,
      title: form.title.trim(),
      gradeCode: target.gradeCode,
      subjectCode: target.subjectCode,
      examYear: form.examYear.trim() ? Number(form.examYear.trim()) : null,
      paperLabel: form.paperLabel.trim() || null,
      source: form.source.trim() || null,
      pageCount: allPictures ? files.length : pageCount,
      archived: false,
      ownerUserId: u.id,
      createdAt: new Date().toISOString(),
      files: files.map((f) => ({ path: f!.path, name: f!.name, type: f!.type, size: f!.size })),
    });
    log(
      s,
      { u, actorRole: admin ? "school_admin" : "teacher" },
      {
        action: "paper.create",
        entityType: "question_paper",
        entityId: id,
        targetEmail: null,
        before: null,
        after: { files: files.length },
        reason: null,
        institutionId,
      },
    );
    return id;
  });

export const updateQuestionPaper = async (
  id: string,
  form: PaperForm,
  archived: boolean,
): Promise<void> =>
  change((s) => {
    const p = s.questionPapers.find((x) => x.id === id) ?? notFound();
    const u = me(s);
    const role = schoolRoleOf(s, u, p.institutionId);
    if (!(role === "school_admin" || (role && p.ownerUserId === u.id))) notFound();
    const first = Object.keys(validatePaper(form)).find((k) => k !== "subject");
    if (first) fail("LBRQ1", "Invalid detail", first);
    p.title = form.title.trim();
    p.examYear = form.examYear.trim() ? Number(form.examYear.trim()) : null;
    p.paperLabel = form.paperLabel.trim() || null;
    p.source = form.source.trim() || null;
    p.archived = archived;
  });

// ---------------------------------------------------------------------------
// Marking and feedback (P7-03)

const rubricOf = (s: DemoState, assignmentId: string): RubricRow[] =>
  s.rubrics.find((r) => r.assignmentId === assignmentId)?.rows ?? [];

function canMark(s: DemoState, userId: string, classId: string, subjectCode: string) {
  return s.teaching.some((t) => {
    const m = s.memberships.find((x) => x.id === t.membershipId);
    return (
      t.classId === classId &&
      t.subjectCode === subjectCode &&
      t.canMark &&
      m?.userId === userId &&
      m.status === "active" &&
      isCurrentTeaching(t)
    );
  });
}

/** A submission the signed-in teacher may mark. */
function markable(s: DemoState, submissionId: string) {
  const u = me(s);
  const sub = s.submissions.find((x) => x.id === submissionId);
  const a = sub ? s.assignments.find((x) => x.id === sub.assignmentId) : undefined;
  if (!isActive(u) || !sub || !a || !canMark(s, u.id, sub.classId, a.subjectCode)) {
    return notFound();
  }
  return { u, sub, a };
}

const currentMark = (s: DemoState, sub: { id: string; version: number }) =>
  s.marks.find((m) => m.submissionId === sub.id && m.version === sub.version);

function logMark(
  s: DemoState,
  u: DemoUser,
  institutionId: string,
  action: string,
  id: string,
  after: Record<string, unknown>,
) {
  log(
    s,
    { u, actorRole: "teacher" },
    {
      action,
      entityType: "submission",
      entityId: id,
      targetEmail: null,
      before: null,
      after,
      reason: null,
      institutionId,
    },
  );
}

export const loadMarking = async (assignmentId: string): Promise<Marking> =>
  read((s) => {
    const u = me(s);
    const a = s.assignments.find((x) => x.id === assignmentId) ?? notFound();
    const admin = isPlatformAdmin(u) || schoolRoleOf(s, u, a.institutionId) === "school_admin";
    const sees = (classId: string) => admin || teachesClassSubject(s, u.id, classId, a.subjectCode);
    if (!admin && !a.targets.some((t) => sees(t.classId))) notFound();
    const who = new Map<string, string>();
    for (const t of a.targets) {
      for (const m of s.classMemberships) {
        if (m.classId === t.classId && m.endedOn === null && assignmentReaches(s, a, m.learnerId)) {
          who.set(m.learnerId, t.classId);
        }
      }
    }
    for (const sub of s.submissions) {
      if (sub.assignmentId === a.id && sub.version > 0) who.set(sub.learnerId, sub.classId);
    }
    return {
      assignmentId: a.id,
      title: a.title,
      maxMarks: a.maxMarks,
      rubric: rubricOf(s, a.id),
      dueAt: a.dueAt,
      learners: [...who]
        .filter(([, classId]) => sees(classId))
        .flatMap(([learnerId, classId]) => {
          const l = s.learners.find((x) => x.id === learnerId);
          if (!l) return [];
          const sub = s.submissions.find((x) => x.assignmentId === a.id && x.learnerId === l.id);
          const version = sub?.versions.find((v) => v.version === sub.version);
          const mark = sub ? currentMark(s, sub) : undefined;
          return [
            {
              learnerId: l.id,
              name: `${l.preferredName ?? l.firstName} ${l.lastName}`,
              learnerNumber: l.learnerNumber,
              className: s.classes.find((c) => c.id === classId)?.name ?? "",
              submissionId: sub?.id ?? null,
              status: sub?.status ?? null,
              version: sub?.version ?? 0,
              submittedAt: sub?.submittedAt ?? null,
              late: sub?.late ?? false,
              text: version?.text ?? "",
              files: withBlocked(version?.files ?? []),
              canMark: Boolean(sub && canMark(s, u.id, sub.classId, a.subjectCode)),
              mark: mark
                ? {
                    score: mark.score,
                    rubricScores: mark.rubricScores,
                    comment: mark.comment,
                    returned: mark.returned,
                    releasedAt: mark.releasedAt,
                  }
                : null,
            },
          ];
        })
        .sort((x, y) => x.className.localeCompare(y.className) || x.name.localeCompare(y.name)),
    };
  });

export const setRubric = async (assignmentId: string, rubric: RubricRow[]): Promise<void> =>
  change((s) => {
    const u = me(s);
    const a = s.assignments.find((x) => x.id === assignmentId);
    if (!a || !canManageAssignment(s, u.id, a)) return notFound();
    if (rubricProblem(rubric, a.maxMarks)) {
      const total = a.maxMarks !== null && rubricTotal(rubric) !== a.maxMarks;
      fail("LBRM1", "Invalid rubric", total ? "rubric_total" : "rubric");
    }
    const used = s.marks.some(
      (m) =>
        m.rubricScores !== null &&
        s.submissions.some((x) => x.id === m.submissionId && x.assignmentId === a.id),
    );
    if (used && JSON.stringify(rubric) !== JSON.stringify(rubricOf(s, a.id))) {
      fail("LBRM1", "Marking with this rubric has started", "rubric_used");
    }
    s.rubrics = [
      ...s.rubrics.filter((r) => r.assignmentId !== a.id),
      { assignmentId: a.id, rows: rubric },
    ];
  });

export const saveMark = async (
  submissionId: string,
  score: number | null,
  rubricScores: number[] | null,
  comment: string,
): Promise<void> =>
  change((s) => {
    const { u, sub, a } = markable(s, submissionId);
    if (!["submitted", "marked"].includes(sub.status) || sub.version < 1) {
      fail("LBRM2", "Nothing handed in to mark");
    }
    let total = score;
    if (rubricScores) {
      const rubric = rubricOf(s, a.id);
      if (
        rubric.length === 0 ||
        rubricScores.length !== rubric.length ||
        rubricScores.some((x, i) => x < 0 || x > rubric[i]!.marks)
      ) {
        fail("LBRM1", "Invalid rubric scores", "rubric");
      }
      total = rubricScores.reduce((sum, x) => sum + x, 0);
    }
    if (a.maxMarks !== null && (total === null || total < 0 || total > a.maxMarks)) {
      fail("LBRM1", "Invalid score", "score");
    }
    if (a.maxMarks === null && !rubricScores) total = null;
    const old = currentMark(s, sub);
    const next = {
      submissionId: sub.id,
      version: sub.version,
      score: total,
      rubricScores,
      comment,
      returned: false,
      releasedAt: old?.releasedAt ?? null,
    };
    if (old) Object.assign(old, next);
    else s.marks.push(next);
    logMark(s, u, a.institutionId, "mark.save", sub.id, { score: total, version: sub.version });
  });

function release(s: DemoState, submissionId: string): boolean {
  const { u, sub, a } = markable(s, submissionId);
  const mark = currentMark(s, sub);
  if (!mark || !["submitted", "marked"].includes(sub.status)) {
    return fail("LBRM2", "No mark to release");
  }
  if (mark.releasedAt) return false;
  mark.releasedAt = new Date().toISOString();
  sub.status = "marked";
  logMark(s, u, a.institutionId, "mark.release", sub.id, {
    score: mark.score,
    version: sub.version,
  });
  return true;
}

export const releaseMark = async (submissionId: string): Promise<boolean> =>
  change((s) => release(s, submissionId));

export const releaseAllMarks = async (assignmentId: string): Promise<number> =>
  change((s) => {
    const u = me(s);
    const a = s.assignments.find((x) => x.id === assignmentId) ?? notFound();
    let n = 0;
    for (const sub of s.submissions) {
      const mark = currentMark(s, sub);
      if (
        sub.assignmentId === a.id &&
        sub.status === "submitted" &&
        mark &&
        !mark.releasedAt &&
        canMark(s, u.id, sub.classId, a.subjectCode)
      ) {
        if (release(s, sub.id)) n += 1;
      }
    }
    return n;
  });

export const returnSubmission = async (submissionId: string, comment: string): Promise<void> =>
  change((s) => {
    const { u, sub, a } = markable(s, submissionId);
    if (!["submitted", "marked"].includes(sub.status) || sub.version < 1) {
      fail("LBRM2", "Nothing handed in to return");
    }
    if (comment.trim().length < 3) fail("LBRM1", "Say what to correct", "comment");
    const next = {
      submissionId: sub.id,
      version: sub.version,
      score: null,
      rubricScores: null,
      comment: comment.trim(),
      returned: true,
      releasedAt: new Date().toISOString(),
    };
    const old = currentMark(s, sub);
    if (old) Object.assign(old, next);
    else s.marks.push(next);
    sub.status = "returned";
    logMark(s, u, a.institutionId, "mark.return", sub.id, { version: sub.version });
  });

/** learner_results(): released marks only, for the learner or a linked parent. */
export const learnerResults = async (learnerId: string): Promise<Result[]> =>
  read((s) => {
    const u = me(s);
    const own = s.learners.some((l) => l.id === learnerId && l.userId === u.id);
    if (!isActive(u) || !(own || isParentOf(s, u.id, learnerId))) return notFound();
    return s.marks
      .flatMap((m) => {
        const sub = s.submissions.find((x) => x.id === m.submissionId);
        const a = sub ? s.assignments.find((x) => x.id === sub.assignmentId) : undefined;
        if (!m.releasedAt || !sub || sub.learnerId !== learnerId || a?.status !== "published") {
          return [];
        }
        return [
          {
            assignmentId: a.id,
            title: a.title,
            subjectName: subjectNameAt(s, a.institutionId, a.subjectCode),
            maxMarks: a.maxMarks,
            rubric: rubricOf(s, a.id),
            version: m.version,
            score: m.score,
            rubricScores: m.rubricScores,
            comment: m.comment,
            returned: m.returned,
            releasedAt: m.releasedAt,
          },
        ];
      })
      .sort((a, b) => b.releasedAt.localeCompare(a.releasedAt));
  });

// ---------------------------------------------------------------------------
// Homework progress (P7-04)

const submissionOf = (s: DemoState, assignmentId: string, learnerId: string) =>
  s.submissions.find((x) => x.assignmentId === assignmentId && x.learnerId === learnerId);

export const learnerHomework = async (learnerId: string): Promise<HomeworkItem[]> =>
  read((s) => {
    const u = me(s);
    const own = s.learners.some((l) => l.id === learnerId && l.userId === u.id);
    if (!isActive(u) || !(own || isParentOf(s, u.id, learnerId))) return notFound();
    const now = new Date().toISOString();
    return s.assignments
      .filter(
        (a) =>
          a.status === "published" &&
          a.releaseAt <= now &&
          (assignmentVisibleTo(s, a, learnerId) ||
            (submissionOf(s, a.id, learnerId)?.version ?? 0) > 0),
      )
      .sort((a, b) => b.dueAt.localeCompare(a.dueAt))
      .map((a) => {
        const sub = submissionOf(s, a.id, learnerId);
        const mark = sub ? currentMark(s, sub) : undefined;
        return {
          assignmentId: a.id,
          title: a.title,
          subjectName: subjectNameAt(s, a.institutionId, a.subjectCode),
          dueAt: a.dueAt,
          state: homeworkState(sub ?? null, a.dueAt),
          submittedAt: sub?.submittedAt ?? null,
          maxMarks: a.maxMarks,
          score: sub?.status === "marked" && mark?.releasedAt ? mark.score : null,
        };
      });
  });

export const teacherHomeworkProgress = async (): Promise<AssignmentProgress[]> =>
  read((s) => {
    const u = me(s);
    if (!isActive(u)) return [];
    const now = new Date().toISOString();
    return s.assignments
      .filter((a) => a.status === "published" && canManageAssignment(s, u.id, a))
      .sort((a, b) => b.dueAt.localeCompare(a.dueAt))
      .map((a) => ({
        assignmentId: a.id,
        title: a.title,
        dueAt: a.dueAt,
        released: a.releaseAt <= now,
        toMark: s.submissions.filter(
          (x) => x.assignmentId === a.id && x.status === "submitted" && !currentMark(s, x),
        ).length,
        learners: s.learners
          .filter(
            (l) => assignmentReaches(s, a, l.id) || (submissionOf(s, a.id, l.id)?.version ?? 0) > 0,
          )
          .sort((x, y) => x.lastName.localeCompare(y.lastName))
          .map((l) => ({
            learnerId: l.id,
            name: `${l.preferredName ?? l.firstName} ${l.lastName}`,
            state: homeworkState(submissionOf(s, a.id, l.id) ?? null, a.dueAt),
          })),
      }));
  });

// ---------------------------------------------------------------------------
// Question paper annotations (P5-07)

function paperForStaff(s: DemoState, paperId: string) {
  const p = s.questionPapers.find((x) => x.id === paperId) ?? notFound();
  const u = me(s);
  if (!schoolRoleOf(s, u, p.institutionId)) notFound();
  return { p, u };
}

const samePage = (a: PageRef, b: PageRef) =>
  a.paperId === b.paperId && a.filePosition === b.filePosition && a.page === b.page;

export const loadAnnotations = async (ref: PageRef): Promise<AnnotationLayer[]> =>
  read((s) => {
    const { u } = paperForStaff(s, ref.paperId);
    return s.paperAnnotations
      .filter((a) => samePage(a, ref) && (a.userId === u.id || a.shared))
      .map((a) => ({
        ownerId: a.userId,
        ownerName: resourceOwnerName(s, a.userId, "A colleague"),
        isMine: a.userId === u.id,
        items: parseItems(a.items),
        shared: a.shared,
        version: a.version,
      }))
      .sort((a, b) => Number(b.isMine) - Number(a.isMine));
  });

export const saveAnnotations = async (
  ref: PageRef,
  items: DrawItem[],
  shared: boolean,
  version: number,
): Promise<number> =>
  change((s) => {
    const { p, u } = paperForStaff(s, ref.paperId);
    if (items.length > 2000 || ref.filePosition > p.files.length) {
      fail("LBRA1", "Invalid drawing");
    }
    const mine = s.paperAnnotations.find((a) => samePage(a, ref) && a.userId === u.id);
    if ((mine?.version ?? 0) !== version) fail("LBRA2", "Changed somewhere else");
    if (mine) {
      Object.assign(mine, { items, shared, version: version + 1 });
      return mine.version;
    }
    s.paperAnnotations.push({ ...ref, userId: u.id, items, shared, version: 1 });
    return 1;
  });

// ---------------------------------------------------------------------------
// Question bank (P8-01)

const canEditQuestion = (s: DemoState, u: DemoUser, q: DemoState["questions"][number]) => {
  const role = schoolRoleOf(s, u, q.institutionId);
  return role === "school_admin" || (Boolean(role) && q.ownerUserId === u.id);
};

export const listQuestions = async (
  institutionId: string,
  filter: QuestionFilter,
): Promise<Question[]> =>
  read((s) => {
    const { u } = requireStaff(s, institutionId);
    const words = filter.query.trim().toLowerCase();
    return s.questions
      .filter(
        (q) =>
          q.institutionId === institutionId &&
          canAddResource(s, institutionId, q.gradeCode, q.subjectCode) &&
          q.archived === filter.archived &&
          (!filter.gradeCode || q.gradeCode === filter.gradeCode) &&
          (!filter.subjectCode || q.subjectCode === filter.subjectCode) &&
          (!filter.difficulty || q.difficulty === filter.difficulty) &&
          (!filter.type || q.type === filter.type) &&
          (!words || `${q.prompt} ${q.topic}`.toLowerCase().includes(words)),
      )
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map((q) => ({
        id: q.id,
        gradeCode: q.gradeCode,
        gradeLabel: DEMO_GRADE_LEVELS.find((g) => g.code === q.gradeCode)?.label ?? q.gradeCode,
        subjectCode: q.subjectCode,
        subjectName: subjectNameAt(s, institutionId, q.subjectCode),
        topic: q.topic,
        difficulty: q.difficulty,
        type: q.type,
        prompt: q.prompt,
        marks: q.marks,
        body: q.body as unknown as QuestionBody,
        archived: q.archived,
        canEdit: canEditQuestion(s, u, q),
        mine: q.ownerUserId === u.id,
        author: s.users.find((x) => x.id === q.ownerUserId)?.fullName ?? "",
      }));
  });

export const saveQuestion = async (
  institutionId: string,
  id: string | null,
  form: QuestionForm,
): Promise<string> =>
  change((s) => {
    const actor = requireStaff(s, institutionId);
    const old = id ? s.questions.find((q) => q.id === id) : undefined;
    if (id && (!old || old.institutionId !== institutionId || !canEditQuestion(s, actor.u, old))) {
      notFound();
    }
    if (!canAddResource(s, institutionId, form.gradeCode, form.subjectCode)) {
      fail("LBRQ2", "Not your grade and subject");
    }
    const problem = Object.keys(validateQuestion(form))[0];
    if (problem) fail("LBRQ1", "Invalid question", problem);
    const record: DemoState["questions"][number] = {
      id: old?.id ?? newId(s, "question"),
      institutionId,
      gradeCode: form.gradeCode,
      subjectCode: form.subjectCode,
      topic: form.topic.trim(),
      difficulty: form.difficulty,
      type: form.type,
      prompt: form.prompt.trim(),
      marks: Number(form.marks),
      body: bodyFromForm(form) as unknown as Record<string, unknown>,
      ownerUserId: old?.ownerUserId ?? actor.u.id,
      archived: old?.archived ?? false,
      updatedAt: new Date().toISOString(),
    };
    if (old) Object.assign(old, record);
    else s.questions.push(record);
    return record.id;
  });

export const setQuestionArchived = async (id: string, archived: boolean): Promise<boolean> =>
  change((s) => {
    const u = me(s);
    const q = s.questions.find((x) => x.id === id);
    if (!q || !canEditQuestion(s, u, q)) return notFound();
    if (q.archived === archived) return false;
    q.archived = archived;
    q.updatedAt = new Date().toISOString();
    return true;
  });

// ---------------------------------------------------------------------------
// Whiteboards (P5-08)

function ownBoard(s: DemoState, boardId: string) {
  const b = s.whiteboards.find((x) => x.id === boardId);
  const u = me(s);
  if (!b || b.ownerUserId !== u.id || !schoolRoleOf(s, u, b.institutionId)) return notFound();
  return b;
}

const boardTitle = (title: string) => {
  const clean = title.trim();
  if (!clean || clean.length > 100) fail("LBRW1", "Invalid title");
  return clean;
};

export const listWhiteboards = async (
  institutionId: string,
  archived: boolean,
): Promise<Whiteboard[]> =>
  read((s) => {
    const { u } = requireStaff(s, institutionId);
    return s.whiteboards
      .filter(
        (b) =>
          b.institutionId === institutionId &&
          b.archived === archived &&
          (b.ownerUserId === u.id || (b.shared && !archived)),
      )
      .map((b) => ({
        id: b.id,
        title: b.title,
        shared: b.shared,
        archived: b.archived,
        ownerName: resourceOwnerName(s, b.ownerUserId, "A colleague"),
        isMine: b.ownerUserId === u.id,
        pageCount: b.pages.length,
        updatedAt: b.updatedAt,
      }))
      .sort(
        (a, b) => Number(b.isMine) - Number(a.isMine) || b.updatedAt.localeCompare(a.updatedAt),
      );
  });

export const createWhiteboard = async (institutionId: string, title: string): Promise<string> =>
  change((s) => {
    const { u } = requireStaff(s, institutionId);
    const id = newId(s, "board");
    s.whiteboards.push({
      id,
      institutionId,
      ownerUserId: u.id,
      title: boardTitle(title),
      shared: false,
      archived: false,
      updatedAt: new Date().toISOString(),
      pages: [{ id: newId(s, "board-page"), items: [], version: 1 }],
    });
    return id;
  });

export const updateWhiteboard = async (
  boardId: string,
  title: string,
  shared: boolean,
  archived: boolean,
): Promise<void> =>
  change((s) => {
    const b = ownBoard(s, boardId);
    Object.assign(b, {
      title: boardTitle(title),
      shared,
      archived,
      updatedAt: new Date().toISOString(),
    });
  });

export const listWhiteboardPages = async (boardId: string): Promise<WhiteboardPage[]> =>
  read((s) => {
    const b = s.whiteboards.find((x) => x.id === boardId) ?? notFound();
    const u = me(s);
    if (!schoolRoleOf(s, u, b.institutionId) || !(b.ownerUserId === u.id || b.shared)) notFound();
    return b.pages.map((p, i) => ({
      id: p.id,
      position: i + 1,
      items: parseItems(p.items),
      version: p.version,
    }));
  });

export const addWhiteboardPage = async (boardId: string, after: number): Promise<string> =>
  change((s) => {
    const b = ownBoard(s, boardId);
    if (b.pages.length >= 50) fail("LBRW1", "Too many pages");
    const id = newId(s, "board-page");
    b.pages.splice(Math.min(Math.max(after, 0), b.pages.length), 0, { id, items: [], version: 1 });
    b.updatedAt = new Date().toISOString();
    return id;
  });

const boardOfPage = (s: DemoState, pageId: string) =>
  s.whiteboards.find((b) => b.pages.some((p) => p.id === pageId)) ?? notFound();

export const deleteWhiteboardPage = async (pageId: string): Promise<void> =>
  change((s) => {
    const b = ownBoard(s, boardOfPage(s, pageId).id);
    if (b.pages.length <= 1) fail("LBRW1", "Keep one page");
    b.pages = b.pages.filter((p) => p.id !== pageId);
    b.updatedAt = new Date().toISOString();
  });

export const saveWhiteboardPage = async (
  pageId: string,
  items: DrawItem[],
  version: number,
): Promise<number> =>
  change((s) => {
    const b = ownBoard(s, boardOfPage(s, pageId).id);
    const page = b.pages.find((p) => p.id === pageId) ?? notFound();
    if (items.length > 2000) fail("LBRW1", "Too much drawing");
    if (page.version !== version) fail("LBRW2", "Changed somewhere else");
    page.items = items;
    page.version = version + 1;
    b.updatedAt = new Date().toISOString();
    return page.version;
  });

// ---------------------------------------------------------------------------
// Library and past-paper catalogue (P5-11)

export const listLibrary = async (
  institutionId: string,
  filter: LibraryFilter,
): Promise<LibraryItem[]> =>
  read((s) => {
    const { u, admin } = requireStaff(s, institutionId);
    const waiting = filter.status === "waiting";
    const shows = (approvedAt: string | undefined, owner: string | null) =>
      waiting ? !approvedAt && (admin || owner === u.id) : Boolean(approvedAt);
    const items: LibraryItem[] = [
      ...s.resources
        .filter(
          (r) =>
            r.institutionId === institutionId &&
            !r.archived &&
            shows(r.approvedAt, r.ownerUserId) &&
            resourceMatches(filter.query, r.title, r.description, r.topic),
        )
        .map((r) => ({
          itemKind: "resource" as const,
          id: r.id,
          title: r.title,
          kind: r.kind,
          gradeCode: r.gradeCode,
          gradeLabel: resourceGradeLabel(r.gradeCode),
          subjectCode: r.subjectCode,
          subjectName: resourceSubjectName(s, institutionId, r.subjectCode),
          topic: r.topic,
          examYear: null,
          paperLabel: null,
          licence: r.licence ?? null,
          copyrightHolder: r.copyrightHolder ?? null,
          licenceNote: r.licenceNote ?? null,
          ownerName: resourceOwnerName(s, r.ownerUserId, "A colleague"),
          isMine: r.ownerUserId === u.id,
          approvedAt: r.approvedAt ?? null,
          fileCount: r.file ? 1 : 0,
        })),
      ...s.questionPapers
        .filter(
          (q) =>
            q.institutionId === institutionId &&
            !q.archived &&
            shows(q.approvedAt, q.ownerUserId) &&
            resourceMatches(filter.query, q.title, q.source, q.paperLabel),
        )
        .map((q) => ({
          itemKind: "paper" as const,
          id: q.id,
          title: q.title,
          kind: "past_paper",
          gradeCode: q.gradeCode,
          gradeLabel: resourceGradeLabel(q.gradeCode),
          subjectCode: q.subjectCode,
          subjectName: resourceSubjectName(s, institutionId, q.subjectCode),
          topic: null,
          examYear: q.examYear,
          paperLabel: q.paperLabel,
          licence: q.licence ?? null,
          copyrightHolder: q.copyrightHolder ?? null,
          licenceNote: q.licenceNote ?? null,
          ownerName: resourceOwnerName(s, q.ownerUserId, "A colleague"),
          isMine: q.ownerUserId === u.id,
          approvedAt: q.approvedAt ?? null,
          fileCount: q.files.length,
        })),
    ];
    return items
      .filter(
        (i) =>
          (!filter.gradeCode || i.gradeCode === filter.gradeCode) &&
          (!filter.subjectCode || i.subjectCode === filter.subjectCode) &&
          (!filter.kind || i.kind === filter.kind) &&
          (!filter.year || i.examYear === filter.year),
      )
      .sort(
        (a, b) =>
          a.subjectName.localeCompare(b.subjectName) ||
          a.gradeCode.localeCompare(b.gradeCode) ||
          (b.examYear ?? 0) - (a.examYear ?? 0) ||
          a.title.localeCompare(b.title),
      );
  });

function libraryItem(s: DemoState, kind: ItemKind, id: string) {
  const item =
    kind === "resource"
      ? s.resources.find((r) => r.id === id && !r.archived)
      : s.questionPapers.find((q) => q.id === id && !q.archived);
  return item ?? notFound();
}

export const setItemLicence = async (
  kind: ItemKind,
  id: string,
  form: LicenceForm,
): Promise<void> =>
  change((s) => {
    const item = libraryItem(s, kind, id);
    const u = me(s);
    const role = schoolRoleOf(s, u, item.institutionId);
    if (!(role === "school_admin" || (role && item.ownerUserId === u.id))) notFound();
    const first = Object.keys(licenceProblems(form))[0];
    if (first) fail("LBRL1", "Invalid licence", first);
    item.licence = form.licence as ContentLicenceValue;
    item.copyrightHolder = form.holder.trim();
    if (form.note.trim()) item.licenceNote = form.note.trim();
    else delete item.licenceNote;
    delete item.approvedAt;
  });

export const setItemApproved = async (
  kind: ItemKind,
  id: string,
  approved: boolean,
): Promise<void> =>
  change((s) => {
    const item = libraryItem(s, kind, id);
    const u = me(s);
    if (schoolRoleOf(s, u, item.institutionId) !== "school_admin") notFound();
    if (approved && (!item.licence || !item.copyrightHolder)) {
      fail("LBRL1", "Licence details are needed first", "licence");
    }
    if (approved) item.approvedAt = new Date().toISOString();
    else delete item.approvedAt;
    log(
      s,
      { u, actorRole: "school_admin" },
      {
        action: approved ? "library.approve" : "library.withdraw",
        entityType: kind === "resource" ? "resource" : "question_paper",
        entityId: id,
        targetEmail: null,
        before: null,
        after: null,
        reason: null,
        institutionId: item.institutionId,
      },
    );
  });

type ContentLicenceValue = NonNullable<LibraryItem["licence"]>;

// ---------------------------------------------------------------------------
// Parent-teacher meetings (P7-06)

const meetingTimezone = (_s: DemoState, _schoolId: string) => DEFAULT_TIMEZONE;

const meetingTeacher = (s: DemoState, slot: DemoMeetingSlot) =>
  s.memberships.find((m) => m.id === slot.membershipId);

const liveBooking = (s: DemoState, slotId: string) =>
  s.meetingBookings.find((b) => b.slotId === slotId && b.status === "booked");

function notifyMeeting(
  s: DemoState,
  userId: string | undefined,
  title: string,
  body: string,
  link: string,
  slot: DemoMeetingSlot,
) {
  notifyDemo(s, userId ?? null, "messages", title, body, {
    link,
    entityType: "meeting",
    entityId: slot.id,
    institutionId: slot.institutionId,
  });
}

export const listMyMeetingSlots = async (): Promise<MeetingSlot[]> =>
  read((s) => {
    const u = me(s);
    if (!isActive(u)) return [];
    const mine = new Set(s.memberships.filter((m) => m.userId === u.id).map((m) => m.id));
    const since = new Date(Date.now() - 86_400_000).toISOString();
    return s.meetingSlots
      .filter((x) => mine.has(x.membershipId) && x.endsAt > since)
      .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
      .map((x) => {
        const b = liveBooking(s, x.id);
        return {
          slotId: x.id,
          institutionName: s.schools.find((k) => k.id === x.institutionId)?.name ?? "",
          startsAt: x.startsAt,
          endsAt: x.endsAt,
          mode: x.mode,
          location: x.location,
          timezone: meetingTimezone(s, x.institutionId),
          cancelled: x.cancelledAt !== null,
          bookingId: b?.id ?? null,
          parentName: b ? nameOf(s, b.parentUserId) : null,
          learnerName: b ? learnerFullName(s, b.learnerId) : null,
          note: b?.note ?? null,
        };
      });
  });

export const addMeetingSlot = async (form: MeetingSlotForm): Promise<string> =>
  change((s) => {
    const u = me(s);
    const m = s.memberships.find(
      (x) =>
        x.userId === u.id &&
        x.institutionId === form.institutionId &&
        x.role === "teacher" &&
        x.status === "active",
    );
    if (!m || !isActive(u)) notAllowed();
    const errors = validateMeetingSlot(form);
    const first = (["time", "minutes", "mode", "location"] as const).find((f) => errors[f]);
    if (first) fail("LBRP1", "Invalid meeting", first);
    const start = slotInstant(form)!;
    const end = new Date(new Date(start).getTime() + Number(form.minutes) * 60_000).toISOString();
    const mine = new Set(s.memberships.filter((x) => x.userId === u.id).map((x) => x.id));
    const clash = s.meetingSlots.some(
      (x) =>
        mine.has(x.membershipId) &&
        x.cancelledAt === null &&
        rangesOverlap(x.startsAt, x.endsAt, start, end),
    );
    if (clash) fail("LBRP2", "You already have a slot then");
    const id = newId(s, "meeting-slot");
    s.meetingSlots.push({
      id,
      institutionId: form.institutionId,
      membershipId: m!.id,
      startsAt: start,
      endsAt: end,
      mode: form.mode,
      location: form.location.trim() || null,
      cancelledAt: null,
    });
    return id;
  });

export const cancelMeetingSlot = async (slotId: string, reason: string): Promise<void> =>
  change((s) => {
    const u = me(s);
    const x = s.meetingSlots.find((k) => k.id === slotId && k.cancelledAt === null) ?? notFound();
    if (meetingTeacher(s, x)?.userId !== u.id || !isActive(u)) notFound();
    needReason(reason);
    x.cancelledAt = new Date().toISOString();
    const b = liveBooking(s, slotId);
    if (b) {
      b.status = "cancelled";
      b.cancelledReason = reason.trim();
      notifyMeeting(
        s,
        b.parentUserId,
        "Your meeting was cancelled",
        `${nameOf(s, u.id)} cancelled the meeting: ${reason.trim()}`,
        "/family/meetings",
        x,
      );
    }
  });

export const listAvailableMeetings = async (): Promise<AvailableMeeting[]> =>
  read((s) => {
    const u = me(s);
    if (!isActive(u)) return [];
    const now = new Date().toISOString();
    const out: AvailableMeeting[] = [];
    for (const x of s.meetingSlots) {
      if (x.cancelledAt !== null || x.startsAt <= now || liveBooking(s, x.id)) continue;
      if (!policyOn(s, x.institutionId, "parent_messaging", true)) continue;
      if (s.schools.find((k) => k.id === x.institutionId)?.status !== "active") continue;
      const children = s.guardians
        .filter(
          (g) => g.userId === u.id && g.status === "active" && g.institutionId === x.institutionId,
        )
        .flatMap((g) =>
          s.learnerGuardians.filter((lg) => lg.guardianId === g.id).map((lg) => lg.learnerId),
        );
      for (const learnerId of [...new Set(children)]) {
        if (!membershipTeaches(s, x.membershipId, learnerId)) continue;
        out.push({
          slotId: x.id,
          learnerId,
          learnerName: learnerFullName(s, learnerId),
          teacherName: nameOf(s, meetingTeacher(s, x)?.userId ?? ""),
          institutionName: s.schools.find((k) => k.id === x.institutionId)?.name ?? "",
          startsAt: x.startsAt,
          endsAt: x.endsAt,
          mode: x.mode,
          location: x.location,
          timezone: meetingTimezone(s, x.institutionId),
        });
      }
    }
    return out.sort(
      (a, b) => a.startsAt.localeCompare(b.startsAt) || a.learnerName.localeCompare(b.learnerName),
    );
  });

export const bookMeeting = async (
  slotId: string,
  learnerId: string,
  note: string,
): Promise<string> =>
  change((s) => {
    const u = me(s);
    if (!isActive(u)) notAllowed();
    if (note.trim().length > 300) fail("LBRP1", "Note too long", "note");
    const x = s.meetingSlots.find((k) => k.id === slotId);
    if (!x || x.cancelledAt !== null || x.startsAt <= new Date().toISOString()) {
      fail("LBRP5", "That meeting isn't open");
    }
    const isMyChild = s.guardians.some(
      (g) =>
        g.userId === u.id &&
        g.status === "active" &&
        g.institutionId === x!.institutionId &&
        s.learnerGuardians.some((lg) => lg.guardianId === g.id && lg.learnerId === learnerId),
    );
    if (
      !isMyChild ||
      !membershipTeaches(s, x!.membershipId, learnerId) ||
      !policyOn(s, x!.institutionId, "parent_messaging", true)
    ) {
      fail("LBRP5", "You can't book this meeting");
    }
    if (liveBooking(s, slotId)) fail("LBRP3", "Already booked");
    const clash = s.meetingBookings.some((b) => {
      if (b.parentUserId !== u.id || b.status !== "booked") return false;
      const other = s.meetingSlots.find((k) => k.id === b.slotId);
      return other ? rangesOverlap(other.startsAt, other.endsAt, x!.startsAt, x!.endsAt) : false;
    });
    if (clash) fail("LBRP4", "You already have a meeting then");
    const id = newId(s, "meeting-booking");
    s.meetingBookings.push({
      id,
      slotId,
      parentUserId: u.id,
      learnerId,
      status: "booked",
      note: note.trim() || null,
      cancelledReason: null,
    });
    const child = s.learners.find((l) => l.id === learnerId);
    notifyMeeting(
      s,
      meetingTeacher(s, x!)?.userId,
      "New meeting booked",
      `${nameOf(s, u.id)} booked a meeting about ${child?.preferredName ?? child?.firstName ?? "a learner"}.`,
      "/teach/meetings",
      x!,
    );
    return id;
  });

export const cancelMeetingBooking = async (bookingId: string, reason: string): Promise<void> =>
  change((s) => {
    const u = me(s);
    const b = s.meetingBookings.find(
      (k) => k.id === bookingId && k.parentUserId === u.id && k.status === "booked",
    );
    if (!b || !isActive(u)) notFound();
    needReason(reason);
    b!.status = "cancelled";
    b!.cancelledReason = reason.trim();
    const x = s.meetingSlots.find((k) => k.id === b!.slotId);
    if (x) {
      notifyMeeting(
        s,
        meetingTeacher(s, x)?.userId,
        "A meeting was cancelled",
        `${nameOf(s, u.id)} cancelled: ${reason.trim()}`,
        "/teach/meetings",
        x,
      );
    }
  });

export const listMyMeetings = async (): Promise<MyMeeting[]> =>
  read((s) => {
    const u = me(s);
    if (!isActive(u)) return [];
    const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
    return s.meetingBookings
      .filter((b) => b.parentUserId === u.id)
      .flatMap((b) => {
        const x = s.meetingSlots.find((k) => k.id === b.slotId);
        if (!x || x.endsAt <= since) return [];
        return [
          {
            bookingId: b.id,
            slotId: x.id,
            institutionName: s.schools.find((k) => k.id === x.institutionId)?.name ?? "",
            teacherName: nameOf(s, meetingTeacher(s, x)?.userId ?? ""),
            learnerName: learnerFullName(s, b.learnerId),
            startsAt: x.startsAt,
            endsAt: x.endsAt,
            mode: x.mode,
            location: x.location,
            timezone: meetingTimezone(s, x.institutionId),
            cancelled: b.status === "cancelled",
            cancelledReason: b.cancelledReason,
          },
        ];
      })
      .sort(
        (a, b) => Number(a.cancelled) - Number(b.cancelled) || a.startsAt.localeCompare(b.startsAt),
      );
  });

// ---------------------------------------------------------------------------
// Offline progress (P10-07): kept for this tab, by learner.

const demoProgress = new Map<string, Map<string, ProgressTick>>();

export const syncResourceProgress = async (ticks: ProgressTick[]): Promise<number> =>
  read((s) => {
    const u = me(s);
    const learner = s.learners.find((l) => l.userId === u.id);
    if (!isActive(u) || !learner) return notAllowed();
    const mine = demoProgress.get(u.id) ?? new Map<string, ProgressTick>();
    let accepted = 0;
    for (const tick of ticks) {
      const r = s.resources.find((x) => x.id === tick.resourceId);
      if (!r || !learnerCanSeeResource(s, r, learner.id)) continue;
      const capped = {
        ...tick,
        at: tick.at > new Date().toISOString() ? new Date().toISOString() : tick.at,
      };
      mine.set(tick.resourceId, mergeProgress(mine.get(tick.resourceId), capped));
      accepted += 1;
    }
    demoProgress.set(u.id, mine);
    return accepted;
  });

export const myResourceProgress = async (): Promise<ProgressTick[]> =>
  read((s) => [...(demoProgress.get(me(s).id)?.values() ?? [])]);

// ---------------------------------------------------------------------------
// Subscription plans (P9-01)

export const listPlans = async (institutionId: string | null): Promise<Plan[]> =>
  read((s) => {
    if (institutionId) requireSchoolAdmin(s, institutionId);
    else requirePlatform(s);
    return s.plans
      .filter(
        (p) =>
          p.institutionId === institutionId ||
          (institutionId !== null && p.institutionId === null && p.isActive),
      )
      .sort(
        (a, b) =>
          Number(b.institutionId === null) - Number(a.institutionId === null) ||
          Number(!a.isActive) - Number(!b.isActive) ||
          a.priceCents - b.priceCents ||
          a.name.localeCompare(b.name),
      );
  });

export const savePlan = async (
  institutionId: string | null,
  planId: string | null,
  form: PlanForm,
): Promise<string> =>
  change((s) => {
    const actor = institutionId
      ? requireSchoolAdmin(s, institutionId)
      : { u: requirePlatform(s), actorRole: "platform_admin" };
    const before = planId
      ? (s.plans.find((p) => p.id === planId && p.institutionId === institutionId) ?? notFound())
      : null;
    const errors = validatePlan(form);
    const first = (
      ["name", "description", "interval", "duration", "price", "features"] as const
    ).find((f) => errors[f]);
    if (first) fail("LBRB1", "Invalid plan", first);
    const known = new Set<string>(DEMO_GRADE_LEVELS.map((g) => g.code));
    if (form.gradeCodes.some((g) => !known.has(g))) fail("LBRB1", "Unknown grade", "grades");
    const name = form.name.trim();
    if (
      s.plans.some(
        (p) =>
          p.institutionId === institutionId &&
          p.id !== planId &&
          p.name.toLowerCase() === name.toLowerCase(),
      )
    ) {
      fail("LBRB2", "A plan with this name exists", "name");
    }
    const fields = {
      name,
      description: form.description.trim() || null,
      interval: form.interval,
      durationDays: form.interval === "custom" ? Number(form.durationDays) : null,
      priceCents: parsePriceCents(form.price)!,
      gradeCodes: form.gradeCodes.length > 0 ? [...new Set(form.gradeCodes)].sort() : null,
      features: featuresOf(form),
      isActive: form.isActive,
    };
    let id: string;
    if (before) {
      Object.assign(before, fields);
      id = before.id;
    } else {
      id = newId(s, "plan");
      s.plans.push({ id, institutionId, ...fields });
    }
    log(s, actor, {
      action: before ? "plan.update" : "plan.create",
      entityType: "plan",
      entityId: id,
      targetEmail: null,
      before: before ? { name: before.name } : null,
      after: {
        name,
        price_cents: fields.priceCents,
        interval: fields.interval,
        is_active: fields.isActive,
      },
      reason: null,
      institutionId,
    });
    return id;
  });

/** plans_for_learner(): active platform plans plus the learner's school packages that cover their grade. */
export const plansForLearner = async (learnerId: string): Promise<Plan[]> =>
  read((s) => {
    const u = me(s);
    const l = s.learners.find((x) => x.id === learnerId) ?? notFound();
    const myChild = s.guardians.some(
      (g) =>
        g.userId === u.id &&
        g.status === "active" &&
        s.learnerGuardians.some((lg) => lg.learnerId === learnerId && lg.guardianId === g.id),
    );
    const enrolledAt = s.enrolments
      .filter((e) => e.learnerId === l.id && e.status === "active")
      .map((e) => e.institutionId);
    const staff = enrolledAt.some(
      (id) => isPlatformAdmin(u) || schoolRoleOf(s, u, id) === "school_admin",
    );
    if (!isActive(u) || !(myChild || staff)) notFound();
    return s.plans
      .filter(
        (p) =>
          p.isActive &&
          planCoversGrade(p, l.gradeCode) &&
          (p.institutionId === null || enrolledAt.includes(p.institutionId)),
      )
      .sort(
        (a, b) =>
          Number(b.institutionId === null) - Number(a.institutionId === null) ||
          a.priceCents - b.priceCents,
      );
  });

// ---------------------------------------------------------------------------
// Tests and exams (P8-02)

type DemoAssessmentRow = DemoState["assessments"][number];

const canManageAssessment = (s: DemoState, u: DemoUser, a: DemoAssessmentRow) => {
  const role = schoolRoleOf(s, u, a.institutionId);
  return (
    role === "school_admin" ||
    (a.ownerUserId === u.id && canAddResource(s, a.institutionId, a.gradeCode, a.subjectCode))
  );
};

function manageableAssessment(s: DemoState, id: string) {
  const a = s.assessments.find((x) => x.id === id);
  if (!a || !canManageAssessment(s, me(s), a)) return notFound();
  return a;
}

export const listAssessments = async (institutionId: string): Promise<Assessment[]> =>
  read((s) => {
    const { u } = requireStaff(s, institutionId);
    return s.assessments
      .filter(
        (a) =>
          a.institutionId === institutionId &&
          canAddResource(s, institutionId, a.gradeCode, a.subjectCode),
      )
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map((a) => ({
        id: a.id,
        gradeCode: a.gradeCode,
        gradeLabel: DEMO_GRADE_LEVELS.find((g) => g.code === a.gradeCode)?.label ?? a.gradeCode,
        subjectCode: a.subjectCode,
        subjectName: subjectNameAt(s, institutionId, a.subjectCode),
        kind: a.kind,
        title: a.title,
        instructions: a.instructions,
        durationMinutes: a.durationMinutes,
        rules: a.rules,
        status: a.status,
        version: a.version,
        publishedAt: a.publishedAt,
        canManage: canManageAssessment(s, u, a),
        author: s.users.find((x) => x.id === a.ownerUserId)?.fullName ?? "",
        questionCount: a.questions.length,
        totalMarks: a.questions.reduce((n, q) => n + q.marks, 0),
        questions: a.questions.map((q) => ({
          id: q.id,
          sourceQuestionId: q.sourceQuestionId,
          type: q.type,
          prompt: q.prompt,
          marks: q.marks,
          body: q.body as unknown as QuestionBody,
        })),
      }));
  });

export const saveAssessment = async (
  institutionId: string,
  id: string | null,
  form: AssessmentForm,
): Promise<string> =>
  change((s) => {
    const actor = requireStaff(s, institutionId);
    const old = id ? s.assessments.find((a) => a.id === id) : undefined;
    if (
      id &&
      (!old || old.institutionId !== institutionId || !canManageAssessment(s, actor.u, old))
    ) {
      notFound();
    }
    if (old && old.status !== "draft") fail("LBRT4", "Reopen it first");
    if (
      old &&
      old.questions.length > 0 &&
      (old.gradeCode !== form.gradeCode || old.subjectCode !== form.subjectCode)
    ) {
      fail("LBRT1", "Remove the questions first", "target");
    }
    if (!canAddResource(s, institutionId, form.gradeCode, form.subjectCode)) {
      fail("LBRT2", "Not your grade and subject");
    }
    const problem = Object.keys(validateAssessment(form))[0];
    if (problem) fail("LBRT1", "Invalid assessment", problem);
    const now = new Date().toISOString();
    if (old) {
      Object.assign(old, {
        gradeCode: form.gradeCode,
        subjectCode: form.subjectCode,
        kind: form.kind,
        title: form.title.trim(),
        instructions: form.instructions,
        durationMinutes: Number(form.duration),
        rules: { ...form.rules },
        updatedAt: now,
      });
      return old.id;
    }
    const record: DemoAssessmentRow = {
      id: newId(s, "assessment"),
      institutionId,
      gradeCode: form.gradeCode,
      subjectCode: form.subjectCode,
      kind: form.kind,
      title: form.title.trim(),
      instructions: form.instructions,
      durationMinutes: Number(form.duration),
      rules: { ...form.rules },
      status: "draft",
      version: 0,
      publishedAt: null,
      ownerUserId: actor.u.id,
      questions: [],
      versions: [],
      updatedAt: now,
    };
    s.assessments.push(record);
    return record.id;
  });

export const setAssessmentQuestions = async (id: string, questionIds: string[]): Promise<number> =>
  change((s) => {
    const a = manageableAssessment(s, id);
    if (a.status !== "draft") fail("LBRT4", "Reopen it first");
    if (questionIds.length > 200 || new Set(questionIds).size !== questionIds.length) {
      fail("LBRT1", "Bad question list", "questions");
    }
    a.questions = questionIds.map((qid, i) => {
      const kept = a.questions.find((q) => q.sourceQuestionId === qid);
      if (kept) return kept;
      const q = s.questions.find((x) => x.id === qid);
      if (
        !q ||
        q.institutionId !== a.institutionId ||
        q.archived ||
        q.gradeCode !== a.gradeCode ||
        q.subjectCode !== a.subjectCode
      ) {
        return fail("LBRT5", "Question can't be used");
      }
      return {
        id: `${newId(s, "aq")}-${i}`,
        sourceQuestionId: q.id,
        type: q.type,
        prompt: q.prompt,
        marks: q.marks,
        body: JSON.parse(JSON.stringify(q.body)) as Record<string, unknown>,
      };
    });
    a.updatedAt = new Date().toISOString();
    return a.questions.length;
  });

export const publishAssessment = async (id: string): Promise<number> =>
  change((s) => {
    const a = manageableAssessment(s, id);
    if (a.status !== "draft") fail("LBRT4", "Already published");
    if (a.questions.length === 0) fail("LBRT3", "No questions", "no_questions");
    if (!a.instructions.trim()) fail("LBRT3", "No instructions", "no_instructions");
    const now = new Date().toISOString();
    a.version += 1;
    a.status = "published";
    a.publishedAt = now;
    a.updatedAt = now;
    a.versions.push({
      version: a.version,
      publishedAt: now,
      content: JSON.parse(
        JSON.stringify({
          title: a.title,
          kind: a.kind,
          instructions: a.instructions,
          duration_minutes: a.durationMinutes,
          rules: a.rules,
          total_marks: a.questions.reduce((n, q) => n + q.marks, 0),
          questions: a.questions,
        }),
      ) as Record<string, unknown>,
    });
    return a.version;
  });

export const setAssessmentStatus = async (
  id: string,
  status: "draft" | "archived",
): Promise<boolean> =>
  change((s) => {
    const a = manageableAssessment(s, id);
    if (a.status === status) return false;
    a.status = status;
    a.updatedAt = new Date().toISOString();
    return true;
  });

// ---------------------------------------------------------------------------
// Per-learner subscriptions (P9-02)

/** can_manage_subscription(): a linked parent, an admin of a school the learner attends, or a platform admin. */
function canManageSubscription(s: DemoState, u: DemoUser, learnerId: string): boolean {
  if (!isActive(u)) return false;
  if (isPlatformAdmin(u)) return true;
  const parent = s.guardians.some(
    (g) =>
      g.userId === u.id &&
      g.status === "active" &&
      s.learnerGuardians.some((lg) => lg.learnerId === learnerId && lg.guardianId === g.id),
  );
  if (parent) return true;
  return s.enrolments.some(
    (e) =>
      e.learnerId === learnerId &&
      e.status === "active" &&
      schoolRoleOf(s, u, e.institutionId) === "school_admin",
  );
}

function manageableLearner(s: DemoState, learnerId: string): DemoUser {
  const u = me(s);
  if (!s.learners.some((l) => l.id === learnerId) || !canManageSubscription(s, u, learnerId))
    notFound();
  return u;
}

function logSubscriptionEvent(
  s: DemoState,
  sub: DemoSubscription,
  event: SubscriptionEventType,
  from: string | null,
  note: string | null = null,
) {
  s.subscriptionEvents.push({
    id: newId(s, "sub-event"),
    subscriptionId: sub.id,
    learnerId: sub.learnerId,
    occurredAt: new Date().toISOString(),
    event,
    fromStatus: from,
    toStatus: sub.status,
    periodStart: sub.periodStart,
    periodEnd: sub.periodEnd,
    note,
  });
}

export const listLearnerSubscriptions = async (
  learnerId: string,
): Promise<LearnerSubscriptionView[]> =>
  read((s) => {
    const u = manageableLearner(s, learnerId);
    return s.subscriptions
      .filter((x) => x.learnerId === learnerId)
      .flatMap((x) => {
        const plan = s.plans.find((p) => p.id === x.planId);
        if (!plan) return [];
        return [
          {
            id: x.id,
            planId: plan.id,
            planName: plan.name,
            priceCents: plan.priceCents,
            interval: plan.interval,
            durationDays: plan.durationDays,
            status: x.status,
            periodStart: x.periodStart,
            periodEnd: x.periodEnd,
            autoRenew: x.autoRenew,
            payerIsMe: x.payerUserId === u.id,
            createdAt: x.createdAt,
            institutionName: x.institutionId
              ? (s.schools.find((k) => k.id === x.institutionId)?.name ?? null)
              : null,
          },
        ];
      })
      .sort(
        (a, b) =>
          Number(a.status === "cancelled" || a.status === "expired") -
            Number(b.status === "cancelled" || b.status === "expired") ||
          b.createdAt.localeCompare(a.createdAt),
      );
  });

export const startSubscription = async (learnerId: string, planId: string): Promise<string> =>
  change((s) => {
    const u = manageableLearner(s, learnerId);
    const l = s.learners.find((x) => x.id === learnerId)!;
    const plan = s.plans.find((p) => p.id === planId);
    const enrolledAt = s.enrolments
      .filter((e) => e.learnerId === learnerId && e.status === "active")
      .map((e) => e.institutionId);
    if (
      !plan ||
      !plan.isActive ||
      !planCoversGrade(plan, l.gradeCode) ||
      (plan.institutionId !== null && !enrolledAt.includes(plan.institutionId))
    ) {
      fail("LBRS3", "That plan isn't open to this learner");
    }
    if (
      s.subscriptions.some(
        (x) => x.learnerId === learnerId && x.planId === planId && isLive(x.status),
      )
    ) {
      fail("LBRS2", "Already subscribed");
    }
    const id = newId(s, "subscription");
    const sub: DemoSubscription = {
      id,
      learnerId,
      planId,
      institutionId: plan!.institutionId,
      payerUserId: u.id,
      status: "pending_payment",
      periodStart: null,
      periodEnd: null,
      autoRenew: false,
      createdAt: new Date().toISOString(),
    };
    s.subscriptions.push(sub);
    logSubscriptionEvent(s, sub, "started", null);
    log(
      s,
      { u, actorRole: "self" },
      {
        action: "subscription.start",
        entityType: "subscription",
        entityId: id,
        targetEmail: null,
        before: null,
        after: { learner_id: learnerId, plan_id: planId },
        reason: null,
        institutionId: null,
      },
    );
    return id;
  });

export const cancelSubscription = async (subscriptionId: string, reason: string): Promise<void> =>
  change((s) => {
    const sub = s.subscriptions.find((x) => x.id === subscriptionId) ?? notFound();
    const u = manageableLearner(s, sub.learnerId);
    if (sub.status === "cancelled") fail("LBRS5", "Already cancelled");
    needReason(reason);
    const from = sub.status;
    sub.status = "cancelled";
    sub.autoRenew = false;
    logSubscriptionEvent(s, sub, "cancelled", from, reason.trim());
    log(
      s,
      { u, actorRole: "self" },
      {
        action: "subscription.cancel",
        entityType: "subscription",
        entityId: sub.id,
        targetEmail: null,
        before: { status: from },
        after: null,
        reason: reason.trim(),
        institutionId: null,
      },
    );
  });

export const subscriptionHistory = async (learnerId: string): Promise<SubscriptionHistoryEntry[]> =>
  read((s) => {
    manageableLearner(s, learnerId);
    return s.subscriptionEvents
      .filter((e) => e.learnerId === learnerId)
      .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt) || b.id.localeCompare(a.id))
      .map((e) => {
        const sub = s.subscriptions.find((x) => x.id === e.subscriptionId);
        return {
          occurredAt: e.occurredAt,
          planName: s.plans.find((p) => p.id === sub?.planId)?.name ?? "",
          event: e.event,
          fromStatus: e.fromStatus,
          toStatus: e.toStatus,
          periodStart: e.periodStart,
          periodEnd: e.periodEnd,
          note: e.note,
        };
      });
  });

// ---------------------------------------------------------------------------
// A parent pauses and restores one child's access (P9-07, P9-08)

/** is_verified_parent(): an active guardian linked to this child (demo emails are confirmed). */
function requireVerifiedParent(s: DemoState, learnerId: string): DemoUser {
  const u = me(s);
  const linked = s.guardians.some(
    (g) =>
      g.userId === u.id &&
      g.status === "active" &&
      s.learnerGuardians.some((lg) => lg.learnerId === learnerId && lg.guardianId === g.id),
  );
  if (!isActive(u) || !linked) notFound();
  return u;
}

function accessOf(s: DemoState, learnerId: string): LearnerAccessView {
  const decision = evaluateLearnerAccess({
    learnerId,
    subscriptions: s.subscriptions
      .filter((x) => x.learnerId === learnerId)
      .map((x) => ({
        learnerId: x.learnerId,
        status: x.status,
        startsAt: x.periodStart ?? x.createdAt,
        endsAt: x.periodEnd,
      })),
    suspensions: s.learnerSuspensions,
  });
  const by = [
    ...new Set(openSuspensionsFor(learnerId, s.learnerSuspensions).map((x) => x.source)),
  ].sort();
  return {
    scope: decision.scope,
    subscribed: !decision.reasons.includes("no_active_subscription"),
    suspended: by.length > 0,
    suspendedBy: by,
  };
}

/** Tell the learner (if they have a login) and the school's admins. */
function notifySuspensionChange(s: DemoState, learnerId: string, title: string, body: string) {
  const l = s.learners.find((x) => x.id === learnerId);
  if (l?.userId)
    notifyDemo(s, l.userId, "learning", title, body, {
      link: "/learn",
      entityType: "learner",
      entityId: learnerId,
    });
  const schools = [
    ...new Set(
      s.enrolments
        .filter((e) => e.learnerId === learnerId && e.status === "active")
        .map((e) => e.institutionId),
    ),
  ];
  for (const schoolId of schools) {
    for (const admin of roleRecipients(s, ["school_admin"], schoolId)) {
      notifyDemo(
        s,
        admin,
        "school",
        `${title}: ${l?.preferredName ?? l?.firstName} ${l?.lastName}`,
        body,
        {
          link: `/school/learners/${learnerId}`,
          entityType: "learner",
          entityId: learnerId,
          institutionId: schoolId,
          audienceRoles: ["school_admin"],
        },
      );
    }
  }
}

export const getLearnerAccess = async (learnerId: string): Promise<LearnerAccessView> =>
  read((s) => {
    const u = me(s);
    const isLearner = s.learners.some((l) => l.id === learnerId && l.userId === u.id);
    if (!isLearner && !canManageSubscription(s, u, learnerId)) notFound();
    return accessOf(s, learnerId);
  });

export const suspendMyChild = async (learnerId: string, reason: string): Promise<string> =>
  change((s) => {
    const u = requireVerifiedParent(s, learnerId);
    needReason(reason);
    if (reason.trim().length > 500) fail("LBR02", "Reason too long");
    const made = createSuspension(
      {
        id: newId(s, "suspension"),
        learnerId,
        actor: { kind: "guardian", userId: u.id },
        reason,
      },
      s.learnerSuspensions,
    );
    if (!made.ok) fail("LBRU1", made.error);
    s.learnerSuspensions.push(made.suspension);
    log(
      s,
      { u, actorRole: "self" },
      {
        action: "learner.suspend",
        entityType: "learner",
        entityId: learnerId,
        targetEmail: null,
        before: null,
        after: { source: "guardian", suspension: made.suspension.id },
        reason: reason.trim(),
        institutionId: null,
      },
    );
    notifySuspensionChange(
      s,
      learnerId,
      "Learning access paused",
      "A parent paused learning access. Records and work are kept, and a parent can restore access.",
    );
    return made.suspension.id;
  });

export const reactivateMyChild = async (
  learnerId: string,
  note: string,
): Promise<LearnerAccessView> =>
  change((s) => {
    const u = requireVerifiedParent(s, learnerId);
    const open = openSuspensionsFor(learnerId, s.learnerSuspensions).find(
      (x) => x.source === "guardian",
    );
    if (!open || !canLiftSuspension({ kind: "guardian", userId: u.id }, open)) {
      fail("LBRU2", "Nothing to lift");
    }
    open!.liftedAt = new Date().toISOString();
    (open as LearnerSuspension & { liftNote?: string | null }).liftNote = note.trim() || null;
    log(
      s,
      { u, actorRole: "self" },
      {
        action: "learner.reactivate",
        entityType: "learner",
        entityId: learnerId,
        targetEmail: null,
        before: null,
        after: { source: "guardian", suspension: open!.id },
        reason: note.trim() || null,
        institutionId: null,
      },
    );
    notifySuspensionChange(
      s,
      learnerId,
      "Learning access restored",
      "A parent restored learning access, if nothing else is holding it back.",
    );
    return accessOf(s, learnerId);
  });

export const listSuspensionHistory = async (learnerId: string): Promise<SuspensionHistoryEntry[]> =>
  read((s) => {
    const u = me(s);
    if (!canManageSubscription(s, u, learnerId)) notFound();
    const parent = s.guardians.some(
      (g) =>
        g.userId === u.id &&
        s.learnerGuardians.some((lg) => lg.learnerId === learnerId && lg.guardianId === g.id),
    );
    return s.learnerSuspensions
      .filter((x) => x.learnerId === learnerId)
      .sort((a, b) => b.startsAt.localeCompare(a.startsAt))
      .map((x) => ({
        id: x.id,
        source: x.source,
        mine: x.imposedBy === u.id || (x.source === "guardian" && parent),
        reason: x.source === "guardian" ? x.reason : null,
        startsAt: x.startsAt,
        liftedAt: x.liftedAt,
        liftNote:
          x.source === "guardian"
            ? ((x as LearnerSuspension & { liftNote?: string | null }).liftNote ?? null)
            : null,
        open: x.liftedAt === null,
      }));
  });

// ---------------------------------------------------------------------------
// Exam scheduling (P8-03)

type DemoSittingRow = DemoState["sittings"][number];

function canScheduleSitting(s: DemoState, u: DemoUser, a: DemoAssessmentRow, classId: string) {
  const c = s.classes.find((x) => x.id === classId);
  if (!c || c.institutionId !== a.institutionId || c.gradeCode !== a.gradeCode) return false;
  if (schoolRoleOf(s, u, a.institutionId) === "school_admin") return true;
  return canManageAssessment(s, u, a) && teachesClassSubject(s, u.id, classId, a.subjectCode);
}

const localDay = (instant: string) =>
  new Date(Date.parse(instant) + 2 * 3_600_000).toISOString().slice(0, 10);

function sittingEligible(s: DemoState, st: DemoSittingRow, learnerId: string) {
  const inClass = s.classMemberships.some(
    (m) =>
      m.classId === st.classId &&
      m.learnerId === learnerId &&
      m.startedOn <= localDay(st.closesAt) &&
      (!m.endedOn || m.endedOn >= localDay(st.opensAt)),
  );
  const adj = st.adjustments.find((x) => x.learnerId === learnerId);
  return inClass && !adj?.excluded;
}

function sittingAssessment(s: DemoState, st: DemoSittingRow) {
  const a = s.assessments.find((x) => x.id === st.assessmentId)!;
  const v = a.versions.find((x) => x.version === st.assessmentVersion);
  return { a, content: (v?.content ?? {}) as Record<string, unknown> };
}

function managedSitting(s: DemoState, id: string) {
  const st = s.sittings.find((x) => x.id === id);
  const a = st && s.assessments.find((x) => x.id === st.assessmentId);
  if (!st || !a || !canScheduleSitting(s, me(s), a, st.classId)) return notFound();
  return { st, a };
}

export const listSittings = async (assessmentId: string): Promise<Sitting[]> =>
  read((s) => {
    const a = s.assessments.find((x) => x.id === assessmentId);
    if (!a) return notFound();
    const { u } = requireStaff(s, a.institutionId);
    if (!canAddResource(s, a.institutionId, a.gradeCode, a.subjectCode)) return notFound();
    return s.sittings
      .filter((st) => st.assessmentId === assessmentId)
      .sort((x, y) => x.opensAt.localeCompare(y.opensAt))
      .map((st) => ({
        id: st.id,
        classId: st.classId,
        className: s.classes.find((c) => c.id === st.classId)?.name ?? "",
        version: st.assessmentVersion,
        opensAt: st.opensAt,
        closesAt: st.closesAt,
        lateEntryMinutes: st.lateEntryMinutes,
        cancelled: st.cancelled,
        canManage: canScheduleSitting(s, u, a, st.classId),
        learners: s.classMemberships
          .filter((m) => m.classId === st.classId && !m.endedOn)
          .map((m) => {
            const l = s.learners.find((x) => x.id === m.learnerId)!;
            const adj = st.adjustments.find((x) => x.learnerId === l.id);
            return {
              learnerId: l.id,
              name: `${l.preferredName || l.firstName} ${l.lastName}`,
              extraMinutes: adj?.extraMinutes ?? 0,
              excluded: adj?.excluded ?? false,
              note: adj?.note ?? null,
            };
          })
          .sort((x, y) => x.name.localeCompare(y.name)),
      }));
  });

export const listSittingClasses = async (
  assessmentId: string,
): Promise<{ id: string; name: string }[]> =>
  read((s) => {
    const a = s.assessments.find((x) => x.id === assessmentId);
    if (!a) return [];
    const u = me(s);
    return s.classes
      .filter((c) => c.status === "active" && canScheduleSitting(s, u, a, c.id))
      .map((c) => ({ id: c.id, name: c.name }))
      .sort((x, y) => x.name.localeCompare(y.name));
  });

export const scheduleSitting = async (
  assessmentId: string,
  id: string | null,
  classId: string,
  w: { opensAt: string; closesAt: string; lateEntryMinutes: number | null },
): Promise<string> =>
  change((s) => {
    const u = me(s);
    const a = s.assessments.find((x) => x.id === assessmentId);
    if (!a || !schoolRoleOf(s, u, a.institutionId)) return notFound();
    const now = Date.now();
    const old = id ? s.sittings.find((x) => x.id === id) : undefined;
    if (id) {
      if (!old || old.assessmentId !== assessmentId || !canScheduleSitting(s, u, a, old.classId)) {
        return notFound();
      }
      if (old.cancelled) fail("LBRS4", "Cancelled");
      if (
        Date.parse(old.opensAt) <= now &&
        (classId !== old.classId ||
          w.opensAt !== old.opensAt ||
          w.lateEntryMinutes !== old.lateEntryMinutes ||
          Date.parse(w.closesAt) < Date.parse(old.closesAt))
      ) {
        fail("LBRS4", "Started");
      }
    } else if (a.status !== "published" || a.version === 0) {
      fail("LBRS2", "Publish it first");
    }
    if (!canScheduleSitting(s, u, a, classId)) fail("LBRS3", "Not your class");
    const opens = Date.parse(w.opensAt);
    const closes = Date.parse(w.closesAt);
    if (!(closes > opens) || closes - opens > 30 * 86_400_000 || (!id && closes <= now)) {
      fail("LBRS1", "Bad window", "closes_at");
    }
    if (w.lateEntryMinutes !== null && (w.lateEntryMinutes < 0 || w.lateEntryMinutes > 1440)) {
      fail("LBRS1", "Bad late entry", "late_entry");
    }
    if (old) {
      Object.assign(old, {
        classId,
        opensAt: w.opensAt,
        closesAt: w.closesAt,
        lateEntryMinutes: w.lateEntryMinutes,
      });
      return old.id;
    }
    const st: DemoSittingRow = {
      id: newId(s, "sitting"),
      assessmentId,
      assessmentVersion: a.version,
      classId,
      institutionId: a.institutionId,
      opensAt: w.opensAt,
      closesAt: w.closesAt,
      lateEntryMinutes: w.lateEntryMinutes,
      cancelled: false,
      adjustments: [],
    };
    s.sittings.push(st);
    return st.id;
  });

export const cancelSitting = async (id: string): Promise<boolean> =>
  change((s) => {
    const { st } = managedSitting(s, id);
    if (st.cancelled) return false;
    st.cancelled = true;
    return true;
  });

export const setSittingAdjustment = async (
  sittingId: string,
  learnerId: string,
  extraMinutes: number,
  excluded: boolean,
  note: string,
): Promise<boolean> =>
  change((s) => {
    const { st } = managedSitting(s, sittingId);
    if (!s.classMemberships.some((m) => m.classId === st.classId && m.learnerId === learnerId)) {
      fail("LBRS1", "Not in class", "learner");
    }
    if (!Number.isInteger(extraMinutes) || extraMinutes < 0 || extraMinutes > 600) {
      fail("LBRS1", "Bad extra time", "extra_minutes");
    }
    const adj = { learnerId, extraMinutes, excluded, note: note.trim() || null };
    const i = st.adjustments.findIndex((x) => x.learnerId === learnerId);
    if (i >= 0) st.adjustments[i] = adj;
    else st.adjustments.push(adj);
    return true;
  });

/** Minutes this learner gets for a sitting. */
function sittingMinutes(s: DemoState, st: DemoSittingRow, learnerId: string) {
  const { content } = sittingAssessment(s, st);
  const extra = st.adjustments.find((x) => x.learnerId === learnerId)?.extraMinutes ?? 0;
  return Number(content["duration_minutes"] ?? 0) + extra;
}

function myLearnerRow(s: DemoState) {
  const u = me(s);
  return isActive(u) ? s.learners.find((l) => l.userId === u.id) : undefined;
}

export const listMySittings = async (): Promise<MySitting[]> =>
  read((s) => {
    const l = myLearnerRow(s);
    if (!l) return [];
    const cutoff = Date.now() - 30 * 86_400_000;
    return s.sittings
      .filter((st) => sittingEligible(s, st, l.id) && Date.parse(st.closesAt) > cutoff)
      .sort((x, y) => x.opensAt.localeCompare(y.opensAt))
      .map((st) => {
        const { a, content } = sittingAssessment(s, st);
        return {
          id: st.id,
          title: String(content["title"] ?? a.title),
          kind: (content["kind"] as MySitting["kind"]) ?? a.kind,
          subjectName: subjectNameAt(s, a.institutionId, a.subjectCode),
          instructions: String(content["instructions"] ?? ""),
          durationMinutes: sittingMinutes(s, st, l.id),
          totalMarks: Number(content["total_marks"] ?? 0),
          questionCount: ((content["questions"] as unknown[]) ?? []).length,
          opensAt: st.opensAt,
          closesAt: st.closesAt,
          lateEntryMinutes: st.lateEntryMinutes,
          access: sittingAccess(st, true),
          ...attemptFields(s, st.id, l.id),
        };
      });
  });

// ---------------------------------------------------------------------------
// Sitting a test (P8-04)

function attemptFields(s: DemoState, sittingId: string, learnerId: string) {
  const t = s.attempts.find((x) => x.sittingId === sittingId && x.learnerId === learnerId);
  return {
    attemptId: t?.id ?? null,
    deadlineAt: t?.deadlineAt ?? null,
    submittedAt: t ? attemptSubmittedAt(t) : null,
  };
}

/** A small stable hash, for per-attempt shuffles. */
const shuffleKey = (text: string) => {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return (h >>> 0).toString(16).padStart(8, "0");
};

function myAttempt(s: DemoState, attemptId: string) {
  const l = myLearnerRow(s);
  const t = s.attempts.find((x) => x.id === attemptId);
  if (!l || !t || t.learnerId !== l.id) return notFound();
  return t;
}

const GRACE_MS = 30_000;

export const startAttempt = async (sittingId: string): Promise<string> =>
  change((s) => {
    const l = myLearnerRow(s);
    if (!l) return notFound();
    const existing = s.attempts.find((x) => x.sittingId === sittingId && x.learnerId === l.id);
    if (existing) return existing.id;
    const st = s.sittings.find((x) => x.id === sittingId);
    const access = st ? sittingAccess(st, sittingEligible(s, st, l.id)) : "not_eligible";
    if (access !== "open") fail("LBRE1", "Can't start now", access);
    const now = Date.now();
    const deadline = Math.min(
      now + sittingMinutes(s, st!, l.id) * 60_000,
      Date.parse(st!.closesAt),
    );
    const t = {
      id: newId(s, "attempt"),
      sittingId,
      learnerId: l.id,
      startedAt: new Date(now).toISOString(),
      deadlineAt: new Date(deadline).toISOString(),
      submittedAt: null,
      submitReason: null,
      answers: {},
    };
    s.attempts.push(t);
    return t.id;
  });

export const attemptPaper = async (attemptId: string): Promise<ExamPaper> =>
  read((s) => {
    const t = myAttempt(s, attemptId);
    const st = s.sittings.find((x) => x.id === t.sittingId)!;
    const { content } = sittingAssessment(s, st);
    const rules = (content["rules"] ?? {}) as Record<string, unknown>;
    const raw = (content["questions"] ?? []) as {
      id: string;
      type: PaperQuestion["type"];
      prompt: string;
      marks: number;
      body: { options?: { text: string }[] };
    }[];
    const questions: PaperQuestion[] = raw.map((q) => ({
      id: q.id,
      type: q.type,
      prompt: q.prompt,
      marks: q.marks,
      options:
        q.type === "multiple_choice" || q.type === "multiple_select"
          ? (q.body.options ?? [])
              .map((o, index) => ({ index, text: o.text }))
              .sort((a, b) =>
                rules["shuffle_options"] === true
                  ? shuffleKey(`${t.id}${q.id}${a.index + 1}`).localeCompare(
                      shuffleKey(`${t.id}${q.id}${b.index + 1}`),
                    )
                  : a.index - b.index,
              )
          : null,
    }));
    if (rules["shuffle_questions"] === true) {
      questions.sort((a, b) => shuffleKey(t.id + a.id).localeCompare(shuffleKey(t.id + b.id)));
    }
    return {
      attempt: {
        id: t.id,
        sittingId: t.sittingId,
        startedAt: t.startedAt,
        deadlineAt: t.deadlineAt,
        submittedAt: attemptSubmittedAt(t),
        lastSavedAt: t.lastSavedAt ?? null,
        serverNow: new Date().toISOString(),
        title: String(content["title"] ?? ""),
        instructions: String(content["instructions"] ?? ""),
        totalMarks: Number(content["total_marks"] ?? 0),
        allowBack: rules["allow_back"] !== false,
      },
      questions,
      answers: Object.fromEntries(
        Object.entries(t.answers).map(([id, a]) => [id, a.answer as unknown as ExamAnswer]),
      ),
      seqs: Object.fromEntries(Object.entries(t.answers).map(([id, a]) => [id, a.seq ?? 0])),
    };
  });

export const saveAnswers = async (
  attemptId: string,
  answers: Record<string, ExamAnswer>,
  seq: number,
): Promise<{ savedAt: string; taken: string[] }> =>
  change((s) => {
    const t = myAttempt(s, attemptId);
    if (t.submittedAt || Date.now() > Date.parse(t.deadlineAt) + GRACE_MS) {
      fail("LBRE2", "No more changes");
    }
    if (!Number.isFinite(seq) || seq < 0) fail("LBRE3", "Bad answers");
    const st = s.sittings.find((x) => x.id === t.sittingId)!;
    const known = new Set(
      ((sittingAssessment(s, st).content["questions"] ?? []) as { id: string }[]).map((q) => q.id),
    );
    const at = new Date().toISOString();
    const taken: string[] = [];
    for (const [id, answer] of Object.entries(answers)) {
      if (!known.has(id)) fail("LBRE3", "Bad answer", id);
      const old = t.answers[id];
      if (old && (old.seq ?? 0) > seq) continue;
      t.answers[id] = { answer: answer as unknown as Record<string, unknown>, savedAt: at, seq };
      taken.push(id);
    }
    t.lastSavedAt = at;
    return { savedAt: at, taken };
  });

export const submitAttempt = async (attemptId: string): Promise<string> =>
  change((s) => {
    const t = myAttempt(s, attemptId);
    if (t.submittedAt) return t.submittedAt;
    const now = Date.now();
    const deadline = Date.parse(t.deadlineAt);
    t.submittedAt = new Date(now > deadline + GRACE_MS ? deadline : now).toISOString();
    t.submitReason = now > deadline ? "time_up" : "learner";
    autoMarkAttempt(s, t);
    return t.submittedAt;
  });

// ---------------------------------------------------------------------------
// Autosave and recovery (P8-05)

/** Handed in, or past the deadline and grace period (counts at the deadline). */
function attemptSubmittedAt(t: DemoState["attempts"][number]): string | null {
  if (t.submittedAt) return t.submittedAt;
  return Date.now() > Date.parse(t.deadlineAt) + GRACE_MS ? t.deadlineAt : null;
}

// ---------------------------------------------------------------------------
// Live lesson sessions (P6-02)

/** my_hosting_membership(): the caller's active assignment to this class and subject. */
function hostingMembership(s: DemoState, userId: string, classId: string, subjectCode: string) {
  const m = s.memberships.find((x) => x.userId === userId && x.status === "active");
  const assignment = s.teaching.find((a) => {
    const member = s.memberships.find((x) => x.id === a.membershipId);
    return (
      a.classId === classId &&
      a.subjectCode === subjectCode &&
      member?.userId === userId &&
      member.status === "active" &&
      isCurrentTeaching(a)
    );
  });
  return assignment && m ? assignment.membershipId : null;
}

/** Lesson times: not in the past, 10 minutes to 4 hours, no clash with the same teacher's other lessons. */
function checkLessonTimes(
  s: DemoState,
  hostMembershipId: string,
  lessonId: string | null,
  form: LiveLessonForm,
) {
  const errors = validateLiveLesson(form);
  if (errors.time) fail("LBRL1", "Invalid time", "time");
  if (errors.minutes) fail("LBRL1", "Invalid length", "minutes");
  const start = lessonStart(form)!;
  const end = new Date(new Date(start).getTime() + Number(form.minutes) * 60_000).toISOString();
  const teacher = s.memberships.find((m) => m.id === hostMembershipId)?.userId;
  const clash = s.liveLessons.some((x) => {
    if (x.id === lessonId || (x.status !== "scheduled" && x.status !== "live")) return false;
    return (
      s.memberships.find((m) => m.id === x.hostMembershipId)?.userId === teacher &&
      overlaps(x.startsAt, x.endsAt, start, end)
    );
  });
  if (clash) fail("LBRL2", "The teacher already hosts a lesson then");
  return { start, end };
}

function manageableLesson(s: DemoState, lessonId: string) {
  const lesson = s.liveLessons.find((x) => x.id === lessonId) ?? notFound();
  const u = me(s);
  if (isPlatformAdmin(u) || schoolRoleOf(s, u, lesson.institutionId) === "school_admin") {
    return {
      lesson,
      actor: { u, actorRole: isPlatformAdmin(u) ? "platform_admin" : "school_admin" },
    };
  }
  const host = s.memberships.find((m) => m.id === lesson.hostMembershipId);
  if (isActive(u) && host?.userId === u.id && host.status === "active")
    return { lesson, actor: { u, actorRole: "teacher" } };
  return notFound();
}

/** The class's learners (with logins) and parents, except the actor. */
function notifyLiveLesson(s: DemoState, lesson: DemoLiveLesson, title: string, body: string) {
  const learnerIds = s.classMemberships
    .filter((cm) => cm.classId === lesson.classId && cm.endedOn === null)
    .map((cm) => cm.learnerId);
  const people = new Set<string>();
  for (const l of s.learners) if (learnerIds.includes(l.id) && l.userId) people.add(l.userId);
  for (const lg of s.learnerGuardians.filter((x) => learnerIds.includes(x.learnerId))) {
    const g = s.guardians.find((x) => x.id === lg.guardianId);
    if (g?.userId && g.status === "active" && g.institutionId === lesson.institutionId)
      people.add(g.userId);
  }
  people.delete(demoUserId() ?? "");
  for (const userId of people) {
    notifyDemo(s, userId, "learning", title, body, {
      entityType: "live_lesson",
      entityId: lesson.id,
      institutionId: lesson.institutionId,
      audienceRoles: ["learner", "parent"],
    });
  }
}

export const listMyLiveLessons = async (from: string, to: string): Promise<LiveLesson[]> =>
  read((s) => {
    const u = me(s);
    if (!isActive(u)) notAllowed();
    if (to < from || new Date(to).getTime() - new Date(from).getTime() > 90 * 86_400_000)
      fail("LBRL1", "Choose up to 90 days", "range");
    const myLearners = s.learners.filter((l) => l.userId === u.id).map((l) => l.id);
    const myChildren = s.guardians
      .filter((g) => g.userId === u.id && g.status === "active")
      .flatMap((g) =>
        s.learnerGuardians.filter((lg) => lg.guardianId === g.id).map((lg) => lg.learnerId),
      );
    const inClass = (classId: string, ids: string[]) =>
      s.classMemberships.some(
        (cm) => cm.classId === classId && cm.endedOn === null && ids.includes(cm.learnerId),
      );
    const out: LiveLesson[] = [];
    const now = new Date().toISOString();
    for (const x of s.liveLessons) {
      if (!(x.startsAt < to && x.endsAt > from)) continue;
      const host = s.memberships.find((m) => m.id === x.hostMembershipId);
      const school = s.schools.find((k) => k.id === x.institutionId);
      const c = s.classes.find((k) => k.id === x.classId);
      if (!school || school.status !== "active" || !c) continue;
      let relation: LiveLessonRelation | null = null;
      let learnerName: string | null = null;
      if (host?.userId === u.id) relation = "teaching";
      else if (inClass(x.classId, myLearners)) relation = "learning";
      else if (inClass(x.classId, myChildren)) {
        relation = "child";
        const childId = s.classMemberships.find(
          (cm) =>
            cm.classId === x.classId && cm.endedOn === null && myChildren.includes(cm.learnerId),
        )?.learnerId;
        learnerName = childId ? learnerFullName(s, childId) : null;
      }
      if (!relation) continue;
      out.push({
        id: x.id,
        institutionName: school.name,
        classId: c.id,
        className: c.name,
        subjectCode: x.subjectCode,
        subjectName: demoSubjectName(s, x.subjectCode),
        teacherName: nameOf(s, host?.userId ?? ""),
        title: x.title,
        description: x.description,
        startsAt: x.startsAt,
        endsAt: x.endsAt,
        mode: x.mode,
        status: x.status === "scheduled" && x.endsAt < now ? "ended" : x.status,
        cancelledReason: x.cancelledReason,
        roomName: `lesson-${x.id}`,
        timezone: DEFAULT_TIMEZONE,
        relation,
        learnerName,
      });
    }
    return out.sort(
      (a, b) => a.startsAt.localeCompare(b.startsAt) || a.className.localeCompare(b.className),
    );
  });

export const scheduleLiveLesson = async (form: LiveLessonForm): Promise<string> =>
  change((s) => {
    const u = me(s);
    const c = s.classes.find((k) => k.id === form.classId) ?? notFound();
    const host = isActive(u) ? hostingMembership(s, u.id, c.id, form.subjectCode) : null;
    if (!host) fail("LBRL3", "You aren't assigned to teach this");
    const errors = validateLiveLesson(form);
    const first = (["title", "description", "mode"] as const).find((f) => errors[f]);
    if (first) fail("LBRL1", "Invalid lesson", first);
    const { start, end } = checkLessonTimes(s, host!, null, form);
    const id = newId(s, "live-lesson");
    const lesson: DemoLiveLesson = {
      id,
      institutionId: c.institutionId,
      classId: c.id,
      subjectCode: form.subjectCode,
      hostMembershipId: host!,
      title: form.title.trim(),
      description: form.description.trim() || null,
      startsAt: start,
      endsAt: end,
      mode: form.mode,
      status: "scheduled",
      cancelledReason: null,
    };
    s.liveLessons.push(lesson);
    notifyLiveLesson(
      s,
      lesson,
      `Live lesson scheduled: ${lesson.title}`,
      `${c.name} has a live online lesson. Open Live lessons to see the time.`,
    );
    log(
      s,
      { u, actorRole: "teacher" },
      {
        action: "live_lesson.schedule",
        entityType: "live_lesson",
        entityId: id,
        targetEmail: null,
        before: null,
        after: {
          class_id: c.id,
          subject: form.subjectCode,
          starts_at: start,
          minutes: Number(form.minutes),
          mode: form.mode,
        },
        reason: null,
        institutionId: c.institutionId,
      },
    );
    return id;
  });

export const updateLiveLesson = async (lessonId: string, form: LiveLessonForm): Promise<void> =>
  change((s) => {
    const { lesson, actor } = manageableLesson(s, lessonId);
    if (lesson.status !== "scheduled") fail("LBRL4", "That lesson can't be changed");
    const errors = validateLiveLesson(form);
    const first = (["title", "description", "mode"] as const).find((f) => errors[f]);
    if (first) fail("LBRL1", "Invalid lesson", first);
    const { start, end } = checkLessonTimes(s, lesson.hostMembershipId, lessonId, form);
    const moved = lesson.startsAt !== start;
    const before = { title: lesson.title, starts_at: lesson.startsAt, mode: lesson.mode };
    Object.assign(lesson, {
      title: form.title.trim(),
      description: form.description.trim() || null,
      startsAt: start,
      endsAt: end,
      mode: form.mode,
    });
    if (moved)
      notifyLiveLesson(
        s,
        lesson,
        `Live lesson moved: ${lesson.title}`,
        "The time changed. Open Live lessons to see the new time.",
      );
    log(s, actor, {
      action: "live_lesson.update",
      entityType: "live_lesson",
      entityId: lessonId,
      targetEmail: null,
      before,
      after: {
        title: lesson.title,
        starts_at: start,
        minutes: Number(form.minutes),
        mode: form.mode,
      },
      reason: null,
      institutionId: lesson.institutionId,
    });
  });

export const cancelLiveLesson = async (lessonId: string, reason: string): Promise<void> =>
  change((s) => {
    const { lesson, actor } = manageableLesson(s, lessonId);
    if (lesson.status !== "scheduled" && lesson.status !== "live")
      fail("LBRL4", "That lesson can't be changed");
    needReason(reason);
    lesson.status = "cancelled";
    lesson.cancelledReason = reason.trim();
    notifyLiveLesson(s, lesson, `Live lesson cancelled: ${lesson.title}`, reason.trim());
    log(s, actor, {
      action: "live_lesson.cancel",
      entityType: "live_lesson",
      entityId: lessonId,
      targetEmail: null,
      before: null,
      after: null,
      reason: reason.trim(),
      institutionId: lesson.institutionId,
    });
  });

// ---------------------------------------------------------------------------
// Joining live lessons and the waiting room (P6-03)

const liveLessonById = (s: DemoState, lessonId: string) =>
  s.liveLessons.find((x) => x.id === lessonId) ?? notFound();

function hostsLesson(s: DemoState, userId: string, lesson: DemoLiveLesson): boolean {
  return hostingMembership(s, userId, lesson.classId, lesson.subjectCode) !== null;
}

const participantOf = (s: DemoState, lessonId: string, userId: string) =>
  s.liveParticipants.find((p) => p.lessonId === lessonId && p.userId === userId);

function stateOf(lesson: DemoLiveLesson, p: DemoLiveParticipant): JoinState {
  return {
    status: p.status,
    role: p.role,
    waitingRoom: true,
    late:
      new Date(p.requestedAt).getTime() >
      new Date(lesson.startsAt).getTime() + LATE_AFTER_MINUTES * 60_000,
  };
}

export const joinLiveLesson = async (lessonId: string): Promise<JoinState> =>
  change((s) => {
    const u = me(s);
    if (!isActive(u)) notAllowed();
    const lesson = liveLessonById(s, lessonId);
    let role: "host" | "learner";
    let learnerId: string | null = null;
    if (hostsLesson(s, u.id, lesson)) role = "host";
    else {
      const l = s.learners.find(
        (x) =>
          x.userId === u.id &&
          s.classMemberships.some(
            (cm) => cm.learnerId === x.id && cm.classId === lesson.classId && cm.endedOn === null,
          ),
      );
      if (!l) fail("LBRJ2", "Not in this class", "not_in_class");
      learnerId = l!.id;
      role = "learner";
    }
    const existing = participantOf(s, lessonId, u.id);
    if (existing?.status === "removed") fail("LBRJ3", "Removed from this lesson");
    const win = joinWindow(lesson);
    if (win !== "open") fail("LBRJ1", "Lesson not open", win === "closed" ? "closed" : win);
    if (role === "learner") {
      const access = accessOf(s, learnerId!);
      const plans = s.subscriptions
        .filter((x) => x.learnerId === learnerId && x.status === "active")
        .map((x) => s.plans.find((p) => p.id === x.planId));
      const denial = learnerJoinDenial({
        inClass: true,
        accessOn: access.scope === "full",
        planHasLiveLessons: plans.some((p) => p?.features.live_lessons === true),
      });
      if (denial) fail("LBRJ2", "Not allowed to join", denial);
    }
    const now = new Date().toISOString();
    const admitNow = role === "host";
    let p = existing;
    if (p) {
      p.joinCount += 1;
      if (p.status !== "admitted" && !(p.status === "left" && p.admittedAt))
        p.status = admitNow ? "admitted" : "waiting";
      else p.status = "admitted";
      if (p.status === "admitted" && !p.admittedAt) p.admittedAt = now;
    } else {
      p = {
        lessonId,
        userId: u.id,
        learnerId,
        role,
        status: admitNow ? "admitted" : "waiting",
        requestedAt: now,
        admittedAt: admitNow ? now : null,
        joinCount: 1,
      };
      s.liveParticipants.push(p);
    }
    if (role === "host" && lesson.status === "scheduled") lesson.status = "live";
    return stateOf(lesson, p);
  });

export const getLiveJoinStatus = async (lessonId: string): Promise<JoinState | null> =>
  read((s) => {
    const u = me(s);
    const lesson = liveLessonById(s, lessonId);
    const p = participantOf(s, lessonId, u.id);
    if (!p || !isActive(u) || (lesson.status !== "scheduled" && lesson.status !== "live"))
      return null;
    if (p.role === "host" && !hostsLesson(s, u.id, lesson)) return null;
    return stateOf(lesson, p);
  });

export const leaveLiveLesson = async (lessonId: string): Promise<void> =>
  change((s) => {
    const u = me(s);
    const p = participantOf(s, lessonId, u.id);
    if (p && (p.status === "admitted" || p.status === "waiting")) {
      p.status = "left";
      p.leftAt = new Date().toISOString();
    }
  });

function requireHost(s: DemoState, lessonId: string) {
  const u = me(s);
  const lesson = liveLessonById(s, lessonId);
  if (!isActive(u) || !hostsLesson(s, u.id, lesson)) notFound();
  return { u, lesson };
}

export const liveLessonRoster = async (lessonId: string): Promise<RosterEntry[]> =>
  read((s) => {
    const { lesson } = requireHost(s, lessonId);
    return s.liveParticipants
      .filter((p) => p.lessonId === lessonId && p.status !== "left")
      .map((p) => ({
        userId: p.userId,
        name: p.learnerId ? learnerFullName(s, p.learnerId) : nameOf(s, p.userId),
        role: p.role,
        status: p.status,
        requestedAt: p.requestedAt,
        late:
          new Date(p.requestedAt).getTime() >
          new Date(lesson.startsAt).getTime() + LATE_AFTER_MINUTES * 60_000,
        canSpeak: p.role === "host" || p.canSpeak === true,
        muted: Boolean(p.mutedAt),
        handRaisedAt: p.handRaisedAt ?? null,
        queuePosition: null as number | null,
      }))
      .map((e, _i, all) => ({
        ...e,
        queuePosition: e.handRaisedAt
          ? all.filter((x) => x.handRaisedAt && x.handRaisedAt <= e.handRaisedAt!).length
          : null,
      }))
      .sort(
        (a, b) =>
          Number(b.status === "waiting") - Number(a.status === "waiting") ||
          a.requestedAt.localeCompare(b.requestedAt),
      );
  });

export const admitToLiveLesson = async (lessonId: string, userId: string | null): Promise<number> =>
  change((s) => {
    const { u } = requireHost(s, lessonId);
    let count = 0;
    for (const p of s.liveParticipants) {
      if (p.lessonId !== lessonId || p.status !== "waiting" || (userId && p.userId !== userId))
        continue;
      p.status = "admitted";
      p.admittedAt = new Date().toISOString();
      count += 1;
    }
    void u;
    return count;
  });

export const removeFromLiveLesson = async (
  lessonId: string,
  userId: string,
  reason: string,
): Promise<void> =>
  change((s) => {
    const { u, lesson } = requireHost(s, lessonId);
    if (userId === u.id) notFound();
    needReason(reason);
    const p = s.liveParticipants.find(
      (x) =>
        x.lessonId === lessonId &&
        x.userId === userId &&
        x.role === "learner" &&
        x.status !== "removed",
    );
    if (!p) notFound();
    p!.status = "removed";
    p!.leftAt = new Date().toISOString();
    log(
      s,
      { u, actorRole: "teacher" },
      {
        action: "live_lesson.remove",
        entityType: "live_lesson",
        entityId: lessonId,
        targetEmail: null,
        before: null,
        after: { user_id: userId },
        reason: reason.trim(),
        institutionId: lesson.institutionId,
      },
    );
  });

export const endLiveLesson = async (lessonId: string): Promise<void> =>
  change((s) => {
    const { lesson } = requireHost(s, lessonId);
    if (lesson.status === "scheduled" || lesson.status === "live") lesson.status = "ended";
    for (const p of s.liveParticipants) {
      if (p.lessonId === lessonId && (p.status === "admitted" || p.status === "waiting")) {
        p.status = "left";
        p.leftAt = new Date().toISOString();
      }
    }
  });

/** Demo mode: no real room exists, so the access is a simulation. */
export const liveLessonRoomAccess = async (lessonId: string): Promise<LessonRoomAccess> =>
  read((s) => {
    const u = me(s);
    const p = participantOf(s, lessonId, u.id);
    if (p?.status !== "admitted") fail("LBRJ2", "You haven't been let in");
    return {
      url: "demo://livekit",
      room: `lesson-${lessonId}`,
      token: "demo-token",
      expiresAt: new Date(Date.now() + 3 * 3_600_000).toISOString(),
      simulated: true,
    };
  });

// ---------------------------------------------------------------------------
// Automatic marking (P8-06)

type DemoAttemptRow = DemoState["attempts"][number];

function attemptQuestions(s: DemoState, t: DemoAttemptRow) {
  const st = s.sittings.find((x) => x.id === t.sittingId)!;
  return (sittingAssessment(s, st).content["questions"] ?? []) as {
    id: string;
    type: PaperQuestion["type"];
    prompt: string;
    marks: number;
    body: QuestionBody;
  }[];
}

/** Marks (or re-marks) a handed-in attempt; teacher marks stay. */
function autoMarkAttempt(s: DemoState, t: DemoAttemptRow) {
  if (!t.submittedAt) return;
  const marks = { ...(t.marks ?? {}) };
  for (const q of attemptQuestions(s, t)) {
    const m = autoMark(q.type, q.body, q.marks, t.answers[q.id]?.answer as unknown as ExamAnswer);
    const old = marks[q.id];
    marks[q.id] = {
      maxMarks: q.marks,
      autoMarks: m.marks,
      needsReview: m.review && (old?.manualMarks ?? null) === null,
      manualMarks: old?.manualMarks ?? null,
      feedback: old?.feedback ?? null,
      markedBy: old?.markedBy ?? null,
      markedAt: old?.markedAt ?? null,
    };
  }
  t.marks = marks;
}

function canMarkSitting(s: DemoState, u: DemoUser, st: DemoSittingRow) {
  const a = s.assessments.find((x) => x.id === st.assessmentId);
  if (!a) return false;
  return (
    schoolRoleOf(s, u, a.institutionId) === "school_admin" ||
    teachesClassSubject(s, u.id, st.classId, a.subjectCode)
  );
}

const attemptScore = (t: DemoAttemptRow) => {
  const rows = Object.values(t.marks ?? {});
  if (rows.length === 0) return null;
  return rows.reduce((n, m) => n + (m.manualMarks ?? m.autoMarks ?? 0), 0);
};

const attemptToReview = (t: DemoAttemptRow) =>
  Object.values(t.marks ?? {}).filter(
    (m) => m.manualMarks === null && (m.needsReview || m.autoMarks === null),
  ).length;

export const sittingResults = async (sittingId: string): Promise<SittingResult[]> =>
  change((s) => {
    const st = s.sittings.find((x) => x.id === sittingId);
    if (!st || !canMarkSitting(s, me(s), st)) return notFound();
    const now = Date.now();
    for (const t of s.attempts.filter((x) => x.sittingId === sittingId)) {
      if (!t.submittedAt && now > Date.parse(t.deadlineAt) + GRACE_MS) {
        t.submittedAt = t.deadlineAt;
        t.submitReason = "time_up";
      }
      if (t.submittedAt && !t.marks) autoMarkAttempt(s, t);
    }
    const total = Number(sittingAssessment(s, st).content["total_marks"] ?? 0);
    return s.classMemberships
      .filter((m) => m.classId === st.classId)
      .map((m) => m.learnerId)
      .filter((id, i, all) => all.indexOf(id) === i)
      .map((learnerId) => ({
        learnerId,
        t: s.attempts.find((x) => x.sittingId === sittingId && x.learnerId === learnerId),
      }))
      .filter(({ learnerId, t }) => t || sittingEligible(s, st, learnerId))
      .map(({ learnerId, t }) => {
        const l = s.learners.find((x) => x.id === learnerId)!;
        return {
          learnerId,
          name: `${l.preferredName || l.firstName} ${l.lastName}`,
          attemptId: t?.id ?? null,
          startedAt: t?.startedAt ?? null,
          submittedAt: t?.submittedAt ?? null,
          submitReason: t?.submitReason ?? null,
          totalMarks: total,
          score: t ? attemptScore(t) : null,
          toReview: t ? attemptToReview(t) : 0,
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  });

// ---------------------------------------------------------------------------
// Manual marking and moderation (P8-07)

function markableAttempt(s: DemoState, attemptId: string) {
  const t = s.attempts.find((x) => x.id === attemptId);
  const st = t && s.sittings.find((x) => x.id === t.sittingId);
  if (!t || !st || !t.submittedAt || !canMarkSitting(s, me(s), st)) return notFound();
  if (!t.marks) autoMarkAttempt(s, t);
  return { t, st };
}

export const attemptMarking = async (attemptId: string): Promise<AttemptMarking> =>
  change((s) => {
    const { t, st } = markableAttempt(s, attemptId);
    const l = s.learners.find((x) => x.id === t.learnerId);
    return {
      attemptId: t.id,
      learnerName: l ? `${l.preferredName || l.firstName} ${l.lastName}` : "",
      submittedAt: t.submittedAt!,
      submitReason: t.submitReason,
      feedback: t.feedback ?? null,
      released: Boolean(st.resultsReleasedAt),
      questions: attemptQuestions(s, t).map((q, i) => {
        const m = t.marks?.[q.id];
        return {
          id: q.id,
          number: i + 1,
          type: q.type,
          prompt: q.prompt,
          marks: q.marks,
          body: q.body,
          answer: (t.answers[q.id]?.answer as unknown as ExamAnswer | undefined) ?? null,
          autoMarks: m?.autoMarks ?? null,
          manualMarks: m?.manualMarks ?? null,
          needsReview: m?.needsReview ?? false,
          feedback: m?.feedback ?? null,
        };
      }),
      changes: [...(t.markChanges ?? [])].reverse(),
    };
  });

export const setExamMark = async (
  attemptId: string,
  questionId: string,
  marks: number | null,
  feedback: string,
  reason: string,
): Promise<boolean> =>
  change((s) => {
    const { t, st } = markableAttempt(s, attemptId);
    const m = t.marks?.[questionId];
    if (!m) return notFound();
    if (
      marks !== null &&
      (marks < 0 || marks > m.maxMarks || marks * 2 !== Math.floor(marks * 2))
    ) {
      fail("LBRM1", "Invalid marks", "marks");
    }
    if (feedback.length > 2000) fail("LBRM1", "Too long", "feedback");
    const released = Boolean(st.resultsReleasedAt);
    const before = m.manualMarks ?? m.autoMarks;
    const after = marks ?? m.autoMarks;
    if (released && before !== after && reason.trim().length < 3) fail("LBRM2", "Give a reason");
    const u = me(s);
    const at = new Date().toISOString();
    m.manualMarks = marks;
    m.feedback = feedback.trim() || null;
    if (marks !== null) m.needsReview = false;
    m.markedBy = u.id;
    m.markedAt = at;
    if (before !== after) {
      t.markChanges = [
        ...(t.markChanges ?? []),
        {
          questionId,
          before,
          after,
          reason: reason.trim() || null,
          moderation: released,
          at,
          by: u.fullName,
        },
      ];
    }
    return true;
  });

export const setAttemptFeedback = async (attemptId: string, feedback: string): Promise<boolean> =>
  change((s) => {
    const { t } = markableAttempt(s, attemptId);
    if (feedback.length > 4000) fail("LBRM1", "Too long", "feedback");
    t.feedback = feedback.trim() || null;
    return true;
  });

export const sittingReleasedAt = async (sittingId: string): Promise<string | null> =>
  read((s) => {
    const st = s.sittings.find((x) => x.id === sittingId);
    if (!st || !canMarkSitting(s, me(s), st)) return notFound();
    return st.resultsReleasedAt ?? null;
  });

export const setSittingRelease = async (sittingId: string, release: boolean): Promise<boolean> =>
  change((s) => {
    const st = s.sittings.find((x) => x.id === sittingId);
    if (!st || !canMarkSitting(s, me(s), st)) return notFound();
    if (Boolean(st.resultsReleasedAt) === release) return false;
    if (release) {
      const waiting = s.attempts
        .filter((t) => t.sittingId === sittingId && t.submittedAt)
        .reduce((n, t) => {
          if (!t.marks) autoMarkAttempt(s, t);
          return n + attemptToReview(t);
        }, 0);
      if (waiting > 0) fail("LBRM3", "Answers still need marking", String(waiting));
    }
    st.resultsReleasedAt = release ? new Date().toISOString() : null;
    return true;
  });

// ---------------------------------------------------------------------------
// Results and reports (P8-08)

function attemptResultVisible(s: DemoState, t: DemoAttemptRow) {
  if (!t.submittedAt) return false;
  const st = s.sittings.find((x) => x.id === t.sittingId);
  if (!st) return false;
  if (st.resultsReleasedAt) return true;
  const rules = (sittingAssessment(s, st).content["rules"] ?? {}) as Record<string, unknown>;
  return rules["release"] === "on_submit" && Boolean(t.marks) && attemptToReview(t) === 0;
}

function isLinkedParentOf(s: DemoState, u: DemoUser, learnerId: string) {
  return (
    isActive(u) &&
    s.guardians.some(
      (g) =>
        g.userId === u.id &&
        g.status === "active" &&
        s.learnerGuardians.some((lg) => lg.guardianId === g.id && lg.learnerId === learnerId),
    )
  );
}

export const learnerExamResults = async (learnerId: string | null): Promise<ExamResults> =>
  change((s) => {
    const u = me(s);
    const own = myLearnerRow(s);
    const id = learnerId ?? own?.id ?? null;
    if (!id || !(id === own?.id || isLinkedParentOf(s, u, id))) return notFound();
    const l = s.learners.find((x) => x.id === id)!;
    const results = s.attempts
      .filter((t) => t.learnerId === id && t.submittedAt)
      .map((t) => {
        if (!t.marks) autoMarkAttempt(s, t);
        const st = s.sittings.find((x) => x.id === t.sittingId)!;
        const { a, content } = sittingAssessment(s, st);
        const total = Number(content["total_marks"] ?? 0);
        const visible = attemptResultVisible(s, t);
        const score = visible ? attemptScore(t) : null;
        const percent = visible ? percentOf(score, total) : null;
        return {
          attemptId: t.id,
          title: String(content["title"] ?? a.title),
          kind: (content["kind"] as ExamResults["results"][number]["kind"]) ?? a.kind,
          subjectName: subjectNameAt(s, a.institutionId, a.subjectCode),
          submittedAt: t.submittedAt!,
          totalMarks: total,
          visible,
          releasedAt: visible ? (st.resultsReleasedAt ?? t.submittedAt) : null,
          score,
          percent,
          level: visible ? achievementLevel(percent) : null,
          feedback: visible ? (t.feedback ?? null) : null,
          questions: visible
            ? attemptQuestions(s, t).map((q, i) => {
                const m = t.marks?.[q.id];
                return {
                  number: i + 1,
                  type: q.type,
                  prompt: q.prompt,
                  marks: q.marks,
                  body: q.body,
                  answer: (t.answers[q.id]?.answer as unknown as ExamAnswer | undefined) ?? null,
                  awarded: m ? (m.manualMarks ?? m.autoMarks) : null,
                  feedback: m?.feedback ?? null,
                };
              })
            : null,
        };
      })
      .sort((x, y) => y.submittedAt.localeCompare(x.submittedAt));
    return { learnerName: `${l.preferredName || l.firstName} ${l.lastName}`, results };
  });

// ---------------------------------------------------------------------------
// Exam integrity and supervision (P8-09)

export const logAttemptEvents = async (attemptId: string, events: DeviceEvent[]): Promise<void> =>
  change((s) => {
    const t = myAttempt(s, attemptId);
    const list = t.events ?? [];
    for (const e of events) {
      if (list.length >= 500) break;
      if (!["left_page", "returned", "offline", "online"].includes(e.kind)) continue;
      list.push({ kind: e.kind, at: new Date().toISOString(), clientAt: e.clientAt, detail: null });
    }
    t.events = list;
  });

export const noteAttemptResumed = async (attemptId: string): Promise<void> =>
  change((s) => {
    const t = myAttempt(s, attemptId);
    if (t.submittedAt || Date.now() - Date.parse(t.startedAt) < 20_000) return;
    t.events = [
      ...(t.events ?? []),
      { kind: "resumed", at: new Date().toISOString(), clientAt: null, detail: null },
    ];
  });

/** Stored events plus start and hand-in from the attempt itself. */
function attemptEventList(t: DemoAttemptRow) {
  const list = [...(t.events ?? [])];
  list.push({ kind: "started", at: t.startedAt, clientAt: null, detail: null });
  if (t.submittedAt && !list.some((e) => e.kind === "closed_by_teacher")) {
    list.push({
      kind: t.submitReason === "time_up" ? "time_up" : "submitted",
      at: t.submittedAt,
      clientAt: null,
      detail: null,
    });
  }
  return list.sort((a, b) => a.at.localeCompare(b.at));
}

function supervisedAttempt(s: DemoState, attemptId: string) {
  const t = s.attempts.find((x) => x.id === attemptId);
  const st = t && s.sittings.find((x) => x.id === t.sittingId);
  if (!t || !st || !canMarkSitting(s, me(s), st)) return notFound();
  if (t.submittedAt) fail("LBRI2", "Already handed in");
  return t;
}

export const sittingMonitor = async (sittingId: string): Promise<SittingMonitor> =>
  read((s) => {
    const st = s.sittings.find((x) => x.id === sittingId);
    if (!st || !canMarkSitting(s, me(s), st)) return notFound();
    const questions = (sittingAssessment(s, st).content["questions"] ?? []) as unknown[];
    const ids = [
      ...new Set(
        s.classMemberships.filter((m) => m.classId === st.classId).map((m) => m.learnerId),
      ),
    ];
    return {
      serverNow: new Date().toISOString(),
      questionCount: questions.length,
      learners: ids
        .map((learnerId) => ({
          learnerId,
          t: s.attempts.find((x) => x.sittingId === sittingId && x.learnerId === learnerId),
        }))
        .filter(({ learnerId, t }) => t || sittingEligible(s, st, learnerId))
        .map(({ learnerId, t }) => {
          const l = s.learners.find((x) => x.id === learnerId)!;
          const events = t ? attemptEventList(t) : [];
          return {
            learnerId,
            name: `${l.preferredName || l.firstName} ${l.lastName}`,
            attemptId: t?.id ?? null,
            startedAt: t?.startedAt ?? null,
            deadlineAt: t?.deadlineAt ?? null,
            submittedAt: t?.submittedAt ?? null,
            lastSavedAt: t?.lastSavedAt ?? null,
            answered: t ? Object.keys(t.answers).length : 0,
            leftPage: events.filter((e) => e.kind === "left_page").length,
            offline: events.filter((e) => e.kind === "offline").length,
            events: events.map((e) => ({ ...e, kind: e.kind as AttemptEventKind })),
          };
        })
        .sort((a, b) => a.name.localeCompare(b.name)),
    };
  });

export const extendAttempt = async (
  attemptId: string,
  minutes: number,
  reason: string,
): Promise<string> =>
  change((s) => {
    const t = supervisedAttempt(s, attemptId);
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 240) {
      fail("LBRI1", "Invalid minutes", "minutes");
    }
    if (reason.trim().length < 3) fail("LBRI1", "Give a reason", "reason");
    const deadline = new Date(
      Math.max(Date.parse(t.deadlineAt), Date.now()) + minutes * 60_000,
    ).toISOString();
    t.deadlineAt = deadline;
    t.events = [
      ...(t.events ?? []),
      {
        kind: "extended",
        at: new Date().toISOString(),
        clientAt: null,
        detail: { minutes, reason: reason.trim(), deadline },
      },
    ];
    return deadline;
  });

export const closeAttemptByTeacher = async (attemptId: string, reason: string): Promise<string> =>
  change((s) => {
    const t = supervisedAttempt(s, attemptId);
    if (reason.trim().length < 3) fail("LBRI1", "Give a reason", "reason");
    const at = new Date().toISOString();
    t.submittedAt = at;
    t.submitReason = "learner";
    t.events = [
      ...(t.events ?? []),
      { kind: "closed_by_teacher", at, clientAt: null, detail: { reason: reason.trim() } },
    ];
    autoMarkAttempt(s, t);
    return at;
  });

// ---------------------------------------------------------------------------
// Payments (P9-03..P9-06): demo payments succeed at once and are kept for this tab.

const demoPayments: PaymentRecord[] = [];

export const payDemoSubscription = async (subscriptionId: string): Promise<void> =>
  change((s) => {
    const sub = s.subscriptions.find((x) => x.id === subscriptionId) ?? notFound();
    const u = manageableLearner(s, sub.learnerId);
    if (!["pending_payment", "active", "expired"].includes(sub.status)) {
      fail("LBRP5", "This subscription can't be paid for now");
    }
    const plan = s.plans.find((p) => p.id === sub.planId) ?? notFound();
    if (plan.priceCents < 500) fail("LBRP5", "This plan has no payment");
    const now = new Date();
    const renewing =
      sub.status === "active" &&
      sub.periodEnd !== null &&
      Date.parse(sub.periodEnd) > now.getTime();
    const start = renewing ? new Date(sub.periodEnd!) : now;
    const end = nextPeriodEnd(plan.interval, plan.durationDays, start);
    const from = sub.status;
    sub.status = "active";
    if (!renewing) sub.periodStart = start.toISOString();
    sub.periodEnd = end.toISOString();
    logSubscriptionEvent(s, sub, "payment_verified", from);
    const learner = s.learners.find((l) => l.id === sub.learnerId)!;
    demoPayments.unshift({
      id: newId(s, "payment"),
      subscriptionId: sub.id,
      learnerId: sub.learnerId,
      learnerName: `${learner.preferredName ?? learner.firstName} ${learner.lastName}`,
      itemName: `${plan.name} for ${learner.preferredName ?? learner.firstName}`,
      amountCents: plan.priceCents,
      status: "complete",
      receiptNumber: `LB-${now.getFullYear()}-DEMO${String(demoPayments.length + 1).padStart(2, "0")}`,
      periodStart: start.toISOString(),
      periodEnd: end.toISOString(),
      createdAt: now.toISOString(),
      completedAt: now.toISOString(),
    });
    void u;
  });

export const listMyPayments = async (): Promise<PaymentRecord[]> =>
  read((s) => {
    const u = me(s);
    return demoPayments.filter((p) => canManageSubscription(s, u, p.learnerId));
  });

export const listReconciliation = async (): Promise<ReconciliationRow[]> =>
  read((s) => {
    requirePlatform(s);
    return demoPayments.map((p) => ({
      id: p.id,
      createdAt: p.createdAt,
      status: p.status,
      amountCents: p.amountCents,
      feeCents: null,
      providerPaymentId: null,
      receiptNumber: p.receiptNumber,
      itemName: p.itemName,
      notices: 0,
      lastOutcome: "demo",
    }));
  });

// ---------------------------------------------------------------------------
// Moderating a live lesson (P6-06)

export const moderateLiveLesson = async (
  lessonId: string,
  userId: string | null,
  action: ModerationAction,
  reason: string,
): Promise<{ people: number; applied: boolean }> =>
  change((s) => {
    const { u, lesson } = requireHost(s, lessonId);
    if ((action === "mute_all") !== (userId === null) || userId === u.id)
      fail("LBRJ4", "That action needs a learner");
    if (action === "remove") needReason(reason);
    const now = new Date().toISOString();
    let targets: DemoLiveParticipant[];
    if (action === "mute_all") {
      targets = s.liveParticipants.filter(
        (p) => p.lessonId === lessonId && p.role === "learner" && p.status === "admitted",
      );
      for (const p of targets) p.mutedAt = now;
    } else {
      const p = s.liveParticipants.find(
        (x) =>
          x.lessonId === lessonId &&
          x.userId === userId &&
          x.role === "learner" &&
          (x.status === "admitted" || x.status === "waiting"),
      );
      if (!p) fail("LBRJ4", "No such learner in this lesson");
      if (action !== "remove" && p!.status !== "admitted")
        fail("LBRJ4", "That learner isn't in the room yet");
      if (action === "allow_speaking") {
        p!.canSpeak = true;
        p!.mutedAt = null;
        p!.handRaisedAt = null;
      } else if (action === "revoke_speaking") {
        p!.canSpeak = false;
        p!.mutedAt = now;
      } else if (action === "mute") p!.mutedAt = now;
      else {
        p!.status = "removed";
        p!.handRaisedAt = null;
        p!.leftAt = new Date().toISOString();
      }
      targets = [p!];
    }
    log(
      s,
      { u, actorRole: "teacher" },
      {
        action: `live_lesson.${action}`,
        entityType: "live_lesson",
        entityId: lessonId,
        targetEmail: null,
        before: null,
        after: { user_id: userId },
        reason: reason.trim() || null,
        institutionId: lesson.institutionId,
      },
    );
    return { people: targets.length, applied: false };
  });

// ---------------------------------------------------------------------------
// Raise hand and the speaking queue (P6-07)

export const raiseLiveHand = async (lessonId: string): Promise<void> =>
  change((s) => {
    const u = me(s);
    const lesson = liveLessonById(s, lessonId);
    const p = participantOf(s, lessonId, u.id);
    if (
      !p ||
      p.role !== "learner" ||
      p.status !== "admitted" ||
      p.canSpeak ||
      (lesson.status !== "scheduled" && lesson.status !== "live")
    ) {
      fail("LBRJ4", "You can't raise your hand now");
    }
    p!.handRaisedAt ??= new Date().toISOString();
  });

export const lowerLiveHand = async (lessonId: string): Promise<void> =>
  change((s) => {
    const p = participantOf(s, lessonId, me(s).id);
    if (p) p.handRaisedAt = null;
  });

export const declineLiveHand = async (lessonId: string, userId: string): Promise<void> =>
  change((s) => {
    const { u, lesson } = requireHost(s, lessonId);
    const p = s.liveParticipants.find(
      (x) =>
        x.lessonId === lessonId && x.userId === userId && x.role === "learner" && x.handRaisedAt,
    );
    if (!p) fail("LBRJ4", "That hand isn't raised");
    p!.handRaisedAt = null;
    log(
      s,
      { u, actorRole: "teacher" },
      {
        action: "live_lesson.decline_hand",
        entityType: "live_lesson",
        entityId: lessonId,
        targetEmail: null,
        before: null,
        after: { user_id: userId },
        reason: null,
        institutionId: lesson.institutionId,
      },
    );
  });

export const myLiveHand = async (lessonId: string): Promise<HandState> =>
  read((s) => {
    const p = participantOf(s, lessonId, me(s).id);
    const raised = Boolean(p?.handRaisedAt);
    const ahead = s.liveParticipants.filter(
      (x) =>
        x.lessonId === lessonId &&
        x.status === "admitted" &&
        x.handRaisedAt &&
        p?.handRaisedAt &&
        x.handRaisedAt <= p.handRaisedAt,
    ).length;
    return {
      raised,
      queuePosition: raised ? ahead : null,
      canSpeak: p?.role === "host" || p?.canSpeak === true,
    };
  });

// ---------------------------------------------------------------------------
// Chat, questions and answers in live lessons (P6-08)

/** in_live_lesson(): a host, or an admitted learner. */
function requireInLesson(s: DemoState, lessonId: string) {
  const u = me(s);
  const lesson = liveLessonById(s, lessonId);
  const p = participantOf(s, lessonId, u.id);
  const host = hostsLesson(s, u.id, lesson);
  if (!isActive(u) || p?.status !== "admitted" || (p.role === "host" && !host))
    fail("LBRJ2", "You're not in this lesson");
  return { u, lesson, host };
}

export const getLiveChat = async (lessonId: string, afterId: number): Promise<ChatState> =>
  read((s) => {
    const { lesson, host } = requireInLesson(s, lessonId);
    const u = me(s);
    const messages: ChatMessage[] = s.liveChat
      .filter((m) => m.lessonId === lessonId && m.id > afterId)
      .sort((a, b) => a.id - b.id)
      .map((m) => {
        const p = participantOf(s, lessonId, m.userId);
        const hidden = m.hiddenAt !== null;
        return {
          id: m.id,
          senderName: p?.learnerId ? learnerFullName(s, p.learnerId) : nameOf(s, m.userId),
          senderIsHost: p?.role === "host",
          mine: m.userId === u.id,
          kind: m.kind,
          body: hidden && !host ? null : m.body,
          createdAt: m.createdAt,
          hidden,
          answer: hidden ? null : m.answer,
          answeredByName: m.answeredBy ? nameOf(s, m.answeredBy) : null,
          answeredAt: m.answeredAt,
        };
      });
    return { messages, chatEnabled: lesson.chatEnabled !== false };
  });

export const sendLiveChat = async (lessonId: string, kind: ChatKind, body: string): Promise<void> =>
  change((s) => {
    const { u, lesson, host } = requireInLesson(s, lessonId);
    if (lesson.status !== "scheduled" && lesson.status !== "live")
      fail("LBRJ2", "This lesson is over");
    const text = body.trim();
    if (text.length < 1 || text.length > CHAT_MAX) fail("LBRC1", "Invalid message");
    let k = kind;
    if (!host) {
      if (k === "chat" && lesson.chatEnabled === false) fail("LBRC2", "Chat is off");
      if (hasContactDetails(text)) fail("LBRC4", "No contact details or links");
      const since = new Date(Date.now() - 60_000).toISOString();
      if (
        s.liveChat.filter((m) => m.userId === u.id && m.createdAt > since).length >= CHAT_PER_MINUTE
      ) {
        fail("LBRC3", "Too many messages");
      }
    } else if (k === "question") k = "chat";
    s.liveChat.push({
      id: s.liveChat.reduce((max, m) => Math.max(max, m.id), 0) + 1,
      lessonId,
      userId: u.id,
      kind: k,
      body: text,
      createdAt: new Date().toISOString(),
      hiddenAt: null,
      hiddenReason: null,
      answer: null,
      answeredBy: null,
      answeredAt: null,
    });
  });

export const answerLiveQuestion = async (
  lessonId: string,
  messageId: number,
  answer: string,
): Promise<void> =>
  change((s) => {
    const { u } = requireHost(s, lessonId);
    const text = answer.trim();
    if (text.length < 1 || text.length > ANSWER_MAX) fail("LBRC1", "Invalid answer");
    const m = s.liveChat.find(
      (x) => x.id === messageId && x.lessonId === lessonId && x.kind === "question" && !x.hiddenAt,
    );
    if (!m) notFound();
    m!.answer = text;
    m!.answeredBy = u.id;
    m!.answeredAt = new Date().toISOString();
  });

export const hideLiveChat = async (
  lessonId: string,
  messageId: number,
  reason: string,
): Promise<void> =>
  change((s) => {
    const { u, lesson } = requireHost(s, lessonId);
    needReason(reason);
    const m = s.liveChat.find((x) => x.id === messageId && x.lessonId === lessonId && !x.hiddenAt);
    if (!m) notFound();
    m!.hiddenAt = new Date().toISOString();
    m!.hiddenReason = reason.trim();
    log(
      s,
      { u, actorRole: "teacher" },
      {
        action: "live_lesson.hide_chat",
        entityType: "live_lesson",
        entityId: lessonId,
        targetEmail: null,
        before: null,
        after: { message_id: messageId },
        reason: reason.trim(),
        institutionId: lesson.institutionId,
      },
    );
  });

export const setLiveChatEnabled = async (lessonId: string, enabled: boolean): Promise<void> =>
  change((s) => {
    const { u, lesson } = requireHost(s, lessonId);
    lesson.chatEnabled = enabled;
    log(
      s,
      { u, actorRole: "teacher" },
      {
        action: `live_lesson.chat_${enabled ? "on" : "off"}`,
        entityType: "live_lesson",
        entityId: lessonId,
        targetEmail: null,
        before: null,
        after: { enabled },
        reason: null,
        institutionId: lesson.institutionId,
      },
    );
  });

// ---------------------------------------------------------------------------
// Attendance (P6-09), worked out with the same rules as the database

export const liveLessonAttendance = async (lessonId: string): Promise<AttendanceRow[]> =>
  read((s) => {
    const u = me(s);
    const lesson = liveLessonById(s, lessonId);
    const allowed =
      isPlatformAdmin(u) ||
      schoolRoleOf(s, u, lesson.institutionId) === "school_admin" ||
      hostsLesson(s, u.id, lesson);
    if (!isActive(u) || !allowed) notFound();
    const learners = s.classMemberships
      .filter((cm) => cm.classId === lesson.classId && cm.endedOn === null)
      .map((cm) => s.learners.find((l) => l.id === cm.learnerId))
      .filter((l): l is NonNullable<typeof l> => Boolean(l));
    return learners
      .map((l) => {
        const p = l.userId ? participantOf(s, lessonId, l.userId) : undefined;
        const intervals =
          p?.admittedAt && p.role === "learner"
            ? [
                {
                  joinedAt: p.admittedAt,
                  leftAt: p.status === "admitted" ? null : (p.leftAt ?? null),
                },
              ]
            : [];
        const summary = summarizeAttendance(lesson, intervals);
        const mine = s.liveChat.filter((m) => m.lessonId === lessonId && m.userId === l.userId);
        return {
          ...summary,
          reconnects: Math.max(summary.reconnects, p && p.joinCount > 1 ? p.joinCount - 1 : 0),
          learnerId: l.id,
          name: `${l.preferredName ?? l.firstName} ${l.lastName}`,
          messages: mine.filter((m) => m.kind === "chat").length,
          questions: mine.filter((m) => m.kind === "question").length,
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  });

// ---------------------------------------------------------------------------
// Hybrid lessons: learners physically in the room (P6-11)

export const getInRoomLearners = async (lessonId: string): Promise<string[]> =>
  read((s) => {
    const u = me(s);
    const lesson = liveLessonById(s, lessonId);
    const allowed =
      isPlatformAdmin(u) ||
      schoolRoleOf(s, u, lesson.institutionId) === "school_admin" ||
      hostsLesson(s, u.id, lesson);
    if (!isActive(u) || !allowed) notFound();
    return s.liveInRoom.filter((x) => x.lessonId === lessonId).map((x) => x.learnerId);
  });

export const setInRoomLearners = async (lessonId: string, learnerIds: string[]): Promise<number> =>
  change((s) => {
    const { u, lesson } = requireHost(s, lessonId);
    if (
      lesson.status === "cancelled" ||
      Date.now() > new Date(lesson.endsAt).getTime() + 2 * 3_600_000
    ) {
      fail("LBRH1", "That lesson can't be changed");
    }
    const ids = [...new Set(learnerIds)];
    const inClass = new Set(
      s.classMemberships
        .filter((cm) => cm.classId === lesson.classId && cm.endedOn === null)
        .map((cm) => cm.learnerId),
    );
    if (ids.some((id) => !inClass.has(id))) fail("LBRH1", "A learner isn't in this class");
    s.liveInRoom = s.liveInRoom
      .filter((x) => x.lessonId !== lessonId)
      .concat(ids.map((learnerId) => ({ lessonId, learnerId })));
    log(
      s,
      { u, actorRole: "teacher" },
      {
        action: "live_lesson.inroom",
        entityType: "live_lesson",
        entityId: lessonId,
        targetEmail: null,
        before: null,
        after: { learners: ids.length },
        reason: null,
        institutionId: lesson.institutionId,
      },
    );
    return ids.length;
  });

// ---------------------------------------------------------------------------
// The whiteboard in a live lesson (P5-10, P6-12)

export const listBoardsForLesson = async (lessonId: string): Promise<LessonBoardChoice[]> =>
  read((s) => {
    const { u, lesson } = requireHost(s, lessonId);
    return s.whiteboards
      .filter(
        (b) => b.institutionId === lesson.institutionId && b.ownerUserId === u.id && !b.archived,
      )
      .map((b) => ({ id: b.id, title: b.title, pageCount: b.pages.length }));
  });

export const setLiveBoard = async (lessonId: string, boardId: string | null): Promise<void> =>
  change((s) => {
    const { u, lesson } = requireHost(s, lessonId);
    if (boardId) {
      const b = s.whiteboards.find((x) => x.id === boardId);
      if (!b || b.ownerUserId !== u.id || b.institutionId !== lesson.institutionId || b.archived)
        notFound();
    }
    lesson.boardId = boardId;
    lesson.boardPosition = 1;
    lesson.boardPresenting = false;
  });

export const presentLiveBoard = async (
  lessonId: string,
  presenting: boolean,
  position: number,
): Promise<void> =>
  change((s) => {
    const { lesson } = requireHost(s, lessonId);
    const b = lesson.boardId ? s.whiteboards.find((x) => x.id === lesson.boardId) : undefined;
    if (!b || position < 1 || position > b.pages.length) fail("LBRB5", "No such board page");
    lesson.boardPresenting = presenting;
    lesson.boardPosition = position;
  });

export const getLiveBoardState = async (lessonId: string): Promise<LiveBoardState | null> =>
  read((s) => {
    const { lesson, host } = requireInLesson(s, lessonId);
    const b = lesson.boardId ? s.whiteboards.find((x) => x.id === lesson.boardId) : undefined;
    if (!b || (!lesson.boardPresenting && !host)) return null;
    const position = lesson.boardPosition ?? 1;
    const page = b.pages[position - 1];
    if (!page) return null;
    return {
      boardId: b.id,
      title: b.title,
      presenting: Boolean(lesson.boardPresenting),
      position,
      pageId: page.id,
      items: parseItems(page.items),
      version: page.version,
      pageCount: b.pages.length,
    };
  });

// ---------------------------------------------------------------------------
// Lesson recording (P6-13). The demo keeps the list and the rules but makes no real video.

const recordingAllowed = (s: DemoState, lesson: DemoLiveLesson) =>
  policyOn(s, lesson.institutionId, "lesson_recording", false);

const canWatch = (s: DemoState, lesson: DemoLiveLesson) => {
  const u = me(s);
  return (
    isActive(u) &&
    (hostsLesson(s, u.id, lesson) ||
      isPlatformAdmin(u) ||
      s.liveParticipants.some((p) => p.lessonId === lesson.id && p.userId === u.id))
  );
};

export const getRecordingState = async (lessonId: string): Promise<RecordingState> =>
  read((s) => {
    const u = me(s);
    const lesson = liveLessonById(s, lessonId);
    const host = hostsLesson(s, u.id, lesson);
    const inRoom = participantOf(s, lessonId, u.id)?.status === "admitted";
    if (!isActive(u) || (!host && !inRoom)) fail("LBRJ2", "You're not in this lesson");
    const active = s.liveRecordings.find(
      (r) => r.lessonId === lessonId && r.status === "recording",
    );
    return {
      allowed: recordingAllowed(s, lesson),
      active: Boolean(active),
      since: active?.startedAt ?? null,
    };
  });

export const startRecording = async (lessonId: string): Promise<void> =>
  change((s) => {
    const { u, lesson } = requireHost(s, lessonId);
    if (!recordingAllowed(s, lesson)) fail("LBRR1", "Recording is off at this school");
    if (
      lesson.status !== "live" ||
      s.liveRecordings.some((r) => r.lessonId === lessonId && r.status === "recording")
    )
      fail("LBRR2", "Not possible now");
    const unconsented = s.liveParticipants.find((p) => {
      if (p.lessonId !== lessonId || p.role !== "learner" || p.status !== "admitted" || !p.canSpeak)
        return false;
      const consent = s.consents
        .filter((c) => c.learnerId === p.learnerId)
        .sort((a, b) => b.recordedAt.localeCompare(a.recordedAt))[0];
      return !(consent?.granted ?? false);
    });
    if (unconsented) fail("LBRR3", "A speaker has not consented");
    s.liveRecordings.push({
      id: `demo-recording-${s.nextId++}`,
      lessonId,
      status: "recording",
      startedAt: new Date().toISOString(),
      endedAt: null,
      startedBy: u.id,
    });
  });

export const stopRecording = async (lessonId: string): Promise<void> =>
  change((s) => {
    requireHost(s, lessonId);
    const r = s.liveRecordings.find((x) => x.lessonId === lessonId && x.status === "recording");
    if (!r) fail("LBRR2", "Not recording");
    r.status = "ready";
    r.endedAt = new Date().toISOString();
  });

export const listLessonRecordings = async (lessonId: string): Promise<LessonRecording[]> =>
  read((s) => {
    const lesson = liveLessonById(s, lessonId);
    if (!canWatch(s, lesson)) fail("LBRR4", "Recording not available");
    const u = me(s);
    return s.liveRecordings
      .filter((r) => r.lessonId === lessonId && r.status === "ready")
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
      .map((r) => ({
        id: r.id,
        status: r.status,
        startedAt: r.startedAt,
        durationSeconds: Math.max(
          1,
          Math.round(
            (new Date(r.endedAt ?? r.startedAt).getTime() - new Date(r.startedAt).getTime()) / 1000,
          ),
        ),
        retentionUntil: new Date(
          new Date(r.endedAt ?? r.startedAt).getTime() + 90 * 86_400_000,
        ).toISOString(),
        mine: r.startedBy === u.id,
      }));
  });

// ---------------------------------------------------------------------------
// Academic analytics (P10-05). Sample figures from a fixed formula per learner,
// so the dashboard looks the same on every visit; nothing is stored.

function demoSeed(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return (h >>> 0) / 4294967295;
}

function demoAnalyticsClasses(
  s: DemoState,
  institutionId: string,
  area: "school_admin" | "teacher",
) {
  const classes = s.classes.filter(
    (c) => c.institutionId === institutionId && c.status === "active",
  );
  if (area === "school_admin") return classes.map((c) => ({ cls: c, subjects: null }));
  const u = me(s);
  const mine = s.memberships
    .filter((m) => m.userId === u.id && m.status === "active")
    .map((m) => m.id);
  return classes
    .map((c) => ({
      cls: c,
      subjects: [
        ...new Set(
          s.teaching
            .filter(
              (a) => a.classId === c.id && mine.includes(a.membershipId) && isCurrentTeaching(a),
            )
            .map((a) => a.subjectCode),
        ),
      ].sort() as string[] | null,
    }))
    .filter((x) => x.subjects!.length > 0);
}

function demoLearnerAnalytics(
  s: DemoState,
  learnerId: string,
  p: AnalyticsPeriod,
  subjects: number,
  salt = "",
) {
  const days = Math.max(1, (Date.parse(p.to) - Date.parse(p.from)) / 86_400_000 + 1);
  const weeks = days / 7;
  const r = (k: string) => demoSeed(`${learnerId}${salt}:${k}`);
  const share = (total: number, low: number, k: string) =>
    Math.min(total, Math.round(total * (low + (1 - low) * r(k))));
  const liveExpected = Math.round(weeks * Math.min(subjects, 3));
  const attended = share(liveExpected, 0.55, "live");
  const onTime = share(attended, 0.6, "punctual");
  const hwExpected = Math.round(weeks * 0.8 * Math.min(subjects, 3));
  const handedIn = share(hwExpected, 0.5, "hw");
  const hwOnTime = share(handedIn, 0.65, "ontime");
  const marked = share(handedIn, 0.5, "hwmarked");
  const testsExpected = Math.max(0, Math.round(weeks / 3) * Math.min(subjects, 2));
  const written = share(testsExpected, 0.75, "tests");
  const results = Array.from(
    { length: share(written, 0.6, "testmarked") },
    (_, i) => Math.round((25 + 65 * r(`t${i}`) * 0.7 + 20 * r("ability")) * 10) / 10,
  );
  const avg = (v: number[]) =>
    v.length ? Math.round((v.reduce((t, x) => t + x, 0) / v.length) * 10) / 10 : null;
  const half = Math.floor(results.length / 2);
  const trendValue =
    results.length < 2
      ? null
      : Math.round(
          ((avg(results.slice(results.length - half)) ?? 0) - (avg(results.slice(0, half)) ?? 0)) *
            10,
        ) / 10;
  const hwMark = marked > 0 ? Math.round((45 + 50 * r("hwmark")) * 10) / 10 : null;
  const l = s.learners.find((x) => x.id === learnerId);
  const row: LearnerAnalytics = {
    learnerId,
    name: l ? `${l.preferredName ?? l.firstName} ${l.lastName}` : "",
    live: { expected: liveExpected, attended, onTime, minutes: attended * 40 },
    homework: { expected: hwExpected, handedIn, onTime: hwOnTime, marked, averageMark: hwMark },
    tests: {
      expected: testsExpected,
      written,
      marked: results.length,
      average: avg(results),
      trend: trendValue,
    },
    attention: [],
  };
  const pctOf = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : null);
  row.attention = attentionReasons({
    attendance: pctOf(attended, liveExpected),
    handIn: pctOf(handedIn, hwExpected),
    testAverage: row.tests.average,
  });
  return { row, results, hwMark };
}

function demoClassAnalytics(
  s: DemoState,
  cls: DemoClass,
  subjects: string[] | null,
  p: AnalyticsPeriod,
) {
  const subjectCount = subjects?.length ?? 4;
  const members = s.classMemberships.filter((m) => m.classId === cls.id && m.endedOn === null);
  const all = members.map((m) => demoLearnerAnalytics(s, m.learnerId, p, subjectCount));
  const learners = all.map((x) => x.row);
  const sum = (f: (l: LearnerAnalytics) => number) => learners.reduce((t, l) => t + f(l), 0);
  const avg = (v: number[]) =>
    v.length ? Math.round((v.reduce((t, x) => t + x, 0) / v.length) * 10) / 10 : null;
  const marks = all.flatMap((x) =>
    x.hwMark === null ? [] : Array(x.row.homework.marked).fill(x.hwMark),
  );
  const summary: ClassAnalytics = {
    classId: cls.id,
    name: cls.name,
    gradeCode: cls.gradeCode,
    subjects,
    learners: learners.length,
    live: {
      expected: sum((l) => l.live.expected),
      attended: sum((l) => l.live.attended),
      onTime: sum((l) => l.live.onTime),
    },
    homework: {
      expected: sum((l) => l.homework.expected),
      handedIn: sum((l) => l.homework.handedIn),
      onTime: sum((l) => l.homework.onTime),
      marked: marks.length,
      averageMark: avg(marks),
    },
    tests: {
      expected: sum((l) => l.tests.expected),
      written: sum((l) => l.tests.written),
      marked: sum((l) => l.tests.marked),
      average: avg(all.flatMap((x) => x.results)),
      trend: avg(learners.map((l) => l.tests.trend).filter((t): t is number => t !== null)),
    },
    attention: learners.filter((l) => l.attention.length > 0).length,
  };
  return { summary, learners };
}

export const schoolAnalytics = async (
  institutionId: string,
  p: AnalyticsPeriod,
  area: "school_admin" | "teacher",
): Promise<SchoolAnalyticsResult> =>
  read((s) => ({
    from: p.from,
    to: p.to,
    scope: area === "school_admin" ? "school" : "teaching",
    classes: demoAnalyticsClasses(s, institutionId, area)
      .map((x) => demoClassAnalytics(s, x.cls, x.subjects, p).summary)
      .sort(
        (a, b) =>
          a.gradeCode.localeCompare(b.gradeCode, undefined, { numeric: true }) ||
          a.name.localeCompare(b.name),
      ),
  }));

export const classLearnerAnalytics = async (
  classId: string,
  p: AnalyticsPeriod,
  area: "school_admin" | "teacher",
): Promise<ClassLearnerAnalytics> =>
  read((s) => {
    const cls = s.classes.find((c) => c.id === classId) ?? notFound();
    const allowed = demoAnalyticsClasses(s, cls.institutionId, area).find(
      (x) => x.cls.id === classId,
    );
    if (!allowed) notFound();
    const { summary, learners } = demoClassAnalytics(s, cls, allowed!.subjects, p);
    return {
      from: p.from,
      to: p.to,
      class: summary,
      learners: learners.sort(
        (a, b) => b.attention.length - a.attention.length || a.name.localeCompare(b.name),
      ),
    };
  });

// ---------------------------------------------------------------------------
// Learner reports and certificates (P10-06). Certificates issued in the demo are
// kept in their own session store, so the sample data's version is unchanged.

const DEMO_CERTIFICATES_KEY = "learnbridge-demo-certificates";

interface DemoCertificate {
  id: string;
  code: string;
  institutionId: string;
  learnerId: string;
  kind: CertificateKind;
  title: string;
  note: string | null;
  learnerName: string;
  schoolName: string;
  schoolEmisNumber: string | null;
  grade: string;
  className: string;
  subjectName: string | null;
  periodFrom: string;
  periodTo: string;
  evidence: ReportFigures | null;
  issuedOn: string;
  issuedBy: string;
  issuedByName: string | null;
  status: "valid" | "revoked";
  revokedOn: string | null;
  revokedReason: string | null;
}

let demoCertificateCache: DemoCertificate[] | null = null;

function demoCertificates(s: DemoState): DemoCertificate[] {
  if (demoCertificateCache) return demoCertificateCache;
  try {
    const raw = storage()?.getItem(DEMO_CERTIFICATES_KEY);
    if (raw) return (demoCertificateCache = JSON.parse(raw) as DemoCertificate[]);
  } catch {
    // Unreadable: start again from the sample.
  }
  demoCertificateCache = [];
  const first = s.classMemberships.find((m) => m.endedOn === null);
  if (first) {
    const made = demoMakeCertificate(s, first.learnerId, null, "participation", "", "", null);
    if (made) {
      made.code = "LB-DEM0C-ERT1F";
      made.issuedOn = "2026-11-20";
      made.issuedByName = "Demo school admin";
      made.issuedBy = "";
      demoCertificateCache.push(made);
    }
  }
  return demoCertificateCache;
}

function saveDemoCertificates() {
  try {
    storage()?.setItem(DEMO_CERTIFICATES_KEY, JSON.stringify(demoCertificateCache ?? []));
  } catch {
    // Storage full or blocked: lasts until the page reloads.
  }
}

const DEMO_CODE_LETTERS = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

function demoPlace(s: DemoState, learnerId: string) {
  const m = s.classMemberships.find((x) => x.learnerId === learnerId && x.endedOn === null);
  const cls = m ? s.classes.find((c) => c.id === m.classId && c.status === "active") : undefined;
  const school = cls ? s.schools.find((x) => x.id === cls.institutionId) : undefined;
  const learner = s.learners.find((l) => l.id === learnerId);
  return cls && school && learner ? { cls, school, learner } : null;
}

const demoGradeLabel = (code: string) =>
  DEMO_GRADE_LEVELS.find((g) => g.code === code)?.label ?? code;

function demoDefaultPeriod(from: string, to: string): AnalyticsPeriod {
  const end = to || new Date().toISOString().slice(0, 10);
  const start = from || new Date(Date.parse(end) - 90 * 86_400_000).toISOString().slice(0, 10);
  return { from: start, to: end };
}

function demoFigures(
  s: DemoState,
  learnerId: string,
  p: AnalyticsPeriod,
  subjects: number,
  salt: string,
) {
  return demoLearnerAnalytics(s, learnerId, p, subjects, salt).row as ReportFigures;
}

function demoMakeCertificate(
  s: DemoState,
  learnerId: string,
  subjectCode: string | null,
  kind: CertificateKind,
  title: string,
  note: string,
  period: AnalyticsPeriod | null,
): DemoCertificate | null {
  const place = demoPlace(s, learnerId);
  if (!place) return null;
  const p = period ?? demoDefaultPeriod("", "");
  const grade = demoGradeLabel(place.learner.gradeCode);
  const subjectName = subjectCode ? demoSubjectName(s, subjectCode) : null;
  const bytes = Array.from({ length: 10 }, () => Math.floor(Math.random() * 32));
  const body = bytes.map((b) => DEMO_CODE_LETTERS[b]).join("");
  const u = s.users.find((x) => x.id === demoUserId());
  const evidence = demoFigures(
    s,
    learnerId,
    p,
    subjectCode ? 1 : place.learner.subjects.length,
    subjectCode ?? "",
  );
  return {
    id: `demo-certificate-${Date.now()}-${body}`,
    code: `LB-${body.slice(0, 5)}-${body.slice(5)}`,
    institutionId: place.school.id,
    learnerId,
    kind,
    title:
      title.trim() ||
      (subjectName ? `${grade} ${subjectName}` : `${grade} live lessons and homework`),
    note: note.trim() || null,
    learnerName: `${place.learner.firstName} ${place.learner.lastName}`,
    schoolName: place.school.name,
    schoolEmisNumber: place.school.emisNumber,
    grade,
    className: place.cls.name,
    subjectName,
    periodFrom: p.from,
    periodTo: p.to,
    evidence: {
      live: evidence.live,
      homework: evidence.homework,
      tests: evidence.tests,
      attention: evidence.attention,
    },
    issuedOn: new Date().toISOString().slice(0, 10),
    issuedBy: u?.id ?? "",
    issuedByName: u?.displayName ?? null,
    status: "valid",
    revokedOn: null,
    revokedReason: null,
  };
}

const demoCertificateOut = (c: DemoCertificate): Certificate => ({
  id: c.id,
  code: c.code,
  kind: c.kind,
  title: c.title,
  note: c.note,
  learnerId: c.learnerId,
  learnerName: c.learnerName,
  institutionId: c.institutionId,
  schoolName: c.schoolName,
  schoolEmisNumber: c.schoolEmisNumber,
  grade: c.grade,
  className: c.className,
  subjectName: c.subjectName,
  issuedOn: c.issuedOn,
  issuedByName: c.issuedByName,
  status: c.status,
  revokedOn: c.revokedOn,
  revokedReason: c.revokedReason,
  periodFrom: c.periodFrom,
  periodTo: c.periodTo,
  evidence: c.evidence,
});

/** Who may see this learner's report in the demo: themself, a parent, or school staff. */
function demoCanSeeLearner(s: DemoState, learnerId: string): "family" | "staff" | null {
  const u = me(s);
  if (!isActive(u)) return null;
  if (s.learners.some((l) => l.id === learnerId && l.userId === u.id)) return "family";
  if (isLinkedParentOf(s, u, learnerId)) return "family";
  const place = demoPlace(s, learnerId);
  if (
    place &&
    s.memberships.some(
      (m) => m.userId === u.id && m.status === "active" && m.institutionId === place.school.id,
    )
  )
    return "staff";
  return isPlatformAdmin(u) ? "staff" : null;
}

export const learnerReport = async (
  learnerId: string | null,
  from: string,
  to: string,
): Promise<LearnerReport> =>
  read((s) => {
    const id = learnerId ?? myLearnerRow(s)?.id ?? "";
    const place = demoPlace(s, id);
    if (!place || !demoCanSeeLearner(s, id)) notFound();
    const p = demoDefaultPeriod(from, to);
    const subjects = place!.learner.subjects.map((code) => ({
      ...demoFigures(s, id, p, 1, code),
      subjectCode: code,
      subjectName: demoSubjectName(s, code),
    }));
    subjects.sort((a, b) => a.subjectName.localeCompare(b.subjectName));
    return {
      from: p.from,
      to: p.to,
      generatedAt: new Date().toISOString(),
      school: {
        id: place!.school.id,
        name: place!.school.name,
        emisNumber: place!.school.emisNumber,
        province: place!.school.province,
        address: place!.school.address,
        contactEmail: place!.school.contactEmail,
        contactPhone: place!.school.contactPhone,
      },
      learner: {
        id,
        name: `${place!.learner.firstName} ${place!.learner.lastName}`,
        learnerNumber: place!.learner.learnerNumber,
        grade: demoGradeLabel(place!.learner.gradeCode),
        className: place!.cls.name,
      },
      limitedToMySubjects: false,
      overall: demoFigures(s, id, p, Math.max(place!.learner.subjects.length, 1), ""),
      subjects,
    };
  });

export const issueCertificate = async (input: IssueInput): Promise<{ id: string; code: string }> =>
  read((s) => {
    if (demoCanSeeLearner(s, input.learnerId) !== "staff") notAllowed();
    const made = demoMakeCertificate(
      s,
      input.learnerId,
      input.subjectCode,
      input.kind,
      input.title,
      input.note,
      demoDefaultPeriod(input.from, input.to),
    );
    if (!made) notFound();
    demoCertificates(s).unshift(made!);
    saveDemoCertificates();
    return { id: made!.id, code: made!.code };
  });

export const revokeCertificate = async (id: string, reason: string): Promise<boolean> =>
  read((s) => {
    needReason(reason);
    const c = demoCertificates(s).find((x) => x.id === id) ?? notFound();
    if (demoCanSeeLearner(s, c.learnerId) !== "staff") notAllowed();
    if (c.status === "revoked") return false;
    c.status = "revoked";
    c.revokedOn = new Date().toISOString().slice(0, 10);
    c.revokedReason = reason.trim();
    saveDemoCertificates();
    return true;
  });

export const schoolCertificates = async (institutionId: string): Promise<Certificate[]> =>
  read((s) =>
    demoCertificates(s)
      .filter((c) => c.institutionId === institutionId)
      .sort((a, b) => b.issuedOn.localeCompare(a.issuedOn))
      .map(demoCertificateOut),
  );

export const learnerCertificates = async (learnerId: string | null): Promise<Certificate[]> =>
  read((s) => {
    const id = learnerId ?? myLearnerRow(s)?.id ?? "";
    const who = demoCanSeeLearner(s, id);
    if (!who) notFound();
    return demoCertificates(s)
      .filter((c) => c.learnerId === id && (who === "staff" || c.status === "valid"))
      .map(demoCertificateOut);
  });

export const certificateDetail = async (id: string): Promise<Certificate> =>
  read((s) => {
    const c = demoCertificates(s).find((x) => x.id === id) ?? notFound();
    const who = demoCanSeeLearner(s, c.learnerId);
    if (!who || (who === "family" && c.status !== "valid")) notFound();
    return demoCertificateOut(c);
  });

export const verifyCertificate = async (code: string): Promise<CertificateCheck> =>
  read((s) => {
    const wanted = normaliseCertificateCode(code);
    const c = wanted ? demoCertificates(s).find((x) => x.code === wanted) : undefined;
    if (!c) return { status: "not_found" };
    return {
      status: c.status,
      code: c.code,
      kind: c.kind,
      title: c.title,
      learnerName: c.learnerName,
      schoolName: c.schoolName,
      grade: c.grade,
      subjectName: c.subjectName,
      issuedOn: c.issuedOn,
      revokedOn: c.revokedOn,
    };
  });

// ---------------------------------------------------------------------------
// Parent academic summary (P9-09): the same shape as child_academic_summary,
// built from the demo's homework, released marks, test results and live-lesson
// attendance for the last `days` days. The learner or a linked parent only.

export const childWeekSummary = async (learnerId: string, days = 7): Promise<unknown> => {
  const to = Date.now();
  const from = to - days * 86_400_000;
  const within = (iso: string | null | undefined) => {
    const t = iso ? Date.parse(iso) : NaN;
    return !Number.isNaN(t) && t >= from && t < to;
  };
  // These check that the caller is the learner or a linked parent.
  const [homework, marks, exams] = await Promise.all([
    learnerHomework(learnerId),
    learnerResults(learnerId),
    learnerExamResults(learnerId),
  ]);

  const items = homework
    .filter((h) => within(h.dueAt))
    .map((h) => ({
      assignment_id: h.assignmentId,
      title: h.title,
      subject_name: h.subjectName,
      due_at: h.dueAt,
      state: h.state,
    }));
  const count = (states: string[]) => items.filter((i) => states.includes(i.state)).length;

  const results = [
    ...marks
      .filter((m) => within(m.releasedAt) && m.score !== null && (m.maxMarks ?? 0) > 0)
      .map((m) => ({
        kind: "homework",
        id: `${m.assignmentId}_${m.version}`,
        title: m.title,
        subject_name: m.subjectName,
        score: m.score!,
        max_marks: m.maxMarks!,
        percent: Math.round((m.score! / m.maxMarks!) * 100),
        released_at: m.releasedAt,
      })),
    ...exams.results
      .filter((r) => r.visible && within(r.releasedAt) && r.score !== null && r.totalMarks > 0)
      .map((r) => ({
        kind: "test",
        id: r.attemptId,
        title: r.title,
        subject_name: r.subjectName,
        score: r.score!,
        max_marks: r.totalMarks,
        percent: r.percent ?? Math.round((r.score! / r.totalMarks) * 100),
        released_at: r.releasedAt,
      })),
  ];

  const attendance = read((s) => {
    const l = s.learners.find((x) => x.id === learnerId);
    if (!l?.userId) return null;
    const classIds = s.classMemberships
      .filter((cm) => cm.learnerId === learnerId && cm.endedOn === null)
      .map((cm) => cm.classId);
    const rows = s.liveLessons
      .filter(
        (lesson) =>
          classIds.includes(lesson.classId) &&
          lesson.status !== "cancelled" &&
          within(lesson.endsAt) &&
          Date.parse(lesson.endsAt) <= to,
      )
      .map((lesson) => {
        const p = participantOf(s, lesson.id, l.userId!);
        const intervals = p?.admittedAt
          ? [
              {
                joinedAt: p.admittedAt,
                leftAt: p.status === "admitted" ? null : (p.leftAt ?? null),
              },
            ]
          : [];
        return summarizeAttendance(lesson, intervals).status;
      });
    const n = (st: string) => rows.filter((r) => r === st).length;
    return {
      lessons: rows.length,
      present: n("present"),
      late: n("late"),
      partial: n("partial"),
      absent: n("absent"),
    };
  });

  return {
    learner_id: learnerId,
    from: new Date(from).toISOString(),
    to: new Date(to).toISOString(),
    attendance,
    homework: {
      due: items.length,
      handed_in: count(["submitted", "late", "marked", "returned"]),
      late: count(["late"]),
      overdue: count(["overdue"]),
      items,
    },
    results,
    average_percent: results.length
      ? Math.round(results.reduce((t, r) => t + r.percent, 0) / results.length)
      : null,
  };
};
