import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, FolderPlus, Library, Plus } from "lucide-react";
import { useState, type FormEvent } from "react";

import { AppShell } from "@/components/app-shell/app-shell";
import { FormField } from "@/components/design/form-field";
import { SectionHeader } from "@/components/design/page-header";
import { EmptyState, ErrorState, LoadingState } from "@/components/design/states";
import { StatusPill } from "@/components/design/status-pill";
import { SchoolSwitcher } from "@/components/school/school-switcher";
import { useCurrentSchool } from "@/components/school/use-current-school";

import { FileButton } from "./file-button";
import { NotesButton } from "./notes-button";
import { PublishDialog } from "./publish-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { auditWhen } from "@/domain/audit";
import { ALLOWED_FILES_TEXT, FILE_ACCEPT, uploadErrorMessage } from "@/domain/files";
import { NOTES_MAX, publishErrorMessage } from "@/domain/publishing";
import { checkFile, FileCheckError, setResourceFile, uploadLearningFile } from "@/lib/files";
import {
  getResourceNotes,
  listPublicationSummary,
  setResourceNotes,
  type PublicationSummary,
} from "@/lib/publishing";
import {
  AUDIENCE_LABELS,
  AUDIENCE_TONES,
  EMPTY_RESOURCE,
  kindLabel,
  RESOURCE_FIELD_MESSAGES,
  RESOURCE_KINDS,
  resourceContext,
  resourceProblem,
  targetKey,
  validateResource,
  type ResourceAudience,
  type ResourceErrors,
  type ResourceForm,
  type ResourceKind,
  type ResourceTarget,
} from "@/domain/resources";
import {
  listResourceFolders,
  listResourceTargets,
  listSchoolResources,
  saveResource,
  saveResourceFolder,
  setResourceArchived,
  type ResourceFilter,
  type ResourceFolder,
  type SchoolResource,
} from "@/lib/resources";

type Area = "teacher" | "school_admin";

const AREA_TEXT: Record<Area, { eyebrow: string; description: string }> = {
  teacher: {
    eyebrow: "TEACHING WORKSPACE",
    description:
      "Your school's library of notes, worksheets and past papers. Add material for the grades and subjects you teach.",
  },
  school_admin: {
    eyebrow: "SCHOOL ADMINISTRATION",
    description:
      "Your school's library of notes, worksheets and past papers, organised by folder, grade, subject and topic.",
  },
};

const EMPTY_FILTER: ResourceFilter = {
  query: "",
  gradeCode: null,
  subjectCode: null,
  folderId: null,
  archived: false,
};

/**
 * The staff resource library (P5-01): Teaching → Resources and School →
 * Resources. The database decides what each person may add, edit and see.
 */
export function ResourceLibraryPage({ area }: { area: Area }) {
  const role = area === "teacher" ? "teacher" : "school_admin";
  const { schools, current, choose, isLoading, isError, refetch } = useCurrentSchool(role);

  return (
    <AppShell
      role={area}
      eyebrow={AREA_TEXT[area].eyebrow}
      title="Learning resources"
      description={AREA_TEXT[area].description}
      topbarExtras={<SchoolSwitcher schools={schools} current={current} onChoose={choose} />}
    >
      {isLoading ? (
        <LoadingState label="Loading your school…" rows={2} />
      ) : isError ? (
        <ErrorState title="Your school didn't load" onRetry={() => void refetch()} />
      ) : !current ? (
        <EmptyState
          icon={Library}
          title="No school linked to your account yet"
          description="Your school's library appears here once you're a member of a school."
        />
      ) : (
        <ResourceLibrary institutionId={current.institutionId} key={current.institutionId} />
      )}
    </AppShell>
  );
}

function ResourceLibrary({ institutionId }: { institutionId: string }) {
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState<ResourceFilter>(EMPTY_FILTER);
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<SchoolResource | "new" | null>(null);
  const [addingFolder, setAddingFolder] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [publishing, setPublishing] = useState<SchoolResource | null>(null);

  const summary = useQuery({
    queryKey: ["publication-summary", institutionId],
    queryFn: () => listPublicationSummary(institutionId),
    retry: false,
  });
  const published = new Map<string, PublicationSummary>(
    (summary.data ?? []).map((x) => [x.resourceId, x]),
  );

  const resources = useQuery({
    queryKey: ["school-resources", institutionId, filter],
    queryFn: () => listSchoolResources(institutionId, filter),
    retry: false,
  });
  const folders = useQuery({
    queryKey: ["resource-folders", institutionId],
    queryFn: () => listResourceFolders(institutionId),
    retry: false,
  });
  const targets = useQuery({
    queryKey: ["resource-targets", institutionId],
    queryFn: () => listResourceTargets(institutionId),
    retry: false,
  });

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["school-resources", institutionId] });
    void queryClient.invalidateQueries({ queryKey: ["resource-folders", institutionId] });
    void queryClient.invalidateQueries({ queryKey: ["publication-summary", institutionId] });
    void queryClient.invalidateQueries({ queryKey: ["resource-notes"] });
  };

  const archive = useMutation({
    mutationFn: ({ id, archived }: { id: string; archived: boolean }) =>
      setResourceArchived(id, archived),
    onSuccess: (_changed, { archived }) => {
      setNotice(archived ? "Resource archived." : "Resource restored.");
      refresh();
    },
    onError: (error) => {
      const problem = resourceProblem(error);
      setNotice("message" in problem ? problem.message : RESOURCE_FIELD_MESSAGES[problem.field]);
    },
  });

  const grades = uniqueBy(targetsOrResources(targets.data, resources.data), "gradeCode");
  const subjects = uniqueBy(targetsOrResources(targets.data, resources.data), "subjectCode");
  const canAdd = (targets.data?.length ?? 0) > 0;
  const list = resources.data ?? [];

  return (
    <>
      <section className="workspace-panel resource-toolbar" aria-label="Find resources">
        <form
          className="resource-search"
          role="search"
          onSubmit={(e) => {
            e.preventDefault();
            setFilter({ ...filter, query: search });
          }}
        >
          <FormField id="resource-search" label="Search">
            <Input
              type="search"
              value={search}
              placeholder="Title, description or topic"
              onChange={(e) => setSearch(e.currentTarget.value)}
            />
          </FormField>
          <Button type="submit" variant="outline">
            Search
          </Button>
        </form>
        <FormField id="resource-grade" label="Grade">
          <select
            className="native-select"
            value={filter.gradeCode ?? ""}
            onChange={(e) => setFilter({ ...filter, gradeCode: e.currentTarget.value || null })}
          >
            <option value="">All grades</option>
            {grades.map((g) => (
              <option key={g.gradeCode} value={g.gradeCode}>
                {g.gradeLabel}
              </option>
            ))}
          </select>
        </FormField>
        <FormField id="resource-subject" label="Subject">
          <select
            className="native-select"
            value={filter.subjectCode ?? ""}
            onChange={(e) => setFilter({ ...filter, subjectCode: e.currentTarget.value || null })}
          >
            <option value="">All subjects</option>
            {subjects.map((s) => (
              <option key={s.subjectCode} value={s.subjectCode}>
                {s.subjectName}
              </option>
            ))}
          </select>
        </FormField>
        <FormField id="resource-folder" label="Folder">
          <select
            className="native-select"
            value={filter.folderId ?? ""}
            onChange={(e) => setFilter({ ...filter, folderId: e.currentTarget.value || null })}
          >
            <option value="">All folders</option>
            {(folders.data ?? []).map((f) => (
              <option key={f.id} value={f.id}>
                {f.name} ({f.resourceCount})
              </option>
            ))}
          </select>
        </FormField>
        <label className="resource-archived-toggle">
          <input
            type="checkbox"
            checked={filter.archived}
            onChange={(e) => setFilter({ ...filter, archived: e.currentTarget.checked })}
          />
          Show archived
        </label>
      </section>

      <div className="resource-actions">
        {canAdd ? (
          <>
            <Button
              onClick={() => {
                setEditing("new");
                setNotice(null);
              }}
            >
              <Plus aria-hidden="true" />
              Add a resource
            </Button>
            <Button variant="outline" onClick={() => setAddingFolder((v) => !v)}>
              <FolderPlus aria-hidden="true" />
              New folder
            </Button>
          </>
        ) : targets.isSuccess ? (
          <p className="people-note">
            You can add material once you're assigned to teach a class and subject.
          </p>
        ) : null}
      </div>
      {notice ? (
        <p className="form-message" role="status">
          {notice}
        </p>
      ) : null}

      {addingFolder ? (
        <FolderForm
          institutionId={institutionId}
          targets={targets.data ?? []}
          onDone={(message) => {
            setAddingFolder(false);
            if (message) setNotice(message);
            refresh();
          }}
        />
      ) : null}

      {editing ? (
        <ResourceEditor
          institutionId={institutionId}
          resource={editing === "new" ? null : editing}
          targets={targets.data ?? []}
          folders={folders.data ?? []}
          onDone={(message) => {
            setEditing(null);
            if (message) setNotice(message);
            refresh();
          }}
        />
      ) : null}

      {publishing ? (
        <PublishDialog
          resourceId={publishing.id}
          title={publishing.title}
          onClose={(changed) => {
            setPublishing(null);
            if (changed) refresh();
          }}
        />
      ) : null}

      <section className="workspace-panel" aria-labelledby="resource-list-heading">
        <SectionHeader
          eyebrow={filter.archived ? "ARCHIVED" : "LIBRARY"}
          title={
            <span id="resource-list-heading">
              {filter.archived ? "Archived resources" : "Resources"}
            </span>
          }
        />
        {resources.isLoading ? (
          <LoadingState label="Loading resources…" rows={3} />
        ) : resources.isError ? (
          <ErrorState
            title="The library didn't load"
            description={problemText(resources.error)}
            onRetry={() => void resources.refetch()}
          />
        ) : list.length === 0 ? (
          <EmptyState
            icon={Library}
            title={filter.archived ? "Nothing archived" : "No resources found"}
            description={
              filter.query || filter.gradeCode || filter.subjectCode || filter.folderId
                ? "Nothing matches these filters."
                : "Add notes, worksheets and past papers for your classes."
            }
          />
        ) : (
          <ul className="resource-items" aria-label="Resources">
            {list.map((r) => (
              <li key={r.id} className="resource-item" aria-label={r.title}>
                <div className="resource-item-main">
                  <strong>{r.title}</strong>
                  <span className="resource-meta">
                    {resourceContext([kindLabel(r.kind), r.gradeLabel, r.subjectName, r.topic])}
                  </span>
                  {r.description ? <span className="resource-desc">{r.description}</span> : null}
                  {r.audience === "learners" && !r.archived && summary.data?.length ? (
                    <span className="resource-meta">{publicationText(published.get(r.id))}</span>
                  ) : null}
                  <span className="resource-meta">
                    {resourceContext([
                      r.folderName ? `Folder: ${r.folderName}` : null,
                      `Added by ${r.isMine ? "you" : r.ownerName}`,
                      `Updated ${auditWhen(r.updatedAt)}`,
                    ])}
                  </span>
                </div>
                <div className="resource-item-side">
                  <StatusPill tone={AUDIENCE_TONES[r.audience]}>
                    {AUDIENCE_LABELS[r.audience]}
                  </StatusPill>
                  {published.get(r.id)?.hasNotes ? (
                    <NotesButton resourceId={r.id} title={r.title} />
                  ) : null}
                  {r.file ? <FileButton file={r.file} title={r.title} /> : null}
                  {r.audience === "learners" && !r.archived ? (
                    <Button size="sm" onClick={() => setPublishing(r)}>
                      Publish <span className="sr-only">{r.title}</span>
                    </Button>
                  ) : null}
                  {r.linkUrl ? (
                    <a
                      className="dashboard-link"
                      href={r.linkUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Open link <ExternalLink aria-hidden="true" className="inline-icon" />
                    </a>
                  ) : null}
                  {r.canEdit && !r.archived ? (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setEditing(r);
                        setNotice(null);
                      }}
                    >
                      Edit <span className="sr-only">{r.title}</span>
                    </Button>
                  ) : null}
                  {r.canEdit ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={archive.isPending}
                      onClick={() => archive.mutate({ id: r.id, archived: !r.archived })}
                    >
                      {r.archived ? "Restore" : "Archive"}{" "}
                      <span className="sr-only">{r.title}</span>
                    </Button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

/** "Published to 9A · Scheduled for 9B", or that nobody can see it yet. */
function publicationText(summary: PublicationSummary | undefined): string {
  const parts = [
    summary?.liveClasses.length ? `Published to ${summary.liveClasses.join(", ")}` : null,
    summary?.scheduledClasses.length
      ? `Scheduled for ${summary.scheduledClasses.join(", ")}`
      : null,
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : "Not published to any class yet";
}

function problemText(error: unknown): string {
  const problem = resourceProblem(error);
  return "message" in problem ? problem.message : RESOURCE_FIELD_MESSAGES[problem.field];
}

/** Grades and subjects to filter by: what the person can add, plus what's in the list. */
function targetsOrResources(
  targets: readonly ResourceTarget[] | undefined,
  resources: readonly SchoolResource[] | undefined,
): ResourceTarget[] {
  return [
    ...(targets ?? []),
    ...(resources ?? []).map((r) => ({
      gradeCode: r.gradeCode,
      gradeLabel: r.gradeLabel,
      subjectCode: r.subjectCode,
      subjectName: r.subjectName,
    })),
  ];
}

function uniqueBy<K extends "gradeCode" | "subjectCode">(rows: ResourceTarget[], key: K) {
  const seen = new Map<string, ResourceTarget>();
  for (const row of rows) if (!seen.has(row[key])) seen.set(row[key], row);
  const list = [...seen.values()];
  return key === "subjectCode"
    ? list.sort((a, b) => a.subjectName.localeCompare(b.subjectName))
    : list;
}

function ResourceEditor({
  institutionId,
  resource,
  targets,
  folders,
  onDone,
}: {
  institutionId: string;
  resource: SchoolResource | null;
  targets: readonly ResourceTarget[];
  folders: readonly ResourceFolder[];
  onDone: (message: string | null) => void;
}) {
  const [form, setForm] = useState<ResourceForm>(
    resource
      ? {
          title: resource.title,
          description: resource.description ?? "",
          kind: resource.kind,
          target: targetKey(resource.gradeCode, resource.subjectCode),
          topic: resource.topic ?? "",
          linkUrl: resource.linkUrl ?? "",
          audience: resource.audience,
          folderId: resource.folderId ?? "",
        }
      : EMPTY_RESOURCE,
  );
  const [errors, setErrors] = useState<ResourceErrors>({});
  const [message, setMessage] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [removeFile, setRemoveFile] = useState(false);
  // Notes load separately (P5-04); null means "not changed".
  const [notes, setNotes] = useState<string | null>(null);
  const savedNotes = useQuery({
    queryKey: ["resource-notes", resource?.id],
    enabled: Boolean(resource),
    queryFn: () => getResourceNotes(resource!.id),
    retry: false,
  });

  const save = useMutation({
    mutationFn: async () => {
      const id = await saveResource(institutionId, resource?.id ?? null, form);
      // The resource is saved first, so a failed upload never loses the details.
      if (notes !== null && notes.trim() !== (savedNotes.data ?? "")) {
        try {
          await setResourceNotes(id, notes);
        } catch (error) {
          throw Object.assign(new Error("notes"), { notesStep: true, cause: error });
        }
      }
      try {
        if (file) {
          const uploaded = await uploadLearningFile(institutionId, file);
          await setResourceFile(id, uploaded.id);
        } else if (removeFile && resource?.file) {
          await setResourceFile(id, null);
        }
      } catch (error) {
        throw Object.assign(new Error("file"), { fileStep: true, cause: error });
      }
      return id;
    },
    onSuccess: () =>
      onDone(
        resource
          ? "Changes saved."
          : `${form.title.trim()} added.${
              form.audience === "learners" ? " Publish it so learners can see it." : ""
            }`,
      ),
    onError: (error) => {
      if ((error as { notesStep?: boolean }).notesStep) {
        onDone(
          `The details were saved, but the notes weren't: ${publishErrorMessage(
            (error as { cause?: unknown }).cause,
          )}`,
        );
        return;
      }
      const fileStep = (error as { fileStep?: boolean; cause?: unknown }).fileStep;
      if (fileStep) {
        const cause = (error as { cause?: unknown }).cause;
        onDone(
          `The details were saved, but the file wasn't attached: ${
            cause instanceof FileCheckError ? cause.message : uploadErrorMessage(cause)
          }`,
        );
        return;
      }
      const problem = resourceProblem(error);
      if ("field" in problem)
        setErrors({ [problem.field]: RESOURCE_FIELD_MESSAGES[problem.field] });
      else setMessage(problem.message);
    },
  });

  async function chooseFile(chosen: File | null) {
    setFile(null);
    setFileError(null);
    if (!chosen) return;
    try {
      await checkFile(chosen);
      setFile(chosen);
      setRemoveFile(false);
    } catch (error) {
      setFileError(error instanceof FileCheckError ? error.message : uploadErrorMessage(error));
    }
  }

  // The grade and subject being edited stays choosable even if no longer taught.
  const options = [...targets];
  if (resource && !options.some((t) => targetKey(t.gradeCode, t.subjectCode) === form.target)) {
    options.unshift({
      gradeCode: resource.gradeCode,
      gradeLabel: resource.gradeLabel,
      subjectCode: resource.subjectCode,
      subjectName: resource.subjectName,
    });
  }
  const chosen = form.target.split("|");
  const folderOptions = folders.filter(
    (f) => f.gradeCode === null || (f.gradeCode === chosen[0] && f.subjectCode === chosen[1]),
  );

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage(null);
    const found = validateResource(form);
    setErrors(found);
    if (Object.keys(found).length === 0) save.mutate();
  }

  const set = <K extends keyof ResourceForm>(key: K, value: ResourceForm[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  return (
    <section className="workspace-panel" aria-labelledby="resource-editor-heading">
      <SectionHeader
        eyebrow={resource ? "EDIT" : "NEW"}
        title={
          <span id="resource-editor-heading">
            {resource ? `Edit ${resource.title}` : "Add a resource"}
          </span>
        }
      />
      <form className="resource-form" onSubmit={submit} noValidate>
        <FormField id="resource-title" label="Title" required error={errors.title}>
          <Input value={form.title} onChange={(e) => set("title", e.currentTarget.value)} />
        </FormField>
        <FormField id="resource-kind" label="Type">
          <select
            className="native-select"
            value={form.kind}
            onChange={(e) => set("kind", e.currentTarget.value as ResourceKind)}
          >
            {RESOURCE_KINDS.map((k) => (
              <option key={k.value} value={k.value}>
                {k.label}
              </option>
            ))}
          </select>
        </FormField>
        <FormField
          id="resource-target"
          label="Grade and subject"
          required
          error={errors.subject}
          hint="Only the grades and subjects you can add material for."
        >
          <select
            className="native-select"
            value={form.target}
            onChange={(e) => {
              set("target", e.currentTarget.value);
              set("folderId", "");
            }}
          >
            <option value="">Choose…</option>
            {options.map((t) => (
              <option
                key={targetKey(t.gradeCode, t.subjectCode)}
                value={targetKey(t.gradeCode, t.subjectCode)}
              >
                {t.gradeLabel} · {t.subjectName}
              </option>
            ))}
          </select>
        </FormField>
        <FormField
          id="resource-topic"
          label="Topic"
          error={errors.topic}
          hint="For example: Algebra"
        >
          <Input value={form.topic} onChange={(e) => set("topic", e.currentTarget.value)} />
        </FormField>
        <FormField
          id="resource-link"
          label="Link"
          error={errors.link_url}
          hint="A web address for the material, if it's online."
        >
          <Input
            type="url"
            inputMode="url"
            value={form.linkUrl}
            placeholder="https://"
            onChange={(e) => set("linkUrl", e.currentTarget.value)}
          />
        </FormField>
        <FormField
          id="resource-file"
          label="File"
          error={fileError}
          hint={
            resource?.file && !removeFile && !file
              ? `Attached: ${resource.file.name}. Choose another file to replace it.`
              : `${ALLOWED_FILES_TEXT}. Files are private to your school and its learners.`
          }
        >
          <input
            type="file"
            className="file-input"
            accept={FILE_ACCEPT}
            onChange={(e) => void chooseFile(e.currentTarget.files?.[0] ?? null)}
          />
        </FormField>
        {resource?.file && !file ? (
          <label className="resource-archived-toggle">
            <input
              type="checkbox"
              checked={removeFile}
              onChange={(e) => setRemoveFile(e.currentTarget.checked)}
            />
            Remove the attached file
          </label>
        ) : null}
        <FormField id="resource-folder-choice" label="Folder" error={errors.folder}>
          <select
            className="native-select"
            value={form.folderId}
            onChange={(e) => set("folderId", e.currentTarget.value)}
          >
            <option value="">No folder</option>
            {folderOptions.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        </FormField>
        <FormField id="resource-audience" label="Who can see it">
          <select
            className="native-select"
            value={form.audience}
            onChange={(e) => set("audience", e.currentTarget.value as ResourceAudience)}
          >
            <option value="learners">Learners, once you publish it to their class</option>
            <option value="staff">Staff only (for example memos)</option>
          </select>
        </FormField>
        <FormField
          id="resource-notes"
          label="Notes"
          hint="Write notes learners can read in the app. Plain text."
        >
          <Textarea
            rows={6}
            maxLength={NOTES_MAX}
            value={notes ?? savedNotes.data ?? ""}
            disabled={Boolean(resource) && savedNotes.isLoading}
            onChange={(e) => setNotes(e.currentTarget.value)}
          />
        </FormField>
        <FormField id="resource-description" label="Description" error={errors.description}>
          <Textarea
            rows={3}
            value={form.description}
            onChange={(e) => set("description", e.currentTarget.value)}
          />
        </FormField>
        {message ? (
          <p className="form-message" role="alert">
            {message}
          </p>
        ) : null}
        <div className="resource-form-actions">
          <Button type="submit" disabled={save.isPending}>
            {save.isPending ? "Saving…" : resource ? "Save changes" : "Add resource"}
          </Button>
          <Button type="button" variant="ghost" onClick={() => onDone(null)}>
            Cancel
          </Button>
        </div>
      </form>
    </section>
  );
}

function FolderForm({
  institutionId,
  targets,
  onDone,
}: {
  institutionId: string;
  targets: readonly ResourceTarget[];
  onDone: (message: string | null) => void;
}) {
  const [name, setName] = useState("");
  const [target, setTarget] = useState("");
  const [error, setError] = useState<{ field: "name" | "subject" | null; text: string } | null>(
    null,
  );
  const save = useMutation({
    mutationFn: () => saveResourceFolder(institutionId, name, target),
    onSuccess: () => onDone(`Folder ${name.trim()} created.`),
    onError: (e) => {
      const problem = resourceProblem(e);
      if ("field" in problem) {
        const field = problem.field === "name" ? "name" : "subject";
        setError({ field, text: RESOURCE_FIELD_MESSAGES[problem.field] });
      } else setError({ field: null, text: problem.message });
    },
  });

  return (
    <section className="workspace-panel" aria-labelledby="folder-form-heading">
      <SectionHeader eyebrow="NEW" title={<span id="folder-form-heading">New folder</span>} />
      <form
        className="resource-form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim().length < 2) {
            setError({ field: "name", text: RESOURCE_FIELD_MESSAGES.name });
            return;
          }
          setError(null);
          save.mutate();
        }}
      >
        <FormField
          id="folder-name"
          label="Folder name"
          required
          error={error?.field === "name" ? error.text : null}
        >
          <Input value={name} onChange={(e) => setName(e.currentTarget.value)} />
        </FormField>
        <FormField
          id="folder-target"
          label="Grade and subject"
          error={error?.field === "subject" ? error.text : null}
          hint="Teachers choose one they teach. School admins can leave it open for any material."
        >
          <select
            className="native-select"
            value={target}
            onChange={(e) => setTarget(e.currentTarget.value)}
          >
            <option value="">Any grade and subject</option>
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
        {error?.field === null ? (
          <p className="form-message" role="alert">
            {error.text}
          </p>
        ) : null}
        <div className="resource-form-actions">
          <Button type="submit" disabled={save.isPending}>
            {save.isPending ? "Creating…" : "Create folder"}
          </Button>
          <Button type="button" variant="ghost" onClick={() => onDone(null)}>
            Cancel
          </Button>
        </div>
      </form>
    </section>
  );
}
