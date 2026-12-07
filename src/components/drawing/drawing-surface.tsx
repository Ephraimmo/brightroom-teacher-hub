import { memo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";

import {
  arrowHead,
  hits,
  linePath,
  MAX_ITEMS,
  newItemId,
  PAGE_UNITS,
  roundPoint,
  strokePath,
  textSize,
  type DrawItem,
  type Point,
  type Tool,
} from "@/domain/drawing";

/**
 * An SVG drawing surface for mouse, touch and stylus (P5-07, P5-09). Pen
 * pressure changes the stroke width. Once a stylus has been used, touches are
 * ignored while drawing (palm rejection) unless `penOnly` is false.
 */
export function DrawingSurface({
  height,
  items,
  others = [],
  tool,
  color,
  size,
  penOnly,
  onChange,
  label,
}: {
  /** Page height in page units (the width is PAGE_UNITS). */
  height: number;
  items: DrawItem[];
  /** Read-only drawings underneath, e.g. a colleague's shared notes. */
  others?: DrawItem[];
  tool: Tool;
  color: string;
  size: number;
  /** Ignore touch while drawing. "auto": after a stylus is seen. */
  penOnly: boolean | "auto";
  onChange?: (items: DrawItem[]) => void;
  label: string;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const penSeen = useRef(false);
  const activePointer = useRef<number | null>(null);
  const activeIsTouch = useRef(false);
  const [draft, setDraft] = useState<DrawItem | null>(null);
  const [erasing, setErasing] = useState<DrawItem[] | null>(null);
  const [typing, setTyping] = useState<{ x: number; y: number; text: string } | null>(null);
  const editable = Boolean(onChange) && tool !== "select";

  function toPage(e: { clientX: number; clientY: number }): [number, number] {
    const box = svgRef.current!.getBoundingClientRect();
    return [
      ((e.clientX - box.left) / box.width) * PAGE_UNITS,
      ((e.clientY - box.top) / box.height) * height,
    ];
  }

  const pressureOf = (e: { pointerType: string; pressure: number }) =>
    e.pointerType === "pen" && e.pressure > 0 ? e.pressure : 0.5;

  function erase(list: DrawItem[], x: number, y: number) {
    return list.filter((item) => !hits(item, x, y));
  }

  function down(e: ReactPointerEvent<SVGSVGElement>) {
    if (!editable) return;
    if (e.pointerType === "pen") penSeen.current = true;
    const rejectTouch = penOnly === true || (penOnly === "auto" && penSeen.current);
    if (e.pointerType === "touch" && rejectTouch) return;
    // Palm resting first, then the pen: drop the palm's stroke and follow the pen.
    if (e.pointerType === "pen" && activePointer.current !== null && activeIsTouch.current) {
      activePointer.current = null;
      setDraft(null);
      setErasing(null);
    }
    // The stylus eraser end reports buttons 32 (button 5).
    if (activePointer.current !== null || (e.button > 0 && e.button !== 5)) return;
    e.preventDefault();
    const [x, y] = toPage(e);
    if (tool === "text") {
      setTyping({ x, y, text: "" });
      return;
    }
    activePointer.current = e.pointerId;
    activeIsTouch.current = e.pointerType === "touch";
    e.currentTarget.setPointerCapture?.(e.pointerId);
    if (tool === "eraser" || e.buttons === 32) {
      setErasing(erase(items, x, y));
      return;
    }
    const base = { id: newItemId(), color, size };
    if (tool === "pen" || tool === "highlighter") {
      setDraft({ ...base, type: tool, points: [roundPoint(x, y, pressureOf(e))] });
    } else {
      setDraft({ ...base, type: tool, x1: x, y1: y, x2: x, y2: y });
    }
  }

  function move(e: ReactPointerEvent<SVGSVGElement>) {
    if (e.pointerId !== activePointer.current) return;
    e.preventDefault();
    // Coalesced events keep fast stylus writing smooth.
    const native = e.nativeEvent as PointerEvent;
    const samples = native.getCoalescedEvents?.() ?? [native];
    const list = samples.length ? samples : [native];
    if (erasing) {
      setErasing((current) => list.reduce((acc, s) => erase(acc, ...toPage(s)), current ?? items));
      return;
    }
    setDraft((d) => {
      if (!d) return d;
      if (d.type === "pen" || d.type === "highlighter") {
        const added: Point[] = list.map((s) => {
          const [x, y] = toPage(s);
          return roundPoint(x, y, pressureOf(s));
        });
        return { ...d, points: [...d.points, ...added] };
      }
      if (d.type === "text") return d;
      const [x2, y2] = toPage(e);
      return { ...d, x2, y2 };
    });
  }

  function up(e: ReactPointerEvent<SVGSVGElement>) {
    if (e.pointerId !== activePointer.current) return;
    activePointer.current = null;
    if (erasing) {
      if (erasing.length !== items.length) onChange?.(erasing);
      setErasing(null);
      return;
    }
    if (draft && items.length < MAX_ITEMS) {
      // A tap with a shape tool isn't a shape.
      const tiny = "x1" in draft && Math.hypot(draft.x2 - draft.x1, draft.y2 - draft.y1) < 4;
      if (!tiny) onChange?.([...items, draft]);
    }
    setDraft(null);
  }

  function finishText() {
    if (typing?.text.trim() && items.length < MAX_ITEMS) {
      onChange?.([
        ...items,
        {
          id: newItemId(),
          type: "text",
          color,
          size,
          x: typing.x,
          y: typing.y,
          text: typing.text.trim().slice(0, 500),
        },
      ]);
    }
    setTyping(null);
  }

  const shown = erasing ?? items;

  return (
    <div className="drawing-layer">
      <svg
        ref={svgRef}
        className={editable ? "drawing-surface is-drawing" : "drawing-surface"}
        viewBox={`0 0 ${PAGE_UNITS} ${height}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={label}
        data-tool={tool}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onContextMenu={(e) => {
          if (editable) e.preventDefault();
        }}
      >
        {others.map((item) => (
          <Shape key={`other-${item.id}`} item={item} />
        ))}
        {shown.map((item) => (
          <Shape key={item.id} item={item} />
        ))}
        {draft ? <Shape item={draft} /> : null}
      </svg>
      {typing ? (
        <input
          className="drawing-text-input"
          style={{
            left: `${(typing.x / PAGE_UNITS) * 100}%`,
            top: `${(typing.y / height) * 100}%`,
            color,
          }}
          autoFocus
          maxLength={500}
          aria-label="Text to add"
          value={typing.text}
          onChange={(e) => setTyping({ ...typing, text: e.currentTarget.value })}
          onBlur={finishText}
          onKeyDown={(e) => {
            if (e.key === "Enter") finishText();
            if (e.key === "Escape") setTyping(null);
          }}
        />
      ) : null}
    </div>
  );
}

/** Memoised: finished shapes don't redraw while a new stroke is being made. */
export const Shape = memo(ShapeView);

function ShapeView({ item }: { item: DrawItem }) {
  switch (item.type) {
    case "pen":
      return <path d={strokePath(item.points, item.size)} fill={item.color} />;
    case "highlighter":
      return (
        <path
          d={linePath(item.points)}
          stroke={item.color}
          strokeWidth={item.size * 5}
          strokeOpacity={0.4}
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
        />
      );
    case "text":
      return (
        <text x={item.x} y={item.y} fill={item.color} fontSize={textSize(item.size)}>
          {item.text}
        </text>
      );
    case "line":
    case "arrow":
      return (
        <g stroke={item.color} strokeWidth={item.size} fill="none" strokeLinecap="round">
          <line x1={item.x1} y1={item.y1} x2={item.x2} y2={item.y2} />
          {item.type === "arrow" ? (
            <path d={arrowHead(item.x1, item.y1, item.x2, item.y2, item.size)} />
          ) : null}
        </g>
      );
    case "rect":
      return (
        <rect
          x={Math.min(item.x1, item.x2)}
          y={Math.min(item.y1, item.y2)}
          width={Math.abs(item.x2 - item.x1)}
          height={Math.abs(item.y2 - item.y1)}
          stroke={item.color}
          strokeWidth={item.size}
          fill="none"
        />
      );
    case "ellipse":
      return (
        <ellipse
          cx={(item.x1 + item.x2) / 2}
          cy={(item.y1 + item.y2) / 2}
          rx={Math.abs(item.x2 - item.x1) / 2}
          ry={Math.abs(item.y2 - item.y1) / 2}
          stroke={item.color}
          strokeWidth={item.size}
          fill="none"
        />
      );
  }
}
