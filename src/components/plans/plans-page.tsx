import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CreditCard } from "lucide-react";
import { useState, type FormEvent } from "react";

import { AppShell } from "@/components/app-shell/app-shell";
import { FormField } from "@/components/design/form-field";
import { SectionHeader } from "@/components/design/page-header";
import { EmptyState, ErrorState, LoadingState } from "@/components/design/states";
import { StatusPill } from "@/components/design/status-pill";
import { SchoolShell } from "@/components/school/school-shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  BOOLEAN_FEATURES,
  EMPTY_PLAN,
  featureSummary,
  formatPrice,
  formFromPlan,
  INTERVALS,
  intervalLabel,
  planError,
  validatePlan,
  type BillingInterval,
  type Plan,
  type PlanErrors,
  type PlanForm,
} from "@/domain/plans";
import { listGradeLevels } from "@/lib/school-settings";
import { listPlans, savePlan } from "@/lib/plans";

/** Admin → Plans: the platform's subscription plans (P9-01). */
export function AdminPlansPage() {
  return (
    <AppShell
      role="platform_admin"
      eyebrow="PLATFORM ADMINISTRATION"
      title="Plans"
      description="Set the subscription plans every learner can choose from: price, how often it's paid, grades and what it unlocks."
    >
      <PlansPanel institutionId={null} />
    </AppShell>
  );
}

/** School → Plans: the school's own packages, beside the platform's plans (P9-01). */
export function SchoolPlansPage() {
  return (
    <SchoolShell
      title="Plans"
      description="Offer your own packages to learners at your school. The platform's plans are shown for reference and can't be changed here."
    >
      {(school) => <PlansPanel institutionId={school.institutionId} />}
    </SchoolShell>
  );
}

const plansKey = (institutionId: string | null) => ["plans", institutionId ?? "platform"];

function PlansPanel({ institutionId }: { institutionId: string | null }) {
  const plans = useQuery({
    queryKey: plansKey(institutionId),
    retry: false,
    queryFn: () => listPlans(institutionId),
  });
  const [editing, setEditing] = useState<Plan | "new" | null>(null);
  return (
    <>
      <section className="workspace-panel" aria-labelledby="plans-title">
        <SectionHeader
          eyebrow="SUBSCRIPTIONS"
          title={
            <span id="plans-title">
              {institutionId ? "Your packages and platform plans" : "Platform plans"}
            </span>
          }
          action={
            editing === null ? (
              <Button type="button" size="sm" onClick={() => setEditing("new")}>
                Add a plan
              </Button>
            ) : null
          }
        />
        {plans.isLoading ? (
          <LoadingState label="Loading plans…" rows={3} />
        ) : plans.isError ? (
          <ErrorState
            title="Plans didn't load"
            description={planError(plans.error).message}
            onRetry={() => void plans.refetch()}
          />
        ) : (plans.data ?? []).length === 0 ? (
          <EmptyState
            icon={CreditCard}
            title="No plans yet"
            description="Add a plan so parents have something to choose."
          />
        ) : (
          <ul className="plan-list" aria-label="Plans">
            {plans.data!.map((p) => (
              <PlanCard
                key={p.id}
                plan={p}
                editable={p.institutionId === institutionId}
                onEdit={() => setEditing(p)}
              />
            ))}
          </ul>
        )}
      </section>
      {editing !== null ? (
        <PlanEditor
          key={editing === "new" ? "new" : editing.id}
          institutionId={institutionId}
          editing={editing === "new" ? null : editing}
          onDone={() => setEditing(null)}
        />
      ) : null}
    </>
  );
}

function PlanCard({
  plan: p,
  editable,
  onEdit,
}: {
  plan: Plan;
  editable: boolean;
  onEdit: () => void;
}) {
  const features = featureSummary(p.features);
  return (
    <li className="plan-card" aria-label={p.name}>
      <div className="sent-notice-head">
        <strong>{p.name}</strong>
        <span className="plan-price">
          {formatPrice(p.priceCents)} <small>{intervalLabel(p.interval, p.durationDays)}</small>
        </span>
      </div>
      {p.description ? <p>{p.description}</p> : null}
      <div className="sent-notice-meta">
        {p.institutionId === null ? (
          <StatusPill tone="info">Platform plan</StatusPill>
        ) : (
          <StatusPill>School package</StatusPill>
        )}
        {!p.isActive ? <StatusPill tone="warning">Switched off</StatusPill> : null}
        <span>{p.gradeCodes === null ? "All grades" : p.gradeCodes.join(", ")}</span>
      </div>
      <ul className="plan-features" aria-label={`${p.name} includes`}>
        {features.length === 0 ? <li>No extras</li> : features.map((f) => <li key={f}>{f}</li>)}
      </ul>
      {editable ? (
        <div className="timetable-slot-actions">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={onEdit}
            aria-label={`Change ${p.name}`}
          >
            Change
          </Button>
        </div>
      ) : null}
    </li>
  );
}

function PlanEditor({
  institutionId,
  editing,
  onDone,
}: {
  institutionId: string | null;
  editing: Plan | null;
  onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const grades = useQuery({ queryKey: ["grade-levels"], retry: false, queryFn: listGradeLevels });
  const [form, setForm] = useState<PlanForm>(editing ? formFromPlan(editing) : EMPTY_PLAN);
  const [errors, setErrors] = useState<PlanErrors>({});
  const save = useMutation({
    mutationFn: (f: PlanForm) => savePlan(institutionId, editing?.id ?? null, f),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: plansKey(institutionId) });
      onDone();
    },
    onError: (error) => {
      const { field, message } = planError(error);
      if (field) setErrors({ [field]: message });
    },
  });
  const failure = save.error ? planError(save.error) : null;
  const set = (patch: Partial<PlanForm>) => setForm((f) => ({ ...f, ...patch }));
  const toggleGrade = (code: string, on: boolean) =>
    set({
      gradeCodes: on ? [...form.gradeCodes, code] : form.gradeCodes.filter((g) => g !== code),
    });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const found = validatePlan(form);
    setErrors(found);
    if (Object.keys(found).length === 0) save.mutate(form);
  };

  return (
    <section className="workspace-panel" aria-labelledby="plan-form-title">
      <SectionHeader
        eyebrow={editing ? "CHANGE PLAN" : "NEW PLAN"}
        title={
          <span id="plan-form-title">{editing ? `Change ${editing.name}` : "Add a plan"}</span>
        }
      />
      <form
        className="timetable-form"
        onSubmit={submit}
        noValidate
        aria-labelledby="plan-form-title"
      >
        <div className="timetable-form-grid">
          <FormField id="plan-name" label="Name" error={errors.name} required>
            <Input
              value={form.name}
              maxLength={80}
              onChange={(e) => set({ name: e.target.value })}
            />
          </FormField>
          <FormField id="plan-price" label="Price (rand)" error={errors.price} required>
            <Input
              inputMode="decimal"
              value={form.price}
              onChange={(e) => set({ price: e.target.value })}
            />
          </FormField>
          <FormField id="plan-interval" label="Paid" error={errors.interval} required>
            <select
              value={form.interval}
              onChange={(e) => set({ interval: e.target.value as BillingInterval })}
            >
              {INTERVALS.map((i) => (
                <option key={i.code} value={i.code}>
                  {i.label}
                </option>
              ))}
            </select>
          </FormField>
          {form.interval === "custom" ? (
            <FormField
              id="plan-days"
              label="Days covered by one payment"
              error={errors.duration}
              required
            >
              <Input
                inputMode="numeric"
                value={form.durationDays}
                onChange={(e) => set({ durationDays: e.target.value })}
              />
            </FormField>
          ) : null}
        </div>
        <FormField id="plan-description" label="Description" error={errors.description}>
          <Input
            value={form.description}
            maxLength={300}
            onChange={(e) => set({ description: e.target.value })}
          />
        </FormField>
        <fieldset className="contact-choices">
          <legend>Grades (none ticked means every grade)</legend>
          {(grades.data ?? []).map((g) => (
            <label key={g.code}>
              <input
                type="checkbox"
                checked={form.gradeCodes.includes(g.code)}
                onChange={(e) => toggleGrade(g.code, e.target.checked)}
              />
              {g.label}
            </label>
          ))}
          {errors.grades ? <p className="form-error">{errors.grades}</p> : null}
        </fieldset>
        <fieldset className="contact-choices">
          <legend>What the plan unlocks</legend>
          {BOOLEAN_FEATURES.map((f) => {
            const field = (
              {
                live_lessons: "liveLessons",
                recordings: "recordings",
                assessments: "assessments",
                downloads: "downloads",
              } as const
            )[f.key];
            return (
              <label key={f.key}>
                <input
                  type="checkbox"
                  checked={form[field]}
                  onChange={(e) => set({ [field]: e.target.checked })}
                />
                {f.label}
              </label>
            );
          })}
        </fieldset>
        <FormField
          id="plan-ai"
          label="AI study questions a month"
          error={errors.features}
          hint="0 switches AI help off for this plan"
        >
          <Input
            inputMode="numeric"
            value={form.aiQuestions}
            onChange={(e) => set({ aiQuestions: e.target.value })}
          />
        </FormField>
        <label className="timetable-check">
          <input
            type="checkbox"
            checked={form.isActive}
            onChange={(e) => set({ isActive: e.target.checked })}
          />
          Available to sign up for (switching it off keeps current subscribers)
        </label>
        {failure && !failure.field ? (
          <p className="form-message form-message--error" role="alert">
            {failure.message}
          </p>
        ) : null}
        <div className="timetable-form-actions">
          <Button type="submit" disabled={save.isPending}>
            {editing ? "Save changes" : "Add plan"}
          </Button>
          <Button type="button" variant="ghost" onClick={onDone}>
            Cancel
          </Button>
        </div>
      </form>
    </section>
  );
}
