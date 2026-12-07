/**
 * Question structure from OCR lines (tracker P5-06). Pure functions: no
 * Firestore, no network.
 *
 * The lines come from Mathpix (PDF lines data or image line data). This turns
 * them into candidate questions: number, level, page, text and marks, with
 * flags wherever the result is uncertain. A teacher checks every candidate
 * against the original, which stays the source of truth.
 *
 * Numbering it recognises (South African papers first):
 *   QUESTION 1 / VRAAG 1      level 1
 *   1.1, 1.1.1, 1.1.1.1       level 2 to 4 (dotted)
 *   1.  1)                    level 1, or level 2 under a QUESTION heading
 *   (a) a)                    one level below the current question
 *   (i) (ii) ... (x)          one level below a lettered part
 * Marks: "(3)" or "(3 marks)" at the end of a line; "[10]" is a question total.
 */

export interface OcrLine {
  /** 1-based page (or page picture) number. */
  page: number;
  text: string;
  /** 0 to 1, or null when the engine gave none. */
  confidence: number | null;
  /** Engine line type: text, math, table, diagram, chart, figure_label, ... */
  kind: string;
  handwritten: boolean;
}

export const EXTRACT_FLAGS = [
  "low_confidence",
  "numbering_gap",
  "no_marks",
  "marks_total",
  "figure",
  "table",
  "handwriting",
  "empty",
] as const;
export type ExtractFlag = (typeof EXTRACT_FLAGS)[number];

export interface Candidate {
  /** 1-based order on the paper. */
  position: number;
  /** "1", "1.2", "1.2(a)", "1.2(a)(ii)"; null for text before the first question. */
  number: string | null;
  /** 0 for instructions before the first question, 1 for a main question. */
  level: number;
  page: number;
  text: string;
  /** Marks printed for this part, e.g. "(3)". */
  marks: number | null;
  /** A question total printed as "[10]". */
  total: number | null;
  confidence: number | null;
  flags: ExtractFlag[];
}

/** Below this a line is "low confidence" and the candidate is flagged. */
export const LOW_CONFIDENCE = 0.85;

const ROMAN = ["i", "ii", "iii", "iv", "v", "vi", "vii", "viii", "ix", "x"];
const FIGURE_KINDS = new Set(["diagram", "chart", "figure", "figure_label", "image"]);

type Scheme = "question" | "dotted" | "plain" | "letter" | "roman";

interface Numbering {
  scheme: Scheme;
  /** The part's own label: "3", "1.2", "b", "iv". */
  label: string;
  rest: string;
}

/** Strip Mathpix Markdown wrappers that don't change the words. */
export function plainLine(text: string): string {
  let t = text.trim();
  t = t.replace(/^\\(?:section|subsection|subsubsection|title)\*?\{([\s\S]*)\}$/, "$1");
  t = t.replace(/^\\item\s*/, "");
  t = t.replace(/^#{1,6}\s+/, "");
  t = t.replace(/^\*\*([\s\S]+?)\*\*/, "$1");
  return t.trim();
}

/** The numbering a line starts with, if any. */
export function numberingOf(line: string): Numbering | null {
  let m = /^(?:QUESTION|Question|VRAAG|Vraag)\s+(\d{1,2})\b[:.]?\s*([\s\S]*)$/.exec(line);
  if (m) return { scheme: "question", label: m[1]!, rest: m[2]! };
  m = /^(\d{1,2}(?:\.\d{1,2}){1,3})\.?(?:\s+([\s\S]*))?$/.exec(line);
  if (m) return { scheme: "dotted", label: m[1]!, rest: m[2] ?? "" };
  m = /^(\d{1,2})[.)](?:\s+([\s\S]*))?$/.exec(line);
  if (m) return { scheme: "plain", label: m[1]!, rest: m[2] ?? "" };
  m = /^\(?(i{1,3}|iv|vi{0,3}|ix|x)\)(?:\s+([\s\S]*))?$/.exec(line);
  if (m) return { scheme: "roman", label: m[1]!, rest: m[2] ?? "" };
  m = /^\(?([a-h])\)(?:\s+([\s\S]*))?$/.exec(line);
  if (m) return { scheme: "letter", label: m[1]!, rest: m[2] ?? "" };
  return null;
}

/** Marks or a total at the end of a line, and the line without them. */
export function marksOf(line: string): {
  text: string;
  marks: number | null;
  total: number | null;
} {
  let text = line;
  let marks: number | null = null;
  let total: number | null = null;
  const t = /\s*\[(\d{1,3})\]\s*$/.exec(text);
  if (t) {
    total = Number(t[1]);
    text = text.slice(0, t.index);
  }
  const m = /\s*\((\d{1,3})(?:\s*marks?)?\)\s*$/i.exec(text);
  if (m) {
    marks = Number(m[1]);
    text = text.slice(0, m.index);
  }
  return { text: text.trimEnd(), marks, total };
}

interface Working extends Candidate {
  scheme: Scheme | null;
  label: string | null;
  parent: Working | null;
  children: Working[];
  hasFigure: boolean;
  hasTable: boolean;
  handwritten: boolean;
  lines: string[];
}

const lower = (a: number | null, b: number | null) =>
  a === null ? b : b === null ? a : Math.min(a, b);

/** The label a sibling after `prev` should have. */
function nextLabel(scheme: Scheme, prev: string | null): string {
  if (scheme === "letter") return prev ? String.fromCharCode(prev.charCodeAt(0) + 1) : "a";
  if (scheme === "roman") return ROMAN[prev ? ROMAN.indexOf(prev) + 1 : 0] ?? "";
  if (scheme === "dotted") {
    if (!prev) return "";
    const parts = prev.split(".");
    parts[parts.length - 1] = String(Number(parts[parts.length - 1]) + 1);
    return parts.join(".");
  }
  return String(prev ? Number(prev) + 1 : 1);
}

/** Candidate questions from the lines, in reading order. */
export function buildCandidates(lines: readonly OcrLine[]): Candidate[] {
  const items: Working[] = [];
  let current: Working | null = null;
  let underQuestionHeading = false;

  const start = (
    level: number,
    number: string | null,
    scheme: Scheme | null,
    label: string | null,
    parent: Working | null,
    page: number,
  ): Working => {
    const w: Working = {
      position: items.length + 1,
      number,
      level,
      page,
      text: "",
      marks: null,
      total: null,
      confidence: null,
      flags: [],
      scheme,
      label,
      parent,
      children: [],
      hasFigure: false,
      hasTable: false,
      handwritten: false,
      lines: [],
    };
    parent?.children.push(w);
    items.push(w);
    return w;
  };

  /** The nearest open item at a level below `level`. */
  const ancestorBelow = (level: number): Working | null => {
    let a = current;
    while (a && a.level >= level) a = a.parent;
    return a && a.level > 0 ? a : null;
  };

  for (const line of lines) {
    const raw = plainLine(line.text);
    if (!raw && !FIGURE_KINDS.has(line.kind) && line.kind !== "table") continue;
    const n = raw ? numberingOf(raw) : null;
    let body = raw;
    if (n) {
      let level: number;
      let number: string;
      let parent: Working | null;
      if (n.scheme === "question") {
        underQuestionHeading = true;
        level = 1;
        number = n.label;
        parent = null;
      } else if (n.scheme === "dotted") {
        level = n.label.split(".").length;
        number = n.label;
        parent = ancestorBelow(level);
      } else if (n.scheme === "plain") {
        const q = underQuestionHeading ? ancestorBelow(2) : null;
        level = q ? 2 : 1;
        number = q ? `${q.number}.${n.label}` : n.label;
        parent = q;
      } else {
        // (i) after (h) is a letter, not a roman numeral.
        const lastLetter = current?.scheme === "letter" ? current.label : null;
        const scheme: Scheme = n.scheme === "roman" && lastLetter === "h" ? "letter" : n.scheme;
        let host: Working | null;
        if (scheme === "roman") {
          // Under the current lettered part; a following (ii) is a sibling of (i).
          host = current?.scheme === "roman" ? current.parent : current;
        } else {
          host = current;
          while (host && (host.scheme === "letter" || host.scheme === "roman")) host = host.parent;
        }
        if (host && host.level === 0) host = null;
        level = (host?.level ?? 0) + 1;
        number = `${host?.number ?? ""}(${n.label})`;
        parent = host ?? null;
        n.scheme = scheme;
      }
      current = start(level, number, n.scheme, n.label, parent, line.page);
      body = n.rest;
    } else if (!current) {
      current = start(0, null, null, null, null, line.page);
    }
    const target: Working = current;
    const { text, marks, total } = marksOf(body);
    if (text) target.lines.push(text);
    if (marks !== null) target.marks = (target.marks ?? 0) + marks;
    if (total !== null) {
      let q: Working | null = target;
      while (q && q.level > 1) q = q.parent;
      (q ?? target).total = total;
    }
    target.confidence = lower(target.confidence, line.confidence);
    if (FIGURE_KINDS.has(line.kind)) target.hasFigure = true;
    if (line.kind === "table") target.hasTable = true;
    if (line.handwritten) target.handwritten = true;
  }

  const anyMarks = items.some((i) => i.marks !== null);
  const leafMarks = (w: Working): number =>
    w.children.length === 0 ? (w.marks ?? 0) : w.children.reduce((s, c) => s + leafMarks(c), 0);

  // Numbering gaps: each sibling group should count on from the one before.
  const groups = new Map<Working | null, Working[]>();
  for (const w of items) {
    if (w.level === 0) continue;
    const key = w.parent;
    groups.set(key, [...(groups.get(key) ?? []), w]);
  }
  for (const siblings of groups.values()) {
    siblings.forEach((w, i) => {
      const prev = i > 0 ? siblings[i - 1]! : null;
      if (!w.scheme || !w.label) return;
      if (prev && prev.scheme !== w.scheme) return;
      if (!prev && (w.scheme === "dotted" || w.level > 1)) {
        // First child: 1.1, (a), (i). Dotted children must sit under their parent's number.
        const first =
          w.scheme === "dotted"
            ? w.parent
              ? `${w.parent.number}.1`
              : null
            : nextLabel(w.scheme, null);
        if (first && w.label !== first && w.number !== first) w.flags.push("numbering_gap");
        return;
      }
      const expected = nextLabel(w.scheme, prev?.label ?? null);
      if (expected && w.label !== expected) w.flags.push("numbering_gap");
    });
  }

  for (const w of items) {
    w.text = w.lines.join("\n").trim();
    if (w.confidence !== null && w.confidence < LOW_CONFIDENCE) w.flags.push("low_confidence");
    if (anyMarks && w.level > 0 && w.children.length === 0 && w.marks === null) {
      w.flags.push("no_marks");
    }
    if (w.total !== null && w.children.length > 0) {
      const sum = leafMarks(w);
      if (sum > 0 && sum !== w.total) w.flags.push("marks_total");
    }
    if (w.hasFigure) w.flags.push("figure");
    if (w.hasTable) w.flags.push("table");
    if (w.handwritten) w.flags.push("handwriting");
    if (!w.text && w.children.length === 0 && !w.hasFigure && !w.hasTable) w.flags.push("empty");
  }

  return items.map((w) => ({
    position: w.position,
    number: w.number,
    level: w.level,
    page: w.page,
    text: w.text,
    marks: w.marks,
    total: w.total,
    confidence: w.confidence,
    flags: w.flags,
  }));
}
