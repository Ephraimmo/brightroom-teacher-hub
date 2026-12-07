/**
 * Firebase (Firestore, Auth, Cloud Functions, Storage) for LearnBridge.
 * See docs/plan/13-firebase-migration.md.
 *
 * The web config is public by design: Firestore security rules and the
 * Cloud Functions' own checks protect the data, not this config. It comes
 * from VITE_FIREBASE_* values in .env so each environment can point at its
 * own Firebase project.
 */
import {
  getApp,
  getApps,
  initializeApp,
  type FirebaseApp,
  type FirebaseOptions,
} from "firebase/app";
import { getAuth, type Auth } from "firebase/auth";
import { getFirestore, type Firestore } from "firebase/firestore";
import { getFunctions, type Functions } from "firebase/functions";
import { getStorage, type FirebaseStorage } from "firebase/storage";

/** Firestore and Cloud Functions live in Johannesburg (POPIA: data stays in South Africa). */
export const FIREBASE_REGION = "africa-south1";

const env = import.meta.env;

export const firebaseConfig = {
  apiKey: env["VITE_FIREBASE_API_KEY"] as string | undefined,
  authDomain: env["VITE_FIREBASE_AUTH_DOMAIN"] as string | undefined,
  projectId: env["VITE_FIREBASE_PROJECT_ID"] as string | undefined,
  storageBucket: env["VITE_FIREBASE_STORAGE_BUCKET"] as string | undefined,
  messagingSenderId: env["VITE_FIREBASE_MESSAGING_SENDER_ID"] as string | undefined,
  appId: env["VITE_FIREBASE_APP_ID"] as string | undefined,
};

export const firebaseConfigured = () =>
  Boolean(firebaseConfig.apiKey && firebaseConfig.projectId && firebaseConfig.appId);

/** The app, created on first use so pages that never touch Firebase don't load it. */
export function firebaseApp(): FirebaseApp {
  if (!firebaseConfigured()) {
    throw new Error(
      "Firebase isn't configured: set the VITE_FIREBASE_* values (see .env.example).",
    );
  }
  // Only the keys that are set (the project's strict optional-property typing).
  const options = Object.fromEntries(
    Object.entries(firebaseConfig).filter(([, v]) => typeof v === "string" && v !== ""),
  ) as FirebaseOptions;
  return getApps().length ? getApp() : initializeApp(options);
}

export const firebaseAuth = (): Auth => getAuth(firebaseApp());
export const firestore = (): Firestore => getFirestore(firebaseApp());
export const cloudFunctions = (): Functions => getFunctions(firebaseApp(), FIREBASE_REGION);
export const firebaseStorage = (): FirebaseStorage => getStorage(firebaseApp());
