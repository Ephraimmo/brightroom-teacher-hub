/**
 * The live classroom in the browser (tracker P6-04): connection states and
 * what to tell people when the camera, microphone or network misbehaves.
 * Provider-independent; src/components/live/use-classroom.ts maps LiveKit's
 * events onto these.
 */

export type ClassroomStatus =
  "getting-access" | "connecting" | "connected" | "reconnecting" | "disconnected" | "failed";

export function statusText(status: ClassroomStatus): {
  tone: "success" | "warning" | "danger" | "info";
  text: string;
} {
  switch (status) {
    case "getting-access":
      return { tone: "info", text: "Getting your place in the room…" };
    case "connecting":
      return { tone: "info", text: "Connecting…" };
    case "connected":
      return { tone: "success", text: "Connected" };
    case "reconnecting":
      return { tone: "warning", text: "Connection lost. Trying to reconnect…" };
    case "disconnected":
      return { tone: "danger", text: "You left the room" };
    case "failed":
      return { tone: "danger", text: "Couldn't connect" };
  }
}

export type DeviceKind = "microphone" | "camera";

export type MediaProblem = "denied" | "no-device" | "busy" | "not-allowed" | "unknown";

/** What went wrong turning a camera or microphone on. */
export function classifyMediaError(error: unknown, canPublish: boolean): MediaProblem {
  if (!canPublish) return "not-allowed";
  const name =
    error && typeof error === "object" ? String((error as { name?: unknown }).name ?? "") : "";
  const message = error instanceof Error ? error.message.toLowerCase() : "";
  if (
    name === "NotAllowedError" ||
    name === "PermissionDeniedError" ||
    message.includes("permission denied")
  )
    return "denied";
  if (
    name === "NotFoundError" ||
    name === "OverconstrainedError" ||
    message.includes("requested device not found")
  )
    return "no-device";
  if (name === "NotReadableError" || name === "TrackStartError") return "busy";
  return "unknown";
}

export function mediaProblemText(problem: MediaProblem, kind: DeviceKind): string {
  const thing = kind === "microphone" ? "microphone" : "camera";
  switch (problem) {
    case "denied":
      return `Your browser is blocking the ${thing}. Click the padlock beside the address, allow the ${thing}, then try again.`;
    case "no-device":
      return `No ${thing} was found. Plug one in or choose a different one in the list.`;
    case "busy":
      return `The ${thing} is being used by another app or tab. Close it and try again.`;
    case "not-allowed":
      return `The teacher hasn't allowed you to use the ${thing} yet. You can listen and use chat. Ask to speak when that's available.`;
    case "unknown":
      return `The ${thing} couldn't be turned on. Please try again.`;
  }
}

/** A short label for a device in a list. */
export function deviceLabel(
  device: { label: string; deviceId: string },
  index: number,
  kind: DeviceKind,
): string {
  return device.label.trim() || `${kind === "microphone" ? "Microphone" : "Camera"} ${index + 1}`;
}

export interface ClassroomPerson {
  identity: string;
  name: string;
  isLocal: boolean;
  isSpeaking: boolean;
  micOn: boolean;
  camOn: boolean;
  /** Connection quality: "excellent" | "good" | "poor" | "lost" | "unknown". */
  quality: string;
}

/** The people to show first: you, then whoever is speaking, then the rest by name. */
export function orderPeople<T extends ClassroomPerson>(people: readonly T[]): T[] {
  return [...people].sort(
    (a, b) =>
      Number(b.isLocal) - Number(a.isLocal) ||
      Number(b.isSpeaking) - Number(a.isSpeaking) ||
      a.name.localeCompare(b.name),
  );
}

export function classroomError(error: unknown): string {
  const e = error && typeof error === "object" ? (error as Record<string, unknown>) : {};
  switch (String(e["code"] ?? "")) {
    case "LBRV1":
      return "Live video isn't set up yet. Ask a platform administrator to add the LiveKit keys.";
    case "LBRJ2":
      return "You haven't been let into this lesson. Join from Live lessons and wait for your teacher.";
    case "LBR03":
      return "That lesson couldn't be found.";
    default:
      return "The classroom couldn't be opened. Check your connection and try again.";
  }
}

// ---------------------------------------------------------------------------
// Screen sharing (P6-05)

export type ScreenProblem = "unsupported" | "cancelled" | "not-allowed" | "blocked" | "unknown";

/** Whether this browser can share a screen at all (most phones and some tablets can't). */
export function canShareScreen(mediaDevices: { getDisplayMedia?: unknown } | undefined): boolean {
  return typeof mediaDevices?.getDisplayMedia === "function";
}

/** What went wrong starting a screen share. */
export function classifyScreenError(
  error: unknown,
  canPublish: boolean,
  supported: boolean,
): ScreenProblem {
  if (!supported) return "unsupported";
  if (!canPublish) return "not-allowed";
  const name =
    error && typeof error === "object" ? String((error as { name?: unknown }).name ?? "") : "";
  const message = error instanceof Error ? error.message.toLowerCase() : "";
  // Closing the browser's picker without choosing a screen is not a failure.
  if (
    name === "NotAllowedError" &&
    (message.includes("cancel") ||
      message.includes("dismissed") ||
      message.includes("denied by user") ||
      message === "")
  ) {
    return "cancelled";
  }
  if (name === "NotAllowedError" || name === "SecurityError") return "blocked";
  return "unknown";
}

export function screenProblemText(problem: ScreenProblem): string {
  switch (problem) {
    case "unsupported":
      return "This browser can't share its screen. Use a computer with a recent Chrome, Edge, Firefox or Safari.";
    case "cancelled":
      return "Screen sharing was cancelled. Choose a screen, window or tab when you try again.";
    case "not-allowed":
      return "The teacher hasn't allowed you to share your screen. Ask your teacher.";
    case "blocked":
      return "Your browser or computer is blocking screen sharing. On a Mac, allow the browser under System Settings, Privacy, Screen Recording, then try again.";
    case "unknown":
      return "Screen sharing couldn't start. Please try again.";
  }
}

/** The first person who is sharing, so everyone can see it larger than the tiles. */
export function activeSharer<T extends { screen: unknown; name: string }>(
  people: readonly T[],
): T | null {
  return people.find((p) => p.screen) ?? null;
}
