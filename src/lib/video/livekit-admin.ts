/**
 * LiveKit's room API (tracker P6-01), called from the server with a short-lived
 * admin token. P6-03 and later add admitting, muting and removing people here.
 */
import { mintServerToken } from "./livekit-token";

export interface LiveKitEnv {
  url: string;
  apiKey: string;
  apiSecret: string;
}

/** wss://x.livekit.cloud → https://x.livekit.cloud (the API is plain HTTPS). */
export const httpUrlFor = (url: string): string =>
  url.replace(/^wss:/i, "https:").replace(/^ws:/i, "http:").replace(/\/+$/, "");

async function call(
  env: LiveKitEnv,
  method: string,
  grant: Record<string, unknown>,
  body: unknown,
) {
  const token = await mintServerToken(env.apiKey, env.apiSecret, grant);
  const response = await fetch(`${httpUrlFor(env.url)}/twirp/livekit.RoomService/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`LiveKit answered ${response.status} to ${method}.`);
  return response.json() as Promise<Record<string, unknown>>;
}

export const createRoom = (env: LiveKitEnv, name: string, emptyTimeoutSeconds = 60) =>
  call(env, "CreateRoom", { roomCreate: true }, { name, empty_timeout: emptyTimeoutSeconds });

export const deleteRoom = (env: LiveKitEnv, name: string) =>
  call(env, "DeleteRoom", { roomCreate: true }, { room: name });

// ---------------------------------------------------------------------------
// Moderation (P6-06). Called by the server only after the database has checked
// that the caller hosts the lesson and has recorded the action.

async function admin(env: LiveKitEnv, method: string, room: string, body: unknown) {
  const token = await mintServerToken(env.apiKey, env.apiSecret, { roomAdmin: true, room });
  const response = await fetch(`${httpUrlFor(env.url)}/twirp/livekit.RoomService/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`LiveKit answered ${response.status} to ${method}.`);
  return response.json() as Promise<Record<string, unknown>>;
}

/** Lets someone publish audio and video (or stops them). Their open tracks stop when it's revoked. */
export const setCanPublish = (
  env: LiveKitEnv,
  room: string,
  identity: string,
  canPublish: boolean,
) =>
  admin(env, "UpdateParticipant", room, {
    room,
    identity,
    permission: { canSubscribe: true, canPublish, canPublishData: true },
  });

/** Mutes the microphone of one person (they can switch it back on if they may still publish). */
export async function muteMicrophone(env: LiveKitEnv, room: string, identity: string) {
  const listed = await admin(env, "ListParticipants", room, { room });
  const people =
    (listed["participants"] as
      | { identity: string; tracks?: { sid: string; type: string; source: string }[] }[]
      | undefined) ?? [];
  const person = people.find((p) => p.identity === identity);
  for (const t of person?.tracks ?? []) {
    if (t.type === "AUDIO" || t.source === "MICROPHONE") {
      await admin(env, "MutePublishedTrack", room, {
        room,
        identity,
        trackSid: t.sid,
        muted: true,
      });
    }
  }
}

export const removeParticipant = (env: LiveKitEnv, room: string, identity: string) =>
  admin(env, "RemoveParticipant", room, { room, identity });
