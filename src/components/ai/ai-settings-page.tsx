import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Sparkles } from "lucide-react";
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
import { aiUnavailableText } from "@/domain/ai-safety";
import {
  AI_AUDIENCE_LIST,
  AI_FEATURE_LIST,
  aiSettingsError,
  getAiProviderStatus,
  getAiUsage,
  getPlatformAiSettings,
  getSchoolAiSettings,
  savePlatformAiSettings,
  saveSchoolAiSettings,
  type AiSwitches,
  type AiUsage,
  type PlatformAiSettings,
} from "@/lib/ai";

const OUTCOME_LABEL: Record<string, string> = {
  answered: "Answered",
  output_blocked: "Answer replaced by the safety check",
  safety_redirect: "Pointed to help (wellbeing)",
  provider_failed: "AI service failed",
  provider_off: "AI service off",
};
const FLAG_LABEL: Record<string, string> = {
  personal_info: "Personal details removed before sending",
  wellbeing: "Wellbeing concern: given help numbers",
  output_blocked: "Answer not suitable for learners",
  trimmed: "Message shortened",
  busy: "AI service busy",
  unavailable: "AI service unavailable",
};
const nameOf = (id: string) =>
  AI_FEATURE_LIST.find((f) => f.id === id)?.label ??
  AI_AUDIENCE_LIST.find((a) => a.id === id)?.label ??
  id;

/** Admin → AI: the platform switch, features, roles, limits and the provider (P10-01). */
export function PlatformAiPage() {
  return (
    <AppShell
      role="platform_admin"
      eyebrow="PLATFORM ADMINISTRATION"
      title="AI"
      description="Switch AI help on or off, choose who may use which features, and set limits. Questions and answers are never stored: only counts."
    >
      <ProviderPanel />
      <PlatformSwitches />
      <UsagePanel institutionId={null} />
    </AppShell>
  );
}

function ProviderPanel() {
  const status = useQuery({
    queryKey: ["ai-provider"],
    queryFn: getAiProviderStatus,
    retry: false,
  });
  const s = status.data;
  return (
    <section className="workspace-panel" aria-labelledby="ai-provider-title">
      <SectionHeader eyebrow="PROVIDER" title={<span id="ai-provider-title">AI service</span>} />
      {status.isLoading ? (
        <LoadingState label="Checking the server…" rows={2} />
      ) : status.isError || !s ? (
        <p className="form-message form-message--error" role="alert">
          The server's AI set-up couldn't be checked.
        </p>
      ) : (
        <>
          <p>
            <StatusPill
              tone={s.provider === "off" ? "neutral" : s.keyPresent ? "success" : "danger"}
            >
              {s.provider === "off"
                ? "Off"
                : s.keyPresent
                  ? "Lovable AI gateway"
                  : "Lovable AI gateway: key missing"}
            </StatusPill>
            {s.model ? <span className="resource-meta"> Model: {s.model}</span> : null}
          </p>
          <p className="form-hint">
            {s.provider === "off"
              ? "No AI service is chosen yet, so nothing is sent anywhere. To switch one on, set the AI_PROVIDER secret (for example to lovable) in Lovable under Project settings, Secrets. AI_MODEL can pick the model."
              : "Keys stay on the server and are never shown here. Requests leave the server only after the checks below and the safety rules."}
          </p>
        </>
      )}
    </section>
  );
}

function Switches({
  value,
  onChange,
  platform,
  idPrefix,
}: {
  value: AiSwitches;
  onChange: (v: AiSwitches) => void;
  /** The platform's switches, when editing a school: anything off there can't be on here. */
  platform?: AiSwitches;
  idPrefix: string;
}) {
  const platformOff = platform ? !platform.enabled : false;
  return (
    <>
      <label className="resource-archived-toggle">
        <input
          type="checkbox"
          checked={value.enabled}
          onChange={(e) => onChange({ ...value, enabled: e.currentTarget.checked })}
        />
        <strong>{platform ? "Allow AI help at this school" : "AI help is switched on"}</strong>
      </label>
      {platformOff ? (
        <p className="form-hint">
          AI help is off for the whole platform, so nothing here takes effect until it's switched
          on.
        </p>
      ) : null}
      <fieldset className="ai-switches" disabled={!value.enabled}>
        <legend>Features</legend>
        {AI_FEATURE_LIST.map((f) => (
          <label key={f.id} className="resource-archived-toggle" htmlFor={`${idPrefix}-f-${f.id}`}>
            <input
              id={`${idPrefix}-f-${f.id}`}
              type="checkbox"
              checked={value.features[f.id]}
              onChange={(e) =>
                onChange({
                  ...value,
                  features: { ...value.features, [f.id]: e.currentTarget.checked },
                })
              }
            />
            {f.label} <span className="resource-meta">({f.who})</span>
            {platform && !platform.features[f.id] ? (
              <span className="resource-meta"> (off for the platform)</span>
            ) : null}
          </label>
        ))}
      </fieldset>
      <fieldset className="ai-switches" disabled={!value.enabled}>
        <legend>Who may use AI help</legend>
        {AI_AUDIENCE_LIST.map((a) => (
          <label key={a.id} className="resource-archived-toggle" htmlFor={`${idPrefix}-r-${a.id}`}>
            <input
              id={`${idPrefix}-r-${a.id}`}
              type="checkbox"
              checked={value.roles[a.id]}
              onChange={(e) =>
                onChange({ ...value, roles: { ...value.roles, [a.id]: e.currentTarget.checked } })
              }
            />
            {a.label}
            {platform && !platform.roles[a.id] ? (
              <span className="resource-meta"> (off for the platform)</span>
            ) : null}
          </label>
        ))}
      </fieldset>
    </>
  );
}

function PlatformSwitches() {
  const queryClient = useQueryClient();
  const settings = useQuery({
    queryKey: ["ai-settings"],
    queryFn: getPlatformAiSettings,
    retry: false,
  });
  const [form, setForm] = useState<PlatformAiSettings | null>(null);
  const [limits, setLimits] = useState({ staff: "", daily: "" });
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    if (settings.data) {
      setForm(settings.data);
      setLimits({
        staff: String(settings.data.staffMonthLimit),
        daily: String(settings.data.dailyLimit),
      });
    }
  }, [settings.data]);
  const save = useMutation({
    mutationFn: savePlatformAiSettings,
    onMutate: () => setProblem(null),
    onError: (e) => setProblem(aiSettingsError(e)),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["ai-settings"] }),
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!form) return;
    const staff = Number(limits.staff);
    const daily = Number(limits.daily);
    if (!Number.isInteger(staff) || staff < 0 || staff > 100_000) {
      setProblem("Staff monthly limit: a whole number from 0 to 100 000.");
      return;
    }
    if (!Number.isInteger(daily) || daily < 1 || daily > 1000) {
      setProblem("Daily limit: a whole number from 1 to 1000.");
      return;
    }
    save.mutate({ ...form, staffMonthLimit: staff, dailyLimit: daily });
  }

  return (
    <section className="workspace-panel" aria-labelledby="ai-switches-title">
      <SectionHeader
        eyebrow="POLICY"
        title={<span id="ai-switches-title">Who can use AI help</span>}
      />
      {settings.isLoading || (!form && !settings.isError) ? (
        <LoadingState label="Loading AI settings…" rows={3} />
      ) : settings.isError || !form ? (
        <ErrorState
          title="AI settings didn't load"
          description={aiSettingsError(settings.error)}
          onRetry={() => void settings.refetch()}
        />
      ) : (
        <form onSubmit={submit} noValidate className="ai-settings-form">
          <Switches value={form} onChange={(v) => setForm({ ...form, ...v })} idPrefix="platform" />
          <FormField
            id="ai-staff-limit"
            label="Staff questions a month (each person)"
            hint="Learners get the allowance in their plan (AI questions a month)."
          >
            <Input
              inputMode="numeric"
              value={limits.staff}
              onChange={(e) => setLimits({ ...limits, staff: e.currentTarget.value })}
            />
          </FormField>
          <FormField id="ai-daily-limit" label="Questions a day (each person, everyone)">
            <Input
              inputMode="numeric"
              value={limits.daily}
              onChange={(e) => setLimits({ ...limits, daily: e.currentTarget.value })}
            />
          </FormField>
          <p className="form-hint">
            Always on: learners can't use AI while a test or exam is open; personal details are
            removed before sending; a learner who mentions harm is given help numbers instead of an
            AI answer.
          </p>
          {problem ? (
            <p className="form-message form-message--error" role="alert">
              {problem}
            </p>
          ) : null}
          {save.isSuccess && !problem ? (
            <p className="form-hint" role="status">
              Saved.
            </p>
          ) : null}
          <div className="timetable-form-actions">
            <Button type="submit" disabled={save.isPending}>
              {save.isPending ? "Saving…" : "Save AI settings"}
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}

function Counts({
  title,
  counts,
  label,
}: {
  title: string;
  counts: Record<string, number>;
  label: (k: string) => string;
}) {
  const entries = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  return (
    <div>
      <h3 className="ai-usage-heading">{title}</h3>
      {entries.length === 0 ? (
        <p className="resource-meta">None this month.</p>
      ) : (
        <ul className="calendar-list">
          {entries.map(([k, n]) => (
            <li key={k}>
              <span>{label(k)}</span>
              <strong>{n}</strong>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function UsagePanel({ institutionId }: { institutionId: string | null }) {
  const usage = useQuery({
    queryKey: ["ai-usage", institutionId ?? "all"],
    queryFn: () => getAiUsage(institutionId),
    retry: false,
  });
  const u: AiUsage | undefined = usage.data;
  return (
    <section className="workspace-panel" aria-labelledby="ai-usage-title">
      <SectionHeader
        eyebrow="THIS MONTH"
        title={<span id="ai-usage-title">How AI help is being used</span>}
      />
      {usage.isLoading ? (
        <LoadingState label="Counting this month's requests…" rows={3} />
      ) : usage.isError || !u ? (
        <ErrorState
          title="Usage didn't load"
          description={aiSettingsError(usage.error)}
          onRetry={() => void usage.refetch()}
        />
      ) : u.requests === 0 && Object.keys(u.refused).length === 0 ? (
        <EmptyState icon={Sparkles} title="No AI requests this month" />
      ) : (
        <>
          <p className="resource-meta">
            {u.requests} requests by {u.people} people, {u.answered} answered
            {u.tokens ? `, about ${u.tokens.toLocaleString("en-ZA")} tokens` : ""}. Only counts are
            kept: no questions or answers.
          </p>
          <div className="ai-usage-grid">
            <Counts title="By feature" counts={u.byFeature} label={nameOf} />
            <Counts title="By who asked" counts={u.byAudience} label={nameOf} />
            <Counts title="Outcomes" counts={u.byOutcome} label={(k) => OUTCOME_LABEL[k] ?? k} />
            <Counts title="Not allowed" counts={u.refused} label={aiUnavailableText} />
            <Counts title="Safety checks" counts={u.flagged} label={(k) => FLAG_LABEL[k] ?? k} />
          </div>
        </>
      )}
    </section>
  );
}

/** School → AI: the school's own switches and usage (P10-01). */
export function SchoolAiPage() {
  const { schools, current, choose, isLoading, isError, refetch } =
    useCurrentSchool("school_admin");
  return (
    <AppShell
      role="school_admin"
      eyebrow="SCHOOL ADMINISTRATION"
      title="AI"
      description="Choose whether AI help is available at your school, for which features and to whom. Only counts are kept: no questions or answers."
      topbarExtras={<SchoolSwitcher schools={schools} current={current} onChoose={choose} />}
    >
      {isLoading ? (
        <LoadingState label="Loading your school…" rows={2} />
      ) : isError ? (
        <ErrorState title="Your school didn't load" onRetry={() => void refetch()} />
      ) : !current ? (
        <EmptyState icon={Sparkles} title="No school linked to your account yet" />
      ) : (
        <div key={current.institutionId}>
          <SchoolSwitches institutionId={current.institutionId} />
          <UsagePanel institutionId={current.institutionId} />
        </div>
      )}
    </AppShell>
  );
}

function SchoolSwitches({ institutionId }: { institutionId: string }) {
  const queryClient = useQueryClient();
  const key = ["ai-school-settings", institutionId];
  const settings = useQuery({
    queryKey: key,
    queryFn: () => getSchoolAiSettings(institutionId),
    retry: false,
  });
  const [form, setForm] = useState<AiSwitches | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    if (settings.data) setForm(settings.data.school);
  }, [settings.data]);
  const save = useMutation({
    mutationFn: (s: AiSwitches) => saveSchoolAiSettings(institutionId, s),
    onMutate: () => setProblem(null),
    onError: (e) => setProblem(aiSettingsError(e)),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: key }),
  });

  return (
    <section className="workspace-panel" aria-labelledby="ai-school-title">
      <SectionHeader
        eyebrow="POLICY"
        title={<span id="ai-school-title">AI help at your school</span>}
      />
      {settings.isLoading || (!form && !settings.isError) ? (
        <LoadingState label="Loading AI settings…" rows={3} />
      ) : settings.isError || !form || !settings.data ? (
        <ErrorState
          title="AI settings didn't load"
          description={aiSettingsError(settings.error)}
          onRetry={() => void settings.refetch()}
        />
      ) : (
        <form
          noValidate
          className="ai-settings-form"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate(form);
          }}
        >
          <Switches
            value={form}
            onChange={setForm}
            platform={settings.data.platform}
            idPrefix="school"
          />
          <p className="form-hint">
            Learners also need a plan that includes AI questions, and can't use AI while a test or
            exam is open. Teachers will be able to switch the tutor off for their own classes, and
            parents for their own children (P10-02).
          </p>
          {problem ? (
            <p className="form-message form-message--error" role="alert">
              {problem}
            </p>
          ) : null}
          {save.isSuccess && !problem ? (
            <p className="form-hint" role="status">
              Saved.
            </p>
          ) : null}
          <div className="timetable-form-actions">
            <Button type="submit" disabled={save.isPending}>
              {save.isPending ? "Saving…" : "Save"}
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}
