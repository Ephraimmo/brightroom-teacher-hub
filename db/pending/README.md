# Database changes waiting for Lovable

Lovable owns the database schema (`drizzle/` and `supabase/migrations/`; see `AGENTS.md`). Each database change is written and tested here first, then applied **through Lovable**.

| File                              | Task         | Status                                                                                                                                                        |
| --------------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `P2-03-role-assignment.sql`       | P2-03        | Waiting to be applied (screen built: Admin → People)                                                                                                          |
| `P2-04-profile-management.sql`    | P2-04        | Waiting to be applied, **after P2-03** (screen: My profile)                                                                                                   |
| `P2-05-account-lifecycle.sql`     | P2-05        | Waiting to be applied, **after P2-04** (screens: People status, Audit log, suspended notice)                                                                  |
| `P2-06-mfa.sql`                   | P2-06        | Waiting to be applied, **after P2-05**. Afterwards platform admins must set up an authenticator app (My profile → Sign-in security) before admin screens work |
| `P3-01-schools-and-tenancy.sql`   | P3-01        | Waiting to be applied, **after P2-06** (screens: Admin → Schools, invitations, school home)                                                                   |
| `P3-02-school-settings.sql`       | P3-02        | Waiting to be applied, **after P3-01** (screen: School → Settings)                                                                                            |
| `P3-03-staff-management.sql`      | P3-03        | Waiting to be applied, **after P3-02** (screen: School → Staff)                                                                                               |
| `P3-04-guardians.sql`             | P3-04        | Waiting to be applied, **after P3-03** (screen: School → Parents; parents confirm on My profile)                                                              |
| `P3-05-learners.sql`              | P3-05        | Waiting to be applied, **after P3-04** (screens: School → Learners; parents see their children on My family)                                                  |
| `P3-06-link-children.sql`         | P3-06        | Waiting to be applied, **after P3-05** (screens: a learner's page → Parent link code; parents enter it on My family)                                          |
| `P3-07-learner-import.sql`        | P3-07        | Waiting to be applied, **after P3-06** (screen: School → Learners → Import from a spreadsheet)                                                                |
| `P3-08-classes.sql`               | P3-08        | Waiting to be applied, **after P3-07** (screens: School → Classes; a learner's page → Class)                                                                  |
| `P3-09-subjects.sql`              | P3-09        | Waiting to be applied, **after P3-08** (screens: School → Subjects; a class's page → Class subjects; learners see My subjects)                                |
| `P3-10-teaching-assignments.sql`  | P3-10        | Waiting to be applied, **after P3-09** (screens: a class's page → Who teaches; teachers see My classes)                                                       |
| `P3-11-learner-profiles.sql`      | P3-11        | Waiting to be applied, **after P3-10** (screens: a child's profile on My family; My learner profile; a learner from a teacher's class list)                   |
| `P4-01-platform-dashboard.sql`    | P4-01        | Waiting to be applied, **after P3-11** (screen: Admin → Home, the platform dashboard)                                                                         |
| `P4-02-school-dashboard.sql`      | P4-02        | Waiting to be applied, **after P4-01** (screen: School → Home, the school dashboard)                                                                          |
| `P4-03-teacher-dashboard.sql`     | P4-03        | Waiting to be applied, **after P4-02** (screen: Teaching workspace overview)                                                                                  |
| `P4-04-learner-dashboard.sql`     | P4-04        | Waiting to be applied, **after P4-02** (screen: My learning, the learner dashboard)                                                                           |
| `P4-05-parent-dashboard.sql`      | P4-05        | Waiting to be applied, **after P4-04** (screen: My family, the parent dashboard)                                                                              |
| `P4-06-timetable.sql`             | P4-06        | Waiting to be applied, **after P4-04** (screens: School → Timetable; Timetable for teachers, learners and parents)                                            |
| `P4-07-notifications.sql`         | P4-07        | Waiting to be applied, **after P4-06** (screens: the bell in the top bar, Notifications, School → Notices, Admin → Notices)                                   |
| `P5-01-resource-library.sql`      | P5-01        | Waiting to be applied, **after P4-07** (screens: Teaching → Resources, School → Resources, My learning → Resources)                                           |
| `P5-02-file-storage.sql`          | P5-02        | Waiting to be applied, **after P5-01** (creates the private "learning-files" bucket; screens: attach and download files on Resources)                         |
| `P5-04-resource-publishing.sql`   | P5-04        | Waiting to be applied, **after P5-02** (learners see resources only once published to their class; publish and notes on Resources)                            |
| `P5-05-question-papers.sql`       | P5-05        | Waiting to be applied, **after P5-04** (screens: Teaching → Question papers, School → Question papers)                                                        |
| `P5-07-paper-annotations.sql`     | P5-07        | Waiting to be applied, **after P5-05** (screen: a question paper → Annotate)                                                                                  |
| `P5-08-whiteboards.sql`           | P5-08        | Waiting to be applied, **after P5-07** (screen: Teaching → Whiteboard)                                                                                        |
| `P5-11-library-catalogue.sql`     | P5-11        | Waiting to be applied, **after P5-08** (screens: Teaching → Library, School → Library)                                                                        |
| `P4-08-notification-delivery.sql` | P4-08        | Waiting to be applied, **after P5-11** (email/SMS/WhatsApp sending; set the Resend and Clickatell secrets and a cron job, see docs/notifications.md)          |
| `P7-05-messaging.sql`             | P7-05        | Waiting to be applied, **after P5-02** (screens: Messages for teachers, learners and parents; School → Safeguarding)                                          |
| `P7-06-meetings.sql`              | P7-06        | Waiting to be applied, **after P7-05** (screens: Teaching → Parent meetings; My family → Meetings)                                                            |
| `P6-02-live-lessons.sql`          | P6-02        | Waiting to be applied, **after P7-06** (screens: Teaching → Live lessons; learners' and parents' Live lessons)                                                |
| `P6-03-join-lessons.sql`          | P6-03        | Waiting to be applied, **after P6-02** and **P9-07** (screens: Live lessons → Join, waiting room, admit and remove)                                           |
| `P6-06-moderation.sql`            | P6-06        | Waiting to be applied, **after P6-03** (classroom: allow or stop speaking, mute, mute all, remove)                                                            |
| `P6-07-raise-hand.sql`            | P6-07        | Waiting to be applied, **after P6-06** (classroom: raise and lower hand, speaking queue, decline)                                                             |
| `P6-08-lesson-chat.sql`           | P6-08        | Waiting to be applied, **after P6-07** and **P7-05** (classroom: chat, questions and answers, hide, chat off)                                                 |
| `P6-09-attendance.sql`            | P6-09        | Waiting to be applied, **after P6-08** (Live lessons → Attendance; needs the LiveKit webhook, see docs/plan/12-video-provider.md)                             |
| `P6-11-hybrid-room.sql`           | P6-11        | Waiting to be applied, **after P6-09** (classroom: room mode, who is in the room; attendance counts them)                                                     |
| `P5-10-live-board.sql`            | P5-10        | Waiting to be applied, **after P5-08 and P6-08** (classroom: attach, draw on and present a whiteboard; learners see it live)                                  |
| `P6-13-recordings.sql`            | P6-13        | Waiting to be applied, **after P6-08 and P3-02** (record a live lesson when the school allows it; consent, 90-day retention, audited replay)                  |
| `P7-01-assignments.sql`           | P7-01        | Waiting to be applied, **after P5-04** (screen: Teaching → Homework & tests). Not yet tested                                                                  |
| `P7-02-submissions.sql`           | P7-02        | Waiting to be applied, **after P7-01** (screen: My learning → Homework). Not yet tested                                                                       |
| `P7-03-marking.sql`               | P7-03        | Waiting to be applied, **after P7-02** (screens: Homework & tests → Mark work; learners see released feedback). Not yet tested                                |
| `P7-04-homework-progress.sql`     | P7-04        | Waiting to be applied, **after P7-03** (screens: homework progress on the teacher and parent dashboards). Not yet tested                                      |
| `P8-01-question-bank.sql`         | P8-01        | Waiting to be applied, **after P7-04** (screen: Question bank for teachers and school admins). Not yet tested                                                 |
| `P8-02-assessments.sql`           | P8-02        | Waiting to be applied, **after P8-01** (screen: Tests & exams for teachers and school admins). Not yet tested                                                 |
| `P8-03-assessment-scheduling.sql` | P8-03        | Waiting to be applied, **after P8-02** (screens: Schedule in Tests & exams; learner Tests & exams). Not yet tested                                            |
| `P8-04-exam-attempts.sql`         | P8-04        | Waiting to be applied, **after P8-03** (screen: learner sits a test at /learn/exams/...). Not yet tested                                                      |
| `P8-05-exam-autosave.sql`         | P8-05        | Waiting to be applied, **after P8-04**. Optional: schedule `close_overdue_attempts()` every minute. Not yet tested                                            |
| `P8-06-auto-marking.sql`          | P8-06        | Waiting to be applied, **after P8-05** (screen: Results on each sitting in Tests & exams). Not yet tested                                                     |
| `P8-07-exam-marking.sql`          | P8-07        | Waiting to be applied, **after P8-06** (screen: Mark / Release results in a sitting's Results). Not yet tested                                                |
| `P8-08-exam-results.sql`          | P8-08        | Waiting to be applied, **after P8-07** (screens: learner My results, parent Test results, class CSV export). Not yet tested                                   |
| `P8-09-exam-integrity.sql`        | P8-09        | Waiting to be applied, **after P8-08** (screen: Supervise on an open sitting; notice on the learner's start screen). Not yet tested                           |
| `P10-07-offline-progress.sql`     | P10-07       | Waiting to be applied, **last so far** (screens: My learning → Resources (Keep offline, Mark as done), My learning → Offline)                                 |
| `P9-01-plans.sql`                 | P9-01        | Waiting to be applied, **after P8-01** (screens: Admin → Plans; School → Plans; adds three starting plans)                                                    |
| `P9-02-subscriptions.sql`         | P9-02        | Waiting to be applied, **after P9-01** (screen: My family → Subscriptions; payments arrive in P9-03/P9-04)                                                    |
| `P9-03-payments.sql`              | P9-03, P9-04 | Waiting to be applied, **after P9-02** (screens: My family → Payments, Receipt; Admin → Payments; PayFast secrets, see docs/payments.md)                      |
| `P9-05-renewal-reminders.sql`     | P9-05        | Waiting to be applied, **after P9-03** (daily job: POST /api/cron/billing)                                                                                    |
| `P9-07-learner-suspension.sql`    | P9-07        | Waiting to be applied, **after P9-02** (screen: My family → Subscriptions → Pause access)                                                                     |
| `P9-08-learner-reactivation.sql`  | P9-08        | Waiting to be applied, **after P9-07** (screen: My family → Subscriptions → Restore access)                                                                   |

Apply them **in this order**: each file builds on the one before.

## How a change is tested

`src/test/db/harness.ts` starts a throw-away Postgres in memory (PGlite), sets it up like Lovable Cloud (the `anon`, `authenticated` and `service_role` roles, `auth.users`, `auth.uid()`), runs the migrations already applied, then the pending file. The tests sign in as different users and check what the **database** allows. Run them with `npm run test`.

## How to apply one

1. In Lovable, open the chat and paste:

   > Please apply this SQL as a new database migration exactly as written, without changes, then regenerate the Supabase types. It adds an audit log and secure functions for platform admins to assign roles.
   >
   > _(then paste the whole contents of the `.sql` file)_

2. Lovable will ask you to approve the migration. Approve it.
3. Check that Lovable pushed to GitHub: `drizzle/migrations/` (or `supabase/migrations/`) has the new file, and `src/integrations/supabase/types.ts` mentions `admin_grant_role`.
4. Tell Claude it's applied. The file is then marked as applied here.

The Admin → People screen is already built. Until the SQL is applied it shows "Role management isn't switched on in the database yet" instead of failing.

## After P2-03 is applied: make yourself the first platform admin

Only a platform admin can give out roles, so the first one has to be set by hand, once. In **Lovable → Cloud → Database → SQL editor**, run this with your own email:

```sql
insert into public.user_roles (user_id, role)
select id, 'platform_admin' from auth.users where email = 'YOUR-EMAIL-HERE'
on conflict do nothing;
```

From then on, give and remove roles in the app (**Admin → People**). Every change is written to the audit log with your reason.
