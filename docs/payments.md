# Payments with PayFast (P9-03 to P9-06)

Each learner has their own subscription (P9-02). A parent pays for one child's
subscription for one period on PayFast. LearnBridge never sees card details.

## Set up (sandbox first)

1. Apply `db/pending/P9-03-payments.sql` and `P9-05-renewal-reminders.sql` through Lovable,
   in the order in `db/pending/README.md`.
2. In **Lovable → Project settings → Secrets** add `PAYFAST_MERCHANT_ID`,
   `PAYFAST_MERCHANT_KEY`, `PAYFAST_PASSPHRASE` (set the same passphrase in PayFast),
   `PAYFAST_SANDBOX=true`, and `APP_URL` (the site's https address). Sandbox details come
   from https://sandbox.payfast.co.za.
3. PayFast sends payment notices to `https://<site>/api/payments/payfast` (the app passes
   this address with each payment).
4. Ask Lovable for a daily scheduled job: `POST /api/cron/billing` with
   `Authorization: Bearer <LOVABLE_CRON_SECRET>`. It expires lapsed subscriptions and sends
   reminders 7 days and 1 day before a period ends, when it ends, and 3 days after an unpaid
   start.
5. Go live: switch `PAYFAST_SANDBOX` to `false` and use the live merchant details.

## How a payment is checked

- The amount comes from the plan in the database, never from the browser.
- A notice is accepted only if PayFast's signature matches, PayFast confirms it with a
  server-to-server check, and it's for our merchant.
- The database then checks the amount, subscription and learner against our own payment
  record. Only then does it activate **that one learner's** subscription. A notice that
  doesn't match is kept as "Being checked" and activates nothing.
- Repeated notices change nothing. Every notice is stored for reconciliation (Admin → Payments).
- A renewal paid early starts when the current period ends.

## Receipts

My family → Payments → Receipt gives a printable receipt with a number (`LB-2026-000123`).
It says it is **not a tax invoice**: add the business name, address and VAT number once
confirmed.

## Not done

- Automatic recurring charges (PayFast subscriptions) are not used; parents renew with one
  click when reminded.
- Refunds are done in the PayFast dashboard and recorded by hand.
