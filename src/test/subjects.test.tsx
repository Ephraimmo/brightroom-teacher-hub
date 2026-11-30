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

import { SubjectsPage } from "@/components/school/subjects-page";
import type { OfferedSubject } from "@/lib/subjects";

const api = vi.hoisted(() => ({
  listSchoolSubjects: vi.fn(),
  setSubjectOffering: vi.fn(),
  addSchoolSubject: vi.fn(),
  subjectError: () => "error",
}));
vi.mock("@/lib/subjects", () => api);
vi.mock("@/lib/learners", () => ({ listSubjects: () => Promise.resolve([]) }));
vi.mock("@/lib/guardians", () => ({ listGuardians: () => Promise.resolve([]) }));
vi.mock("@/lib/school-settings", () => ({
  getSchoolSettings: () => Promise.resolve({ grades: ["G09", "G10"], policies: {} }),
  listGradeLevels: () =>
    Promise.resolve([
      { code: "G09", label: "Grade 9", phase: "senior" },
      { code: "G10", label: "Grade 10", phase: "fet" },
    ]),
}));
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

const maths: OfferedSubject = {
  code: "MATH",
  name: "Mathematics",
  phases: ["senior", "fet"],
  isOwn: false,
  grades: ["G09"],
  learnerCount: 12,
};
const physics: OfferedSubject = {
  ...maths,
  code: "PHSC",
  name: "Physical Sciences",
  phases: ["fet"],
  grades: [],
};
const robotics: OfferedSubject = {
  ...maths,
  code: "SROB",
  name: "Robotics",
  isOwn: true,
  grades: [],
  learnerCount: 0,
};

function renderPage() {
  const root = createRootRoute({ component: () => <Outlet /> });
  const page = createRoute({
    getParentRoute: () => root,
    path: "/school/subjects",
    component: SubjectsPage,
  });
  const settings = createRoute({
    getParentRoute: () => root,
    path: "/school/settings",
    component: () => null,
  });
  const router = createRouter({
    routeTree: root.addChildren([page, settings]),
    history: createMemoryHistory({ initialEntries: ["/school/subjects"] }),
  });
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  api.listSchoolSubjects.mockResolvedValue([maths, physics, robotics]);
  api.setSubjectOffering.mockResolvedValue(undefined);
});

describe("School → Subjects", () => {
  it("offers CAPS subjects only in their own phase", async () => {
    renderPage();
    const row = await screen.findByRole("listitem", { name: "Mathematics" });
    expect(within(row).getByLabelText("Grade 9")).toBeChecked();
    expect(within(row).getByText("12 learners take it")).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Show"), {});
    fireEvent.change(screen.getByLabelText("Show"), { target: { value: "all" } });
    const physicsRow = screen.getByRole("listitem", { name: "Physical Sciences" });
    expect(within(physicsRow).queryByLabelText("Grade 9")).not.toBeInTheDocument();
    expect(within(physicsRow).getByLabelText("Grade 10")).toBeInTheDocument();
  });

  it("saves a change to the grades", async () => {
    renderPage();
    const row = await screen.findByRole("listitem", { name: "Robotics" });
    fireEvent.click(within(row).getByLabelText("Grade 10"));
    fireEvent.click(within(row).getByRole("button", { name: "Save Robotics" }));
    await waitFor(() => expect(api.setSubjectOffering).toHaveBeenCalledWith("s1", "SROB", ["G10"]));
    expect(await within(row).findByText("Saved.")).toBeInTheDocument();
  });
});
