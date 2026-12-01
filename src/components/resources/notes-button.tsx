import { useQuery } from "@tanstack/react-query";
import { NotebookText } from "lucide-react";
import { useState } from "react";

import { ErrorState, LoadingState } from "@/components/design/states";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { publishErrorMessage } from "@/domain/publishing";
import { getResourceNotes } from "@/lib/publishing";

/** Read a teacher's notes on a resource (P5-04). Plain text; line breaks are kept. */
export function NotesButton({ resourceId, title }: { resourceId: string; title: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        <NotebookText aria-hidden="true" />
        Read notes<span className="sr-only"> for {title}</span>
      </Button>
      {open ? (
        <NotesDialog resourceId={resourceId} title={title} onClose={() => setOpen(false)} />
      ) : null}
    </>
  );
}

function NotesDialog({
  resourceId,
  title,
  onClose,
}: {
  resourceId: string;
  title: string;
  onClose: () => void;
}) {
  const notes = useQuery({
    queryKey: ["resource-notes", resourceId],
    queryFn: () => getResourceNotes(resourceId),
    retry: false,
  });
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="notes-dialog">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>Teacher's notes</DialogDescription>
        </DialogHeader>
        {notes.isLoading ? (
          <LoadingState label="Loading the notes…" rows={3} />
        ) : notes.isError ? (
          <ErrorState
            title="The notes didn't load"
            description={publishErrorMessage(notes.error)}
            onRetry={() => void notes.refetch()}
          />
        ) : (
          <div className="notes-text">{notes.data || "There are no notes here any more."}</div>
        )}
      </DialogContent>
    </Dialog>
  );
}
