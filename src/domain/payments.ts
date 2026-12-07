/**
 * Payments (tracker P9-03, P9-04): the provider-neutral rules. The PayFast
 * details live in src/lib/payments/payfast.server.ts behind PaymentProvider.
 */

export type PaymentStatus = "pending" | "complete" | "failed" | "cancelled" | "mismatch";

export const PAYMENT_STATUS_LABELS: Record<PaymentStatus, string> = {
  pending: "Waiting for payment",
  complete: "Paid",
  failed: "Failed",
  cancelled: "Cancelled",
  mismatch: "Being checked",
};

/** The checkout to send the browser to: a form POST to the provider. */
export interface Checkout {
  action: string;
  fields: Record<string, string>;
}

export interface CheckoutRequest {
  paymentId: string;
  subscriptionId: string;
  learnerId: string;
  amountCents: number;
  itemName: string;
  payerEmail: string | null;
  payerName: string | null;
  returnUrl: string;
  cancelUrl: string;
  notifyUrl: string;
}

/** A provider's notice, checked and mapped to our terms. */
export interface VerifiedNotice {
  paymentId: string;
  providerPaymentId: string | null;
  status: "complete" | "failed" | "cancelled";
  amountCents: number;
  feeCents: number | null;
  subscriptionId: string | null;
  learnerId: string | null;
  payload: Record<string, string>;
}

export interface PaymentProvider {
  name: string;
  checkout(request: CheckoutRequest): Promise<Checkout>;
  /** Returns null when the notice isn't genuine. */
  verifyNotice(body: string, request: Request): Promise<VerifiedNotice | null>;
}

/** "R 149.00" */
export const rands = (cents: number) =>
  `R ${(cents / 100).toLocaleString("en-ZA", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** 14900 → "149.00", as PayFast expects. */
export const toAmount = (cents: number) => (cents / 100).toFixed(2);

/** "149.00" → 14900, or null if it isn't a plain amount. */
export function fromAmount(value: string | undefined | null): number | null {
  if (!value || !/^-?\d+(\.\d{1,2})?$/.test(value.trim())) return null;
  return Math.round(Number(value) * 100);
}

export function paymentErrorMessage(error: unknown): string {
  const code = String((error as { code?: unknown } | null)?.code ?? "");
  switch (code) {
    case "LBRP5":
      return "This subscription can't be paid for right now (it may be cancelled, suspended or free).";
    case "LBR03":
      return "That subscription no longer exists, or you can't pay for it.";
    case "PAYMENTS_OFF":
      return "Online payments aren't set up yet. Ask the school how to pay.";
    case "PGRST202":
    case "PGRST205":
      return "Payments aren't switched on in the database yet. The pending database updates (db/pending) need to be applied in Lovable.";
    default:
      return "The payment couldn't start. Please try again.";
  }
}
