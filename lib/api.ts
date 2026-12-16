import type { ValidationIssue } from '@/shared/types';
import { ApiError, NetworkError } from './api-errors';
import { reportDatabaseMissing } from './db-missing';
import {
  connection,
  dataTrouble,
  markOffline,
  markOnline,
  notFromServer,
  setTrouble,
  troubleOf,
} from './offline/connection';
import { copyAfterChange, currentCopy, loadCopy } from './offline/copy';
import { changeOf, type Change } from './offline/changes';
import { answerLocally, NotKeptOffline } from './offline/local';
import { currentOutbox, flushOutbox, queueChange, waitingFor } from './offline/outbox';

export { ApiError, NetworkError } from './api-errors';

interface Options {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  body?: unknown;
}

/**
 * How long a read waits for the server before the copy on this device answers instead. Render's free plan holds
 * requests for about a minute while it wakes up; with a copy on the device there is no reason to wait for that.
 */
const READ_WAIT_WITH_COPY_MS = 5_000;
const READ_WAIT_MS = 75_000;
/** A save that can wait on the device waits this long for the server, then is kept on the device instead. */
const SAVE_WAIT_MS = 20_000;

/** The copy on this device, if this request is one it can answer. */
async function fromCopy<T>(path: string): Promise<T | undefined> {
  const copy = currentCopy() ?? (await loadCopy());
  if (!copy) return undefined;
  try {
    return answerLocally(copy, path) as T;
  } catch (err) {
    if (err instanceof NotKeptOffline) return undefined;
    throw err;
  }
}

/** Calls the API with the header the server needs on every change (§8). Throws ApiError or NetworkError. */
export async function api<T>(path: string, { method = 'GET', body }: Options = {}): Promise<T> {
  const read = method === 'GET';

  // Already known to be unreachable: answer reads from the device straight away. A check runs in the background.
  if (read && connection() === 'offline') {
    const local = await fromCopy<T>(path);
    if (local !== undefined) return local;
  }

  // A save that can wait on the device: kept there when the server is known to be unreachable, or when earlier
  // changes to the same meeting or row are still waiting (they must reach the server first, in order).
  const change = read ? null : changeOf(method, path, body);
  if (change && (connection() === 'offline' || waitingFor(change))) {
    return (await queueChange(change)) as T;
  }

  let res: Response;
  try {
    const hasCopy = read && (currentCopy() ?? (await loadCopy())) !== null;
    res = await fetch(`/api${path}`, {
      method,
      headers: {
        'X-Requested-With': 'mm',
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      ...(read
        ? { signal: AbortSignal.timeout(hasCopy ? READ_WAIT_WITH_COPY_MS : READ_WAIT_MS) }
        : change
          ? { signal: AbortSignal.timeout(SAVE_WAIT_MS) }
          : {}),
    });
  } catch {
    return unreachable<T>(path, read, change);
  }
  if (notFromServer(res)) return unreachable<T>(path, read, change);
  // Any answer from the server itself means it is reachable again.
  markOnline();

  if (res.status === 204) {
    if (!read) copyAfterChange();
    return undefined as T;
  }
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    // not JSON
  }
  if (!res.ok) {
    const e = (
      data as {
        error?: {
          code?: string;
          message?: string;
          issues?: ValidationIssue[];
          details?: Record<string, unknown>;
        };
      } | null
    )?.error;
    if (e?.code === 'database_missing') reportDatabaseMissing();
    // The server is up but Google can't give the data (sign-in ended, a permission missing, Google down): show the
    // copy on the device and keep changes on it, as when the server can't be reached at all.
    const trouble = troubleOf(res.status, e?.code);
    if (trouble) {
      setTrouble(trouble);
      if (change) return (await queueChange(change)) as T;
      if (read) {
        const local = await fromCopy<T>(path);
        if (local !== undefined) return local;
      }
    }
    throw new ApiError(
      res.status,
      e?.code ?? 'error',
      e?.message ?? 'Something went wrong. Please try again.',
      e?.issues,
      e?.details,
    );
  }
  if (!read) copyAfterChange();
  // Google answers again: stop showing the copy, and send what waited.
  if (dataTrouble()) {
    setTrouble(null);
    if (currentOutbox().some((i) => i.state === 'waiting')) void flushOutbox();
  }
  return data as T;
}

/** The server could not be reached (or only its host's "waking up" page answered). */
async function unreachable<T>(path: string, read: boolean, change: Change | null): Promise<T> {
  markOffline();
  // If it did reach the server and only the answer was lost, sending it again later is recognised (outbox.ts).
  if (change) return (await queueChange(change)) as T;
  if (read) {
    const local = await fromCopy<T>(path);
    if (local !== undefined) return local;
  }
  throw new NetworkError();
}
