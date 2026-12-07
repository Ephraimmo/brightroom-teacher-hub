# Production deployment and monitoring (tracker P10-13)

What has to be true before LearnBridge goes live, how to watch it once it is, and how to undo a bad release. Work through the checklist top to bottom; each line is a yes or no.

**Status:** the checklist, monitoring plan, health check (`/api/health`) and rollback plan are written. The owner steps (domains, secrets, alerts, the rollback drill) need access to Lovable, Firebase and Google Cloud, so none of them is ticked yet. "Monitoring and rollback tested" is met only when the drill at the bottom is done and recorded.

## 1. Separate production project

Today development and production share one Firebase project ([environments](environments.md)). Before launch:

- [ ] A dedicated production Firebase project exists, region `africa-south1`, and a separate staging project.
- [ ] `firebase deploy --only firestore,storage,functions:learnbridge --project <production>` has run, and the console shows rules deny by default.
- [ ] The published app's `VITE_FIREBASE_*` values point at the production project.
- [ ] Backups are on: `scripts/backup-setup.sh <production>` ([backup-recovery](backup-recovery.md)), and one restore exercise is recorded.

## 2. Domain and sign-in

- [ ] The production domain is connected in Lovable (Project settings → Domains) and serves over https.
- [ ] The domain is in Firebase Authentication → Settings → Authorised domains. The Lovable preview domain is kept for staging only.
- [ ] Password reset and invitation emails link to the production domain and arrive (send one of each).
- [ ] PayFast return, cancel and notify addresses are the production domain ([payments](payments.md)).
- [ ] The LiveKit webhook URL is `https://<domain>/api/webhooks/livekit`; the Resend webhook is `https://<domain>/api/webhooks/resend`.

## 3. Secrets

Set in Lovable Secrets (web server) or `firebase functions:secrets:set` (functions). Never in the repository; `npm run check:secrets` must pass. The full list is in [environments](environments.md).

- [ ] `CRON_SECRET`, `BILLING_SERVER_KEY`, `NOTIFY_SERVER_KEY`, `LIVE_SERVER_KEY`: each 32+ random characters, different from each other, the same value on both sides.
- [ ] PayFast live merchant id and key, and `PAYFAST_SANDBOX=false`, only after one real low-value payment has worked ([security-review](security-review.md)).
- [ ] LiveKit URL, key and secret; the recordings bucket (`RECORDING_S3_*`) and its 95-day lifecycle rule.
- [ ] Resend key and sending domain verified (SPF and DKIM), Clickatell key.
- [ ] A copy of all secrets is stored in the password manager ([backup-recovery](backup-recovery.md) does not back them up).

## 4. Scheduled jobs

- [ ] Cloud Scheduler job for `POST /api/cron/notifications` every 2 minutes with `Authorization: Bearer <CRON_SECRET>`.
- [ ] These Cloud Functions are deployed: `billingDay` (06:00), `weeklySummaries` (Sunday 17:00), `academicAlerts` (daily 18:00), `closeOverdueExams`, `purgeRecordings`, `pollPaperExtractions`. Confirm each shows a recent run in Cloud Scheduler after a day.

## 5. Security items still open

From [security-review](security-review.md); each must be done or knowingly accepted before launch:

- [ ] App Check on, and `enforceAppCheck: true` on `rpc`.
- [ ] Budget and usage alerts set (see below).

## 6. Monitoring

### Health check and uptime

`GET /api/health` returns `{"status":"ok"}` when the app server answers. `GET /api/health?deep=1` also calls the back end and returns 503 when the Cloud Function or database doesn't answer. Neither shows anything private.

- [ ] An uptime check (Google Cloud Monitoring uptime check, or any external monitor) calls `https://<domain>/api/health?deep=1` every minute from outside South Africa and inside it, and alerts after 2 failures.

### Alerts (Google Cloud Monitoring and Billing)

Alerts go to two people by email, and to a phone for the first two.

| Alert                | When                                          | Why                                                  |
| -------------------- | --------------------------------------------- | ---------------------------------------------------- |
| Site down            | Health check fails twice in a row             | Nobody can use the app                               |
| `rpc` error rate     | Over 5% of calls fail for 5 minutes           | A release or an outage broke something               |
| `rpc` slow           | 95th percentile over 3 seconds for 10 minutes | Load or a slow query ([performance](performance.md)) |
| Scheduled job failed | Any of the jobs in section 4 logs an error    | Billing or notifications silently stopped            |
| Firestore reads      | Over 2 times the normal daily reads           | Cost runaway or abuse                                |
| Budget               | 50%, 90% and 100% of the monthly budget       | Surprise bill                                        |
| Payment problems     | `payments.` error events in the logs          | Money is involved                                    |

### Logs

Functions logs are in Google Cloud Logging, and the web server's logs are in Lovable. Both are structured JSON ([logging](logging.md)). To find one user's problem, ask for the **reference** the error page shows and search the logs for that `requestId`. The logger removes personal data; check one sample entry after launch to be sure.

### Who watches

- [ ] One named person looks at the alert email and the Cloud Logging error view every morning for the first two weeks.
- [ ] An on-call phone number is written in the pilot plan for lesson hours.

## 7. Releases and rollback

### Releasing

1. All checks green on GitHub (`main`): typecheck, lint, format, tests, build, secrets.
2. Deploy to staging, click through the key journeys ([user journeys](plan/11-user-journeys.md)).
3. Deploy to production: functions and rules first (`firebase deploy --only firestore,storage,functions:learnbridge --project <production>`), then publish the web app in Lovable. A change that adds a new `rpc` operation must have its function live **before** the web app that calls it.
4. Watch the alerts and `/api/health?deep=1` for 30 minutes. Don't release on a Friday afternoon or during lessons.

### Rolling back

Git history is never rewritten ([AGENTS.md](../AGENTS.md)), so a rollback is a new commit that undoes the old one.

| What went wrong                | How to undo it                                                                                                         |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| The web app is broken          | In Lovable, restore the previous version from the history. Takes minutes. Or `git revert <commit>` and push.           |
| A function is broken           | `git revert <commit>`, then `firebase deploy --only functions:learnbridge --project <production>`.                     |
| Rules or indexes are wrong     | Revert and run `firebase deploy --only firestore:rules,firestore:indexes,storage`.                                     |
| A release changed or lost data | Roll back the code first, then restore data from a backup into a new database ([backup-recovery](backup-recovery.md)). |
| A secret leaked                | Rotate it at the provider, update Lovable and Functions, redeploy ([security-review](security-review.md)).             |

The database has no migrations to reverse (Firestore is schemaless), but new code can write fields old code doesn't expect. Keep new fields optional so a rollback still works.

## 8. Go-live drill: monitoring and rollback tested

Do this on staging before launch, and record it.

| Check                                                                                                        | Date | Who | Result |
| ------------------------------------------------------------------------------------------------------------ | ---- | --- | ------ |
| Uptime check fires an alert when `/api/health` is made to fail (stop the function or use a wrong project id) |      |     |        |
| An error in `rpc` raises the error-rate alert and the email arrives                                          |      |     |        |
| A failed scheduled job is visible in Cloud Logging and alerts                                                |      |     |        |
| A bad function release is rolled back and the app recovers; time taken                                       |      |     |        |
| A bad web release is rolled back in Lovable; time taken                                                      |      |     |        |
| A test restore from backup succeeds ([backup-recovery](backup-recovery.md))                                  |      |     |        |

## 9. Day-one checklist

- [ ] Section 1 to 6 all ticked.
- [ ] Security review items done ([security-review](security-review.md)).
- [ ] Load test passed at the pilot target ([performance](performance.md)).
- [ ] Acceptance testing passed (P10-12).
- [ ] The pilot group, support address and a "who to call" page are ready (P10-14).
