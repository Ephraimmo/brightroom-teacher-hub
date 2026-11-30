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

import { LearnerImportPage } from "@/components/school/learner-import-page";
import { IMPORT_COLUMNS, toCsv } from "@/domain/learner-import";

const api = vi.hoisted(() => ({
  startImport: vi.fn(),
  importRows: vi.fn(),
  listImports: vi.fn(),
  importReport: vi.fn(),
}));
vi.mock("@/lib/learner-import", () => api);
vi.mock("@/lib/learners", () => ({
  listSubjects: () =>
    Promise.resolve([{ code: "MATH", name: "Mathematics", phases: ["intermediate"] }]),
}));
vi.mock("@/lib/guardians", () => ({ listGuardians: () => Promise.resolve([]) }));
vi.mock("@/lib/school-settings", () => ({
  getSchoolSettings: () => Promise.resolve({ grades: ["G04"], policies: {} }),
  listGradeLevels: () =>
    Promise.resolve([{ code: "G04", label: "Grade 4", phase: "intermediate" }]),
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

function renderPage() {
  const rootRoute = createRootRoute({ component: () => <Outlet /> });
  const routes = [
    createRoute({
      getParentRoute: () => rootRoute,
      path: "/school/learners/import",
      component: LearnerImportPage,
    }),
    createRoute({
      getParentRoute: () => rootRoute,
      path: "/school/learners",
      component: () => <p>list</p>,
    }),
  ];
  const router = createRouter({
    routeTree: rootRoute.addChildren(routes),
    history: createMemoryHistory({ initialEntries: ["/school/learners/import"] }),
  });
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

const row = (v: Record<string, string>) => IMPORT_COLUMNS.map((c) => v[c.key] ?? "");
const learner = {
  firstName: "Ayanda",
  lastName: "Khumalo",
  dateOfBirth: "2016-03-14",
  grade: "Grade 4",
  subjects: "Mathematics",
  guardianFirstName: "Mpho",
  guardianLastName: "Khumalo",
  guardianRelationship: "Mother",
  guardianEmail: "mpho@example.test",
  consent: "Yes",
};
const csvFile = (rows: string[][]) =>
  new File([toCsv([IMPORT_COLUMNS.map((c) => c.header), ...rows])], "term1.csv", {
    type: "text/csv",
  });

beforeEach(() => {
  vi.clearAllMocks();
  api.listImports.mockResolvedValue([]);
});

describe("School → Learners → Import", () => {
  it("previews problems, imports the good rows, and reports", async () => {
    api.startImport.mockResolvedValue("imp1");
    api.importRows.mockResolvedValue([
      {
        line: 2,
        status: "created",
        learnerNumber: "LB26-000001-8",
        linkCode: "GRNR-TJ26",
        error: null,
      },
    ]);
    renderPage();
    const input = await screen.findByLabelText("Choose a spreadsheet");
    fireEvent.change(input, {
      target: {
        files: [
          csvFile([row(learner), row({ ...learner, firstName: "Lwazi", grade: "Grade 12" })]),
        ],
      },
    });
    expect(await screen.findByText("1 ready")).toBeInTheDocument();
    expect(screen.getByText("1 with problems")).toBeInTheDocument();
    const problems = screen.getByRole("list", { name: "Rows with problems" });
    expect(within(problems).getByText(/Line 3: Lwazi Khumalo/)).toBeInTheDocument();
    expect(
      within(problems).getByText(/Grade "Grade 12" isn't one your school offers/),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Import 1 learner" }));
    expect(await screen.findByText("1 learner imported.")).toBeInTheDocument();
    expect(api.startImport).toHaveBeenCalledWith("s1", "term1.csv", 2, [3]);
    expect(api.importRows).toHaveBeenCalledWith(
      "imp1",
      [expect.objectContaining({ line: 2, firstName: "Ayanda", gradeCode: "G04" })],
      true,
    );
    expect(screen.getByText(/only place the parent link codes are shown/)).toBeInTheDocument();
  });

  it("explains missing columns and unreadable files", async () => {
    renderPage();
    const input = await screen.findByLabelText("Choose a spreadsheet");
    fireEvent.change(input, {
      target: { files: [new File(["Name,Grade\r\nAyanda,4\r\n"], "x.csv", { type: "text/csv" })] },
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /columns are missing: Surname, Date of birth/,
    );
    fireEvent.change(input, { target: { files: [new File(["x"], "old.xls")] } });
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(/Old .xls files/));
  });
});
