/**
 * Which area of the app each role works in, and what its menu contains.
 * Follows docs/plan/04-pages-navigation.md.
 *
 * Menus only list pages that exist today; each later tracker task adds its
 * pages here. Hiding a page from the menu is a convenience, not security:
 * the area guard and, finally, the database decide what a user can open.
 */
import type { PlatformRole } from "./permissions";

export type AreaPath = "/admin" | "/school" | "/teach" | "/learn" | "/family";

export interface RoleArea {
  role: PlatformRole;
  base: AreaPath;
  /** Short name used in the role switcher. */
  roleLabel: string;
  /** Shown under the LearnBridge name in the sidebar. */
  workspaceName: string;
}

export type NavIcon =
  | "home"
  | "overview"
  | "classes"
  | "timetable"
  | "resources"
  | "homework"
  | "people"
  | "audit"
  | "schools"
  | "settings"
  | "learners"
  | "family"
  | "notices"
  | "messages"
  | "plans";

export interface NavItem {
  id: string;
  label: string;
  to: string;
  icon: NavIcon;
  /**
   * False keeps the item off the phone tab bar (at most five tabs); it stays in
   * the desktop menu and is reachable from the area's home page.
   */
  phone?: false;
}

export const ROLE_AREAS: Record<PlatformRole, RoleArea> = {
  platform_admin: {
    role: "platform_admin",
    base: "/admin",
    roleLabel: "Platform admin",
    workspaceName: "Platform administration",
  },
  school_admin: {
    role: "school_admin",
    base: "/school",
    roleLabel: "School admin",
    workspaceName: "School administration",
  },
  teacher: {
    role: "teacher",
    base: "/teach",
    roleLabel: "Teacher",
    workspaceName: "Teaching workspace",
  },
  learner: {
    role: "learner",
    base: "/learn",
    roleLabel: "Learner",
    workspaceName: "My learning",
  },
  parent: {
    role: "parent",
    base: "/family",
    roleLabel: "Parent",
    workspaceName: "My family",
  },
};

/** When a user has several roles, `/` opens the first of these they hold. */
export const ROLE_PRIORITY: readonly PlatformRole[] = [
  "platform_admin",
  "school_admin",
  "teacher",
  "parent",
  "learner",
];

const NAVIGATION: Record<PlatformRole, NavItem[]> = {
  teacher: [
    { id: "overview", label: "Overview", to: "/teach", icon: "overview" },
    { id: "classes", label: "My classes", to: "/teach/classes", icon: "classes" },
    { id: "timetable", label: "Timetable", to: "/teach/timetable", icon: "timetable" },
    { id: "resources", label: "Resources", to: "/teach/resources", icon: "resources" },
    { id: "homework", label: "Homework & tests", to: "/teach/homework", icon: "homework" },
    { id: "messages", label: "Messages", to: "/teach/messages", icon: "messages", phone: false },
    {
      id: "quiz-drafts",
      label: "AI quiz drafts",
      to: "/teach/quiz-drafts",
      icon: "homework",
      phone: false,
    },
    { id: "tutor", label: "AI tutor", to: "/teach/tutor", icon: "settings", phone: false },
    {
      id: "assistant",
      label: "AI assistant",
      to: "/teach/assistant",
      icon: "resources",
      phone: false,
    },
    {
      id: "meetings",
      label: "Parent meetings",
      to: "/teach/meetings",
      icon: "timetable",
      phone: false,
    },
    { id: "live", label: "Live lessons", to: "/teach/live", icon: "timetable", phone: false },
    {
      id: "room-setup",
      label: "Room setup",
      to: "/teach/room-setup",
      icon: "settings",
      phone: false,
    },
    {
      id: "library",
      label: "Library",
      to: "/teach/library",
      icon: "resources",
      phone: false,
    },
    {
      id: "whiteboard",
      label: "Whiteboard",
      to: "/teach/whiteboard",
      icon: "homework",
      phone: false,
    },
    {
      id: "papers",
      label: "Question papers",
      to: "/teach/papers",
      icon: "homework",
      phone: false,
    },
    {
      id: "questions",
      label: "Question bank",
      to: "/teach/questions",
      icon: "homework",
      phone: false,
    },
    {
      id: "assessments",
      label: "Tests & exams",
      to: "/teach/assessments",
      icon: "homework",
      phone: false,
    },
    {
      id: "analytics",
      label: "Analytics",
      to: "/teach/analytics",
      icon: "overview",
      phone: false,
    },
    {
      id: "certificates",
      label: "Certificates",
      to: "/teach/certificates",
      icon: "homework",
      phone: false,
    },
  ],
  // The other areas get their pages in P4-01 (admin), P4-02 (school),
  // P4-04 (learner) and P4-05 (parent).
  platform_admin: [
    { id: "home", label: "Home", to: "/admin", icon: "home" },
    { id: "schools", label: "Schools", to: "/admin/institutions", icon: "schools" },
    { id: "people", label: "People", to: "/admin/people", icon: "people" },
    { id: "audit", label: "Audit log", to: "/admin/audit", icon: "audit" },
    { id: "plans", label: "Plans", to: "/admin/plans", icon: "plans", phone: false },
    { id: "payments", label: "Payments", to: "/admin/payments", icon: "plans", phone: false },
    { id: "video", label: "Live video", to: "/admin/video", icon: "timetable", phone: false },
    { id: "ai", label: "AI", to: "/admin/ai", icon: "settings", phone: false },
    { id: "notices", label: "Notices", to: "/admin/notices", icon: "notices", phone: false },
  ],
  school_admin: [
    { id: "home", label: "Home", to: "/school", icon: "home" },
    { id: "learners", label: "Learners", to: "/school/learners", icon: "learners" },
    { id: "classes", label: "Classes", to: "/school/classes", icon: "classes" },
    { id: "subjects", label: "Subjects", to: "/school/subjects", icon: "resources", phone: false },
    { id: "staff", label: "Staff", to: "/school/staff", icon: "people" },
    { id: "parents", label: "Parents", to: "/school/parents", icon: "family" },
    {
      id: "resources",
      label: "Resources",
      to: "/school/resources",
      icon: "resources",
      phone: false,
    },
    {
      id: "timetable",
      label: "Timetable",
      to: "/school/timetable",
      icon: "timetable",
      phone: false,
    },
    {
      id: "library",
      label: "Library",
      to: "/school/library",
      icon: "resources",
      phone: false,
    },
    {
      id: "papers",
      label: "Question papers",
      to: "/school/papers",
      icon: "homework",
      phone: false,
    },
    { id: "notices", label: "Notices", to: "/school/notices", icon: "notices", phone: false },
    { id: "plans", label: "Plans", to: "/school/plans", icon: "plans", phone: false },
    {
      id: "safeguarding",
      label: "Safeguarding",
      to: "/school/safeguarding",
      icon: "audit",
      phone: false,
    },
    { id: "ai", label: "AI", to: "/school/ai", icon: "settings", phone: false },
    { id: "settings", label: "Settings", to: "/school/settings", icon: "settings", phone: false },
    {
      id: "questions",
      label: "Question bank",
      to: "/school/questions",
      icon: "homework",
      phone: false,
    },
    {
      id: "assessments",
      label: "Tests & exams",
      to: "/school/assessments",
      icon: "homework",
      phone: false,
    },
    {
      id: "analytics",
      label: "Analytics",
      to: "/school/analytics",
      icon: "overview",
      phone: false,
    },
    {
      id: "certificates",
      label: "Certificates",
      to: "/school/certificates",
      icon: "homework",
      phone: false,
    },
  ],
  learner: [
    { id: "home", label: "Home", to: "/learn", icon: "home" },
    { id: "profile", label: "My profile", to: "/learn/profile", icon: "learners" },
    { id: "resources", label: "Resources", to: "/learn/resources", icon: "resources" },
    { id: "timetable", label: "Timetable", to: "/learn/timetable", icon: "timetable" },
    { id: "homework", label: "Homework", to: "/learn/homework", icon: "homework" },
    {
      id: "exams",
      label: "Tests & exams",
      to: "/learn/exams",
      icon: "homework",
      phone: false,
    },
    {
      id: "results",
      label: "My results",
      to: "/learn/results",
      icon: "homework",
      phone: false,
    },
    {
      id: "report",
      label: "My report",
      to: "/learn/report",
      icon: "overview",
      phone: false,
    },
    { id: "messages", label: "Messages", to: "/learn/messages", icon: "messages", phone: false },
    { id: "live", label: "Live lessons", to: "/learn/live", icon: "timetable", phone: false },
    { id: "offline", label: "Offline", to: "/learn/offline", icon: "resources", phone: false },
    { id: "tutor", label: "AI tutor", to: "/learn/tutor", icon: "messages", phone: false },
  ],
  parent: [
    { id: "home", label: "Home", to: "/family", icon: "home" },
    { id: "timetable", label: "Timetable", to: "/family/timetable", icon: "timetable" },
    {
      id: "results",
      label: "Test results",
      to: "/family/results",
      icon: "homework",
      phone: false,
    },
    {
      id: "report",
      label: "Reports",
      to: "/family/report",
      icon: "overview",
      phone: false,
    },
    { id: "messages", label: "Messages", to: "/family/messages", icon: "messages", phone: false },
    { id: "meetings", label: "Meetings", to: "/family/meetings", icon: "timetable", phone: false },
    { id: "live", label: "Live lessons", to: "/family/live", icon: "timetable", phone: false },
    {
      id: "subscriptions",
      label: "Subscriptions",
      to: "/family/subscriptions",
      icon: "plans",
      phone: false,
    },
    { id: "payments", label: "Payments", to: "/family/payments", icon: "plans", phone: false },
  ],
};

export function navigationFor(role: PlatformRole): readonly NavItem[] {
  return NAVIGATION[role];
}

/** The phone tab bar: the menu without the items marked `phone: false`. */
export function phoneNavigationFor(role: PlatformRole): readonly NavItem[] {
  return NAVIGATION[role].filter((item) => item.phone !== false);
}

/** The role held by the user whose area this path is in, or null if it's not in a role area. */
export function areaRoleForPath(pathname: string): PlatformRole | null {
  for (const area of Object.values(ROLE_AREAS)) {
    if (pathname === area.base || pathname.startsWith(`${area.base}/`)) return area.role;
  }
  return null;
}

/** Sort roles by ROLE_PRIORITY and drop duplicates. */
export function orderedRoles(roles: readonly PlatformRole[]): PlatformRole[] {
  return ROLE_PRIORITY.filter((r) => roles.includes(r));
}

/** Where `/` should send a signed-in user. */
export function homePathFor(roles: readonly PlatformRole[]): AreaPath | "/access-pending" {
  const [primary] = orderedRoles(roles);
  return primary ? ROLE_AREAS[primary].base : "/access-pending";
}

export type AreaAccess = "allowed" | "no-role" | "wrong-role";

/** Whether a signed-in user with these roles may open a role area. */
export function areaAccess(roles: readonly PlatformRole[], areaRole: PlatformRole): AreaAccess {
  if (roles.length === 0) return "no-role";
  return roles.includes(areaRole) ? "allowed" : "wrong-role";
}

/** The menu item to highlight for a path: the longest matching `to`. */
export function activeNavId(items: readonly NavItem[], pathname: string): string | undefined {
  let best: NavItem | undefined;
  for (const item of items) {
    const matches = pathname === item.to || pathname.startsWith(`${item.to}/`);
    if (matches && (!best || item.to.length > best.to.length)) best = item;
  }
  return best?.id;
}
