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

import { PlatformDashboard } from "@/components/admin/platform-dashboard";
import {
  attentionItems,
  countOf,
  healthFromLatency,
  parsePlatformSummary,
  percentOf,
  SLOW_AFTER_MS,
  type PlatformSummary,
} from "@/domain/platform-dashboard";
import { endDemo, startDemo } from "@/demo/demo-session";
import * as store from "@/demo/demo-store";

const lib = vi.hoisted(() => ({ loadPlatformSummary: vi.fn(), checkSignInService: vi.fn() }));
vi.mock("@/lib/platform-dashboard", () => lib);
vi.mock("@/components/auth/auth-provider", () => ({
  useAuth: () => ({ user: { id: "admin-1", email: "admin@example.test" }, isLoading: false }),
}));
vi.mock("@/hooks/use-user-roles", () => ({
  useUserRoles: () => ({ isLoading: false, isError: false, data: [{ role: "platform_admin" }] }),
}));
vi.mock("@/hooks/use-sign-out", () => ({ useSignOut: () => ({ signOut: vi.fn(), error: null }) }));

/** What admin_platform_summary() returns (snake_case JSON). */
const RAW = {
  generated_at: "2026-11-30T08:00:00Z",
  accounts: {
    total: 40,
    active: 37,
    suspended: 2,
    deactivated: 1,
    new_last_30_days: 6,
    without_role: 3,
  },
  roles: { platform_admin: 2, school_admin: 4, teacher: 12, parent: 15, learner: 0 },
  security: { privileged: 6, privileged_without_mfa: 1 },
  schools: { total: 5, pending: 1, active: 3, suspended: 1, closed: 0, new_last_30_days: 2 },
  invitations: { open: 4, expiring_soon: 2 },
  learners: { total: 120, enrolled: 110, with_login: 0, without_parent: 0 },
  classes: 9,
  activity: { last_24_hours: 7, last_7_days: 30, last_change_at: "2026-11-30T07:45:00Z" },
  institutions: [
    {
      id: "s1",
      name: "Greenridge Learning Centre",
      type: "school",
      status: "active",
      province: "GP",
      created_at: "2026-01-10T08:00:00Z",
      staff: 5,
      learners: 80,
      classes: 6,
    },
    {
      id: "s2",
      name: "Riverside Primary",
      type: "school",
      status: "suspended",
      province: "KZN",
      created_at: "2026-02-10T08:00:00Z",
      staff: 1,
      learners: 0,
      classes: 0,
    },
  ],
};

const parsed = () => parsePlatformSummary(RAW);

beforeEach(() => {
  vi.clearAllMocks();
  endDemo();
  store.clearDemoData();
});

describe("platform dashboard rules", () => {
  it("reads the database's JSON, defaulting anything missing to zero", () => {
    const s = parsed();
    expect(s.accounts.newLast30Days).toBe(6);
    expect(s.security.privilegedWithoutMfa).toBe(1);
    expect(s.invitations.expiringSoon).toBe(2);
    expect(s.institutions[1]).toMatchObject({ name: "Riverside Primary", status: "suspended" });

    const empty = parsePlatformSummary(null);
    expect(empty.accounts.total).toBe(0);
    expect(empty.institutions).toEqual([]);
    expect(empty.activity.lastChangeAt).toBeNull();
  });

  it("words counts and shares", () => {
    expect(countOf(1, "school")).toBe("1 school");
    expect(countOf(3, "school")).toBe("3 schools");
    expect(countOf(2, "person", "people")).toBe("2 people");
    expect(percentOf(5, 6)).toBe(83);
    expect(percentOf(0, 0)).toBeNull();
    expect(percentOf(9, 6)).toBe(100);
  });

  it("lists what needs attention, most urgent first", () => {
    const items = attentionItems(parsed());
    expect(items.map((i) => i.id)).toEqual([
      "mfa",
      "pending-schools",
      "expiring-invitations",
      "without-role",
    ]);
    expect(items[0]).toMatchObject({ tone: "danger", to: "/admin/people" });
    expect(items[0]!.text).toBe(
      "1 administrator hasn't set up two-step sign-in, so their admin tools stay locked.",
    );
    expect(items[1]!.text).toBe("1 school is waiting for approval.");
    expect(items[2]!.text).toBe("2 invitations to join a school expire within 3 days.");
  });

  it("has nothing to flag on a tidy platform", () => {
    const s: PlatformSummary = {
      ...parsed(),
      security: { privileged: 6, privilegedWithoutMfa: 0 },
      schools: { ...parsed().schools, pending: 0 },
      invitations: { open: 0, expiringSoon: 0 },
      accounts: { ...parsed().accounts, withoutRole: 0 },
    };
    expect(attentionItems(s)).toEqual([]);
  });

  it("calls a slow answer slow", () => {
    expect(healthFromLatency(120)).toBe("ok");
    expect(healthFromLatency(SLOW_AFTER_MS)).toBe("slow");
  });
});

describe("demo platform summary", () => {
  it("is only for the platform admin", async () => {
    startDemo("school_admin");
    await expect(store.platformSummary()).rejects.toMatchObject({ code: "42501" });
  });

  it("counts the sample data the way the database does", async () => {
    startDemo("platform_admin");
    const s = await store.platformSummary();
    expect(s.schools.total).toBe(3);
    expect(s.roles.platform_admin).toBe(1);
    expect(s.accounts.newLast30Days).toBe(1); // Kagiso, who's waiting for a role
    expect(s.accounts.withoutRole).toBeGreaterThanOrEqual(1);
    expect(s.learners.enrolled).toBeGreaterThan(0);
    expect(s.institutions.map((x) => x.name)).toEqual(
      [...s.institutions.map((x) => x.name)].sort((a, b) => a.localeCompare(b)),
    );
    const greenridge = s.institutions.find((x) => x.name === "Greenridge Learning Centre");
    expect(greenridge?.learners).toBeGreaterThan(0);
    // Counts only: no emails or people's names.
    expect(JSON.stringify(s)).not.toContain("@");
    expect(JSON.stringify(s)).not.toContain("Khumalo");
  });
});

async function renderPage() {
  const rootRoute = createRootRoute({ component: () => <Outlet /> });
  const page = createRoute({
    getParentRoute: () => rootRoute,
    path: "/admin",
    component: PlatformDashboard,
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([page]),
    history: createMemoryHistory({ initialEntries: ["/admin"] }),
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  await screen.findByRole("heading", { name: "Platform overview", level: 1 });
}

describe("Admin → Home", () => {
  it("shows the platform's numbers, what needs attention, and service health", async () => {
    lib.loadPlatformSummary.mockResolvedValue({ summary: parsed(), databaseMs: 42 });
    lib.checkSignInService.mockResolvedValue({
      id: "auth",
      label: "Sign-in service",
      state: "ok",
      latencyMs: 80,
      detail: "Signing in and sessions work.",
    });
    await renderPage();

    const metrics = await screen.findByRole("region", { name: "Platform summary" });
    expect(within(metrics).getByText("Active schools")).toBeInTheDocument();
    expect(within(metrics).getByText("5 schools registered")).toBeInTheDocument();
    expect(within(metrics).getByText("83%")).toBeInTheDocument();
    expect(within(metrics).getByText("5 of 6 admins")).toBeInTheDocument();

    const attention = screen.getByRole("region", { name: "Needs attention" });
    expect(within(attention).getByText(/1 school is waiting for approval/)).toBeInTheDocument();
    expect(within(attention).getAllByRole("link", { name: "Open People" })[0]).toHaveAttribute(
      "href",
      "/admin/people",
    );

    const schools = screen.getByRole("region", { name: "Schools at a glance" });
    expect(within(schools).getByText("Greenridge Learning Centre")).toBeInTheDocument();
    expect(within(schools).getByText("Suspended")).toBeInTheDocument();

    const health = screen.getByRole("region", { name: "Services" });
    expect(within(health).getByText(/Answering normally\. \(42 ms\)/)).toBeInTheDocument();
    expect(await within(health).findByText(/Signing in and sessions work/)).toBeInTheDocument();
    expect(within(health).getAllByText("Not set up yet")).toHaveLength(3);

    const subscriptions = screen.getByRole("region", { name: "Subscriptions" });
    expect(within(subscriptions).getByText("Billing isn't switched on yet")).toBeInTheDocument();
  });

  it("says plainly when the database update isn't applied yet", async () => {
    lib.loadPlatformSummary.mockRejectedValue({ code: "PGRST202" });
    lib.checkSignInService.mockResolvedValue({
      id: "auth",
      label: "Sign-in service",
      state: "ok",
      latencyMs: 80,
      detail: "Signing in and sessions work.",
    });
    await renderPage();
    expect(await screen.findByText("The platform overview didn't load")).toBeInTheDocument();
    expect(screen.getByText(/isn't switched on in the database yet/)).toBeInTheDocument();
  });

  it("explains a refusal (no two-step sign-in, or not a platform admin)", async () => {
    lib.loadPlatformSummary.mockRejectedValue({ code: "42501" });
    lib.checkSignInService.mockResolvedValue({
      id: "auth",
      label: "Sign-in service",
      state: "ok",
      latencyMs: 80,
      detail: "Signing in and sessions work.",
    });
    await renderPage();
    expect(await screen.findByText(/Only platform administrators can do this/)).toBeInTheDocument();
  });
});
