import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, FileStack, PencilLine, Plus } from "lucide-react";
import { useState, type FormEvent } from "react";

import { AppShell } from "@/components/app-shell/app-shell";
import { FormField } from "@/components/design/form-field";
import { SectionHeader } from "@/components/design/page-header";
import { EmptyState, ErrorState, LoadingState } from "@/components/design/states";
import { StatusPill } from "@/components/design/status-pill";
import { DEFAULT_SETTINGS, DrawingToolbar } from "@/components/drawing/drawing-toolbar";
import { DocumentPane } from "@/components/resources/document-viewer";
import { SchoolSwitcher } from "@/components/school/school-switcher";
import { useCurrentSchool } from "@/components/school/use-current-school";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { auditWhen } from "@/domain/audit";
import { formatBytes, uploadErrorMessage } from "@/domain/files";
import {
  EMPTY_PAPER,
  PAPER_ACCEPT,
  PAPER_FIELD_MESSAGES,
  PAPER_FILES_TEXT,
  paperFilesProblem,
  paperProblem,
  sortPageFiles,
  validatePaper,
  type PaperErrors,
  type PaperForm,
} from "@/domain/question-papers";
import { resourceContext, targetKey, type ResourceTarget } from "@/domain/resources";
import { checkFile, FileCheckError } from "@/lib/files";
import {
  importQuestionPaper,
  listQuestionPapers,
  pdfPageCount,
  updateQuestionPaper,
  type QuestionPaper,
} from "@/lib/question-papers";
import { listResourceTargets } from "@/lib/resources";

import { AnnotationOverlay, type PageActions } from "./annotation-layer";
import { PaperExtractionPanel } from "./paper-extraction-panel";

type Area = "teacher" | "school_admin";

const ROUTE: Record<Area, "/teach/papers" | "/school/papers"> = {
  teacher: "/teach/papers",
  school_admin: "/school/papers",
};

/**
 * Question papers (P5-05): import an original paper and open its workspace.
 * Staff only; the original files are never changed.
 */
export function QuestionPapersPage({ area, paperId }: { area: Area; paperId: string | null }) {
  const { schools, current, choose, isLoading, isError, refetch } = useCurrentSchool(
    area === "teacher" ? "teacher" : "school_admin",
  );

  return (
    <AppShell
      role={area}
      eyebrow={area === "teacher" ? "TEACHING WORKSPACE" : "SCHOOL ADMINISTRATION"}
      title="Question papers"
      description="Upload an original paper and work with it page by page. The original file is kept exactly as uploaded. Staff only."
      topbarExtras={<SchoolSwitcher schools={schools} current={current} onChoose={choose} />}
    >
      {isLoading ? (
        <LoadingState label="Loading your school…" rows={2} />
      ) : isError ? (
        <ErrorState title="Your school didn't load" onRetry={() => void refetch()} />
      ) : !current ? (
        <EmptyState
          icon={FileStack}
          title="No school linked to your account yet"
          description="Your school's question papers appear here once you're a member of a school."
        />
      ) : (
        <Papers
          key={current.institutionId}
          area={area}
          institutionId={current.institutionId}
          paperId={paperId}
        />
      )}
    </AppShell>
  );
}

function Papers({
  area,
  institutionId,
  paperId,
}: {
  area: Area;
  institutionId: string;
  paperId: string | null;
}) {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [archived, setArchived] = useState(false);
  const [importing, setImporting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const papers = useQuery({
    queryKey: ["question-papers", institutionId, query, archived],
    queryFn: () => listQuestionPapers(institutionId, query, archived),
    retry: false,
  });
  const targets = useQuery({
    queryKey: ["resource-targets", institutionId],
    queryFn: () => listResourceTargets(institutionId),
    retry: false,
  });
  const refresh = () =>
    void queryClient.invalidateQueries({ queryKey: ["question-papers", institutionId] });

  if (paperId) {
    // The open paper may be archived, so look in both lists.
    return <Workspace area={area} institutionId={institutionId} paperId={paperId} />;
  }

  const list = papers.data ?? [];
  return (
    <>
      <div className="resource-actions">
        {(targets.data?.length ?? 0) > 0 ? (
          <Button
            onClick={() => {
              setImporting(true);
              setNotice(null);
            }}
          >
            <Plus aria-hidden="true" />
            Import a paper
          </Button>
        ) : targets.isSuccess ? (
          <p className="people-note">
            You can import papers once you're assigned to teach a class and subject.
          </p>
        ) : null}
      </div>
      {notice ? (
        <p className="form-message" role="status">
          {notice}
        </p>
      ) : null}
      {importing ? (
        <ImportForm
          institutionId={institutionId}
          targets={targets.data ?? []}
          onDone={(message) => {
            setImporting(false);
            if (message) setNotice(message);
            refresh();
          }}
        />
      ) : null}

      <form
        className="workspace-panel resource-search paper-search"
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          setQuery(search);
        }}
      >
        <FormField id="paper-search" label="Search">
          <Input
            type="search"
            value={search}
            placeholder="Title, subject, year or source"
            onChange={(e) => setSearch(e.currentTarget.value)}
          />
        </FormField>
        <Button type="submit" variant="outline">
          Search
        </Button>
        <label className="resource-archived-toggle">
          <input
            type="checkbox"
            checked={archived}
            onChange={(e) => setArchived(e.currentTarget.checked)}
          />
          Show archived
        </label>
      </form>

      <section className="workspace-panel" aria-labelledby="paper-list-heading">
        <SectionHeader
          eyebrow={archived ? "ARCHIVED" : "PAPERS"}
          title={<span id="paper-list-heading">Question papers</span>}
        />
        {papers.isLoading ? (
          <LoadingState label="Loading papers…" rows={3} />
        ) : papers.isError ? (
          <ErrorState
            title="The papers didn't load"
            description={problemText(papers.error)}
            onRetry={() => void papers.refetch()}
          />
        ) : list.length === 0 ? (
          <EmptyState
            icon={FileStack}
            title={archived ? "Nothing archived" : "No papers yet"}
            description={
              query ? "Nothing matches your search." : "Import a past paper or a test to start."
            }
          />
        ) : (
          <ul className="resource-items" aria-label="Question papers">
            {list.map((p) => (
              <li key={p.id} className="resource-item" aria-label={p.title}>
                <div className="resource-item-main">
                  <strong>{p.title}</strong>
                  <span className="resource-meta">{paperContext(p)}</span>
                  <span className="resource-meta">
                    Added by {p.ownerName} · {auditWhen(p.createdAt)}
                  </span>
                </div>
                <div className="resource-item-side">
                  <Button size="sm" asChild>
                    <Link to={ROUTE[area]} search={{ paper: p.id }}>
                      Open <span className="sr-only">{p.title}</span>
                    </Link>
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

const paperContext = (p: QuestionPaper) =>
  resourceContext([
    p.gradeLabel,
    p.subjectName,
    p.examYear ? String(p.examYear) : null,
    p.paperLabel,
    p.source,
    p.pageCount ? `${p.pageCount} ${p.pageCount === 1 ? "page" : "pages"}` : null,
  ]);

function problemText(error: unknown): string {
  const problem = paperProblem(error);
  return "message" in problem ? problem.message : PAPER_FIELD_MESSAGES[problem.field];
}

/** One paper: its originals in page order, with the viewer and details. */
function Workspace({
  area,
  institutionId,
  paperId,
}: {
  area: Area;
  institutionId: string;
  paperId: string;
}) {
  const queryClient = useQueryClient();
  const [fileIndex, setFileIndex] = useState(0);
  const [editing, setEditing] = useState(false);
  const [annotating, setAnnotating] = useState(false);
  const [settings, setSettings] = useState(DEFAULT_SETTINGS);
  const [showOthers, setShowOthers] = useState(true);
  const [actions, setActions] = useState<PageActions | null>(null);
  const paper = useQuery({
    queryKey: ["question-papers", institutionId, "open", paperId],
    queryFn: async () => {
      for (const archived of [false, true]) {
        const found = (await listQuestionPapers(institutionId, "", archived)).find(
          (p) => p.id === paperId,
        );
        if (found) return found;
      }
      return null;
    },
    retry: false,
  });

  const back = (
    <p>
      <Link to={ROUTE[area]} search={{}} className="dashboard-link">
        <ArrowLeft aria-hidden="true" className="inline-icon" /> All papers
      </Link>
    </p>
  );

  if (paper.isLoading) return <LoadingState label="Opening the paper…" rows={4} />;
  if (paper.isError) {
    return (
      <>
        {back}
        <ErrorState
          title="The paper didn't open"
          description={problemText(paper.error)}
          onRetry={() => void paper.refetch()}
        />
      </>
    );
  }
  const p = paper.data;
  if (!p) {
    return (
      <>
        {back}
        <EmptyState
          icon={FileStack}
          title="Paper not found"
          description="It may belong to another school, or no longer exist."
        />
      </>
    );
  }
  const index = Math.min(fileIndex, p.files.length - 1);
  const file = p.files[index];

  return (
    <>
      {back}
      <section className="workspace-panel dashboard-panel" aria-labelledby="paper-heading">
        <SectionHeader
          eyebrow="WORKSPACE"
          title={<span id="paper-heading">{p.title}</span>}
          action={
            p.canEdit ? (
              <Button size="sm" variant="outline" onClick={() => setEditing((v) => !v)}>
                {editing ? "Close details" : "Edit details"}
              </Button>
            ) : undefined
          }
        />
        <p className="resource-meta">{paperContext(p)}</p>
        {p.archived ? <StatusPill tone="neutral">Archived</StatusPill> : null}
        {editing ? (
          <DetailsForm
            paper={p}
            onDone={() => {
              setEditing(false);
              void queryClient.invalidateQueries({ queryKey: ["question-papers", institutionId] });
            }}
          />
        ) : null}
      </section>

      <div className="paper-review">
        <section className="workspace-panel paper-workspace" aria-label="Original paper">
          {p.files.length > 1 ? (
            <ul className="paper-pages" aria-label="Pages">
              {p.files.map((f, i) => (
                <li key={f.path}>
                  <Button
                    size="sm"
                    variant={i === index ? "secondary" : "ghost"}
                    aria-current={i === index ? "page" : undefined}
                    onClick={() => setFileIndex(i)}
                  >
                    Page {i + 1}
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}
          {file ? (
            <>
              <p className="resource-meta">
                Original file: {file.name} ({formatBytes(file.size)})
              </p>
              <div className="resource-actions">
                <Button
                  size="sm"
                  variant={annotating ? "secondary" : "outline"}
                  aria-pressed={annotating}
                  onClick={() => setAnnotating((v) => !v)}
                >
                  <PencilLine aria-hidden="true" />
                  {annotating ? "Stop annotating" : "Annotate"}
                </Button>
                {annotating ? (
                  <>
                    <label className="resource-archived-toggle">
                      <input
                        type="checkbox"
                        checked={actions?.shared ?? false}
                        disabled={!actions}
                        onChange={(e) => actions?.setShared(e.currentTarget.checked)}
                      />
                      Share this page's notes with staff
                    </label>
                    <label className="resource-archived-toggle">
                      <input
                        type="checkbox"
                        checked={showOthers}
                        onChange={(e) => setShowOthers(e.currentTarget.checked)}
                      />
                      Show colleagues' shared notes
                    </label>
                  </>
                ) : null}
              </div>
              {annotating ? (
                <DrawingToolbar
                  settings={settings}
                  onChange={setSettings}
                  canUndo={actions?.canUndo ?? false}
                  canRedo={actions?.canRedo ?? false}
                  onUndo={() => actions?.undo()}
                  onRedo={() => actions?.redo()}
                  onClear={() => actions?.clear()}
                />
              ) : null}
              <DocumentPane
                key={file.path}
                file={file}
                title={p.files.length > 1 ? `${p.title}, page ${index + 1}` : p.title}
                overlay={
                  annotating
                    ? ({ page, height }) => (
                        <AnnotationOverlay
                          key={`${file.path}-${page}`}
                          pageRef={{ paperId: p.id, filePosition: index + 1, page }}
                          height={height}
                          settings={settings}
                          showOthers={showOthers}
                          onActions={setActions}
                        />
                      )
                    : undefined
                }
              />
            </>
          ) : (
            <p className="people-note">This paper has no files.</p>
          )}
        </section>
        <PaperExtractionPanel
          institutionId={institutionId}
          paper={p}
          area={area === "school_admin" ? "school" : "teacher"}
          onShowPage={p.files.length > 1 ? (page) => setFileIndex(page - 1) : undefined}
        />
      </div>
    </>
  );
}

const formOf = (p: QuestionPaper): PaperForm => ({
  title: p.title,
  target: targetKey(p.gradeCode, p.subjectCode),
  examYear: p.examYear ? String(p.examYear) : "",
  paperLabel: p.paperLabel ?? "",
  source: p.source ?? "",
});

function DetailsForm({ paper, onDone }: { paper: QuestionPaper; onDone: () => void }) {
  const [form, setForm] = useState(formOf(paper));
  const [errors, setErrors] = useState<PaperErrors>({});
  const [message, setMessage] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: (archived: boolean) => updateQuestionPaper(paper.id, form, archived),
    onSuccess: onDone,
    onError: (error) => {
      const problem = paperProblem(error);
      if ("field" in problem) setErrors({ [problem.field]: PAPER_FIELD_MESSAGES[problem.field] });
      else setMessage(problem.message);
    },
  });
  const submit = (archived: boolean) => {
    setMessage(null);
    const found = validatePaper(form);
    setErrors(found);
    if (Object.keys(found).length === 0) save.mutate(archived);
  };
  return (
    <form
      className="resource-form"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        submit(paper.archived);
      }}
    >
      <DetailFields form={form} setForm={setForm} errors={errors} />
      {message ? (
        <p className="form-message" role="alert">
          {message}
        </p>
      ) : null}
      <div className="resource-form-actions">
        <Button type="submit" disabled={save.isPending}>
          Save details
        </Button>
        <Button
          type="button"
          variant="ghost"
          disabled={save.isPending}
          onClick={() => submit(!paper.archived)}
        >
          {paper.archived ? "Restore" : "Archive"}
        </Button>
      </div>
    </form>
  );
}

function DetailFields({
  form,
  setForm,
  errors,
}: {
  form: PaperForm;
  setForm: (form: PaperForm) => void;
  errors: PaperErrors;
}) {
  const set = (key: keyof PaperForm, value: string) => setForm({ ...form, [key]: value });
  return (
    <>
      <FormField id="paper-title" label="Title" required error={errors.title}>
        <Input value={form.title} onChange={(e) => set("title", e.currentTarget.value)} />
      </FormField>
      <FormField id="paper-year" label="Year" error={errors.exam_year}>
        <Input
          inputMode="numeric"
          maxLength={4}
          value={form.examYear}
          onChange={(e) => set("examYear", e.currentTarget.value)}
        />
      </FormField>
      <FormField
        id="paper-label"
        label="Paper"
        hint="For example: Paper 1"
        error={errors.paper_label}
      >
        <Input value={form.paperLabel} onChange={(e) => set("paperLabel", e.currentTarget.value)} />
      </FormField>
      <FormField
        id="paper-source"
        label="Source"
        hint="Who set it, for example: DBE November"
        error={errors.source}
      >
        <Input value={form.source} onChange={(e) => set("source", e.currentTarget.value)} />
      </FormField>
    </>
  );
}

function ImportForm({
  institutionId,
  targets,
  onDone,
}: {
  institutionId: string;
  targets: readonly ResourceTarget[];
  onDone: (message: string | null) => void;
}) {
  const [form, setForm] = useState<PaperForm>(EMPTY_PAPER);
  const [errors, setErrors] = useState<PaperErrors>({});
  const [message, setMessage] = useState<string | null>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [uploaded, setUploaded] = useState(0);

  const save = useMutation({
    mutationFn: async () => {
      const pages = files.length === 1 ? await pdfPageCount(files[0]!) : null;
      setUploaded(0);
      return importQuestionPaper(institutionId, form, files, pages, setUploaded);
    },
    onSuccess: () => onDone(`${form.title.trim()} imported.`),
    onError: (error) => {
      if (error instanceof FileCheckError) {
        setErrors({ files: error.message });
        return;
      }
      const code = String((error as { code?: unknown } | null)?.code ?? "");
      if (code.startsWith("LBRF")) {
        setErrors({ files: uploadErrorMessage(error) });
        return;
      }
      const problem = paperProblem(error);
      if ("field" in problem) setErrors({ [problem.field]: PAPER_FIELD_MESSAGES[problem.field] });
      else setMessage(problem.message);
    },
  });

  async function chooseFiles(list: File[]) {
    setMessage(null);
    const ordered = sortPageFiles(list);
    const problem = paperFilesProblem(ordered);
    if (problem) {
      setFiles([]);
      setErrors((e) => ({ ...e, files: problem }));
      return;
    }
    try {
      for (const file of ordered) await checkFile(file);
      setFiles(ordered);
      setErrors((e) => {
        const { files: _old, ...rest } = e;
        return rest;
      });
    } catch (error) {
      setFiles([]);
      setErrors((e) => ({
        ...e,
        files: error instanceof FileCheckError ? error.message : uploadErrorMessage(error),
      }));
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage(null);
    const found = validatePaper(form);
    if (files.length === 0) found.files = errors.files ?? PAPER_FIELD_MESSAGES.files;
    setErrors(found);
    if (Object.keys(found).length === 0) save.mutate();
  }

  const move = (index: number, by: -1 | 1) =>
    setFiles((list) => {
      const next = [...list];
      const [item] = next.splice(index, 1);
      next.splice(index + by, 0, item!);
      return next;
    });

  return (
    <section className="workspace-panel dashboard-panel" aria-labelledby="import-heading">
      <SectionHeader eyebrow="NEW" title={<span id="import-heading">Import a paper</span>} />
      <form className="resource-form" onSubmit={submit} noValidate>
        <FormField
          id="paper-files"
          label="Original files"
          required
          error={errors.files}
          hint={`${PAPER_FILES_TEXT}. Pictures are put in file-name order; you can move them.`}
        >
          <input
            type="file"
            className="file-input"
            multiple
            accept={PAPER_ACCEPT}
            onChange={(e) => void chooseFiles([...(e.currentTarget.files ?? [])])}
          />
        </FormField>
        <FormField id="paper-target" label="Grade and subject" required error={errors.subject}>
          <select
            className="native-select"
            value={form.target}
            onChange={(e) => setForm({ ...form, target: e.currentTarget.value })}
          >
            <option value="">Choose…</option>
            {targets.map((t) => (
              <option
                key={targetKey(t.gradeCode, t.subjectCode)}
                value={targetKey(t.gradeCode, t.subjectCode)}
              >
                {t.gradeLabel} · {t.subjectName}
              </option>
            ))}
          </select>
        </FormField>
        <DetailFields form={form} setForm={setForm} errors={errors} />
        {files.length > 1 ? (
          <ol className="paper-order" aria-label="Page order">
            {files.map((f, i) => (
              <li key={`${f.name}-${i}`}>
                <span>
                  Page {i + 1}: {f.name}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={i === 0}
                  onClick={() => move(i, -1)}
                >
                  Move up <span className="sr-only">{f.name}</span>
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={i === files.length - 1}
                  onClick={() => move(i, 1)}
                >
                  Move down <span className="sr-only">{f.name}</span>
                </Button>
              </li>
            ))}
          </ol>
        ) : null}
        {message ? (
          <p className="form-message" role="alert">
            {message}
          </p>
        ) : null}
        <div className="resource-form-actions">
          <Button type="submit" disabled={save.isPending}>
            {save.isPending ? `Uploading ${uploaded} of ${files.length}…` : "Import paper"}
          </Button>
          <Button type="button" variant="ghost" onClick={() => onDone(null)}>
            Cancel
          </Button>
        </div>
      </form>
    </section>
  );
}
