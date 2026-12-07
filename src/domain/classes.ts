/**
 * Classes and class lists (tracker P3-08). The database enforces the same
 * rules (db/pending/P3-08-classes.sql).
 */

export interface ClassForm {
  name: string;
  gradeCode: string;
  academicYearId: string;
  /** Empty means no limit. */
  capacity: string;
  room: string;
}

export const EMPTY_CLASS: ClassForm = {
  name: "",
  gradeCode: "",
  academicYearId: "",
  capacity: "",
  room: "",
};

export type ClassField = "name" | "gradeCode" | "academicYearId" | "capacity" | "room";
export type ClassErrors = Partial<Record<ClassField, string>>;

export const CLASS_MESSAGES: Record<ClassField, string> = {
  name: "Give the class a name, like 9A (up to 40 characters).",
  gradeCode: "Choose a grade your school offers.",
  academicYearId: "Choose an academic year. Add years in Settings.",
  capacity: "Capacity is a number from 1 to 200, or leave it empty.",
  room: "Keep the room under 40 characters.",
};

export function validateClass(form: ClassForm): ClassErrors {
  const errors: ClassErrors = {};
  const name = form.name.trim();
  if (!name || name.length > 40) errors.name = CLASS_MESSAGES.name;
  if (!form.gradeCode) errors.gradeCode = CLASS_MESSAGES.gradeCode;
  if (!form.academicYearId) errors.academicYearId = CLASS_MESSAGES.academicYearId;
  const cap = form.capacity.trim();
  if (cap && !(/^\d+$/.test(cap) && Number(cap) >= 1 && Number(cap) <= 200)) {
    errors.capacity = CLASS_MESSAGES.capacity;
  }
  if (form.room.trim().length > 40) errors.room = CLASS_MESSAGES.room;
  return errors;
}

const HINTS: Record<string, ClassField> = {
  name: "name",
  grade: "gradeCode",
  year: "academicYearId",
  capacity: "capacity",
  room: "room",
};

const SETUP_MISSING =
  "This isn't switched on in the database yet. The pending database updates (db/pending) need to be applied in Lovable.";

export function classError(error: unknown): { field: ClassField | null; message: string } {
  const e = error && typeof error === "object" ? (error as Record<string, unknown>) : {};
  const code = String(e["code"] ?? "");
  const hint = String(e["hint"] ?? "");
  switch (code) {
    case "LBR85": {
      const field = HINTS[hint] ?? null;
      if (hint === "grade" && String(e["message"] ?? "").startsWith("Move")) {
        return { field, message: "Move the learners out of this class before changing its grade." };
      }
      if (hint === "capacity" && String(e["message"] ?? "").startsWith("More")) {
        return { field, message: "The class already has more learners than that." };
      }
      if (hint === "year" && String(e["message"] ?? "").startsWith("Promote")) {
        return { field, message: "Promote into a class in a later academic year." };
      }
      return { field, message: field ? CLASS_MESSAGES[field] : "Check the details and try again." };
    }
    case "LBR86":
      return { field: "name", message: "Another class already has this name in that year." };
    case "LBR87":
      return {
        field: null,
        message:
          hint === "grade"
            ? "A learner is in a different grade from the class. Change their grade first, or choose a class for their grade."
            : "A learner isn't enrolled at your school any more.",
      };
    case "LBR88":
      return {
        field: null,
        message:
          hint === "full"
            ? "That would put more learners in the class than its capacity. Nothing was changed."
            : hint === "archived"
              ? "That class is archived. Restore it first."
              : "Move the learners out of the class first.",
      };
    case "LBR03":
      return { field: null, message: "That class couldn't be found at your school." };
    case "42501":
      return { field: null, message: "Only this school's administrators can manage classes." };
    case "PGRST202":
    case "PGRST205":
    case "42P01":
      return { field: null, message: SETUP_MISSING };
    default:
      return { field: null, message: "That didn't save. Please try again." };
  }
}

/** "9A · 31/35" style summary of how full a class is. */
export function classFill(count: number, capacity: number | null): string {
  return capacity ? `${count} of ${capacity} places` : `${count} learner${count === 1 ? "" : "s"}`;
}
