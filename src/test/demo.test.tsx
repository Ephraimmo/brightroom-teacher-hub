import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
  useSearch,
} from "@tanstack/react-router";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AuthProvider } from "@/components/auth/auth-provider";
import { EMPTY_GUARDIAN } from "@/domain/guardians";
import { isValidLearnerNumber } from "@/domain/learner-number";
import { EMPTY_LEARNER } from "@/domain/learners";
import { DEMO_LINK_CODE, DEMO_PERSONAS, GREENRIDGE, RIVERSIDE } from "@/demo/demo-data";
import { DemoBanner } from "@/demo/demo-banner";
import { DemoPicker } from "@/demo/demo-picker";
import { demoRole, endDemo, isDemo, isDemoRole, startDemo } from "@/demo/demo-session";
import * as store from "@/demo/demo-store";

// Demo mode must never reach the database: every client call fails loudly.
const supabaseCalls = vi.hoisted(() => ({ count: 0 }));
vi.mock("@/integrations/supabase/client", () => {
  const boom = () => {
    supabaseCalls.count += 1;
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

const code = async (p: Promise<unknown>) => {
  try {
    await p;
    return "no error";
  } catch (e) {
    return (e as { code?: string }).code;
  }
};

beforeEach(() => {
  endDemo();
  store.clearDemoData();
  supabaseCalls.count = 0;
});

describe("demo session", () => {
  it("is off until a role is chosen, and lasts for the tab", () => {
    expect(isDemo()).toBe(false);
    startDemo("teacher");
    expect(demoRole()).toBe("teacher");
    expect(window.sessionStorage.getItem("learnbridge.demo.role")).toBe("teacher");
    endDemo();
    expect(isDemo()).toBe(false);
  });

  it("ignores a tampered role", () => {
    window.sessionStorage.setItem("learnbridge.demo.role", "superuser");
    expect(isDemo()).toBe(false);
  });

  it("does nothing without a demo session", async () => {
    expect(await code(store.listGuardians(GREENRIDGE))).toBe("42501");
  });
});

describe("demo people", () => {
  it.each(DEMO_PERSONAS.map((p) => [p.role] as const))("%s has that role", async (role) => {
    startDemo(role);
    expect(await store.myRoles()).toContain(role);
    expect(store.demoUser()?.email).toMatch(/@demo\.learnbridge\.test$/);
  });
});

describe("demo data follows the real rules", () => {
  it("a school admin sees their parents, and duplicates are refused", async () => {
    startDemo("school_admin");
    const parents = await store.listGuardians(GREENRIDGE);
    expect(parents.map((g) => g.firstName)).toContain("Mpho");
    expect(parents.find((g) => g.firstName === "Mpho")?.hasAccount).toBe(true);
    const form = {
      ...EMPTY_GUARDIAN,
      firstName: "Copy",
      lastName: "Khumalo",
      relationship: "mother" as const,
      email: "mpho.khumalo@demo.learnbridge.test",
    };
    expect(await code(store.addGuardian(GREENRIDGE, form))).toBe("LBR61");
    expect(await code(store.addGuardian(RIVERSIDE, form))).toBe("42501");
  });

  it("a teacher can't manage parents or staff", async () => {
    startDemo("teacher");
    expect(await code(store.listGuardians(GREENRIDGE))).toBe("42501");
    expect(await code(store.listStaff(GREENRIDGE))).toBe("42501");
  });

  it("staff rules: not your own access, and keep one admin", async () => {
    startDemo("school_admin");
    const staff = await store.listStaff(GREENRIDGE);
    const own = staff.find((s) => s.fullName === "Lerato Mokoena")!;
    const deputy = staff.find((s) => s.fullName === "Johan van Wyk")!;
    expect(await code(store.setStaffStatus(own.membershipId, "suspended", "On leave"))).toBe(
      "LBR50",
    );
    expect(await code(store.setStaffStatus(deputy.membershipId, "suspended", ""))).toBe("LBR02");
    expect(await store.setStaffStatus(deputy.membershipId, "suspended", "On leave")).toBe(true);
    // Lerato is now the only active admin; the platform admin can't remove her either.
    startDemo("platform_admin");
    expect(await code(store.setStaffStatus(own.membershipId, "removed", "Left"))).toBe("LBR51");
  });

  it("a suspended account loses its roles, and the change is audited", async () => {
    startDemo("platform_admin");
    const amina = await store.findUserByEmail("Amina.Dlamini@demo.learnbridge.test");
    expect(amina?.fullName).toBe("Amina Dlamini");
    expect(await store.setAccountStatus(amina!.userId, "suspended", "Testing")).toBe(true);
    const [latest] = await store.loadAuditPage({ group: "", userId: null, beforeId: null });
    expect(latest).toMatchObject({ action: "account.suspend", reason: "Testing" });
    startDemo("teacher");
    expect(await store.myRoles()).toEqual([]);
  });

  it("a parent confirms the record waiting at a second school", async () => {
    startDemo("parent");
    const offers = await store.myGuardianInvitations();
    expect(offers).toEqual([expect.objectContaining({ institutionName: "Riverside High School" })]);
    await store.claimGuardianRecord(offers[0]!.id);
    expect(await store.myGuardianInvitations()).toEqual([]);
    expect(await store.myRoles()).toEqual(["parent"]);
  });

  it("the teacher has an invitation to accept, which adds the school", async () => {
    startDemo("teacher");
    const [invite] = await store.myInvitations();
    expect(invite?.institutionName).toBe("Riverside High School");
    await store.acceptInvitation(invite!.id);
    expect((await store.myInstitutions()).map((s) => s.name)).toEqual([
      "Greenridge Learning Centre",
      "Riverside High School",
    ]);
  });

  it("knows the current term", async () => {
    startDemo("school_admin");
    const [current] = await store.getAcademicPeriods(GREENRIDGE);
    expect(current?.label).toBe("2027");
    const year2026 = (await store.getAcademicPeriods(GREENRIDGE)).find((y) => y.isCurrent);
    expect(year2026?.terms).toHaveLength(4);
  });
});

describe("demo learners (P3-05)", () => {
  it("the school admin sees enrolled and withdrawn learners", async () => {
    startDemo("school_admin");
    const learners = await store.listLearners(GREENRIDGE);
    expect(learners.filter((l) => l.enrolled)).toHaveLength(5);
    expect(learners.find((l) => l.firstName === "Jason")?.enrolled).toBe(false);
    for (const l of learners) expect(isValidLearnerNumber(l.learnerNumber)).toBe(true);
  });

  it("registers a learner with the same checks as the database", async () => {
    startDemo("school_admin");
    const form = {
      ...EMPTY_LEARNER,
      firstName: "Naledi",
      lastName: "Molefe",
      dateOfBirth: "2012-02-02",
      gradeCode: "G09",
      guardianIds: ["demo-guardian-zanele"],
      primaryGuardianId: "demo-guardian-zanele",
      subjectCodes: ["HL", "MATH"],
      consent: true,
    };
    expect(await code(store.registerLearner(GREENRIDGE, { ...form, gradeCode: "G04" }))).toBe(
      "LBR72",
    );
    expect(await code(store.registerLearner(GREENRIDGE, { ...form, subjectCodes: ["PHSC"] }))).toBe(
      "LBR75",
    );
    expect(await code(store.registerLearner(GREENRIDGE, { ...form, consent: false }))).toBe(
      "LBR73",
    );
    const { id, learnerNumber } = await store.registerLearner(GREENRIDGE, form);
    expect(isValidLearnerNumber(learnerNumber)).toBe(true);
    expect(await code(store.registerLearner(GREENRIDGE, form))).toBe("LBR71");
    const detail = await store.getLearner(id, GREENRIDGE);
    expect(detail.history.map((h) => h.action)).toEqual(["learner.register"]);
    await store.setLearnerEnrolment(id, GREENRIDGE, false, "Moved away");
    expect((await store.getLearner(id, GREENRIDGE)).enrolments[0]?.status).toBe("withdrawn");
  });

  it("the parent sees both of their children; teachers see none", async () => {
    startDemo("parent");
    expect((await store.myChildren()).map((c) => c.firstName)).toEqual(["Ayanda", "Lwazi"]);
    startDemo("teacher");
    expect(await code(store.listLearners(GREENRIDGE))).toBe("42501");
  });
});

describe("demo link codes (P3-06)", () => {
  it("the parent links Thando with the sample code and sees three children", async () => {
    startDemo("parent");
    expect((await store.linkChildWithCode("grnr tj26", "guardian")).status).toBe("linked");
    expect((await store.myChildren()).map((c) => c.firstName)).toEqual([
      "Ayanda",
      "Lwazi",
      "Thando",
    ]);
    expect((await store.linkChildWithCode(DEMO_LINK_CODE, "guardian")).status).toBe("invalid");
  });

  it("a new code from the school replaces the old one", async () => {
    startDemo("school_admin");
    const { code } = await store.issueLinkCode("demo-learner-3", GREENRIDGE);
    expect(code).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
    startDemo("parent");
    expect((await store.linkChildWithCode(DEMO_LINK_CODE, "guardian")).status).toBe("invalid");
    expect((await store.linkChildWithCode(code, "guardian")).status).toBe("linked");
  });

  it("locks after five wrong codes", async () => {
    startDemo("parent");
    for (let i = 0; i < 5; i += 1) await store.linkChildWithCode("AAAA-AAAA", "mother");
    expect((await store.linkChildWithCode(DEMO_LINK_CODE, "guardian")).status).toBe("locked");
  });
});

describe("demo learner import (P3-07)", () => {
  it("imports good rows, undoes a failed row, and keeps a report", async () => {
    startDemo("school_admin");
    const base = {
      preferredName: null,
      subjectCodes: ["MATH"],
      category: "school_learner" as const,
      learningMode: "in_person" as const,
      homeLanguage: null,
      guardian: {
        firstName: "Thandeka",
        lastName: "Nkosi",
        relationship: "mother" as const,
        email: "thandeka.nkosi@demo.learnbridge.test",
        phone: null,
      },
    };
    const id = await store.startImport(GREENRIDGE, "term1.csv", 3, [3]);
    const results = await store.importRows(
      id,
      [
        {
          ...base,
          line: 2,
          firstName: "Kea",
          lastName: "Nkosi",
          dateOfBirth: "2012-01-01",
          gradeCode: "G09",
        },
        {
          ...base,
          line: 4,
          firstName: "Zola",
          lastName: "Nkosi",
          dateOfBirth: "2012-01-01",
          gradeCode: "G04",
        },
      ],
      true,
    );
    expect(results.map((r) => r.status)).toEqual(["created", "failed"]);
    expect(results[0]!.linkCode).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
    const parents = (await store.listGuardians(GREENRIDGE)).filter((g) => g.lastName === "Nkosi");
    expect(parents).toHaveLength(1);
    const [past] = await store.listImports(GREENRIDGE);
    expect(past).toMatchObject({ createdCount: 1, failedCount: 2 });
    expect((await store.importReport(id)).map((r) => [r.line, r.status])).toEqual([
      [2, "created"],
      [3, "failed"],
      [4, "failed"],
    ]);
  });
});

describe("demo classes (P3-08)", () => {
  it("lists classes, moves a learner with history, and refuses the wrong grade", async () => {
    startDemo("school_admin");
    const classes = await store.listClasses(GREENRIDGE);
    expect(classes.map((c) => c.name)).toEqual(["8A", "9A", "9B", "10A", "11A", "12A"]);
    expect(
      (await store.listLearners(GREENRIDGE)).find((l) => l.firstName === "Ayanda")?.className,
    ).toBe("9A");
    expect(
      await store.assignToClass(GREENRIDGE, ["demo-learner-1"], "demo-class-9b", "Back to 9B"),
    ).toBe(1);
    const history = await store.learnerClassHistory("demo-learner-1", GREENRIDGE);
    expect(history[0]).toMatchObject({ className: "9B", endedOn: null });
    expect(history[1]).toMatchObject({ className: "9A", endedReason: "Back to 9B" });
    expect(
      await code(store.assignToClass(GREENRIDGE, ["demo-learner-3"], "demo-class-9a", "")),
    ).toBe("LBR87");
  });
});

describe("demo subjects (P3-09)", () => {
  it("follows the offering, class subjects reach learners, and learners see only their own", async () => {
    startDemo("school_admin");
    const offered = await store.listSchoolSubjects(GREENRIDGE);
    expect(offered.find((s) => s.code === "SROBOTICS")).toMatchObject({
      isOwn: true,
      grades: ["G08", "G09"],
    });
    expect(await code(store.setSubjectOffering(GREENRIDGE, "PHSC", ["G09"]))).toBe("LBR90");
    expect(await code(store.setClassSubjects("demo-class-9a", ["PHSC"]))).toBe("LBR92");
    await store.setClassSubjects("demo-class-9a", ["MATH", "SROBOTICS"]);
    expect(await store.applyClassSubjects("demo-class-9a")).toBe(1);
    startDemo("learner");
    const mine = (await store.mySubjects()).map((s) => s.name);
    expect(mine).toContain("Robotics");
    expect(mine).not.toContain("Physical Sciences");
    startDemo("parent");
    expect(await store.mySubjects()).toEqual([]);
  });
});

describe("demo teaching (P3-10)", () => {
  it("the teacher sees only their classes and class lists", async () => {
    startDemo("teacher");
    const mine = await store.myTeaching();
    expect(mine.map((t) => `${t.className} ${t.subjectName}`)).toEqual([
      "8A Mathematics",
      "9A Mathematics",
      "9B Mathematics",
    ]);
    const nineA = await store.myClassList("demo-class-9a");
    expect(nineA.map((l) => l.firstName)).toEqual(["Ayanda"]);
    expect(await code(store.myClassList("demo-class-10a"))).toBe("42501");
  });

  it("one lead per class and subject; removing a teacher ends their teaching", async () => {
    startDemo("school_admin");
    expect(
      await code(
        store.assignTeacher("demo-class-9a", "MATH", "demo-member-sibusiso", "lead", null, true),
      ),
    ).toBe("LBR96");
    await store.setStaffStatus("demo-member-amina", "removed", "Resigned");
    startDemo("teacher");
    expect(await store.myTeaching()).toEqual([]);
  });
});

describe("demo learner profiles (P3-11)", () => {
  it("each role sees what it may, and others get 'not found'", async () => {
    startDemo("school_admin");
    expect((await store.learnerProfile("demo-learner-1")).guardians.map((g) => g.name)).toEqual([
      "Mpho Khumalo",
      "Bongani Khumalo",
    ]);
    startDemo("teacher");
    const taught = await store.learnerProfile("demo-learner-1");
    expect(taught).toMatchObject({ view: "teacher", dateOfBirth: null, guardians: [] });
    expect(taught.schools[0]!.taughtByMe).toEqual(["Mathematics"]);
    expect(await code(store.learnerProfile("demo-learner-4"))).toBe("LBR03");
    startDemo("parent");
    const child = await store.learnerProfile("demo-learner-2");
    expect(child.guardians).toEqual([expect.objectContaining({ name: "Mpho Khumalo" })]);
    expect(await code(store.learnerProfile("demo-learner-4"))).toBe("LBR03");
    startDemo("learner");
    expect(await store.myLearnerId()).toBe("demo-learner-1");
    expect((await store.learnerProfile("demo-learner-1")).view).toBe("self");
  });
});

describe("demo parent dashboard (P4-05)", () => {
  it("Mpho sees Ayanda and Lwazi separately; other roles see no children", async () => {
    startDemo("parent");
    const kids = await store.myFamilyOverview();
    expect(kids.map((k) => k.overview.learner.firstName)).toEqual(["Ayanda", "Lwazi"]);
    const ayanda = kids[0]!.overview.schools[0]!;
    expect(ayanda.className).toBe("9A");
    expect(ayanda.subjects.find((s) => s.code === "MATH")?.teachers).toEqual(["Amina Dlamini"]);
    startDemo("teacher");
    expect(await store.myFamilyOverview()).toEqual([]);
  });
});

describe("demo teacher dashboard (P4-03)", () => {
  it("alerts cover only the teacher's own classes", async () => {
    startDemo("school_admin");
    await store.assignToClass(GREENRIDGE, ["demo-learner-3"], null, "Testing");
    startDemo("teacher");
    const alerts = await store.myTeachingAlerts(14);
    expect(alerts.some((a) => a.kind === "left" && a.learnerName.startsWith("TJ"))).toBe(true);
    expect(alerts.every((a) => ["8A", "9A", "9B"].includes(a.className))).toBe(true);
    startDemo("parent");
    expect(await store.myTeachingAlerts(14)).toEqual([]);
  });
});

describe("demo data is kept for the tab and can be reset", () => {
  it("survives a reload and resets", async () => {
    startDemo("school_admin");
    await store.setGuardianStatus("demo-guardian-zanele", "archived", "Moved away");
    store.reloadDemoData();
    const after = await store.listGuardians(GREENRIDGE);
    expect(after.find((g) => g.firstName === "Zanele")?.status).toBe("archived");
    store.resetDemoData();
    const reset = await store.listGuardians(GREENRIDGE);
    expect(reset.find((g) => g.firstName === "Zanele")?.status).toBe("active");
  });
});

describe("the service modules switch to demo data", () => {
  it("answers from the demo store and never calls the database", async () => {
    const guardians = await import("@/lib/guardians");
    const schools = await import("@/lib/schools");
    const settings = await import("@/lib/school-settings");
    const people = await import("@/lib/admin-people");
    const profile = await import("@/lib/profile-service");
    startDemo("school_admin");
    expect((await guardians.listGuardians(GREENRIDGE)).length).toBeGreaterThan(3);
    expect((await schools.myInstitutions())[0]?.name).toBe("Greenridge Learning Centre");
    expect((await settings.listGradeLevels()).length).toBe(16);
    expect((await profile.loadMyProfile("ignored")).fullName).toBe("Lerato Mokoena");
    expect(await code(people.findUserByEmail("x@y.test"))).toBe("42501");
    expect(supabaseCalls.count).toBe(0);
  });
});

/** The /demo route's search handling, as in src/routes/demo.tsx. */
function PickerPage() {
  const search: { as?: unknown } = useSearch({ strict: false });
  return <DemoPicker startAs={isDemoRole(search.as) ? search.as : null} />;
}

function renderAt(path: string, component: () => React.ReactNode) {
  const rootRoute = createRootRoute({
    component: () => (
      <AuthProvider>
        <DemoBanner />
        <Outlet />
      </AuthProvider>
    ),
  });
  const routes = ["/demo", "/auth", "/admin", "/school", "/teach", "/family", "/learn"].map((p) =>
    createRoute({
      getParentRoute: () => rootRoute,
      path: p,
      component: p === path ? component : () => <p>Page {p}</p>,
    }),
  );
  const router = createRouter({
    routeTree: rootRoute.addChildren(routes),
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return router;
}

describe("demo screens", () => {
  it("choosing a role starts the demo and opens that area", async () => {
    const router = renderAt("/demo", PickerPage);
    fireEvent.click(await screen.findByRole("link", { name: "Explore as School admin" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/school"));
    expect(demoRole()).toBe("school_admin");
    expect(await screen.findByRole("region", { name: "Demo mode" })).toHaveTextContent(
      "exploring as School admin",
    );
  });

  it("the banner leaves the demo", async () => {
    startDemo("parent");
    const router = renderAt("/family", () => <p>Family</p>);
    fireEvent.click(await screen.findByRole("button", { name: "Leave demo" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/auth"));
    expect(isDemo()).toBe(false);
    expect(screen.queryByRole("region", { name: "Demo mode" })).not.toBeInTheDocument();
  });
});
