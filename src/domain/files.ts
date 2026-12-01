/**
 * Learning files (tracker P5-02): which files may be uploaded, and the checks
 * made before any bytes leave the device. The database repeats the type, size
 * and name rules (db/pending/P5-02-file-storage.sql), and the storage bucket
 * refuses anything else.
 *
 * Malware: until a scanning service is connected, the protection is the type
 * allow-list, the size limit, checking the first bytes really match the type
 * (a renamed .exe isn't a PDF), a private bucket and short-lived links. The
 * database never serves a file a scanner has marked infected.
 */

export const MAX_FILE_BYTES = 25 * 1024 * 1024;

type Signature = (bytes: Uint8Array) => boolean;

const startsWith =
  (...prefix: number[]): Signature =>
  (bytes) =>
    prefix.every((b, i) => bytes[i] === b);

/** Word, PowerPoint and Excel files are zip archives. */
const zip = startsWith(0x50, 0x4b, 0x03, 0x04);

export const FILE_TYPES: Record<
  string,
  { label: string; extensions: string[]; signature: Signature }
> = {
  "application/pdf": {
    label: "PDF",
    extensions: ["pdf"],
    signature: startsWith(0x25, 0x50, 0x44, 0x46, 0x2d), // %PDF-
  },
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": {
    label: "Word document",
    extensions: ["docx"],
    signature: zip,
  },
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": {
    label: "PowerPoint",
    extensions: ["pptx"],
    signature: zip,
  },
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": {
    label: "Excel spreadsheet",
    extensions: ["xlsx"],
    signature: zip,
  },
  "image/png": {
    label: "PNG image",
    extensions: ["png"],
    signature: startsWith(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
  },
  "image/jpeg": {
    label: "JPEG image",
    extensions: ["jpg", "jpeg"],
    signature: startsWith(0xff, 0xd8, 0xff),
  },
  "image/webp": {
    label: "WebP image",
    extensions: ["webp"],
    // RIFF....WEBP
    signature: (b) =>
      startsWith(0x52, 0x49, 0x46, 0x46)(b) && startsWith(0x57, 0x45, 0x42, 0x50)(b.subarray(8)),
  },
};

/** For the file picker's accept attribute. */
export const FILE_ACCEPT = Object.entries(FILE_TYPES)
  .flatMap(([mime, t]) => [mime, ...t.extensions.map((e) => `.${e}`)])
  .join(",");

export const ALLOWED_FILES_TEXT = "PDF, Word, PowerPoint, Excel, PNG, JPEG or WebP, up to 25 MB";

const extensionOf = (name: string) => name.toLowerCase().split(".").pop() ?? "";

/** The type to upload as: the browser's, or worked out from the extension when it gives none. */
export function fileTypeFor(name: string, browserType: string): string | null {
  if (browserType && FILE_TYPES[browserType]) return browserType;
  const ext = extensionOf(name);
  return Object.entries(FILE_TYPES).find(([, t]) => t.extensions.includes(ext))?.[0] ?? null;
}

/**
 * A storage-safe version of a file name, keeping its extension: letters,
 * digits, spaces, dots, dashes, underscores and brackets, as the database allows.
 */
export function safeFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  const dot = base.lastIndexOf(".");
  const ext = dot > 0 ? extensionOf(base).replace(/[^a-z0-9]/g, "") : "";
  const stem = (dot > 0 ? base.slice(0, dot) : base)
    .normalize("NFKD")
    .replace(/[^\w .()-]/g, "")
    .replace(/_+/g, "_")
    .replace(/\.{2,}/g, ".")
    .replace(/^[^A-Za-z0-9]+/, "")
    .trim()
    .slice(0, 119 - ext.length);
  return `${stem || "file"}${ext ? `.${ext}` : ""}`;
}

/** Why a file can't be uploaded, in plain words; null when it's fine to try. */
export function fileProblem(file: { name: string; type: string; size: number }): string | null {
  const type = fileTypeFor(file.name, file.type);
  if (!type) return `That type of file can't be uploaded. Use ${ALLOWED_FILES_TEXT}.`;
  if (!FILE_TYPES[type]!.extensions.includes(extensionOf(file.name))) {
    return "The file's name doesn't match its type. Check it's the file you meant.";
  }
  if (file.size === 0) return "That file is empty.";
  if (file.size > MAX_FILE_BYTES) return "That file is bigger than 25 MB. Make it smaller first.";
  return null;
}

/** Whether the file's first bytes are what its type says (catches renamed files). */
export function contentMatchesType(type: string, firstBytes: Uint8Array): boolean {
  return FILE_TYPES[type]?.signature(firstBytes) ?? false;
}

/** 1.2 MB, 340 KB, 900 bytes. */
export function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} bytes`;
}

export const fileTypeLabel = (type: string | null) => (type && FILE_TYPES[type]?.label) || "File";

/** Database refusals about files, in plain words. */
export function uploadErrorMessage(error: unknown): string {
  const code = String((error as { code?: unknown } | null)?.code ?? "");
  switch (code) {
    case "LBRF1":
      return `That type of file can't be uploaded. Use ${ALLOWED_FILES_TEXT}.`;
    case "LBRF2":
      return "That file is empty or bigger than 25 MB.";
    case "LBRF3":
      return "Rename the file using letters and numbers, then try again.";
    case "LBRF4":
      return "The upload didn't finish properly. Please try again.";
    case "LBRF5":
      return "That file can't be attached. Upload it again.";
    case "42501":
      return "Only this school's staff can upload files.";
    case "PGRST202":
    case "PGRST205":
      return "File uploads aren't switched on in the database yet. The pending database updates (db/pending) need to be applied in Lovable.";
    default:
      return "The file didn't upload. Check your connection and try again.";
  }
}
