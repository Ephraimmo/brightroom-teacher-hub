import { createFileRoute } from "@tanstack/react-router";

/**
 * Health check for uptime monitoring (P10-13). Public, and shows nothing private.
 *
 * GET /api/health          the app server is up (200).
 * GET /api/health?deep=1   also calls the back end's public "grade_levels" operation, which
 *                          proves the Cloud Function and the database answer (200, or 503).
 */
export const Route = createFileRoute("/api/health")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const headers = { "cache-control": "no-store" };
        const deep = new URL(request.url).searchParams.get("deep") === "1";
        if (!deep) return Response.json({ status: "ok" }, { headers });

        const project =
          (import.meta.env["VITE_FIREBASE_PROJECT_ID"] as string | undefined) ??
          process.env["VITE_FIREBASE_PROJECT_ID"];
        if (!project)
          return Response.json(
            { status: "down", backend: "not configured" },
            { status: 503, headers },
          );
        const started = Date.now();
        try {
          const res = await fetch(`https://africa-south1-${project}.cloudfunctions.net/rpc`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ data: { name: "grade_levels", args: {} } }),
            signal: AbortSignal.timeout(8000),
          });
          const ms = Date.now() - started;
          if (!res.ok)
            return Response.json(
              { status: "down", backend: `http ${res.status}`, ms },
              { status: 503, headers },
            );
          return Response.json({ status: "ok", backend: "ok", ms }, { headers });
        } catch {
          return Response.json({ status: "down", backend: "no answer" }, { status: 503, headers });
        }
      },
    },
  },
});
