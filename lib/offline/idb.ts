/**
 * A few named values kept in IndexedDB, the browser's storage that survives restarts. If the browser refuses
 * (a private window, storage switched off), values are kept for this visit only and the app works as before.
 */
const DB = 'personal-manager';
const STORE = 'kv';

let opening: Promise<IDBDatabase | null> | null = null;
const memory = new Map<string, unknown>();

function open(): Promise<IDBDatabase | null> {
  opening ??= new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') return resolve(null);
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return opening;
}

function run<T>(mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  return open().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        if (!db) return reject(new Error('no storage'));
        try {
          const req = work(db.transaction(STORE, mode).objectStore(STORE));
          req.onsuccess = () => resolve(req.result as T);
          req.onerror = () => reject(req.error ?? new Error('storage failed'));
        } catch (err) {
          reject(err instanceof Error ? err : new Error('storage failed'));
        }
      }),
  );
}

export async function idbGet<T>(key: string): Promise<T | undefined> {
  try {
    return await run<T | undefined>('readonly', (s) => s.get(key));
  } catch {
    return memory.get(key) as T | undefined;
  }
}

export async function idbSet(key: string, value: unknown): Promise<void> {
  memory.set(key, value);
  try {
    await run('readwrite', (s) => s.put(value, key));
  } catch {
    // kept in memory for this visit
  }
}

export async function idbClear(): Promise<void> {
  memory.clear();
  try {
    await run('readwrite', (s) => s.clear());
  } catch {
    // nothing stored
  }
}
