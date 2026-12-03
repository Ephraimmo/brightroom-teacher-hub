import { useEffect } from "react";

/**
 * Registers public/sw.js (P10-07) in production builds, so a learner's Offline
 * page opens without internet. It caches only static files and that page.
 */
export function ServiceWorkerRegistration() {
  useEffect(() => {
    if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {
      // Offline reading just won't be available; everything else still works.
    });
  }, []);
  return null;
}
