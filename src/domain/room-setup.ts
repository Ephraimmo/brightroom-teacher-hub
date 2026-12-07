/**
 * Setting up a classroom's microphone, speakers and camera (tracker P6-10):
 * the advice shown beside the device tests, and how echo risk is judged.
 * Pure, so the advice can be checked without a browser.
 */

/** What the teacher tells us about the room. */
export interface RoomSituation {
  /** Wearing a headset or earphones, so remote voices don't leave the ears. */
  headset: boolean;
  /** Remote learners' voices play through speakers in the room. */
  roomSpeakers: boolean;
  /** A separate room microphone (not the laptop's own) picks up the class. */
  roomMicrophone: boolean;
  /** The browser reports it applied echo cancellation to the microphone. */
  echoCancellation: boolean | null;
}

export type EchoRisk = "low" | "medium" | "high";

export interface EchoAdvice {
  risk: EchoRisk;
  /** Why, in plain words. */
  reasons: string[];
  /** What to do about it. */
  fixes: string[];
}

/**
 * Feedback happens when a microphone hears a speaker that is playing what that
 * same microphone just sent. Headsets avoid it; speakers near a microphone
 * cause it; echo cancellation helps but doesn't remove it.
 */
export function echoAdvice(s: RoomSituation): EchoAdvice {
  const reasons: string[] = [];
  const fixes: string[] = [];
  if (s.headset && !s.roomSpeakers) {
    return {
      risk: "low",
      reasons: [
        "You're wearing a headset, so remote voices don't come out of a speaker near your microphone.",
      ],
      fixes: ["Keep the microphone near your mouth and check the level meter when you speak."],
    };
  }
  let score = 0;
  if (s.roomSpeakers) {
    score += 2;
    reasons.push(
      "Remote voices play through speakers in the room, and the microphone can hear them and send them back.",
    );
    fixes.push(
      "Point speakers away from the microphone and keep them as far from it as the room allows.",
    );
    fixes.push("Turn the speaker volume down until remote learners are clear but not loud.");
  }
  if (s.roomMicrophone) {
    score += 1;
    reasons.push("A room microphone is sensitive to the whole room, including the speakers.");
    fixes.push(
      "Place the room microphone near the learners, not beside a speaker, and use its mute button when nobody is speaking.",
    );
  } else if (s.roomSpeakers) {
    score += 1;
    reasons.push("The laptop's own microphone sits very close to its speakers.");
    fixes.push("Use a headset, or a microphone on a stand away from the speakers.");
  }
  if (s.echoCancellation === false) {
    score += 1;
    reasons.push("Your browser isn't applying echo cancellation to this microphone.");
    fixes.push(
      "Use a recent Chrome, Edge or Safari, and leave echo cancellation switched on in the test below.",
    );
  } else if (s.echoCancellation === true) {
    fixes.push(
      "Echo cancellation is on, which helps. It can't fix speakers placed right beside the microphone.",
    );
  }
  fixes.push("Test with a colleague: speak, and ask whether they hear themselves back.");
  return { risk: score >= 3 ? "high" : score >= 1 ? "medium" : "low", reasons, fixes };
}

export const RISK_TEXT: Record<
  EchoRisk,
  { label: string; tone: "success" | "warning" | "danger" }
> = {
  low: { label: "Low risk of echo", tone: "success" },
  medium: { label: "Some risk of echo", tone: "warning" },
  high: { label: "High risk of echo", tone: "danger" },
};

/** A microphone's loudness (0 to 1) in words. */
export function levelText(level: number): string {
  if (level < 0.02) return "Silent. Speak, or check the microphone isn't muted.";
  if (level < 0.08) return "Very quiet. Move closer or raise the microphone volume.";
  if (level < 0.6) return "Good level.";
  return "Very loud. Move back or lower the microphone volume, or it will sound harsh.";
}

/** The steps for setting up a room, in order. */
export const SETUP_STEPS: readonly { title: string; detail: string }[] = [
  {
    title: "Choose your microphone and test it",
    detail: "Speak normally. The meter should reach the middle, not the end.",
  },
  {
    title: "Check the speakers",
    detail:
      "Play the test sound. You should hear it clearly from the speakers you will use for remote learners.",
  },
  {
    title: "Check the camera",
    detail:
      "Make sure the picture shows the board or the room as you want learners to see it, with light in front of it, not behind it.",
  },
  {
    title: "Tell us about the room",
    detail:
      "Say whether you use a headset, room speakers or a room microphone, and we'll tell you the echo risk and what to change.",
  },
  {
    title: "Do a test call",
    detail:
      "Open a lesson room with a colleague before the first real lesson and check they can hear and see you, and you can hear them.",
  },
];

/** What the browser actually applied to the microphone (from MediaStreamTrack.getSettings()). */
export interface AppliedAudioSettings {
  echoCancellation: boolean | null;
  noiseSuppression: boolean | null;
  autoGainControl: boolean | null;
}

export const asBool = (v: unknown): boolean | null => (typeof v === "boolean" ? v : null);

export function setupError(error: unknown): string {
  const name =
    error && typeof error === "object" ? String((error as { name?: unknown }).name ?? "") : "";
  if (name === "NotAllowedError" || name === "PermissionDeniedError") {
    return "Your browser is blocking the device. Click the padlock beside the address, allow it, then try again.";
  }
  if (name === "NotFoundError" || name === "OverconstrainedError")
    return "That device wasn't found. Plug it in or choose another.";
  if (name === "NotReadableError")
    return "Another app or tab is using that device. Close it and try again.";
  return "The device couldn't be started. Please try again.";
}
