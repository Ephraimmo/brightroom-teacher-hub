/**
 * The in-browser document viewer (tracker P5-03): which files it can show and
 * its page and zoom rules.
 */

export type ViewerKind = "pdf" | "image" | "download";

/** PDFs and pictures are shown in the browser; Office files are downloaded. */
export function viewerKind(type: string): ViewerKind {
  if (type === "application/pdf") return "pdf";
  if (type.startsWith("image/")) return "image";
  return "download";
}

export const ZOOM_MIN = 0.5;
export const ZOOM_MAX = 3;
const ZOOM_STEPS = [0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3];

/** The next zoom step up (+1) or down (-1) from the current zoom. */
export function nextZoom(current: number, direction: 1 | -1): number {
  if (direction === 1) return ZOOM_STEPS.find((z) => z > current + 0.001) ?? ZOOM_MAX;
  return [...ZOOM_STEPS].reverse().find((z) => z < current - 0.001) ?? ZOOM_MIN;
}

/** A page number kept between 1 and the last page. */
export function clampPage(page: number, pages: number): number {
  if (!Number.isFinite(page)) return 1;
  return Math.min(Math.max(Math.round(page), 1), Math.max(pages, 1));
}
