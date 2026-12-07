import { Link } from "@tanstack/react-router";
import { useMemo, useState, type FormEvent } from "react";

import { FormField } from "@/components/design/form-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { relationshipLabel } from "@/domain/guardians";
import {
  LEARNER_CATEGORIES,
  LEARNING_MODES,
  learnerError,
  validateLearner,
  type LearnerCategory,
  type LearnerErrors,
  type LearnerForm,
  type LearningMode,
} from "@/domain/learners";
import { LANGUAGES, type LanguageCode } from "@/domain/profile";

import type { LearnerOptions } from "./use-learner-options";

/**
 * Register or edit a learner. `onSubmit` sends the form; a database refusal
 * is shown next to the field it names.
 */
export function LearnerFormView({
  idPrefix,
  initial,
  options,
  registering,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  idPrefix: string;
  initial: LearnerForm;
  options: LearnerOptions;
  registering: boolean;
  submitLabel: string;
  onSubmit: (form: LearnerForm) => Promise<void>;
  onCancel?: () => void;
}) {
  const [form, setForm] = useState<LearnerForm>(initial);
  const [errors, setErrors] = useState<LearnerErrors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [guardianSearch, setGuardianSearch] = useState("");
  const set = <K extends keyof LearnerForm>(k: K, v: LearnerForm[K]) =>
    setForm((f) => ({ ...f, [k]: v }));

  const grade = options.allGrades.find((g) => g.code === form.gradeCode);
  const subjects = useMemo(() => {
    const codes = grade ? options.offeredFor(grade.code) : [];
    return options.subjects.filter((x) => codes.includes(x.code));
  }, [options, grade]);

  function chooseGrade(code: string) {
    const next = options.allGrades.find((g) => g.code === code);
    const fits = new Set(next ? options.offeredFor(next.code) : []);
    setForm((f) => ({
      ...f,
      gradeCode: code,
      subjectCodes: f.subjectCodes.filter((c) => fits.has(c)),
    }));
  }

  function toggleGuardian(id: string, on: boolean) {
    setForm((f) => {
      const ids = on ? [...f.guardianIds, id] : f.guardianIds.filter((g) => g !== id);
      const primary =
        f.primaryGuardianId && ids.includes(f.primaryGuardianId)
          ? f.primaryGuardianId
          : (ids[0] ?? null);
      return { ...f, guardianIds: ids, primaryGuardianId: primary };
    });
  }

  function toggleSubject(code: string, on: boolean) {
    setForm((f) => ({
      ...f,
      subjectCodes: on ? [...f.subjectCodes, code] : f.subjectCodes.filter((c) => c !== code),
    }));
  }

  // Linked guardians stay listed even when they don't match the search.
  const q = guardianSearch.trim().toLowerCase();
  const shownGuardians = options.guardians.filter(
    (g) =>
      form.guardianIds.includes(g.id) ||
      !q ||
      `${g.firstName} ${g.lastName}`.toLowerCase().includes(q),
  );

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFailure(null);
    const problems = validateLearner(form, {
      registering,
      offeredGrades: options.grades.map((g) => g.code),
    });
    setErrors(problems);
    if (Object.keys(problems).length > 0) return;
    setBusy(true);
    try {
      await onSubmit(form);
    } catch (error) {
      const { field, message } = learnerError(error);
      if (field) setErrors({ [field]: message });
      else setFailure(message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="learner-form" onSubmit={(e) => void submit(e)} noValidate>
      <fieldset className="learner-form-section">
        <legend>Learner</legend>
        <div className="school-form">
          <FormField id={`${idPrefix}-first`} label="First name" error={errors.firstName} required>
            <Input
              value={form.firstName}
              maxLength={80}
              autoComplete="off"
              onChange={(e) => set("firstName", e.currentTarget.value)}
            />
          </FormField>
          <FormField id={`${idPrefix}-last`} label="Surname" error={errors.lastName} required>
            <Input
              value={form.lastName}
              maxLength={80}
              autoComplete="off"
              onChange={(e) => set("lastName", e.currentTarget.value)}
            />
          </FormField>
          <FormField
            id={`${idPrefix}-preferred`}
            label="Preferred name"
            hint="Optional: what they like to be called."
            error={errors.preferredName}
          >
            <Input
              value={form.preferredName}
              maxLength={80}
              autoComplete="off"
              onChange={(e) => set("preferredName", e.currentTarget.value)}
            />
          </FormField>
          <FormField
            id={`${idPrefix}-dob`}
            label="Date of birth"
            error={errors.dateOfBirth}
            required
          >
            <Input
              type="date"
              value={form.dateOfBirth}
              onChange={(e) => set("dateOfBirth", e.currentTarget.value)}
            />
          </FormField>
          <FormField id={`${idPrefix}-language`} label="Home language" error={errors.homeLanguage}>
            <select
              className="native-select"
              value={form.homeLanguage}
              onChange={(e) => set("homeLanguage", e.currentTarget.value as LanguageCode | "")}
            >
              <option value="">Not recorded</option>
              {LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.name}
                </option>
              ))}
            </select>
          </FormField>
        </div>
      </fieldset>

      <fieldset className="learner-form-section">
        <legend>School</legend>
        <div className="school-form">
          <FormField
            id={`${idPrefix}-grade`}
            label="Grade"
            error={errors.gradeCode}
            hint={
              options.grades.length === 0 ? (
                <>
                  Your school has no grades yet.{" "}
                  <Link to="/school/settings">Add them in Settings</Link>.
                </>
              ) : undefined
            }
            required
          >
            <select
              className="native-select"
              value={form.gradeCode}
              onChange={(e) => chooseGrade(e.currentTarget.value)}
            >
              <option value="">Choose…</option>
              {options.grades.map((g) => (
                <option key={g.code} value={g.code}>
                  {g.label}
                </option>
              ))}
            </select>
          </FormField>
          <FormField id={`${idPrefix}-category`} label="Type of learner">
            <select
              className="native-select"
              value={form.category}
              onChange={(e) => set("category", e.currentTarget.value as LearnerCategory)}
            >
              {LEARNER_CATEGORIES.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
          </FormField>
          <FormField id={`${idPrefix}-mode`} label="How they attend">
            <select
              className="native-select"
              value={form.learningMode}
              onChange={(e) => set("learningMode", e.currentTarget.value as LearningMode)}
            >
              {LEARNING_MODES.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
          </FormField>
        </div>
      </fieldset>

      <fieldset
        className="learner-form-section"
        aria-describedby={errors.guardians ? `${idPrefix}-guardians-error` : undefined}
      >
        <legend>Parents and guardians</legend>
        {options.guardians.length === 0 ? (
          <p className="people-note">
            No parent or guardian records yet. <Link to="/school/parents">Add them on Parents</Link>{" "}
            first. Learners under 18 need at least one.
          </p>
        ) : (
          <>
            {options.guardians.length > 8 ? (
              <FormField id={`${idPrefix}-guardian-search`} label="Find a parent">
                <Input
                  type="search"
                  value={guardianSearch}
                  onChange={(e) => setGuardianSearch(e.currentTarget.value)}
                />
              </FormField>
            ) : null}
            <ul className="learner-choices" aria-label="Parents and guardians to link">
              {shownGuardians.map((g) => {
                const name = `${g.firstName} ${g.lastName}`;
                const linked = form.guardianIds.includes(g.id);
                return (
                  <li key={g.id}>
                    <label>
                      <input
                        type="checkbox"
                        checked={linked}
                        onChange={(e) => toggleGuardian(g.id, e.currentTarget.checked)}
                      />
                      {name}{" "}
                      <span className="people-note">· {relationshipLabel(g.relationship)}</span>
                    </label>
                    {linked && form.guardianIds.length > 1 ? (
                      <label className="learner-primary">
                        <input
                          type="radio"
                          name={`${idPrefix}-primary`}
                          checked={form.primaryGuardianId === g.id}
                          onChange={() => set("primaryGuardianId", g.id)}
                        />
                        Main contact
                      </label>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </>
        )}
        {errors.guardians ? (
          <p id={`${idPrefix}-guardians-error`} className="form-error">
            {errors.guardians}
          </p>
        ) : null}
      </fieldset>

      <fieldset
        className="learner-form-section"
        aria-describedby={errors.subjects ? `${idPrefix}-subjects-error` : undefined}
      >
        <legend>Subjects</legend>
        {!grade ? (
          <p className="people-note">Choose a grade to see its subjects.</p>
        ) : (
          <ul className="learner-choices learner-choices--grid" aria-label="Subjects">
            {subjects.map((s) => (
              <li key={s.code}>
                <label>
                  <input
                    type="checkbox"
                    checked={form.subjectCodes.includes(s.code)}
                    onChange={(e) => toggleSubject(s.code, e.currentTarget.checked)}
                  />
                  {s.name}
                </label>
              </li>
            ))}
          </ul>
        )}
        {errors.subjects ? (
          <p id={`${idPrefix}-subjects-error`} className="form-error">
            {errors.subjects}
          </p>
        ) : null}
      </fieldset>

      {registering ? (
        <fieldset
          className="learner-form-section"
          aria-describedby={errors.consent ? `${idPrefix}-consent-error` : undefined}
        >
          <legend>Consent</legend>
          <label className="learner-consent">
            <input
              type="checkbox"
              checked={form.consent}
              onChange={(e) => set("consent", e.currentTarget.checked)}
            />
            <span>
              The learner's parent or guardian (or the learner, if 18 or older) has agreed to the
              school keeping this information on LearnBridge, as required by POPIA.
            </span>
          </label>
          {errors.consent ? (
            <p id={`${idPrefix}-consent-error`} className="form-error">
              {errors.consent}
            </p>
          ) : null}
        </fieldset>
      ) : null}

      {failure ? (
        <p className="form-message form-message--error" role="alert">
          {failure}
        </p>
      ) : null}
      <span className="people-confirm">
        <Button type="submit" disabled={busy}>
          {busy ? "Saving…" : submitLabel}
        </Button>
        {onCancel ? (
          <Button type="button" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        ) : null}
      </span>
    </form>
  );
}
