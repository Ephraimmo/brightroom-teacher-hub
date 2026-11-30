/**
 * Parent link codes (tracker P3-06): a school prints a one-time code for a
 * learner, and the parent enters it to link that child to their account.
 * The database makes, checks and rate-limits codes
 * (db/pending/P3-06-link-children.sql).
 */

/** The alphabet codes use: no 0/O or 1/I look-alikes. */
export const LINK_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** "grnr tj26" → "GRNR-TJ26". Anything else is returned trimmed and upper-cased. */
export function normalizeLinkCode(input: string): string {
  const compact = input.toUpperCase().replace(/[^A-Z0-9]/g, "");
  return compact.length === 8
    ? `${compact.slice(0, 4)}-${compact.slice(4)}`
    : input.trim().toUpperCase();
}

/** Eight letters and digits, ignoring spaces and dashes. */
export function looksLikeLinkCode(input: string): boolean {
  return /^[A-Z0-9]{8}$/.test(input.toUpperCase().replace(/[^A-Z0-9]/g, ""));
}

export type LinkStatus = "linked" | "already_linked" | "invalid" | "locked";

export function linkResultMessage(
  status: LinkStatus,
  child: string | null,
  school: string | null,
): { ok: boolean; text: string } {
  switch (status) {
    case "linked":
      return {
        ok: true,
        text: `${child ?? "Your child"} at ${school ?? "their school"} is now linked to your account.`,
      };
    case "already_linked":
      return {
        ok: true,
        text: `${child ?? "This child"} is already linked to your account. The code wasn't used.`,
      };
    case "locked":
      return {
        ok: false,
        text: "Too many codes that didn't work. Wait an hour, then try again, or ask the school for a new code.",
      };
    default:
      return {
        ok: false,
        text: "That code didn't work. Check it with the school: codes work once, for 14 days, and only the newest one works.",
      };
  }
}

export function linkErrorMessage(error: unknown): string {
  const code =
    error && typeof error === "object" ? String((error as { code?: unknown }).code ?? "") : "";
  switch (code) {
    case "LBR82":
      return "Confirm your email address first (check your inbox), then enter the code.";
    case "LBR60":
      return "Choose how you're related to the child.";
    case "LBR80":
      return "This learner isn't enrolled at your school, so no code can be made.";
    case "LBR03":
      return "That learner couldn't be found at your school.";
    case "42501":
      return "You're not allowed to do this.";
    case "PGRST202":
      return "This isn't switched on in the database yet. The pending database updates (db/pending) need to be applied in Lovable.";
    default:
      return "Something went wrong. Please try again.";
  }
}
