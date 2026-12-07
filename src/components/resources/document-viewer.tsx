import { ChevronLeft, ChevronRight, Download, Maximize2, ZoomIn, ZoomOut } from "lucide-react";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import { ErrorState, LoadingState } from "@/components/design/states";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { clampPage, nextZoom, viewerKind, ZOOM_MAX, ZOOM_MIN } from "@/domain/document-viewer";
import { PAGE_UNITS } from "@/domain/drawing";
import { fileTypeLabel, formatBytes } from "@/domain/files";
import { learningFileLink } from "@/lib/files";
import type { ResourceFile } from "@/lib/resources";

/** Don't fetch a new link more often than this after a page fails to load. */
const RELINK_EVERY_MS = 60_000;

/**
 * Views an attached file in the browser (P5-03). The link comes from the
 * server only if the person may see the file (the storage policy from P5-02),
 * and lasts 5 minutes. PDFs render page by page with pdf.js, fetching only
 * the parts needed, so large papers open quickly on phones too.
 */
export function DocumentViewer({
  file,
  title,
  open,
  onOpenChange,
}: {
  file: ResourceFile;
  title: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="document-viewer">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {file.name} · {fileTypeLabel(file.type)}, {formatBytes(file.size)}
          </DialogDescription>
        </DialogHeader>
        {open ? <DocumentPane key={file.path} file={file} title={title} /> : null}
      </DialogContent>
    </Dialog>
  );
}

/** Something drawn over the page being shown (P5-07). `height` is in page units. */
export type PageOverlay = (page: { page: number; height: number }) => ReactNode;

/** The viewer itself, for use inside a page (P5-05) or the dialog above. */
export function DocumentPane({
  file,
  title,
  overlay,
}: {
  file: ResourceFile;
  title: string;
  overlay?: PageOverlay | undefined;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [page, setPage] = useState(1);
  const [downloadFailed, setDownloadFailed] = useState(false);
  const relinkedAt = useRef(0);
  const kind = viewerKind(file.type);

  const load = useCallback(() => {
    setFailed(false);
    setUrl(null);
    learningFileLink(file.path)
      .then(setUrl)
      .catch(() => setFailed(true));
  }, [file.path]);

  useEffect(() => {
    load();
  }, [load]);

  /** The link may have expired mid-read: get a new one, keeping the page. */
  const relink = useCallback(() => {
    if (Date.now() - relinkedAt.current < RELINK_EVERY_MS) return false;
    relinkedAt.current = Date.now();
    load();
    return true;
  }, [load]);

  async function download() {
    setDownloadFailed(false);
    try {
      const link = document.createElement("a");
      link.href = await learningFileLink(file.path, file.name);
      link.download = file.name;
      link.rel = "noopener noreferrer";
      document.body.append(link);
      link.click();
      link.remove();
    } catch {
      setDownloadFailed(true);
    }
  }

  if (file.blocked) {
    return <p className="people-note file-blocked">This file was blocked by a safety scan.</p>;
  }

  return (
    <div className="document-pane">
      {failed ? (
        <ErrorState
          title="This file couldn't be opened"
          description="You may not have access to it any more, or the connection dropped."
          onRetry={load}
        />
      ) : !url ? (
        <LoadingState label="Opening the file…" rows={3} />
      ) : kind === "pdf" ? (
        <PdfView
          url={url}
          page={page}
          setPage={setPage}
          relink={relink}
          onRetry={load}
          overlay={overlay}
        />
      ) : kind === "image" ? (
        <ImageView url={url} alt={title} overlay={overlay} />
      ) : (
        <p className="document-download">
          {fileTypeLabel(file.type)} files can't be shown in the browser. Download it to open it on
          your device.
        </p>
      )}
      <div className="document-footer">
        <Button size="sm" variant="outline" onClick={() => void download()}>
          <Download aria-hidden="true" />
          Download original
        </Button>
        {downloadFailed ? (
          <span className="resource-meta" role="alert">
            The download didn't start. Try again.
          </span>
        ) : null}
      </div>
    </div>
  );
}

function ZoomControls({
  zoom,
  setZoom,
  onFit,
}: {
  zoom: number;
  setZoom: (z: number) => void;
  onFit: () => void;
}) {
  return (
    <div className="document-zoom" role="group" aria-label="Zoom">
      <Button
        size="sm"
        variant="ghost"
        onClick={() => setZoom(nextZoom(zoom, -1))}
        disabled={zoom <= ZOOM_MIN}
        aria-label="Zoom out"
      >
        <ZoomOut aria-hidden="true" />
      </Button>
      <span className="resource-meta" aria-live="polite">
        {Math.round(zoom * 100)}%
      </span>
      <Button
        size="sm"
        variant="ghost"
        onClick={() => setZoom(nextZoom(zoom, 1))}
        disabled={zoom >= ZOOM_MAX}
        aria-label="Zoom in"
      >
        <ZoomIn aria-hidden="true" />
      </Button>
      <Button size="sm" variant="ghost" onClick={onFit} aria-label="Fit to width">
        <Maximize2 aria-hidden="true" />
      </Button>
    </div>
  );
}

function ImageView({
  url,
  alt,
  overlay,
}: {
  url: string;
  alt: string;
  overlay?: PageOverlay | undefined;
}) {
  const [zoom, setZoom] = useState(1);
  const [height, setHeight] = useState(0);
  return (
    <>
      <div className="document-toolbar">
        <ZoomControls zoom={zoom} setZoom={setZoom} onFit={() => setZoom(1)} />
      </div>
      <div className="document-stage">
        <div className="document-page" style={{ width: `${zoom * 100}%` }}>
          <img
            src={url}
            alt={alt}
            onLoad={(e) => {
              const img = e.currentTarget;
              setHeight((img.naturalHeight / (img.naturalWidth || 1)) * PAGE_UNITS);
            }}
          />
          {overlay && height ? overlay({ page: 1, height }) : null}
        </div>
      </div>
    </>
  );
}

/** The legacy build also runs on the older phone browsers many families use. */
async function loadPdfJs() {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const worker = await import("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url");
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  return pdfjs;
}

function PdfView({
  url,
  page,
  setPage,
  relink,
  onRetry,
  overlay,
}: {
  url: string;
  page: number;
  setPage: (page: number) => void;
  relink: () => boolean;
  onRetry: () => void;
  overlay?: PageOverlay | undefined;
}) {
  // The shape of the page on screen, once drawn.
  const [drawn, setDrawn] = useState<{ page: number; height: number } | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [stage, setStage] = useState<HTMLDivElement | null>(null);
  const [stageWidth, setStageWidth] = useState(0);
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [zoom, setZoom] = useState(1);
  const [fitWidth, setFitWidth] = useState(true);
  const [error, setError] = useState(false);
  const [rendering, setRendering] = useState(false);

  // Load the document: pdf.js asks for byte ranges, so only the pages shown are fetched.
  useEffect(() => {
    let cancelled = false;
    let destroy: (() => Promise<void>) | null = null;
    setError(false);
    setDoc(null);
    (async () => {
      try {
        const pdfjs = await loadPdfJs();
        if (cancelled) return;
        const task = pdfjs.getDocument({
          url,
          disableAutoFetch: true,
          rangeChunkSize: 256 * 1024,
        });
        destroy = () => task.destroy();
        const loaded = await task.promise;
        if (!cancelled) setDoc(loaded);
      } catch {
        if (!cancelled) setError(true);
      }
    })();
    return () => {
      cancelled = true;
      void destroy?.();
    };
  }, [url]);

  // Follow the viewer's width (rotating a phone, resizing the window).
  useEffect(() => {
    if (!stage) return;
    setStageWidth(stage.clientWidth);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => setStageWidth(stage.clientWidth));
    observer.observe(stage);
    return () => observer.disconnect();
  }, [stage]);

  // Draw the current page at the chosen zoom (or the stage's width).
  useEffect(() => {
    if (!doc || !stageWidth) return;
    let task: RenderTask | null = null;
    let cancelled = false;
    setRendering(true);
    (async () => {
      try {
        const current = await doc.getPage(clampPage(page, doc.numPages));
        const base = current.getViewport({ scale: 1 });
        const scale = fitWidth ? Math.max((stageWidth - 24) / base.width, 0.25) : zoom;
        const ratio = window.devicePixelRatio || 1;
        const viewport = current.getViewport({ scale: scale * ratio });
        const canvas = canvasRef.current;
        if (!canvas || cancelled) return;
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        canvas.style.width = `${Math.floor(viewport.width / ratio)}px`;
        canvas.style.height = `${Math.floor(viewport.height / ratio)}px`;
        setDrawn({
          page: clampPage(page, doc.numPages),
          height: (base.height / base.width) * PAGE_UNITS,
        });
        task = current.render({ canvas, viewport });
        await task.promise;
      } catch (e) {
        // A cancelled render (page turned quickly) isn't a failure.
        if (cancelled || (e as Error | null)?.name === "RenderingCancelledException") return;
        if (!relink()) setError(true);
      } finally {
        if (!cancelled) setRendering(false);
      }
    })();
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [doc, page, zoom, fitWidth, stageWidth, relink]);

  if (error) {
    return (
      <ErrorState
        title="This PDF couldn't be shown"
        description="The file may be damaged, or the connection dropped. Try again, or download it."
        onRetry={onRetry}
      />
    );
  }
  if (!doc) return <LoadingState label="Loading the PDF…" rows={4} />;

  const go = (to: number) => setPage(clampPage(to, doc.numPages));

  return (
    <>
      <div className="document-toolbar">
        <div className="document-pages" role="group" aria-label="Pages">
          <Button
            size="sm"
            variant="ghost"
            onClick={() => go(page - 1)}
            disabled={page <= 1}
            aria-label="Previous page"
          >
            <ChevronLeft aria-hidden="true" />
          </Button>
          <label className="resource-meta document-page-input">
            Page{" "}
            <input
              type="number"
              min={1}
              max={doc.numPages}
              value={page}
              onChange={(e) => go(Number(e.currentTarget.value) || 1)}
            />{" "}
            of {doc.numPages}
          </label>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => go(page + 1)}
            disabled={page >= doc.numPages}
            aria-label="Next page"
          >
            <ChevronRight aria-hidden="true" />
          </Button>
        </div>
        <ZoomControls
          zoom={zoom}
          setZoom={(z) => {
            setFitWidth(false);
            setZoom(z);
          }}
          onFit={() => setFitWidth(true)}
        />
      </div>
      <div
        className="document-stage"
        ref={setStage}
        aria-busy={rendering}
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === "ArrowRight") go(page + 1);
          if (e.key === "ArrowLeft") go(page - 1);
        }}
      >
        <div className="document-page">
          <canvas ref={canvasRef} aria-label={`Page ${page} of ${doc.numPages}`} role="img" />
          {overlay && drawn?.page === page ? overlay(drawn) : null}
        </div>
      </div>
    </>
  );
}
