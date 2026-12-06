# Acceptance testing (P10-12)

The scenarios that must pass before LearnBridge is used by a real school, how to run them, and where defects are logged.

**Status: written, not yet run.** No scenario on this page has been run yet. The owner asked for development without test runs. The scripts in `e2e/acceptance/` have not been run either, so expect to fix some selectors on the first run.

Related pages:

- The journeys these scenarios come from are in [plan/11-user-journeys.md](plan/11-user-journeys.md).
- The pilot that follows acceptance is in [pilot.md](pilot.md).
- Deployment and rollback are in [production.md](production.md).

## Where it runs

| Stage                   | Where                                                                              | What it proves                                                                  |
| ----------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| **1. Demo (scripted)**  | `npm run test:acceptance` on the local dev server or staging                       | Every page opens for its role; the main journeys work on screen                 |
| **2. Staging (manual)** | A separate Firebase staging project with the functions, rules and indexes deployed | The real rules: permissions, notifications, files, payments sandbox, live video |

Stage 2 is the one the tracker's definition of done asks for ("all acceptance scenarios pass in staging"). It can't start until a staging project exists and is deployed ([environments.md](environments.md)). **Never run these scenarios against the production project**: it holds real accounts.

### Entry criteria (before stage 2)

- The staging Firebase project is deployed: functions, Firestore and Storage rules, and indexes.
- Staging secrets are set:
  - PayFast **sandbox** keys;
  - LiveKit test keys;
  - Resend and Clickatell test keys, or delivery left off;
  - `AI_PROVIDER` as chosen for the run.
- The staging accounts below exist, and nothing in staging is real learner data (POPIA).
- `npm run test:acceptance` passes against staging (`E2E_BASE_URL=https://<staging>`).

### Exit criteria (acceptance passes)

- Every **Must** scenario passes in staging.
- No open **S1** or **S2** defects.
- Every open S3 or S4 defect has an owner and a decision: fix before the pilot, or accept for the pilot.
- The results table at the end of this page is filled in, with the date and the build (commit) tested.

### Staging accounts

Make these in staging only. Use `@staging.learnbridge.test`-style addresses that can't reach real people, except one inbox the tester controls for the email checks.

| Account         | Holds                                                                                            |
| --------------- | ------------------------------------------------------------------------------------------------ |
| Platform admin  | platform_admin, with an authenticator app (MFA)                                                  |
| School admin    | school_admin at "Acceptance High", with MFA                                                      |
| Teacher A       | Teaches Grade 9 Mathematics to class 9A                                                          |
| Teacher B       | Teaches Grade 9 English to 9A, so permission checks have a teacher who must _not_ see Maths work |
| Parent P        | Linked to learners L1 and L2, in two different grades                                            |
| Parent Q        | Not linked to anyone, so permission checks have a parent who must see nothing                    |
| Learners L1, L2 | Own logins; L1 in 9A                                                                             |
| Learner L3      | No login (parent-only access)                                                                    |

## The scenarios

Each scenario's columns:

- **ID**: AT-<role>-<number>.
- **Priority**: **Must** blocks the pilot; **Should** may be accepted with a workaround.
- **Check**:
  - **A**: scripted in `e2e/acceptance/` (demo mode).
  - **D**: scripted in the existing `e2e/demo.spec.ts`.
  - **M**: manual, in staging.

The scripted checks only prove what shows on screen in demo mode. Permission and data rules are proven by the manual staging run.

### Everyone

| ID       | Scenario                                                                                   | Expected                                                                                                 | Tasks              | Priority | Check                |
| -------- | ------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------- | ------------------ | -------- | -------------------- |
| AT-PAGES | Every page in each role's menu opens                                                       | Heading shown, no "This didn't load", no redirect                                                        | P1-03, all screens | Must     | A, M                 |
| AT-X-01  | Open another role's area (a learner opens `/admin`, `/school`, `/teach`, `/family`)        | "No access" page with "Go to my area"; none of the area's screens                                        | P2-03              | Must     | A, M                 |
| AT-X-02  | Sign up, confirm email, sign in, sign out, reset a forgotten password                      | Each step works; reset link works once                                                                   | P2-01, P2-02       | Must     | M                    |
| AT-X-03  | Sign in with Google                                                                        | Signed in to the same account as email sign-in for the same address                                      | P2-01              | Should   | M                    |
| AT-X-04  | Edit my profile: name, phone, language, photo; contact choices for email, SMS and WhatsApp | Saved; photo visible only to the right people                                                            | P2-04              | Must     | M                    |
| AT-X-05  | Notification centre: read, mark all read, archive; change a category's channels            | Counts update; a channel switched off gets no further messages                                           | P4-07, P4-08       | Must     | M                    |
| AT-X-06  | Switch the language and use the app with a keyboard and a screen reader                    | Labels translated where provided; every action reachable by keyboard; headings and labels read correctly | P10-08             | Should   | M                    |
| AT-X-07  | Use the app on a phone                                                                     | No sideways scrolling; menu works; forms usable                                                          | P1-02              | Must     | A (phone project), M |
| AT-X-08  | A suspended account signs in                                                               | Sees only the suspension notice                                                                          | P2-05              | Must     | M                    |
| AT-X-09  | Verify a certificate at `/verify/<code>` while signed out                                  | Real code shows the learner, award and school; a made-up code says it isn't valid                        | P10-06             | Should   | M                    |

### Platform admin

| ID        | Scenario                                                                 | Expected                                                                    | Tasks        | Priority | Check |
| --------- | ------------------------------------------------------------------------ | --------------------------------------------------------------------------- | ------------ | -------- | ----- |
| AT-ADM-01 | Sign in without MFA, then set it up                                      | Admin area asks for two-step sign-in first                                  | P2-06        | Must     | M     |
| AT-ADM-02 | Approve a pending school with a reason                                   | Status becomes Active; reason in the audit log                              | P3-01        | Must     | A, M  |
| AT-ADM-03 | Register a school with a first admin's email                             | Invitation sent; the admin accepts and lands in `/school`                   | P3-01, P3-03 | Must     | M     |
| AT-ADM-04 | Find a person; give and remove a role; suspend and reactivate an account | Changes need a reason, are audited, and take effect at their next page load | P2-03, P2-05 | Must     | D, M  |
| AT-ADM-05 | Create a plan and switch it off for new sign-ups                         | Parents no longer see it; existing subscribers keep it                      | P9-01        | Must     | M     |
| AT-ADM-06 | Payments: find a payment and an unmatched notice                         | Both listed with provider references                                        | P9-04        | Must     | M     |
| AT-ADM-07 | Send a notice to school admins                                           | Arrives for school admins only                                              | P4-07        | Should   | M     |
| AT-ADM-08 | AI settings: switch AI on with limits, then off                          | AI pages follow the switch; usage is counted                                | P10-01       | Should   | M     |
| AT-ADM-09 | Platform overview                                                        | Counts match the data                                                       | P4-01        | Should   | D, M  |

### School admin

| ID        | Scenario                                                                      | Expected                                                                  | Tasks         | Priority | Check |
| --------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------- | ------------- | -------- | ----- |
| AT-SCH-01 | Register a learner with consent                                               | Gets a learner number; consent recorded                                   | P3-05         | Must     | D, M  |
| AT-SCH-02 | Import learners from a spreadsheet with one bad row                           | Good rows imported; the bad row explained, nothing half-saved             | P3-07         | Must     | M     |
| AT-SCH-03 | Settings: academic year, terms, grades, policies                              | Saved; terms show on dashboards                                           | P3-02         | Must     | M     |
| AT-SCH-04 | Add, edit and archive a parent record; make a link code for a learner         | Parent can claim the record; code links the right child once              | P3-04, P3-06  | Must     | D, M  |
| AT-SCH-05 | Invite a teacher; suspend and reinstate them                                  | Invitation accepted; suspended teacher loses the school's screens         | P3-03         | Must     | M     |
| AT-SCH-06 | Classes: create, place learners, move a learner, assign Teacher A to 9A Maths | Class lists right; Teacher A sees 9A, Teacher B doesn't see 9A Maths work | P3-08, P3-10  | Must     | M     |
| AT-SCH-07 | Subjects offered per grade; a school's own subject                            | Learners can only take offered subjects                                   | P3-09         | Should   | M     |
| AT-SCH-08 | Timetable: weekly lessons and a calendar event with no lessons                | Shows for teachers, learners and parents; the event day has no lessons    | P4-06         | Must     | M     |
| AT-SCH-09 | Safeguarding: review a reported message                                       | Report visible to school admins only; action recorded                     | P7-05         | Must     | M     |
| AT-SCH-10 | School overview and analytics                                                 | Figures match the data; nothing from other schools                        | P4-02, P10-05 | Should   | M     |

### Teacher

| ID        | Scenario                                                                           | Expected                                                                         | Tasks               | Priority | Check                  |
| --------- | ---------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- | ------------------- | -------- | ---------------------- |
| AT-TCH-01 | Upload a PDF resource for Grade 9 Maths; publish it to 9A; keep a memo staff-only  | Learners in 9A see the PDF in the viewer; nobody but staff sees the memo         | P5-01 to P5-04      | Must     | M                      |
| AT-TCH-02 | Upload a file of the wrong type or too large                                       | Refused with a clear message                                                     | P5-02               | Must     | M                      |
| AT-TCH-03 | Set homework with a rubric and a due date; mark a submission; release the mark     | Learner sees it on time; mark visible only after release                         | P7-01, P7-03, P7-04 | Must     | M                      |
| AT-TCH-04 | Class announcement; reply to a parent's message                                    | Delivered to the class and parent; notifications follow preferences              | P7-05               | Must     | M                      |
| AT-TCH-05 | Offer meeting times; a parent books one and cancels it                             | Booking and cancellation shown to both                                           | P7-06               | Should   | M                      |
| AT-TCH-06 | Question bank, then a test with a scheduled sitting                                | Opens and closes on time; only 9A learners can start it                          | P8-01 to P8-03      | Must     | M                      |
| AT-TCH-07 | Mark written answers; moderate; release results                                    | Auto marks plus manual marks add up; released results reach learners and parents | P8-06 to P8-08      | Must     | M                      |
| AT-TCH-08 | Schedule a live lesson; admit from the waiting room; mute; chat; questions; record | Works with two real devices; attendance list right; recording plays back         | P6-01 to P6-13      | Must     | M                      |
| AT-TCH-09 | Whiteboard and annotation with a stylus on a tablet                                | Smooth drawing; palm ignored; saved                                              | P5-07 to P5-09      | Should   | M                      |
| AT-TCH-10 | Import a question paper, run extraction, fix and accept questions                  | Accepted questions appear in the question bank                                   | P5-05, P5-06        | Should   | M (needs Mathpix keys) |
| AT-TCH-11 | AI quiz draft and the AI tutor switch for a class                                  | Drafts need the teacher's review before learners see them                        | P10-02, P10-03      | Should   | M (needs AI on)        |
| AT-TCH-12 | Reports and a certificate for a learner                                            | Download opens; certificate verifies at `/verify`                                | P10-06              | Should   | M                      |

### Learner

| ID        | Scenario                                                      | Expected                                                                        | Tasks          | Priority | Check |
| --------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------- | -------------- | -------- | ----- |
| AT-LRN-01 | Home shows only my school, class, term and subjects           | No other learner's data anywhere                                                | P4-04          | Must     | D, M  |
| AT-LRN-02 | Submit homework with a file; submit again before the deadline | Latest version kept; late submissions marked late                               | P7-02          | Must     | M     |
| AT-LRN-03 | Sit a test; lose connection mid-way; come back                | Answers autosaved and restored; submits at the deadline if left open            | P8-04, P8-05   | Must     | M     |
| AT-LRN-04 | Integrity: leave the test tab                                 | Recorded for the teacher; answer key hidden until the sitting ends for everyone | P8-09, P10-09  | Must     | M     |
| AT-LRN-05 | Join a live lesson; raise a hand; ask a question              | Joins after admission; hand and question reach the teacher                      | P6-03 to P6-08 | Must     | M     |
| AT-LRN-06 | Save resources offline, tick them off offline, reconnect      | Progress synced once; "done" stays done                                         | P10-07         | Should   | M     |
| AT-LRN-07 | My results and my report                                      | Only released marks; levels right                                               | P8-08, P10-06  | Must     | M     |
| AT-LRN-08 | Without an active subscription, open a live lesson            | Told why they can't join; records still visible                                 | P9-02, P6-03   | Must     | M     |

### Parent

| ID        | Scenario                                                     | Expected                                                                                                                                    | Tasks                 | Priority | Check           |
| --------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- | -------- | --------------- |
| AT-PAR-01 | Claim the parent record the school made                      | Children appear on My family                                                                                                                | P3-04, P4-05          | Must     | M               |
| AT-PAR-02 | Link a child with the school's code                          | Child added; the code can't be reused                                                                                                       | P3-06                 | Must     | A, M            |
| AT-PAR-03 | Parent Q (not linked) tries a learner's page by address      | "Not found"; nothing about the learner shown                                                                                                | P3-06, P3-11          | Must     | M               |
| AT-PAR-04 | Subscribe L1 and pay in the PayFast sandbox; L2 stays unpaid | L1 active with a receipt; L2 unchanged                                                                                                      | P9-02 to P9-04, P9-06 | Must     | M               |
| AT-PAR-05 | Renewal reminder and expiry                                  | Reminder before the end; access ends after the grace period; no double charge                                                               | P9-05                 | Must     | M               |
| AT-PAR-06 | Pause and restore one child's access                         | Only that child changes; records kept; school admins notified                                                                               | P9-07, P9-08          | Must     | A, M            |
| AT-PAR-07 | Weekly summary and alerts                                    | "This week" panel matches the records; Sunday summary and alerts follow notification settings; nothing for a child whose consent is refused | P9-09                 | Must     | M               |
| AT-PAR-08 | Homework, results, timetable and live lessons for each child | Each child shows only their own                                                                                                             | P4-05, P7-04, P8-08   | Must     | M               |
| AT-PAR-09 | AI tutor switch for a child                                  | Child's tutor follows the switch                                                                                                            | P10-02                | Should   | M (needs AI on) |

### Whole-school journey (do once, in order)

One run through the main flow with every role, in staging:

1. The platform admin registers "Acceptance High", and the school admin accepts.
2. The school admin sets up the year, imports learners, invites Teachers A and B, and makes a link code for L1.
3. Parent P links L1 with the code and claims the record for L2, then subscribes L1 in the sandbox.
4. Teacher A publishes a resource, sets homework, schedules a live lesson and a test.
5. L1 reads the resource, joins the lesson, submits the homework and sits the test.
6. Teacher A marks and releases everything.
7. Parent P sees the marks, the "This week" panel and the notifications. Run `weeklySummaries` by hand from the Cloud Scheduler console to check the email.
8. Teacher B and Parent Q see none of it.

**Expected:** every step works without help, and step 8 shows nothing.

## Known limits before the run

These aren't defects, but testers need to know them:

- **AI is off by default** (`AI_PROVIDER=off`). AI pages say "isn't switched on yet" until it's switched on in staging.
- **Live video, OCR, payments and email/SMS** need their test keys in staging. In demo mode they're simulated.
- **Attendance** covers online lessons only, and only for learners with their own login. There's no class register yet.

## Defect log

Log each defect here or in GitHub Issues with the label `acceptance`. Severity:

- **S1:** data leak, data loss, security or POPIA risk, or payments wrong. Blocks the pilot.
- **S2:** a Must scenario can't be completed and has no workaround. Blocks the pilot.
- **S3:** it works but is wrong or confusing, or a Should scenario fails.
- **S4:** cosmetic or wording.

| ID   | Found in    | Severity | Summary                                                                                                                                                                                       | Owner | Status |
| ---- | ----------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- | ------ |
| D-01 | Code review | S4       | In demo mode, the parent's "This week" panel (P9-09) says "isn't switched on yet", because the demo store has no weekly summary. Add a demo summary built from the demo homework and results. | —     | Fixed  |

## Results

Fill this in for each staging run.

| Date | Build (commit) | Tester | Must passed | Should passed | Open S1/S2 | Decision |
| ---- | -------------- | ------ | ----------- | ------------- | ---------- | -------- |
|      |                |        |             |               |            |          |
