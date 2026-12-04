/**
 * Checks a scheduled job's "Authorization: Bearer <secret>" header (server
 * only). Returns a refusal Response, or null when the caller may go on.
 *
 * Secret: CRON_SECRET, the same value the scheduler sends (for example a
 * Cloud Scheduler HTTP job). LOVABLE_CRON_SECRET and
 * LOVABLE_CRON_SECRET_PREVIOUS still work, so a rotation or an existing
 * Lovable schedule keeps running during the move to Firebase.
 */
export async function authenticateCronRequest(request: Request): Promise<Response | null> {
  const secrets = [
    process.env["CRON_SECRET"],
    process.env["LOVABLE_CRON_SECRET"],
    process.env["LOVABLE_CRON_SECRET_PREVIOUS"],
  ].filter((s): s is string => typeof s === "string" && s.length > 0);
  if (secrets.length === 0) return new Response("Server configuration error", { status: 500 });

  const token = /^Bearer ([^\s,]+)$/.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!token) return new Response("Unauthorized", { status: 401 });

  const { createHash, timingSafeEqual } = await import("node:crypto");
  const digest = (value: string) => createHash("sha256").update(value, "utf8").digest();
  const given = digest(token);
  // Compare against every secret, so the time taken doesn't say which matched.
  let ok = false;
  for (const secret of secrets) ok = timingSafeEqual(given, digest(secret)) || ok;
  return ok ? null : new Response("Unauthorized", { status: 401 });
}
