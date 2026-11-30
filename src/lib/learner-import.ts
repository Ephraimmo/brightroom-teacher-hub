/**
 * Bulk learner import calls (P3-07, db/pending/P3-07-learner-import.sql).
 * The database registers each row with the same checks as one-at-a-time
 * registration.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  importErrorMessage,
  type CleanImportRow,
  type ImportResult,
} from "@/domain/learner-import";
import * as demo from "@/demo/demo-store";
import { isDemo } from "@/demo/demo-session";
import { supabase } from "@/integrations/supabase/client";

// Not in the generated types until Lovable applies the SQL.
// TODO(P3-07): use `supabase` directly once the types include these.
const db = supabase as unknown as SupabaseClient;

export interface PastImport {
  id: string;
  fileName: string;
  totalRows: number;
  createdCount: number;
  failedCount: number;
  createdAt: string;
  finishedAt: string | null;
  createdByEmail: string | null;
}

export interface ReportLine {
  line: number;
  status: "created" | "failed";
  learnerNumber: string | null;
  name: string | null;
  error: string | null;
}

/** The row as the database expects it. */
export function toImportPayload(row: CleanImportRow) {
  return {
    line: row.line,
    first_name: row.firstName,
    last_name: row.lastName,
    preferred_name: row.preferredName,
    date_of_birth: row.dateOfBirth,
    grade_code: row.gradeCode,
    subject_codes: row.subjectCodes,
    category: row.category,
    learning_mode: row.learningMode,
    home_language: row.homeLanguage,
    guardian: row.guardian
      ? {
          first_name: row.guardian.firstName,
          last_name: row.guardian.lastName,
          relationship: row.guardian.relationship,
          email: row.guardian.email,
          phone: row.guardian.phone,
        }
      : null,
  };
}

export async function startImport(
  institutionId: string,
  fileName: string,
  totalRows: number,
  rejectedLines: number[],
): Promise<string> {
  if (isDemo()) return demo.startImport(institutionId, fileName, totalRows, rejectedLines);
  const { data, error } = await db.rpc("start_learner_import", {
    p_institution_id: institutionId,
    p_file_name: fileName,
    p_total_rows: totalRows,
    p_rejected_lines: rejectedLines,
  });
  if (error) throw error;
  return String(data);
}

export async function importRows(
  importId: string,
  rows: CleanImportRow[],
  makeCodes: boolean,
): Promise<ImportResult[]> {
  if (isDemo()) return demo.importRows(importId, rows, makeCodes);
  const { data, error } = await db.rpc("import_learner_rows", {
    p_import_id: importId,
    p_rows: rows.map(toImportPayload),
    p_make_codes: makeCodes,
  });
  if (error) throw error;
  return ((data as Record<string, unknown>[] | null) ?? []).map((r) => {
    const failed = r["status"] !== "created";
    return {
      line: Number(r["line"]),
      status: failed ? "failed" : "created",
      learnerNumber: (r["learner_number"] as string | null) ?? null,
      linkCode: (r["link_code"] as string | null) ?? null,
      error: failed
        ? importErrorMessage(
            (r["error_code"] as string | null) ?? null,
            (r["error_hint"] as string | null) ?? null,
          )
        : null,
    };
  });
}

export async function listImports(institutionId: string): Promise<PastImport[]> {
  if (isDemo()) return demo.listImports(institutionId);
  const { data, error } = await db.rpc("school_learner_imports", {
    p_institution_id: institutionId,
  });
  if (error) {
    if (error.code === "PGRST202") return [];
    throw error;
  }
  return ((data as Record<string, unknown>[] | null) ?? []).map((r) => ({
    id: String(r["id"]),
    fileName: String(r["file_name"]),
    totalRows: Number(r["total_rows"]),
    createdCount: Number(r["created_count"]),
    failedCount: Number(r["failed_count"]),
    createdAt: String(r["created_at"]),
    finishedAt: (r["finished_at"] as string | null) ?? null,
    createdByEmail: (r["created_by_email"] as string | null) ?? null,
  }));
}

export async function importReport(importId: string): Promise<ReportLine[]> {
  if (isDemo()) return demo.importReport(importId);
  const { data, error } = await db.rpc("learner_import_report", { p_import_id: importId });
  if (error) throw error;
  return ((data as Record<string, unknown>[] | null) ?? []).map((r) => {
    const code = (r["error_code"] as string | null) ?? null;
    const first = r["first_name"] as string | null;
    return {
      line: Number(r["line"]),
      status: r["status"] === "created" ? "created" : "failed",
      learnerNumber: (r["learner_number"] as string | null) ?? null,
      name: first ? `${first} ${String(r["last_name"] ?? "")}`.trim() : null,
      error:
        r["status"] === "created"
          ? null
          : code === "LBR79"
            ? "Failed the check before import."
            : importErrorMessage(code, (r["error_hint"] as string | null) ?? null),
    };
  });
}
