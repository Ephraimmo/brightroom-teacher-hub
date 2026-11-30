import type { ReactNode } from "react";

import { AppShell } from "@/components/app-shell/app-shell";
import { teacherSampleProfile } from "@/domain/teacher-sample-data";

interface TeacherWorkspaceProps {
  title: string;
  description: string;
  actions?: ReactNode;
  /** False on pages that show real school records (P3-10 My classes). */
  sample?: boolean;
  children: ReactNode;
}

/**
 * The teacher area, still partly on sample data. Uses the shared AppShell (with
 * the real notification bell, P4-07) and adds the sample school until real data replaces it.
 */
export function TeacherWorkspace({
  title,
  description,
  actions,
  sample = true,
  children,
}: TeacherWorkspaceProps) {
  return (
    <AppShell
      role="teacher"
      eyebrow="TEACHER DASHBOARD"
      title={title}
      description={description}
      actions={actions}
      {...(sample
        ? {
            sampleNotice:
              "Sample workspace. Names, schedules, and progress are example data, not school records.",
          }
        : {})}
      sidebarContext={
        <div className="school-switcher" aria-label="Current school">
          <span className="school-avatar">G</span>
          <span className="school-details">
            <strong>{teacherSampleProfile.school}</strong>
            <small>{teacherSampleProfile.term}</small>
          </span>
        </div>
      }
    >
      {children}
    </AppShell>
  );
}
