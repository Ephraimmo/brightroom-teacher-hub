import { useQuery } from "@tanstack/react-query";

import type { GradeOption, Subject } from "@/domain/learners";
import { listGuardians, type Guardian } from "@/lib/guardians";
import { listSubjects } from "@/lib/learners";
import { getSchoolSettings, listGradeLevels } from "@/lib/school-settings";

export const learnersKey = (institutionId: string) => ["school-learners", institutionId] as const;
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
  subjects: Subject[];
}

/** What the learner form needs: offered grades, the school's parents, and subjects. */
export function useLearnerOptions(institutionId: string) {
  return useQuery({
    queryKey: ["learner-options", institutionId],
    retry: false,
    queryFn: async (): Promise<LearnerOptions> => {
      const [settings, levels, guardians, subjects] = await Promise.all([
        getSchoolSettings(institutionId),
        listGradeLevels(),
        listGuardians(institutionId),
        listSubjects(),
      ]);
      return {
        grades: levels.filter((g) => settings.grades.includes(g.code)),
        allGrades: levels,
        guardians: guardians.filter((g) => g.status === "active"),
        subjects,
      };
    },
  });
}

export const gradeLabel = (grades: readonly GradeOption[], code: string) =>
  grades.find((g) => g.code === code)?.label ?? code;
