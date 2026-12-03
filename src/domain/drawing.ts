/**
 * The drawing model shared by paper annotations (P5-07) and the whiteboard
 * (P5-08, P5-09). Coordinates are in page units: the page is PAGE_UNITS wide
 * and as tall as its shape needs, so drawings stay in place at any zoom.
 */

export const PAGE_UNITS = 1000;
/** A whiteboard page is 16:10. */
export const BOARD_HEIGHT = 625;
export const MAX_ITEMS = 2000;

export type Tool =
  "select" | "pen" | "highlighter" | "text" | "line" | "arrow" | "rect" | "ellipse" | "eraser";

export const TOOL_LABELS: Record<Tool, string> = {
  select: "Scroll",
  pen: "Pen",
  highlighter: "Highlighter",
  text: "Text",
  line: "Line",
  arrow: "Arrow",
  rect: "Rectangle",
  ellipse: "Ellipse",
  eraser: "Eraser",
};

export const COLORS = [
  { value: "#111827", label: "Black" },
  { value: "#1d4ed8", label: "Blue" },
  { value: "#b91c1c", label: "Red" },
  { value: "#15803d", label: "Green" },
  { value: "#d97706", label: "Orange" },
  { value: "#7e22ce", label: "Purple" },
] as const;

export const HIGHLIGHT_COLORS = [
  { value: "#fde047", label: "Yellow" },
  { value: "#86efac", label: "Green" },
  { value: "#f9a8d4", label: "Pink" },
  { value: "#93c5fd", label: "Blue" },
] as const;

export const SIZES = [
  { value: 2, label: "Fine" },
  { value: 4, label: "Medium" },
  { value: 8, label: "Thick" },
] as const;

/** x, y in page units; pressure 0 to 1 (0.5 when the device has none). */
export type Point = [number, number, number];

export type DrawItem =
  | { id: string; type: "pen" | "highlighter"; color: string; size: number; points: Point[] }
  | { id: string; type: "text"; color: string; size: number; x: number; y: number; text: string }
  | {
      id: string;
      type: "line" | "arrow" | "rect" | "ellipse";
      color: string;
      size: number;
      x1: number;
      y1: number;
      x2: number;
      y2: number;
    };

export const newItemId = () =>
  `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

export const textSize = (size: number) => 14 + size * 3;

const round = (n: number) => Math.round(n * 10) / 10;
export const roundPoint = (x: number, y: number, pressure: number): Point => [
  round(x),
  round(y),
  Math.round(pressure * 100) / 100,
];

// ---------------------------------------------------------------------------
// Rendering a freehand stroke

/**
 * A filled outline for a pen stroke whose width follows pressure: left side
 * forwards, right side backwards. Returns an SVG path.
 */
export function strokePath(points: readonly Point[], size: number): string {
  if (points.length === 0) return "";
  const half = (p: number) => (size * (0.4 + p * 1.2)) / 2;
  if (points.length === 1) {
    const [x, y, p] = points[0]!;
    const r = round(half(p));
    return `M ${x - r} ${y} a ${r} ${r} 0 1 0 ${r * 2} 0 a ${r} ${r} 0 1 0 ${-r * 2} 0`;
  }
  const left: string[] = [];
  const right: string[] = [];
  points.forEach(([x, y, p], i) => {
    const [px, py] = points[Math.max(i - 1, 0)]!;
    const [nx, ny] = points[Math.min(i + 1, points.length - 1)]!;
    const dx = nx - px;
    const dy = ny - py;
    const length = Math.hypot(dx, dy) || 1;
    const w = half(p);
    const ox = (-dy / length) * w;
    const oy = (dx / length) * w;
    left.push(`${round(x + ox)} ${round(y + oy)}`);
    right.push(`${round(x - ox)} ${round(y - oy)}`);
  });
  return `M ${left.join(" L ")} L ${right.reverse().join(" L ")} Z`;
}

export function linePath(points: readonly Point[]): string {
  if (points.length === 0) return "";
  const [first, ...rest] = points;
  const start = `M ${first![0]} ${first![1]}`;
  return rest.length
    ? `${start} L ${rest.map(([x, y]) => `${x} ${y}`).join(" L ")}`
    : `${start} h 0.1`;
}

export function arrowHead(x1: number, y1: number, x2: number, y2: number, size: number): string {
  const angle = Math.atan2(y2 - y1, x2 - x1);
  const length = 10 + size * 2;
  const point = (turn: number) =>
    `${round(x2 - length * Math.cos(angle + turn))} ${round(y2 - length * Math.sin(angle + turn))}`;
  return `M ${point(0.45)} L ${x2} ${y2} L ${point(-0.45)}`;
}

// ---------------------------------------------------------------------------
// Erasing: an item is hit when the eraser comes within reach of its ink.

function segmentDistance(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSquared = dx * dx + dy * dy;
  const t = lengthSquared
    ? Math.min(Math.max(((px - ax) * dx + (py - ay) * dy) / lengthSquared, 0), 1)
    : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

export function hits(item: DrawItem, x: number, y: number, reach = 10): boolean {
  switch (item.type) {
    case "pen":
    case "highlighter": {
      const width = item.type === "highlighter" ? item.size * 3 : item.size;
      return item.points.some(([ax, ay], i) => {
        const [bx, by] = item.points[i + 1] ?? [ax, ay];
        return segmentDistance(x, y, ax, ay, bx, by) <= reach + width;
      });
    }
    case "text": {
      const h = textSize(item.size);
      const w = Math.max(item.text.length * h * 0.55, h);
      return (
        x >= item.x - reach &&
        x <= item.x + w + reach &&
        y >= item.y - h - reach &&
        y <= item.y + reach
      );
    }
    case "line":
    case "arrow":
      return segmentDistance(x, y, item.x1, item.y1, item.x2, item.y2) <= reach + item.size;
    case "rect": {
      const { x1, y1, x2, y2 } = item;
      return (
        [
          [x1, y1, x2, y1],
          [x2, y1, x2, y2],
          [x2, y2, x1, y2],
          [x1, y2, x1, y1],
        ] as const
      ).some(([ax, ay, bx, by]) => segmentDistance(x, y, ax, ay, bx, by) <= reach + item.size);
    }
    case "ellipse": {
      const cx = (item.x1 + item.x2) / 2;
      const cy = (item.y1 + item.y2) / 2;
      const rx = Math.abs(item.x2 - item.x1) / 2 || 1;
      const ry = Math.abs(item.y2 - item.y1) / 2 || 1;
      const k = Math.hypot((x - cx) / rx, (y - cy) / ry);
      return Math.abs(k - 1) * Math.min(rx, ry) <= reach + item.size;
    }
  }
}

// ---------------------------------------------------------------------------
// Undo and redo

export interface History {
  past: DrawItem[][];
  present: DrawItem[];
  future: DrawItem[][];
}

const HISTORY_LIMIT = 100;

export const startHistory = (items: DrawItem[]): History => ({
  past: [],
  present: items,
  future: [],
});

export function commit(h: History, items: DrawItem[]): History {
  if (items === h.present) return h;
  return { past: [...h.past, h.present].slice(-HISTORY_LIMIT), present: items, future: [] };
}

export function undo(h: History): History {
  const previous = h.past[h.past.length - 1];
  if (!previous) return h;
  return { past: h.past.slice(0, -1), present: previous, future: [h.present, ...h.future] };
}

export function redo(h: History): History {
  const [next, ...future] = h.future;
  if (!next) return h;
  return { past: [...h.past, h.present], present: next, future };
}

// ---------------------------------------------------------------------------
// Loading saved drawings safely

const isNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isColor = (v: unknown): v is string => typeof v === "string" && /^#[0-9a-fA-F]{6}$/.test(v);

/** Keeps only well-formed items (saved data is never trusted as-is). */
export function parseItems(raw: unknown): DrawItem[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, MAX_ITEMS).flatMap((v): DrawItem[] => {
    const o = (v ?? {}) as Record<string, unknown>;
    const { id, type, color, size } = o;
    if (typeof id !== "string" || !isColor(color) || !isNumber(size) || size <= 0 || size > 40) {
      return [];
    }
    if (type === "pen" || type === "highlighter") {
      const points = o["points"];
      if (!Array.isArray(points) || points.length === 0) return [];
      const clean = points.filter(
        (p): p is Point => Array.isArray(p) && p.length === 3 && p.every(isNumber),
      );
      return clean.length ? [{ id, type, color, size, points: clean }] : [];
    }
    if (type === "text") {
      const { x, y, text } = o;
      return isNumber(x) && isNumber(y) && typeof text === "string" && text.length <= 500
        ? [{ id, type, color, size, x, y, text }]
        : [];
    }
    if (type === "line" || type === "arrow" || type === "rect" || type === "ellipse") {
      const { x1, y1, x2, y2 } = o;
      return isNumber(x1) && isNumber(y1) && isNumber(x2) && isNumber(y2)
        ? [{ id, type, color, size, x1, y1, x2, y2 }]
        : [];
    }
    return [];
  });
}
