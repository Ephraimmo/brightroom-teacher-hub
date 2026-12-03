/**
 * Message templates for notification email, SMS and WhatsApp (tracker P4-08).
 * Pure functions: the server sends what these produce. Everything that comes
 * from people (titles, bodies, names) is escaped for email.
 */

export interface OutgoingNotification {
  title: string;
  body: string;
  /** A path inside LearnBridge, e.g. "/learn/homework". */
  linkPath: string | null;
  fullName: string | null;
  category: string;
}

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

const escapeHtml = (value: string) =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

/** Only paths inside the app become links; anything else is dropped. */
export function appLink(baseUrl: string, path: string | null): string | null {
  if (!path || !path.startsWith("/") || path.startsWith("//")) return null;
  const base = baseUrl.replace(/\/+$/, "");
  return /^https:\/\/[^\s/]+$/.test(base) || /^http:\/\/localhost(:\d+)?$/.test(base)
    ? `${base}${path}`
    : null;
}

const firstName = (fullName: string | null) => fullName?.trim().split(/\s+/)[0] ?? null;

export function renderEmail(n: OutgoingNotification, baseUrl: string): RenderedEmail {
  const link = appLink(baseUrl, n.linkPath);
  const name = firstName(n.fullName);
  const greeting = name ? `Hello ${name},` : "Hello,";
  const settings = appLink(baseUrl, "/notifications");
  const footer =
    "You're getting this because of your LearnBridge notification settings." +
    (settings ? ` Change them at ${settings}` : "");

  const text = [
    greeting,
    "",
    n.title,
    n.body,
    link ? `\nOpen LearnBridge: ${link}` : "",
    "",
    footer,
  ]
    .filter((line, i, all) => !(line === "" && all[i - 1] === ""))
    .join("\n");

  const html = `<!doctype html>
<html lang="en"><body style="margin:0;padding:24px;background:#f5f5f4;font-family:Arial,Helvetica,sans-serif;color:#1c1917">
<table role="presentation" width="100%" style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:8px;padding:24px">
<tr><td>
<p style="margin:0 0 16px;font-size:14px;color:#57534e">LearnBridge</p>
<p style="margin:0 0 12px;font-size:16px">${escapeHtml(greeting)}</p>
<h1 style="margin:0 0 12px;font-size:20px">${escapeHtml(n.title)}</h1>
${n.body ? `<p style="margin:0 0 16px;font-size:16px;line-height:1.5;white-space:pre-line">${escapeHtml(n.body)}</p>` : ""}
${link ? `<p style="margin:0 0 24px"><a href="${escapeHtml(link)}" style="display:inline-block;padding:12px 18px;background:#065f46;color:#ffffff;border-radius:6px;text-decoration:none;font-size:16px">Open LearnBridge</a></p>` : ""}
<p style="margin:0;font-size:13px;color:#78716c">${escapeHtml(footer)}</p>
</td></tr></table></body></html>`;

  return { subject: `LearnBridge: ${n.title}`.slice(0, 150), html, text };
}

/** SMS: short, plain, with a link when there is one. At most 2 SMS parts (306 characters). */
export function renderSms(n: OutgoingNotification, baseUrl: string): string {
  const link = appLink(baseUrl, n.linkPath);
  const tail = link ? ` ${link}` : "";
  const head = `LearnBridge: ${n.title}${n.body ? `. ${n.body}` : ""}`.replace(/\s+/g, " ").trim();
  const room = 306 - tail.length;
  const trimmed = head.length > room ? `${head.slice(0, Math.max(room - 1, 20)).trimEnd()}…` : head;
  return `${trimmed}${tail}`;
}

/** +27821234567 → 27821234567, as Clickatell expects. */
export const toMsisdn = (phone: string) => phone.replace(/^\+/, "").replace(/\D/g, "");
