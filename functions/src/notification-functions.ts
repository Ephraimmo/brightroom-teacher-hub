/**
 * Notifications outside the rpc function (stage F3, P4-07 and P4-08).
 *
 * 1. Firestore triggers that replace the old database triggers. Each runs after
 *    the change is saved, so a failed notification never blocks it:
 *      user_roles created         → "You now have the ... role"
 *      invitations created        → the invited person, if they have an account
 *      guardians created          → the parent with that email, if unclaimed
 *      learner_guardians created  → the parent (unless they linked it themselves)
 *      class_memberships created  → the learner, if they have a login
 *
 * 2. notificationServer: HTTPS endpoint for the app's own server (Workers),
 *    which holds the Resend and Clickatell keys and does the sending. It claims
 *    and records deliveries here. Shared secret NOTIFY_SERVER_KEY (header
 *    x-notify-key, at least 32 characters): set it with
 *    `firebase functions:secrets:set NOTIFY_SERVER_KEY` and in the Workers secrets.
 *
 * Not tested (developed only).
 */
import { timingSafeEqual } from "node:crypto";

import { getAuth } from "firebase-admin/auth";
import { defineSecret } from "firebase-functions/params";
import { onDocumentCreated } from "firebase-functions/v2/firestore";
import { onRequest } from "firebase-functions/v2/https";

import { getRow } from "./rpc/core.js";
import { RpcFailure } from "./rpc/fail.js";
import {
  claimDeliveries,
  markDeliveryFromProvider,
  notifyQuietly,
  recordDelivery,
} from "./rpc/notifications.js";

const NOTIFY_SERVER_KEY = defineSecret("NOTIFY_SERVER_KEY");

const ROLE_LABEL: Record<string, [string, string]> = {
  platform_admin: ["platform administrator", "/admin"],
  school_admin: ["school administrator", "/school"],
  teacher: ["teacher", "/teach"],
  learner: ["learner", "/learn"],
  parent: ["parent or guardian", "/family"],
};

/** The account with this email, only if the email is confirmed. */
async function confirmedUser(email: unknown): Promise<string | null> {
  if (typeof email !== "string" || !email) return null;
  try {
    const u = await getAuth().getUserByEmail(email.toLowerCase());
    return u.emailVerified ? u.uid : null;
  } catch {
    return null;
  }
}

const schoolName = async (id: unknown) =>
  typeof id === "string"
    ? (((await getRow("institutions", id))?.["name"] as string | undefined) ?? null)
    : null;

export const onRoleGranted = onDocumentCreated("user_roles/{id}", async (event) => {
  const r = event.data?.data();
  // Roles copied from Lovable Cloud in F9 aren't new: don't announce them.
  if (!r || r["copied_from"]) return;
  const [label, path] = ROLE_LABEL[String(r["role"])] ?? ROLE_LABEL["parent"]!;
  await notifyQuietly({
    userId: String(r["user_id"]),
    category: "account",
    title: `You now have the ${label} role`,
    body: "Your account was given new access. Open it from the menu or the role switcher.",
    link: path,
    entityType: "role",
    entityId: String(r["role"]),
  });
});

export const onInvitation = onDocumentCreated("invitations/{id}", async (event) => {
  const v = event.data?.data();
  if (!v) return;
  const uid = await confirmedUser(v["email"]);
  if (!uid) return;
  await notifyQuietly({
    userId: uid,
    category: "school",
    title: `Invitation to join ${(await schoolName(v["institution_id"])) ?? "a school"}`,
    body: `You've been invited as ${v["role"] === "school_admin" ? "a school administrator" : "a teacher"}. Accept it on My profile.`,
    link: "/account",
    entityType: "invitation",
    entityId: event.params.id,
    institutionId: String(v["institution_id"]),
  });
});

export const onGuardianRecord = onDocumentCreated("guardians/{id}", async (event) => {
  const g = event.data?.data();
  if (!g || !g["email"] || g["user_id"] || g["status"] !== "active") return;
  const uid = await confirmedUser(g["email"]);
  if (!uid) return;
  await notifyQuietly({
    userId: uid,
    category: "family",
    title: `${(await schoolName(g["institution_id"])) ?? "A school"} added you as a parent or guardian`,
    body: "Confirm it on My profile to see your children's school details.",
    link: "/account",
    entityType: "guardian",
    entityId: event.params.id,
    institutionId: String(g["institution_id"]),
  });
});

export const onChildLinked = onDocumentCreated("learner_guardians/{id}", async (event) => {
  const link = event.data?.data();
  if (!link) return;
  const g = await getRow("guardians", String(link["guardian_id"]));
  // A parent who linked the child themselves (with a code) isn't told about it.
  if (!g?.["user_id"] || g["user_id"] === link["created_by"]) return;
  const l = await getRow("learners", String(link["learner_id"]));
  const child =
    (l?.["preferred_name"] as string | null) ||
    (l?.["first_name"] as string | undefined) ||
    "A child";
  await notifyQuietly({
    userId: String(g["user_id"]),
    category: "family",
    title: `${child} is now linked to your account`,
    body: "You can follow their school details on My family.",
    link: "/family",
    entityType: "learner",
    entityId: String(link["learner_id"]),
    institutionId: String(g["institution_id"]),
    audience: ["parent"],
  });
});

export const onClassPlacement = onDocumentCreated("class_memberships/{id}", async (event) => {
  const m = event.data?.data();
  if (!m || m["ended_on"] != null) return;
  const l = await getRow("learners", String(m["learner_id"]));
  if (!l?.["user_id"]) return;
  const c = await getRow("classes", String(m["class_id"]));
  await notifyQuietly({
    userId: String(l["user_id"]),
    category: "learning",
    title: `You're in class ${(c?.["name"] as string | undefined) ?? ""}`.trim(),
    body: "Your school placed you in a class. Your subjects and timetable follow from it.",
    link: "/learn",
    entityType: "class",
    entityId: String(m["class_id"]),
    institutionId: String(m["institution_id"]),
    audience: ["learner"],
  });
});

// --- notificationServer ------------------------------------------------------------------

function keyMatches(given: string | undefined): boolean {
  const expected = NOTIFY_SERVER_KEY.value();
  if (!given || !expected || expected.length < 32) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

const text = (v: unknown) => (typeof v === "string" && v.length > 0 ? v : null);

export const notificationServer = onRequest(
  { secrets: [NOTIFY_SERVER_KEY], cors: false, maxInstances: 5 },
  async (req, res) => {
    if (req.method !== "POST") {
      res.status(405).send("Method not allowed");
      return;
    }
    if (!keyMatches(req.get("x-notify-key"))) {
      res.status(401).send("Unauthorized");
      return;
    }
    const { name, args } = (req.body ?? {}) as { name?: unknown; args?: Record<string, unknown> };
    const a = args ?? {};
    try {
      if (name === "claim_notification_deliveries") {
        res.json({ result: await claimDeliveries(Number(a["p_limit"] ?? 50)) });
        return;
      }
      if (name === "record_notification_delivery") {
        res.json({
          result: await recordDelivery({
            deliveryId: text(a["p_delivery_id"]) ?? "",
            outcome: text(a["p_outcome"]) ?? "failed",
            provider: text(a["p_provider"]),
            messageId: text(a["p_message_id"]),
            reason: text(a["p_reason"]),
          }),
        });
        return;
      }
      if (name === "mark_delivery_from_provider") {
        res.json({
          result: await markDeliveryFromProvider(
            text(a["p_provider"]) ?? "",
            text(a["p_message_id"]) ?? "",
            text(a["p_event"]) ?? "",
          ),
        });
        return;
      }
      res.status(404).json({ error: { code: "PGRST202", message: "No such operation" } });
    } catch (e) {
      if (e instanceof RpcFailure) {
        res.status(409).json({ error: { code: e.code, message: e.message, hint: e.hint } });
        return;
      }
      console.error("notificationServer failed", e);
      res.status(500).json({ error: { code: "500", message: "Failed" } });
    }
  },
);
