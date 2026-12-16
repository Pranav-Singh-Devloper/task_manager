/**
 * Whether the server can be reached right now. It is "offline" from the first failed or too-slow request until a
 * health check gets a real answer again, whatever the cause: no internet, our server down, or Render waking it up.
 * navigator.onLine is not enough on its own: it stays true when the Wi-Fi works but the server does not.
 */
export type Connection = 'online' | 'offline';

const PROBE_EVERY_MS = 15_000;
const PROBE_TIMEOUT_MS = 10_000;

let state: Connection = 'online';
const listeners = new Set<() => void>();
const backListeners = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | null = null;
let probing: Promise<boolean> | null = null;

export const connection = (): Connection => state;

export function subscribeConnection(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Called once each time the server is reachable again (to refresh data and send waiting changes). */
export function onReconnect(listener: () => void): () => void {
  backListeners.add(listener);
  return () => backListeners.delete(listener);
}

function set(next: Connection) {
  if (state === next) return;
  state = next;
  for (const l of listeners) l();
  if (next === 'online') for (const l of backListeners) l();
}

export function markOffline(): void {
  set('offline');
  schedule(PROBE_EVERY_MS);
}

export function markOnline(): void {
  if (timer) clearTimeout(timer);
  timer = null;
  set('online');
}

function schedule(ms: number) {
  if (timer || typeof window === 'undefined') return;
  timer = setTimeout(() => {
    timer = null;
    void probe();
  }, ms);
}

/**
 * Asks the server's health check. Only our own answer counts: Render's "Application loading" page (a 503 in HTML)
 * means the server is still waking up. Each try also nudges a sleeping server awake.
 */
export function probe(): Promise<boolean> {
  probing ??= (async () => {
    try {
      const res = await fetch('/api/health', {
        cache: 'no-store',
        signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      });
      const body = res.ok && isJson(res) ? ((await res.json()) as { ok?: boolean }) : null;
      if (body?.ok) {
        markOnline();
        return true;
      }
    } catch {
      // still unreachable
    } finally {
      probing = null;
    }
    if (state === 'offline') schedule(PROBE_EVERY_MS);
    return false;
  })();
  return probing;
}

export const isJson = (res: Response) =>
  (res.headers.get('content-type') ?? '').includes('application/json');

/** An answer that did not come from our server: a host's error or "waking up" page in front of it. */
export const notFromServer = (res: Response) => res.status >= 500 && !isJson(res);

if (typeof window !== 'undefined') {
  // Coming back to the app, or the Mac's network coming back: check straight away instead of waiting.
  window.addEventListener('online', () => {
    if (state === 'offline') void probe();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && state === 'offline') void probe();
  });
}

/**
 * The server answers, but cannot get the data: the owner's Google sign-in ended or lacks a permission ('signin'),
 * Google itself is failing ('google'), or the server is failing ('server'). Then too the copy on the device is shown and changes wait on
 * it (2026-12-16: for two days the server answered "please sign in with Google again" to every request, and the app
 * showed nothing, because it only fell back to the copy when the server could not be reached at all).
 */
export type Trouble = 'signin' | 'google' | 'server' | null;

let trouble: Trouble = null;
const troubleListeners = new Set<() => void>();

export const dataTrouble = (): Trouble => trouble;

export function subscribeTrouble(listener: () => void): () => void {
  troubleListeners.add(listener);
  return () => troubleListeners.delete(listener);
}

export function setTrouble(next: Trouble): void {
  if (trouble === next) return;
  trouble = next;
  for (const l of troubleListeners) l();
}

/**
 * An error answer from our server that means "the data can't be had right now", not "this request is wrong": then the
 * copy on the device answers. Any server failure counts (its database for the sign-in, a bug), except the two that
 * have their own way out (a missing spreadsheet, an app not set up yet).
 */
export function troubleOf(status: number, code: string | undefined): Trouble {
  if (code === 'needs_sign_in') return 'signin';
  if (code === 'google_unavailable') return 'google';
  if (code === 'database_missing' || code === 'not_set_up') return null;
  if (status >= 500) return 'server';
  return null;
}
