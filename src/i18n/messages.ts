/**
 * Interface text in each language (tracker P10-08). English is complete; other
 * languages fall back to English for anything not translated yet, so a
 * translator can add lines here without changing any screen.
 *
 * Keys name a place in the interface. Menu items use "nav.<id>", matching the
 * ids in src/domain/navigation.ts.
 *
 * The translations below are first drafts and must be checked by a fluent
 * speaker before release.
 */

export const INTERFACE_LANGUAGES = [
  { code: "en", label: "English", htmlLang: "en-ZA" },
  { code: "af", label: "Afrikaans", htmlLang: "af" },
  { code: "zu", label: "isiZulu", htmlLang: "zu" },
] as const;

export type InterfaceLanguage = (typeof INTERFACE_LANGUAGES)[number]["code"];

const en = {
  "shell.skip": "Skip to main content",
  "shell.menu": "Menu",
  "shell.mainNav": "Main navigation",
  "shell.home": "LearnBridge home",
  "shell.switchRole": "Switch role",
  "shell.accountMenu": "Account menu",
  "shell.accountOptions": "Account options",
  "shell.myProfile": "My profile",
  "shell.notifications": "Notifications",
  "shell.display": "Display and language",
  "shell.signOut": "Sign out",
  "shell.signIn": "Sign in",
  "shell.tagline": "Learning, connected.",
  "nav.home": "Home",
  "nav.overview": "Overview",
  "nav.classes": "My classes",
  "nav.timetable": "Timetable",
  "nav.resources": "Resources",
  "nav.homework": "Homework",
  "nav.messages": "Messages",
  "nav.profile": "My profile",
  "nav.offline": "Offline",
  "nav.library": "Library",
  "nav.whiteboard": "Whiteboard",
  "nav.papers": "Question papers",
  "nav.learners": "Learners",
  "nav.subjects": "Subjects",
  "nav.staff": "Staff",
  "nav.parents": "Parents",
  "nav.settings": "Settings",
  "nav.notices": "Notices",
  "nav.schools": "Schools",
  "nav.people": "People",
  "nav.audit": "Audit log",
  "display.title": "Display and language",
  "display.description":
    "Make LearnBridge easier to read and use. These settings are kept on this device.",
  "display.language": "Language",
  "display.languageHint": "Screens that aren't translated yet stay in English.",
  "display.textSize": "Text size",
  "display.textNormal": "Normal",
  "display.textLarge": "Large",
  "display.textLarger": "Larger",
  "display.contrast": "High contrast",
  "display.contrastHint": "Stronger colours and borders.",
  "display.motion": "Reduce movement",
  "display.motionHint": "Turns off animations. Your device's own setting is followed too.",
  "display.underline": "Underline links",
  "display.saved": "Saved on this device.",
  "display.reset": "Back to the usual settings",
} as const;

export type MessageKey = keyof typeof en;

const af: Partial<Record<MessageKey, string>> = {
  "shell.skip": "Slaan oor na die hoofinhoud",
  "shell.menu": "Kieslys",
  "shell.mainNav": "Hoofnavigasie",
  "shell.home": "LearnBridge-tuisblad",
  "shell.switchRole": "Wissel rol",
  "shell.accountMenu": "Rekeningkieslys",
  "shell.myProfile": "My profiel",
  "shell.notifications": "Kennisgewings",
  "shell.display": "Vertoning en taal",
  "shell.signOut": "Teken uit",
  "shell.signIn": "Teken in",
  "nav.home": "Tuis",
  "nav.overview": "Oorsig",
  "nav.classes": "My klasse",
  "nav.timetable": "Rooster",
  "nav.resources": "Hulpbronne",
  "nav.homework": "Huiswerk",
  "nav.messages": "Boodskappe",
  "nav.profile": "My profiel",
  "nav.offline": "Vanlyn",
  "nav.library": "Biblioteek",
  "nav.learners": "Leerders",
  "nav.subjects": "Vakke",
  "nav.staff": "Personeel",
  "nav.parents": "Ouers",
  "nav.settings": "Instellings",
  "display.title": "Vertoning en taal",
  "display.language": "Taal",
  "display.textSize": "Teksgrootte",
  "display.textNormal": "Normaal",
  "display.textLarge": "Groot",
  "display.textLarger": "Groter",
  "display.contrast": "Hoë kontras",
  "display.motion": "Minder beweging",
  "display.underline": "Onderstreep skakels",
  "display.saved": "Op hierdie toestel gestoor.",
};

const zu: Partial<Record<MessageKey, string>> = {
  "shell.skip": "Yeqa uye kokuqukethwe okuyinhloko",
  "shell.menu": "Imenyu",
  "shell.myProfile": "Iphrofayela yami",
  "shell.notifications": "Izaziso",
  "shell.display": "Ukubukeka nolimi",
  "shell.signOut": "Phuma",
  "shell.signIn": "Ngena",
  "nav.home": "Ekhaya",
  "nav.timetable": "Uhlelo lwezifundo",
  "nav.resources": "Izinsiza",
  "nav.homework": "Umsebenzi wasekhaya",
  "nav.messages": "Imilayezo",
  "nav.profile": "Iphrofayela yami",
  "display.title": "Ukubukeka nolimi",
  "display.language": "Ulimi",
  "display.textSize": "Usayizi wombhalo",
};

export const MESSAGES: Record<InterfaceLanguage, Partial<Record<MessageKey, string>>> = {
  en,
  af,
  zu,
};

/** The text for a key in a language, falling back to English. */
export function translate(language: InterfaceLanguage, key: MessageKey): string {
  return MESSAGES[language][key] ?? en[key];
}

/** Menu labels: translated when known, otherwise the menu's own label. */
export function navLabel(language: InterfaceLanguage, id: string, fallback: string): string {
  const key = `nav.${id}` as MessageKey;
  return key in en
    ? (MESSAGES[language][key] ?? (language === "en" ? en[key] : fallback))
    : fallback;
}
