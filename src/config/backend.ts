/**
 * Which database the app talks to during the move from Supabase to Firestore
 * (docs/plan/13-firebase-migration.md).
 *
 * VITE_DATA_BACKEND="supabase" (default) keeps today's behaviour.
 * VITE_DATA_BACKEND="firebase" sends sign-in, RPCs and files to Firebase.
 * The switch flips once every module in the migration plan is ported.
 */
export type DataBackend = "supabase" | "firebase";

export function dataBackend(): DataBackend {
  return import.meta.env["VITE_DATA_BACKEND"] === "firebase" ? "firebase" : "supabase";
}

export const usesFirebase = () => dataBackend() === "firebase";
