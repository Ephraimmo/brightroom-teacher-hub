import { AppShell } from "@/components/app-shell/app-shell";
import { SchoolShell } from "@/components/school/school-shell";

import { NoticesPanel } from "./notices-panel";

/** School admin → Notices: send a notice to roles at this school (P4-07). */
export function SchoolNoticesPage() {
  return (
    <SchoolShell
      title="Notices"
      description="Send a notice to teachers, school admins, parents or learners at your school, and see who has read it."
    >
      {(school) => <NoticesPanel institutionId={school.institutionId} />}
    </SchoolShell>
  );
}

/** Platform admin → Notices: send a notice to roles across every school (P4-07). */
export function PlatformNoticesPage() {
  return (
    <AppShell
      role="platform_admin"
      eyebrow="PLATFORM ADMINISTRATION"
      title="Notices"
      description="Send a notice from LearnBridge to people with chosen roles at every school, such as planned maintenance."
    >
      <NoticesPanel institutionId={null} />
    </AppShell>
  );
}
