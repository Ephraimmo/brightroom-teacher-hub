import { createFileRoute } from "@tanstack/react-router";

import { LearnHome } from "@/components/learn/learn-home";

export const Route = createFileRoute("/learn/")({
  head: () => ({ meta: [{ title: "My learning | LearnBridge" }] }),
  component: LearnHome,
});
