import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Sparkles } from "lucide-react";
import { useState } from "react";

import { AppShell } from "@/components/app-shell/app-shell";
import { SectionHeader } from "@/components/design/page-header";
import { EmptyState, ErrorState, LoadingState } from "@/components/design/states";
import { StatusPill } from "@/components/design/status-pill";
import {
  aiSettingsError,
  getChildTutor,
  getTutorClassPolicies,
  setChildTutor,
  setTutorClassPolicy,
} from "@/lib/ai";
import { myTeaching } from "@/lib/teaching";

/** Teaching → AI tutor: switch the learner tutor off for a class and subject you teach (P10-02). */
export function TeacherTutorPage() {
  const queryClient = useQueryClient();
  const [problem, setProblem] = useState<string | null>(null);
  const teaching = useQuery({ queryKey: ["my-teaching"], queryFn: myTeaching, retry: false });
  const classIds = [...new Set((teaching.data ?? []).map((t) => t.classId))];
  const policies = useQuery({
    queryKey: ["tutor-class-policies", classIds],
    queryFn: () => getTutorClassPolicies(classIds),
    enabled: teaching.isSuccess,
    retry: false,
  });
  const change = useMutation({
    mutationFn: (v: { classId: string; subjectCode: string; enabled: boolean }) =>
      setTutorClassPolicy(v.classId, v.subjectCode, v.enabled),
    onMutate: () => setProblem(null),
    onError: (e) => setProblem(aiSettingsError(e)),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ["tutor-class-policies"] }),
  });

  return (
    <AppShell
      role="teacher"
      eyebrow="TEACHING WORKSPACE"
      title="AI tutor"
      description="Learners can ask the AI tutor for explanations and practice in their subjects. Switch it off for a class and subject you teach, for example during a revision week when you want them working on their own."
    >
      <section className="workspace-panel" aria-labelledby="tutor-classes-title">
        <SectionHeader
          eyebrow="YOUR CLASSES"
          title={<span id="tutor-classes-title">AI tutor by class and subject</span>}
        />
        {teaching.isLoading || policies.isLoading ? (
          <LoadingState label="Loading your classes…" rows={3} />
        ) : teaching.isError || policies.isError ? (
          <ErrorState
            title="Your classes didn't load"
            onRetry={() => {
              void teaching.refetch();
              void policies.refetch();
            }}
          />
        ) : (teaching.data ?? []).length === 0 ? (
          <EmptyState
            icon={Sparkles}
            title="No classes yet"
            description="Classes you're assigned to teach appear here."
          />
        ) : (
          <>
            <ul className="calendar-list" aria-label="Classes">
              {(teaching.data ?? []).map((t) => {
                const on = policies.data?.get(`${t.classId}|${t.subjectCode}`) ?? true;
                const id = `tutor-${t.id}`;
                return (
                  <li key={t.id}>
                    <div>
                      <strong>
                        {t.className}: {t.subjectName}
                      </strong>
                      <small>
                        {t.institutionName}, {t.learnerCount} learners
                      </small>
                    </div>
                    <label className="resource-archived-toggle" htmlFor={id}>
                      <input
                        id={id}
                        type="checkbox"
                        checked={on}
                        disabled={change.isPending}
                        onChange={(e) =>
                          change.mutate({
                            classId: t.classId,
                            subjectCode: t.subjectCode,
                            enabled: e.currentTarget.checked,
                          })
                        }
                      />
                      <StatusPill tone={on ? "success" : "neutral"}>
                        {on ? "Tutor on" : "Tutor off"}
                      </StatusPill>
                    </label>
                  </li>
                );
              })}
            </ul>
            {problem ? (
              <p className="form-message form-message--error" role="alert">
                {problem}
              </p>
            ) : null}
            <p className="form-hint">
              The tutor is also off for everyone while they have a test or exam open, and when the
              school, a parent or the learner's plan doesn't allow it.
            </p>
          </>
        )}
      </section>
    </AppShell>
  );
}

/** A parent's switch for their child's AI tutor (P10-02), on the child's page. */
export function ChildTutorSwitch({ learnerId }: { learnerId: string }) {
  const queryClient = useQueryClient();
  const key = ["child-tutor", learnerId];
  const [problem, setProblem] = useState<string | null>(null);
  const state = useQuery({ queryKey: key, queryFn: () => getChildTutor(learnerId), retry: false });
  const change = useMutation({
    mutationFn: (enabled: boolean) => setChildTutor(learnerId, enabled),
    onMutate: () => setProblem(null),
    onError: (e) => setProblem(aiSettingsError(e)),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: key }),
  });
  const on = state.data ?? true;
  return (
    <section className="workspace-panel" aria-labelledby="child-tutor-title">
      <SectionHeader eyebrow="AI TUTOR" title={<span id="child-tutor-title">AI tutor</span>} />
      {state.isLoading ? (
        <LoadingState label="Loading…" rows={1} />
      ) : state.isError ? (
        <p className="people-note">The AI tutor setting isn't available right now.</p>
      ) : (
        <>
          <p className="form-hint">
            The AI tutor gives explanations and practice questions for your child's subjects,
            written for their grade and always labelled as AI. Conversations aren't saved. Switch it
            off if you'd rather your child didn't use it.
          </p>
          <label className="resource-archived-toggle" htmlFor={`child-tutor-${learnerId}`}>
            <input
              id={`child-tutor-${learnerId}`}
              type="checkbox"
              checked={on}
              disabled={change.isPending}
              onChange={(e) => change.mutate(e.currentTarget.checked)}
            />
            Allow the AI tutor
          </label>
          {problem ? (
            <p className="form-message form-message--error" role="alert">
              {problem}
            </p>
          ) : null}
        </>
      )}
    </section>
  );
}
