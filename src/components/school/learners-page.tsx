import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { GraduationCap } from "lucide-react";
import { useState } from "react";

import { FormField } from "@/components/design/form-field";
import { SectionHeader } from "@/components/design/page-header";
import { EmptyState, ErrorState, LoadingState } from "@/components/design/states";
import { StatusPill } from "@/components/design/status-pill";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { relationshipLabel } from "@/domain/guardians";
import {
  categoryLabel,
  EMPTY_LEARNER,
  historyDetail,
  historyLabel,
  learnerError,
  learnerMatches,
  learningModeLabel,
  type LearnerForm,
} from "@/domain/learners";
import { LANGUAGES } from "@/domain/profile";
import { reasonProblem } from "@/domain/role-assignment";
import { formatDate } from "@/domain/school-settings";
import {
  getLearner,
  listLearners,
  registerLearner,
  setLearnerEnrolment,
  updateLearner,
  type LearnerDetail,
} from "@/lib/learners";

import { LearnerFormView } from "./learner-form";
import { ClassPanel } from "./class-panel";
import { LinkCodePanel } from "./link-code-panel";
import { SchoolShell } from "./school-shell";
import {
  gradeLabel,
  learnerKey,
  learnersKey,
  useLearnerOptions,
  type LearnerOptions,
} from "./use-learner-options";

const displayName = (l: { firstName: string; lastName: string; preferredName: string | null }) =>
  `${l.firstName}${l.preferredName ? ` (${l.preferredName})` : ""} ${l.lastName}`;

// ---------------------------------------------------------------------------
// School → Learners

export function LearnersPage() {
  return (
    <SchoolShell
      title="Learners"
      description="Register learners with their grade, subjects and parents. Each gets a learner number automatically."
    >
      {(school) => <LearnersBody institutionId={school.institutionId} />}
    </SchoolShell>
  );
}

function LearnersBody({ institutionId }: { institutionId: string }) {
  const learners = useQuery({
    queryKey: learnersKey(institutionId),
    retry: false,
    queryFn: () => listLearners(institutionId),
  });
  const options = useLearnerOptions(institutionId);
  const [search, setSearch] = useState("");
  const [grade, setGrade] = useState("");
  const [showWithdrawn, setShowWithdrawn] = useState(false);

  const all = learners.data ?? [];
  const list = all.filter(
    (l) =>
      (showWithdrawn || l.enrolled) &&
      (!grade || l.gradeCode === grade) &&
      learnerMatches(l, search),
  );
  const withdrawn = all.filter((l) => !l.enrolled).length;
  const grades = options.data?.allGrades ?? [];
  const gradesInUse = [...new Set(all.map((l) => l.gradeCode))];

  return (
    <>
      <div className="parents-toolbar">
        <FormField id="learners-search" label="Search">
          <Input
            type="search"
            placeholder="Name or learner number"
            value={search}
            onChange={(e) => setSearch(e.currentTarget.value)}
          />
        </FormField>
        <FormField id="learners-grade" label="Grade">
          <select
            className="native-select"
            value={grade}
            onChange={(e) => setGrade(e.currentTarget.value)}
          >
            <option value="">All grades</option>
            {grades
              .filter((g) => gradesInUse.includes(g.code))
              .map((g) => (
                <option key={g.code} value={g.code}>
                  {g.label}
                </option>
              ))}
          </select>
        </FormField>
        <Button asChild>
          <Link to="/school/learners/new">Register a learner</Link>
        </Button>
        <Button variant="outline" asChild>
          <Link to="/school/learners/import">Import from a spreadsheet</Link>
        </Button>
      </div>
      {withdrawn > 0 ? (
        <label className="learners-withdrawn-toggle">
          <input
            type="checkbox"
            checked={showWithdrawn}
            onChange={(e) => setShowWithdrawn(e.currentTarget.checked)}
          />
          Show withdrawn learners ({withdrawn})
        </label>
      ) : null}

      {learners.isLoading ? (
        <LoadingState label="Loading learners…" rows={4} />
      ) : learners.isError ? (
        <ErrorState
          title="Learners didn't load"
          description={learnerError(learners.error).message}
          onRetry={() => void learners.refetch()}
        />
      ) : list.length === 0 ? (
        <EmptyState
          icon={GraduationCap}
          title={all.length === 0 ? "No learners yet" : "No learners match"}
          description={
            all.length === 0
              ? "Register your first learner. Add their parents on the Parents page first, so you can link them."
              : "Check the spelling, try the learner number, or choose another grade."
          }
        />
      ) : (
        <ul className="school-list" aria-label="Learners">
          {list.map((l) => (
            <li
              key={l.id}
              className="workspace-panel school-row"
              aria-label={`${l.firstName} ${l.lastName}`}
            >
              <div className="school-row-main">
                <div>
                  <h2>
                    <Link
                      to="/school/learners/$learnerId"
                      params={{ learnerId: l.id }}
                      className="learner-link"
                    >
                      {displayName(l)}
                    </Link>
                  </h2>
                  <p className="people-note">
                    {[
                      l.learnerNumber,
                      gradeLabel(grades, l.gradeCode),
                      l.className ? `Class ${l.className}` : "No class",
                      learningModeLabel(l.learningMode),
                      `${l.subjectCount} subject${l.subjectCount === 1 ? "" : "s"}`,
                      l.guardianCount === 0
                        ? "No parent linked"
                        : `${l.guardianCount} parent${l.guardianCount === 1 ? "" : "s"} linked`,
                    ].join(" · ")}
                  </p>
                </div>
                {l.enrolled ? (
                  <StatusPill tone="success">Enrolled</StatusPill>
                ) : (
                  <StatusPill tone="neutral">Withdrawn</StatusPill>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// School → Learners → Register

export function NewLearnerPage() {
  return (
    <SchoolShell
      title="Register a learner"
      description="The learner number is created when you save. You can add a login for the learner later."
    >
      {(school) => <NewLearnerBody institutionId={school.institutionId} />}
    </SchoolShell>
  );
}

function OptionsGate({
  institutionId,
  children,
}: {
  institutionId: string;
  children: (options: LearnerOptions) => React.ReactNode;
}) {
  const options = useLearnerOptions(institutionId);
  if (options.isLoading) return <LoadingState label="Loading the form…" rows={4} />;
  if (options.isError || !options.data) {
    return (
      <ErrorState
        title="The form didn't load"
        description={learnerError(options.error).message}
        onRetry={() => void options.refetch()}
      />
    );
  }
  return <>{children(options.data)}</>;
}

function NewLearnerBody({ institutionId }: { institutionId: string }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  return (
    <OptionsGate institutionId={institutionId}>
      {(options) => (
        <section className="workspace-panel people-panel">
          <LearnerFormView
            idPrefix="learner-new"
            initial={EMPTY_LEARNER}
            options={options}
            registering
            submitLabel="Register learner"
            onCancel={() => void navigate({ to: "/school/learners" })}
            onSubmit={async (form) => {
              const { id, learnerNumber } = await registerLearner(institutionId, form);
              await queryClient.invalidateQueries({ queryKey: learnersKey(institutionId) });
              await navigate({
                to: "/school/learners/$learnerId",
                params: { learnerId: id },
                search: { registered: learnerNumber },
              });
            }}
          />
        </section>
      )}
    </OptionsGate>
  );
}

// ---------------------------------------------------------------------------
// School → Learners → one learner

export function LearnerPage({
  learnerId,
  registered,
}: {
  learnerId: string;
  registered?: string | undefined;
}) {
  return (
    <SchoolShell
      title="Learner"
      description="Details, parents, subjects and enrolment history. Changes are recorded in the history."
    >
      {(school) => (
        <LearnerBody
          institutionId={school.institutionId}
          schoolName={school.name}
          learnerId={learnerId}
          registered={registered}
        />
      )}
    </SchoolShell>
  );
}

function toForm(d: LearnerDetail): LearnerForm {
  return {
    firstName: d.firstName,
    lastName: d.lastName,
    preferredName: d.preferredName ?? "",
    dateOfBirth: d.dateOfBirth,
    gradeCode: d.gradeCode,
    category: d.category,
    learningMode: d.learningMode,
    homeLanguage: d.homeLanguage ?? "",
    guardianIds: d.guardians.map((g) => g.id),
    primaryGuardianId: d.guardians.find((g) => g.isPrimary)?.id ?? d.guardians[0]?.id ?? null,
    subjectCodes: d.subjects,
    consent: true,
  };
}

function LearnerBody({
  institutionId,
  schoolName,
  learnerId,
  registered,
}: {
  institutionId: string;
  schoolName: string;
  learnerId: string;
  registered?: string | undefined;
}) {
  const queryClient = useQueryClient();
  const learner = useQuery({
    queryKey: learnerKey(institutionId, learnerId),
    retry: false,
    queryFn: () => getLearner(learnerId, institutionId),
  });
  const options = useLearnerOptions(institutionId);
  const [editing, setEditing] = useState(false);
  const [notice, setNotice] = useState<string | null>(
    registered ? `Registered. The learner number is ${registered}.` : null,
  );

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: learnerKey(institutionId, learnerId) });
    await queryClient.invalidateQueries({ queryKey: learnersKey(institutionId) });
  };

  if (learner.isLoading || options.isLoading) {
    return <LoadingState label="Loading the learner…" rows={4} />;
  }
  if (learner.isError || !learner.data) {
    return (
      <ErrorState
        title="This learner didn't load"
        description={learnerError(learner.error).message}
        onRetry={() => void learner.refetch()}
      />
    );
  }
  const d = learner.data;
  const grades = options.data?.allGrades ?? [];
  const subjectName = (code: string) =>
    options.data?.subjects.find((s) => s.code === code)?.name ?? code;
  const enrolled = d.enrolments[0]?.status === "active";
  const language = LANGUAGES.find((l) => l.code === d.homeLanguage)?.name ?? "Not recorded";

  return (
    <div className="learner-detail">
      <p className="learner-back">
        <Link to="/school/learners">← All learners</Link>
      </p>
      {notice ? (
        <p className="form-message form-message--success" role="status">
          {notice}
        </p>
      ) : null}

      <section className="workspace-panel" aria-label="Learner details">
        <SectionHeader
          eyebrow={d.learnerNumber}
          title={displayName(d)}
          action={
            <span className="people-confirm">
              {enrolled ? (
                <StatusPill tone="success">Enrolled</StatusPill>
              ) : (
                <StatusPill tone="neutral">Withdrawn</StatusPill>
              )}
              {!editing && options.data ? (
                <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
                  Edit
                </Button>
              ) : null}
            </span>
          }
        />
        {editing && options.data ? (
          <LearnerFormView
            idPrefix={`learner-${d.id}`}
            initial={toForm(d)}
            options={options.data}
            registering={false}
            submitLabel="Save changes"
            onCancel={() => setEditing(false)}
            onSubmit={async (form) => {
              const changed = await updateLearner(d.id, institutionId, form);
              await refresh();
              setEditing(false);
              setNotice(changed ? "Changes saved." : "Nothing had changed.");
            }}
          />
        ) : (
          <dl className="learner-facts">
            <div>
              <dt>Date of birth</dt>
              <dd>{formatDate(d.dateOfBirth)}</dd>
            </div>
            <div>
              <dt>Grade</dt>
              <dd>{gradeLabel(grades, d.gradeCode)}</dd>
            </div>
            <div>
              <dt>Type of learner</dt>
              <dd>{categoryLabel(d.category)}</dd>
            </div>
            <div>
              <dt>How they attend</dt>
              <dd>{learningModeLabel(d.learningMode)}</dd>
            </div>
            <div>
              <dt>Home language</dt>
              <dd>{language}</dd>
            </div>
            <div>
              <dt>Learner login</dt>
              <dd>{d.hasLogin ? "Issued" : "Not issued yet"}</dd>
            </div>
            <div>
              <dt>Consent to keep their information</dt>
              <dd>
                {d.consent?.granted
                  ? `Recorded ${formatDate(d.consent.recordedAt.slice(0, 10))}`
                  : "Not recorded"}
              </dd>
            </div>
          </dl>
        )}
      </section>

      {!editing ? (
        <>
          <section className="workspace-panel" aria-label="Parents and guardians">
            <SectionHeader eyebrow="FAMILY" title="Parents and guardians" />
            {d.guardians.length === 0 ? (
              <p className="people-note">No parent or guardian linked.</p>
            ) : (
              <ul className="learner-plain-list">
                {d.guardians.map((g) => (
                  <li key={g.id}>
                    <strong>
                      {g.firstName} {g.lastName}
                    </strong>{" "}
                    <span className="people-note">
                      · {relationshipLabel(g.relationship)}
                      {g.isPrimary ? " · Main contact" : ""}
                      {g.hasAccount ? " · Has an account" : ""}
                      {g.linkedVia === "code" ? " · Linked themself with a code" : ""}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="workspace-panel" aria-label="Subjects">
            <SectionHeader eyebrow="LEARNING" title="Subjects" />
            {d.subjects.length === 0 ? (
              <p className="people-note">No subjects chosen yet.</p>
            ) : (
              <ul className="learner-tags">
                {d.subjects.map((c) => (
                  <li key={c}>{subjectName(c)}</li>
                ))}
              </ul>
            )}
          </section>

          <ClassPanel
            learnerId={d.id}
            institutionId={institutionId}
            gradeCode={d.gradeCode}
            enrolled={enrolled}
            onChanged={refresh}
          />

          {enrolled ? (
            <LinkCodePanel
              learnerId={d.id}
              learnerName={d.preferredName ?? d.firstName}
              institutionId={institutionId}
              schoolName={schoolName}
              onChanged={refresh}
            />
          ) : null}

          <EnrolmentPanel
            detail={d}
            institutionId={institutionId}
            enrolled={enrolled}
            onChanged={async (text) => {
              await refresh();
              setNotice(text);
            }}
          />

          <section className="workspace-panel" aria-label="History">
            <SectionHeader eyebrow="AUDIT" title="History" />
            <ol className="learner-history">
              {d.history.map((h, i) => (
                <li key={`${h.occurredAt}-${i}`}>
                  <strong>{historyLabel(h.action)}</strong>{" "}
                  <span className="people-note">
                    {formatDate(h.occurredAt.slice(0, 10))}
                    {h.actorEmail ? ` · by ${h.actorEmail}` : ""}
                  </span>
                  {historyDetail(h.after) ? <p>{historyDetail(h.after)}</p> : null}
                  {h.reason ? <p>Reason: {h.reason}</p> : null}
                </li>
              ))}
            </ol>
          </section>
        </>
      ) : null}
    </div>
  );
}

function EnrolmentPanel({
  detail,
  institutionId,
  enrolled,
  onChanged,
}: {
  detail: LearnerDetail;
  institutionId: string;
  enrolled: boolean;
  onChanged: (message: string) => Promise<void>;
}) {
  const [confirming, setConfirming] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const name = `${detail.firstName} ${detail.lastName}`;

  const change = useMutation({
    mutationFn: () => setLearnerEnrolment(detail.id, institutionId, !enrolled, reason),
    onSuccess: async () => {
      setConfirming(false);
      setReason("");
      await onChanged(
        enrolled ? `${name} withdrawn. Their records are kept.` : `${name} reinstated.`,
      );
    },
    onError: (e) => setError(learnerError(e).message),
  });

  return (
    <section className="workspace-panel" aria-label="Enrolment">
      <SectionHeader
        eyebrow="SCHOOL"
        title="Enrolment"
        action={
          !confirming ? (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setError(null);
                setConfirming(true);
              }}
            >
              {enrolled ? "Withdraw" : "Reinstate"}
            </Button>
          ) : null
        }
      />
      <ul className="learner-plain-list">
        {detail.enrolments.map((e, i) => (
          <li key={`${e.enrolledOn}-${i}`}>
            <strong>{e.status === "active" ? "Enrolled" : "Withdrawn"}</strong>{" "}
            <span className="people-note">
              {formatDate(e.enrolledOn)}
              {e.endedOn ? ` to ${formatDate(e.endedOn)}` : " to now"}
              {e.academicYear ? ` · ${e.academicYear}` : ""}
              {e.endedReason ? ` · ${e.endedReason}` : ""}
            </span>
          </li>
        ))}
      </ul>
      {confirming ? (
        <div
          className="people-confirm-panel"
          role="group"
          aria-label={`${enrolled ? "Withdraw" : "Reinstate"} ${name}`}
        >
          <p>
            <strong>
              {enrolled ? "Withdraw" : "Reinstate"} {name}?
            </strong>{" "}
            {enrolled
              ? "They leave your school's lists. Their record and history are kept, and you can reinstate them later."
              : "They're enrolled at your school again."}
          </p>
          <FormField id={`learner-reason-${detail.id}`} label="Reason" required>
            <Textarea rows={2} value={reason} onChange={(e) => setReason(e.currentTarget.value)} />
          </FormField>
          <span className="people-confirm">
            <Button
              size="sm"
              variant={enrolled ? "destructive" : "default"}
              disabled={change.isPending}
              onClick={() => {
                const problem = reasonProblem(reason);
                if (problem) {
                  setError(problem);
                  return;
                }
                change.mutate();
              }}
            >
              Confirm: {enrolled ? "withdraw" : "reinstate"}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
          </span>
        </div>
      ) : null}
      {error ? (
        <p className="form-message form-message--error" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}
