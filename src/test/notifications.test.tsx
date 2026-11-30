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
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AuthProvider } from "@/components/auth/auth-provider";
import { PlatformNoticesPage, SchoolNoticesPage } from "@/components/notifications/notice-pages";
import { NotificationsPage } from "@/components/notifications/notifications-page";
import {
  categoryInfo,
  formatWhen,
  isSafeNotificationLink,
  notificationError,
  planDeliveries,
  unreadBadge,
  validateNotice,
  type CategoryInfo,
  type ContactChoices,
} from "@/domain/notifications";
import { GREENRIDGE } from "@/demo/demo-data";
import { endDemo, startDemo } from "@/demo/demo-session";
import * as store from "@/demo/demo-store";

/** Tests for the notification centre (P4-07): rules, demo mode and screens. */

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

const notices = categoryInfo("announcements") as CategoryInfo;
const account = categoryInfo("account") as CategoryInfo;
const emailOnly: ContactChoices = { email: true, sms: false, whatsapp: false, hasPhone: false };
const byChannel = (plan: ReturnType<typeof planDeliveries>) =>
  Object.fromEntries(plan.map((d) => [d.channel, `${d.status}${d.reason ? `:${d.reason}` : ""}`]));

describe("delivery rules", () => {
  it("delivers in the app and queues email by default; SMS and WhatsApp stay off", () => {
    expect(byChannel(planDeliveries(notices, {}, emailOnly, true))).toEqual({
      in_app: "delivered",
      email: "queued",
      sms: "skipped:preference_off",
      whatsapp: "skipped:preference_off",
    });
  });

  it("follows the person's choices, contact consent and account state", () => {
    const prefs = { "announcements:in_app": false, "announcements:sms": true } as const;
    expect(byChannel(planDeliveries(notices, prefs, emailOnly, true))).toMatchObject({
      in_app: "skipped:preference_off",
      sms: "skipped:contact_off",
    });
    const withPhone = { ...emailOnly, sms: true, hasPhone: true };
    expect(byChannel(planDeliveries(notices, prefs, withPhone, true))["sms"]).toBe("queued");
    expect(byChannel(planDeliveries(notices, {}, emailOnly, false))["email"]).toBe(
      "skipped:account_inactive",
    );
    expect(
      byChannel(planDeliveries(notices, {}, { ...emailOnly, email: false }, true))["email"],
    ).toBe("skipped:contact_off");
  });

  it("account notifications always show in the app", () => {
    expect(
      byChannel(planDeliveries(account, { "account:in_app": false }, emailOnly, true))["in_app"],
    ).toBe("delivered");
  });
});

describe("notice rules", () => {
  const ok = { roles: ["teacher" as const], title: "Sports day", body: "Friday", link: "" };

  it("accepts a good notice and checks every field", () => {
    expect(validateNotice(ok, "school")).toEqual({});
    expect(Object.keys(validateNotice({ ...ok, roles: [] }, "school"))).toEqual(["roles"]);
    expect(Object.keys(validateNotice({ ...ok, roles: ["platform_admin"] }, "school"))).toEqual([
      "roles",
    ]);
    expect(validateNotice({ ...ok, roles: ["platform_admin"] }, "platform")).toEqual({});
    expect(Object.keys(validateNotice({ ...ok, title: "Hi" }, "school"))).toEqual(["title"]);
    expect(Object.keys(validateNotice({ ...ok, body: " " }, "school"))).toEqual(["body"]);
    expect(Object.keys(validateNotice({ ...ok, body: "x".repeat(1001) }, "school"))).toEqual([
      "body",
    ]);
    expect(Object.keys(validateNotice({ ...ok, link: "https://evil.example" }, "school"))).toEqual([
      "link",
    ]);
  });

  it("links stay inside LearnBridge", () => {
    expect(isSafeNotificationLink("/family")).toBe(true);
    expect(isSafeNotificationLink("/teach/timetable?day=mon")).toBe(true);
    expect(isSafeNotificationLink("//evil.example")).toBe(false);
    expect(isSafeNotificationLink("https://evil.example")).toBe(false);
    expect(isSafeNotificationLink("/a b")).toBe(false);
    expect(isSafeNotificationLink("javascript:alert(1)")).toBe(false);
  });

  it("explains the database's errors", () => {
    expect(notificationError({ code: "LBRN1", hint: "audience" }).field).toBe("roles");
    expect(notificationError({ code: "LBRN1", hint: "link" }).field).toBe("link");
    expect(notificationError({ code: "LBRN2" }).message).toMatch(/10 notices/);
    expect(notificationError({ code: "PGRST202" }).message).toMatch(
      /isn't switched on|aren't switched on/,
    );
  });

  it("formats times and the badge", () => {
    const now = new Date("2026-11-30T12:00:00Z");
    expect(formatWhen("2026-11-30T11:59:30Z", now)).toBe("just now");
    expect(formatWhen("2026-11-30T11:15:00Z", now)).toBe("45 min ago");
    expect(formatWhen("2026-11-30T07:00:00Z", now)).toBe("5 h ago");
    expect(formatWhen("2026-11-29T08:00:00Z", now)).toBe("yesterday");
    expect(unreadBadge(7)).toBe("7");
    expect(unreadBadge(150)).toBe("99+");
  });
});

describe("demo notifications", () => {
  it("each person sees only their own, and read state sticks", async () => {
    startDemo("teacher");
    const page = await store.listMyNotifications({});
    expect(page.items.map((n) => n.title)).toContain("Staff meeting on Thursday");
    expect(page.items.map((n) => n.title)).not.toContain("Sports day on Friday");
    expect(await store.unreadNotificationCount()).toBe(1);
    const meeting = page.items.find((n) => n.title === "Staff meeting on Thursday")!;
    expect(meeting.institutionName).toBe("Greenridge Learning Centre");
    await store.markNotificationsRead([meeting.id]);
    expect(await store.unreadNotificationCount()).toBe(0);
    await store.markNotificationUnread(meeting.id);
    expect(await store.unreadNotificationCount()).toBe(1);
    await store.archiveNotifications([meeting.id]);
    expect((await store.listMyNotifications({})).items.map((n) => n.id)).not.toContain(meeting.id);

    startDemo("parent");
    expect(await code(store.markNotificationUnread(meeting.id))).toBe("LBR03");
  });

  it("a school admin's notice reaches the chosen role only, with an audit entry", async () => {
    startDemo("school_admin");
    const result = await store.sendNotice(GREENRIDGE, {
      roles: ["parent"],
      title: "Report cards are out",
      body: "Collect them at reception.",
      link: "/family",
    });
    expect(result.recipientCount).toBeGreaterThanOrEqual(1);
    const sent = await store.listSentNotices(GREENRIDGE);
    expect(sent[0]).toMatchObject({ title: "Report cards are out", readCount: 0 });

    startDemo("platform_admin");
    const audit = await store.loadAuditPage({ group: "notice.", userId: null, beforeId: null });
    expect(audit[0]).toMatchObject({ action: "notice.send", after: { roles: ["parent"] } });

    startDemo("parent");
    const parentInbox = await store.listMyNotifications({});
    expect(parentInbox.items[0]).toMatchObject({ title: "Report cards are out", link: "/family" });
    startDemo("teacher");
    expect((await store.listMyNotifications({})).items.map((n) => n.title)).not.toContain(
      "Report cards are out",
    );
  });

  it("follows the same permissions and limits as the database", async () => {
    const notice = { roles: ["teacher" as const], title: "Hello staff", body: "Hi", link: "" };
    startDemo("teacher");
    expect(await code(store.sendNotice(GREENRIDGE, notice))).toBe("42501");
    startDemo("school_admin");
    expect(await code(store.sendNotice(null, notice))).toBe("42501");
    expect(await code(store.sendNotice(GREENRIDGE, { ...notice, roles: ["platform_admin"] }))).toBe(
      "LBRN1:audience",
    );
    expect(await code(store.sendNotice(GREENRIDGE, { ...notice, link: "//x" }))).toBe("LBRN1:link");
    for (let i = 0; i < 10; i++) await store.sendNotice(GREENRIDGE, notice);
    expect(await code(store.sendNotice(GREENRIDGE, notice))).toBe("LBRN2");
  });

  it("settings: account stays in the app; switching notices off keeps new ones out", async () => {
    startDemo("teacher");
    expect(await code(store.setNotificationPreference("account", "in_app", false))).toBe("LBRN3");
    await store.setNotificationPreference("announcements", "in_app", false);
    const prefs = await store.myNotificationPreferences();
    expect(
      prefs.find((p) => p.category === "announcements" && p.channel === "in_app")?.enabled,
    ).toBe(false);
    startDemo("school_admin");
    await store.sendNotice(GREENRIDGE, {
      roles: ["teacher"],
      title: "Quiet notice",
      body: "x",
      link: "",
    });
    startDemo("teacher");
    expect((await store.listMyNotifications({})).items.map((n) => n.title)).not.toContain(
      "Quiet notice",
    );
  });

  it("a new role notifies the person, like the database trigger", async () => {
    startDemo("platform_admin");
    const parent = await store.findUserByEmail("mpho.khumalo@demo.learnbridge.test");
    await store.grantRole({ userId: parent!.userId, role: "teacher", reason: "Helping out" });
    startDemo("parent");
    expect((await store.listMyNotifications({})).items[0]).toMatchObject({
      title: "You now have the teacher role",
      link: "/teach",
    });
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
  const paths = ["/notifications", "/school/notices", "/admin/notices", "/teach", "/account"];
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
  return router;
}

describe("notification screens", () => {
  it("the bell shows the unread count and the latest notifications", async () => {
    startDemo("teacher");
    renderAt("/notifications", NotificationsPage);
    const bell = await screen.findByRole("button", { name: "Notifications, 1 unread" });
    fireEvent.click(bell);
    const popover = await screen.findByRole("region", { name: "Recent notifications" });
    expect(await within(popover).findByText("Staff meeting on Thursday")).toBeInTheDocument();
    fireEvent.click(within(popover).getByRole("button", { name: "Mark all as read" }));
    expect(await screen.findByRole("button", { name: "Notifications" })).toBeInTheDocument();
  });

  it("the inbox filters, marks read and removes", async () => {
    startDemo("teacher");
    renderAt("/notifications", NotificationsPage);
    const inbox = await screen.findByRole("region", { name: "Inbox" });
    await within(inbox).findByText("Invitation to join Greenridge Learning Centre");
    fireEvent.click(within(inbox).getByRole("button", { name: "Unread (1)" }));
    await waitFor(() =>
      expect(
        within(inbox).queryByText("Invitation to join Greenridge Learning Centre"),
      ).not.toBeInTheDocument(),
    );
    fireEvent.click(
      await within(inbox).findByRole("button", {
        name: 'Mark "Staff meeting on Thursday" as read',
      }),
    );
    expect(await within(inbox).findByText("No unread notifications")).toBeInTheDocument();
    fireEvent.click(within(inbox).getByRole("button", { name: "All" }));
    fireEvent.click(
      await within(inbox).findByRole("button", {
        name: 'Remove "Invitation to join Greenridge Learning Centre"',
      }),
    );
    await waitFor(() =>
      expect(
        within(inbox).queryByText("Invitation to join Greenridge Learning Centre"),
      ).not.toBeInTheDocument(),
    );
  });

  it("settings keep account notices in the app and save other choices", async () => {
    startDemo("teacher");
    renderAt("/notifications", NotificationsPage);
    const locked = await screen.findByRole("checkbox", { name: "Your account: In the app" });
    expect(locked).toBeChecked();
    expect(locked).toBeDisabled();
    const learningEmail = screen.getByRole("checkbox", { name: "Classes and learning: Email" });
    expect(learningEmail).not.toBeChecked();
    fireEvent.click(learningEmail);
    await waitFor(() =>
      expect(screen.getByRole("checkbox", { name: "Classes and learning: Email" })).toBeChecked(),
    );
    const prefs = await store.myNotificationPreferences();
    expect(prefs.find((p) => p.category === "learning" && p.channel === "email")?.enabled).toBe(
      true,
    );
  });

  it("a school admin sends a notice and sees it in the history", async () => {
    startDemo("school_admin");
    renderAt("/school/notices", SchoolNoticesPage);
    const send = await screen.findByRole("button", { name: "Send notice" });
    fireEvent.click(send);
    expect(await screen.findByText("Choose who should get the notice.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("checkbox", { name: "Teachers" }));
    fireEvent.change(screen.getByLabelText(/Title/), { target: { value: "Exam timetable ready" } });
    fireEvent.change(screen.getByLabelText(/Message/), {
      target: { value: "See the staff room board." },
    });
    fireEvent.click(send);
    expect(await screen.findByText(/Notice sent to \d+ (person|people)\./)).toBeInTheDocument();
    const history = screen.getByRole("region", { name: "Sent notices" });
    expect(await within(history).findByText("Exam timetable ready")).toBeInTheDocument();
    expect(within(history).getByText("Staff meeting on Thursday")).toBeInTheDocument();
  });

  it("a platform admin can address platform admins too", async () => {
    startDemo("platform_admin");
    renderAt("/admin/notices", PlatformNoticesPage);
    expect(await screen.findByRole("checkbox", { name: "Platform admins" })).toBeInTheDocument();
    expect(await screen.findByText("Planned maintenance on Sunday")).toBeInTheDocument();
  });
});
