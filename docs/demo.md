# Demo mode

Anyone can explore LearnBridge without an account at **`/demo`**. There's also a link on the sign-in page and the landing page. You pick a role and the app fills with sample data.

## What it is

- **No accounts, no passwords, no database.** Demo mode never contacts Lovable Cloud:
  - each service module in `src/lib` checks `isDemo()` first and answers from `src/demo/demo-store.ts`;
  - the sign-in provider, role, account-status and MFA hooks do the same.
- **Changes stay in one browser tab.** Edits are kept in that tab's `sessionStorage`. They last through page reloads and role switches, and are gone when the tab closes.
  - "Reset data" in the demo banner puts the sample data back.
  - "Leave demo" ends demo mode.
- **The same rules as the real app.** The demo store copies the main rules of the `db/pending` SQL, so the screens show the same messages:
  - who may do what;
  - required reasons;
  - duplicate checks (for example, one active email per school);
  - "you can't change your own access" and "keep at least one school admin";
  - the error codes (LBRxx).

  The real rules still live in the database. The demo store is only a stand-in.

- **No two-step sign-in.** Demo accounts count as already verified. Adding or removing authenticator apps is switched off in the demo.
- **Starting the demo signs out any real account in that tab**, so demo and real data never mix. A real sign-in ends demo mode.

## Who you can be

| Role           | Person                    | What to try                                                                                                                                                                                                                                                                                                                                                                                                                                |
| -------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Platform admin | Thandi Nkosi              | Admin → Home (platform overview: counts, what needs attention, service health), Schools (approve _Bright Futures Tutoring_, which is pending), People (find `kagiso.molefe@demo.learnbridge.test`, change roles or account status), Audit log                                                                                                                                                                                              |
| School admin   | Lerato Mokoena, Principal | School → Home (school overview: counts by grade, what needs attention), Learners (register, edit, withdraw, make a parent link code, import from a spreadsheet), Classes (class lists, move learners, promote, class subjects, who teaches), Subjects (what's offered in each grade, add your own), Staff (suspend or reinstate staff, invite people), Parents (add, edit, archive), Settings (details, years and terms, grades, policies) |
| Teacher        | Amina Dlamini             | My classes shows Amina's real classes (8A, 9A Maths; 9B as co-teacher) with class lists; Resources is the school library (add material for Grade 8 and 9 Maths, which Amina teaches); the other teacher pages still use sample data; My profile shows an invitation from Riverside High to accept                                                                                                                                          |
| Parent         | Mpho Khumalo              | My family lists Ayanda and Lwazi; link Thando with the code `GRNR-TJ26`; My profile shows a parent record at Riverside High to confirm                                                                                                                                                                                                                                                                                                     |
| Learner        | Ayanda Khumalo            | My learning shows only Ayanda's own school, class 9A, the current term and subjects with their teachers; Resources lists material shared for Grade 9 subjects (never staff-only memos)                                                                                                                                                                                                                                                     |

Each role has its own link: `/demo?as=platform_admin`, `/demo?as=school_admin`, `/demo?as=teacher`, `/demo?as=parent` and `/demo?as=learner`.

## The sample data

The data is in `src/demo/demo-data.ts`:

- **Schools:** Greenridge Learning Centre (Gauteng, Grades 8 to 12), Riverside High School (KwaZulu-Natal) and Bright Futures Tutoring (pending approval).
- **Greenridge's people:** 5 staff, one of them suspended, and an open invitation.
- **Greenridge's parents:** 6 parent and guardian records, one of them archived.
- **Greenridge's classes:** 8A to 12A for 2026; Ayanda moved from 9B to 9A in April.
- **Greenridge's learners:** 6 learners in Grades 8 to 12 with subjects and parent links; Jason Adams has been withdrawn. Mpho Khumalo is the parent of Ayanda and Lwazi.
- **Calendar:** the 2026 school year with four terms, plus 2027.
- **Notifications** (`src/demo/demo-notification-data.ts`): each person has a few, some unread, and three notices have been sent: planned maintenance (platform, to school admins), a staff meeting (to Greenridge's teachers) and sports day (to Greenridge's parents and learners). New invitations, roles, parent records, child links and class placements made in the demo notify the person, as they do for real.
- **Timetable** (`src/demo/demo-timetable-data.ts`): Greenridge's 2026 weekly lessons for Amina (Mathematics, 8A, 9A, 9B) and Sibusiso (Physical Sciences, 10A, 11A), plus calendar events: end-of-year exams, prize-giving (no lessons) and Heritage Day.
- **Messages** (`src/demo/demo-messaging-data.ts`): one announcement to 9A (Algebra test) and one conversation between Amina and Mpho about Ayanda. Learner messaging is switched off at Greenridge, as in a new school; the teacher can post announcements, parents can report a message, and the school admin reviews reports under Safeguarding.
- **Meetings** (`src/demo/demo-meetings-data.ts`): four open meeting times from Amina in the coming days (one already booked by Mpho), so a parent can book or cancel and the teacher sees it.
- **Plans** (`src/demo/demo-plans-data.ts`): the platform's Monthly (R299), Term (R799) and Annual (R2 490) plans, and a Greenridge "Maths booster" package for Grades 8 to 10.
- **Subscriptions** (`src/demo/demo-subscriptions-data.ts`): Mpho's children have separate situations: Ayanda is active on Monthly, Lwazi's Term subscription is waiting for payment, and Thando has none. Payments themselves arrive later with the payment gateway.
- **Pausing access:** as the parent, pause Ayanda's access with a reason, then restore it. Ayanda's active subscription and records stay as they were; the learner's and school admin's notifications show the change.
- **Live lessons** (`src/demo/demo-live-lessons-data.ts`): two upcoming online lessons for Amina's 9A Mathematics and one that has ended, so the teacher can schedule, move or cancel one and the learner and parent see it. Nobody can join yet (joining is the next task).
- **Joining a live lesson:** "Today: factorising practice" is open right now (it started four minutes ago). As the learner (Ayanda, active subscription) press Join and wait; as the teacher open the classroom, let the learner in from the waiting room, or remove them. Lwazi's and Thando's accounts show why they can't join (no active plan).
- **Classroom:** in demo mode "Enter the room" opens a simulated classroom (no real video). The teacher's People panel works for real in the demo: allow or stop a learner speaking, mute one or all, remove with a reason.
- **Raise hand:** in the demo classroom the learner can raise and lower a hand and see their place in the queue; the teacher sees the queue, allows speaking (which lowers the hand) or declines.
- **Classroom chat:** in the demo classroom everyone can chat, learners can send questions, and the teacher answers them, hides messages and switches learner chat off. Phone numbers and links are refused for learners.
- **Attendance:** the ended lesson "Introduction to expressions" shows Ayanda arriving late and everyone else absent; in the live lesson the teacher's Attendance button updates as learners join.
- **Room setup:** Teaching > Room setup tests your own microphone, speakers and camera in the browser (it asks for permission); it works the same in demo mode.
- **Hybrid lessons:** in the demo classroom the teacher can switch on room mode, adjust the room-speaker volume and mark which learners are in the room; the Attendance button then counts them as present.
- **Live whiteboard:** in the demo classroom the teacher attaches one of their boards, draws and presents it; a learner who enters the same lesson sees the page (updated every few seconds in demo mode; with LiveKit it updates as the teacher draws).
- **Audit history:** a short one.

The emails end in `@demo.learnbridge.test`, which can't receive mail. Every name, EMIS number and phone number is made up. The dataset is meant to be replaced or extended: as new features arrive (classes, subjects, homework), add their sample records and demo store functions in the same way.

## Adding a feature to the demo

1. Add sample records to `DemoState` and `createDemoSeed()` in `src/demo/demo-data.ts`.
2. Add a function to `src/demo/demo-store.ts` with the same arguments and result as the real service function. Apply the same permission checks and error codes as the SQL.
3. In the service module, make the first line of the function `if (isDemo()) return demo.<name>(...)`.
4. Add a case to `src/test/demo.test.tsx`.

Changing the shape of `DemoState`? Bump `version` in three places: the `DemoState` type, `createDemoSeed()`, and the check in `state()` in the demo store. Tabs holding old saved data then start afresh.
- Lesson recording (P6-13): the sample school has recording on. The teacher can record; Watch shows a note because the demo makes no video.
