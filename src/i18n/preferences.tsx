import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

import {
  INTERFACE_LANGUAGES,
  navLabel,
  translate,
  type InterfaceLanguage,
  type MessageKey,
} from "./messages";

/**
 * Display and language preferences (tracker P10-08), kept on this device.
 * Applied to <html>: lang, a text-size scale, and data attributes the CSS
 * uses for high contrast, reduced movement and underlined links.
 */
export type TextSize = "normal" | "large" | "larger";

export interface DisplayPreferences {
  language: InterfaceLanguage;
  textSize: TextSize;
  highContrast: boolean;
  reduceMotion: boolean;
  underlineLinks: boolean;
}

export const DEFAULT_PREFERENCES: DisplayPreferences = {
  language: "en",
  textSize: "normal",
  highContrast: false,
  reduceMotion: false,
  underlineLinks: false,
};

const STORAGE_KEY = "learnbridge.display";

const isLanguage = (v: unknown): v is InterfaceLanguage =>
  INTERFACE_LANGUAGES.some((l) => l.code === v);

export function readPreferences(raw: string | null): DisplayPreferences {
  try {
    const o = JSON.parse(raw ?? "{}") as Record<string, unknown>;
    return {
      language: isLanguage(o["language"]) ? o["language"] : "en",
      textSize: o["textSize"] === "large" || o["textSize"] === "larger" ? o["textSize"] : "normal",
      highContrast: o["highContrast"] === true,
      reduceMotion: o["reduceMotion"] === true,
      underlineLinks: o["underlineLinks"] === true,
    };
  } catch {
    return DEFAULT_PREFERENCES;
  }
}

function apply(p: DisplayPreferences) {
  const root = document.documentElement;
  root.lang = INTERFACE_LANGUAGES.find((l) => l.code === p.language)?.htmlLang ?? "en-ZA";
  root.dataset["textSize"] = p.textSize;
  root.dataset["contrast"] = p.highContrast ? "high" : "normal";
  root.dataset["motion"] = p.reduceMotion ? "reduce" : "normal";
  root.dataset["links"] = p.underlineLinks ? "underline" : "normal";
}

interface Ctx {
  preferences: DisplayPreferences;
  setPreferences: (p: DisplayPreferences) => void;
  t: (key: MessageKey) => string;
  nav: (id: string, fallback: string) => string;
}

const PreferencesContext = createContext<Ctx>({
  preferences: DEFAULT_PREFERENCES,
  setPreferences: () => undefined,
  t: (key) => translate("en", key),
  nav: (_id, fallback) => fallback,
});

export function DisplayPreferencesProvider({ children }: { children: ReactNode }) {
  const [preferences, setState] = useState(DEFAULT_PREFERENCES);

  useEffect(() => {
    let stored: string | null = null;
    try {
      stored = window.localStorage.getItem(STORAGE_KEY);
    } catch {
      stored = null;
    }
    const p = readPreferences(stored);
    setState(p);
    apply(p);
  }, []);

  const setPreferences = useCallback((p: DisplayPreferences) => {
    setState(p);
    apply(p);
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(p));
    } catch {
      // Private browsing: the setting lasts until the page is reloaded.
    }
  }, []);

  const value = useMemo<Ctx>(
    () => ({
      preferences,
      setPreferences,
      t: (key) => translate(preferences.language, key),
      nav: (id, fallback) => navLabel(preferences.language, id, fallback),
    }),
    [preferences, setPreferences],
  );

  return <PreferencesContext.Provider value={value}>{children}</PreferencesContext.Provider>;
}

export const useDisplayPreferences = () => useContext(PreferencesContext);
export const useT = () => useContext(PreferencesContext).t;
