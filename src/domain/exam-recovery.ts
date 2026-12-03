/**
 * Keeping a learner's answers safe on the device (tracker P8-05).
 *
 * Every change is written to local storage with an increasing sequence
 * number before it's sent. The server keeps the highest sequence per question
 * (db/pending/P8-05-exam-autosave.sql), so retries and late saves can't
 * overwrite newer answers. After a refresh or a lost connection, answers the
 * server hasn't confirmed are restored from the device and sent again.
 */
import type { ExamAnswer } from "./exams";

export interface BackupEntry {
  answer: ExamAnswer;
  seq: number;
  /** True once the server has confirmed this sequence. */
  synced: boolean;
}

export interface ExamBackup {
  attemptId: string;
  /** The last sequence number used on this device. */
  seq: number;
  entries: Record<string, BackupEntry>;
}

/** Storage as the browser provides it (injectable for other environments). */
export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const backupKey = (attemptId: string) => `learnbridge.exam.${attemptId}`;

export function readBackup(store: KeyValueStore | null, attemptId: string): ExamBackup {
  const empty: ExamBackup = { attemptId, seq: 0, entries: {} };
  if (!store) return empty;
  try {
    const raw = store.getItem(backupKey(attemptId));
    if (!raw) return empty;
    const parsed = JSON.parse(raw) as ExamBackup;
    return parsed && parsed.attemptId === attemptId && typeof parsed.seq === "number"
      ? parsed
      : empty;
  } catch {
    return empty;
  }
}

/** Writes the backup; false when the device refused (full or private mode). */
export function writeBackup(store: KeyValueStore | null, backup: ExamBackup): boolean {
  if (!store) return false;
  try {
    store.setItem(backupKey(backup.attemptId), JSON.stringify(backup));
    return true;
  } catch {
    return false;
  }
}

export function clearBackup(store: KeyValueStore | null, attemptId: string) {
  try {
    store?.removeItem(backupKey(attemptId));
  } catch {
    // Nothing to do: the backup simply stays.
  }
}

/** A sequence number above anything used before, even after a reload. */
export function nextSeq(backup: ExamBackup, serverSeqs: Record<string, number>): number {
  const highest = Math.max(backup.seq, 0, ...Object.values(serverSeqs));
  return Math.max(highest + 1, Date.now());
}

/**
 * The answers to show after loading: the server's, replaced by any device
 * answer the server doesn't have yet. Returns those as `pending` to resend.
 */
export function mergeAnswers(
  server: Record<string, ExamAnswer>,
  serverSeqs: Record<string, number>,
  backup: ExamBackup,
): { answers: Record<string, ExamAnswer>; pending: string[] } {
  const answers = { ...server };
  const pending: string[] = [];
  for (const [id, entry] of Object.entries(backup.entries)) {
    const serverSeq = serverSeqs[id] ?? -1;
    if (entry.seq > serverSeq) {
      answers[id] = entry.answer;
      pending.push(id);
    }
  }
  return { answers, pending };
}

/** Records changed answers in the backup under a new sequence number. */
export function recordChange(
  backup: ExamBackup,
  changes: Record<string, ExamAnswer>,
  seq: number,
): ExamBackup {
  const entries = { ...backup.entries };
  for (const [id, answer] of Object.entries(changes)) entries[id] = { answer, seq, synced: false };
  return { ...backup, seq: Math.max(backup.seq, seq), entries };
}

/** Marks the questions the server took at `seq` as synced. */
export function markSynced(backup: ExamBackup, taken: string[], seq: number): ExamBackup {
  const entries = { ...backup.entries };
  for (const id of taken) {
    const e = entries[id];
    if (e && e.seq <= seq) entries[id] = { ...e, synced: true };
  }
  return { ...backup, entries };
}

export const unsyncedIds = (backup: ExamBackup) =>
  Object.entries(backup.entries)
    .filter(([, e]) => !e.synced)
    .map(([id]) => id);

/** Waiting time before retry `n` (1, 2, …): 2 s, 4 s, 8 s … up to 30 s. */
export const retryDelay = (n: number) => Math.min(30_000, 1000 * 2 ** Math.max(1, n));
