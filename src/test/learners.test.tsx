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

import { LearnerPage, LearnersPage, NewLearnerPage } from "@/components/school/learners-page";
import {
  ageOn,
  EMPTY_LEARNER,
  learnerError,
  learnerMatches,
  subjectsForGrade,
  validateLearner,
  type LearnerForm,
} from "@/domain/learners";
import type { Guardian } from "@/lib/guardians";
import type { LearnerDetail, LearnerSummary } from "@/lib/learners";

const api = vi.hoisted(() => ({
  listLearners: vi.fn(),
  getLearner: vi.fn(),
  registerLearner: vi.fn(),
  updateLearner: vi.fn(),
  setLearnerEnrolment: vi.fn(),
  listSubjects: vi.fn(),
  myChildren: vi.fn(),
}));
vi.mock("@/lib/learners", () => api);
const guardiansApi = vi.hoisted(() => ({ listGuardians: vi.fn() }));
vi.mock("@/lib/guardians", () => guardiansApi);
vi.mock("@/lib/school-settings", () => ({
  getSchoolSettings: () => Promise.resolve({ grades: ["G04", "G10"], policies: {} }),
  listGradeLevels: () =>
    Promise.resolve([
      { code: "G04", label: "Grade 4", phase: "intermediate" },
      { code: "G10", label: "Grade 10", phase: "fet" },
      { code: "G12", label: "Grade 12", phase: "fet" },
    ]),
}));
vi.mock("@/lib/subjects", () => ({
  listSchoolSubjects: () => Promise.reject({ code: "PGRST202" }),
  classSubjects: () => Promise.resolve([]),
  setClassSubjects: vi.fn(),
  applyClassSubjects: vi.fn(),
  subjectError: () => "error",
}));
vi.mock("@/lib/schools", () => ({
  myInstitutions: () =>
    Promise.resolve([
      { institutionId: "s1", name: "Sunrise Primary", role: "school_admin", title: null },
    ]),
}));
vi.mock("@/components/auth/auth-provider", () => ({
  useAuth: () => ({ user: { id: "a1", email: "head@sunrise.test" }, isLoading: false }),
}));
vi.mock("@/hooks/use-user-roles", () => ({
  useUserRoles: () => ({ isLoading: false, isError: false, data: [{ role: "school_admin" }] }),
}));
vi.mock("@/hooks/use-sign-out", () => ({ useSignOut: () => ({ signOut: vi.fn(), error: null }) }));

const SUBJECTS = [
  { code: "HL", name: "Home Language", phases: ["intermediate", "fet"] },
  { code: "MATH", name: "Mathematics", phases: ["intermediate", "fet"] },
  { code: "NST", name: "Natural Sciences and Technology", phases: ["intermediate"] },
  { code: "PHSC", name: "Physical Sciences", phases: ["fet"] },
];

const mpho: Guardian = {
  id: "g1",
  firstName: "Mpho",
  lastName: "Dlamini",
  relationship: "mother",
  email: "mpho@example.test",
  phone: null,
  language: "zu",
  contactEmail: true,
  contactSms: false,
  contactWhatsapp: false,
  status: "active",
  hasAccount: true,
};

const ayanda: LearnerSummary = {
  id: "l1",
  learnerNumber: "LB26-000001-8",
  firstName: "Ayanda",
  lastName: "Dlamini",
  preferredName: null,
  dateOfBirth: "2016-03-14",
  gradeCode: "G04",
  category: "school_learner",
  learningMode: "hybrid",
  enrolled: true,
  guardianCount: 1,
  subjectCount: 3,
  hasLogin: false,
  classId: null,
  className: null,
};
const sipho: LearnerSummary = {
  ...ayanda,
  id: "l2",
  learnerNumber: "LB26-000002-6",
  firstName: "Sipho",
  lastName: "Nkosi",
  gradeCode: "G10",
  enrolled: false,
};

const detail: LearnerDetail = {
  ...ayanda,
  homeLanguage: "zu",
  createdAt: "2026-01-14T08:00:00Z",
  guardians: [
    {
      id: "g1",
      firstName: "Mpho",
      lastName: "Dlamini",
      relationship: "mother",
      isPrimary: true,
      hasAccount: true,
      linkedVia: "school",
    },
  ],
  subjects: ["HL", "MATH", "NST"],
  enrolments: [
    {
      status: "active",
      enrolledOn: "2026-01-14",
      endedOn: null,
      endedReason: null,
      academicYear: "2026",
    },
  ],
  consent: { granted: true, recordedAt: "2026-01-14T08:00:00Z", source: "school" },
  history: [
    {
      action: "learner.register",
      occurredAt: "2026-01-14T08:00:00Z",
      actorEmail: "head@sunrise.test",
      reason: null,
      after: null,
    },
  ],
};

const valid: LearnerForm = {
  ...EMPTY_LEARNER,
  firstName: "Ayanda",
  lastName: "Dlamini",
  dateOfBirth: "2016-03-14",
  gradeCode: "G04",
  guardianIds: ["g1"],
  primaryGuardianId: "g1",
  consent: true,
};

describe("learner rules", () => {
  const today = "2026-11-28";

  it("accepts a complete learner and lists what's missing", () => {
    expect(validateLearner(valid, { today })).toEqual({});
    expect(Object.keys(validateLearner(EMPTY_LEARNER, { today })).sort()).toEqual(
      ["consent", "dateOfBirth", "firstName", "gradeCode", "lastName"].sort(),
    );
  });

  it("needs a guardian under 18, but not for adults", () => {
    const noGuardian = { ...valid, guardianIds: [], primaryGuardianId: null };
    expect(validateLearner(noGuardian, { today }).guardians).toBeDefined();
    expect(validateLearner({ ...noGuardian, dateOfBirth: "1990-01-01" }, { today })).toEqual({});
  });

  it("checks age, grade offering and consent only when registering", () => {
    expect(
      validateLearner({ ...valid, dateOfBirth: "2025-01-01" }, { today }).dateOfBirth,
    ).toBeDefined();
    expect(validateLearner(valid, { today, offeredGrades: ["G10"] }).gradeCode).toBeDefined();
    expect(validateLearner({ ...valid, consent: false }, { today, registering: false })).toEqual(
      {},
    );
    expect(ageOn("2016-11-29", today)).toBe(9);
    expect(ageOn("2016-11-28", today)).toBe(10);
  });

  it("offers FET subjects for matric rewrites", () => {
    const fet = subjectsForGrade(SUBJECTS, { code: "MATRIC_REWRITE", label: "", phase: "adult" });
    expect(fet.map((s) => s.code)).toEqual(["HL", "MATH", "PHSC"]);
  });

  it("finds learners by name or number", () => {
    expect(learnerMatches(ayanda, "ayan")).toBe(true);
    expect(learnerMatches(ayanda, "lb26 000001")).toBe(true);
    expect(learnerMatches(ayanda, "nkosi")).toBe(false);
  });

  it("maps database refusals to fields", () => {
    expect(learnerError({ code: "LBR72", hint: "grade" }).field).toBe("gradeCode");
    expect(learnerError({ code: "LBR71", hint: "LB26-000001-8" }).message).toContain(
      "LB26-000001-8",
    );
    expect(learnerError({ code: "LBR74", hint: "guardians" }).field).toBe("guardians");
    expect(learnerError({ code: "42501" }).field).toBeNull();
  });
});

function renderAt(path: string) {
  const rootRoute = createRootRoute({ component: () => <Outlet /> });
  const list = createRoute({
    getParentRoute: () => rootRoute,
    path: "/school/learners",
    component: LearnersPage,
  });
  const create = createRoute({
    getParentRoute: () => rootRoute,
    path: "/school/learners/new",
    component: NewLearnerPage,
  });
  const one = createRoute({
    getParentRoute: () => rootRoute,
    path: "/school/learners/$learnerId",
    component: function One() {
      const { learnerId } = one.useParams();
      return <LearnerPage learnerId={learnerId} />;
    },
  });
  const other = ["/school/settings", "/school/parents"].map((p) =>
    createRoute({ getParentRoute: () => rootRoute, path: p, component: () => <p>{p}</p> }),
  );
  const router = createRouter({
    routeTree: rootRoute.addChildren([list, create, one, ...other]),
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return router;
}

const change = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });

beforeEach(() => {
  vi.clearAllMocks();
  api.listLearners.mockResolvedValue([ayanda, sipho]);
  api.listSubjects.mockResolvedValue(SUBJECTS);
  api.getLearner.mockResolvedValue(detail);
  guardiansApi.listGuardians.mockResolvedValue([mpho]);
});

describe("School → Learners", () => {
  it("lists enrolled learners, with withdrawn ones on request", async () => {
    renderAt("/school/learners");
    const row = await screen.findByRole("listitem", { name: "Ayanda Dlamini" });
    expect(
      within(row).getByText(/LB26-000001-8 · Grade 4 · No class · Hybrid/),
    ).toBeInTheDocument();
    expect(screen.queryByRole("listitem", { name: "Sipho Nkosi" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByLabelText(/Show withdrawn learners \(1\)/));
    expect(screen.getByRole("listitem", { name: "Sipho Nkosi" })).toBeInTheDocument();
  });

  it("registers a learner and opens their page", async () => {
    api.registerLearner.mockResolvedValue({ id: "l9", learnerNumber: "LB26-000009-1" });
    const router = renderAt("/school/learners/new");
    const register = await screen.findByRole("button", { name: "Register learner" });
    fireEvent.click(register);
    expect(
      await screen.findByText(/Confirm the parent or guardian has agreed/),
    ).toBeInTheDocument();
    expect(api.registerLearner).not.toHaveBeenCalled();

    change(screen.getByLabelText(/First name/), "Lerato");
    change(screen.getByLabelText(/Surname/), "Mokoena");
    change(screen.getByLabelText(/Date of birth/), "2016-06-01");
    change(screen.getByLabelText(/^Grade/), "G04");
    fireEvent.click(screen.getByLabelText(/Mpho Dlamini/));
    fireEvent.click(screen.getByLabelText("Mathematics"));
    // Grade 4 doesn't offer Physical Sciences.
    expect(screen.queryByLabelText("Physical Sciences")).not.toBeInTheDocument();
    fireEvent.click(screen.getByLabelText(/has agreed to the school keeping this information/));
    fireEvent.click(register);

    await waitFor(() => expect(router.state.location.pathname).toBe("/school/learners/l9"));
    expect(api.registerLearner).toHaveBeenCalledWith(
      "s1",
      expect.objectContaining({
        firstName: "Lerato",
        gradeCode: "G04",
        guardianIds: ["g1"],
        subjectCodes: ["MATH"],
        consent: true,
      }),
    );
  });

  it("changing the grade drops subjects that no longer fit", async () => {
    renderAt("/school/learners/new");
    change(await screen.findByLabelText(/^Grade/), "G04");
    fireEvent.click(screen.getByLabelText("Natural Sciences and Technology"));
    change(screen.getByLabelText(/^Grade/), "G10");
    expect(screen.queryByLabelText("Natural Sciences and Technology")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Physical Sciences")).not.toBeChecked();
  });

  it("shows a duplicate on the name field", async () => {
    api.registerLearner.mockRejectedValue({ code: "LBR71", hint: "LB26-000001-8" });
    renderAt("/school/learners/new");
    change(await screen.findByLabelText(/First name/), "Ayanda");
    change(screen.getByLabelText(/Surname/), "Dlamini");
    change(screen.getByLabelText(/Date of birth/), "2016-03-14");
    change(screen.getByLabelText(/^Grade/), "G04");
    fireEvent.click(screen.getByLabelText(/Mpho Dlamini/));
    fireEvent.click(screen.getByLabelText(/has agreed to the school keeping this information/));
    fireEvent.click(screen.getByRole("button", { name: "Register learner" }));
    expect(
      await screen.findByText(/already registered at your school \(LB26-000001-8\)/),
    ).toBeInTheDocument();
  });
});

describe("a learner's page", () => {
  it("shows details, family, subjects, enrolment and history", async () => {
    renderAt("/school/learners/l1");
    expect(await screen.findByRole("heading", { name: "Ayanda Dlamini" })).toBeInTheDocument();
    expect(screen.getByText("LB26-000001-8")).toBeInTheDocument();
    const family = screen.getByRole("region", { name: "Parents and guardians" });
    expect(within(family).getByText(/Mother · Main contact · Has an account/)).toBeInTheDocument();
    const subjects = screen.getByRole("region", { name: "Subjects" });
    expect(within(subjects).getByText("Natural Sciences and Technology")).toBeInTheDocument();
    expect(
      within(screen.getByRole("region", { name: "History" })).getByText("Registered"),
    ).toBeInTheDocument();
  });

  it("edits without asking for consent again", async () => {
    api.updateLearner.mockResolvedValue(true);
    renderAt("/school/learners/l1");
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    expect(screen.queryByText(/has agreed to the school keeping/)).not.toBeInTheDocument();
    change(screen.getByLabelText(/Preferred name/), "Ayo");
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText("Changes saved.")).toBeInTheDocument();
    expect(api.updateLearner).toHaveBeenCalledWith(
      "l1",
      "s1",
      expect.objectContaining({ preferredName: "Ayo", subjectCodes: ["HL", "MATH", "NST"] }),
    );
  });

  it("withdraws only with a reason", async () => {
    api.setLearnerEnrolment.mockResolvedValue(true);
    renderAt("/school/learners/l1");
    const enrolment = await screen.findByRole("region", { name: "Enrolment" });
    fireEvent.click(within(enrolment).getByRole("button", { name: "Withdraw" }));
    fireEvent.click(within(enrolment).getByRole("button", { name: "Confirm: withdraw" }));
    expect(await within(enrolment).findByText(/Say why/)).toBeInTheDocument();
    change(within(enrolment).getByLabelText(/^Reason/), "Moved to Durban");
    fireEvent.click(within(enrolment).getByRole("button", { name: "Confirm: withdraw" }));
    await waitFor(() =>
      expect(api.setLearnerEnrolment).toHaveBeenCalledWith("l1", "s1", false, "Moved to Durban"),
    );
  });
});
