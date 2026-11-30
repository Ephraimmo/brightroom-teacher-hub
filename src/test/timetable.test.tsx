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
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AuthProvider } from "@/components/auth/auth-provider";
import { SchoolTimetablePage } from "@/components/timetable/school-timetable-page";
import { FamilyTimetable, TeacherTimetable } from "@/components/timetable/timetable-pages";
import { GREENRIDGE } from "@/demo/demo-data";
import { endDemo, startDemo } from "@/demo/demo-session";
import * as store from "@/demo/demo-store";
import {
  EMPTY_EVENT,
  EMPTY_SLOT,
  findClash,
  isoWeekday,
  lessonDates,
  localToInstant,
  minutesOf,
  timetableError,
  validateEvent,
  validateSlot,
  weekStart,
  type SlotTimes,
} from "@/domain/timetable";

/** Tests for the timetable and calendar (P4-06): rules, demo mode and screens. */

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

const code = async (p: Promise<unknown>) => {
  try {
    await p;
    return "no error";
  } catch (e) {
    const err = e as { code?: string; hint?: string };
    return err.hint ? `${err.code}:${err.hint}` : err.code;
  }
};

beforeEach(() => {
  endDemo();
  store.clearDemoData();
});

describe("time and date rules", () => {
  it("reads times and weeks", () => {
    expect(minutesOf("08:30")).toBe(510);
    expect(minutesOf("8:30")).toBeNaN();
    expect(minutesOf("24:00")).toBeNaN();
    expect(isoWeekday("2026-03-02")).toBe(1);
    expect(isoWeekday("2026-03-08")).toBe(7);
    expect(weekStart("2026-03-05")).toBe("2026-03-02");
    expect(weekStart("2026-03-08")).toBe("2026-03-02");
  });

  it("turns school time into the real instant in the school's timezone", () => {
    expect(localToInstant("2026-03-02", "08:00", "Africa/Johannesburg")).toBe(
      "2026-03-02T06:00:00.000Z",
    );
    // London is on summer time in July (UTC+1).
    expect(localToInstant("2026-07-06", "08:00", "Europe/London")).toBe("2026-07-06T07:00:00.000Z");
    expect(localToInstant("2026-01-05", "08:00", "Europe/London")).toBe("2026-01-05T08:00:00.000Z");
  });

  it("lessons follow terms and skip closures", () => {
    const slot = { weekday: 1, startsOn: "2026-01-01", endsOn: "2026-12-31" };
    const terms = [{ startsOn: "2026-01-14", endsOn: "2026-03-06" }];
    expect(lessonDates(slot, "2026-03-01", "2026-03-20", [], [])).toEqual([
      "2026-03-02",
      "2026-03-09",
      "2026-03-16",
    ]);
    expect(lessonDates(slot, "2026-03-01", "2026-03-20", terms, [])).toEqual(["2026-03-02"]);
    expect(
      lessonDates(
        slot,
        "2026-03-01",
        "2026-03-20",
        [],
        [{ startsOn: "2026-03-09", endsOn: "2026-03-09" }],
      ),
    ).toEqual(["2026-03-02", "2026-03-16"]);
  });

  it("finds clashes for the class, the teacher and the room", () => {
    const base: SlotTimes = {
      id: "a",
      classId: "9A",
      teacherUserId: "amina",
      institutionId: "s1",
      weekday: 1,
      startsAt: "08:00",
      endsAt: "09:00",
      room: "B14",
      startsOn: "2026-01-01",
      endsOn: "2026-12-31",
    };
    const other = (patch: Partial<SlotTimes>) => ({ ...base, id: "b", ...patch });
    expect(findClash([base], other({ teacherUserId: "x", room: null }))?.kind).toBe("class");
    expect(findClash([base], other({ classId: "9B", room: null }))?.kind).toBe("teacher");
    expect(
      findClash([base], other({ classId: "9B", teacherUserId: "x", room: " b14" }))?.kind,
    ).toBe("room");
    expect(findClash([base], other({ startsAt: "09:00", endsAt: "10:00" }))).toBeNull();
    expect(findClash([base], other({ weekday: 2 }))).toBeNull();
    expect(
      findClash(
        [base],
        other({ room: "B14", institutionId: "s2", classId: "x", teacherUserId: "y" }),
      ),
    ).toBeNull();
    expect(findClash([base], { ...base, startsAt: "08:30", endsAt: "09:30" })).toBeNull();
  });

  it("checks the lesson and event forms, and explains errors", () => {
    const year = { startsOn: "2026-01-01", endsOn: "2026-12-31" };
    const ok = { ...EMPTY_SLOT, classId: "c", subjectCode: "MATH", membershipId: "m" };
    expect(validateSlot(ok, year)).toEqual({});
    expect(Object.keys(validateSlot({ ...ok, membershipId: "" }, year))).toEqual(["teaching"]);
    expect(Object.keys(validateSlot({ ...ok, endsAt: "08:05" }, year))).toEqual(["times"]);
    expect(Object.keys(validateSlot({ ...ok, startsOn: "2025-12-01" }, year))).toEqual(["dates"]);
    expect(validateEvent({ ...EMPTY_EVENT, title: "Sports day", startsOn: "2026-03-13" })).toEqual(
      {},
    );
    expect(Object.keys(validateEvent({ ...EMPTY_EVENT, title: "x", startsOn: "" }))).toEqual([
      "title",
      "dates",
    ]);
    expect(timetableError({ code: "LBRT2", hint: "room", details: "9A Maths" }).message).toBe(
      "This room is already in use then: 9A Maths.",
    );
    expect(timetableError({ code: "LBRT3" }).field).toBe("teaching");
  });
});

// A week in Term 2 of the demo year: Ayanda is in 9A from 8 April.
const WEEK = ["2026-05-04", "2026-05-10"] as const;

describe("demo timetable", () => {
  it("each person sees their own lessons", async () => {
    startDemo("teacher");
    const amina = await store.listMyLessons(...WEEK);
    expect(amina.map((l) => `${l.date} ${l.className}`)).toEqual([
      "2026-05-04 8A",
      "2026-05-04 9A",
      "2026-05-06 9A",
      "2026-05-07 8A",
      "2026-05-08 9B",
    ]);
    expect(amina[0]!.startsAt).toBe("2026-05-04T06:00:00.000Z");

    startDemo("learner");
    expect((await store.listMyLessons(...WEEK)).map((l) => `${l.date} ${l.className}`)).toEqual([
      "2026-05-04 9A",
      "2026-05-06 9A",
    ]);

    startDemo("parent");
    const family = await store.listMyLessons(...WEEK);
    expect(new Set(family.map((l) => l.learnerName))).toEqual(
      new Set(["Ayanda Khumalo", "Lwazi Khumalo"]),
    );
    expect(await code(store.listMyLessons("2026-01-01", "2026-05-01"))).toBe("LBRT1:range");
  });

  it("refuses clashes and lessons for unassigned teachers", async () => {
    startDemo("school_admin");
    const slots = await store.listSchoolTimetable(GREENRIDGE);
    const nineA = slots.find((x) => x.className === "9A")!;
    const form = {
      ...EMPTY_SLOT,
      classId: nineA.classId,
      subjectCode: "MATH",
      membershipId: nineA.membershipId,
      weekday: "1",
      startsAt: "10:00",
      endsAt: "11:00",
    };
    expect(await code(store.saveTimetableSlot(GREENRIDGE, null, form))).toBe("LBRT2:class");
    expect(
      await code(
        store.saveTimetableSlot(GREENRIDGE, null, {
          ...form,
          membershipId: "demo-member-sibusiso",
        }),
      ),
    ).toBe("LBRT3:teacher");
    await store.saveTimetableSlot(GREENRIDGE, null, { ...form, weekday: "2" });
    startDemo("teacher");
    expect(await code(store.saveTimetableSlot(GREENRIDGE, null, form))).toBe("42501");
  });

  it("a teacher cancels a lesson; learners see why; holidays remove lessons", async () => {
    startDemo("teacher");
    const [monday] = await store.listMyLessons(...WEEK);
    expect(await code(store.cancelLesson(monday!.slotId, "2026-05-05", "Workshop"))).toBe(
      "LBRT1:date",
    );
    await store.cancelLesson(monday!.slotId, "2026-05-04", "Workshop");
    startDemo("parent");
    const seen = await store.listMyLessons(...WEEK);
    expect(seen.find((l) => l.slotId === monday!.slotId)).toBeUndefined(); // 8A isn't theirs
    startDemo("school_admin");
    await store.saveCalendarEvent(GREENRIDGE, null, {
      ...EMPTY_EVENT,
      title: "Workers' Day (observed)",
      kind: "holiday",
      startsOn: "2026-05-04",
      cancelsLessons: true,
    });
    startDemo("learner");
    const lessons = await store.listMyLessons(...WEEK);
    expect(lessons.map((l) => l.date)).toEqual(["2026-05-06"]);
    expect((await store.listMyCalendarEvents(...WEEK)).map((e) => e.title)).toEqual([
      "Workers' Day (observed)",
    ]);
  });
});

function renderAt(path: string, component: () => ReactNode) {
  const rootRoute = createRootRoute({
    component: () => (
      <AuthProvider>
        <Outlet />
      </AuthProvider>
    ),
  });
  const paths = [
    "/teach/timetable",
    "/school/timetable",
    "/family/timetable",
    "/teach",
    "/school",
    "/family",
  ];
  const routes = paths.map((p) =>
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
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

describe("timetable screens", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-05-04T07:00:00Z"));
  });
  afterEach(() => vi.useRealTimers());

  it("the teacher's week, with cancelling a lesson", async () => {
    startDemo("teacher");
    renderAt("/teach/timetable", TeacherTimetable);
    const monday = await screen.findByRole("list", { name: "Lessons on Mon 4 May" });
    expect(within(monday).getAllByRole("listitem")).toHaveLength(2);
    fireEvent.click(
      within(monday).getByRole("button", { name: "Cancel Mathematics 8A on Mon 4 May" }),
    );
    fireEvent.change(within(monday).getByLabelText("Why is it cancelled?"), {
      target: { value: "Staff training" },
    });
    fireEvent.click(within(monday).getByRole("button", { name: "Cancel this lesson" }));
    expect(await within(monday).findByText("Staff training")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Next week" }));
    expect(await screen.findByText("Week of Mon 11 May")).toBeInTheDocument();
  });

  it("a parent sees each child's lessons, named", async () => {
    startDemo("parent");
    renderAt("/family/timetable", FamilyTimetable);
    const tuesday = await screen.findByRole("list", { name: "Lessons on Tue 5 May" });
    expect(within(tuesday).getByText(/Lwazi Khumalo/)).toBeInTheDocument();
  });

  it("the school admin adds a lesson and an event", async () => {
    startDemo("school_admin");
    renderAt("/school/timetable", SchoolTimetablePage);
    const grid = await screen.findByRole("list", { name: /Timetable for/ });
    const className = (await screen.findByLabelText("Class")) as HTMLSelectElement;
    fireEvent.change(className, { target: { value: "demo-class-8a" } });
    await screen.findByRole("list", { name: "Timetable for 8A" });
    expect(grid).toBeInTheDocument();
    const teaching = (await screen.findByLabelText(/Subject and teacher/)) as HTMLSelectElement;
    await waitFor(() => expect(teaching.options.length).toBeGreaterThan(1));
    fireEvent.change(teaching, { target: { value: teaching.options[1]!.value } });
    fireEvent.change(screen.getByLabelText(/^Day/), { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: "Add lesson" }));
    expect(await screen.findByText("Lesson added.")).toBeInTheDocument();
    const tuesday = within(screen.getByRole("list", { name: "Timetable for 8A" }))
      .getAllByRole("listitem")
      .find((d) => d.textContent?.includes("Tuesday"))!;
    expect(within(tuesday).getByText("08:00–09:00")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/^Title/), { target: { value: "Open day" } });
    fireEvent.change(screen.getByLabelText(/^From/, { selector: "#event-from" }), {
      target: { value: "2026-05-16" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add event" }));
    expect(await screen.findByText("Open day")).toBeInTheDocument();
  });
});
