/**
 * OCR and question extraction calls (tracker P5-06). The Cloud Function
 * decides who may start a run and check its candidates; Mathpix reads the
 * paper on the server, never from the browser.
 */
import * as demo from "@/demo/demo-extraction";
import { isDemo } from "@/demo/demo-session";
import {
  bankMarks,
  marksArg,
  type ExtractionItemForm,
  type ExtractionStatus,
  type ReviewState,
} from "@/domain/paper-extraction";
import { EMPTY_QUESTION } from "@/domain/questions";
import type { QuestionPaper } from "@/lib/question-papers";
import { saveQuestion } from "@/lib/questions";
import { rpc } from "@/lib/rpc";

export interface Extraction {
  id: string;
  status: ExtractionStatus;
  itemCount: number;
  flaggedCount: number;
  unreadPages: number[];
  errorCode: string | null;
  createdAt: string | null;
  finishedAt: string | null;
}

export interface ExtractionItem {
  id: string;
  position: number;
  /** null for instructions before the first question. */
  number: string | null;
  level: number;
  page: number | null;
  text: string;
  marks: number | null;
  total: number | null;
  confidence: number | null;
  flags: string[];
  originalNumber: string | null;
  originalText: string | null;
  originalMarks: number | null;
  review: ReviewState;
  added: boolean;
  questionId: string | null;
}

export interface PaperExtraction {
  canStart: boolean;
  extraction: Extraction | null;
  items: ExtractionItem[];
}

type Row = Record<string, unknown>;
const str = (v: unknown) => (v === null || v === undefined ? null : String(v));
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

function itemOf(r: Row): ExtractionItem {
  return {
    id: String(r["id"]),
    position: Number(r["position"]),
    number: str(r["number"]),
    level: Number(r["level"] ?? 0),
    page: num(r["page"]),
    text: String(r["text"] ?? ""),
    marks: num(r["marks"]),
    total: num(r["total"]),
    confidence: num(r["confidence"]),
    flags: Array.isArray(r["flags"]) ? (r["flags"] as unknown[]).map(String) : [],
    originalNumber: str(r["original_number"]),
    originalText: str(r["original_text"]),
    originalMarks: num(r["original_marks"]),
    review: (r["review"] as ReviewState) ?? "unchecked",
    added: r["added"] === true,
    questionId: str(r["question_id"]),
  };
}

export async function getPaperExtraction(paperId: string): Promise<PaperExtraction> {
  if (isDemo()) return demo.getPaperExtraction(paperId);
  const { data, error } = await rpc("paper_extraction", { p_paper_id: paperId });
  if (error) throw error;
  const d = (data as Row | null) ?? {};
  const e = d["extraction"] as Row | null;
  return {
    canStart: d["can_start"] === true,
    extraction: e
      ? {
          id: String(e["id"]),
          status: e["status"] as ExtractionStatus,
          itemCount: Number(e["item_count"] ?? 0),
          flaggedCount: Number(e["flagged_count"] ?? 0),
          unreadPages: Array.isArray(e["unread_pages"])
            ? (e["unread_pages"] as unknown[]).map(Number)
            : [],
          errorCode: str(e["error_code"]),
          createdAt: str(e["created_at"]),
          finishedAt: str(e["finished_at"]),
        }
      : null,
    items: ((d["items"] as Row[] | null) ?? []).map(itemOf),
  };
}

export async function startPaperExtraction(
  paperId: string,
  area: "teacher" | "school",
): Promise<string> {
  if (isDemo()) return demo.startPaperExtraction(paperId);
  const { data, error } = await rpc("start_paper_extraction", {
    p_paper_id: paperId,
    p_area: area,
  });
  if (error) throw error;
  return String(data);
}

export async function saveExtractionItem(
  itemId: string,
  form: ExtractionItemForm,
  review: ReviewState,
): Promise<void> {
  if (isDemo()) return demo.saveExtractionItem(itemId, form, review);
  const { error } = await rpc("save_extraction_item", {
    p_item_id: itemId,
    p_number: form.number.trim() || null,
    p_text: form.text.trim(),
    p_marks: marksArg(form.marks),
    p_review: review,
  });
  if (error) throw error;
}

/** Add a question the reader missed, after the candidate at `afterPosition`. */
export async function addExtractionItem(
  extractionId: string,
  afterPosition: number | null,
  page: number | null,
  form: ExtractionItemForm,
): Promise<string> {
  if (isDemo()) return demo.addExtractionItem(extractionId, afterPosition, page, form);
  const { data, error } = await rpc("add_extraction_item", {
    p_extraction_id: extractionId,
    p_after_position: afterPosition,
    p_number: form.number.trim() || null,
    p_text: form.text.trim(),
    p_marks: marksArg(form.marks),
    p_page: page,
  });
  if (error) throw error;
  return String(data);
}

/**
 * Copy a checked candidate into the question bank as a long-answer question
 * (the teacher can change its type there), and remember the link.
 */
export async function copyToQuestionBank(
  institutionId: string,
  paper: QuestionPaper,
  item: ExtractionItem,
): Promise<string> {
  const topic = `${paper.title}${item.number ? `, question ${item.number}` : ""}`.slice(0, 100);
  const id = await saveQuestion(institutionId, null, {
    ...EMPTY_QUESTION,
    gradeCode: paper.gradeCode,
    subjectCode: paper.subjectCode,
    topic,
    difficulty: "medium",
    type: "long_answer",
    prompt: item.text.slice(0, 4000),
    marks: String(bankMarks(item.marks)),
    guide: "",
  });
  if (isDemo()) {
    demo.linkExtractionQuestion(item.id, id);
    return id;
  }
  const { error } = await rpc("link_extraction_question", {
    p_item_id: item.id,
    p_question_id: id,
  });
  if (error) throw error;
  return id;
}
