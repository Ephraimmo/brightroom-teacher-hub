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

import { LearnHome } from "@/components/learn/learn-home";
import {
  greetingName,
  parseLearningOverview,
  teachersLine,
  termProgress,
  type LearningOverview,
} from "@/domain/learner-dashboard";
import { endDemo, startDemo } from "@/demo/demo-session";
import * as store from "@/demo/demo-store";

const lib = vi.hoisted(() => ({ loadLearningOverview: vi.fn() }));
vi.mock("@/lib/learner-dashboard", () => lib);
vi.mock("@/components/auth/auth-provider", () => ({
  useAuth: () => ({ user: { id: "l1", email: "ayanda@example.test" }, isLoading: false }),
}));
vi.mock("@/hooks/use-user-roles", () => ({
  useUserRoles: () => ({ isLoading: false, isError: false, data: [{ role: "learner" }] }),
}));
vi.mock("@/hooks/use-sign-out", () => ({ useSignOut: () => ({ signOut: vi.fn(), error: null }) }));

/** What my_learning_overview() returns (snake_case JSON). */
const RAW = {
  generated_at: "2026-11-30T08:00:00Z",
  learner: {
    first_name: "Ayanda",
    preferred_name: null,
    learner_number: "LB26-000123-4",
    grade_label: "Grade 9",
  },
  schools: [
    {
      institution_id: "s1",
      name: "Greenridge Learning Centre",
      class_name: "9A",
      academic_year: "2026",
      term: { number: 4, starts_on: "2026-10-13", ends_on: "2026-12-09" },
      next_term: null,
      subjects: [
        { code: "MATH", name: "Mathematics", teachers: ["Amina Dlamini"] },
        { code: "NS", name: "Natural Sciences", teachers: [] },
      ],
    },
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
  endDemo();
  store.clearDemoData();
});

describe("learner dashboard rules", () => {
  it("reads the database's answer; nothing means no learner record", () => {
    const o = parseLearningOverview(RAW)!;
    expect(o.learner.learnerNumber).toBe("LB26-000123-4");
    expect(o.schools[0]).toMatchObject({ className: "9A", term: { number: 4 }, nextTerm: null });
    expect(o.schools[0]!.subjects[0]).toEqual({
      code: "MATH",
      name: "Mathematics",
      teachers: ["Amina Dlamini"],
    });
    expect(parseLearningOverview(null)).toBeNull();
  });

  it("greets by preferred name when there is one", () => {
    const o = parseLearningOverview(RAW)!;
    expect(greetingName(o)).toBe("Ayanda");
    expect(greetingName({ ...o, learner: { ...o.learner, preferredName: "Ayo" } })).toBe("Ayo");
  });

  it("works out where today falls in the term, in South African dates", () => {
    const term = { number: 4, startsOn: "2026-10-13", endsOn: "2026-12-09" };
    // 30 Nov 2026 at 23:30 UTC is already 1 Dec in South Africa.
    expect(termProgress(term, new Date("2026-11-30T21:30:00Z"))).toEqual({
      daysLeft: 9,
      percent: 84,
    });
    expect(termProgress(term, new Date("2026-11-30T23:30:00Z")).daysLeft).toBe(8);
    expect(termProgress(term, new Date("2026-12-09T08:00:00Z"))).toEqual({
      daysLeft: 0,
      percent: 100,
    });
  });

  it("names the teachers in plain words", () => {
    expect(teachersLine([])).toBe("Teacher not assigned yet");
    expect(teachersLine(["Amina Dlamini"])).toBe("Taught by Amina Dlamini");
    expect(teachersLine(["A", "B", "C"])).toBe("Taught by A, B and C");
  });
});

describe("demo learning overview", () => {
  it("shows the demo learner only their own record", async () => {
    startDemo("learner");
    const o = await store.myLearningOverview();
    expect(o?.learner.firstName).toBe("Ayanda");
    expect(o?.schools.map((s) => s.name)).toEqual(["Greenridge Learning Centre"]);
    const text = JSON.stringify(o);
    expect(text).not.toContain("@");
    expect(text).not.toContain("Lwazi");
  });

  it("is empty for people without a learner record", async () => {
    startDemo("teacher");
    expect(await store.myLearningOverview()).toBeNull();
    startDemo("parent");
    expect(await store.myLearningOverview()).toBeNull();
  });
});

async function renderPage() {
  const root = createRootRoute({ component: () => <Outlet /> });
  const page = createRoute({ getParentRoute: () => root, path: "/learn", component: LearnHome });
  const router = createRouter({
    routeTree: root.addChildren([page]),
    history: createMemoryHistory({ initialEntries: ["/learn"] }),
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

describe("My learning", () => {
  it("shows the learner's class, term and subjects with their teachers", async () => {
    lib.loadLearningOverview.mockResolvedValue(parseLearningOverview(RAW) as LearningOverview);
    await renderPage();
    expect(await screen.findByRole("heading", { name: "Hello, Ayanda", level: 1 })).toBeVisible();
    expect(screen.getByRole("region", { name: "My details" })).toHaveTextContent("LB26-000123-4");
    const school = screen.getByRole("region", { name: "Greenridge Learning Centre" });
    expect(school).toHaveTextContent("9A");
    expect(screen.getByRole("region", { name: "Term" })).toHaveTextContent("Term 4");
    const subjects = screen.getByRole("list", { name: "My subjects" });
    expect(within(subjects).getByRole("listitem", { name: "Mathematics" })).toHaveTextContent(
      "Taught by Amina Dlamini",
    );
    expect(within(subjects).getByRole("listitem", { name: "Natural Sciences" })).toHaveTextContent(
      "Teacher not assigned yet",
    );
    expect(screen.getByRole("region", { name: "Still being built" })).toHaveTextContent("Homework");
  });

  it("explains when no learner record is linked", async () => {
    lib.loadLearningOverview.mockResolvedValue(null);
    await renderPage();
    expect(
      await screen.findByText("No learner record is linked to your account"),
    ).toBeInTheDocument();
  });

  it("says when the learner isn't enrolled anywhere", async () => {
    const o = parseLearningOverview(RAW)!;
    lib.loadLearningOverview.mockResolvedValue({ ...o, schools: [] });
    await renderPage();
    expect(await screen.findByText("You're not enrolled at a school right now")).toBeVisible();
  });
});
