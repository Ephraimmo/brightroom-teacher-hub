# Email, SMS and WhatsApp notifications (P4-08)

In-app notifications (P4-07) also queue an email, SMS or WhatsApp copy when the person
wants that kind of message on that channel and allowed it on their profile. A scheduled
job sends the queue.

## Set up

1. Deploy the Cloud Functions (`notificationServer` and the triggers; see [plan 13](plan/13-firebase-migration.md#running-it)) and set the shared secret `NOTIFY_SERVER_KEY` both as a Functions secret and in Lovable Secrets.
2. In **Lovable → Project settings → Secrets**, add:
   - `RESEND_API_KEY` and `EMAIL_FROM` (for example `LearnBridge <noreply@your-domain.co.za>`;
     the domain must be verified in Resend).
   - `RESEND_WEBHOOK_SECRET`: from a Resend webhook pointing at
     `https://<your site>/api/webhooks/resend`, with the events email.delivered,
     email.bounced and email.complained.
   - `CLICKATELL_API_KEY` (One API key) for SMS.
   - `CLICKATELL_WHATSAPP_ENABLED=true` only after the WhatsApp number and message templates
     are approved in Clickatell. Until then WhatsApp copies are skipped
     (`whatsapp_not_enabled`).
   - `APP_URL`: the site address, used for links in messages.
3. Add `CRON_SECRET` to Lovable Secrets, then create a Cloud Scheduler HTTP job that runs every
   2 minutes and sends `POST https://<your site>/api/cron/notifications` with
   `Authorization: Bearer <CRON_SECRET>`.

## How it behaves

- At send time the notificationServer function checks again that the person still wants the message, still
  allows that channel and that their account is active. Otherwise it's skipped with a reason.
- Temporary failures (network, 429, 5xx) are retried after 1, 4, 16 and 64 minutes; after
  5 tries, or a permanent failure, the delivery is marked failed. A batch that stops halfway
  is picked up again after 15 minutes.
- Missing keys don't break anything: those copies are skipped as `provider_not_configured`.
- A spam complaint about an email turns email off for that person.
- Platform admins can read a 7-day summary with `admin_delivery_summary()`.
- SMS are at most two parts (306 characters). Links only ever point inside LearnBridge.
