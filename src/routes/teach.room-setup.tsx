import { createFileRoute } from "@tanstack/react-router";

import { RoomSetupPage } from "@/components/live/room-setup-page";

export const Route = createFileRoute("/teach/room-setup")({
  head: () => ({ meta: [{ title: "Room setup | LearnBridge" }] }),
  component: RoomSetupPage,
});
