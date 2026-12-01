import { FileText, ShieldAlert } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { fileTypeLabel, formatBytes } from "@/domain/files";
import type { ResourceFile } from "@/lib/resources";
import { learningFileLink } from "@/lib/files";

/**
 * Opens an attached file (P5-02) through a link that lasts 5 minutes. The
 * link is only made when asked for, and only for people allowed to see it.
 */
export function FileButton({ file }: { file: ResourceFile }) {
  const [state, setState] = useState<"idle" | "opening" | "failed">("idle");

  if (file.blocked) {
    return (
      <span className="resource-meta file-blocked">
        <ShieldAlert aria-hidden="true" className="inline-icon" /> File blocked by a safety scan
      </span>
    );
  }

  async function open() {
    setState("opening");
    // Open the tab now (browsers block pop-ups opened after waiting), then point it at the file.
    const tab = window.open("", "_blank");
    try {
      const url = await learningFileLink(file.path);
      if (tab) {
        tab.opener = null;
        tab.location.href = url;
      } else window.location.assign(url);
      setState("idle");
    } catch {
      tab?.close();
      setState("failed");
    }
  }

  return (
    <span className="file-button">
      <Button
        size="sm"
        variant="outline"
        onClick={() => void open()}
        disabled={state === "opening"}
      >
        <FileText aria-hidden="true" />
        {state === "opening" ? "Opening…" : "Open file"}
        <span className="sr-only"> {file.name}</span>
      </Button>
      <span className="resource-meta">
        {fileTypeLabel(file.type)}, {formatBytes(file.size)}
      </span>
      {state === "failed" ? (
        <span className="resource-meta" role="alert">
          The file couldn't be opened. Try again.
        </span>
      ) : null}
    </span>
  );
}
