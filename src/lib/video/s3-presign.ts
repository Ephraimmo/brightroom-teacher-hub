/**
 * A short-lived download link for one file in the recordings bucket (tracker
 * P6-13): AWS Signature V4 query signing with Web Crypto, so it runs on the
 * Worker without extra packages. Server only; call it only after the database
 * has said this person may watch.
 */
import type { RecordingStorage } from "./livekit-egress";

const encoder = new TextEncoder();

const hex = (bytes: ArrayBuffer) =>
  [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");

async function hmac(
  key: ArrayBuffer | Uint8Array<ArrayBuffer>,
  data: string,
): Promise<ArrayBuffer> {
  const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  return crypto.subtle.sign("HMAC", k, encoder.encode(data));
}

async function sha256Hex(text: string): Promise<string> {
  return hex(await crypto.subtle.digest("SHA-256", encoder.encode(text)));
}

/** RFC 3986 encoding that keeps "/" when asked to (paths). */
const enc = (value: string, keepSlash = false) =>
  encodeURIComponent(value)
    .replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
    .replace(/%2F/g, keepSlash ? "/" : "%2F");

export async function presignDownload(
  storage: RecordingStorage,
  objectPath: string,
  expiresSeconds = 600,
  now: Date = new Date(),
): Promise<string> {
  const amz = now
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "");
  const date = amz.slice(0, 8);
  const scope = `${date}/${storage.region}/s3/aws4_request`;

  const pathStyle = Boolean(storage.endpoint);
  const base = pathStyle
    ? new URL(storage.endpoint)
    : new URL(`https://${storage.bucket}.s3.${storage.region}.amazonaws.com`);
  const key = objectPath.replace(/^\/+/, "");
  const basePath = base.pathname.replace(/\/+$/, "");
  const path = `${basePath}${pathStyle ? `/${enc(storage.bucket)}` : ""}/${enc(key, true)}`;

  const query: [string, string][] = [
    ["X-Amz-Algorithm", "AWS4-HMAC-SHA256"],
    ["X-Amz-Credential", `${storage.accessKey}/${scope}`],
    ["X-Amz-Date", amz],
    ["X-Amz-Expires", String(Math.min(Math.max(Math.floor(expiresSeconds), 1), 3600))],
    ["X-Amz-SignedHeaders", "host"],
  ];
  query.sort((a, b) => (a[0] < b[0] ? -1 : 1));
  const canonicalQuery = query.map(([k, v]) => `${enc(k)}=${enc(v)}`).join("&");
  const canonical = [
    "GET",
    path,
    canonicalQuery,
    `host:${base.host}\n`,
    "host",
    "UNSIGNED-PAYLOAD",
  ].join("\n");
  const toSign = ["AWS4-HMAC-SHA256", amz, scope, await sha256Hex(canonical)].join("\n");

  let k: ArrayBuffer = await hmac(
    encoder.encode(`AWS4${storage.secret}`) as Uint8Array<ArrayBuffer>,
    date,
  );
  k = await hmac(k, storage.region);
  k = await hmac(k, "s3");
  k = await hmac(k, "aws4_request");
  const signature = hex(await hmac(k, toSign));
  return `${base.protocol}//${base.host}${path}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}
