# Environments and configuration

How LearnBridge is configured in development, testing and production, where each setting lives, and how secrets are kept out of the code.

The longer-term plan is in [plan/09-deployment.md](plan/09-deployment.md). This page describes what is set up **today** and what still needs doing.

Since stage F10 of [the Firebase move](plan/13-firebase-migration.md), the backend is **Firebase**:

- Authentication.
- Cloud Firestore.
- Cloud Functions: `rpc`, `billingServer`, `notificationServer`, the triggers and, after F5, `liveServer`.
- Cloud Storage.

The web app still runs on Lovable's hosting (Cloudflare Workers).

## The environments

| Environment           | Where it runs                                                  | Backend it uses                                  | Status                            |
| --------------------- | -------------------------------------------------------------- | ------------------------------------------------ | --------------------------------- |
| **Development**       | Your computer (`npm run dev`)                                  | The Firebase project in `.env`, or the emulators | Works                             |
| **CI**                | GitHub Actions, on every push to `main` and every pull request | None (unit tests mock the backend)               | Works                             |
| **Preview / staging** | Lovable preview                                                | Should be a separate Firebase project            | **Not separated yet** (see below) |
| **Production**        | Lovable published app (Cloudflare)                             | Firebase project `rfidproject-e2225`              | Works once F10 is deployed        |

### ⚠️ Development and production share one Firebase project today

There is one Firebase project. `.env` points at it, and so does the published app. Anything you create while testing locally or in the Lovable preview (accounts, schools, learners) lands among real users' data. The project's name also suggests it was made for another app; see the plan.

This is acceptable **only while there is no real learner data**. Before any real school or family uses the platform:

1. Create a dedicated LearnBridge production project and a separate staging project.
2. Deploy the same rules, indexes and functions to each: `firebase deploy --only firestore,storage,functions:learnbridge --project <id>`.
3. Point local development and previews at staging by changing the `VITE_FIREBASE_*` values, as described in _Using a different backend locally_ below.
4. Never copy real learner data into staging (POPIA).

## Where each setting lives

There are three kinds of value. The full list is in [`.env.example`](../.env.example).

| Kind                         | Examples                                                                                                                                                      | Where it lives                           | Who can see it                 |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- | ------------------------------ |
| **Public**                   | `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_PROJECT_ID` and the rest of the web config                                                                            | `.env` (committed)                       | Anyone; they're in the browser |
| **Secret (web server)**      | `CRON_SECRET`, `BILLING_SERVER_KEY`, `NOTIFY_SERVER_KEY`, PayFast, LiveKit, email keys; `AI_PROVIDER`, `AI_MODEL`, `LOVABLE_API_KEY` (AI help)                | **Lovable → Project settings → Secrets** | Workers server code only       |
| **Secret (Cloud Functions)** | `BILLING_SERVER_KEY`, `NOTIFY_SERVER_KEY`, `LIVE_SERVER_KEY` (same values as above); `MATHPIX_APP_ID`, `MATHPIX_APP_KEY` (question paper OCR, Functions only) | `firebase functions:secrets:set NAME`    | Cloud Functions only           |

Rules:

- **`VITE_` means public.** Anything whose name starts with `VITE_` is copied into the JavaScript every visitor downloads. Never give a secret a `VITE_` name.
- **Secrets are read only in server code**, through `process.env['NAME']`, in files that run on the server (server functions, `*.server.ts`). Never in a component.
- **The Firebase web config is safe to share.** It only identifies the project. Firestore and Storage rules deny direct access to everything except your own profile, and every other read and write goes through a Cloud Function that checks permissions.
- **Shared secrets come in pairs.** The web server and the Cloud Function must hold the same value. Change both together.
- **Separate keys per environment.** Staging uses its own Firebase project and sandbox payment credentials; production keys are never used outside production.
- **Rotate** keys at least yearly and immediately if one is exposed. The cron check accepts `CRON_SECRET` and the two older `LOVABLE_CRON_SECRET*` values, so a rotation needs no downtime.

## The secret check

`npm run check:secrets` scans every file that git would commit and fails if it finds:

| Rule                          | Catches                                                                                             |
| ----------------------------- | --------------------------------------------------------------------------------------------------- |
| `server-variable-in-env-file` | Any variable in a committed env file other than the public values                                   |
| `secret-in-browser-variable`  | A `VITE_` variable whose name contains SECRET, SERVICE_ROLE, PRIVATE, PASSWORD, PASSPHRASE or TOKEN |
| `supabase-secret-key`         | A Supabase secret key (`sb_secret_…`), still checked because of the one-off F9 copy                 |
| `supabase-service-role-jwt`   | A legacy Supabase service-role key                                                                  |
| `private-key`                 | A private key block (`-----BEGIN … PRIVATE KEY-----`), such as a Firebase service-account file      |

It runs in CI on every push and pull request, and as part of `npm run check`. The report says which file and line, but never prints the secret itself.

Files that only exist on your computer (`.env.local`, `.env.*`, `.dev.vars`) are ignored by git, so they are not scanned and can hold local secrets.

**If the check fails:** delete the value from the file, add it to Lovable Secrets or the Functions secrets, and read it with `process.env` in server code. If the secret was ever pushed to GitHub, treat it as exposed and rotate it, because it stays in the git history.

## Running locally

Requires Node.js 22.18 or later (this machine has Node 26).

```sh
npm install          # first time only
npm run dev          # open the http://localhost:… address it prints
```

Server-only secrets are not available locally, because they live in Lovable. Features that need them (scheduled jobs, payments and live video) only work in the Lovable preview or the published app until a staging project exists.

The Cloud Functions are in `functions/` (see [plan/13](plan/13-firebase-migration.md#running-it)). For local work against the emulators, run `firebase emulators:start --only auth,firestore,functions,storage`.

### Using a different backend locally

Create `.env.local` (git ignores it) with the six `VITE_FIREBASE_*` values of the other project. Vite reads `.env.local` after `.env`, so its values take priority. Delete the file to go back.

## Scheduled jobs

| Job                                                           | Runs from                                                                                                                                        |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Billing day: expiries, renewal and payment reminders (P9-05)  | The `billingDay` Cloud Function, every day at 06:00 South African time                                                                           |
| Sending queued notifications: email, SMS and WhatsApp (P4-08) | `POST /api/cron/notifications` with `Authorization: Bearer <CRON_SECRET>`, every 2 minutes. Set it up as a Cloud Scheduler HTTP job (owner step) |

## Checks before every push

| Command                 | What it checks                     |
| ----------------------- | ---------------------------------- |
| `npm run typecheck`     | TypeScript types                   |
| `npm run lint`          | Code rules                         |
| `npm run format:check`  | Formatting                         |
| `npm run test`          | Unit tests                         |
| `npm run check:secrets` | No secrets in committed files      |
| `npm run check`         | All of the above except formatting |
| `npm run build`         | Production build                   |

CI runs every one of these on GitHub. The Cloud Functions are type-checked separately: `cd functions && npx tsc --noEmit`.
