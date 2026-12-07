# Pilot with a small group (tracker P10-14)

A controlled trial with real teachers, learners and parents before the wider rollout. This document is the plan, the forms to use, and the rules for deciding whether the pilot worked.

**Status:** the plan and forms are ready. The pilot itself has not started: it needs the owner to choose a school, recruit people, and run it for the weeks below. The tracker's "feedback documented; blockers resolved" is met only after the results section at the bottom is filled in and every blocker is closed.

## 1. Before the pilot starts (entry gate)

Do not invite anyone until all of these are true:

- [ ] Acceptance testing passed in staging, with defects tracked (P10-12).
- [ ] Production checklist done, with monitoring and rollback tested ([production](production.md)).
- [ ] Backups on and one restore recorded ([backup-recovery](backup-recovery.md)).
- [ ] Load test passed at the pilot size ([performance](performance.md)).
- [ ] Security review items done: App Check on, budget alerts set ([security-review](security-review.md)).
- [ ] Live payments proved with one real low-value payment, or the pilot runs **free** with subscriptions switched off for pilot learners (decide now, and tell parents).
- [ ] A support address and a phone number for lesson hours are working, and one named person answers them.

## 2. Who takes part

Small enough to support closely, varied enough to find real problems.

| Group                  | How many                         | Choose them so that you get                                                                    |
| ---------------------- | -------------------------------- | ---------------------------------------------------------------------------------------------- |
| School (one, to start) | 1 school admin                   | Someone who will set up the year, classes and subjects                                         |
| Teachers               | 3 to 5                           | At least one very comfortable and one nervous with technology; at least two different subjects |
| Learners               | 20 to 40, one or two classes     | A mix of grades, ages, and devices (phone-only, shared family laptop, a good computer)         |
| Parents                | One for each learner taking part | Include a parent with two children, and one who is not confident with technology               |

Also try at least one case with poor data or an unstable connection; many learners will have that.

### Consent and children's data (POPIA)

- Parents give consent for their child before the child takes part; the app records it when the learner is added ([security-review](security-review.md)).
- Tell everyone in plain words that this is a pilot, what is recorded (attendance, marks, and lesson recordings only with the school policy and consent), and who sees it.
- Lesson recording stays **off** in the pilot unless the school and each learner's parent agree.
- Feedback is kept without learner names beyond what is needed to follow up. Don't paste a child's details into public places.
- Use real learners' data only in the production project. Do not copy it anywhere else (spreadsheets, chat groups) except the minimum in the feedback log.

## 3. Schedule (6 weeks)

| Week   | What happens                                                                                                                                               |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0      | Set up the school with the admin on a call. Teachers and parents get their invitations. Short session showing each group how to sign in and join a lesson. |
| 1      | Teachers hold one live lesson and set one homework. Support person is on standby at every lesson. Fix anything that stops a lesson immediately.            |
| 2      | Normal use: lessons, homework, one test. First feedback round (see below). Fix blockers and the top high-severity items.                                   |
| 3 to 4 | Normal use, including marking, results, parent reports and, if on, payments. Second feedback round.                                                        |
| 5      | No new features. Only fixes. Check the same flows again after the fixes.                                                                                   |
| 6      | Final feedback round, results review, go or no-go decision (section 6).                                                                                    |

## 4. Collecting feedback

Three ways, so quiet people are still heard:

1. **Report a problem any time:** a WhatsApp number or email for pilot users. Ask them to include what they were doing, on which device, and a screenshot. If the app showed an error reference, copy it; it lets us find the log line ([logging](logging.md)).
2. **A short form each round** (weeks 2, 4 and 6), 5 minutes, in the learner's, parent's or teacher's own language:
   - Could you do what you wanted? (Joining a lesson, handing in, seeing results, paying.) Yes / with difficulty / no.
   - What was the most frustrating moment?
   - What did you like?
   - How likely are you to recommend LearnBridge to another school or parent? (0 to 10)
   - Anything missing?
3. **A call with each teacher and the admin** at weeks 2 and 6, and with 3 to 5 parents at week 4, 20 minutes each. Ask them to show you what they do, not tell you.

Also watch what the system says without asking: sign-ins, lessons started and joined, homework handed in, errors in the logs, and how many support messages come in per lesson ([production](production.md), monitoring).

### Feedback log

Keep every item in one list (a shared spreadsheet, access limited to the pilot team).

| ID  | Date | Who (role only) | Where | What happened or was asked | Severity | Status | Fix or answer | Closed |
| --- | ---- | --------------- | ----- | -------------------------- | -------- | ------ | ------------- | ------ |

## 5. Fixing what is found

| Severity    | Meaning                                                                                | Response                                |
| ----------- | -------------------------------------------------------------------------------------- | --------------------------------------- |
| **Blocker** | A lesson can't run, someone can't sign in or pay, wrong person sees data, data is lost | Stop and fix now. Tell the pilot group. |
| **High**    | A main task is very hard or breaks on a common device, wrong figures shown             | Fix within the week.                    |
| **Medium**  | Confusing screen or wording, slow but works, a workaround exists                       | Fix before wider rollout.               |
| **Low**     | Cosmetic, nice to have                                                                 | Add to the backlog.                     |

Rules:

- Anything about privacy (a learner seeing another school's or child's data) is a blocker, and is reported to the school the same day.
- Every fix goes through the normal checks, to staging first ([production](production.md) release steps). Don't patch production by hand during lessons.
- Tell the person who reported it when it's fixed. It keeps people reporting.
- Keep the changes small during weeks 5 and 6.

## 6. Did the pilot work? (exit criteria)

The pilot passes and wider rollout can be planned when **all** of these hold at the end of week 6:

- [ ] No open blockers, and no open high-severity items.
- [ ] At least 80% of planned lessons took place without the teacher needing support during them.
- [ ] At least 80% of pilot learners joined a lesson and handed in homework at least once.
- [ ] Every teacher marked at least one assessment and every parent could see their child's report.
- [ ] Average "would recommend" score is 7 or more, and every group's score is written down, not just the average.
- [ ] Load, errors and cost over the pilot were inside the targets ([performance](performance.md)); the bill was compared with the estimate ([plan/10-costs](plan/10-costs.md)).
- [ ] Medium items are triaged and scheduled; the owner has decided about each.

If any fails, write down why, fix, and extend the pilot by two weeks with the same people. Don't widen it.

## 7. Results (fill in at the end)

| Item                                               | Result |
| -------------------------------------------------- | ------ |
| Dates and school                                   |        |
| People taking part (teachers / learners / parents) |        |
| Lessons held, and how many needed support          |        |
| Blockers found and fixed                           |        |
| High items found and fixed                         |        |
| "Would recommend" by group                         |        |
| What people liked most                             |        |
| What people found hardest                          |        |
| Cost of the pilot against estimate                 |        |
| Medium and low items carried forward               |        |
| Decision: go, go with changes, or not yet          |        |
| Signed off by, and date                            |        |
