import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { BookMarked } from "lucide-react";
import { useState } from "react";

import { AppShell } from "@/components/app-shell/app-shell";
import { FormField } from "@/components/design/form-field";
import { SectionHeader } from "@/components/design/page-header";
import { EmptyState, ErrorState, LoadingState } from "@/components/design/states";
import { StatusPill } from "@/components/design/status-pill";
import { SchoolSwitcher } from "@/components/school/school-switcher";
import { useCurrentSchool } from "@/components/school/use-current-school";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  ITEM_KINDS,
  LICENCES,
  licenceLabel,
  licenceProblems,
  libraryErrorMessage,
  type ContentLicence,
  type LicenceField,
  type LicenceForm,
} from "@/domain/library";
import { resourceContext } from "@/domain/resources";
import {
  listLibrary,
  setItemApproved,
  setItemLicence,
  type LibraryFilter,
  type LibraryItem,
} from "@/lib/library";
import { listResourceTargets } from "@/lib/resources";

type Area = "teacher" | "school_admin";

const LINKS: Record<Area, { resources: string; papers: string }> = {
  teacher: { resources: "/teach/resources", papers: "/teach/papers" },
  school_admin: { resources: "/school/resources", papers: "/school/papers" },
};

/**
 * Library (P5-11): the school's approved resources and past papers, searchable
 * by grade, subject, topic, type and year, with each item's licence. Admins
 * approve items; owners record where they come from.
 */
export function LibraryPage({ area }: { area: Area }) {
  const { schools, current, choose, isLoading, isError, refetch } = useCurrentSchool(
    area === "teacher" ? "teacher" : "school_admin",
  );
  return (
    <AppShell
      role={area}
      eyebrow={area === "teacher" ? "TEACHING WORKSPACE" : "SCHOOL ADMINISTRATION"}
      title="Library"
      description="The school's approved resources and past papers, with licences. Publish what you find to your classes from Resources."
      topbarExtras={<SchoolSwitcher schools={schools} current={current} onChoose={choose} />}
    >
      {isLoading ? (
        <LoadingState label="Loading your school…" rows={2} />
      ) : isError ? (
        <ErrorState title="Your school didn't load" onRetry={() => void refetch()} />
      ) : !current ? (
        <EmptyState
          icon={BookMarked}
          title="No school linked to your account yet"
          description="Your school's library appears here once you're a member of a school."
        />
      ) : (
        <Library
          key={current.institutionId}
          area={area}
          institutionId={current.institutionId}
          admin={current.role === "school_admin"}
        />
      )}
    </AppShell>
  );
}

const EMPTY_FILTER: LibraryFilter = {
  status: "approved",
  query: "",
  gradeCode: null,
  subjectCode: null,
  kind: null,
  year: null,
};

function Library({
  area,
  institutionId,
  admin,
}: {
  area: Area;
  institutionId: string;
  admin: boolean;
}) {
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState<LibraryFilter>(EMPTY_FILTER);
  const [search, setSearch] = useState("");
  const [year, setYear] = useState("");
  const [licensing, setLicensing] = useState<LibraryItem | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const items = useQuery({
    queryKey: ["library", institutionId, filter],
    queryFn: () => listLibrary(institutionId, filter),
    retry: false,
  });
  const targets = useQuery({
    queryKey: ["resource-targets", institutionId],
    queryFn: () => listResourceTargets(institutionId),
    retry: false,
  });
  const refresh = () =>
    void queryClient.invalidateQueries({ queryKey: ["library", institutionId] });

  const approve = useMutation({
    mutationFn: ({ item, approved }: { item: LibraryItem; approved: boolean }) =>
      setItemApproved(item.itemKind, item.id, approved),
    onSuccess: (_x, { item, approved }) => {
      setNotice(
        approved
          ? `${item.title} added to the library.`
          : `${item.title} taken out of the library.`,
      );
      refresh();
    },
    onError: (error) => setNotice(libraryErrorMessage(error)),
  });

  const grades = new Map<string, string>();
  const subjects = new Map<string, string>();
  for (const t of [...(targets.data ?? []), ...(items.data ?? [])]) {
    grades.set(t.gradeCode, t.gradeLabel);
    subjects.set(t.subjectCode, t.subjectName);
  }
  const list = items.data ?? [];

  return (
    <>
      <div className="segmented-control library-tabs" role="tablist" aria-label="Library">
        {(["approved", "waiting"] as const).map((status) => (
          <Button
            key={status}
            role="tab"
            aria-selected={filter.status === status}
            variant={filter.status === status ? "secondary" : "ghost"}
            size="sm"
            onClick={() => setFilter({ ...filter, status })}
          >
            {status === "approved"
              ? "Approved library"
              : admin
                ? "Waiting for approval"
                : "My items not yet approved"}
          </Button>
        ))}
      </div>

      <form
        className="workspace-panel resource-toolbar"
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          const y = Number(year.trim());
          setFilter({ ...filter, query: search, year: /^\d{4}$/.test(year.trim()) ? y : null });
        }}
      >
        <FormField id="library-search" label="Search">
          <Input
            type="search"
            value={search}
            placeholder="Title, topic or source"
            onChange={(e) => setSearch(e.currentTarget.value)}
          />
        </FormField>
        <FormField id="library-grade" label="Grade">
          <select
            className="native-select"
            value={filter.gradeCode ?? ""}
            onChange={(e) => setFilter({ ...filter, gradeCode: e.currentTarget.value || null })}
          >
            <option value="">All grades</option>
            {[...grades].sort().map(([code, label]) => (
              <option key={code} value={code}>
                {label}
              </option>
            ))}
          </select>
        </FormField>
        <FormField id="library-subject" label="Subject">
          <select
            className="native-select"
            value={filter.subjectCode ?? ""}
            onChange={(e) => setFilter({ ...filter, subjectCode: e.currentTarget.value || null })}
          >
            <option value="">All subjects</option>
            {[...subjects]
              .sort((a, b) => a[1].localeCompare(b[1]))
              .map(([code, name]) => (
                <option key={code} value={code}>
                  {name}
                </option>
              ))}
          </select>
        </FormField>
        <FormField id="library-kind" label="Type">
          <select
            className="native-select"
            value={filter.kind ?? ""}
            onChange={(e) => setFilter({ ...filter, kind: e.currentTarget.value || null })}
          >
            <option value="">All types</option>
            {ITEM_KINDS.map((k) => (
              <option key={k.value} value={k.value}>
                {k.label}
              </option>
            ))}
          </select>
        </FormField>
        <FormField id="library-year" label="Year">
          <Input
            inputMode="numeric"
            maxLength={4}
            value={year}
            placeholder="Any"
            onChange={(e) => setYear(e.currentTarget.value)}
          />
        </FormField>
        <Button type="submit" variant="outline">
          Search
        </Button>
      </form>

      {notice ? (
        <p className="form-message" role="status">
          {notice}
        </p>
      ) : null}

      {licensing ? (
        <LicenceDialog
          item={licensing}
          onClose={(saved) => {
            setLicensing(null);
            if (saved) {
              setNotice("Licence details saved.");
              refresh();
            }
          }}
        />
      ) : null}

      <section className="workspace-panel" aria-labelledby="library-heading">
        <SectionHeader
          eyebrow={filter.status === "approved" ? "LIBRARY" : "WAITING"}
          title={
            <span id="library-heading">
              {filter.status === "approved"
                ? "Approved resources and past papers"
                : "Not yet approved"}
            </span>
          }
        />
        {items.isLoading ? (
          <LoadingState label="Loading the library…" rows={3} />
        ) : items.isError ? (
          <ErrorState
            title="The library didn't load"
            description={libraryErrorMessage(items.error)}
            onRetry={() => void items.refetch()}
          />
        ) : list.length === 0 ? (
          <EmptyState
            icon={BookMarked}
            title={filter.status === "approved" ? "Nothing in the library yet" : "Nothing waiting"}
            description={
              filter.status === "approved"
                ? "School admins add resources and past papers once their licence is recorded."
                : "Everything is approved."
            }
          />
        ) : (
          <ul className="resource-items" aria-label="Library items">
            {list.map((item) => (
              <li
                key={`${item.itemKind}-${item.id}`}
                className="resource-item"
                aria-label={item.title}
              >
                <div className="resource-item-main">
                  <strong>{item.title}</strong>
                  <span className="resource-meta">
                    {resourceContext([
                      item.itemKind === "paper"
                        ? "Past paper"
                        : ITEM_KINDS.find((k) => k.value === item.kind)?.label,
                      item.gradeLabel,
                      item.subjectName,
                      item.topic,
                      item.examYear ? String(item.examYear) : null,
                      item.paperLabel,
                    ])}
                  </span>
                  <span className="resource-meta">
                    {licenceLabel(item.licence)}
                    {item.copyrightHolder ? ` · © ${item.copyrightHolder}` : ""}
                    {item.licenceNote ? ` · ${item.licenceNote}` : ""}
                  </span>
                  <span className="resource-meta">
                    Added by {item.isMine ? "you" : item.ownerName}
                  </span>
                </div>
                <div className="resource-item-side">
                  {item.approvedAt ? <StatusPill tone="success">Approved</StatusPill> : null}
                  {!item.licence ? <StatusPill tone="warning">Licence needed</StatusPill> : null}
                  <Button size="sm" variant="outline" asChild>
                    <Link
                      to={item.itemKind === "paper" ? LINKS[area].papers : LINKS[area].resources}
                      search={item.itemKind === "paper" ? { paper: item.id } : {}}
                    >
                      Open <span className="sr-only">{item.title}</span>
                    </Link>
                  </Button>
                  {item.isMine || admin ? (
                    <Button size="sm" variant="ghost" onClick={() => setLicensing(item)}>
                      Licence <span className="sr-only">for {item.title}</span>
                    </Button>
                  ) : null}
                  {admin ? (
                    <Button
                      size="sm"
                      variant={item.approvedAt ? "ghost" : "default"}
                      disabled={approve.isPending || (!item.approvedAt && !item.licence)}
                      onClick={() => approve.mutate({ item, approved: !item.approvedAt })}
                    >
                      {item.approvedAt ? "Take out" : "Approve"}{" "}
                      <span className="sr-only">{item.title}</span>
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

function LicenceDialog({
  item,
  onClose,
}: {
  item: LibraryItem;
  onClose: (saved: boolean) => void;
}) {
  const [form, setForm] = useState<LicenceForm>({
    licence: item.licence ?? "",
    holder: item.copyrightHolder ?? "",
    note: item.licenceNote ?? "",
  });
  const [errors, setErrors] = useState<Partial<Record<LicenceField, string>>>({});
  const [message, setMessage] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: () => setItemLicence(item.itemKind, item.id, form),
    onSuccess: () => onClose(true),
    onError: (error) => setMessage(libraryErrorMessage(error)),
  });

  return (
    <section className="workspace-panel dashboard-panel" aria-labelledby="licence-heading">
      <SectionHeader
        eyebrow="LICENCE"
        title={<span id="licence-heading">Where “{item.title}” comes from</span>}
      />
      <p className="people-note">
        {item.approvedAt
          ? "Changing these details takes it out of the library until an admin approves it again."
          : "An admin can approve it once this is recorded."}
      </p>
      <form
        className="resource-form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          setMessage(null);
          const found = licenceProblems(form);
          setErrors(found);
          if (Object.keys(found).length === 0) save.mutate();
        }}
      >
        <FormField
          id="licence-type"
          label="Licence"
          required
          error={errors.licence}
          hint={LICENCES.find((l) => l.value === form.licence)?.hint}
        >
          <select
            className="native-select"
            value={form.licence}
            onChange={(e) =>
              setForm({ ...form, licence: e.currentTarget.value as ContentLicence | "" })
            }
          >
            <option value="">Choose…</option>
            {LICENCES.map((l) => (
              <option key={l.value} value={l.value}>
                {l.label}
              </option>
            ))}
          </select>
        </FormField>
        <FormField
          id="licence-holder"
          label="Copyright holder"
          required
          error={errors.holder}
          hint="For example: Department of Basic Education, or the teacher's name."
        >
          <Input
            value={form.holder}
            maxLength={150}
            onChange={(e) => setForm({ ...form, holder: e.currentTarget.value })}
          />
        </FormField>
        <FormField
          id="licence-note"
          label="Note"
          error={errors.note}
          hint="What the permission covers, or where the item came from."
        >
          <Textarea
            rows={2}
            maxLength={500}
            value={form.note}
            onChange={(e) => setForm({ ...form, note: e.currentTarget.value })}
          />
        </FormField>
        {message ? (
          <p className="form-message" role="alert">
            {message}
          </p>
        ) : null}
        <div className="resource-form-actions">
          <Button type="submit" disabled={save.isPending}>
            Save licence
          </Button>
          <Button type="button" variant="ghost" onClick={() => onClose(false)}>
            Cancel
          </Button>
        </div>
      </form>
    </section>
  );
}
