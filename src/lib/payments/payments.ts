/**
 * Payments in the browser (P9-03, P9-04, P9-06): starting a PayFast checkout,
 * the family's payment history and receipts, and the admin reconciliation list.
 */
import { usesFirebase } from "@/config/backend";
import type { Checkout, PaymentStatus } from "@/domain/payments";
import * as demo from "@/demo/demo-store";
import { isDemo } from "@/demo/demo-session";
import { rpc } from "@/lib/rpc";

export interface PaymentRecord {
  id: string;
  subscriptionId: string;
  learnerId: string;
  learnerName: string;
  itemName: string;
  amountCents: number;
  status: PaymentStatus;
  receiptNumber: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  createdAt: string;
  completedAt: string | null;
}

export interface ReconciliationRow {
  id: string;
  createdAt: string;
  status: PaymentStatus;
  amountCents: number;
  feeCents: number | null;
  providerPaymentId: string | null;
  receiptNumber: string | null;
  itemName: string;
  notices: number;
  lastOutcome: string | null;
}

type Row = Record<string, unknown>;
const str = (v: unknown) => (v === null || v === undefined ? null : String(v));

export async function listMyPayments(): Promise<PaymentRecord[]> {
  if (isDemo()) return demo.listMyPayments();
  const { data, error } = await rpc<Row[]>("my_payments");
  if (error) {
    if (error.code === "PGRST202") return [];
    throw error;
  }
  return (data ?? []).map((r) => ({
    id: String(r["id"]),
    subscriptionId: String(r["subscription_id"]),
    learnerId: String(r["learner_id"]),
    learnerName: String(r["learner_name"]),
    itemName: String(r["item_name"]),
    amountCents: Number(r["amount_cents"]),
    status: String(r["status"]) as PaymentStatus,
    receiptNumber: str(r["receipt_number"]),
    periodStart: str(r["period_start"]),
    periodEnd: str(r["period_end"]),
    createdAt: String(r["created_at"]),
    completedAt: str(r["completed_at"]),
  }));
}

export async function listReconciliation(from: string, to: string): Promise<ReconciliationRow[]> {
  if (isDemo()) return demo.listReconciliation();
  const { data, error } = await rpc<Row[]>("admin_payment_reconciliation", {
    p_from: from || null,
    p_to: to || null,
  });
  if (error) throw error;
  return (data ?? []).map((r) => ({
    id: String(r["id"]),
    createdAt: String(r["created_at"]),
    status: String(r["status"]) as PaymentStatus,
    amountCents: Number(r["amount_cents"]),
    feeCents: r["provider_fee_cents"] === null ? null : Number(r["provider_fee_cents"]),
    providerPaymentId: str(r["provider_payment_id"]),
    receiptNumber: str(r["receipt_number"]),
    itemName: String(r["item_name"]),
    notices: Number(r["notices"] ?? 0),
    lastOutcome: str(r["last_outcome"]),
  }));
}

/** Sends the browser to the payment page by posting the signed fields. */
function submitCheckout(checkout: Checkout) {
  const form = document.createElement("form");
  form.method = "POST";
  form.action = checkout.action;
  for (const [name, value] of Object.entries(checkout.fields)) {
    const input = document.createElement("input");
    input.type = "hidden";
    input.name = name;
    input.value = value;
    form.append(input);
  }
  document.body.append(form);
  form.submit();
}

/**
 * Pays for one learner's subscription. Real payments leave the app for
 * PayFast and come back to /family/payments; demo payments succeed at once.
 * Returns true when it finished here (demo), false when the browser is leaving.
 */
export async function payForSubscription(subscriptionId: string): Promise<boolean> {
  if (isDemo()) {
    await demo.payDemoSubscription(subscriptionId);
    return true;
  }
  const { startCheckout, startCheckoutFirebase } = await import("./checkout.functions");
  const start = usesFirebase() ? startCheckoutFirebase : startCheckout;
  submitCheckout(await start({ data: { subscriptionId } }));
  return false;
}
