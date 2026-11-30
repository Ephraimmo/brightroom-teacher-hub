import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ClassTeachingPanel } from "@/components/school/class-teaching-panel";
import type { LearnerOptions } from "@/components/school/use-learner-options";
import { TeacherMyClasses } from "@/components/teacher/teacher-my-classes";
import type { ClassTeaching, MyTeaching } from "@/lib/teaching";

const api = vi.hoisted(() => ({
  classTeaching: vi.fn(),
  assignTeacher: vi.fn(),
  endTeaching: vi.fn(),
  myTeaching: vi.fn(),
  myClassList: vi.fn(),
  teachingError: (e: { code?: string }) => (e.code === "LBR97" ? "already has a lead" : "error"),
}));
vi.mock("@/lib/teaching", () => api);
vi.mock("@/lib/staff", () => ({
  listStaff: () =>
    Promise.resolve([
      { membershipId: "m1", fullName: "Amina Dlamini", email: "amina@x.test", status: "active" },
      { membershipId: "m2", fullName: "Priya Naidoo", email: "priya@x.test", status: "suspended" },
    ]),
}));
vi.mock("@/lib/subjects", () => ({ classSubjects: () => Promise.resolve(["MATH"]) }));
vi.mock("@/components/auth/auth-provider", () => ({
  useAuth: () => ({ user: { id: "t1", email: "amina@x.test" }, isLoading: false }),
}));

const options: LearnerOptions = {
  grades: [],
  allGrades: [],
  guardians: [],
  subjects: [
    { code: "MATH", name: "Mathematics", phases: ["senior"] },
    { code: "NS", name: "Natural Sciences", phases: ["senior"] },
  ],
  offeredFor: () => ["MATH", "NS"],
};

const lead: ClassTeaching = {
  id: "a1",
  subjectCode: "MATH",
  subjectName: "Mathematics",
  membershipId: "m1",
  teacherName: "Amina Dlamini",
  teacherEmail: "amina@x.test",
  role: "lead",
  canMark: true,
  startsOn: "2026-01-14",
  endsOn: null,
  endedReason: null,
};

function renderInRouter(node: React.ReactNode) {
  const root = createRootRoute({ component: () => <Outlet /> });
  const page = createRoute({ getParentRoute: () => root, path: "/", component: () => node });
  const learner = createRoute({
    getParentRoute: () => root,
    path: "/teach/learners/$learnerId",
    component: () => null,
  });
  const router = createRouter({
    routeTree: root.addChildren([page, learner]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

beforeEach(() => vi.clearAllMocks());

describe("who teaches a class", () => {
  it("lists teachers and assigns from active staff and the class's subjects", async () => {
    api.classTeaching.mockResolvedValue([lead]);
    api.assignTeacher.mockRejectedValue({ code: "LBR97" });
    renderInRouter(
      <ClassTeachingPanel
        classId="c9a"
        className="9A"
        gradeCode="G09"
        institutionId="s1"
        options={options}
      />,
    );
    expect(
      await screen.findByRole("listitem", { name: "Mathematics: Amina Dlamini" }),
    ).toHaveTextContent("Lead teacher");
    const form = screen.getByRole("group", { name: "Assign a teacher" });
    const subject = within(form).getByLabelText("Subject");
    expect(within(subject).queryByText("Natural Sciences")).not.toBeInTheDocument();
    await waitFor(() =>
      expect(within(form).getByLabelText("Teacher")).toHaveTextContent("Amina Dlamini"),
    );
    expect(within(form).getByLabelText("Teacher")).not.toHaveTextContent("Priya");
    fireEvent.change(subject, { target: { value: "MATH" } });
    fireEvent.change(within(form).getByLabelText("Teacher"), { target: { value: "m1" } });
    fireEvent.click(within(form).getByRole("button", { name: "Assign" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("already has a lead");
  });

  it("ends an assignment only with a reason", async () => {
    api.classTeaching.mockResolvedValue([lead]);
    api.endTeaching.mockResolvedValue(true);
    renderInRouter(
      <ClassTeachingPanel
        classId="c9a"
        className="9A"
        gradeCode="G09"
        institutionId="s1"
        options={options}
      />,
    );
    const row = await screen.findByRole("listitem", { name: "Mathematics: Amina Dlamini" });
    fireEvent.click(within(row).getByRole("button", { name: "End" }));
    fireEvent.click(within(row).getByRole("button", { name: "Confirm: end" }));
    expect(await within(row).findByText(/Say why/)).toBeInTheDocument();
    fireEvent.change(within(row).getByLabelText(/Reason/), {
      target: { value: "Moved to Grade 10" },
    });
    fireEvent.click(within(row).getByRole("button", { name: "Confirm: end" }));
    await waitFor(() =>
      expect(api.endTeaching).toHaveBeenCalledWith("a1", null, "Moved to Grade 10"),
    );
  });
});

describe("a teacher's own classes", () => {
  const mine: MyTeaching = {
    id: "a1",
    institutionId: "s1",
    institutionName: "Greenridge",
    classId: "c9a",
    className: "9A",
    gradeCode: "G09",
    subjectCode: "MATH",
    subjectName: "Mathematics",
    role: "lead",
    canMark: true,
    startsOn: "2026-01-14",
    endsOn: null,
    learnerCount: 1,
  };

  it("shows assigned classes and opens a class list", async () => {
    api.myTeaching.mockResolvedValue([
      mine,
      { ...mine, id: "a2", startsOn: "2099-01-01", className: "10A" },
    ]);
    api.myClassList.mockResolvedValue([
      {
        learnerId: "l1",
        learnerNumber: "LB26-004201-3",
        firstName: "Ayanda",
        lastName: "Khumalo",
        preferredName: null,
      },
    ]);
    renderInRouter(<TeacherMyClasses />);
    const card = await screen.findByRole("listitem", { name: "9A Mathematics" });
    fireEvent.click(within(card).getByRole("button", { name: "Class list" }));
    expect(await within(card).findByText(/Ayanda Khumalo/)).toBeInTheDocument();
    const upcoming = screen.getByRole("listitem", { name: "10A Mathematics" });
    expect(within(upcoming).getByText(/Starts/)).toBeInTheDocument();
    expect(within(upcoming).queryByRole("button", { name: "Class list" })).not.toBeInTheDocument();
  });

  it("says so when nothing is assigned", async () => {
    api.myTeaching.mockResolvedValue([]);
    renderInRouter(<TeacherMyClasses />);
    expect(await screen.findByText("No classes assigned yet")).toBeInTheDocument();
  });
});
