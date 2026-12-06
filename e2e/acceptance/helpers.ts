import { expect, type Page } from "@playwright/test";

/**
 * Shared steps for the acceptance suite (docs/acceptance.md). Everything runs
 * in demo mode, so no account or database is touched.
 */

export type DemoRole = "platform_admin" | "school_admin" | "teacher" | "parent" | "learner";

/** Starts demo mode as a role, through the role's own link (/demo?as=…). */
export async function startDemo(page: Page, role: DemoRole, home: string) {
  await page.goto(`/demo?as=${role}`);
  await expect(page.getByRole("region", { name: "Demo mode" })).toBeVisible({ timeout: 60_000 });
  await expect(page).toHaveURL(new RegExp(`${home}$`), { timeout: 60_000 });
}

/**
 * The page opens for this role: it stays on its address (no redirect to sign-in
 * or "not allowed"), shows its heading, and nothing on it failed to load.
 */
export async function expectPageWorks(page: Page, path: string) {
  await page.goto(path);
  await expect(page).toHaveURL(new RegExp(`${path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`));
  await expect(page.locator("#main-content h1")).toBeVisible();
  await expect(page.locator(".state-panel--error")).toHaveCount(0);
  await expect(page.getByText("Something went wrong", { exact: false })).toHaveCount(0);
}
