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

import { ClassesPage, ClassPage } from "@/components/school/classes-page";
import { classError, classFill, validateClass, EMPTY_CLASS } from "@/domain/classes";
import type { ClassListEntry, SchoolClass } from "@/lib/classes";
import type { LearnerSummary } from "@/lib/learners";

const api = vi.hoisted(() => ({
  listClasses: vi.fn(),
  saveClass: vi.fn(),
  setClassStatus: vi.fn(),
  assignToClass: vi.fn(),
  promoteClass: vi.fn(),
  classList: vi.fn(),
  learnerClassHistory: vi.fn(),
}));
vi.mock("@/lib/classes", () => api);
const learnersApi = vi.hoisted(() => ({ listLearners: vi.fn(), listSubjects: vi.fn() }));
vi.mock("@/lib/learners", () => learnersApi);
vi.mock("@/lib/guardians", () => ({ listGuardians: () => Promise.resolve([]) }));
vi.mock("@/lib/school-settings", () => ({
  getSchoolSettings: () => Promise.resolve({ grades: ["G09", "G10"], policies: {} }),
  listGradeLevels: () =>
    Promise.resolve([
      { code: "G09", label: "Grade 9", phase: "senior" },
      { code: "G10", label: "Grade 10", phase: "fet" },
    ]),
  getAcademicPeriods: () =>
    Promise.resolve([
      {
        id: "y27",
        label: "2027",
        startsOn: "2027-01-13",
        endsOn: "2027-12-08",
        isCurrent: false,
        terms: [],
      },
      {
        id: "y26",
        label: "2026",
        startsOn: "2026-01-14",
        endsOn: "2026-12-09",
        isCurrent: true,
        terms: [],
      },
    ]),
}));
vi.mock("@/lib/subjects", () => ({
  listSchoolSubjects: () => Promise.reject({ code: "PGRST202" }),
  classSubjects: () => Promise.resolve([]),
  setClassSubjects: vi.fn(),
  applyClassSubjects: vi.fn(),
  subjectError: () => "error",
}));
vi.mock("@/lib/teaching", () => ({
  classTeaching: () => Promise.resolve([]),
  assignTeacher: vi.fn(),
  endTeaching: vi.fn(),
  teachingError: () => "error",
}));
vi.mock("@/lib/staff", () => ({ listStaff: () => Promise.resolve([]) }));
vi.mock("@/lib/schools", () => ({
  myInstitutions: () =>
    Promise.resolve([
      { institutionId: "s1", name: "Greenridge", role: "school_admin", title: null },
    ]),
}));
vi.mock("@/components/auth/auth-provider", () => ({
  useAuth: () => ({ user: { id: "a1", email: "head@greenridge.test" }, isLoading: false }),
}));
vi.mock("@/hooks/use-user-roles", () => ({
  useUserRoles: () => ({ isLoading: false, isError: false, data: [{ role: "school_admin" }] }),
}));
vi.mock("@/hooks/use-sign-out", () => ({ useSignOut: () => ({ signOut: vi.fn(), error: null }) }));

const nineA: SchoolClass = {
  id: "c9a",
  name: "9A",
  gradeCode: "G09",
  academicYearId: "y26",
  academicYear: "2026",
  yearIsCurrent: true,
  capacity: 35,
  room: "B14",
  status: "active",
  learnerCount: 1,
};
const tenA: SchoolClass = {
  ...nineA,
  id: "c10a",
  name: "10A",
  gradeCode: "G10",
  academicYearId: "y27",
  academicYear: "2027",
  yearIsCurrent: false,
  learnerCount: 0,
};

const ayanda: ClassListEntry = {
  learnerId: "l1",
  learnerNumber: "LB26-004201-3",
  firstName: "Ayanda",
  lastName: "Khumalo",
  preferredName: null,
  gradeCode: "G09",
  startedOn: "2026-04-08",
  endedOn: null,
  endedReason: null,
};
const summary = (id: string, first: string, className: string | null): LearnerSummary => ({
  id,
  learnerNumber: "LB26-000000-0",
  firstName: first,
  lastName: "Khumalo",
  preferredName: null,
  dateOfBirth: "2012-01-01",
  gradeCode: "G09",
  category: "school_learner",
  learningMode: "in_person",
  enrolled: true,
  guardianCount: 1,
  subjectCount: 3,
  hasLogin: false,
  classId: className ? "cx" : null,
  className,
});

function renderAt(path: string) {
  const rootRoute = createRootRoute({ component: () => <Outlet /> });
  const list = createRoute({
    getParentRoute: () => rootRoute,
    path: "/school/classes",
    component: ClassesPage,
  });
  const one = createRoute({
    getParentRoute: () => rootRoute,
    path: "/school/classes/$classId",
    component: function One() {
      const { classId } = one.useParams();
      return <ClassPage classId={classId} />;
    },
  });
  const learner = createRoute({
    getParentRoute: () => rootRoute,
    path: "/school/learners/$learnerId",
    component: () => <p>learner</p>,
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([list, one, learner]),
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

const change = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });

beforeEach(() => {
  vi.clearAllMocks();
  api.listClasses.mockResolvedValue([tenA, nineA]);
  api.classList.mockResolvedValue([
    ayanda,
    {
      ...ayanda,
      learnerId: "l9",
      firstName: "Jason",
      lastName: "Adams",
      startedOn: "2026-01-14",
      endedOn: "2026-09-30",
      endedReason: "Moved away",
    },
  ]);
  learnersApi.listLearners.mockResolvedValue([
    summary("l1", "Ayanda", "9A"),
    summary("l2", "Lwazi", "9B"),
    summary("l3", "Kea", null),
  ]);
  learnersApi.listSubjects.mockResolvedValue([]);
});

describe("class rules", () => {
  it("checks the form", () => {
    expect(Object.keys(validateClass(EMPTY_CLASS)).sort()).toEqual([
      "academicYearId",
      "gradeCode",
      "name",
    ]);
    expect(
      validateClass({
        ...EMPTY_CLASS,
        name: "9A",
        gradeCode: "G09",
        academicYearId: "y",
        capacity: "0",
      }).capacity,
    ).toBeDefined();
    expect(classFill(31, 35)).toBe("31 of 35 places");
    expect(classError({ code: "LBR88", hint: "full" }).message).toMatch(/capacity/);
    expect(classError({ code: "LBR86" }).field).toBe("name");
  });
});

describe("School → Classes", () => {
  it("groups classes by year, current year marked", async () => {
    renderAt("/school/classes");
    const year = await screen.findByRole("region", { name: "Classes 2026" });
    expect(within(year).getByText("Current year")).toBeInTheDocument();
    expect(within(year).getByRole("listitem", { name: "Class 9A" })).toHaveTextContent(
      "Grade 9 · 1 of 35 places · Room B14",
    );
  });

  it("adds a class in the current year by default", async () => {
    api.saveClass.mockResolvedValue("new");
    renderAt("/school/classes");
    const add = await screen.findByRole("button", { name: "Add a class" });
    await waitFor(() => expect(add).toBeEnabled());
    fireEvent.click(add);
    change(screen.getByLabelText(/Class name/), "9C");
    change(screen.getByLabelText(/^Grade/), "G09");
    fireEvent.click(screen.getByRole("button", { name: "Add class" }));
    expect(await screen.findByText("9C added.")).toBeInTheDocument();
    expect(api.saveClass).toHaveBeenCalledWith(
      "s1",
      null,
      expect.objectContaining({ name: "9C", academicYearId: "y26" }),
    );
  });
});

describe("a class page", () => {
  it("lists current and past learners, and adds learners of the same grade", async () => {
    api.assignToClass.mockResolvedValue(2);
    renderAt("/school/classes/c9a");
    const list = await screen.findByRole("list", { name: "Learners in 9A" });
    expect(within(list).getByText("Ayanda Khumalo")).toBeInTheDocument();
    expect(screen.getByText(/Learners who left this class \(1\)/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Add learners" }));
    const picker = screen.getByRole("group", { name: "Add learners to the class" });
    expect(within(picker).queryByText(/Ayanda/)).not.toBeInTheDocument();
    expect(within(picker).getByText(/now in 9B/)).toBeInTheDocument();
    fireEvent.click(within(picker).getByLabelText(/Lwazi/));
    fireEvent.click(within(picker).getByLabelText(/Kea/));
    fireEvent.click(within(picker).getByRole("button", { name: "Add 2 to 9A" }));
    await waitFor(() =>
      expect(api.assignToClass).toHaveBeenCalledWith("s1", ["l2", "l3"], "c9a", ""),
    );
  });

  it("promotes into a class in a later year", async () => {
    api.promoteClass.mockResolvedValue(1);
    renderAt("/school/classes/c9a");
    change(await screen.findByLabelText("Move everyone to"), "c10a");
    fireEvent.click(screen.getByRole("button", { name: "Promote 1 learner" }));
    expect(await screen.findByText("1 learner promoted.")).toBeInTheDocument();
    expect(api.promoteClass).toHaveBeenCalledWith("c9a", "c10a");
  });
});
