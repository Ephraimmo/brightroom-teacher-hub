import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Check, FileSearch, Plus, Undo2, X } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";

import { FormField } from "@/components/design/form-field";
import { SectionHeader } from "@/components/design/page-header";
import { EmptyState, ErrorState, LoadingState } from "@/components/design/states";
import { StatusPill, type StatusTone } from "@/components/design/status-pill";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  extractionProblem,
  failureText,
  flagText,
  reviewProgress,
  statusText,
  validateItem,
  type ExtractionItemForm,
  type ItemErrors,
  type ReviewState,
} from "@/domain/paper-extraction";
import {
  addExtractionItem,
  copyToQuestionBank,
  getPaperExtraction,
  saveExtractionItem,
  startPaperExtraction,
  type ExtractionItem,
} from "@/lib/paper-extraction";
import type { QuestionPaper } from "@/lib/question-papers";

type Filter = "all" | "unchecked" | "flagged";

const REVIEW_PILL: Record<ReviewState, [StatusTone, string]> = {
  unchecked: ["neutral", "Not checked"],
  checked: ["success", "Checked"],
  rejected: ["danger", "Not a question"],
};

const formOf = (item: ExtractionItem | null): ExtractionItemForm => ({
  number: item?.number ?? "",
  text: item?.text ?? "",
  marks: item?.marks === null || item?.marks === undefined ? "" : String(item.marks),
});

/**
 * Extracted questions (P5-06), shown beside the original paper. Every
 * candidate is a draft until a teacher checks it; flagged ones say why.
 */
export function PaperExtractionPanel({
  institutionId,
  paper,
  area,
  onShowPage,
}: {
  institutionId: string;
  paper: QuestionPaper;
  area: "teacher" | "school";
  /** Open a page of the original, when the paper is page pictures. */
  onShowPage?: ((page: number) => void) | undefined;
}) {
  const queryClient = useQueryClient();
  const key = ["paper-extraction", paper.id];
  const [filter, setFilter] = useState<Filter>("all");
  const [problem, setProblem] = useState<string | null>(null);
  const query = useQuery({
    queryKey: key,
    queryFn: () => getPaperExtraction(paper.id),
    retry: false,
    // Check again while the reader is working.
    refetchInterval: (q) => {
      const s = q.state.data?.extraction?.status;
      return s === "queued" || s === "reading" ? 10_000 : false;
    },
  });
  const start = useMutation({
    mutationFn: () => startPaperExtraction(paper.id, area),
    onMutate: () => setProblem(null),
    onError: (e) => setProblem(extractionProblem(e)),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: key }),
  });

  const heading = (
    <SectionHeader
      eyebrow="EXTRACTION"
      title={<span id="extraction-heading">Extracted questions</span>}
    />
  );

  if (query.isLoading) {
    return (
      <section className="workspace-panel" aria-labelledby="extraction-heading">
        {heading}
        <LoadingState label="Loading extracted questions…" rows={3} />
      </section>
    );
  }
  if (query.isError) {
    return (
      <section className="workspace-panel" aria-labelledby="extraction-heading">
        {heading}
        <ErrorState
          title="Extracted questions didn't load"
          description={extractionProblem(query.error)}
          onRetry={() => void query.refetch()}
        />
      </section>
    );
  }
  const data = query.data!;
  const e = data.extraction;
  const startButton = (label: string) =>
    data.canStart ? (
      <Button size="sm" onClick={() => start.mutate()} disabled={start.isPending}>
        <FileSearch aria-hidden="true" />
        {start.isPending ? "Starting…" : label}
      </Button>
    ) : null;

  return (
    <section className="workspace-panel extraction-panel" aria-labelledby="extraction-heading">
      {heading}
      {problem ? (
        <p className="form-error" role="alert">
          {problem}
        </p>
      ) : null}
      {!e ? (
        <EmptyState
          icon={FileSearch}
          title="Not extracted yet"
          description={
            data.canStart
              ? "Read the paper to get its questions, numbering and marks as editable text. The original stays exactly as it is, and you check every question before it's used."
              : "The paper's teachers can read it to get its questions as editable text."
          }
          action={startButton("Extract questions")}
        />
      ) : e.status === "queued" || e.status === "reading" ? (
        <p className="people-note" role="status">
          {statusText(e.status)} This usually takes a minute or two; you can keep working on the
          paper.
        </p>
      ) : e.status === "failed" ? (
        <>
          <p className="people-note" role="status">
            <StatusPill tone="danger">{statusText(e.status)}</StatusPill> {failureText(e.errorCode)}
          </p>
          <div className="resource-actions">{startButton("Try again")}</div>
        </>
      ) : (
        <Review
          institutionId={institutionId}
          paper={paper}
          extractionId={e.id}
          items={data.items}
          unreadPages={e.unreadPages}
          filter={filter}
          setFilter={setFilter}
          onShowPage={onShowPage}
          readAgain={startButton("Read again")}
        />
      )}
    </section>
  );
}

function Review({
  institutionId,
  paper,
  extractionId,
  items,
  unreadPages,
  filter,
  setFilter,
  onShowPage,
  readAgain,
}: {
  institutionId: string;
  paper: QuestionPaper;
  extractionId: string;
  items: ExtractionItem[];
  unreadPages: number[];
  filter: Filter;
  setFilter: (f: Filter) => void;
  onShowPage?: ((page: number) => void) | undefined;
  readAgain: ReactNode;
}) {
  const [adding, setAdding] = useState<number | "end" | null>(null);
  const progress = reviewProgress(items);
  const shown = items.filter((i) =>
    filter === "unchecked"
      ? i.review === "unchecked"
      : filter === "flagged"
        ? i.flags.length > 0 && i.review === "unchecked"
        : true,
  );
  return (
    <>
      <p className="resource-meta" role="status">
        {progress.checked} of {progress.total} checked
        {progress.rejected ? `, ${progress.rejected} not questions` : ""}
        {progress.flagged ? `, ${progress.flagged} flagged still to check` : ""}. The original paper
        is the source of truth: compare each question with it.
      </p>
      {unreadPages.length > 0 ? (
        <p className="extraction-flag">
          <AlertTriangle aria-hidden="true" className="inline-icon" />
          Nothing was read on page{unreadPages.length > 1 ? "s" : ""} {unreadPages.join(", ")}. Add
          any questions from {unreadPages.length > 1 ? "them" : "it"} yourself.
        </p>
      ) : null}
      <div className="resource-actions" role="group" aria-label="Show">
        {(
          [
            ["all", `All (${progress.total})`],
            ["unchecked", `Not checked (${progress.unchecked})`],
            ["flagged", `Flagged (${progress.flagged})`],
          ] as const
        ).map(([value, label]) => (
          <Button
            key={value}
            size="sm"
            variant={filter === value ? "secondary" : "ghost"}
            aria-pressed={filter === value}
            onClick={() => setFilter(value)}
          >
            {label}
          </Button>
        ))}
        {readAgain}
      </div>
      {shown.length === 0 ? (
        <p className="people-note">
          {items.length === 0
            ? "No questions were found. Add them yourself, or read the paper again."
            : "Nothing to show here."}
        </p>
      ) : (
        <ol className="extraction-list">
          {shown.map((item) => (
            <li key={item.id} style={{ marginInlineStart: `${Math.max(item.level - 1, 0)}rem` }}>
              <ItemCard
                institutionId={institutionId}
                paper={paper}
                item={item}
                onShowPage={onShowPage}
                onAddAfter={() => setAdding(item.position)}
              />
              {adding === item.position ? (
                <AddForm
                  extractionId={extractionId}
                  paperId={paper.id}
                  after={item.position}
                  page={item.page}
                  onDone={() => setAdding(null)}
                />
              ) : null}
            </li>
          ))}
        </ol>
      )}
      {adding === "end" ? (
        <AddForm
          extractionId={extractionId}
          paperId={paper.id}
          after={null}
          page={null}
          onDone={() => setAdding(null)}
        />
      ) : (
        <Button size="sm" variant="outline" onClick={() => setAdding("end")}>
          <Plus aria-hidden="true" /> Add a missed question
        </Button>
      )}
    </>
  );
}

function ItemCard({
  institutionId,
  paper,
  item,
  onShowPage,
  onAddAfter,
}: {
  institutionId: string;
  paper: QuestionPaper;
  item: ExtractionItem;
  onShowPage?: ((page: number) => void) | undefined;
  onAddAfter: () => void;
}) {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState(formOf(item));
  const [errors, setErrors] = useState<ItemErrors>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const refresh = () =>
    void queryClient.invalidateQueries({ queryKey: ["paper-extraction", paper.id] });
  const save = useMutation({
    mutationFn: ({ f, review }: { f: ExtractionItemForm; review: ReviewState }) =>
      saveExtractionItem(item.id, f, review),
    onMutate: () => setProblem(null),
    onSuccess: () => setEditing(false),
    onError: (e) => setProblem(extractionProblem(e)),
    onSettled: refresh,
  });
  const toBank = useMutation({
    mutationFn: () => copyToQuestionBank(institutionId, paper, item),
    onMutate: () => setProblem(null),
    onSuccess: () => {
      setCopied(true);
      void queryClient.invalidateQueries({ queryKey: ["questions"] });
    },
    onError: (e) => setProblem(extractionProblem(e)),
    onSettled: refresh,
  });
  const [tone, label] = REVIEW_PILL[item.review];
  const changed =
    !item.added &&
    (item.text !== (item.originalText ?? "") ||
      item.number !== item.originalNumber ||
      item.marks !== item.originalMarks);
  const titleId = `extraction-item-${item.id}`;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const found = validateItem(form);
    setErrors(found);
    if (Object.keys(found).length === 0) save.mutate({ f: form, review: "checked" });
  }

  return (
    <article className="extraction-item" aria-labelledby={titleId} data-review={item.review}>
      <header className="extraction-item-head">
        <strong id={titleId}>
          {item.number ? `Question ${item.number}` : "Before the questions"}
        </strong>
        {item.marks !== null ? <span>({item.marks})</span> : null}
        {item.total !== null ? <span>[{item.total}]</span> : null}
        <StatusPill tone={tone}>{label}</StatusPill>
        {item.added ? <StatusPill tone="info">Added by a teacher</StatusPill> : null}
        {item.page !== null ? (
          onShowPage ? (
            <Button size="sm" variant="ghost" onClick={() => onShowPage(item.page!)}>
              Page {item.page}
            </Button>
          ) : (
            <span className="resource-meta">Page {item.page}</span>
          )
        ) : null}
      </header>
      {item.review === "unchecked" && item.flags.length > 0 ? (
        <ul className="extraction-flags">
          {item.flags.map((f) => (
            <li key={f} className="extraction-flag">
              <AlertTriangle aria-hidden="true" className="inline-icon" />
              {flagText(f)}
            </li>
          ))}
        </ul>
      ) : null}
      {editing ? (
        <form onSubmit={submit} noValidate className="extraction-edit">
          <FormField id={`${titleId}-number`} label="Number" error={errors.number}>
            <Input
              value={form.number}
              maxLength={30}
              onChange={(e) => setForm({ ...form, number: e.currentTarget.value })}
            />
          </FormField>
          <FormField
            id={`${titleId}-text`}
            label="Question text"
            hint="Maths is written between $ signs, as the reader returned it."
            error={errors.text}
            required
          >
            <Textarea
              rows={5}
              value={form.text}
              onChange={(e) => setForm({ ...form, text: e.currentTarget.value })}
            />
          </FormField>
          <FormField id={`${titleId}-marks`} label="Marks" error={errors.marks}>
            <Input
              inputMode="numeric"
              maxLength={3}
              value={form.marks}
              onChange={(e) => setForm({ ...form, marks: e.currentTarget.value })}
            />
          </FormField>
          <div className="resource-actions">
            <Button type="submit" size="sm" disabled={save.isPending}>
              {save.isPending ? "Saving…" : "Save as checked"}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                setEditing(false);
                setForm(formOf(item));
                setErrors({});
              }}
            >
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <>
          <pre className="extraction-text">{item.text || "(no text)"}</pre>
          {changed && item.originalText !== null ? (
            <details className="resource-meta">
              <summary>Changed from what was read</summary>
              <pre className="extraction-text">
                {item.originalNumber ? `${item.originalNumber} ` : ""}
                {item.originalText}
                {item.originalMarks !== null ? ` (${item.originalMarks})` : ""}
              </pre>
            </details>
          ) : null}
        </>
      )}
      {problem ? (
        <p className="form-error" role="alert">
          {problem}
        </p>
      ) : null}
      {!editing ? (
        <div className="resource-actions">
          {item.review !== "checked" ? (
            <Button
              size="sm"
              variant="outline"
              disabled={save.isPending || !item.text}
              onClick={() => save.mutate({ f: formOf(item), review: "checked" })}
            >
              <Check aria-hidden="true" /> Matches the original
            </Button>
          ) : null}
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setForm(formOf(item));
              setEditing(true);
            }}
          >
            Correct it
          </Button>
          {item.review !== "rejected" ? (
            <Button
              size="sm"
              variant="ghost"
              disabled={save.isPending || !item.text}
              onClick={() => save.mutate({ f: formOf(item), review: "rejected" })}
            >
              <X aria-hidden="true" /> Not a question
            </Button>
          ) : null}
          {item.review !== "unchecked" && !item.added ? (
            <Button
              size="sm"
              variant="ghost"
              disabled={save.isPending || !item.text}
              onClick={() => save.mutate({ f: formOf(item), review: "unchecked" })}
            >
              <Undo2 aria-hidden="true" /> Uncheck
            </Button>
          ) : null}
          {item.review === "checked" && item.level > 0 && item.text.length >= 3 ? (
            item.questionId || copied ? (
              <span className="resource-meta">In the question bank</span>
            ) : (
              <Button
                size="sm"
                variant="ghost"
                disabled={toBank.isPending}
                onClick={() => toBank.mutate()}
              >
                {toBank.isPending ? "Adding…" : "Add to question bank"}
              </Button>
            )
          ) : null}
          <Button size="sm" variant="ghost" onClick={onAddAfter}>
            <Plus aria-hidden="true" /> Add one after this
          </Button>
        </div>
      ) : null}
    </article>
  );
}

function AddForm({
  extractionId,
  paperId,
  after,
  page,
  onDone,
}: {
  extractionId: string;
  paperId: string;
  after: number | null;
  page: number | null;
  onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<ExtractionItemForm>({ number: "", text: "", marks: "" });
  const [errors, setErrors] = useState<ItemErrors>({});
  const [problem, setProblem] = useState<string | null>(null);
  const add = useMutation({
    mutationFn: () => addExtractionItem(extractionId, after, page, form),
    onMutate: () => setProblem(null),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["paper-extraction", paperId] });
      onDone();
    },
    onError: (e) => setProblem(extractionProblem(e)),
  });
  const id = `extraction-add-${after ?? "end"}`;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const found = validateItem(form);
    setErrors(found);
    if (Object.keys(found).length === 0) add.mutate();
  }

  return (
    <form onSubmit={submit} noValidate className="extraction-edit" aria-label="Add a question">
      <FormField id={`${id}-number`} label="Number" error={errors.number}>
        <Input
          value={form.number}
          maxLength={30}
          onChange={(e) => setForm({ ...form, number: e.currentTarget.value })}
        />
      </FormField>
      <FormField id={`${id}-text`} label="Question text" error={errors.text} required>
        <Textarea
          rows={4}
          value={form.text}
          onChange={(e) => setForm({ ...form, text: e.currentTarget.value })}
        />
      </FormField>
      <FormField id={`${id}-marks`} label="Marks" error={errors.marks}>
        <Input
          inputMode="numeric"
          maxLength={3}
          value={form.marks}
          onChange={(e) => setForm({ ...form, marks: e.currentTarget.value })}
        />
      </FormField>
      {problem ? (
        <p className="form-error" role="alert">
          {problem}
        </p>
      ) : null}
      <div className="resource-actions">
        <Button type="submit" size="sm" disabled={add.isPending}>
          {add.isPending ? "Adding…" : "Add question"}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
