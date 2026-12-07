/**
 * Email (Resend) and SMS/WhatsApp (Clickatell) senders for notifications
 * (tracker P4-08). Server only: the keys come from Lovable Secrets through
 * process.env and never reach the browser.
 *
 * Secrets:
 *   RESEND_API_KEY, EMAIL_FROM (e.g. "LearnBridge <noreply@your-domain.co.za>"),
 *   RESEND_WEBHOOK_SECRET (for delivery reports),
 *   CLICKATELL_API_KEY, CLICKATELL_WHATSAPP_ENABLED ("true" once the WhatsApp
 *   number and templates are approved in Clickatell),
 *   APP_URL (e.g. "https://learnbridge.co.za", for links in messages).
 */
import type { RenderedEmail } from "@/domain/message-templates";

export type SendOutcome =
  | { outcome: "sent"; provider: string; messageId: string | null }
  | { outcome: "retry" | "failed" | "skipped"; provider: string; reason: string };

const env = (name: string) => {
  const value = process.env[name]?.trim();
  return value ? value : null;
};

const TIMEOUT_MS = 15_000;

async function post(url: string, headers: Record<string, string>, body: unknown) {
  return fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json", ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
}

/** 429 and 5xx are worth trying again; other 4xx answers won't change. */
const retryable = (status: number) => status === 408 || status === 429 || status >= 500;

export async function sendEmail(to: string, email: RenderedEmail): Promise<SendOutcome> {
  const key = env("RESEND_API_KEY");
  const from = env("EMAIL_FROM");
  if (!key || !from) {
    return { outcome: "skipped", provider: "resend", reason: "provider_not_configured" };
  }
  try {
    const response = await post(
      "https://api.resend.com/emails",
      { Authorization: `Bearer ${key}` },
      { from, to: [to], subject: email.subject, html: email.html, text: email.text },
    );
    if (response.ok) {
      const data = (await response.json().catch(() => ({}))) as { id?: string };
      return { outcome: "sent", provider: "resend", messageId: data.id ?? null };
    }
    return {
      outcome: retryable(response.status) ? "retry" : "failed",
      provider: "resend",
      reason: `http_${response.status}`,
    };
  } catch {
    return { outcome: "retry", provider: "resend", reason: "network_error" };
  }
}

export async function sendClickatell(
  channel: "sms" | "whatsapp",
  msisdn: string,
  content: string,
): Promise<SendOutcome> {
  const key = env("CLICKATELL_API_KEY");
  if (!key)
    return { outcome: "skipped", provider: "clickatell", reason: "provider_not_configured" };
  if (channel === "whatsapp" && env("CLICKATELL_WHATSAPP_ENABLED") !== "true") {
    return { outcome: "skipped", provider: "clickatell", reason: "whatsapp_not_enabled" };
  }
  if (!/^27[678]\d{8}$/.test(msisdn)) {
    return { outcome: "failed", provider: "clickatell", reason: "invalid_number" };
  }
  try {
    const response = await post(
      "https://platform.clickatell.com/v1/message",
      { Authorization: key },
      { messages: [{ channel, to: msisdn, content }] },
    );
    const data = (await response.json().catch(() => ({}))) as {
      messages?: { apiMessageId?: string; accepted?: boolean; error?: unknown }[];
    };
    const first = data.messages?.[0];
    if (response.ok && first?.accepted !== false) {
      return { outcome: "sent", provider: "clickatell", messageId: first?.apiMessageId ?? null };
    }
    return {
      outcome: retryable(response.status) ? "retry" : "failed",
      provider: "clickatell",
      reason: `http_${response.status}`,
    };
  } catch {
    return { outcome: "retry", provider: "clickatell", reason: "network_error" };
  }
}

export const appUrl = () => env("APP_URL") ?? "";
