/**
 * Question paper extraction jobs (tracker P5-06).
 *
 * onPaperExtraction: when start_paper_extraction queues a run, send the
 *   original to Mathpix. Page pictures are read at once; a PDF or Word file
 *   is submitted and collected by pollPaperExtractions.
 * pollPaperExtractions: every 2 minutes, collect documents Mathpix finished.
 *
 * Secrets: `firebase functions:secrets:set MATHPIX_APP_ID` and
 * `MATHPIX_APP_KEY` (from console.mathpix.com). Until both are set, runs fail
 * with "not_configured" and the page says the reader isn't set up.
 *
 * Not tested (developed only).
 */
import { defineSecret } from "firebase-functions/params";
import { onDocumentCreated } from "firebase-functions/v2/firestore";
import { onSchedule } from "firebase-functions/v2/scheduler";

import type { MathpixKeys } from "./rpc/mathpix.js";
import { pollExtractions, runExtraction } from "./rpc/paper-extraction.js";

const MATHPIX_APP_ID = defineSecret("MATHPIX_APP_ID");
const MATHPIX_APP_KEY = defineSecret("MATHPIX_APP_KEY");

function keys(): MathpixKeys | null {
  const appId = MATHPIX_APP_ID.value();
  const appKey = MATHPIX_APP_KEY.value();
  return appId && appKey ? { appId, appKey } : null;
}

export const onPaperExtraction = onDocumentCreated(
  {
    document: "paper_extractions/{id}",
    secrets: [MATHPIX_APP_ID, MATHPIX_APP_KEY],
    // Up to 40 page pictures, read one after another.
    timeoutSeconds: 540,
    memory: "512MiB",
    maxInstances: 5,
  },
  async (event) => {
    await runExtraction(event.params.id, keys());
  },
);

export const pollPaperExtractions = onSchedule(
  {
    schedule: "every 2 minutes",
    timeZone: "Africa/Johannesburg",
    secrets: [MATHPIX_APP_ID, MATHPIX_APP_KEY],
    timeoutSeconds: 300,
    memory: "512MiB",
    retryCount: 0,
  },
  async () => {
    const finished = await pollExtractions(keys());
    if (finished > 0) console.info("paper extractions finished", finished);
  },
);
