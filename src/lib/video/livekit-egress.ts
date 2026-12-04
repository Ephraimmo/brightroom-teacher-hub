/**
 * LiveKit's recorder (tracker P6-13). The server asks LiveKit to record a room
 * straight into the private storage bucket. Server only; keys come from secrets.
 */
import { httpUrlFor, type LiveKitEnv } from "./livekit-admin";
import { mintServerToken } from "./livekit-token";

/** The S3-compatible bucket LiveKit writes recordings to (secrets RECORDING_S3_*). */
export interface RecordingStorage {
  bucket: string;
  region: string;
  /** Leave empty for Amazon S3; set for Supabase Storage, R2, MinIO and similar. */
  endpoint: string;
  accessKey: string;
  secret: string;
}

export function recordingStorageFromEnv(
  env: Record<string, string | undefined>,
): RecordingStorage | null {
  const s: RecordingStorage = {
    bucket: env["RECORDING_S3_BUCKET"]?.trim() ?? "",
    region: env["RECORDING_S3_REGION"]?.trim() || "auto",
    endpoint: env["RECORDING_S3_ENDPOINT"]?.trim() ?? "",
    accessKey: env["RECORDING_S3_ACCESS_KEY"]?.trim() ?? "",
    secret: env["RECORDING_S3_SECRET"]?.trim() ?? "",
  };
  return s.bucket && s.accessKey && s.secret ? s : null;
}

async function egress(env: LiveKitEnv, method: string, body: unknown) {
  const token = await mintServerToken(env.apiKey, env.apiSecret, { roomRecord: true });
  const response = await fetch(`${httpUrlFor(env.url)}/twirp/livekit.Egress/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`LiveKit answered ${response.status} to ${method}.`);
  return response.json() as Promise<Record<string, unknown>>;
}

/** Starts recording the whole room (speaker view) as one MP4 at `filepath`. Returns LiveKit's egress id. */
export async function startRoomRecording(
  env: LiveKitEnv,
  storage: RecordingStorage,
  room: string,
  filepath: string,
): Promise<string> {
  const result = await egress(env, "StartRoomCompositeEgress", {
    room_name: room,
    layout: "speaker",
    file_outputs: [
      {
        file_type: "MP4",
        filepath,
        s3: {
          access_key: storage.accessKey,
          secret: storage.secret,
          region: storage.region,
          bucket: storage.bucket,
          endpoint: storage.endpoint || undefined,
          force_path_style: Boolean(storage.endpoint),
        },
      },
    ],
  });
  const id = result["egress_id"] ?? result["egressId"];
  if (typeof id !== "string" || !id) throw new Error("LiveKit did not return a recording id.");
  return id;
}

export const stopRoomRecording = (env: LiveKitEnv, egressId: string) =>
  egress(env, "StopEgress", { egress_id: egressId });
