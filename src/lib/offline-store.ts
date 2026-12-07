/**
 * The device's offline library (P10-07), kept in IndexedDB per signed-in
 * person: saved files, and progress ticks waiting to be sent. Nothing here is
 * shared between people using the same browser.
 */
import type { ProgressTick, SavedItem } from "@/domain/offline";

const DB_NAME = "learnbridge-offline";
const VERSION = 1;

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("This browser can't keep files offline."));
      return;
    }
    const request = indexedDB.open(DB_NAME, VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("items")) db.createObjectStore("items", { keyPath: "key" });
      if (!db.objectStoreNames.contains("files")) db.createObjectStore("files");
      if (!db.objectStoreNames.contains("outbox")) {
        db.createObjectStore("outbox", { keyPath: "id", autoIncrement: true });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function run<T>(
  stores: string[],
  mode: IDBTransactionMode,
  work: (t: IDBTransaction) => IDBRequest<T> | void,
): Promise<T | undefined> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(stores, mode);
    const request = work(t);
    t.oncomplete = () => {
      db.close();
      resolve(request ? request.result : undefined);
    };
    t.onerror = () => {
      db.close();
      reject(t.error);
    };
    t.onabort = () => {
      db.close();
      reject(t.error);
    };
  });
}

const key = (userId: string, resourceId: string) => `${userId}:${resourceId}`;

interface StoredItem extends SavedItem {
  key: string;
  userId: string;
}

export async function listSaved(userId: string): Promise<SavedItem[]> {
  const all = (await run<StoredItem[]>(["items"], "readonly", (t) =>
    t.objectStore("items").getAll(),
  )) as StoredItem[];
  return all
    .filter((i) => i.userId === userId)
    .map(({ key: _k, userId: _u, ...item }) => item)
    .sort((a, b) => a.subjectName.localeCompare(b.subjectName) || a.title.localeCompare(b.title));
}

export async function saveItem(userId: string, item: SavedItem, file: Blob): Promise<void> {
  await run(["items", "files"], "readwrite", (t) => {
    t.objectStore("files").put(file, key(userId, item.resourceId));
    t.objectStore("items").put({ ...item, key: key(userId, item.resourceId), userId });
  });
}

export async function getFile(userId: string, resourceId: string): Promise<Blob | null> {
  const blob = await run<Blob>(["files"], "readonly", (t) =>
    t.objectStore("files").get(key(userId, resourceId)),
  );
  return blob ?? null;
}

export async function removeItem(userId: string, resourceId: string): Promise<void> {
  await run(["items", "files"], "readwrite", (t) => {
    t.objectStore("files").delete(key(userId, resourceId));
    t.objectStore("items").delete(key(userId, resourceId));
  });
}

export async function markChecked(userId: string, ids: readonly string[], at: string) {
  const saved = await listSaved(userId);
  await run(["items"], "readwrite", (t) => {
    for (const item of saved) {
      if (ids.includes(item.resourceId)) {
        t.objectStore("items").put({
          ...item,
          checkedAt: at,
          key: key(userId, item.resourceId),
          userId,
        });
      }
    }
  });
}

/** Everything this person saved, e.g. on sign-out. */
export async function clearUser(userId: string): Promise<void> {
  const saved = await listSaved(userId).catch(() => []);
  for (const item of saved) await removeItem(userId, item.resourceId);
  const queued = await listOutbox(userId).catch(() => []);
  await removeFromOutbox(queued.map((q) => q.id)).catch(() => undefined);
}

interface Queued extends ProgressTick {
  id: number;
  userId: string;
}

export async function addToOutbox(userId: string, tick: ProgressTick): Promise<void> {
  await run(["outbox"], "readwrite", (t) => {
    t.objectStore("outbox").add({ ...tick, userId });
  });
}

export async function listOutbox(userId: string): Promise<Queued[]> {
  const all = (await run<Queued[]>(["outbox"], "readonly", (t) =>
    t.objectStore("outbox").getAll(),
  )) as Queued[];
  return all.filter((q) => q.userId === userId);
}

export async function removeFromOutbox(ids: readonly number[]): Promise<void> {
  if (!ids.length) return;
  await run(["outbox"], "readwrite", (t) => {
    for (const id of ids) t.objectStore("outbox").delete(id);
  });
}
