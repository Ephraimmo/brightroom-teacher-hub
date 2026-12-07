/**
 * Mathpix OCR (tracker P5-06), the engine the owner chose for reading
 * question papers. https://docs.mathpix.com/
 *
 *   PDF and Word: POST v3/pdf with a short-lived signed link, poll
 *   GET v3/pdf/{id} until "completed", download {id}.lines.json, then
 *   DELETE v3/pdf/{id} so Mathpix doesn't keep the paper.
 *   Page pictures: POST v3/text per picture with include_line_data, sent with
 *   metadata.improve_mathpix = false so Mathpix stores nothing.
 *
 * Keys: MATHPIX_APP_ID and MATHPIX_APP_KEY (Functions secrets). Server only.
 * Not tested against Mathpix (developed only).
 */
import type { OcrLine } from "./paper-structure.js";

const API = "https://api.mathpix.com/v3";

export interface MathpixKeys {
  appId: string;
  appKey: string;
}

export class MathpixError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** Text output: dollar signs for maths, lists kept as plain numbered lines. */
const TEXT_OPTIONS = {
  math_inline_delimiters: ["$", "$"],
  math_display_delimiters: ["$$", "$$"],
  rm_spaces: true,
};

type Json = Record<string, unknown>;

async function call(keys: MathpixKeys, path: string, init: RequestInit = {}): Promise<Json> {
  let res: Response;
  try {
    res = await fetch(`${API}${path}`, {
      ...init,
      headers: {
        app_id: keys.appId,
        app_key: keys.appKey,
        ...(init.body ? { "Content-Type": "application/json" } : {}),
      },
      signal: AbortSignal.timeout(60_000),
    });
  } catch {
    throw new MathpixError("network", "Mathpix couldn't be reached");
  }
  const body = (await res.json().catch(() => ({}))) as Json;
  const info = (body["error_info"] ?? {}) as Json;
  if (!res.ok || body["error"]) {
    const code = String(
      info["id"] ?? (res.status === 429 ? "http_max_requests" : `http_${res.status}`),
    );
    throw new MathpixError(code, String(body["error"] ?? info["message"] ?? res.statusText));
  }
  return body;
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** Start reading a PDF or Word document. Returns Mathpix's pdf_id. */
export async function submitDocument(keys: MathpixKeys, url: string): Promise<string> {
  const body = await call(keys, "/pdf", {
    method: "POST",
    body: JSON.stringify({
      url,
      ...TEXT_OPTIONS,
      disable_itemize: true,
      include_page_info: false,
    }),
  });
  const id = body["pdf_id"];
  if (typeof id !== "string" || !id) throw new MathpixError("no_pdf_id", "No pdf_id returned");
  return id;
}

export type DocumentState =
  | { state: "working" }
  | { state: "completed"; pages: number | null }
  | { state: "error"; message: string };

export async function documentStatus(keys: MathpixKeys, pdfId: string): Promise<DocumentState> {
  const body = await call(keys, `/pdf/${encodeURIComponent(pdfId)}`);
  const status = String(body["status"] ?? "");
  if (status === "completed") return { state: "completed", pages: num(body["num_pages"]) };
  if (status === "error") {
    return { state: "error", message: String(body["error"] ?? "Mathpix couldn't read the file") };
  }
  return { state: "working" };
}

/** The document's lines in reading order, page by page. */
export async function documentLines(keys: MathpixKeys, pdfId: string): Promise<OcrLine[]> {
  const body = await call(keys, `/pdf/${encodeURIComponent(pdfId)}.lines.json`);
  const pages = Array.isArray(body["pages"]) ? (body["pages"] as Json[]) : [];
  const out: OcrLine[] = [];
  for (const p of pages) {
    const page = num(p["page"]) ?? out.length + 1;
    for (const l of Array.isArray(p["lines"]) ? (p["lines"] as Json[]) : []) {
      const kind = String(l["type"] ?? "text");
      // Page numbers, running headers and footers aren't part of the paper's content.
      if (l["conversion_output"] === false || kind === "page_info") continue;
      out.push({
        page,
        text: String(l["text"] || l["text_display"] || ""),
        confidence: num(l["confidence"]),
        kind,
        handwritten: l["is_handwritten"] === true,
      });
    }
  }
  return out;
}

/** Ask Mathpix to remove its copy of the document and outputs. Best effort. */
export async function deleteDocument(keys: MathpixKeys, pdfId: string): Promise<void> {
  try {
    await call(keys, `/pdf/${encodeURIComponent(pdfId)}`, { method: "DELETE" });
  } catch {
    // Mathpix removes it after its retention period anyway (up to 90 days).
  }
}

/** Read one page picture (Mathpix fetches it from the signed link, at most 10 MB). */
export async function readPicture(
  keys: MathpixKeys,
  url: string,
  page: number,
): Promise<OcrLine[]> {
  const body = await call(keys, "/text", {
    method: "POST",
    body: JSON.stringify({
      src: url,
      formats: ["text"],
      include_line_data: true,
      ...TEXT_OPTIONS,
      metadata: { improve_mathpix: false },
    }),
  });
  const lines = Array.isArray(body["line_data"]) ? (body["line_data"] as Json[]) : [];
  if (lines.length === 0) {
    // No line data: fall back to the whole text with the overall confidence.
    const text = String(body["text"] ?? "");
    return text
      .split("\n")
      .filter((t) => t.trim())
      .map((t) => ({
        page,
        text: t,
        confidence: num(body["confidence"]),
        kind: "text",
        handwritten: false,
      }));
  }
  return lines
    .filter((l) => l["included"] !== false && l["type"] !== "page_info")
    .map((l) => ({
      page,
      text: String(l["text"] ?? ""),
      confidence: num(l["confidence"]),
      kind: String(l["type"] ?? "text"),
      handwritten: l["is_handwritten"] === true,
    }));
}
