import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { FormField } from "@/components/design/form-field";
import { SectionHeader } from "@/components/design/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { reasonProblem } from "@/domain/role-assignment";
import { formatDate } from "@/domain/school-settings";
import { listStaff } from "@/lib/staff";
import { classSubjects } from "@/lib/subjects";
import {
  assignTeacher,
  classTeaching,
  endTeaching,
  teachingError,
  type ClassTeaching,
  type TeachingRole,
} from "@/lib/teaching";

import type { LearnerOptions } from "./use-learner-options";

const ROLE_LABELS: Record<TeachingRole, string> = {
  lead: "Lead teacher",
  co_teacher: "Co-teacher",
};

/** Who teaches each subject to this class (P3-10). */
export function ClassTeachingPanel({
  classId,
  className,
  gradeCode,
  institutionId,
  options,
}: {
  classId: string;
  className: string;
  gradeCode: string;
  institutionId: string;
  options: LearnerOptions;
}) {
  const queryClient = useQueryClient();
  const key = ["class-teaching", classId] as const;
  const teaching = useQuery({ queryKey: key, retry: false, queryFn: () => classTeaching(classId) });
  const staff = useQuery({
    queryKey: ["school-staff", institutionId],
    retry: false,
    queryFn: () => listStaff(institutionId),
  });
  const classSubjectCodes = useQuery({
    queryKey: ["class-subjects", classId],
    retry: false,
    queryFn: () => classSubjects(classId),
  });
  const [subject, setSubject] = useState("");
  const [teacher, setTeacher] = useState("");
  const [role, setRole] = useState<TeachingRole>("lead");
  const [startsOn, setStartsOn] = useState("");
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const subjectCodes =
    (classSubjectCodes.data ?? []).length > 0
      ? (classSubjectCodes.data ?? [])
      : options.offeredFor(gradeCode);
  const subjects = options.subjects.filter((s) => subjectCodes.includes(s.code));
  const teachers = (staff.data ?? []).filter((m) => m.status === "active");
  const current = (teaching.data ?? []).filter((t) => !t.endsOn || t.endsOn >= today());
  const past = (teaching.data ?? []).filter((t) => t.endsOn && t.endsOn < today());

  const add = useMutation({
    mutationFn: () => assignTeacher(classId, subject, teacher, role, startsOn || null, true),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: key });
      setSubject("");
      setTeacher("");
      setRole("lead");
      setStartsOn("");
      setMessage({ ok: true, text: "Teacher assigned." });
    },
    onError: (e) => setMessage({ ok: false, text: teachingError(e) }),
  });

  return (
    <section className="workspace-panel" aria-label="Teachers">
      <SectionHeader eyebrow="TEACHING" title={`Who teaches ${className}`} />
      {current.length === 0 ? (
        <p className="people-note">No teachers assigned yet.</p>
      ) : (
        <ul className="learner-plain-list" aria-label={`Teachers of ${className}`}>
          {current.map((t) => (
            <TeachingRow
              key={t.id}
              assignment={t}
              onEnded={async (text) => {
                await queryClient.invalidateQueries({ queryKey: key });
                setMessage({ ok: true, text });
              }}
            />
          ))}
        </ul>
      )}
      <div className="parents-toolbar" role="group" aria-label="Assign a teacher">
        <FormField id={`teach-subject-${classId}`} label="Subject">
          <select
            className="native-select"
            value={subject}
            onChange={(e) => setSubject(e.currentTarget.value)}
          >
            <option value="">Choose…</option>
            {subjects.map((s) => (
              <option key={s.code} value={s.code}>
                {s.name}
              </option>
            ))}
          </select>
        </FormField>
        <FormField id={`teach-teacher-${classId}`} label="Teacher">
          <select
            className="native-select"
            value={teacher}
            onChange={(e) => setTeacher(e.currentTarget.value)}
          >
            <option value="">Choose…</option>
            {teachers.map((m) => (
              <option key={m.membershipId} value={m.membershipId}>
                {m.fullName || m.email}
              </option>
            ))}
          </select>
        </FormField>
        <FormField id={`teach-role-${classId}`} label="As">
          <select
            className="native-select"
            value={role}
            onChange={(e) => setRole(e.currentTarget.value as TeachingRole)}
          >
            <option value="lead">Lead teacher</option>
            <option value="co_teacher">Co-teacher</option>
          </select>
        </FormField>
        <FormField id={`teach-start-${classId}`} label="From" hint="Empty means today">
          <Input
            type="date"
            value={startsOn}
            onChange={(e) => setStartsOn(e.currentTarget.value)}
          />
        </FormField>
        <Button disabled={!subject || !teacher || add.isPending} onClick={() => add.mutate()}>
          Assign
        </Button>
      </div>
      {message ? (
        <p
          className={`form-message ${message.ok ? "form-message--success" : "form-message--error"}`}
          role={message.ok ? "status" : "alert"}
        >
          {message.text}
        </p>
      ) : null}
      {past.length > 0 ? (
        <details className="class-past">
          <summary>Earlier teachers ({past.length})</summary>
          <ul className="learner-plain-list">
            {past.map((t) => (
              <li key={t.id}>
                {t.subjectName}: {t.teacherName}{" "}
                <span className="people-note">
                  {formatDate(t.startsOn)} to {formatDate(t.endsOn ?? "")}
                  {t.endedReason ? ` · ${t.endedReason}` : ""}
                </span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}

const today = () => new Date().toISOString().slice(0, 10);

function TeachingRow({
  assignment: t,
  onEnded,
}: {
  assignment: ClassTeaching;
  onEnded: (message: string) => Promise<void>;
}) {
  const [ending, setEnding] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const end = useMutation({
    mutationFn: () => endTeaching(t.id, null, reason),
    onSuccess: async () => {
      setEnding(false);
      await onEnded(`${t.teacherName} no longer teaches ${t.subjectName} here from tomorrow.`);
    },
    onError: (e) => setError(teachingError(e)),
  });
  const upcoming = t.startsOn > today();

  return (
    <li className="class-member" aria-label={`${t.subjectName}: ${t.teacherName}`}>
      <span>
        <strong>{t.subjectName}</strong> · {t.teacherName}{" "}
        <span className="people-note">
          {ROLE_LABELS[t.role]} ·{" "}
          {upcoming ? `starts ${formatDate(t.startsOn)}` : `since ${formatDate(t.startsOn)}`}
        </span>
      </span>
      {!ending ? (
        <Button size="sm" variant="ghost" onClick={() => setEnding(true)}>
          End
        </Button>
      ) : (
        <span className="people-confirm">
          <FormField id={`end-reason-${t.id}`} label="Reason" required>
            <Input
              value={reason}
              maxLength={200}
              onChange={(e) => setReason(e.currentTarget.value)}
            />
          </FormField>
          <Button
            size="sm"
            variant="destructive"
            disabled={end.isPending}
            onClick={() => {
              const problem = reasonProblem(reason);
              if (problem) {
                setError(problem);
                return;
              }
              end.mutate();
            }}
          >
            Confirm: end
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setEnding(false)}>
            Cancel
          </Button>
        </span>
      )}
      {error ? (
        <p className="form-message form-message--error" role="alert">
          {error}
        </p>
      ) : null}
    </li>
  );
}
