import type { ValidationIssue } from '@/shared/types';
import { reportDatabaseMissing } from './db-missing';
import { connection, markOffline, markOnline, notFromServer } from './offline/connection';
import { copyAfterChange, currentCopy, loadCopy } from './offline/copy';
import { answerLocally, NotKeptOffline } from './offline/local';

/** An error from the server, already in plain language. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly issues: ValidationIssue[] = [],
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** The connection failed before the server answered. The request may or may not have arrived. */
export class NetworkError extends Error {
  constructor() {
    super('network');
    this.name = 'NetworkError';
  }
}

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
        : {}),
    });
  } catch {
    return unreachable<T>(path, read);
  }
  if (notFromServer(res)) return unreachable<T>(path, read);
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
    throw new ApiError(
      res.status,
      e?.code ?? 'error',
      e?.message ?? 'Something went wrong. Please try again.',
      e?.issues,
      e?.details,
    );
  }
  if (!read) copyAfterChange();
  return data as T;
}

/** The server could not be reached (or only its host's "waking up" page answered). */
async function unreachable<T>(path: string, read: boolean): Promise<T> {
  markOffline();
  if (read) {
    const local = await fromCopy<T>(path);
    if (local !== undefined) return local;
  }
  throw new NetworkError();
}
