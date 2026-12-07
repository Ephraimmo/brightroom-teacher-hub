import {
  ArrowUpRight,
  Circle,
  Eraser,
  Hand,
  Highlighter,
  Minus,
  Pen,
  Redo2,
  Square,
  Trash2,
  Type,
  Undo2,
  type LucideIcon,
} from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { COLORS, HIGHLIGHT_COLORS, SIZES, TOOL_LABELS, type Tool } from "@/domain/drawing";

const ICONS: Record<Tool, LucideIcon> = {
  select: Hand,
  pen: Pen,
  highlighter: Highlighter,
  text: Type,
  line: Minus,
  arrow: ArrowUpRight,
  rect: Square,
  ellipse: Circle,
  eraser: Eraser,
};

export interface DrawingSettings {
  tool: Tool;
  color: string;
  highlight: string;
  size: number;
  penOnly: boolean;
}

export const DEFAULT_SETTINGS: DrawingSettings = {
  tool: "pen",
  color: COLORS[0].value,
  highlight: HIGHLIGHT_COLORS[0].value,
  size: 4,
  penOnly: false,
};

/** The colour in use for the chosen tool. */
export const activeColor = (s: DrawingSettings) =>
  s.tool === "highlighter" ? s.highlight : s.color;

/**
 * Tools, colours, sizes, undo/redo and clear. Buttons are at least 40 px for
 * fingers and styluses (P5-09).
 */
export function DrawingToolbar({
  settings,
  onChange,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onClear,
}: {
  settings: DrawingSettings;
  onChange: (settings: DrawingSettings) => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onClear: () => void;
}) {
  const [confirmClear, setConfirmClear] = useState(false);
  const set = (patch: Partial<DrawingSettings>) => onChange({ ...settings, ...patch });
  const palette = settings.tool === "highlighter" ? HIGHLIGHT_COLORS : COLORS;
  const chosen = activeColor(settings);

  return (
    <div className="drawing-toolbar" role="toolbar" aria-label="Drawing tools">
      <div className="drawing-group" role="group" aria-label="Tool">
        {(Object.keys(ICONS) as Tool[]).map((tool) => {
          const Icon = ICONS[tool];
          return (
            <Button
              key={tool}
              type="button"
              size="icon"
              variant={settings.tool === tool ? "secondary" : "ghost"}
              aria-pressed={settings.tool === tool}
              aria-label={TOOL_LABELS[tool]}
              title={TOOL_LABELS[tool]}
              onClick={() => set({ tool })}
            >
              <Icon aria-hidden="true" />
            </Button>
          );
        })}
      </div>
      <div className="drawing-group" role="group" aria-label="Colour">
        {palette.map((c) => (
          <button
            key={c.value}
            type="button"
            className="drawing-swatch"
            style={{ background: c.value }}
            aria-label={c.label}
            aria-pressed={chosen === c.value}
            onClick={() =>
              set(settings.tool === "highlighter" ? { highlight: c.value } : { color: c.value })
            }
          />
        ))}
      </div>
      <label className="drawing-size">
        <span className="sr-only">Thickness</span>
        <select
          className="native-select"
          value={settings.size}
          onChange={(e) => set({ size: Number(e.currentTarget.value) })}
        >
          {SIZES.map((s) => (
            <option key={s.value} value={s.value}>
              {s.label}
            </option>
          ))}
        </select>
      </label>
      <label className="drawing-pen-only">
        <input
          type="checkbox"
          checked={settings.penOnly}
          onChange={(e) => set({ penOnly: e.currentTarget.checked })}
        />
        Stylus only
      </label>
      <div className="drawing-group">
        <Button
          type="button"
          size="icon"
          variant="ghost"
          aria-label="Undo"
          disabled={!canUndo}
          onClick={onUndo}
        >
          <Undo2 aria-hidden="true" />
        </Button>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          aria-label="Redo"
          disabled={!canRedo}
          onClick={onRedo}
        >
          <Redo2 aria-hidden="true" />
        </Button>
        <Button
          type="button"
          size="sm"
          variant={confirmClear ? "destructive" : "ghost"}
          onClick={() => {
            if (confirmClear) onClear();
            setConfirmClear(!confirmClear);
          }}
          onBlur={() => setConfirmClear(false)}
        >
          <Trash2 aria-hidden="true" />
          {confirmClear ? "Clear this page?" : "Clear page"}
        </Button>
      </div>
    </div>
  );
}
