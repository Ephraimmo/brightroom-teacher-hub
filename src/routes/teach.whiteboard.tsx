import { createFileRoute } from "@tanstack/react-router";

import { WhiteboardsPage } from "@/components/whiteboard/whiteboard-page";

export const Route = createFileRoute("/teach/whiteboard")({
  validateSearch: (search: Record<string, unknown>): { board?: string } =>
    typeof search["board"] === "string" ? { board: search["board"] } : {},
  head: () => ({ meta: [{ title: "Whiteboard | LearnBridge" }] }),
  component: Page,
});

function Page() {
  const { board } = Route.useSearch();
  return <WhiteboardsPage boardId={board ?? null} />;
}
