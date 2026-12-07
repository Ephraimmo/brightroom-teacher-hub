/**
 * PayFast (tracker P9-03), behind PaymentProvider. Server only.
 *
 * Secrets (Lovable → Project settings → Secrets):
 *   PAYFAST_MERCHANT_ID, PAYFAST_MERCHANT_KEY, PAYFAST_PASSPHRASE,
 *   PAYFAST_SANDBOX ("true" until going live).
 *
 * A notice (ITN) is accepted only when its signature matches, PayFast confirms
 * it with a server-to-server call, and it's for our merchant id. The database
 * then checks the amount, subscription and learner against our own record.
 */
import { createHash, timingSafeEqual } from "node:crypto";

import {
  fromAmount,
  toAmount,
  type Checkout,
  type CheckoutRequest,
  type PaymentProvider,
  type VerifiedNotice,
} from "@/domain/payments";

const env = (name: string) => process.env[name]?.trim() || null;

/** Equal text, compared in constant time (P10-09: signatures). */
function sameText(a: string, b: string): boolean {
  const x = Buffer.from(a, "utf8");
  const y = Buffer.from(b, "utf8");
  return x.length === y.length && timingSafeEqual(x, y);
}

export const payfastConfigured = () =>
  Boolean(env("PAYFAST_MERCHANT_ID") && env("PAYFAST_MERCHANT_KEY"));

const sandbox = () => env("PAYFAST_SANDBOX") !== "false";
const host = () => (sandbox() ? "https://sandbox.payfast.co.za" : "https://www.payfast.co.za");

/** PayFast's encoding: like encodeURIComponent, but spaces as "+" and upper-case escapes. */
const encode = (value: string) =>
  encodeURIComponent(value.trim())
    .replace(/%20/g, "+")
    .replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/** MD5 of the fields in order (empty ones left out), plus the passphrase. */
export function payfastSignature(fields: [string, string][], passphrase: string | null): string {
  const base = fields
    .filter(([, v]) => v !== "")
    .map(([k, v]) => `${k}=${encode(v)}`)
    .join("&");
  const withPass = passphrase ? `${base}&passphrase=${encode(passphrase)}` : base;
  return createHash("md5").update(withPass).digest("hex");
}

/** Notice fields as they arrived, in order (the signature depends on the order). */
function parseOrdered(body: string): [string, string][] {
  return body
    .split("&")
    .filter(Boolean)
    .map((pair) => {
      const [k, v = ""] = pair.split("=");
      return [
        decodeURIComponent(k!.replace(/\+/g, " ")),
        decodeURIComponent(v.replace(/\+/g, " ")),
      ];
    });
}

export const payfast: PaymentProvider = {
  name: "payfast",

  async checkout(request: CheckoutRequest): Promise<Checkout> {
    const merchantId = env("PAYFAST_MERCHANT_ID");
    const merchantKey = env("PAYFAST_MERCHANT_KEY");
    if (!merchantId || !merchantKey) {
      throw Object.assign(new Error("Payments not configured"), { code: "PAYMENTS_OFF" });
    }
    const [first, ...rest] = (request.payerName ?? "").trim().split(/\s+/);
    // The order here is the order PayFast documents; the signature depends on it.
    const fields: [string, string][] = [
      ["merchant_id", merchantId],
      ["merchant_key", merchantKey],
      ["return_url", request.returnUrl],
      ["cancel_url", request.cancelUrl],
      ["notify_url", request.notifyUrl],
      ["name_first", (first ?? "").slice(0, 100)],
      ["name_last", rest.join(" ").slice(0, 100)],
      ["email_address", request.payerEmail ?? ""],
      ["m_payment_id", request.paymentId],
      ["amount", toAmount(request.amountCents)],
      ["item_name", request.itemName.slice(0, 100)],
      ["custom_str1", request.subscriptionId],
      ["custom_str2", request.learnerId],
    ];
    const signature = payfastSignature(fields, env("PAYFAST_PASSPHRASE"));
    return {
      action: `${host()}/eng/process`,
      fields: Object.fromEntries([...fields.filter(([, v]) => v !== ""), ["signature", signature]]),
    };
  },

  async verifyNotice(body: string): Promise<VerifiedNotice | null> {
    const ordered = parseOrdered(body);
    const data = Object.fromEntries(ordered);
    const given = data["signature"];
    if (!given) return null;
    const signed = ordered.filter(([k]) => k !== "signature");
    if (!sameText(payfastSignature(signed, env("PAYFAST_PASSPHRASE")), given)) return null;
    if (data["merchant_id"] !== env("PAYFAST_MERCHANT_ID")) return null;

    // Ask PayFast to confirm this notice really came from them.
    const check = await fetch(`${host()}/eng/query/validate`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: signed.map(([k, v]) => `${k}=${encode(v)}`).join("&"),
      signal: AbortSignal.timeout(15_000),
    }).catch(() => null);
    if (!check || !check.ok || (await check.text()).trim() !== "VALID") return null;

    const amount = fromAmount(data["amount_gross"]);
    const paymentId = data["m_payment_id"];
    if (amount === null || !paymentId) return null;
    const status =
      data["payment_status"] === "COMPLETE"
        ? "complete"
        : data["payment_status"] === "CANCELLED"
          ? "cancelled"
          : "failed";
    const fee = fromAmount(data["amount_fee"]);
    return {
      paymentId,
      providerPaymentId: data["pf_payment_id"] ?? null,
      status,
      amountCents: amount,
      feeCents: fee === null ? null : Math.abs(fee),
      subscriptionId: data["custom_str1"] || null,
      learnerId: data["custom_str2"] || null,
      payload: data,
    };
  },
};
