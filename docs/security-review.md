# Security and privacy review (tracker P10-09)

Reviewed 5 December 2026, on the Firebase version of the app (after F10, P10-05 and P10-06). This was a code review only. Nothing was attacked or load-tested, and no automated tests were run (the project is in "develop only" mode).

**Result:** no critical or high findings. Two low findings were fixed in code. Two medium items are owner steps to do before launch, and the rest are accepted with a mitigation (see the table). The follow-up review on 6 December found one high finding in exam results (finding 8), and it is fixed.

## How it was reviewed

1. **Database and file rules:** `firestore.rules` and `storage.rules`.
2. **Every server operation:** each handler in `functions/src/rpc/registry.ts` was checked for its access rule. A script listed the handlers with no visible check near the start, and each of those was then read by hand.
3. **Server-only endpoints:** the three shared-secret Cloud Functions, the cron routes, and the PayFast, LiveKit and Resend webhooks.
4. **Secrets:** which files are tracked in git, and where keys are read.
5. **Privacy:** consent, child data, data location, audit trails, and what public pages show.

## What is in place

| Area              | How it is protected                                                                                                                                                                                                                                                                                                                                          |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Tenant isolation  | Browsers can't read or write Firestore directly: everything is denied except a user's own `profiles` document. All data goes through the `rpc` function, and each handler checks the caller's school membership, role, teaching assignment or parent link before reading. Teachers see only classes and subjects they teach now.                             |
| Access control    | All 27 handlers the script flagged call a checking helper, for example `markable`, `ownWhiteboard`, `managedLearner`, `editableResource`, `requireActive`, `classListAccess`. Only these work without signing in: `grade_levels`, the CAPS subject list, and `verify_certificate`. All three are public by design.                                           |
| Admin sessions    | School admin powers need a session with MFA (`isMfaVerified` in `hasInstitutionRole`). Suspended or removed accounts are refused (`isAccountActive`).                                                                                                                                                                                                        |
| Files             | Storage denies direct access. Learning files use signed links after a permission check: 15 minutes to upload, 5 minutes to download. Profile photos are private to their owner, limited to images up to 2 MB, and never served as public links. Lesson recordings are in a private bucket and use 10-minute signed links after `recording_to_play` agrees.   |
| Payments          | A PayFast notice is accepted only when its signature matches, the merchant id matches, and PayFast confirms it server to server. The billing handler then checks the amount, subscription and learner against our own records. Card details never reach LearnBridge.                                                                                         |
| Webhooks and jobs | LiveKit webhooks are checked with HMAC, issuer, expiry and a body hash. Resend webhooks are checked with a Svix signature and a 5-minute window. Cron routes and the `billingServer`, `notificationServer` and `liveServer` functions compare their shared secrets in constant time. Repeated LiveKit events change nothing, because event ids are recorded. |
| Errors            | Handlers fail with a code and a short message. Unexpected errors reach the browser only as "internal", and server functions wrap them with `withSafeErrors`.                                                                                                                                                                                                 |
| Secrets           | Keys are kept in Lovable Secrets and Functions secrets and are read only on the server. The tracked `.env` holds only the old Supabase publishable (public) values. `scripts/check-secrets.ts` scans for secrets.                                                                                                                                            |
| Consent (POPIA)   | Data-processing consent is recorded when a learner is added, and weekly summaries respect it. Lesson recording needs the school policy and the learner's consent; a learner without consent can't speak while a lesson is being recorded.                                                                                                                    |
| Data location     | Firestore and Functions run in `africa-south1` (Johannesburg).                                                                                                                                                                                                                                                                                               |
| Audit trail       | Writes to `audit_log` come only from the server; the rules deny clients. These are recorded: role and status changes, school settings, learner records, marks and their changes, recordings (start, stop, view), payments, and certificate issue and revoke.                                                                                                 |
| Public pages      | `/verify/<code>` shows only what is printed on the certificate (learner name, school, title, date) and whether it is valid or revoked. The figures kept with a certificate are shown only to staff. Codes have 50 random bits, so they can't be guessed.                                                                                                     |

## Findings

| #   | Severity | Finding                                                                                                                                                                                                          | Status                                                                                                                                                           |
| --- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Medium   | App Check is off on `rpc` (`enforceAppCheck: false`), so scripts that don't use the app can call it. Every handler still checks the caller, so this exposes no data, but it allows abuse such as cost and noise. | **Owner step before launch.** Register the web app with App Check (reCAPTCHA Enterprise), add the App Check client to the app, then set `enforceAppCheck: true`. |
| 2   | Medium   | There is no per-user rate limit. The only limit is `maxInstances: 20`.                                                                                                                                           | **Accepted for the pilot**, mitigated by App Check (finding 1) and Firebase usage alerts. Add per-user quotas if abuse appears.                                  |
| 3   | Low      | The PayFast signature was compared with `!==` (not constant time).                                                                                                                                               | **Fixed:** `sameText()` uses `timingSafeEqual` in `src/lib/payments/payfast.server.ts`. PayFast's server-to-server check also had to pass.                       |
| 4   | Low      | A LiveKit webhook token with no expiry was accepted. It is bound to its body and repeats change nothing, but it should still expire.                                                                             | **Fixed:** `exp` is now required in `src/lib/video/livekit-webhook.ts`.                                                                                          |
| 5   | Low      | Opening a learner report is not written to the audit log. Other views of a learner's data, such as results, are not audited either.                                                                              | **Accepted.** Reports show only figures the viewer can already see elsewhere, under the same rules. Revisit if the school's POPIA officer asks for view logs.    |
| 6   | Info     | The tracked `.env` still has the old Supabase public values. It is managed by Lovable.                                                                                                                           | **Accepted.** These are publishable values, and the app no longer uses Supabase.                                                                                 |
| 7   | Info     | Recordings are marked deleted after 90 days, but the files stay until the bucket deletes them.                                                                                                                   | **Owner step:** add a 95-day lifecycle rule on the recordings bucket (also listed in F5).                                                                        |

## Follow-up review, 6 December 2026

Three changes landed after the review above, so they were reviewed in the same way (code only, nothing run):

- **F7 tests and exams:** `exams.ts`, `exam-attempts.ts`, `exam-marking.ts`.
- **P5-06 question paper OCR:** `paper-extraction.ts`, `mathpix.ts`, `extraction-functions.ts`.
- **P10-01 AI service:** `ai.ts`, `src/lib/ai/*`, `src/domain/ai-safety.ts`.

**What holds:**

| Area | How it is protected |
| ---- | ------------------- |
| Exam paper | The exam paper a learner sits gets only each question's prompt, marks and option text. It never includes the answer key. |
| Attempts | Attempts are tied to the learner who started them. Answers are refused after hand-in or after the deadline. |
| Marking | Marking, release, supervision and the results list all check `canMarkSitting`. |
| Results access | Learners see only their own results, and parents only their linked children's. |
| Question bank | Reading it needs school membership plus `canAddResource` for each question, so learners and parents get nothing. |
| AI keys | `LOVABLE_API_KEY` is read only on the web server, and AI is off unless `AI_PROVIDER` is set. |
| AI checks | `ai_begin` re-checks the caller's real role for the audience they claim, so a learner can't ask as a "teacher" to skip the answer check. It also checks platform and school switches, plan allowances, and daily and monthly limits. AI is off while the learner has a test open. |
| AI privacy | Personal details are removed before sending. No question or answer text is stored. |

**Findings:**

| # | Severity | Finding | Status |
| - | -------- | ------- | ------ |
| 8 | High | A test set to release results on hand-in showed a learner the full answer key (each option's `correct` flag, accepted answers and memos) as soon as they handed in. At that point classmates in the same sitting could still be writing, so the key could be passed on. | **Fixed** in `functions/src/rpc/exam-marking.ts` (`sittingFinished`, `withoutAnswerKey`). The score and the learner's own answers still show at once. The expected answers are held back until results are released or the sitting has ended for everyone. A sitting has ended when entry has closed (closing time plus late entry) and no attempt is still open, extensions included. The results page says "shown once everyone has finished this test". |
| 9 | Low | Any staff member at the school could correct the OCR results of any paper. Only starting a reading was limited to the paper's teachers. | **Fixed:** editing, adding and linking extracted questions now need the same rights as starting a reading (`editablePaper` in `paper-extraction.ts`). |
| 10 | Medium (privacy) | Two outside services receive school content. Question papers go to Mathpix through a 30-minute signed link. AI questions go to Lovable's AI gateway and the model provider behind it. Both are outside South Africa. Question papers are not usually personal information, but scans can carry names. AI questions are typed by learners, and personal details are removed first. | **Owner step before launch:** list Mathpix and the AI provider as operators in the privacy notice and the schools' data-processing terms (POPIA s72 cross-border transfer). Leave AI switched off for learners until a school agrees to it. AI is already off by default. |
| 11 | Low | The AI conversation history comes from the browser, so a user can make up earlier "assistant" turns. This only affects that user's own conversation. Each turn is limited to 4,000 characters, the last 20 turns are kept, the answer check still runs, and the allowance is still counted. | **Accepted.** |

## Owner checklist before launch

- [ ] Turn on App Check and set `enforceAppCheck: true` on `rpc` (finding 1).
- [ ] Set Firebase budget and usage alerts: Functions calls, Firestore reads, Storage egress.
- [ ] Add the 95-day lifecycle rule on the recordings bucket (finding 7).
- [ ] Set `PAYFAST_SANDBOX=false` only once live PayFast keys are in Secrets, and run one real low-value payment.
- [ ] Shared secrets (`CRON_SECRET`, `BILLING_SERVER_KEY`, `NOTIFY_SERVER_KEY`, `LIVE_SERVER_KEY`): each at least 32 random characters, the same value in Functions and Lovable, not reused between them.
- [ ] List Mathpix and the AI provider as operators in the privacy notice and data-processing terms (finding 10).
- [ ] Deploy `firestore.rules` and `storage.rules` together with the functions, and confirm in the console that both deny by default.

## Not covered here

These are separate tracker tasks: load and capacity testing (P10-10), backup and restore (P10-11), end-to-end acceptance (P10-12), and an external penetration test. A pen test is recommended before a wide rollout, after the pilot.
