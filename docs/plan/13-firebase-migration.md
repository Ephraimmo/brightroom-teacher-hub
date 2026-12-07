# 13. Moving from Supabase to Firebase (Firestore)

**Decision (2026-12-03):** the product owner chose Firebase, with **Cloud Firestore** as the database, in place of Supabase / Lovable Cloud. This replaces the "Database", "Authentication" and "File storage" rows of [Technology stack](06-technology-stack.md).

Firebase project: `rfidproject-e2225`. Its name suggests it was made for another app. If so, create a dedicated LearnBridge project and change the `VITE_FIREBASE_*` values and `.firebaserc`. Don't share one project between two products.

## What changes

| Today (Supabase)                                                       | After (Firebase)                                                                                                                 |
| ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Postgres tables                                                        | Firestore collections (schema below)                                                                                             |
| 54 security-definer SQL files in `db/pending/`, 218 `rpc()` calls      | One callable Cloud Function `rpc` (`functions/src`), one handler per old SQL function, **same names, arguments and error codes** |
| Row-level security                                                     | Firestore rules: **deny by default**. Only owner-scoped reads are opened. Everything else goes through `rpc`                     |
| Supabase Auth (email/password, reset, TOTP MFA)                        | Firebase Authentication (email/password, reset, TOTP MFA; the Identity Platform upgrade is needed for MFA)                       |
| Supabase Storage + signed links                                        | Cloud Storage for Firebase. Signed URLs come from `rpc` after its permission checks; storage rules deny direct access            |
| `pg_cron` jobs (summaries, alerts, overdue exams)                      | Scheduled Cloud Functions (`onSchedule`)                                                                                         |
| Triggers (auto-marking on hand-in, audit)                              | Done inside the `rpc` handler in the same Firestore transaction                                                                  |
| Server code on Cloudflare Workers (`*.functions.ts`, payment webhooks) | Unchanged host. `firebase-admin` doesn't run on Workers, so server routes call Cloud Functions or verify ID tokens via REST      |

**Why one `rpc` function:** every `src/lib/*` module already calls `db.rpc(name, args)` and maps `{ code, hint }` errors to friendly text. [`firebaseRpc()`](../../src/integrations/firebase/rpc.ts) returns the same `{ data, error }` shape. So porting a module means writing its handlers on the server; the screens and message helpers stay as they are. Unported names return `PGRST202`, which the app already shows as "isn't switched on yet".

**Region:** Firestore and Functions run in `africa-south1` (Johannesburg), so learner data stays in South Africa (POPIA). The Firestore location **can't be changed after the database is created**, so check this before creating it.

## Things the owner needs to know

1. **Lovable.** Lovable Cloud's database, auth and Secrets features no longer apply. Lovable keeps hosting the front end and Workers code. AGENTS.md's database rule ("ask Lovable to change the schema") no longer covers Firestore. Firestore rules and functions are deployed with the Firebase CLI (`firebase deploy`) by someone with access to the Firebase project.
2. **Blaze plan.** Cloud Functions need the pay-as-you-go Blaze plan. At pilot size it should stay within the free quotas, but a card is required.
3. **Reporting.** Firestore has no joins or SQL. School-wide reports (analytics, CSV exports, results by class) are built by `rpc` handlers that read several collections, or from summary documents kept up to date on each write. A BigQuery export can be added later for heavy analytics.
4. **Existing data.** Lovable Cloud data (users, schools, learners, marks) is copied by a one-off script (stage F9). Users keep their email but **must reset their password**: Supabase password hashes can't be imported into Firebase Auth without the hash parameters.
5. **Other sessions.** Work still being built against Supabase (`db/pending/*.sql`) is the specification for the matching handler. Nothing is thrown away.

## Firestore data model

**One rule: every Postgres table becomes a Firestore collection with the same name, and every row a document with the same column names.** A row's uuid primary key is its document id. Tables keyed by several columns use those values joined by `_` (for example `user_roles/{user_id}_{role}` and `institution_memberships/{institution_id}_{user_id}_{role}`).

- **Dates and times:** `date` columns are `YYYY-MM-DD` text (so they compare as text), and `timestamptz` columns are Firestore Timestamps. Handlers return both to the app as ISO text, as PostgREST did.
- **Tenancy:** school-owned documents carry `institution_id`, and every handler checks the caller's membership of _that_ school (`functions/src/rpc/tenancy.ts`), as the row policies did.
- **Why this rule:**
  - Each SQL function ports almost line by line.
  - Composite indexes match the SQL indexes (`firestore.indexes.json`).
  - The F9 data copy is a straight row-to-document copy.
- **Reference data:** `grade_levels` is fixed, so it's a constant in the functions.

## Stages

Each stage is one tracker-sized task. **F10 is done (2026-12-04): the app uses Firebase only.** F5 and F7 were still open when it flipped; see _Done in F10_. Both are now ported (see _Done in F5_ and _Done in F7_).

| Stage   | Work                                                                                                                                          | Old SQL it replaces    |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| **F0**  | Foundation: SDK, config, backend switch, `rpc` adapter, Cloud Functions skeleton, deny-all rules, this plan                                   | –                      |
| **F1**  | Auth: sign-up, sign-in, reset, MFA, auth provider, ID tokens for Workers server routes; profiles, roles, account states                       | P2-03 to P2-06         |
| **F2**  | Schools and people: tenancy, settings, staff, guardians, learners, linking, import, classes, subjects, teaching assignments, learner profiles | P3-01 to P3-11         |
| **F3**  | Dashboards, timetable, notifications and delivery                                                                                             | P4-01 to P4-08         |
| **F4**  | Resources, file storage (signed URLs), publishing, papers, annotations, whiteboards, library                                                  | P5-01 to P5-11         |
| **F5**  | Live lessons (LiveKit tokens) and joining                                                                                                     | P6-02, P6-03           |
| **F6**  | Assignments, submissions, marking, homework progress, messaging, meetings                                                                     | P7-01 to P7-06         |
| **F7**  | Question bank, assessments, sittings, attempts, autosave, auto-marking, marking, results, integrity                                           | P8-01 to P8-09         |
| **F8**  | Plans, subscriptions, PayFast payments, suspension and reactivation, academic summaries (scheduled), offline progress                         | P9-01 to P9-09, P10-07 |
| **F9**  | One-off data copy from Lovable Cloud to Firestore; users invited to set a new password                                                        | –                      |
| **F10** | Flip the switch, remove the Supabase client and `db/pending`, update docs (environments, deployment, costs)                                   | –                      |

Each port moves the SQL checks into the handler. That covers who may call it, which school, consent, and validation with the same `LBR…` codes and hints. Multi-document writes run in a Firestore transaction.

## Running it

```sh
# once
npm install -g firebase-tools
firebase login
cd functions && npm install

# deploy rules, indexes and functions (needs Blaze)
firebase deploy --only firestore,storage,functions:learnbridge

# local emulators for development
firebase emulators:start --only auth,firestore,functions,storage
```

## Done in F0

- `firebase` web SDK added to the app.
- [`src/integrations/firebase/client.ts`](../../src/integrations/firebase/client.ts): lazy app, Auth, Firestore, Functions (`africa-south1`), Storage.
- [`src/integrations/firebase/rpc.ts`](../../src/integrations/firebase/rpc.ts): `firebaseRpc(name, args)` with Supabase-shaped results and error codes.
- `src/config/backend.ts`: the `VITE_DATA_BACKEND` switch (removed in F10).
- `firebase.json`, `.firebaserc`, `firestore.rules` and `storage.rules` (deny by default), `firestore.indexes.json`.
- `functions/`: the `rpc` callable with a handler registry and `fail(code, message, hint)`; first handler `whoami`.

## Done in F1 (auth, accounts)

Not tested (developed only).

- **One auth facade:** [`src/lib/auth-client.ts`](../../src/lib/auth-client.ts) covers sign-in, sign-up, reset, sign-out and two-step sign-in for both backends. The screens (`/auth`, `/auth/mfa`, `/reset-password`, Account → Security), the auth provider, sign-out and the demo picker use only it. The Firebase side is [`src/integrations/firebase/auth.ts`](../../src/integrations/firebase/auth.ts).
- **Behaviour kept:**
  - Email must be confirmed before sign-in.
  - Authenticator-app (TOTP) codes. Firebase asks for the code during sign-in, so `/auth/mfa` completes the pending sign-in.
  - Google sign-in. The Lovable button is hidden on Firebase.
- **Shared `rpc()`:** [`src/lib/rpc.ts`](../../src/lib/rpc.ts) calls Supabase or Firebase. The profile, roles, account status, admin people and audit modules use it.
- **Cloud Function handlers:** [`functions/src/rpc/accounts.ts`](../../functions/src/rpc/accounts.ts) has `ensure_my_profile`, `my_profile`, `my_roles` (global roles; school roles come in F2), `my_account_status`, `update_my_profile`, `set_my_avatar`, `is_platform_admin`, `admin_find_user`, `admin_grant_role`, `admin_revoke_role`, `admin_get_account_status`, `admin_set_account_status`, `admin_audit_log`, `admin_mfa_factor_count` and `admin_reset_mfa`. Platform admin powers need an active account **and** a session signed in with the second factor, as P2-06 required.
- **Profile photos:** stored in Cloud Storage under `avatars/<uid>/`. Only the owner can touch them (`storage.rules`). They're read through the SDK; no public download URLs.
- **Workers:** [`src/integrations/firebase/auth-middleware.ts`](../../src/integrations/firebase/auth-middleware.ts) provides:
  - `attachFirebaseAuth`, which sends the ID token.
  - `requireFirebaseAuth`, which verifies it with `jose` against Google's keys.
  - `serverRpc()`, which calls `rpc` as the user.

  The video and payment server functions move to this in F5 and F8.

### Firebase console set-up needed before switching (owner)

1. **Authentication → Sign-in method:** enable _Email/Password_ and _Google_.
2. **Authentication → Settings:** upgrade to **Identity Platform** (needed for MFA), then enable **TOTP** multi-factor. Command: `gcloud identity-platform` or the REST `projects.updateConfig` call with `mfa.providerConfigs: [{ state: ENABLED, totpProviderConfig: { adjacentIntervals: 1 } }]`.
3. **Authentication → Settings → Authorized domains:** add the LearnBridge site's domain(s).
4. **Authentication → Templates → Password reset → Customize action URL:** `https://<site>/reset-password`. The page reads `oobCode` from the link.
5. **Firestore:** create the database in **`africa-south1`**, then `firebase deploy --only firestore,storage`.
6. **Blaze plan**, then `cd functions && npm install && npm run deploy`.
7. **Existing platform admins:** after the F9 data copy, each must set up an authenticator again (Supabase factors can't be moved).

## Done in F2 (schools and people)

All of P3-01 to P3-11, in one session. Not tested (developed only).

| Task                                 | Handler file (`functions/src/rpc/`) | Client module (`src/lib/`) |
| ------------------------------------ | ----------------------------------- | -------------------------- |
| P3-01, P3-02 schools, invitations    | `tenancy.ts`                        | `schools.ts`               |
| P3-03 settings, grades, years, terms | `school-settings.ts`                | `school-settings.ts`       |
| P3-03 staff                          | `staff.ts`                          | `staff.ts`                 |
| P3-04 parents                        | `guardians.ts`                      | `guardians.ts`             |
| P3-05 learners                       | `learners.ts`                       | `learners.ts`              |
| P3-06 link codes                     | `link-children.ts`                  | `link-codes.ts`            |
| P3-07 bulk import                    | `learner-import.ts`                 | `learner-import.ts`        |
| P3-08 classes                        | `classes.ts`                        | `classes.ts`               |
| P3-09 subjects                       | `subjects.ts`                       | `subjects.ts`              |
| P3-10 teaching assignments           | `teaching.ts`                       | `teaching.ts`              |
| P3-11 learner profiles               | `learner-profile.ts`                | `learner-profile.ts`       |

Notes:

- `list_institutions` and `grade_levels` replace direct table reads. `my_roles` includes school roles and `parent`.
- Grade levels and CAPS subjects are constants (`GRADE_LEVELS`, `SUBJECTS`); only school-added subjects are documents in `subjects`.
- Database triggers became explicit writes in the same transaction:
  - withdrawing a learner, or changing their grade, ends their class membership (`learners.ts`);
  - suspending or removing a staff member ends their teaching assignments (`endTeachingFor` in `teaching.ts`, called by `set_staff_status`).
- Teachers can read the lists of classes they teach: `installTeachingAccess()` in `registry.ts` widens `class_list` access. `canViewLearner` in `teaching.ts` is the full `can_view_learner()` check; `can_view_learner` and `teaches_learner` are also callable.
- `teaching_assignments` documents also store `user_id`, so later stages can look up a teacher's classes without joining memberships.

## Done in F3 (dashboards, timetable, notifications)

All of P4-01 to P4-08. Not tested (developed only).

| Task                         | Handler file (`functions/src/rpc/`)                  | Client module (`src/lib/`)                                                                                            |
| ---------------------------- | ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| P4-01 to P4-05 dashboards    | `dashboards.ts`                                      | `platform-dashboard.ts`, `school-dashboard.ts`, `teacher-dashboard.ts`, `learner-dashboard.ts`, `family-dashboard.ts` |
| P4-06 timetable and calendar | `timetable.ts`                                       | `timetable.ts`                                                                                                        |
| P4-07 notifications          | `notifications.ts`                                   | `notifications.ts`                                                                                                    |
| P4-08 delivery               | `notifications.ts` (claim, record, provider reports) | `notification-dispatch.server.ts`, route `api.webhooks.resend.tsx`                                                    |

Notes:

- **Notification categories** are constants (`NOTIFICATION_CATEGORIES`), like grade levels.
- **`notifyUser()` / `notifyQuietly()`** in `notifications.ts` replace `notify_user()`. Other stages should import them; `notifyQuietly` never throws.
- **The old database triggers** (new role, invitation, parent record, child linked, class placement) are Firestore triggers in [`functions/src/notification-functions.ts`](../../functions/src/notification-functions.ts). They run after the change is saved, so a failed notification never blocks it. "Linked it yourself" is told apart by the link's `created_by`.
- **Sending stays on the app server** (Workers), which holds the Resend and Clickatell keys. It claims and records deliveries through `notificationServer`, an HTTPS function guarded by the shared secret `NOTIFY_SERVER_KEY` (header `x-notify-key`). `src/integrations/firebase/notification-server.server.ts` calls it; the dispatcher and the Resend webhook choose it when Firebase is on.
- **Timetable times** are school-local "HH:MM:SS"; reads turn them into real instants with the school's timezone (`zonedInstant`, using `Intl`). Saves at one school are serialised through `timetable_locks/{school}`. A teacher clash between two schools saved at the same instant isn't serialised; Postgres had the same per-school lock.
- **Platform summary** lists every Firebase Authentication account (`listUsers`) and counts two-step sign-in from Authentication's enrolled factors.
- **Indexes:** `firestore.indexes.json` has the composite indexes these queries need (audit log by school and time, inbox, notices, delivery queue).

### Set-up needed before switching (owner)

1. `firebase functions:secrets:set NOTIFY_SERVER_KEY` with a random value of at least 32 characters. Put the same value in the Workers secrets as `NOTIFY_SERVER_KEY`.
2. `firebase deploy --only firestore:indexes` before the functions, so the new queries don't fail while indexes build.

## Done in F8 (billing, without P9-09)

Not tested (developed only). P9-09 (academic summaries) is a separate task.

- **Handlers:** [`functions/src/rpc/billing.ts`](../../functions/src/rpc/billing.ts) ports P9-01 (plans), P9-02 (subscriptions), P9-03 (payments), P9-05 (renewal reminders), P9-07 (parent suspension) and P9-08 (reactivation). Names, arguments and error codes are the same as the SQL. The client modules `src/lib/plans.ts`, `subscriptions.ts` and `suspensions.ts` now use the shared `rpc()`; `payments/payments.ts` already did.
- **Server-only operations:** signed-in users can't call these. Recording a payment notice and the daily job are in [`functions/src/billing-functions.ts`](../../functions/src/billing-functions.ts):
  - `billingServer` is an HTTPS function guarded by the shared secret `BILLING_SERVER_KEY` (header `x-billing-key`). The PayFast notice route (`/api/payments/payfast`) still verifies the notice with PayFast first, then sends it here.
  - `billingDay` runs every day at 06:00 South African time and replaces the external `/api/cron/billing` call (that route still works for running the job by hand).
- **Checkout:** `startCheckoutFirebase` in `src/lib/payments/checkout.functions.ts` signs in with the Firebase ID token and calls `create_subscription_payment` as the user.
- **Receipt numbers** come from `counters/receipt_number_seq`, increased in the same transaction that completes the payment.
- **Reconciliation:** each payment keeps `notices` and `last_outcome`, so the admin list needs no per-row queries.
- **Uniqueness:** "one plan name per scope", "one live subscription per learner and plan" and "one open parent suspension per child" are checked inside a Firestore transaction. Firestore has no unique indexes, so two exactly simultaneous requests could both pass. That's acceptable at pilot scale; a lock document per key would close it.
- **Notifications:** billing uses the F3 `notify_user` port (`notifyQuietly` and `roleRecipients` in `functions/src/rpc/notifications.ts`), so notification preferences and email/SMS delivery apply, as they did in the SQL.

### Set-up needed before switching (owner)

1. `firebase functions:secrets:set BILLING_SERVER_KEY` with a random value of at least 32 characters. Put the same value in the Workers secrets as `BILLING_SERVER_KEY`.
2. Deploy the functions. `billingDay` needs Cloud Scheduler, which the Blaze plan includes.

## Done in F4 (resources, files, publishing, papers, whiteboards, library)

Not tested (developed only).

- **Handlers:**
  - [`functions/src/rpc/resources.ts`](../../functions/src/rpc/resources.ts) ports P5-01 (library, folders), P5-02 (file upload and attach) and P5-04 (notes, publishing to classes).
  - [`papers.ts`](../../functions/src/rpc/papers.ts) ports P5-05 (question papers), P5-07 (annotations) and P5-11 (licences, approval, catalogue).
  - [`whiteboards.ts`](../../functions/src/rpc/whiteboards.ts) ports P5-08.
  - Names, arguments and error codes are the same as the SQL. Where a later file replaced a function, the later version was ported (`my_resources` and `can_read_file` follow P5-04's "published to your class" rule).
- **Client modules:** `src/lib/resources.ts`, `publishing.ts`, `question-papers.ts`, `annotations.ts`, `whiteboards.ts` and `library.ts` use the shared `rpc()`.
- **Files:** [`functions/src/rpc/storage.ts`](../../functions/src/rpc/storage.ts) holds the shared helpers: `checkUploadRequest`, `signedUploadUrl`, `signedReadUrl`, `storedObjectMatches` and `deleteStoredObject`.
  - Objects live in the default bucket under `learning-files/<school>/<upload id>/<name>`. `storage.rules` denies all direct access there.
  - `begin_file_upload` also returns a signed PUT link (15 minutes). The declared type and exact size are part of the signature, and existing objects can't be overwritten.
  - `finish_file_upload` checks Cloud Storage's own record of the size and type, and deletes the object on a mismatch.
  - New handler `learning_file_link(p_path, p_download_as)`: after the `can_read_file` check, it returns a 5-minute signed download link. On Supabase the storage policy did this.
  - `src/lib/files.ts` exports `putFileInSlot` and `removeUnfinishedUpload` for other upload flows, such as F6 submissions.
- **Uniqueness and ordering** (folder names, one annotation layer per person and page, page positions) are checked inside Firestore transactions. Annotation layers and publications use composite document ids, so they're unique by construction.

### Set-up needed before switching (owner)

1. **Signing links:** give the Cloud Functions service account the **Service Account Token Creator** role on itself (`roles/iam.serviceAccountTokenCreator`). Without it, signed links fail.
2. **Bucket CORS:** let the site PUT and GET learning files, for example `gsutil cors set cors.json gs://<bucket>` with origin `https://<site>`, methods `GET` and `PUT`, and response headers `Content-Type`, `x-goog-content-length-range` and `x-goog-if-generation-match`.
3. `firebase deploy --only storage` for the updated `storage.rules`.
4. **Existing files:** the F9 data copy moves the Supabase `learning-files` bucket objects to the same paths under `learning-files/`.

## Done in F6 (assignments, submissions, marking, homework, messaging, meetings)

Developed only, not tested. The handlers are in `functions/src/rpc`:

- `assignments.ts` (P7-01 to P7-04). Assignments, attachments, submissions and versions, rubrics, marks, release and return, learner results, homework progress. Submission ids are `docId(assignment, learner)`, so each learner has one submission per assignment. Uploads use F4's signed links (`begin_submission_upload` returns `upload_url` and `upload_headers`). Two read rules are registered with `addFileReadRule` in `resources.ts`. Attachments can be read by learners the assignment reaches and by their parents. Submitted work can be read by its uploader, the subject's teachers and school admins.
- `messaging.ts` (P7-05). Class announcements, teacher conversations, messages, read markers and message reports. It follows the school's messaging policy from `institutions.settings.policies`. New messages notify people in the new "messages" notification category.
- `meetings.ts` (P7-06). Meeting slots and bookings. A slot's `booking_id` holds its live booking, and the booking runs in a transaction, so a slot can't be double-booked.
- Client modules switched to `rpc()`: `assignments`, `submissions` (uploads through `putFileInSlot`), `marking`, `homework`, `messaging`, `meetings`.
- `firestore.indexes.json` has new indexes for messages, class announcements and meeting slots.

## Done in F9 (data copy from Lovable Cloud)

Developed only, not tested, and **not run**. The owner runs it once, from their own machine, with their own keys.

- **What there is to copy.** Lovable Cloud holds only the sign-in accounts and the `profiles` and `user_roles` tables. Every `db/pending` change is still waiting to be applied (`db/pending/README.md`). There are no school, learner, lesson or billing rows to copy.
- **The script.** [`functions/scripts/copy-from-lovable.ts`](../../functions/scripts/copy-from-lovable.ts) runs with Node's built-in TypeScript support:
  - Accounts become Firebase Authentication users with the **same uid**, so every `user_id` stays valid. The email, whether it was confirmed, the name, the dates and any ban carry over.
  - Profiles become `profiles/{uid}` in the shape `ensure_my_profile` creates. Roles become `user_roles/{uid}_{role}`.
  - Anything already in Firebase is left alone, so it is safe to run again.
  - Copied roles are marked `copied_from`, and the `onRoleGranted` trigger skips them, so nobody is told about a "new" role.
- **Not copied:**
  - Passwords. The admin API doesn't expose them, so everyone sets a new one through the invitation email.
  - Authenticator apps (MFA). The script lists who used one; platform admins must set theirs up again.
  - Phone numbers (sign-in is by email).
  - Lovable's `avatar_url`, which the app already ignores.

### Owner steps

1. **Credentials.** Set these as environment variables, never in the repo:
   - `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` (from Lovable Cloud)
   - `GOOGLE_APPLICATION_CREDENTIALS` (a Firebase service-account key file)
   - `VITE_FIREBASE_API_KEY` (already in `.env`)
2. **Rehearse.** Set `FIRESTORE_EMULATOR_HOST` and `FIREBASE_AUTH_EMULATOR_HOST`, then run the steps below against the emulators.
3. **Run.** From `functions/`:
   - `node scripts/copy-from-lovable.ts --project <id>`. This is a dry run: it prints the counts and any problems and writes nothing.
   - `node scripts/copy-from-lovable.ts --project <id> --write`. This copies the data.
4. **Email template.** In the Firebase console (Authentication → Templates), change the password reset email to say "Set your password for LearnBridge".
5. **Invite.** Run `node scripts/copy-from-lovable.ts --project <id> --send-invites`. Each person gets one email; `migration_invites/{uid}` records it.
6. **Try one account first.** Add `--only <email>` to any step. Copy and invite right before F10, so accounts made on Lovable Cloud in between aren't missed. Running it again picks them up.

## Done in F5 (live lessons)

Developed only, not tested. All of P6-02 to P6-13 and P5-10.

| SQL it replaces                                                                                               | Handler file (`functions/src/rpc/`) |
| ------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| P6-02 schedule, change, cancel, lists; P6-03 join, waiting room                                               | `live-lessons.ts`                   |
| P6-06 moderation, P6-07 hands, P6-08 chat, P6-09 attendance, P6-11 hybrid room, P5-10 board, P6-13 recordings | `live-room.ts`                      |

- **Collections:** `live_lessons`, `live_lesson_participants/{lesson}_{user}`, `live_lesson_chat` (numeric ids that rise with time, so the app pages with "after id"), `live_lesson_inroom`, `live_presence`, `live_presence_events` (LiveKit event ids, so a repeat delivery changes nothing), `live_recordings`, `live_host_locks/{user}`.
- **Locks replace Postgres rules.** A host's overlapping lessons are stopped by every schedule and change reading and writing `live_host_locks/{user}` in one transaction. One active recording per lesson is checked inside a transaction.
- **liveServer** (`functions/src/live-functions.ts`) takes LiveKit's webhook events from the app server: `record_lesson_presence`, `close_lesson_presence`, `record_egress_event`. Key: `LIVE_SERVER_KEY` (header `x-live-key`). These three are not rpc handlers.
- **purgeRecordings** runs daily and marks recordings past 90 days as deleted. The files are in the S3-compatible recordings bucket (not Firebase Storage), so add a lifecycle rule of 95 days there.
- **Indexes** added for lessons by class and by school over time, and for chat paging and the per-person rate limit.
- Room names stay `lesson-<id>`, so lesson ids must remain `newId()` uuids (the webhook reads them back).

## Done in F10 (switch to Firebase, Supabase removed)

Developed only, not tested. The owner chose to flip **before F5 (live lessons) and F7 (exams) were ported**.

### What changed

- **One backend.** The app calls only Firebase. `src/config/backend.ts` and `VITE_DATA_BACKEND` are gone. `rpc()` always calls the `rpc` Cloud Function, and `auth-client.ts` always uses Firebase Authentication.
- **Removed:**
  - The generated Lovable / Supabase files (`src/integrations/supabase/`, `src/integrations/lovable/`, `supabase/config.toml`).
  - The packages `@supabase/supabase-js`, `@lovable.dev/cloud-auth-js` and `@electric-sql/pglite`.
  - The "Continue with Lovable" sign-in button.
  - `src/lib/mfa-admin.functions.ts`. The `admin_reset_mfa` handler replaces it.
- **`db/pending/` and its Postgres test suite** (`src/test/db-*.test.ts`, `src/test/db/`) are removed. The SQL is still in git history, before this commit. The ported handlers' comments name the file each one came from.
- **Server functions** use `requireFirebaseAuth` and `serverRpc(context.idToken, …)`. `attachFirebaseAuth` is the global function middleware in `src/start.ts`. This covers video, recordings and checkout. Id checks accept Firebase uids.
- **Server routes:**
  - Billing and PayFast use `billingServer`. Resend delivery reports and the notification sender use `notificationServer`.
  - Cron routes check `CRON_SECRET` in `src/lib/cron-auth.server.ts`. The old `LOVABLE_CRON_SECRET` still works.
- **LiveKit webhook.** It sends attendance and recording events to a `liveServer` Cloud Function (`src/integrations/firebase/live-server.server.ts`, shared secret `LIVE_SERVER_KEY`). F5 must add that function. Until then the webhook answers "Retry later".
- **Docs updated:**
  - `docs/environments.md`, [deployment](09-deployment.md) and [costs](10-costs.md). The Firebase cost figures are rough and unverified.
  - The technology stack note, `docs/notifications.md`, `docs/testing.md` and `.env.example`.

### Not working until ported

Nothing now. F5 and F7 have since been ported, so no screen shows "isn't switched on yet" (PGRST202) because a stage is missing.

### Owner steps before publishing

The order matters, because the published app depends on all of it.

1. **Project.** Use a dedicated LearnBridge Firebase project if possible (see _Things the owner needs to know_). Switch on the Blaze plan.
2. **Console setup.** Complete the console steps in F1, F3, F4 and F8: auth providers, Identity Platform MFA, the bucket CORS rule and token-creator role.
3. **Secrets.** Set these as Functions secrets, and the same values in Lovable Secrets:
   - `BILLING_SERVER_KEY`
   - `NOTIFY_SERVER_KEY`
   - `LIVE_SERVER_KEY`
4. **Deploy:** `firebase deploy --only firestore,storage,functions:learnbridge`.
5. **Copy the data (F9).** Run the copy and send the invitations.
6. **Scheduled job.** Add `CRON_SECRET` to Lovable Secrets. Create the Cloud Scheduler job for `/api/cron/notifications` (`docs/notifications.md`).
7. **Disconnect Lovable Cloud** in the Lovable editor, so it doesn't regenerate `src/integrations/supabase/` or re-add `attachSupabaseAuth` to `src/start.ts`. If it does, delete them again.
8. **Turn on backups.** Switch on Firestore scheduled backups and point-in-time recovery ([deployment](09-deployment.md)).
9. **Publish.** Push to GitHub, then publish in Lovable.

## Done in P10-07 (offline progress)

Developed only, not tested. Port of `P10-07-offline-progress.sql` (in git history before F10) to [`functions/src/rpc/offline-progress.ts`](../../functions/src/rpc/offline-progress.ts):

- `sync_resource_progress(p_items)` takes up to 500 ticks `{ resource_id, status: "opened" | "done", at }`. It returns how many were accepted.
  - A malformed tick, or one for a resource the learner can't see now, is skipped rather than refused.
  - A time in the future is capped at now.
  - "done" is never replaced by "opened", and the later time is kept.
  - The batch is written in one transaction, so two devices syncing at once can't step back.
- `my_resource_progress()` returns the caller's progress on resources they can still see.
- **Collection:** `resource_progress/{user_id}_{resource_id}`. No new index (a single-field query).
- The learner's resource view is worked out once per call, not once per tick.

## Done in P9-09 (parent academic summary and alerts)

Developed only, not tested. There was no SQL version; this is new, in [`functions/src/rpc/academic-summary.ts`](../../functions/src/rpc/academic-summary.ts) and [`functions/src/summary-functions.ts`](../../functions/src/summary-functions.ts).

- **What a parent gets, per linked child:**
  - **Weekly summary** (`weeklySummaries`, Sundays 17:00 South African time) covering the last seven days:
    - live-lesson attendance (on time, late, under half, missed), using the same rule as the teacher's attendance list;
    - homework due that week (handed in, late, not handed in);
    - marks released that week, with the average.
    - A quiet week sends nothing.
  - **Alerts** (`academicAlerts`, daily 18:00): homework that has just become overdue, and a released mark under 40% (CAPS levels 1 and 2).
  - **In the app:** a "This week" panel on My family, from `child_academic_summary(p_learner_id, p_days)`. The child or a linked parent can call it; anyone else gets "Learner not found".
- **Preferences and consent:**
  - Sent through `notifyUser()` in a new category, **"Weekly summaries and alerts"** (`summaries`, email on by default). The parent's in-app, email, SMS and WhatsApp choices apply, and they can switch it off.
  - Nothing is sent for a learner whose latest data-processing consent is refused.
  - Only claimed, active guardian records at active schools, to active accounts.
- **Records it keeps:** only what was sent, so a retried job never repeats a message:
  - `academic_summaries/{parent}_{learner}_{week}`
  - `academic_alerts/{parent}_{learner}_{kind}_{item}`
- **Tests (F7):** test marks come from `learnerExamResults()` in exam-marking.ts, the same rules as the Results page. That includes tests that show the mark on hand-in as well as those whose results a teacher releases.
- **Attendance** is only known for children with their own login, since it comes from live-lesson presence. Class registers aren't recorded yet.
- `presenceStatus()` was moved out of `live_lesson_attendance` in `live-room.ts` so both use one rule.
- **Owner step:** none beyond deploying the functions; the two jobs use Cloud Scheduler (Blaze plan).

## Done in P10-05 (academic analytics)

Developed only, not tested. Built straight on Firestore (no SQL version) in [`functions/src/rpc/analytics.ts`](../../functions/src/rpc/analytics.ts). The definitions are in [`src/domain/analytics.ts`](../../src/domain/analytics.ts), and the page shows them under "How these figures are worked out".

- `school_analytics(p_institution_id, p_from, p_to)` returns each class the caller may see, with live attendance, homework handed in and marks, tests written, test average, progress, and how many learners need attention.
- `class_learner_analytics(p_class_id, p_from, p_to)` returns the same figures for one class, learner by learner. The page can download them as CSV.
- **Who sees what:**
  - School admins and platform admins see every active class at the school, all subjects.
  - Teachers see only the classes they teach now, and only their subjects there.
  - Anyone else gets `LBR03`.
- **Period:** South African dates. The default is the last 90 days; at most 366 days. A bad period gives `LBRY1`.
- Every figure comes back as counts (for example 42 of 48), so it can be checked against the records it was counted from.
- **Data sources:**
  - Live attendance uses `live_presence`, with the same merge rule as the lesson's own attendance list.
  - Homework uses `assignments`, `assignment_targets`, `submissions` and released `submission_marks`.
  - Tests use `assessment_sittings`, `sitting_adjustments`, `assessment_attempts` and `attempt_question_marks`. Until F7 ports exams, these collections are empty and the test figures show a dash.
- It reads the records on each request. If large schools find it slow, keep summary documents up to date on each write, or export to BigQuery (see "Reporting" above).
- No new index: it uses the existing `live_lessons` index on class_id + starts_at; every other query is single-field or equality-only.
- **Screens:** `/school/analytics` and `/teach/analytics` ("Analytics" in the menu). Demo mode shows sample figures worked out from each learner's id.

## Done in P10-06 (reports and certificates)

Developed only, not tested. Built straight on Firestore in [`functions/src/rpc/reports.ts`](../../functions/src/rpc/reports.ts), using the P10-05 counting in `analytics.ts`.

- **Learner report:** `learner_report(p_learner_id?, p_from, p_to)` gives one learner's attendance, homework and test figures for each subject and overall, with the school's details for the header.
  - The learner (leave the id out), a linked parent, or a school or platform admin sees all subjects.
  - A teacher sees only the subjects they teach that learner.
  - The app prints it to PDF (print styles hide the navigation) or downloads it as an Excel workbook.
  - Screens: `/learn/report`, `/family/report`, and `/school/reports/<learner>` and `/teach/reports/<learner>`, opened from "Report" in analytics.
- **Excel:** [`src/domain/xlsx.ts`](../../src/domain/xlsx.ts) writes real .xlsx files with no extra packages. Text is never stored as a formula. The analytics class view can now download Excel as well as CSV.
- **Issuing a certificate:** `issue_certificate`.
  - Who may issue: a school admin, for any subject or all subjects, or a teacher, only for a subject they teach in the learner's class.
  - The learner must take the subject.
  - The learner's figures for the period are counted when it is issued and stored with it as `evidence`.
  - Names (learner, school, grade, class, subject, issuer) are copied in, so the certificate reads the same later.
  - Writes an audit entry, `certificate.issue`.
- **Revoking:** `revoke_certificate` is for school admins only and needs a reason. It writes an audit entry, `certificate.revoke`.
- **Lists and detail:** `school_certificates` (all for admins; a teacher sees the ones they issued), `learner_certificates` and `certificate_detail`. Learners and parents see only valid certificates; staff also see revoked ones.
- **Checking a code:** `verify_certificate(p_code)` needs no sign-in. It returns only what is printed on the certificate, plus whether it is valid or revoked.
  - Codes look like `LB-XXXXX-XXXXX`: 50 random bits in Crockford base 32. Case, spaces, and O / I / L typed for 0 / 1 are all accepted.
  - The public page is `/verify` and `/verify/<code>`. The printed certificate has a QR code that links to it.
- **Collection:** `certificates/{id}`. No new index: the queries are single-field (code, institution_id, learner_id).
- **Demo mode:** reports use sample figures. Certificates are kept in a separate session store, so the DemoState version is unchanged (still 34).

## Done in F7 (tests and exams)

Developed only, not tested. Ports P8-01 to P8-09 into three modules, using the same operation names, arguments and `LBR…` codes as before. The exam screens needed no change.

- `functions/src/rpc/exams.ts`: the question bank, building and publishing assessments (each publish is stored as a frozen version), scheduling sittings, and extra time or exclusions per learner.
- `functions/src/rpc/exam-attempts.ts`: starting, resuming and handing in. Also autosave with sequence numbers, so an older save never overwrites a newer one; automatic marking; the learner's integrity events; and the staff results list.
- `functions/src/rpc/exam-marking.ts`: teacher marking and moderation, with every change kept in `exam_mark_changes`; releasing and withdrawing results; learner and parent results with CAPS levels; and live supervision (extra time, handing in for a learner).
- `functions/src/exam-functions.ts`: `closeOverdueExams` runs every 5 minutes. It records attempts whose time ran out as handed in at their deadline, then marks them. This replaces `close_overdue_attempts()`.

How the data is stored:

- An attempt's id is `<sitting>_<learner>`, so a learner can have only one attempt per sitting.
- Answers and marks are keyed `<attempt>_<question>`.
- `assessment_versions` documents are keyed `<assessment>_<version>`.
- The database triggers (automatic marking, and the started, handed-in and time-up events) are now steps inside the handlers.

`learnerExamResults(learnerId)` in exam-marking.ts is exported for other modules, such as the academic summary.

Owner set-up: deploy the functions (`firebase deploy --only functions`). No new secrets or indexes are needed. All queries filter on single fields, or on equality across fields.

## Done in P5-06 (question paper OCR and extraction)

Developed only, not tested, and not yet run against Mathpix. The owner chose **Mathpix** as the reader (5 Dec 2026).

- **Flow.** On a paper's workspace, _Extract questions_ calls `start_paper_extraction`. That queues a `paper_extractions` document, and the `onPaperExtraction` trigger sends the original to Mathpix through a 30-minute signed link:
  - **PDF or Word:** `POST v3/pdf`. `pollPaperExtractions` checks every 2 minutes, downloads `lines.json` when Mathpix finishes, then deletes Mathpix's copy (`DELETE v3/pdf/{id}`). A run still reading after an hour is stopped.
  - **Page pictures:** `POST v3/text`, one picture at a time, with `improve_mathpix: false` so Mathpix keeps nothing. Pictures over 10 MB are skipped and reported as unread pages.
- **Structure** ([`paper-structure.ts`](../../functions/src/rpc/paper-structure.ts), pure functions):
  - It recognises `QUESTION 1`, `1.1`, `1.1.1`, `1.`, `(a)` and `(i)` numbering, with marks written `(3)` and question totals written `[10]`.
  - It flags low confidence (below 0.85), numbering gaps, missing marks, totals that don't add up, diagrams, tables, handwriting and empty parts.
- **Review** (`paper_extraction`, `save_extraction_item`, `add_extraction_item`, `link_extraction_question` in [`paper-extraction.ts`](../../functions/src/rpc/paper-extraction.ts)):
  - Staff of the school see the candidates next to the original.
  - Each candidate is _not checked_ until a teacher marks it _matches the original_, corrects it, or marks it _not a question_.
  - The reading as first returned is kept, so changes can be compared with it.
  - Missed questions can be added.
  - A checked candidate can be copied into the question bank (P8-01) as a long-answer question.
  - The original files are never changed.
- **Who and how often.** Starting a run, which costs money, is for the paper's owner, school admins and teachers of its grade and subject. A paper can be read at most 5 times, and two clicks at once start one run.
- **Collections:** `paper_extractions/{id}` and `paper_extraction_items/{extraction_n}`. Queries use a single field, so no new indexes are needed.

### Set-up needed (owner)

1. Create a Mathpix account and app at console.mathpix.com, then set `firebase functions:secrets:set MATHPIX_APP_ID` and `MATHPIX_APP_KEY`. Until both are set, runs fail and the page says the reader isn't set up.
2. Deploy the functions: `onPaperExtraction`, `pollPaperExtractions` and the new `rpc` handlers.
3. Optionally set a monthly page limit in the Mathpix console, to cap cost.
4. **POPIA:** papers are sent to Mathpix, which is outside South Africa. Question papers rarely hold personal information, but pictures of marked scripts would, so they shouldn't be imported as papers.

## Done in P10-01 (AI service, limits and safety)

Developed only, not tested. The owner hasn't chosen an AI provider yet, so AI is **off** until it's switched on on both the server and the platform.

- **One way to a model.** Every AI call goes through `askAi` ([`src/lib/ai/ai.functions.ts`](../../src/lib/ai/ai.functions.ts)) on the web server. Providers sit behind `AiProvider` ([`providers.server.ts`](../../src/lib/ai/providers.server.ts)) and are chosen by the `AI_PROVIDER` secret:
  - `off` is the default and sends nothing.
  - `lovable` uses Lovable's AI gateway with `LOVABLE_API_KEY`, as AGENTS.md requires. `AI_MODEL` sets the model (default `google/gemini-2.5-flash`).
  - Keys never reach the browser.
- **Policy and limits** ([`functions/src/rpc/ai.ts`](../../functions/src/rpc/ai.ts)). `ai_begin` checks, as the signed-in person:
  - the platform switch, plus per-feature and per-role switches (Admin > AI);
  - the school's own switches (School > AI);
  - for learners, a plan with `ai_questions_month` above 0 and no test or exam in progress;
  - the monthly allowance (the plan's figure for learners, the platform's staff limit for staff) and a daily limit.
  - Requests that fail, or that the safety rules answer, are given back to the allowance.
- **Safety** ([`src/domain/ai-safety.ts`](../../src/domain/ai-safety.ts)):
  - ID numbers, phone numbers and email addresses are removed before anything is sent.
  - A message about self-harm or abuse gets Childline (116), SADAG (0800 567 567) and 10111/112, plus a nudge to a trusted adult, instead of a model answer.
  - Answers for learners are checked for unsuitable content.
  - Every request carries age-appropriate instructions based on the learner's grade phase.
  - Every answer carries an _AI-generated_ label (`AiLabel`).
- **Logging.** `ai_requests` keeps numbers only: feature, role, outcome, flags, characters and tokens. It never keeps the question or the answer. Admins see this month's counts.
- **Degrading.** Every failure (provider off, busy or out of credit, server error, offline) comes back as `{ ok: false, reason }` with a plain message. Nothing else on the page breaks.
- **For P10-02 to P10-04:** call `askAi` from `src/lib/ai.ts` with the feature and audience, check `getMyAiAccess` to show or hide the entry point, and show `AiLabel` under answers. Teacher and parent restrictions on the tutor belong in `evaluate()` in `ai.ts`.
- **Collections:** `ai_settings`, `ai_school_settings`, `ai_usage`, `ai_usage_days` and `ai_requests`. Queries use equality only, so no new indexes are needed.

### Set-up needed (owner)

1. When a provider is chosen, set `AI_PROVIDER` (for example to `lovable`), and optionally `AI_MODEL`, in Lovable Secrets.
2. Deploy the functions, then switch AI on under Admin > AI. Learners also need a plan with AI questions a month.

## Done in P10-02 (learner AI tutor)

Developed only, not tested. It runs on P10-01, so it stays off until an AI provider is chosen and AI is switched on.

- **Learners** ([`/learn/tutor`](../../src/components/ai/tutor-page.tsx)) pick one of their own subjects and a mode:
  - _Explain it_ gives step-by-step explanations with a check question.
  - _Practise_ gives one question at a time and marks the answer.
- **How answers are pitched.** Answers are written for the learner's grade phase, and every one is labelled AI-generated.
- **Conversations aren't stored.** They stay in the browser tab only. The tutor shows how many AI questions are left this month.
- **Teachers** (`/teach/tutor`) switch the tutor off for a class and subject they teach; school admins can do this for any class.
- **Parents** switch it off for their own child on the child's page. The latest choice of any linked parent applies.
- **The checks are on the server.** `tutorBlock()` ([`functions/src/rpc/ai-tutor.ts`](../../functions/src/rpc/ai-tutor.ts)) runs inside `ai_begin` before every tutor request. It refuses when:
  - a parent has switched the tutor off;
  - the subject isn't one of the learner's own;
  - a class the learner is in has the tutor off for that subject.
  - This is on top of P10-01's platform and school switches, the plan allowance, and the exam lock.
- **Collections:** `ai_tutor_classes/{class_subject}` and `ai_tutor_family/{learner}`. Changes are written to the audit log.

## Done in P10-03 (AI quiz and revision drafts)

Developed only, not tested. It runs on P10-01, so it stays off until an AI provider is chosen.

- **Asking for drafts.** On Teaching > AI quiz drafts (`/teach/quiz-drafts`), a teacher picks a grade and subject they teach, then a topic and/or notes to work from. They choose how many questions (1 to 10), which types (multiple choice, true or false, short answer, long answer) and the difficulty.
- **Source permissions.** `ai_quiz_check` ([`functions/src/rpc/ai-quiz.ts`](../../functions/src/rpc/ai-quiz.ts)) runs as the teacher before any request:
  - they must teach that grade and subject, or be the school's admin;
  - notes must be a resource of that school, grade and subject that isn't archived;
  - the notes must be the teacher's own, or have a licence recorded (P5-11);
  - only the resource's teacher notes and description are sent, up to 12 000 characters.
  - The notes are fenced and marked as material, not instructions.
- **One request, same checks.** `draftQuiz` ([`src/lib/ai/ai.functions.ts`](../../src/lib/ai/ai.functions.ts)) makes one request through `runAi()` ([`run.server.ts`](../../src/lib/ai/run.server.ts)), so the P10-01 policy, allowance, safety and logging apply. `runAi()` is now shared by every AI server function. Its wellbeing redirect applies to learners only, so staff can prepare lessons on those topics.
- **Reading the reply.** `parseQuizDrafts()` ([`src/domain/ai-quiz.ts`](../../src/domain/ai-quiz.ts)) turns the reply into question-bank forms. Anything malformed, of a type that wasn't asked for, or that the bank would refuse is dropped and counted.
- **Teacher approval.** Drafts exist only on the page. Each one opens in the question bank editor (P8-01), where the teacher corrects it and saves it, or discards it. Only saved questions can go into tests, so nothing reaches learners without the teacher's approval.

## Done in P10-04 (teacher AI assistant)

Developed only, not tested. It runs on P10-01, so it stays off until an AI provider is chosen.

- **Three tools.** On Teaching > AI assistant (`/teach/assistant`), a teacher drafts a lesson plan (with a lesson length of 15 to 180 minutes), a summary for learners, or feedback on a piece of work. Lesson plans and summaries can work from notes, with the same `ai_quiz_check` grade, subject and licence checks as P10-03.
- **Learner data kept out.** No learner record is looked up or sent. Feedback works only from the work the teacher pastes in (up to 6 000 characters) and optional criteria. The page asks teachers to leave out names; the model is told to say "you" and never guess a name, and not to give a mark. Personal details in pasted text are still removed by `prepareMessages()` before sending. Pasted work and notes are fenced and marked as material, not instructions.
- **One request, same checks.** `assistTeacher` ([`src/lib/ai/ai.functions.ts`](../../src/lib/ai/ai.functions.ts)) calls `runAi()` with feature `assistant`, so the P10-01 policy, allowance, safety and logging apply. The prompts are in [`src/domain/ai-assistant.ts`](../../src/domain/ai-assistant.ts).
- **Teacher approval.** The answer appears in an editable box on the page only. The teacher copies it, saves it, or discards it. Saving makes a staff-only notes resource ("Drafted with AI, checked by the teacher"), which learners can't see unless the teacher later changes who it's for. Nothing is published or sent automatically.
