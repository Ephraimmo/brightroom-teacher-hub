import { createFileRoute } from "@tanstack/react-router";

import { LibraryPage } from "@/components/library/library-page";

export const Route = createFileRoute("/school/library")({
  head: () => ({ meta: [{ title: "Library | LearnBridge" }] }),
  component: () => <LibraryPage area="school_admin" />,
});
