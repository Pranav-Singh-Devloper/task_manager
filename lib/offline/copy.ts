import { idbClear, idbGet, idbSet } from './idb';
import type { OfflineCopy } from './local';

/**
 * The copy of everything the screens read, kept on this device so the app keeps working when the server can't be
 * reached. It is refreshed in the background while the server is reachable, and wiped on sign-out.
 */
const KEY = 'offline-copy';
const REFRESH_EVERY_MS = 10 * 60_000;
const AFTER_CHANGE_MS = 4_000;

let copy: OfflineCopy | null = null;
let loading: Promise<OfflineCopy | null> | null = null;
let refreshing: Promise<void> | null = null;
let changeTimer: ReturnType<typeof setTimeout> | null = null;
let lastFetch = 0;
const listeners = new Set<() => void>();
let transform: (copy: OfflineCopy) => OfflineCopy = (c) => c;

/** Changes still waiting to be sent are made again on every fresh copy (lib/offline/outbox.ts). */
export function setCopyTransform(fn: (copy: OfflineCopy) => OfflineCopy): void {
  transform = fn;
}

/** Keeps a copy changed on the device (a change made while the server couldn't be reached). */
export async function saveCopy(next: OfflineCopy): Promise<void> {
  set(next);
  await idbSet(KEY, next);
}

export const currentCopy = (): OfflineCopy | null => copy;

export function subscribeCopy(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function set(next: OfflineCopy | null) {
  copy = next;
  for (const l of listeners) l();
}

/** The copy saved on this device, read once per visit. */
export function loadCopy(): Promise<OfflineCopy | null> {
  loading ??= idbGet<OfflineCopy>(KEY).then((saved) => {
    if (!copy && saved?.meta && Array.isArray(saved.meetings)) set(saved);
    return copy;
  });
  return loading;
}

/** Fetches a fresh copy from the server. Quietly does nothing when the server can't be reached. */
export function refreshCopy(): Promise<void> {
  refreshing ??= (async () => {
    lastFetch = Date.now();
    try {
      const res = await fetch('/api/offline/snapshot', {
        cache: 'no-store',
        headers: { 'X-Requested-With': 'mm' },
        signal: AbortSignal.timeout(60_000),
      });
      if (!res.ok) return;
      const next = (await res.json()) as OfflineCopy;
      if (!next?.meta || !Array.isArray(next.meetings)) return;
      await saveCopy(transform(next));
    } catch {
      // try again later
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

/** A change was saved on the server: take a fresh copy shortly after (several quick changes share one refresh). */
export function copyAfterChange(): void {
  if (typeof window === 'undefined') return;
  if (changeTimer) clearTimeout(changeTimer);
  changeTimer = setTimeout(() => {
    changeTimer = null;
    void refreshCopy();
  }, AFTER_CHANGE_MS);
}

/** Refreshes when the copy is older than the refresh interval (on a timer, or when the app comes back to the front). */
export function refreshIfOld(): void {
  if (Date.now() - lastFetch >= REFRESH_EVERY_MS) void refreshCopy();
}

export const refreshInterval = REFRESH_EVERY_MS;

/** Sign-out: nothing of this account stays on the device. */
export async function forgetCopy(): Promise<void> {
  set(null);
  loading = null;
  await idbClear();
}
