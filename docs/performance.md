# Performance and load testing (tracker P10-10)

What load LearnBridge is built for, where it will slow down first, and how to measure it. Written 6 December 2026.

**Status:** the capacity analysis and one fix are done. The measured run still has to be done by the owner against a staging project (see "Run the test"). **The figures below are estimates from the code, not measurements.** Nothing was load-tested from the build machine: it has no staging project, and the project is in "develop only" mode.

## Targets

| Measure                                    | Target (pilot)                                          |
| ------------------------------------------ | ------------------------------------------------------- |
| Concurrent live lessons                    | 20 lessons at once, 30 learners each (600 users)        |
| Response time of a room poll (95th pctile) | Under 1.5 seconds                                       |
| Errors                                     | Under 1% of calls                                       |
| Dashboards (school, teacher, family)       | Open in under 3 seconds with a school of 1,000 learners |
| Uploads                                    | A 10 MB file in under 30 seconds on a 4 Mbps line       |

## How the app creates load

Every operation is one call to the `rpc` Cloud Function ([functions/src/index.ts](../functions/src/index.ts)). A live lesson has no push channel: each browser **polls** at a fixed interval ([src/components/live](../src/components/live)). Video and audio do not go through our servers; LiveKit carries them.

| Poll in a lesson                 | Every | Who polls               |
| -------------------------------- | ----- | ----------------------- |
| Chat (`live_chat_messages`)      | 4 s   | Everyone                |
| My hand (`my_hand`)              | 5 s   | Learners                |
| Board state (`live_board_state`) | 8 s   | Everyone                |
| Roster (`live_lesson_roster`)    | 4 s   | Host (and waiting room) |
| Recording status                 | 5 s   | Host                    |
| Attendance panel                 | 15 s  | Host                    |

One learner makes about 0.6 calls a second (chat 0.25, hand 0.2, board 0.125). A class of 30 with a teacher makes **about 20 calls a second**. 20 lessons make **about 400 a second**.

## Capacity estimate

- **Functions:** the `rpc` function allows 20 instances at the default 80 calls each, so 1,600 calls in flight. At an assumed 200 ms a call, 400 calls a second need about 80 in flight. This is **comfortable (20 times spare)**. Cold starts add one to two seconds to the first call after a quiet period.
- **Firestore reads:** a chat poll with nothing new still checks the lesson, the caller's place in it and whether they host it, about 5 reads. At 400 calls a second that is roughly 2,000 reads a second, **7 million reads an hour**. This is the first limit to reach, and it is about **cost**, not speed: at list price (about R1.10 per 100,000 reads, check the current Johannesburg price) a 45-minute session of 20 lessons costs in the order of R60.
- **Firestore writes:** chat messages, hand raises and board saves. A few a second at most. Not a concern. The 1 write per second per document limit matters only for one hot document, and we write to many.
- **Dashboards:** `school_dashboard_summary`, `my_learning_overview`, `my_family_overview` and analytics read many documents per call (counts by class, learners, marks). They are bounded by school size, and polled only when open. **Likely slow at 1,000+ learners** until measured; analytics already limits its period to one year.
- **Uploads and downloads:** files go straight to Storage by signed link, so they don't load the function. Limited by the user's line.

## Findings

| #   | Where                | Finding                                                                                                                                            | Status                                                                                                                                                                              |
| --- | -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `live_chat_messages` | Looked up the sender's name from the database once **per message**, three reads each. A busy chat made every poll read hundreds of documents.      | **Fixed:** one lookup per sender per call (`functions/src/rpc/live-room.ts`).                                                                                                       |
| 2   | Room polling         | About 5 reads for every poll that returns nothing, 400 calls a second at target load.                                                              | **Open, owner decision.** Cheapest fix: cache the lesson and membership check in the function instance for 5 to 10 seconds. Bigger fix: a realtime channel for chat. Measure first. |
| 3   | `my_hand`            | A learner with a raised hand makes the call read every admitted learner (up to 30) to work out their place in the queue.                           | **Accepted.** Only while a hand is up. Revisit if class sizes pass 50.                                                                                                              |
| 4   | `rpc` function       | One function serves everything, so a slow dashboard call shares instances with room polls. No `minInstances`, so the first call can take 1 to 2 s. | **Open.** Set `minInstances: 1` for lesson hours if cold starts show up in the test. It has a monthly cost.                                                                         |
| 5   | `maxInstances: 20`   | A hard ceiling for the whole app. About 20 times the pilot need.                                                                                   | **Accepted.** Raise before a wide rollout. Check the Firestore and Functions quotas at the same time.                                                                               |
| 6   | Dashboards           | Not measured at 1,000 learners.                                                                                                                    | **Open.** Run the "dashboard" scenario with a seeded school.                                                                                                                        |

## Run the test (owner step)

Use a **staging** Firebase project (see [environments](environments.md); there isn't one yet) with a school, a class of 30 test learners and one live lesson. Never test production.

1. Get an ID token for each test learner (sign in as them and read the token; tokens last one hour). Put them in `tokens.txt`, one per line.
2. Run the room scenario, and raise `--users` step by step: 30, 150, 300, 600.
   `node scripts/load-test.mjs --url <rpc url> --tokens tokens.txt --lesson <lessonId> --users 150 --seconds 180 --i-know-this-is-not-production yes`
3. Run the dashboard scenario with a seeded school of 1,000 learners:
   `node scripts/load-test.mjs --url <rpc url> --tokens tokens.txt --scenario dashboard --users 50 --i-know-this-is-not-production yes`
4. Watch the Firebase console during each run: Functions (instances, execution time) and Firestore (reads per second).
5. Fill in the results table below. The script exits with an error when 95th percentile is over 1.5 s or errors are over 1%.
6. If a target fails, apply the fix for the matching finding above, run again, and record both runs.

## Results

| Date | Scenario | Users | Calls per second | p95 (ms) | Errors | Firestore reads per second | Result and notes |
| ---- | -------- | ----- | ---------------- | -------- | ------ | -------------------------- | ---------------- |
|      |          |       |                  |          |        |                            |                  |

The tracker's "target capacity and remediation verified" is met when this table shows a passing run at 600 users, after any fixes from the findings.
