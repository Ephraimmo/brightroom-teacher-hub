# Live video provider decision (P6-01)

**Decision (3 December 2026): LiveKit Cloud**, chosen by the project owner from the options in [Technology stack](06-technology-stack.md).

## Why

- About a tenth of Agora's price at list rates (roughly US$500 a month at 5,000 learners, against US$6,000; see [Costs](10-costs.md)).
- Open source, so the platform can move to self-hosted LiveKit later without rewriting the app.
- Simulcast and adaptive streaming suit slow connections; built-in recording; a data channel for chat, hand raising and the whiteboard.
- Permissions live inside the room token, so muting and who may speak cannot be bypassed from the browser.

Agora stays the fallback: the plan says to compare both on real South African connections in the live-lessons trial before relying on LiveKit alone.

## How it is wired

- **Provider-independent core:** `src/domain/video.ts` (room names, who may publish, token lifetime). Nothing in it knows about LiveKit.
- **LiveKit specifics:** `src/lib/video/livekit-token.ts` signs access tokens (HS256, Web Crypto) and `src/lib/video/livekit-admin.ts` calls LiveKit's room API. Both run on the server only.
- **Server functions:** `src/lib/video.functions.ts` checks who is asking, then signs tokens or runs the setup check. The browser never sees the API secret.
- **Secrets** (add them in Lovable, Project settings, Secrets; never in the repo): `LIVEKIT_URL` (the `wss://…livekit.cloud` address), `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`.
- **Admin → Live video** runs the setup check: it creates and deletes a throw-away room to prove the keys work.
- **Demo mode** answers with a simulated provider and never contacts LiveKit.

## Later tasks

| Task           | Uses                                                                                         |
| -------------- | -------------------------------------------------------------------------------------------- |
| P6-02          | Lesson sessions in the database; `roomNameFor(lessonId)`                                     |
| P6-03          | A server function that issues a participant token only to enrolled people the teacher admits |
| P6-04 to P6-08 | The `livekit-client` browser SDK and the data channel                                        |
| P6-09          | LiveKit webhooks (join and leave) for attendance                                             |
| P6-13          | LiveKit egress for recordings                                                                |

## Attendance webhook (P6-09)

Attendance is recorded from LiveKit's own join and leave reports. In the LiveKit Cloud dashboard add a webhook (Project settings, Webhooks) pointing at `https://<your site>/api/webhooks/livekit`, signed with the same API key and secret as above. Without it the classroom still works but attendance stays empty. The endpoint only accepts calls signed with the project's API secret.

## Recording lessons (P6-13)

Recording is **off by default** and is a school choice (Settings, "Lesson recordings"). When it is on, the teacher presses "Record lesson"; everyone in the room sees a red banner while it runs, and learners read a notice first. A learner whose parent hasn't consented to lesson recording can't be allowed to speak while a recording is running. The recording is made by LiveKit's recorder (egress) straight into a **private** S3-compatible bucket and is kept 90 days. Only the lesson's teacher, the school's admins and the learners in the class can watch it, through a ten-minute signed link issued after the database agrees; each view is audited.

Secrets (server only, Lovable Secrets): `RECORDING_S3_BUCKET`, `RECORDING_S3_ACCESS_KEY`, `RECORDING_S3_SECRET`, and for non-Amazon storage `RECORDING_S3_ENDPOINT` and `RECORDING_S3_REGION`. In LiveKit Cloud, add the `egress_ended` event to the webhook set up for attendance. A daily job should call `purge_expired_recordings()` (service role) and delete the files it returns.
