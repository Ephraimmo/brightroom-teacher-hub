import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { FileSpreadsheet } from "lucide-react";
import { useState, type ChangeEvent } from "react";

import { SectionHeader } from "@/components/design/page-header";
import { EmptyState, ErrorState, LoadingState } from "@/components/design/states";
import { StatusPill } from "@/components/design/status-pill";
import { Button } from "@/components/ui/button";
import { auditWhen } from "@/domain/audit";
import {
  batches,
  checkRows,
  IMPORT_COLUMNS,
  MAX_IMPORT_ROWS,
  reportCsv,
  templateCsv,
  toCsv,
  type CheckedRow,
  type ImportResult,
} from "@/domain/learner-import";
import { learnerError } from "@/domain/learners";
import { importReport, importRows, listImports, startImport } from "@/lib/learner-import";
import { readSpreadsheet, SpreadsheetError } from "@/lib/spreadsheet";

import { SchoolShell } from "./school-shell";
import { learnersKey, useLearnerOptions, type LearnerOptions } from "./use-learner-options";

/** Offer a CSV file for download. */
function download(fileName: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function LearnerImportPage() {
  return (
    <SchoolShell
      title="Import learners"
      description="Register many learners at once from a spreadsheet. Every row is checked before anything is saved."
    >
      {(school) => <ImportBody institutionId={school.institutionId} />}
    </SchoolShell>
  );
}

function ImportBody({ institutionId }: { institutionId: string }) {
  const options = useLearnerOptions(institutionId);
  if (options.isLoading) return <LoadingState label="Loading…" rows={3} />;
  if (options.isError || !options.data) {
    return (
      <ErrorState
        title="The import page didn't load"
        description={learnerError(options.error).message}
        onRetry={() => void options.refetch()}
      />
    );
  }
  return (
    <>
      <p className="learner-back">
        <Link to="/school/learners">← All learners</Link>
      </p>
      <Importer institutionId={institutionId} options={options.data} />
      <PastImports institutionId={institutionId} />
    </>
  );
}

type Stage =
  | { kind: "choose" }
  | {
      kind: "checked";
      fileName: string;
      rows: CheckedRow[];
      unknownColumns: string[];
      tooMany: boolean;
    }
  | { kind: "importing"; fileName: string; rows: CheckedRow[]; done: number; total: number }
  | {
      kind: "finished";
      fileName: string;
      rows: CheckedRow[];
      results: ImportResult[];
      codes: boolean;
    };

function Importer({ institutionId, options }: { institutionId: string; options: LearnerOptions }) {
  const queryClient = useQueryClient();
  const [stage, setStage] = useState<Stage>({ kind: "choose" });
  const [problem, setProblem] = useState<string | null>(null);
  const [makeCodes, setMakeCodes] = useState(true);

  async function choose(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    setProblem(null);
    try {
      const table = await readSpreadsheet(file);
      const checked = checkRows(table, {
        grades: options.grades,
        subjects: options.subjects,
        offeredFor: options.offeredFor,
      });
      if (checked.missingColumns.length > 0) {
        setProblem(
          `These columns are missing: ${checked.missingColumns.join(", ")}. Start from the template.`,
        );
        setStage({ kind: "choose" });
        return;
      }
      if (checked.rows.length === 0) {
        setProblem("The file has no learners in it.");
        return;
      }
      setStage({
        kind: "checked",
        fileName: file.name,
        rows: checked.rows,
        unknownColumns: checked.unknownColumns,
        tooMany: checked.tooMany,
      });
    } catch (e) {
      setProblem(
        e instanceof SpreadsheetError
          ? e.message
          : "The file couldn't be read. Try saving it as CSV.",
      );
    }
  }

  async function runImport(fileName: string, rows: CheckedRow[]) {
    const ready = rows.flatMap((r) => (r.clean ? [r.clean] : []));
    const rejected = rows.filter((r) => !r.clean).map((r) => r.line);
    setProblem(null);
    setStage({ kind: "importing", fileName, rows, done: 0, total: ready.length });
    const results: ImportResult[] = [];
    try {
      const importId = await startImport(institutionId, fileName, rows.length, rejected);
      for (const batch of batches(ready)) {
        results.push(...(await importRows(importId, batch, makeCodes)));
        setStage({ kind: "importing", fileName, rows, done: results.length, total: ready.length });
      }
    } catch (e) {
      setProblem(
        `The import stopped: ${learnerError(e).message} Rows already imported are kept; the report shows which.`,
      );
    }
    await queryClient.invalidateQueries({ queryKey: learnersKey(institutionId) });
    await queryClient.invalidateQueries({ queryKey: ["learner-imports", institutionId] });
    setStage({ kind: "finished", fileName, rows, results, codes: makeCodes });
  }

  const reset = () => {
    setStage({ kind: "choose" });
    setProblem(null);
  };

  return (
    <section className="workspace-panel learner-import" aria-label="Import from a spreadsheet">
      <SectionHeader eyebrow="STEP BY STEP" title="Import from a spreadsheet" />
      {problem ? (
        <p className="form-message form-message--error" role="alert">
          {problem}
        </p>
      ) : null}

      {stage.kind === "choose" ? (
        <div className="learner-import-steps">
          <ol>
            <li>
              Download the template and fill in one learner per row. Keep the first row as it is.
              Add parents and guardians on the same row: they're matched to your school's records by
              email or mobile, or added.
            </li>
            <li>Save it as .xlsx or CSV, then choose the file below. Nothing is saved yet.</li>
            <li>Check the preview, then import. You get a report of every row.</li>
          </ol>
          <span className="people-confirm">
            <Button
              variant="outline"
              onClick={() => download("learner-import-template.csv", templateCsv())}
            >
              Download the template
            </Button>
            <label className="learner-import-file">
              <span className="sr-only">Choose a spreadsheet</span>
              <input
                type="file"
                accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                onChange={(e) => void choose(e)}
                aria-label="Choose a spreadsheet"
              />
            </label>
          </span>
          <details className="learner-import-columns">
            <summary>What goes in each column</summary>
            <table>
              <thead>
                <tr>
                  <th scope="col">Column</th>
                  <th scope="col">Needed</th>
                  <th scope="col">What to put</th>
                </tr>
              </thead>
              <tbody>
                {IMPORT_COLUMNS.map((c) => (
                  <tr key={c.key}>
                    <td>{c.header}</td>
                    <td>{c.required ? "Yes" : "No"}</td>
                    <td>{c.help || (c.example ? `For example ${c.example}` : "")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="people-note">Up to {MAX_IMPORT_ROWS} learners per file.</p>
          </details>
        </div>
      ) : null}

      {stage.kind === "checked" ? (
        <Preview
          stage={stage}
          makeCodes={makeCodes}
          onMakeCodes={setMakeCodes}
          onImport={() => void runImport(stage.fileName, stage.rows)}
          onCancel={reset}
        />
      ) : null}

      {stage.kind === "importing" ? (
        <div role="status" aria-live="polite" className="learner-import-progress">
          <p>
            Importing {stage.done} of {stage.total}…
          </p>
          <progress max={stage.total} value={stage.done} />
        </div>
      ) : null}

      {stage.kind === "finished" ? <Finished stage={stage} onAgain={reset} /> : null}
    </section>
  );
}

function ProblemList({ rows }: { rows: CheckedRow[] }) {
  const shown = rows.slice(0, 50);
  return (
    <ul className="learner-import-problems" aria-label="Rows with problems">
      {shown.map((r) => (
        <li key={r.line}>
          <strong>
            Line {r.line}: {r.name}
          </strong>
          <span>{r.errors.join(" ")}</span>
        </li>
      ))}
      {rows.length > shown.length ? (
        <li className="people-note">…and {rows.length - shown.length} more in the problem list.</li>
      ) : null}
    </ul>
  );
}

function Preview({
  stage,
  makeCodes,
  onMakeCodes,
  onImport,
  onCancel,
}: {
  stage: Extract<Stage, { kind: "checked" }>;
  makeCodes: boolean;
  onMakeCodes: (on: boolean) => void;
  onImport: () => void;
  onCancel: () => void;
}) {
  const ready = stage.rows.filter((r) => r.clean);
  const bad = stage.rows.filter((r) => !r.clean);
  return (
    <div className="learner-import-preview">
      <p>
        <strong>{stage.fileName}</strong>: {stage.rows.length} row
        {stage.rows.length === 1 ? "" : "s"}.
      </p>
      <p className="learner-import-counts">
        <StatusPill tone="success">{ready.length} ready</StatusPill>
        {bad.length > 0 ? <StatusPill tone="danger">{bad.length} with problems</StatusPill> : null}
      </p>
      {stage.tooMany ? (
        <p className="form-message form-message--error" role="alert">
          Only the first {MAX_IMPORT_ROWS} rows are used. Put the rest in another file.
        </p>
      ) : null}
      {stage.unknownColumns.length > 0 ? (
        <p className="people-note">Ignored columns: {stage.unknownColumns.join(", ")}.</p>
      ) : null}
      {bad.length > 0 ? (
        <>
          <p>Rows with problems won't be imported. Fix them in the file and import them later.</p>
          <ProblemList rows={bad} />
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              download(
                "learner-import-problems.csv",
                toCsv([
                  ["Line", "Learner", "Problem"],
                  ...bad.map((r) => [r.line, r.name, r.errors.join(" ")]),
                ]),
              )
            }
          >
            Download the problem list
          </Button>
        </>
      ) : null}
      {ready.length > 0 ? (
        <>
          <label className="learner-consent">
            <input
              type="checkbox"
              checked={makeCodes}
              onChange={(e) => onMakeCodes(e.currentTarget.checked)}
            />
            <span>
              Make a parent link code for each learner, so parents can link their children to their
              own accounts. The codes appear only in the report you download after importing.
            </span>
          </label>
          <span className="people-confirm">
            <Button onClick={onImport}>
              Import {ready.length} learner{ready.length === 1 ? "" : "s"}
            </Button>
            <Button variant="ghost" onClick={onCancel}>
              Choose another file
            </Button>
          </span>
        </>
      ) : (
        <Button variant="outline" onClick={onCancel}>
          Choose another file
        </Button>
      )}
    </div>
  );
}

function Finished({
  stage,
  onAgain,
}: {
  stage: Extract<Stage, { kind: "finished" }>;
  onAgain: () => void;
}) {
  const created = stage.results.filter((r) => r.status === "created").length;
  const failed = stage.results.filter((r) => r.status === "failed");
  const rejected = stage.rows.filter((r) => !r.clean).length;
  const name = (line: number) => stage.rows.find((r) => r.line === line)?.name ?? `Line ${line}`;
  return (
    <div className="learner-import-preview" role="status">
      <p>
        <strong>
          {created} learner{created === 1 ? "" : "s"} imported.
        </strong>{" "}
        {failed.length + rejected > 0
          ? `${failed.length + rejected} row${failed.length + rejected === 1 ? " wasn't" : "s weren't"} imported.`
          : ""}
      </p>
      {stage.codes && created > 0 ? (
        <p className="form-message form-message--success">
          Download the report now: it's the only place the parent link codes are shown.
        </p>
      ) : null}
      {failed.length > 0 ? (
        <ul className="learner-import-problems" aria-label="Rows not imported">
          {failed.slice(0, 50).map((r) => (
            <li key={r.line}>
              <strong>
                Line {r.line}: {name(r.line)}
              </strong>
              <span>{r.error}</span>
            </li>
          ))}
        </ul>
      ) : null}
      <span className="people-confirm">
        <Button
          onClick={() =>
            download(
              `import-report-${stage.fileName.replace(/\.[^.]+$/, "")}.csv`,
              reportCsv(stage.rows, stage.results),
            )
          }
        >
          Download the report
        </Button>
        <Button variant="outline" asChild>
          <Link to="/school/learners">See the learners</Link>
        </Button>
        <Button variant="ghost" onClick={onAgain}>
          Import another file
        </Button>
      </span>
    </div>
  );
}

function PastImports({ institutionId }: { institutionId: string }) {
  const imports = useQuery({
    queryKey: ["learner-imports", institutionId],
    retry: false,
    queryFn: () => listImports(institutionId),
  });
  const [error, setError] = useState<string | null>(null);

  async function downloadReport(id: string, fileName: string) {
    setError(null);
    try {
      const lines = await importReport(id);
      download(
        `import-report-${fileName.replace(/\.[^.]+$/, "")}.csv`,
        toCsv([
          ["Line", "Result", "Learner number", "Learner", "Problem"],
          ...lines.map((l) => [
            l.line,
            l.status === "created" ? "Imported" : "Not imported",
            l.learnerNumber ?? "",
            l.name ?? "",
            l.error ?? "",
          ]),
        ]),
      );
    } catch (e) {
      setError(learnerError(e).message);
    }
  }

  return (
    <section className="workspace-panel" aria-label="Past imports">
      <SectionHeader eyebrow="HISTORY" title="Past imports" />
      {imports.isLoading ? (
        <LoadingState label="Loading past imports…" rows={2} />
      ) : (imports.data ?? []).length === 0 ? (
        <EmptyState
          icon={FileSpreadsheet}
          title="No imports yet"
          description="Imports you run appear here, with a report for each."
        />
      ) : (
        <ul className="learner-plain-list">
          {(imports.data ?? []).map((i) => (
            <li key={i.id} className="learner-import-past">
              <span>
                <strong>{i.fileName}</strong>{" "}
                <span className="people-note">
                  {auditWhen(i.createdAt)}
                  {i.createdByEmail ? ` · ${i.createdByEmail}` : ""} · {i.createdCount} imported,{" "}
                  {i.failedCount} not imported
                </span>
              </span>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => void downloadReport(i.id, i.fileName)}
              >
                Download report
              </Button>
            </li>
          ))}
        </ul>
      )}
      {error ? (
        <p className="form-message form-message--error" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}
