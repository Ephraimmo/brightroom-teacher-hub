import { expect, test } from "@playwright/test";

import { startDemo } from "./helpers";

/**
 * Main journeys in demo mode (docs/acceptance.md). The school admin's learner
 * registration and parent management are already covered in e2e/demo.spec.ts
 * (AT-SCH-01, AT-SCH-04).
 */

test.slow();

test("AT-ADM-02 a platform admin approves a pending school", async ({ page }) => {
  await startDemo(page, "platform_admin", "/admin");
  await page.goto("/admin/institutions");
  const school = page
    .getByRole("listitem")
    .filter({ has: page.getByRole("heading", { name: "Bright Futures Tutoring" }) });
  await expect(school.getByText("Pending", { exact: true })).toBeVisible();
  await school.getByRole("button", { name: "Approve" }).click();
  const confirm = page.getByRole("group", { name: "Approve Bright Futures Tutoring" });
  await confirm.getByLabel(/Reason/).fill("Documents checked for the acceptance run");
  await confirm.getByRole("button", { name: "Confirm: approve" }).click();
  await expect(school.getByText("Active", { exact: true })).toBeVisible();
});

test("AT-PAR-02 a parent links a child with the school's code", async ({ page }) => {
  await startDemo(page, "parent", "/family");
  const panel = page.getByRole("region", { name: "Link a child" });
  await panel.getByLabel(/Link code/).fill("GRNR-TJ26");
  await panel.getByLabel(/You are the child's/).selectOption("guardian");
  await panel.getByRole("button", { name: "Link child" }).click();
  await expect(panel.getByRole("status")).toBeVisible();
  await expect(page.getByRole("list", { name: "Your children" })).toContainText("Thando");
});

test("AT-PAR-06 a parent pauses and restores one child's access", async ({ page }) => {
  await startDemo(page, "parent", "/family");
  await page.goto("/family/subscriptions");
  const access = page.getByRole("group", { name: "Learning access for Ayanda" });
  await expect(access.getByText("Access on")).toBeVisible();

  await access.getByRole("button", { name: "Pause Ayanda's access" }).click();
  await access.getByLabel(/Why are you pausing/).fill("Exam week break at home");
  await access.getByRole("button", { name: "Pause access" }).click();
  await expect(access.getByText("Access off")).toBeVisible();

  // Only Ayanda changes: Lwazi's access panel offers a pause, not a restore.
  await expect(
    page
      .getByRole("group", { name: "Learning access for Lwazi" })
      .getByRole("button", { name: "Restore Lwazi's access" }),
  ).toHaveCount(0);

  await access.getByRole("button", { name: "Restore Ayanda's access" }).click();
  await access.getByRole("button", { name: "Restore access" }).click();
  await expect(access.getByText("Access on")).toBeVisible();
});

test("AT-X-01 each role is kept out of the other roles' areas", async ({ page }) => {
  await startDemo(page, "learner", "/learn");
  for (const path of ["/admin", "/school", "/teach", "/family"]) {
    await page.goto(path);
    // The area shows "No access" with a way back, never the area's screens.
    await expect(page.getByText("No access")).toBeVisible();
    await expect(page.getByRole("link", { name: "Go to my area" })).toBeVisible();
    await expect(page.locator("#main-content h1")).toHaveCount(0);
  }
});
