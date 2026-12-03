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
