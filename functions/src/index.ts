/**
 * LearnBridge Cloud Functions (docs/plan/13-firebase-migration.md).
 *
 * `rpc` replaces the Postgres security-definer functions in db/pending/*.sql:
 * the browser calls rpc({ name, args }) and the handler with that name runs
 * with the Admin SDK after its own permission checks.
 */
import { initializeApp } from "firebase-admin/app";
import { setGlobalOptions } from "firebase-functions/v2";
import { HttpsError, onCall } from "firebase-functions/v2/https";

import { HANDLERS } from "./rpc/registry.js";
import { RpcFailure } from "./rpc/fail.js";

initializeApp();
// Johannesburg, next to the Firestore database (POPIA).
setGlobalOptions({ region: "africa-south1", maxInstances: 20 });

export const rpc = onCall({ enforceAppCheck: false }, async (request) => {
  const { name, args } = (request.data ?? {}) as { name?: unknown; args?: unknown };
  const handler = typeof name === "string" ? HANDLERS[name] : undefined;
  if (!handler) {
    throw new HttpsError("not-found", "No such operation", { code: "PGRST202" });
  }
  try {
    return await handler({
      uid: request.auth?.uid ?? null,
      token: request.auth?.token ?? null,
      args: (args && typeof args === "object" ? args : {}) as Record<string, unknown>,
    });
  } catch (e) {
    if (e instanceof RpcFailure) {
      throw new HttpsError(e.status, e.message, { code: e.code, hint: e.hint });
    }
    throw e;
  }
});

// F8: billing operations only the server may call (PayFast notices, daily job).
export { billingDay, billingServer } from "./billing-functions.js";

// F3: notification triggers (were database triggers) and the delivery endpoint for the app server.
export {
  notificationServer,
  onChildLinked,
  onClassPlacement,
  onGuardianRecord,
  onInvitation,
  onRoleGranted,
} from "./notification-functions.js";

// F5: LiveKit webhook endpoint for the app server, and the daily recording retention job.
export { liveServer, purgeRecordings } from "./live-functions.js";

// P9-09: parents' weekly academic summary (Sunday) and daily alerts.
export { academicAlerts, weeklySummaries } from "./summary-functions.js";

// F7: records time-up hand-ins for exam attempts nobody handed in.
export { closeOverdueExams } from "./exam-functions.js";

// P5-06: question paper OCR (Mathpix): start a run, collect finished documents.
export { onPaperExtraction, pollPaperExtractions } from "./extraction-functions.js";
