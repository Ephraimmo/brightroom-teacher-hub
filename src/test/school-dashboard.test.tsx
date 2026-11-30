import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { SchoolHome } from "@/components/school/school-home";
import {
  parseSchoolSummary,
  schoolAttentionItems,
  type SchoolSummary,
} from "@/domain/school-dashboard";
import { GREENRIDGE, RIVERSIDE } from "@/demo/demo-data";
import { endDemo, startDemo } from "@/demo/demo-session";
import * as store from "@/demo/demo-store";

const lib = vi.hoisted(() => ({ loadSchoolSummary: vi.fn() }));
vi.mock("@/lib/school-dashboard", () => lib);
vi.mock("@/lib/school-settings", () => ({ getAcademicPeriods: () => Promise.resolve([]) }));
vi.mock("@/lib/schools", () => ({
  myInstitutions: () =>
    Promise.resolve([
      { institutionId: "s1", name: "Sunrise High", role: "school_admin", title: "Principal" },
    ]),
}));
vi.mock("@/components/auth/auth-provider", () => ({
  useAuth: () => ({ user: { id: "a1", email: "head@sunrise.test" }, isLoading: false }),
}));
vi.mock("@/hooks/use-user-roles", () => ({
  useUserRoles: () => ({ isLoading: false, isError: false, data: [{ role: "school_admin" }] }),
}));
vi.mock("@/hooks/use-sign-out", () => ({ useSignOut: () => ({ signOut: vi.fn(), error: null }) }));

/** What school_dashboard_summary() returns (snake_case JSON). */
const RAW = {
  generated_at: "2026-11-30T08:00:00Z",
  academic_year: "2026",
  learners: {
    enrolled: 3,
    new_last_30_days: 3,
    not_in_class: 2,
    without_parent: 1,
    without_subjects: 2,
    with_login: 0,
    left_last_30_days: 1,
  },
  grades: [
    { grade_code: "G08", label: "Grade 8", learners: 1, classes: 1 },
    { grade_code: "G09", label: "Grade 9", learners: 2, classes: 2 },
  ],
  staff: { teachers: 1, admins: 1, suspended: 0, admins_without_mfa: 1 },
  invitations: { open: 1, expiring_soon: 0 },
  classes: { active: 3, without_subjects: 2, full: 1, learners_placed: 1 },
  parents: { records: 1, with_account: 0 },
  subjects_offered: 1,
  activity: { last_7_days: 12, last_change_at: "2026-11-30T07:00:00Z" },
};

const parsed = () => parseSchoolSummary(RAW);

beforeEach(() => {
  vi.clearAllMocks();
  endDemo();
  store.clearDemoData();
});

describe("school dashboard rules", () => {
  it("reads the database's JSON, defaulting anything missing", () => {
    const s = parsed();
    expect(s.academicYear).toBe("2026");
    expect(s.learners.notInClass).toBe(2);
    expect(s.grades[1]).toEqual({ gradeCode: "G09", label: "Grade 9", learners: 2, classes: 2 });
    expect(s.staff.adminsWithoutMfa).toBe(1);

    const empty = parseSchoolSummary(undefined);
    expect(empty.academicYear).toBeNull();
    expect(empty.grades).toEqual([]);
    expect(empty.learners.enrolled).toBe(0);
  });

  it("lists what needs attention, most urgent first, in plain words", () => {
    const items = schoolAttentionItems(parsed());
    expect(items.map((i) => i.id)).toEqual([
      "admin-mfa",
      "not-in-class",
      "without-parent",
      "class-subjects",
      "learner-subjects",
    ]);
    expect(items.find((i) => i.id === "not-in-class")).toMatchObject({
      text: "2 learners are not in a class yet.",
      to: "/school/classes",
    });
    expect(items.find((i) => i.id === "without-parent")!.text).toBe(
      "1 learner has no active parent or guardian linked.",
    );
  });

  it("asks for an academic year when none is current", () => {
    const s: SchoolSummary = { ...parsed(), academicYear: null };
    expect(schoolAttentionItems(s).map((i) => i.id)).toContain("no-year");
  });

  it("has nothing to flag at a tidy school", () => {
    const s = parsed();
    const tidy: SchoolSummary = {
      ...s,
      learners: { ...s.learners, notInClass: 0, withoutParent: 0, withoutSubjects: 0 },
      staff: { ...s.staff, adminsWithoutMfa: 0 },
      classes: { ...s.classes, withoutSubjects: 0 },
    };
    expect(schoolAttentionItems(tidy)).toEqual([]);
  });
});

describe("demo school summary", () => {
  it("is only for that school's admins", async () => {
    startDemo("teacher");
    await expect(store.schoolSummary(GREENRIDGE)).rejects.toMatchObject({ code: "42501" });
    startDemo("school_admin");
    await expect(store.schoolSummary(RIVERSIDE)).rejects.toMatchObject({ code: "42501" });
  });

  it("counts Greenridge's sample data, and nothing from other schools", async () => {
    startDemo("school_admin");
    const s = await store.schoolSummary(GREENRIDGE);
    expect(s.learners.enrolled).toBeGreaterThan(0);
    expect(s.staff.admins).toBeGreaterThan(0);
    expect(s.grades.length).toBeGreaterThan(0);
    expect(s.grades.reduce((sum, g) => sum + g.learners, 0)).toBe(s.learners.enrolled);
    expect(JSON.stringify(s)).not.toContain("@");
    expect(JSON.stringify(s)).not.toContain("Khumalo");
  });
});

async function renderPage() {
  const root = createRootRoute({ component: () => <Outlet /> });
  const page = createRoute({ getParentRoute: () => root, path: "/school", component: SchoolHome });
  const router = createRouter({
    routeTree: root.addChildren([page]),
    history: createMemoryHistory({ initialEntries: ["/school"] }),
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  await screen.findByRole("heading", { name: "School overview", level: 1 });
}

describe("School → Home", () => {
  it("shows the school's numbers, what needs attention and learners by grade", async () => {
    lib.loadSchoolSummary.mockResolvedValue(parsed());
    await renderPage();

    const metrics = await screen.findByRole("region", { name: "School summary" });
    expect(within(metrics).getByText("Learners enrolled")).toBeInTheDocument();
    expect(within(metrics).getByText("Classes in 2026")).toBeInTheDocument();
    expect(within(metrics).getByText("1 learner placed")).toBeInTheDocument();
    expect(lib.loadSchoolSummary).toHaveBeenCalledWith("s1");

    const attention = screen.getByRole("region", { name: "Needs attention" });
    expect(within(attention).getByText("2 learners are not in a class yet.")).toBeInTheDocument();
    expect(within(attention).getAllByRole("link", { name: "Open Classes" })[0]).toHaveAttribute(
      "href",
      "/school/classes",
    );

    const grades = screen.getByRole("region", { name: "Learners by grade" });
    expect(within(grades).getByRole("cell", { name: "Grade 9" })).toBeInTheDocument();

    expect(screen.getByRole("region", { name: "Attendance" })).toHaveTextContent(
      "Attendance isn't recorded yet",
    );
    expect(screen.getByRole("region", { name: "Academic results" })).toHaveTextContent(
      "No results to summarise yet",
    );
    expect(screen.getByRole("link", { name: /Learners Register learners/ })).toBeInTheDocument();
  });

  it("says plainly when the database update isn't applied yet", async () => {
    lib.loadSchoolSummary.mockRejectedValue({ code: "PGRST202" });
    await renderPage();
    expect(await screen.findByText("Your school's numbers didn't load")).toBeInTheDocument();
    expect(screen.getByText(/isn't switched on in the database yet/)).toBeInTheDocument();
    // The links to manage the school still work.
    expect(screen.getByRole("heading", { name: "Manage your school" })).toBeInTheDocument();
  });
});
