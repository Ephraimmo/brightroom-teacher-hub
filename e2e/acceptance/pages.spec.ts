import { test } from "@playwright/test";

import { expectPageWorks, startDemo, type DemoRole } from "./helpers";

/**
 * AT-PAGES (docs/acceptance.md): every page in each role's menu opens in demo
 * mode without an error. The lists follow src/domain/navigation.ts.
 */

const ROLES: { role: DemoRole; home: string; pages: string[] }[] = [
  {
    role: "platform_admin",
    home: "/admin",
    pages: [
      "/admin",
      "/admin/institutions",
      "/admin/people",
      "/admin/audit",
      "/admin/plans",
      "/admin/payments",
      "/admin/video",
      "/admin/ai",
      "/admin/notices",
      "/notifications",
      "/account",
    ],
  },
  {
    role: "school_admin",
    home: "/school",
    pages: [
      "/school",
      "/school/learners",
      "/school/learners/new",
      "/school/learners/import",
      "/school/classes",
      "/school/subjects",
      "/school/staff",
      "/school/parents",
      "/school/resources",
      "/school/timetable",
      "/school/library",
      "/school/papers",
      "/school/notices",
      "/school/plans",
      "/school/safeguarding",
      "/school/ai",
      "/school/settings",
      "/school/questions",
      "/school/assessments",
      "/school/analytics",
      "/school/certificates",
      "/notifications",
    ],
  },
  {
    role: "teacher",
    home: "/teach",
    pages: [
      "/teach",
      "/teach/classes",
      "/teach/timetable",
      "/teach/resources",
      "/teach/homework",
      "/teach/messages",
      "/teach/quiz-drafts",
      "/teach/tutor",
      "/teach/meetings",
      "/teach/live",
      "/teach/room-setup",
      "/teach/library",
      "/teach/whiteboard",
      "/teach/papers",
      "/teach/questions",
      "/teach/assessments",
      "/teach/analytics",
      "/teach/certificates",
      "/notifications",
    ],
  },
  {
    role: "parent",
    home: "/family",
    pages: [
      "/family",
      "/family/timetable",
      "/family/results",
      "/family/report",
      "/family/messages",
      "/family/meetings",
      "/family/live",
      "/family/subscriptions",
      "/family/payments",
      "/notifications",
      "/account",
    ],
  },
  {
    role: "learner",
    home: "/learn",
    pages: [
      "/learn",
      "/learn/profile",
      "/learn/resources",
      "/learn/timetable",
      "/learn/homework",
      "/learn/exams",
      "/learn/results",
      "/learn/report",
      "/learn/messages",
      "/learn/live",
      "/learn/offline",
      "/learn/tutor",
      "/notifications",
    ],
  },
];

for (const { role, home, pages } of ROLES) {
  test(`AT-PAGES ${role}: every menu page opens`, async ({ page }) => {
    test.slow();
    await startDemo(page, role, home);
    for (const path of pages) {
      await test.step(path, () => expectPageWorks(page, path));
    }
  });
}
