import { useState } from "react";

import { AppShell } from "@/components/app-shell/app-shell";
import { FormField } from "@/components/design/form-field";
import { Button } from "@/components/ui/button";
import { INTERFACE_LANGUAGES, type InterfaceLanguage } from "@/i18n/messages";
import {
  DEFAULT_PREFERENCES,
  useDisplayPreferences,
  type DisplayPreferences,
  type TextSize,
} from "@/i18n/preferences";

/** My profile → Display and language (P10-08). Saved on this device. */
export function DisplaySettingsPage() {
  const { preferences, setPreferences, t } = useDisplayPreferences();
  const [saved, setSaved] = useState(false);

  const update = (patch: Partial<DisplayPreferences>) => {
    setPreferences({ ...preferences, ...patch });
    setSaved(true);
  };

  const sizes: { value: TextSize; label: string }[] = [
    { value: "normal", label: t("display.textNormal") },
    { value: "large", label: t("display.textLarge") },
    { value: "larger", label: t("display.textLarger") },
  ];

  const toggles: {
    key: "highContrast" | "reduceMotion" | "underlineLinks";
    label: string;
    hint?: string;
  }[] = [
    { key: "highContrast", label: t("display.contrast"), hint: t("display.contrastHint") },
    { key: "reduceMotion", label: t("display.motion"), hint: t("display.motionHint") },
    { key: "underlineLinks", label: t("display.underline") },
  ];

  return (
    <AppShell role={null} title={t("display.title")} description={t("display.description")}>
      <section className="workspace-panel display-settings" aria-label={t("display.title")}>
        <FormField
          id="display-language"
          label={t("display.language")}
          hint={t("display.languageHint")}
        >
          <select
            className="native-select"
            value={preferences.language}
            onChange={(e) => update({ language: e.currentTarget.value as InterfaceLanguage })}
          >
            {INTERFACE_LANGUAGES.map((l) => (
              <option key={l.code} value={l.code} lang={l.htmlLang}>
                {l.label}
              </option>
            ))}
          </select>
        </FormField>

        <fieldset className="display-choice">
          <legend>{t("display.textSize")}</legend>
          {sizes.map((s) => (
            <label key={s.value} className={`display-size display-size--${s.value}`}>
              <input
                type="radio"
                name="text-size"
                value={s.value}
                checked={preferences.textSize === s.value}
                onChange={() => update({ textSize: s.value })}
              />
              {s.label}
            </label>
          ))}
        </fieldset>

        {toggles.map((toggle) => (
          <label key={toggle.key} className="display-toggle">
            <input
              type="checkbox"
              checked={preferences[toggle.key]}
              onChange={(e) => update({ [toggle.key]: e.currentTarget.checked })}
            />
            <span>
              <strong>{toggle.label}</strong>
              {toggle.hint ? <span className="resource-meta">{toggle.hint}</span> : null}
            </span>
          </label>
        ))}

        <div className="resource-form-actions">
          <Button type="button" variant="outline" onClick={() => update(DEFAULT_PREFERENCES)}>
            {t("display.reset")}
          </Button>
          {saved ? (
            <span className="resource-meta" role="status">
              {t("display.saved")}
            </span>
          ) : null}
        </div>
      </section>
    </AppShell>
  );
}
