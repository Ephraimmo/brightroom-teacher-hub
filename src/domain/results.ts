/**
 * Results and reports (tracker P8-08): CAPS achievement levels and CSV
 * export. The database computes the same level (achievement_level() in
 * db/pending/P8-08-exam-results.sql).
 */

export const ACHIEVEMENT_LEVELS = [
  { level: 7, min: 80, label: "Outstanding achievement" },
  { level: 6, min: 70, label: "Meritorious achievement" },
  { level: 5, min: 60, label: "Substantial achievement" },
  { level: 4, min: 50, label: "Adequate achievement" },
  { level: 3, min: 40, label: "Moderate achievement" },
  { level: 2, min: 30, label: "Elementary achievement" },
  { level: 1, min: 0, label: "Not achieved" },
] as const;

export function achievementLevel(percent: number | null): number | null {
  if (percent === null || !Number.isFinite(percent)) return null;
  return ACHIEVEMENT_LEVELS.find((l) => percent >= l.min)?.level ?? 1;
}

export const levelLabel = (level: number | null) =>
  level === null ? "" : (ACHIEVEMENT_LEVELS.find((l) => l.level === level)?.label ?? "");

export const percentOf = (score: number | null, total: number) =>
  score === null || total <= 0 ? null : Math.round((score / total) * 100);

/** One CSV field, quoted when needed; neutralises spreadsheet formulas. */
export function csvField(value: string | number | null | undefined): string {
  let text = value === null || value === undefined ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(rows: (string | number | null | undefined)[][]): string {
  return rows.map((r) => r.map(csvField).join(",")).join("\r\n") + "\r\n";
}

/** Hands the browser a file to save. */
export function downloadText(filename: string, text: string, type = "text/csv;charset=utf-8") {
  const url = URL.createObjectURL(new Blob([String.fromCharCode(0xfeff) + text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** A safe file name from a title. */
export const fileSlug = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60) || "results";
