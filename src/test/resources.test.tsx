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
import type { ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { MyResourcesPage } from "@/components/resources/my-resources";
import { ResourceLibraryPage } from "@/components/resources/resource-library";
import {
  EMPTY_RESOURCE,
  resourceContext,
  resourceProblem,
  splitTarget,
  targetKey,
  validateResource,
} from "@/domain/resources";
import { GREENRIDGE } from "@/demo/demo-data";
import { endDemo, startDemo } from "@/demo/demo-session";
import * as store from "@/demo/demo-store";

// Demo mode must never reach the database.
vi.mock("@/integrations/supabase/client", () => {
  const boom = () => {
    throw new Error("demo mode called the database");
  };
  return {
    supabase: {
      rpc: boom,
      from: boom,
      storage: { from: boom },
      auth: {
        getUser: () => Promise.resolve({ data: { user: null }, error: null }),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => undefined } } }),
        signOut: () => Promise.resolve({ error: null }),
      },
    },
  };
});
const role = vi.hoisted(() => ({ current: "teacher" }));
vi.mock("@/components/auth/auth-provider", () => ({
  useAuth: () => ({ user: { id: "demo", email: "demo@demo.learnbridge.test" }, isLoading: false }),
}));
vi.mock("@/hooks/use-user-roles", () => ({
  useUserRoles: () => ({ isLoading: false, isError: false, data: [{ role: role.current }] }),
}));
vi.mock("@/hooks/use-sign-out", () => ({ useSignOut: () => ({ signOut: vi.fn(), error: null }) }));

const code = async (p: Promise<unknown>) => {
  try {
    await p;
    return "no error";
  } catch (e) {
    const err = e as { code?: string; hint?: string };
    return `${err.code}:${err.hint ?? ""}`;
  }
};

beforeEach(() => {
  endDemo();
  store.clearDemoData();
  try {
    window.localStorage?.clear();
  } catch {
    // No storage in this test environment.
  }
});

describe("resource rules", () => {
  it("checks a form like the database does", () => {
    const ok = { ...EMPTY_RESOURCE, title: "Algebra notes", target: targetKey("G09", "MATH") };
    expect(validateResource(ok)).toEqual({});
    expect(Object.keys(validateResource({ ...ok, title: "ab" }))).toEqual(["title"]);
    expect(Object.keys(validateResource({ ...ok, target: "" }))).toEqual(["subject"]);
    expect(Object.keys(validateResource({ ...ok, linkUrl: "javascript:alert(1)" }))).toEqual([
      "link_url",
    ]);
    expect(validateResource({ ...ok, linkUrl: "https://example.test/a.pdf" })).toEqual({});
  });

  it("reads grade and subject choices and database refusals", () => {
    expect(splitTarget("G09|MATH")).toEqual({ gradeCode: "G09", subjectCode: "MATH" });
    expect(splitTarget("")).toBeNull();
    expect(resourceProblem({ code: "LBRR1", hint: "link_url" })).toEqual({ field: "link_url" });
    expect(resourceProblem({ code: "LBRR2" })).toEqual({ field: "subject" });
    expect(resourceProblem({ code: "LBRR4" })).toEqual({ field: "name" });
    expect(resourceProblem({ code: "PGRST202" })).toHaveProperty("message");
    expect(resourceContext(["Notes", null, "Grade 9", " "])).toBe("Notes · Grade 9");
  });
});

describe("demo resource library", () => {
  it("teachers add material only for what they teach", async () => {
    startDemo("teacher");
    const targets = await store.listResourceTargets(GREENRIDGE);
    expect(targets.every((t) => t.subjectCode === "MATH")).toBe(true);
    const form = {
      ...EMPTY_RESOURCE,
      title: "Exponents practice",
      target: targetKey("G09", "MATH"),
    };
    await store.saveResource(GREENRIDGE, null, form);
    expect(
      await code(store.saveResource(GREENRIDGE, null, { ...form, target: targetKey("G09", "NS") })),
    ).toBe("LBRR2:subject");
    // Someone else's resource can't be edited.
    expect(await code(store.saveResource(GREENRIDGE, "demo-resource-5", form))).toBe("LBR03:");
  });

  it("learners see learner material for their grade and subjects only", async () => {
    startDemo("learner");
    const titles = (await store.listMyResources("")).map((r) => r.title);
    expect(titles).toContain("Algebraic expressions: lesson notes");
    expect(titles).not.toContain("Algebra worksheet memo"); // staff only
    expect(titles).not.toContain("Linear equations: worked examples"); // Grade 8
    expect(titles).not.toContain("November 2025 Physical Sciences paper 1");
    expect(
      await code(
        store.listSchoolResources(GREENRIDGE, {
          query: "",
          gradeCode: null,
          subjectCode: null,
          folderId: null,
          archived: false,
        }),
      ),
    ).toBe("42501:");
  });
});

function renderAt(path: string, component: () => ReactElement) {
  const root = createRootRoute({ component: () => <Outlet /> });
  const page = createRoute({ getParentRoute: () => root, path, component });
  const router = createRouter({
    routeTree: root.addChildren([page]),
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

describe("Teaching → Resources", () => {
  it("lists the school library and adds a resource", async () => {
    role.current = "teacher";
    startDemo("teacher");
    renderAt("/teach/resources", () => <ResourceLibraryPage area="teacher" />);
    const list = await screen.findByRole("list", { name: "Resources" });
    const memo = within(list).getByRole("listitem", { name: "Algebra worksheet memo" });
    expect(memo).toHaveTextContent("Staff only");
    // Someone else's material can be read but not edited.
    const science = within(list).getByRole("listitem", { name: "Energy transfer practical" });
    expect(within(science).queryByRole("button", { name: /Edit/ })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Add a resource" }));
    const editor = await screen.findByRole("region", { name: "Add a resource" });
    fireEvent.change(within(editor).getByLabelText(/Title/), {
      target: { value: "Exponents practice" },
    });
    fireEvent.change(within(editor).getByLabelText(/Grade and subject/), {
      target: { value: "G09|MATH" },
    });
    fireEvent.click(within(editor).getByRole("button", { name: "Add resource" }));
    expect(await screen.findByText("Exponents practice added.")).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole("listitem", { name: "Exponents practice" })).toBeInTheDocument(),
    );
  });

  it("shows field messages before sending", async () => {
    role.current = "teacher";
    startDemo("teacher");
    renderAt("/teach/resources", () => <ResourceLibraryPage area="teacher" />);
    fireEvent.click(await screen.findByRole("button", { name: "Add a resource" }));
    const editor = await screen.findByRole("region", { name: "Add a resource" });
    fireEvent.click(within(editor).getByRole("button", { name: "Add resource" }));
    expect(await within(editor).findByText(/Give it a title/)).toBeInTheDocument();
    expect(within(editor).getByText(/Choose a grade and subject you teach/)).toBeInTheDocument();
  });
});

describe("My learning → Resources", () => {
  it("groups the learner's material by subject", async () => {
    role.current = "learner";
    startDemo("learner");
    renderAt("/learn/resources", MyResourcesPage);
    const maths = await screen.findByRole("region", { name: "Mathematics" });
    expect(
      within(maths).getByRole("listitem", { name: "Algebraic expressions: lesson notes" }),
    ).toHaveTextContent("From Amina Dlamini");
    expect(screen.queryByText("Algebra worksheet memo")).not.toBeInTheDocument();
  });
});
