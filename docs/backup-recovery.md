# Backup and disaster recovery (tracker P10-11)

What is backed up, how long it is kept, how to get it back, and where to record that a restore was tried. The commands are in [scripts/backup-setup.sh](../scripts/backup-setup.sh) so they can be run as written.

**Status:** the plan, scripts and evidence form are ready. Turning backups on and doing the restore exercise need access to the Google Cloud project, which only the owner has. Until the exercise is done and recorded below, backups are **not verified**.

## What holds data

| Data                                                                                | Where                                                     | Protected by                                                              |
| ----------------------------------------------------------------------------------- | --------------------------------------------------------- | ------------------------------------------------------------------------- |
| Everything in the app: schools, learners, marks, homework, billing, audit log, etc. | Firestore `(default)` database, `africa-south1`           | Daily scheduled backup (7 days) + weekly backup (14 weeks) + PITR         |
| Learning files, exam papers, profile photos                                         | Firebase Storage default bucket                           | Soft delete (30 days) + object versioning                                 |
| Lesson recordings                                                                   | S3-compatible recordings bucket (set by `RECORDING_S3_*`) | The bucket provider's versioning; recordings expire after 90 days         |
| Code, rules, indexes                                                                | GitHub `Ephraimmo/brightroom-teacher-hub`                 | Git history (never rewritten, see AGENTS.md)                              |
| Secrets                                                                             | Lovable Secrets and Firebase Functions secrets            | **Not backed up automatically.** Keep a sealed copy in a password manager |
| Sign-in accounts                                                                    | Firebase Authentication                                   | Export with `firebase auth:export` (see below)                            |

## Targets

- **RPO** (how much recent work may be lost): at most a few minutes with point-in-time recovery (PITR) on; 24 hours at worst with only the daily backup.
- **RTO** (time to be working again): 4 hours for a database restore, as the restore itself is minutes to an hour for a pilot-sized database, plus switching the app over.

## Turn it on (once per project)

Run `scripts/backup-setup.sh <project-id>`. It does the following, and each step can also be done in the Google Cloud console:

1. Enables **PITR** on the Firestore database: any moment in the last 7 days can be recovered.
2. Creates a **daily** backup schedule kept 7 days and a **weekly** schedule kept 14 weeks.
3. Turns on **soft delete** (30 days) and **versioning** on the Storage bucket, so a deleted or overwritten file can be brought back.
4. Exports **Authentication** accounts (a manual command, shown at the end of the script, as it needs a person to store the file safely).

Do this for the production project **and** staging. See [environments](environments.md): today there is only one project, which is itself a risk.

## Restore: Firestore

Always restore into a **new database**, check it, and only then switch the app. Never restore over the live one.

1. Decide the point to go back to: either a backup (`gcloud firestore backups list --location=africa-south1`) or a time within the last 7 days (PITR).
2. Restore into a new database, for example `restore-YYYYMMDD`:
   - From a backup: `gcloud firestore databases restore --source-backup=<backup-name> --destination-database=restore-YYYYMMDD`
   - From PITR: `gcloud firestore databases clone --source-database='(default)' --snapshot-time=<UTC time> --destination-database=restore-YYYYMMDD`
3. Check it: open a few schools, learners and recent marks in the restored database (Firebase console → Firestore → choose the database). Compare document counts for `schools`, `learners`, `profiles` with the last known figures.
4. Switch the app: the functions read the `(default)` database. Either export the restored data and import it into `(default)` (`gcloud firestore export` then `import`), or point the functions at the new database id and redeploy. The import route keeps one stable database name and is preferred.
5. Deploy `firestore.rules` and the indexes again if the restored database is new (`firebase deploy --only firestore`), because rules and indexes belong to the database.
6. Tell schools what time the data was restored to, and that anything entered after that time must be entered again.
7. Add a row to the evidence table below and an entry in the audit notes.

## Restore: files

- A deleted file within 30 days: `gcloud storage restore gs://<bucket>/<path>#<generation>` (soft-deleted objects), or copy back an older version if versioning kept one.
- Recordings: ask the bucket provider to restore the object version. If past 90 days, the recording is gone by design.
- After a file is back, the database record that points to it is already there, so the learner sees it again with no other change.

## Restore: accounts

Authentication is separate from Firestore. If accounts are lost, import the last export: `firebase auth:import users.json --hash-algo=<same as export>`. Without this, learners keep their data but cannot sign in until they reset their password.

## Restore: the app and secrets

1. Code: redeploy from GitHub `main` (`firebase deploy --only functions:learnbridge,firestore,storage`). Lovable republishes the web app from the same repository.
2. Secrets: re-enter from the password manager into Lovable Secrets and `firebase functions:secrets:set`. The list is in [environments](environments.md) and [security review](security-review.md) (shared secrets need at least 32 random characters).
3. Scheduled jobs: confirm the cron routes in [environments](environments.md) still point at the right URL.

## Disaster scenarios

| What happened                       | What to do                                                                                                                                             |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A user deleted something by mistake | PITR clone to a new database, copy the documents back (one school or learner only).                                                                    |
| A bad release changed or lost data  | Roll back the functions (redeploy the previous git commit). Then restore data if needed.                                                               |
| Firestore data corrupted or wiped   | Full restore into a new database as above, then switch over.                                                                                           |
| A file or recording deleted         | Restore from soft delete or versions (above).                                                                                                          |
| Secret leaked                       | Rotate it in the provider, update Lovable and Functions, redeploy. Revoke the old key.                                                                 |
| Region unavailable                  | Wait for Google to recover. Backups stay in `africa-south1`; for a longer outage, restore to a second region (the restore command takes `--location`). |

## Restoration exercise: evidence

Do this once before launch (P10-13 depends on it) and again after any big change to the data model. Fill in a row each time.

| Date | Who ran it | Source (backup name or PITR time) | Restored to | Document counts match? | Time taken | Problems found | Result |
| ---- | ---------- | --------------------------------- | ----------- | ---------------------- | ---------- | -------------- | ------ |
|      |            |                                   |             |                        |            |                |        |

Steps of the exercise:

1. Note the counts of `schools`, `profiles`, `learners` and the newest `audit_log` entry in the live database.
2. Restore the latest daily backup into `restore-test` (step 2 above).
3. Compare the counts; the restored database should be equal or slightly behind (up to a day).
4. Delete one test file in Storage and bring it back using soft delete.
5. Delete the `restore-test` database (`gcloud firestore databases delete --database=restore-test`).
6. Record the row above, with the time it took, so the RTO in this document is a measured figure and not a guess.

## Costs

Scheduled backups and PITR are charged by the storage they use. For a pilot-sized database this is a few rand a month; see [costs](plan/10-costs.md). Review it after launch.
