/**
 * Checks Resend's signed webhooks (Svix format): the signature is an HMAC-SHA256
 * of "<id>.<timestamp>.<body>" with the endpoint secret ("whsec_<base64>").
 * Old messages (more than 5 minutes) are refused, so a captured one can't be replayed.
 */
const TOLERANCE_SECONDS = 5 * 60;

export async function verifySvixSignature(
  secret: string,
  headers: Headers,
  body: string,
  now: number = Date.now(),
): Promise<boolean> {
  const id = headers.get("svix-id");
  const timestamp = headers.get("svix-timestamp");
  const signatures = headers.get("svix-signature");
  if (!id || !timestamp || !signatures || !secret.startsWith("whsec_")) return false;
  const seconds = Number(timestamp);
  if (!Number.isFinite(seconds) || Math.abs(now / 1000 - seconds) > TOLERANCE_SECONDS) return false;

  const { createHmac, timingSafeEqual } = await import("node:crypto");
  const key = Buffer.from(secret.slice("whsec_".length), "base64");
  const expected = createHmac("sha256", key).update(`${id}.${timestamp}.${body}`).digest();
  return signatures.split(" ").some((part) => {
    const [version, value] = part.split(",");
    if (version !== "v1" || !value) return false;
    const given = Buffer.from(value, "base64");
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
}
