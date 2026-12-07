import { useMutation, useQuery } from "@tanstack/react-query";
import { CheckCircle2, XCircle } from "lucide-react";

import { AppShell } from "@/components/app-shell/app-shell";
import { SectionHeader } from "@/components/design/page-header";
import { LoadingState } from "@/components/design/states";
import { StatusPill } from "@/components/design/status-pill";
import { Button } from "@/components/ui/button";
import { videoConfigured } from "@/domain/video";
import { runVideoSetupCheck, videoError } from "@/lib/video";

const SECRETS = [
  { key: "hasUrl", name: "LIVEKIT_URL", note: "The wss:// address of your LiveKit project" },
  { key: "hasKey", name: "LIVEKIT_API_KEY", note: "From LiveKit Cloud, project settings, Keys" },
  { key: "hasSecret", name: "LIVEKIT_API_SECRET", note: "Shown once when the key is created" },
] as const;

/** Admin → Live video: is LiveKit set up, and does it work (P6-01). */
export function VideoSetupPage() {
  const status = useQuery({
    queryKey: ["video-setup"],
    retry: false,
    queryFn: () => runVideoSetupCheck(false),
  });
  const test = useMutation({
    mutationFn: () => runVideoSetupCheck(true),
    onSuccess: () => void status.refetch(),
  });
  const current = test.data ?? status.data;
  const ready = current ? videoConfigured(current) : false;

  return (
    <AppShell
      role="platform_admin"
      eyebrow="PLATFORM ADMINISTRATION"
      title="Live video"
      description="Live lessons run on LiveKit Cloud. Check the keys are in place and that a test room can be created."
    >
      <section className="workspace-panel" aria-labelledby="video-secrets-title">
        <SectionHeader
          eyebrow="PROVIDER"
          title={<span id="video-secrets-title">LiveKit Cloud</span>}
        />
        {status.isLoading ? (
          <LoadingState label="Checking the keys…" rows={3} />
        ) : status.isError || !current ? (
          <p className="form-message form-message--error" role="alert">
            {videoError(status.error)}
          </p>
        ) : (
          <>
            {current.provider === "demo" ? (
              <p className="form-hint">
                Demo mode uses a simulated provider; nothing here contacts LiveKit.
              </p>
            ) : null}
            <ul className="calendar-list" aria-label="Secrets">
              {SECRETS.map((s) => (
                <li key={s.name}>
                  <div>
                    <strong>{s.name}</strong>
                    <small>{s.note}</small>
                  </div>
                  <StatusPill tone={current[s.key] ? "success" : "danger"}>
                    {current[s.key] ? "Set" : "Missing"}
                  </StatusPill>
                </li>
              ))}
            </ul>
            {!ready ? (
              <p className="form-hint">
                Add the missing values in Lovable under Project settings, Secrets. They stay on the
                server and are never shown here.
              </p>
            ) : null}
            <div className="timetable-form-actions">
              <Button
                type="button"
                disabled={!ready || test.isPending}
                onClick={() => test.mutate()}
              >
                {test.isPending ? "Testing…" : "Run a test room"}
              </Button>
            </div>
            {test.error ? (
              <p className="form-message form-message--error" role="alert">
                {videoError(test.error)}
              </p>
            ) : null}
            {current.roomTest ? (
              <p
                className={`form-message ${current.roomTest.ok ? "form-message--success" : "form-message--error"}`}
                role="status"
              >
                {current.roomTest.ok ? (
                  <CheckCircle2 aria-hidden="true" />
                ) : (
                  <XCircle aria-hidden="true" />
                )}{" "}
                {current.roomTest.message}
              </p>
            ) : null}
          </>
        )}
      </section>
    </AppShell>
  );
}
