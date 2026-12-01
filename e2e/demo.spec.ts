import { expect, test, type Page } from "@playwright/test";

/**
 * Demo mode (docs/demo.md): sample data in the browser tab, no account, no
 * database. Safe to run anywhere.
 */

// Each test opens several pages, and the dev server compiles each on first use.
test.slow();

async function exploreAs(page: Page, title: string) {
  await page.goto("/demo");
  await page.getByRole("link", { name: `Explore as ${title}` }).click();
  // The dev server can take a while to load the page's scripts the first time.
  await expect(page.getByRole("region", { name: "Demo mode" })).toContainText(
    `exploring as ${title}`,
    { timeout: 60_000 },
  );
}

test("the sign-in page links to the demo", async ({ page }) => {
  await page.goto("/auth");
  await page.getByRole("link", { name: "Explore the demo" }).click();
  await expect(page).toHaveURL(/\/demo$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Explore LearnBridge with sample data",
  );
});

test("a school admin manages sample parents, and changes last for the tab", async ({ page }) => {
  await exploreAs(page, "School admin");
  await expect(page).toHaveURL(/\/school$/);

  await page.goto("/school/parents");
  await expect(page.getByRole("listitem", { name: "Mpho Khumalo" })).toBeVisible();

  await page.getByRole("button", { name: "Add a parent or guardian" }).click();
  await page.getByLabel(/First name/).fill("Lindiwe");
  await page.getByLabel(/Surname/).fill("Mabaso");
  await page.getByLabel(/Relationship to the learner/).selectOption("guardian");
  await page.getByLabel(/Email address/).fill("lindiwe.mabaso@demo.learnbridge.test");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByText(/Lindiwe Mabaso added/)).toBeVisible();

  await page.reload();
  await expect(page.getByRole("listitem", { name: "Lindiwe Mabaso" })).toBeVisible();

  await page
    .getByRole("region", { name: "Demo mode" })
    .getByRole("button", { name: "Reset data" })
    .click();
  await expect(page.getByRole("listitem", { name: "Lindiwe Mabaso" })).toHaveCount(0);
});

test("a platform admin sees the sample schools", async ({ page }) => {
  await exploreAs(page, "Platform admin");
  await page.goto("/admin/institutions");
  await expect(page.getByText("Bright Futures Tutoring")).toBeVisible();
  await expect(page.getByText("Greenridge Learning Centre")).toBeVisible();
});

test("a platform admin's home shows the platform overview", async ({ page }) => {
  await exploreAs(page, "Platform admin");
  await expect(page).toHaveURL(/\/admin$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Platform overview");
  await expect(page.getByRole("region", { name: "Platform summary" })).toContainText(
    "Active schools",
  );
  const schools = page.getByRole("region", { name: "Schools at a glance" });
  await expect(schools.getByRole("cell", { name: "Greenridge Learning Centre" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Services" })).toContainText(
    "Demo mode uses sample data",
  );
  await page
    .getByRole("region", { name: "Schools at a glance" })
    .getByRole("link", { name: "Manage schools" })
    .click();
  await expect(page).toHaveURL(/\/admin\/institutions$/);
});

test("a school admin's home shows the school overview", async ({ page }) => {
  await exploreAs(page, "School admin");
  await expect(page).toHaveURL(/\/school$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("School overview");
  await expect(page.getByRole("region", { name: "School summary" })).toContainText(
    "Learners enrolled",
  );
  await expect(page.getByRole("region", { name: "Learners by grade" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Attendance" })).toContainText(
    "Attendance isn't recorded yet",
  );
});

test("switching role and leaving the demo", async ({ page }) => {
  await exploreAs(page, "Teacher");
  await expect(page).toHaveURL(/\/teach$/);
  await page
    .getByRole("region", { name: "Demo mode" })
    .getByRole("link", { name: "Switch role" })
    .click();
  await page.getByRole("link", { name: "Explore as Parent" }).click();
  await expect(page).toHaveURL(/\/family$/);
  await page
    .getByRole("region", { name: "Demo mode" })
    .getByRole("button", { name: "Leave demo" })
    .click();
  await expect(page).toHaveURL(/\/auth$/);
  await expect(page.getByRole("region", { name: "Demo mode" })).toHaveCount(0);
});

test("a school admin registers a learner and gets a learner number", async ({ page }) => {
  await exploreAs(page, "School admin");
  await page.goto("/school/learners/new");
  await page.getByLabel(/First name/).fill("Naledi");
  await page.getByLabel(/Surname/).fill("Molefe");
  await page.getByLabel(/Date of birth/).fill("2012-02-02");
  await page.getByLabel(/^Grade/).selectOption("G09");
  await page.getByLabel(/Zanele Mahlangu/).check();
  await page.getByLabel("Mathematics", { exact: true }).check();
  await page.getByLabel(/has agreed to the school keeping this information/).check();
  await page.getByRole("button", { name: "Register learner" }).click();
  await expect(
    page.getByText(/Registered\. The learner number is LB\d{2}-\d{6}-\d\./),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: "Naledi Molefe" })).toBeVisible();
});

test("a parent sees each of their children", async ({ page }) => {
  await exploreAs(page, "Parent");
  const children = page.getByRole("list", { name: "Your children" });
  await expect(children.getByRole("listitem", { name: "Ayanda Khumalo" })).toBeVisible();
  await expect(children.getByRole("listitem", { name: "Lwazi Khumalo" })).toBeVisible();
});

test("a parent links another child with a school code", async ({ page }) => {
  await exploreAs(page, "Parent");
  const panel = page.getByRole("region", { name: "Link a child" });
  await panel.getByLabel(/Link code/).fill("grnr tj26");
  await panel.getByLabel(/You are the child's/).selectOption("guardian");
  await panel.getByRole("button", { name: "Link child" }).click();
  await expect(panel.getByText(/TJ at Greenridge Learning Centre is now linked/)).toBeVisible();
  await expect(
    page
      .getByRole("list", { name: "Your children" })
      .getByRole("listitem", { name: "Thando Mahlangu" }),
  ).toBeVisible();
});

test("a school admin imports learners from a spreadsheet", async ({ page }) => {
  await exploreAs(page, "School admin");
  await page.goto("/school/learners/import");
  const header =
    "First name,Surname,Date of birth,Grade,Subjects,Parent first name,Parent surname,Parent relationship,Parent email,Consent given";
  const csv = [
    header,
    "Kea,Nkosi,2012-01-01,Grade 9,Mathematics,Thandeka,Nkosi,Mother,thandeka@demo.learnbridge.test,Yes",
    "Zola,Nkosi,2012-01-01,Grade 4,Mathematics,Thandeka,Nkosi,Mother,thandeka@demo.learnbridge.test,Yes",
  ].join("\n");
  await page.getByLabel("Choose a spreadsheet").setInputFiles({
    name: "new-learners.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(csv),
  });
  await expect(page.getByText("1 ready")).toBeVisible();
  await expect(page.getByText(/Grade "Grade 4" isn't one your school offers/)).toBeVisible();
  await page.getByRole("button", { name: "Import 1 learner" }).click();
  await expect(page.getByText("1 learner imported.")).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Past imports" }).getByText("new-learners.csv"),
  ).toBeVisible();
});

test("a school admin opens a class list and moves a learner", async ({ page }) => {
  await exploreAs(page, "School admin");
  await page.goto("/school/classes");
  await page.getByRole("listitem", { name: "Class 9A" }).getByRole("link").click();
  await expect(page.getByRole("heading", { name: "Class 9A" })).toBeVisible();
  await expect(
    page.getByRole("list", { name: "Learners in 9A" }).getByText("Ayanda Khumalo"),
  ).toBeVisible();
  await page.getByRole("link", { name: "Ayanda Khumalo" }).click();
  const panel = page.getByRole("region", { name: "Class" });
  await panel.getByLabel("Move to").selectOption({ label: "9B" });
  await panel.getByRole("button", { name: "Change class" }).click();
  await expect(panel.getByText(/Class changed/)).toBeVisible();
  // The newest entry is the class they are in now (9B also appears from before April).
  await expect(
    panel.getByRole("list", { name: "Class history" }).getByRole("listitem").first(),
  ).toContainText(/9B.*to now/);
});

test("a learner sees only their own subjects", async ({ page }) => {
  await exploreAs(page, "Learner");
  const list = page.getByRole("list", { name: "My subjects" });
  await expect(list.getByText("Mathematics")).toBeVisible();
  await expect(list.getByText("Physical Sciences")).toHaveCount(0);
});

test("a teacher adds a resource that their learners can then see", async ({ page }) => {
  await exploreAs(page, "Teacher");
  await page.goto("/teach/resources");
  await page.getByRole("button", { name: "Add a resource" }).click();
  const editor = page.getByRole("region", { name: "Add a resource" });
  await editor.getByLabel(/Title/).fill("Exponents practice");
  await editor.getByLabel(/Grade and subject/).selectOption("G09|MATH");
  await editor.getByRole("button", { name: "Add resource" }).click();
  await expect(page.getByText(/Exponents practice added\./)).toBeVisible();
  await page.getByRole("button", { name: "Publish Exponents practice" }).click();
  await page.getByRole("listitem", { name: "9A" }).getByRole("checkbox").check();
  await page.getByRole("button", { name: "Publish to chosen classes" }).click();
  await expect(page.getByText("Published for 1 class.")).toBeVisible();
  await page.keyboard.press("Escape");

  await page
    .getByRole("region", { name: "Demo mode" })
    .getByRole("link", { name: "Switch role" })
    .click();
  await page.getByRole("link", { name: "Explore as Learner" }).click();
  await page.goto("/learn/resources");
  const maths = page.getByRole("region", { name: "Mathematics" });
  await expect(maths.getByRole("listitem", { name: "Exponents practice" })).toBeVisible();
  await expect(page.getByText("Algebra worksheet memo")).toHaveCount(0);
});

test("a teacher attaches a PDF, and a renamed program is refused", async ({ page }) => {
  await exploreAs(page, "Teacher");
  await page.goto("/teach/resources");
  const item = page.getByRole("listitem", { name: "Algebra practice worksheet" });
  await item.getByRole("button", { name: /Edit/ }).click();
  const editor = page.getByRole("region", { name: /Edit Algebra practice worksheet/ });

  await editor.getByLabel("File").setInputFiles({
    name: "notes.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("MZ this is not a PDF"),
  });
  await expect(editor.getByText(/contents don't match its type/)).toBeVisible();

  await editor.getByLabel("File").setInputFiles({
    name: "Practice answers.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4\n%%EOF\n"),
  });
  await editor.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Changes saved.")).toBeVisible();
  await expect(
    page.getByRole("listitem", { name: "Algebra practice worksheet" }).getByRole("button", {
      name: /Open file/,
    }),
  ).toBeVisible();
});

test("a school admin offers a subject in another grade", async ({ page }) => {
  await exploreAs(page, "School admin");
  await page.goto("/school/subjects");
  const row = page.getByRole("listitem", { name: "Robotics" });
  await row.getByLabel("Grade 10").check();
  await row.getByRole("button", { name: "Save Robotics" }).click();
  await expect(row.getByText("Saved.")).toBeVisible();
});

test("a teacher sees their assigned classes and a class list", async ({ page }) => {
  await exploreAs(page, "Teacher");
  await page.goto("/teach/classes");
  const card = page.getByRole("listitem", { name: "9A Mathematics" });
  await expect(card.getByText("Lead teacher")).toBeVisible();
  await card.getByRole("button", { name: "Class list" }).click();
  await expect(
    card.getByRole("list", { name: "Class list 9A" }).getByText(/Ayanda Khumalo/),
  ).toBeVisible();
});

test("notifications: the bell, the inbox, and a school notice reaching a teacher", async ({
  page,
}) => {
  await exploreAs(page, "School admin");
  await page.goto("/school/notices");
  await page.getByRole("checkbox", { name: "Teachers" }).check();
  await page.getByLabel(/Title/).fill("Fire drill at 10:00");
  await page.getByLabel(/Message/).fill("Please walk your class to the field.");
  await page.getByRole("button", { name: "Send notice" }).click();
  await expect(page.getByText(/Notice sent to \d+ (person|people)\./)).toBeVisible();

  await exploreAs(page, "Teacher");
  await page.getByRole("button", { name: "Notifications, 2 unread" }).click();
  const popover = page.getByRole("region", { name: "Recent notifications" });
  await expect(popover.getByText("Fire drill at 10:00")).toBeVisible();
  await popover.getByRole("link", { name: "See all notifications" }).click();
  await expect(page).toHaveURL(/\/notifications$/);
  const inbox = page.getByRole("region", { name: "Inbox" });
  await inbox.getByRole("button", { name: "Mark all as read" }).click();
  await expect(page.getByRole("button", { name: "Notifications", exact: true })).toBeVisible();
});

test("a parent opens a child's profile and sees only their own link", async ({ page }) => {
  await exploreAs(page, "Parent");
  await page.getByRole("link", { name: "Lwazi Khumalo" }).click();
  await expect(page.getByRole("heading", { name: "Lwazi Khumalo" })).toBeVisible();
  const family = page.getByRole("region", { name: "Parents and guardians" });
  await expect(family.getByText("Mpho Khumalo")).toBeVisible();
  await expect(page.getByRole("region", { name: "Attendance" })).toContainText(
    "Nothing recorded yet",
  );
});

test("a parent switches between children on the family dashboard", async ({ page }) => {
  await exploreAs(page, "Parent");
  const dashboard = page.getByRole("region", { name: "Child dashboard" });
  await expect(
    dashboard.getByRole("list", { name: "Ayanda's subjects" }).getByText("Taught by Amina Dlamini"),
  ).toBeVisible();
  await dashboard.getByLabel("Showing").selectOption({ label: "Lwazi" });
  await expect(dashboard.getByRole("list", { name: "Lwazi's subjects" })).toBeVisible();
  await expect(dashboard.getByText(/Not recorded yet \(tracker task P6-09\)/)).toBeVisible();
});

test("timetable: the school admin's class timetable and the teacher's week", async ({ page }) => {
  await exploreAs(page, "School admin");
  await page.goto("/school/timetable");
  await page
    .getByRole("combobox", { name: "Class", exact: true })
    .selectOption({ label: "8A (2026)" });
  await expect(page.getByRole("list", { name: "Timetable for 8A" })).toContainText("Mathematics");

  await exploreAs(page, "Teacher");
  await page.goto("/teach/timetable");
  await expect(page.getByText(/^Week of /)).toBeVisible();
  await page.getByRole("button", { name: "Next week" }).click();
  await expect(page.getByRole("region", { name: "Week" })).toBeVisible();
});

test("a teacher's dashboard shows their real classes and learner alerts", async ({ page }) => {
  await exploreAs(page, "Teacher");
  const summary = page.getByRole("region", { name: "Teaching summary" });
  await expect(summary.getByText("Lessons today")).toBeVisible();
  await expect(
    page.getByRole("list", { name: "Your classes" }).getByText("9A · Mathematics"),
  ).toBeVisible();
});
