/**
 * Demo mode for question extraction (tracker P5-06). Kept in memory for this
 * tab only: "Extract questions" returns a sample Grade 9 maths reading with
 * the same flags the real reader raises, so the check can be tried without
 * Mathpix.
 */
import type { ExtractFlag, ExtractionItemForm, ReviewState } from "@/domain/paper-extraction";
import { marksArg } from "@/domain/paper-extraction";
import type { ExtractionItem, PaperExtraction } from "@/lib/paper-extraction";

interface DemoRun {
  extraction: NonNullable<PaperExtraction["extraction"]>;
  items: ExtractionItem[];
}

const runs = new Map<string, DemoRun>();

type Sample = [
  number: string | null,
  level: number,
  page: number,
  text: string,
  marks: number | null,
  total: number | null,
  confidence: number,
  flags: ExtractFlag[],
];

const SAMPLE: Sample[] = [
  [
    null,
    0,
    1,
    "INSTRUCTIONS AND INFORMATION\nAnswer ALL the questions. Show ALL calculations. Number the answers correctly.",
    null,
    null,
    0.98,
    [],
  ],
  ["1", 1, 1, "Simplify the following:", null, 9, 0.97, []],
  ["1.1", 2, 1, "$3x^2 \\times 4x^3$", 2, null, 0.96, []],
  ["1.2", 2, 1, "$\\frac{12a^5b^2}{3a^2b}$", 3, null, 0.91, []],
  ["1.4", 2, 1, "$(2x - 3)^2$", 3, null, 0.95, ["numbering_gap"]],
  ["2", 1, 2, "Solve for $x$:", null, 10, 0.97, ["marks_total"]],
  ["2.1", 2, 2, "$2x + 5 = 17$", 2, null, 0.98, []],
  ["2.2", 2, 2, "$\\frac{x}{3} - 1 = 4$", 3, null, 0.72, ["low_confidence"]],
  ["2.3", 2, 2, "$x^2 = 49$", null, null, 0.94, ["no_marks"]],
  [
    "3",
    1,
    2,
    "The diagram shows triangle ABC with AB = 5 cm and BC = 12 cm. Calculate the length of AC.",
    4,
    null,
    0.89,
    ["figure"],
  ],
];

function sampleRun(paperId: string): DemoRun {
  const id = `demo-extraction-${paperId}`;
  const items: ExtractionItem[] = SAMPLE.map(
    ([number, level, page, text, marks, total, confidence, flags], i) => ({
      id: `${id}_${i + 1}`,
      position: i + 1,
      number,
      level,
      page,
      text,
      marks,
      total,
      confidence,
      flags,
      originalNumber: number,
      originalText: text,
      originalMarks: marks,
      review: "unchecked",
      added: false,
      questionId: null,
    }),
  );
  return {
    extraction: {
      id,
      status: "ready",
      itemCount: items.length,
      flaggedCount: items.filter((i) => i.flags.length > 0).length,
      unreadPages: [],
      errorCode: null,
      createdAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
    },
    items,
  };
}

const copy = (run: DemoRun | undefined): PaperExtraction => ({
  canStart: true,
  extraction: run ? { ...run.extraction } : null,
  items: run ? run.items.map((i) => ({ ...i, flags: [...i.flags] })) : [],
});

function findItem(itemId: string): ExtractionItem {
  for (const run of runs.values()) {
    const item = run.items.find((i) => i.id === itemId);
    if (item) return item;
  }
  throw { code: "LBR03" };
}

export async function getPaperExtraction(paperId: string): Promise<PaperExtraction> {
  return copy(runs.get(paperId));
}

export async function startPaperExtraction(paperId: string): Promise<string> {
  const run = runs.get(paperId) ?? sampleRun(paperId);
  runs.set(paperId, run);
  return run.extraction.id;
}

export async function saveExtractionItem(
  itemId: string,
  form: ExtractionItemForm,
  review: ReviewState,
): Promise<void> {
  const item = findItem(itemId);
  item.number = form.number.trim() || null;
  item.text = form.text.trim();
  item.marks = marksArg(form.marks);
  item.review = review;
}

export async function addExtractionItem(
  extractionId: string,
  afterPosition: number | null,
  page: number | null,
  form: ExtractionItemForm,
): Promise<string> {
  const run = [...runs.values()].find((r) => r.extraction.id === extractionId);
  if (!run) throw { code: "LBR03" };
  const positions = run.items.map((i) => i.position).sort((a, b) => a - b);
  const next = afterPosition === null ? undefined : positions.find((p) => p > afterPosition);
  const position =
    afterPosition === null
      ? (positions[positions.length - 1] ?? 0) + 1
      : next === undefined
        ? afterPosition + 1
        : (afterPosition + next) / 2;
  const id = `${extractionId}_added-${Math.random().toString(36).slice(2, 10)}`;
  run.items.push({
    id,
    position,
    number: form.number.trim() || null,
    level: 1,
    page,
    text: form.text.trim(),
    marks: marksArg(form.marks),
    total: null,
    confidence: null,
    flags: [],
    originalNumber: null,
    originalText: null,
    originalMarks: null,
    review: "checked",
    added: true,
    questionId: null,
  });
  run.items.sort((a, b) => a.position - b.position);
  return id;
}

export function linkExtractionQuestion(itemId: string, questionId: string): void {
  const item = findItem(itemId);
  item.questionId = questionId;
  item.review = "checked";
}
