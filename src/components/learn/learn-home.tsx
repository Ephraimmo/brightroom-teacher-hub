import { useQuery } from "@tanstack/react-query";
import { BookOpen } from "lucide-react";

import { AppShell } from "@/components/app-shell/app-shell";
import { useAuth } from "@/components/auth/auth-provider";
import { SectionHeader } from "@/components/design/page-header";
import { EmptyState, ErrorState, LoadingState } from "@/components/design/states";
import { mySubjects } from "@/lib/subjects";

/**
 * Learner home: the learner's own subject spaces. The full learner
 * dashboard (timetable, homework, notices) arrives in P4-04.
 */
export function LearnHome() {
  const { user } = useAuth();
  const subjects = useQuery({
    queryKey: ["my-subjects", user?.id ?? "signed-out"],
    enabled: Boolean(user),
    queryFn: mySubjects,
  });
  const bySchool = new Map<string, string[]>();
  for (const s of subjects.data ?? []) {
    bySchool.set(s.institutionName, [...(bySchool.get(s.institutionName) ?? []), s.name]);
  }

  return (
    <AppShell
      role="learner"
      eyebrow="MY LEARNING"
      title="My learning"
      description="Your subjects at your school. Only you can see your own learning space."
    >
      <SectionHeader eyebrow="SUBJECTS" title="My subjects" />
      {subjects.isLoading ? (
        <LoadingState label="Loading your subjects…" rows={2} />
      ) : subjects.isError ? (
        <ErrorState title="Your subjects didn't load" onRetry={() => void subjects.refetch()} />
      ) : bySchool.size === 0 ? (
        <EmptyState
          icon={BookOpen}
          title="No subjects yet"
          description="Your school chooses your subjects when it registers you. Ask your school if this looks wrong."
        />
      ) : (
        [...bySchool.entries()].map(([school, names]) => (
          <section key={school} aria-label={`Subjects at ${school}`} className="learn-school">
            <p className="people-note">{school}</p>
            <ul className="school-sections" aria-label="My subjects">
              {names.map((n) => (
                <li key={n} className="workspace-panel">
                  <strong>{n}</strong>
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
      <p className="people-note family-coming">
        Your timetable, lessons, homework and notices will appear here (tracker task P4-04).
      </p>
    </AppShell>
  );
}
