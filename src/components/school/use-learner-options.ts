import { useQuery } from "@tanstack/react-query";

import { subjectsForGrade, type GradeOption, type Subject } from "@/domain/learners";
import { listGuardians, type Guardian } from "@/lib/guardians";
import { listSubjects } from "@/lib/learners";
import { getSchoolSettings, listGradeLevels } from "@/lib/school-settings";
import { listSchoolSubjects, type OfferedSubject } from "@/lib/subjects";

export const learnersKey = (institutionId: string) => ["school-learners", institutionId] as const;
export const schoolSubjectsKey = (institutionId: string) =>
  ["school-subjects", institutionId] as const;
export const classesKey = (institutionId: string) => ["school-classes", institutionId] as const;
export const learnerKey = (institutionId: string, learnerId: string) =>
  ["school-learner", institutionId, learnerId] as const;

export interface LearnerOptions {
  /** Grades this school offers, in order. */
  grades: GradeOption[];
  /** Every grade, for labelling learners whose grade the school has since dropped. */
  allGrades: GradeOption[];
  /** The school's active parent and guardian records. */
  guardians: Guardian[];
  /** CAPS subjects plus the school's own. */
  subjects: Subject[];
  /** Subject codes a learner in this grade may take (P3-09 offering, else CAPS phases). */
  offeredFor: (gradeCode: string) => string[];
}

/** The school's offering, or null before P3-09 is applied. */
async function offering(institutionId: string): Promise<OfferedSubject[] | null> {
  try {
    return await listSchoolSubjects(institutionId);
  } catch (e) {
    if ((e as { code?: string } | null)?.code === "PGRST202") return null;
    throw e;
  }
}

/** What the learner form needs: offered grades, the school's parents, and subjects. */
export function useLearnerOptions(institutionId: string) {
  return useQuery({
    queryKey: ["learner-options", institutionId],
    retry: false,
    queryFn: async (): Promise<LearnerOptions> => {
      const [settings, levels, guardians, catalogue, offered] = await Promise.all([
        getSchoolSettings(institutionId),
        listGradeLevels(),
        listGuardians(institutionId),
        listSubjects(),
        offering(institutionId),
      ]);
      const subjects: Subject[] = offered
        ? offered.map((s) => ({ code: s.code, name: s.name, phases: s.phases }))
        : catalogue;
      const anyOffered = (offered ?? []).some((s) => s.grades.length > 0);
      const offeredFor = (gradeCode: string) =>
        anyOffered
          ? (offered ?? []).filter((s) => s.grades.includes(gradeCode)).map((s) => s.code)
          : subjectsForGrade(
              catalogue,
              levels.find((g) => g.code === gradeCode),
            ).map((s) => s.code);
      return {
        grades: levels.filter((g) => settings.grades.includes(g.code)),
        allGrades: levels,
        guardians: guardians.filter((g) => g.status === "active"),
        subjects,
        offeredFor,
      };
    },
  });
}

export const gradeLabel = (grades: readonly GradeOption[], code: string) =>
  grades.find((g) => g.code === code)?.label ?? code;
