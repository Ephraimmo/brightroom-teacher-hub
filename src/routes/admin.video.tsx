import { createFileRoute } from "@tanstack/react-router";

import { VideoSetupPage } from "@/components/video/video-setup-page";

export const Route = createFileRoute("/admin/video")({
  head: () => ({ meta: [{ title: "Live video | LearnBridge" }] }),
  component: VideoSetupPage,
});
