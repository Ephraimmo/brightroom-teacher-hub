import { Eye, ShieldAlert } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { viewerKind } from "@/domain/document-viewer";
import { fileTypeLabel, formatBytes } from "@/domain/files";
import type { ResourceFile } from "@/lib/resources";

import { DocumentViewer } from "./document-viewer";

/**
 * Opens an attached file (P5-02) in the in-browser viewer (P5-03). The link
 * is only made when asked for, and only for people allowed to see it.
 */
export function FileButton({ file, title }: { file: ResourceFile; title?: string }) {
  const [open, setOpen] = useState(false);

  if (file.blocked) {
    return (
      <span className="resource-meta file-blocked">
        <ShieldAlert aria-hidden="true" className="inline-icon" /> File blocked by a safety scan
      </span>
    );
  }

  return (
    <span className="file-button">
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        <Eye aria-hidden="true" />
        {viewerKind(file.type) === "download" ? "Open file" : "View file"}
        <span className="sr-only"> {file.name}</span>
      </Button>
      <span className="resource-meta">
        {fileTypeLabel(file.type)}, {formatBytes(file.size)}
      </span>
      {open ? (
        <DocumentViewer file={file} title={title ?? file.name} open={open} onOpenChange={setOpen} />
      ) : null}
    </span>
  );
}
