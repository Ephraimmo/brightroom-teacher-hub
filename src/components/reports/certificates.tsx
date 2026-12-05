import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { Award, BadgeCheck, ShieldAlert } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";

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
import { analyticsPeriod, percent, showPercent } from "@/domain/analytics";
import {
  CERTIFICATE_KINDS,
  certificateKindLabel,
  certificateKindPhrase,
  normaliseCertificateCode,
  reportMessage,
  suggestedTitle,
  validateCertificate,
  verifyPath,
  type CertificateErrors,
  type CertificateForm,
  type CertificateKind,
} from "@/domain/reports";
import { classList, listClasses } from "@/lib/classes";
import {
  certificateDetail,
  certificateKey,
  issueCertificate,
  revokeCertificate,
  schoolCertificates,
  schoolCertificatesKey,
  verifyCertificate,
  type Certificate,
} from "@/lib/reports";
import { classTeaching, myClassList, myTeaching } from "@/lib/teaching";

type StaffArea = "teacher" | "school_admin";
type Area = StaffArea | "learner" | "parent";

const AREA_ROLE: Record<Area, StaffArea | "learner" | "parent"> = {
  teacher: "teacher",
  school_admin: "school_admin",
  learner: "learner",
  parent: "parent",
};

const BASE: Record<Area, string> = {
  teacher: "/teach/certificates",
  school_admin: "/school/certificates",
  learner: "/learn/certificates",
  parent: "/family/certificates",
};

// --- Staff list and issuing ---------------------------------------------------------------------

/** Certificates for school staff (P10-06): issue, view, print and (admins) revoke. */
export function CertificatesPage({ area }: { area: StaffArea }) {
  const { schools, current, choose, isLoading, isError, refetch } = useCurrentSchool(area);
  return (
    <AppShell
      role={area}
      eyebrow="REPORTS"
      title="Certificates"
      description={
        area === "teacher"
          ? "Issue certificates for the subjects you teach. Each has a code anyone can check."
          : "Issue and revoke certificates for your school. Each has a code anyone can check."
      }
      topbarExtras={<SchoolSwitcher schools={schools} current={current} onChoose={choose} />}
    >
      {isLoading ? (
        <LoadingState label="Loading your school…" rows={2} />
      ) : isError ? (
        <ErrorState title="Your school didn't load" onRetry={() => void refetch()} />
      ) : !current ? (
        <EmptyState icon={Award} title="No school linked to your account yet" />
      ) : (
        <Certificates
          key={current.institutionId}
          institutionId={current.institutionId}
          area={area}
        />
      )}
    </AppShell>
  );
}

function Certificates({ institutionId, area }: { institutionId: string; area: StaffArea }) {
  const queryClient = useQueryClient();
  const [issuing, setIssuing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<Certificate | null>(null);
  const [reason, setReason] = useState("");
  const list = useQuery({
    queryKey: schoolCertificatesKey(institutionId),
    queryFn: () => schoolCertificates(institutionId),
    retry: false,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["certificates"] });
  const revoke = useMutation({
    mutationFn: ({ id, why }: { id: string; why: string }) => revokeCertificate(id, why),
    onSuccess: async () => {
      setNotice("Certificate revoked. Checking its code now says it was revoked.");
      setRevoking(null);
      setReason("");
      await refresh();
    },
    onError: (e) => setNotice(reportMessage(e)),
  });

  return (
    <div className="certificates">
      {notice ? (
        <p className="people-note" role="status">
          {notice}
        </p>
      ) : null}
      {issuing ? (
        <IssueForm
          institutionId={institutionId}
          area={area}
          onDone={async (code) => {
            setIssuing(false);
            setNotice(code ? `Certificate issued. Its code is ${code}.` : null);
            await refresh();
          }}
        />
      ) : (
        <Button onClick={() => setIssuing(true)}>Issue a certificate</Button>
      )}

      <SectionHeader
        title={area === "teacher" ? "Certificates you issued" : "Issued certificates"}
      />
      {list.isLoading ? (
        <LoadingState label="Loading certificates…" rows={2} />
      ) : list.isError ? (
        <ErrorState
          title="Certificates didn't load"
          description={reportMessage(list.error)}
          onRetry={() => void list.refetch()}
        />
      ) : (list.data ?? []).length === 0 ? (
        <EmptyState icon={Award} title="No certificates issued yet" />
      ) : (
        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">Learner</th>
                <th scope="col">Certificate</th>
                <th scope="col">Issued</th>
                <th scope="col">Code</th>
                <th scope="col">Status</th>
                <th scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {(list.data ?? []).map((c) => (
                <tr key={c.id}>
                  <th scope="row">
                    {c.learnerName}
                    <span className="people-note">
                      {" "}
                      {c.grade}
                      {c.className ? `, ${c.className}` : ""}
                    </span>
                  </th>
                  <td>
                    {c.title}
                    <span className="people-note"> {certificateKindLabel(c.kind)}</span>
                  </td>
                  <td>
                    {c.issuedOn}
                    {c.issuedByName ? (
                      <span className="people-note"> by {c.issuedByName}</span>
                    ) : null}
                  </td>
                  <td>
                    <code>{c.code}</code>
                  </td>
                  <td>
                    {c.status === "valid" ? (
                      <StatusPill tone="success">Valid</StatusPill>
                    ) : (
                      <StatusPill tone="danger">Revoked {c.revokedOn}</StatusPill>
                    )}
                  </td>
                  <td className="certificate-row-actions">
                    <a href={`${BASE[area]}/${encodeURIComponent(c.id)}`}>View and print</a>
                    {area === "school_admin" && c.status === "valid" ? (
                      <Button size="sm" variant="outline" onClick={() => setRevoking(c)}>
                        Revoke
                      </Button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {revoking ? (
        <form
          className="certificate-revoke"
          onSubmit={(e) => {
            e.preventDefault();
            revoke.mutate({ id: revoking.id, why: reason });
          }}
        >
          <p>
            Revoke <strong>{revoking.title}</strong> for {revoking.learnerName}? Anyone checking
            code <code>{revoking.code}</code> will see that it was revoked.
          </p>
          <FormField id="revoke-reason" label="Reason (kept in the audit log)">
            <Input id="revoke-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
          </FormField>
          <div className="certificate-form-actions">
            <Button type="submit" variant="destructive" disabled={revoke.isPending}>
              Revoke certificate
            </Button>
            <Button type="button" variant="ghost" onClick={() => setRevoking(null)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : null}
    </div>
  );
}

/** "G09" → "Grade 9", "G00" → "Grade R". */
const gradeName = (code: string) => {
  const n = Number(code.replace(/^G/, ""));
  return Number.isFinite(n) ? (n === 0 ? "Grade R" : `Grade ${n}`) : code;
};

interface ClassOption {
  id: string;
  name: string;
  gradeCode: string;
  /** Subjects a teacher may issue for; null = load the class's subjects (admins). */
  subjects: { code: string; name: string }[] | null;
}

function IssueForm({
  institutionId,
  area,
  onDone,
}: {
  institutionId: string;
  area: StaffArea;
  onDone: (code: string | null) => void | Promise<void>;
}) {
  const [classId, setClassId] = useState("");
  const [form, setForm] = useState<CertificateForm>({
    learnerId: "",
    subjectCode: "",
    kind: "completion",
    title: "",
    note: "",
    from: "",
    to: "",
  });
  const [errors, setErrors] = useState<CertificateErrors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [titleTouched, setTitleTouched] = useState(false);

  const classes = useQuery({
    queryKey: ["certificate-classes", institutionId, area],
    retry: false,
    queryFn: async (): Promise<ClassOption[]> => {
      if (area === "school_admin") {
        return (await listClasses(institutionId))
          .filter((c) => c.status === "active")
          .map((c) => ({ id: c.id, name: c.name, gradeCode: c.gradeCode, subjects: null }));
      }
      const byClass = new Map<string, ClassOption>();
      for (const t of await myTeaching()) {
        if (t.institutionId !== institutionId) continue;
        const c = byClass.get(t.classId) ?? {
          id: t.classId,
          name: t.className,
          gradeCode: t.gradeCode,
          subjects: [],
        };
        if (!c.subjects!.some((s) => s.code === t.subjectCode))
          c.subjects!.push({ code: t.subjectCode, name: t.subjectName });
        byClass.set(t.classId, c);
      }
      return [...byClass.values()].sort((a, b) => a.name.localeCompare(b.name));
    },
  });
  const chosen = (classes.data ?? []).find((c) => c.id === classId) ?? null;

  const subjects = useQuery({
    queryKey: ["certificate-subjects", classId],
    enabled: Boolean(chosen && chosen.subjects === null),
    retry: false,
    queryFn: async () => {
      const seen = new Map<string, string>();
      for (const t of await classTeaching(classId)) {
        if (t.endsOn === null) seen.set(t.subjectCode, t.subjectName);
      }
      return [...seen].map(([code, name]) => ({ code, name }));
    },
  });
  const subjectOptions = chosen?.subjects ?? subjects.data ?? [];

  const learners = useQuery({
    queryKey: ["certificate-learners", classId, area],
    enabled: Boolean(classId),
    retry: false,
    queryFn: async () =>
      area === "school_admin"
        ? (await classList(classId))
            .filter((l) => l.endedOn === null)
            .map((l) => ({
              id: l.learnerId,
              name: `${l.preferredName || l.firstName} ${l.lastName}`,
            }))
        : (await myClassList(classId)).map((l) => ({
            id: l.learnerId,
            name: `${l.preferredName || l.firstName} ${l.lastName}`,
          })),
  });

  // Suggest a title until the user types their own.
  useEffect(() => {
    if (titleTouched || !chosen) return;
    const subject = subjectOptions.find((s) => s.code === form.subjectCode)?.name ?? null;
    setForm((f) => ({ ...f, title: suggestedTitle(f.kind, subject, gradeName(chosen.gradeCode)) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chosen?.id, form.subjectCode, form.kind, titleTouched]);

  const issue = useMutation({
    mutationFn: () =>
      issueCertificate({
        learnerId: form.learnerId,
        subjectCode: form.subjectCode || null,
        kind: form.kind,
        title: form.title,
        note: form.note,
        from: form.from,
        to: form.to,
      }),
    onSuccess: (r) => void onDone(r.code),
    onError: (e) => setFailure(reportMessage(e)),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const found = validateCertificate(form);
    if (area === "teacher" && !form.subjectCode)
      found.subjectCode = "Choose the subject you teach.";
    if (form.from || form.to) {
      const p = analyticsPeriod(form.from, form.to);
      if ("error" in p) found.from = p.error;
    }
    setErrors(found);
    setFailure(null);
    if (Object.keys(found).length === 0) issue.mutate();
  };

  return (
    <form className="certificate-form" onSubmit={submit} noValidate>
      <SectionHeader title="Issue a certificate" />
      <p className="people-note">
        The learner's attendance, homework and test figures for the period are counted from the
        records and kept with the certificate.
      </p>
      {classes.isLoading ? (
        <LoadingState label="Loading classes…" rows={1} />
      ) : classes.isError ? (
        <ErrorState title="Classes didn't load" onRetry={() => void classes.refetch()} />
      ) : (classes.data ?? []).length === 0 ? (
        <EmptyState
          icon={Award}
          title={
            area === "teacher"
              ? "You don't teach a class at this school right now"
              : "No active classes"
          }
        />
      ) : (
        <>
          <FormField id="certificate-class" label="Class">
            <select
              id="certificate-class"
              className="native-select"
              value={classId}
              onChange={(e) => {
                setClassId(e.currentTarget.value);
                setForm((f) => ({ ...f, learnerId: "", subjectCode: "" }));
              }}
            >
              <option value="">Choose a class</option>
              {(classes.data ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </FormField>
          <FormField id="certificate-learner" label="Learner" error={errors.learnerId}>
            <select
              id="certificate-learner"
              className="native-select"
              value={form.learnerId}
              disabled={!classId || learners.isLoading}
              onChange={(e) => setForm({ ...form, learnerId: e.currentTarget.value })}
            >
              <option value="">{learners.isLoading ? "Loading…" : "Choose a learner"}</option>
              {(learners.data ?? []).map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </FormField>
          <FormField id="certificate-subject" label="Subject" error={errors.subjectCode}>
            <select
              id="certificate-subject"
              className="native-select"
              value={form.subjectCode}
              disabled={!classId}
              onChange={(e) => setForm({ ...form, subjectCode: e.currentTarget.value })}
            >
              <option value="">{area === "teacher" ? "Choose a subject" : "All subjects"}</option>
              {subjectOptions.map((s) => (
                <option key={s.code} value={s.code}>
                  {s.name}
                </option>
              ))}
            </select>
          </FormField>
          <FormField id="certificate-kind" label="Kind" error={errors.kind}>
            <select
              id="certificate-kind"
              className="native-select"
              value={form.kind}
              onChange={(e) => setForm({ ...form, kind: e.currentTarget.value as CertificateKind })}
            >
              {CERTIFICATE_KINDS.map((k) => (
                <option key={k} value={k}>
                  {certificateKindLabel(k)}
                </option>
              ))}
            </select>
          </FormField>
          <FormField id="certificate-title" label="Title (what it is for)" error={errors.title}>
            <Input
              id="certificate-title"
              value={form.title}
              maxLength={120}
              onChange={(e) => {
                setTitleTouched(true);
                setForm({ ...form, title: e.target.value });
              }}
            />
          </FormField>
          <FormField
            id="certificate-note"
            label="Note on the certificate (optional)"
            error={errors.note}
          >
            <Textarea
              id="certificate-note"
              value={form.note}
              maxLength={300}
              onChange={(e) => setForm({ ...form, note: e.target.value })}
            />
          </FormField>
          <div className="analytics-period">
            <label>
              Figures from
              <Input
                type="date"
                value={form.from}
                onChange={(e) => setForm({ ...form, from: e.target.value })}
              />
            </label>
            <label>
              to
              <Input
                type="date"
                value={form.to}
                onChange={(e) => setForm({ ...form, to: e.target.value })}
              />
            </label>
            <span className="people-note">Empty: the last 90 days.</span>
            {errors.from ? <p className="form-error">{errors.from}</p> : null}
          </div>
        </>
      )}
      {failure ? (
        <p className="form-error" role="alert">
          {failure}
        </p>
      ) : null}
      <div className="certificate-form-actions">
        <Button type="submit" disabled={issue.isPending || !classId}>
          {issue.isPending ? "Issuing…" : "Issue certificate"}
        </Button>
        <Button type="button" variant="ghost" onClick={() => void onDone(null)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

// --- One certificate, printable ----------------------------------------------------------------

/** A certificate laid out for printing, with a QR code to its public check (P10-06). */
export function CertificatePage({ certificateId, area }: { certificateId: string; area: Area }) {
  const certificate = useQuery({
    queryKey: certificateKey(certificateId),
    queryFn: () => certificateDetail(certificateId),
    retry: false,
  });
  return (
    <AppShell
      role={AREA_ROLE[area]}
      eyebrow="CERTIFICATE"
      title="Certificate"
      description="Print it or save it as a PDF. The code and QR code let anyone check it."
    >
      {certificate.isLoading ? (
        <LoadingState label="Loading the certificate…" rows={3} />
      ) : certificate.isError ? (
        <ErrorState
          title="The certificate didn't load"
          description={reportMessage(certificate.error)}
          onRetry={() => void certificate.refetch()}
        />
      ) : certificate.data ? (
        <CertificateSheet
          c={certificate.data}
          showEvidence={area === "teacher" || area === "school_admin"}
        />
      ) : null}
    </AppShell>
  );
}

function useQrCode(text: string) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void import("qrcode")
      .then(({ toDataURL }) => toDataURL(text, { margin: 1, width: 160 }))
      .then((url) => {
        if (live) setSrc(url);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [text]);
  return src;
}

function CertificateSheet({ c, showEvidence }: { c: Certificate; showEvidence: boolean }) {
  const link =
    typeof window === "undefined"
      ? verifyPath(c.code)
      : `${window.location.origin}${verifyPath(c.code)}`;
  const qr = useQrCode(link);
  const e = c.evidence;
  return (
    <>
      <div className="report-actions no-print">
        <Button size="sm" onClick={() => window.print()} disabled={c.status !== "valid"}>
          Print / save as PDF
        </Button>
        {c.status === "revoked" ? (
          <StatusPill tone="danger">
            Revoked {c.revokedOn}
            {c.revokedReason ? `: ${c.revokedReason}` : ""}
          </StatusPill>
        ) : null}
      </div>
      <article className={`certificate-sheet${c.status === "revoked" ? " is-revoked" : ""}`}>
        <p className="certificate-school">{c.schoolName}</p>
        {c.schoolEmisNumber ? <p className="certificate-small">EMIS {c.schoolEmisNumber}</p> : null}
        <h2 className="certificate-kind">{certificateKindLabel(c.kind)}</h2>
        <p className="certificate-small">This certifies that</p>
        <p className="certificate-name">{c.learnerName}</p>
        <p className="certificate-small">
          {c.grade}
          {c.className ? `, class ${c.className}` : ""}
        </p>
        <p className="certificate-phrase">{certificateKindPhrase(c.kind)}</p>
        <p className="certificate-title">{c.title}</p>
        {c.note ? <p className="certificate-note">{c.note}</p> : null}
        <div className="certificate-foot">
          <div>
            <p className="certificate-small">Issued {c.issuedOn}</p>
            {c.issuedByName ? <p className="certificate-small">by {c.issuedByName}</p> : null}
          </div>
          <div className="certificate-check">
            {qr ? (
              <img src={qr} alt={`QR code to check certificate ${c.code}`} width={96} height={96} />
            ) : null}
            <p className="certificate-small">
              Check this certificate at {link.replace(/^https?:\/\//, "")}
              <br />
              Code <strong>{c.code}</strong>
            </p>
          </div>
          <p className="certificate-brand">LearnBridge</p>
        </div>
      </article>
      {showEvidence && e ? (
        <section className="certificate-evidence no-print" aria-label="Figures when issued">
          <SectionHeader title="Figures when it was issued" />
          <p className="people-note">
            {c.periodFrom} to {c.periodTo}
            {c.subjectName ? `, ${c.subjectName}` : ", all subjects"}. Only staff see this.
          </p>
          <dl className="analytics-tiles">
            <div>
              <dt>Live attendance</dt>
              <dd>
                {showPercent(percent({ numerator: e.live.attended, denominator: e.live.expected }))}
              </dd>
            </div>
            <div>
              <dt>Homework handed in</dt>
              <dd>
                {showPercent(
                  percent({ numerator: e.homework.handedIn, denominator: e.homework.expected }),
                )}
              </dd>
            </div>
            <div>
              <dt>Homework mark</dt>
              <dd>{showPercent(e.homework.averageMark)}</dd>
            </div>
            <div>
              <dt>Test average</dt>
              <dd>{showPercent(e.tests.average)}</dd>
            </div>
          </dl>
        </section>
      ) : null}
    </>
  );
}

// --- Public check -------------------------------------------------------------------------------

/** Anyone can check a certificate code here, without signing in (P10-06). */
export function VerifyCertificatePage({ code }: { code: string | null }) {
  const navigate = useNavigate();
  const [typed, setTyped] = useState(code ?? "");
  const [problem, setProblem] = useState<string | null>(null);
  const wanted = code ? normaliseCertificateCode(code) : null;
  const check = useQuery({
    queryKey: ["verify-certificate", wanted],
    enabled: Boolean(wanted),
    retry: false,
    queryFn: () => verifyCertificate(wanted!),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const c = normaliseCertificateCode(typed);
    if (!c) return setProblem("A code looks like LB-XXXXX-XXXXX.");
    setProblem(null);
    void navigate({ to: "/verify/$code", params: { code: c } });
  };

  const r = check.data;
  return (
    <main className="verify-page">
      <p className="certificate-brand">LearnBridge</p>
      <h1>Check a certificate</h1>
      <form className="verify-form" onSubmit={submit}>
        <FormField id="verify-code" label="Certificate code" error={problem ?? undefined}>
          <Input
            id="verify-code"
            value={typed}
            placeholder="LB-XXXXX-XXXXX"
            autoComplete="off"
            onChange={(e) => setTyped(e.target.value)}
          />
        </FormField>
        <Button type="submit">Check</Button>
      </form>

      {code && !wanted ? (
        <p className="form-error" role="alert">
          That isn't a certificate code. A code looks like LB-XXXXX-XXXXX.
        </p>
      ) : check.isLoading ? (
        <LoadingState label="Checking…" rows={1} />
      ) : check.isError ? (
        <ErrorState title="The check didn't work" onRetry={() => void check.refetch()} />
      ) : r ? (
        r.status === "valid" ? (
          <section className="verify-result is-valid" role="status">
            <BadgeCheck aria-hidden />
            <div>
              <h2>Valid certificate</h2>
              <p>
                <strong>{r.learnerName}</strong> {certificateKindPhrase(r.kind ?? "completion")}{" "}
                <strong>{r.title}</strong>.
              </p>
              <p className="people-note">
                {certificateKindLabel(r.kind ?? "completion")} issued by {r.schoolName} on{" "}
                {r.issuedOn}
                {r.grade ? ` (${r.grade}${r.subjectName ? `, ${r.subjectName}` : ""})` : ""}. Code{" "}
                {r.code}.
              </p>
            </div>
          </section>
        ) : r.status === "revoked" ? (
          <section className="verify-result is-revoked" role="status">
            <ShieldAlert aria-hidden />
            <div>
              <h2>Revoked</h2>
              <p>
                {r.schoolName} revoked this certificate on {r.revokedOn}. It is no longer valid.
              </p>
            </div>
          </section>
        ) : (
          <section className="verify-result is-missing" role="status">
            <ShieldAlert aria-hidden />
            <div>
              <h2>Not found</h2>
              <p>No certificate has this code. Check it was typed exactly as printed.</p>
            </div>
          </section>
        )
      ) : null}
      <p className="people-note">
        <Link to="/">LearnBridge home</Link>
      </p>
    </main>
  );
}
