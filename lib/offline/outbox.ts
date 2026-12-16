import { rowName } from '@/shared/trackerKpis';
import type { FieldValue } from '@/shared/types';
import { NetworkError } from '../api-errors';
import {
  connection,
  dataTrouble,
  markOffline,
  notFromServer,
  setTrouble,
  troubleOf,
} from './connection';
import { applyChange, alreadyThere, targetOf, requestOf, type Change } from './changes';
import { currentCopy, loadCopy, saveCopy, setCopyTransform } from './copy';
import { idbGet, idbSet } from './idb';
import type { OfflineCopy } from './local';

/**
 * Changes made while the server couldn't be reached, kept on the device until they are sent. They are sent one by
 * one, in the order they were made; a change to a row or meeting that was also changed elsewhere in the meantime
 * waits for the owner to choose which version to keep.
 */
export interface Waiting {
  key: string;
  /** When it was made (ISO). */
  at: string;
  change: Change;
  /** The meeting, row or list it is about: changes to the same one go in order. */
  target: string;
  /** The list or meeting's name, for the panel. */
  where: string;
  name: string;
  state: 'waiting' | 'conflict' | 'failed';
  /** Why it could not be sent, in the server's words. */
  problem?: string;
  /** The server's version, when it was changed elsewhere. */
  theirs?: Record<string, FieldValue>;
  /** The revision to send with, once the owner chose to keep this version. */
  rev?: number;
  /** How many times sending it met a server failure. */
  tries?: number;
}

const KEY = 'outbox';
let items: Waiting[] = [];
let loaded: Promise<Waiting[]> | null = null;
let flushing: Promise<number> | null = null;
let again = false;
const listeners = new Set<() => void>();
const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('mm-outbox') : null;

export const currentOutbox = (): Waiting[] => items;

export function subscribeOutbox(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function set(next: Waiting[], broadcast = true) {
  items = next;
  for (const l of listeners) l();
  if (broadcast) channel?.postMessage('changed');
}

async function save(next: Waiting[]) {
  set(next);
  await idbSet(KEY, next);
}

export function loadOutbox(): Promise<Waiting[]> {
  loaded ??= idbGet<Waiting[]>(KEY).then((saved) => {
    if (Array.isArray(saved)) set(saved, false);
    return items;
  });
  return loaded;
}

// Another window of the app changed the list: read it again.
channel?.addEventListener('message', () => {
  void idbGet<Waiting[]>(KEY).then((saved) => set(Array.isArray(saved) ? saved : [], false));
});

/** Waiting changes are made again on each fresh copy from the server, so they stay on screen until sent. */
function withWaiting(copy: OfflineCopy): OfflineCopy {
  let out = copy;
  for (const item of items) {
    if (item.state !== 'waiting') continue;
    try {
      out = applyChange(out, item.change).copy;
    } catch {
      // the server's copy no longer allows it; sending it will say why
    }
  }
  return out;
}
setCopyTransform(withWaiting);

function describe(copy: OfflineCopy, c: Change): { where: string; name: string } {
  if (c.kind.startsWith('meeting.')) {
    const id = (c as { id: string }).id;
    const m = copy.meetings.find((x) => x.id === id);
    const cat = copy.meta.categories.find(
      (x) => x.slug === (m?.category_slug ?? (c as { category?: string }).category),
    );
    return { where: cat?.name ?? '', name: m?.title ?? '' };
  }
  const slug = (c as { slug: string }).slug;
  const list = copy.trackers.find((t) => t.tracker.slug === slug);
  const id = (c as { id?: string }).id;
  const row = id ? list?.rows.find((r) => r.id === id) : undefined;
  return {
    where: list?.tracker.name ?? '',
    name: row && list ? rowName(row.values, list.tracker.settings.roles) : '',
  };
}

const newKey = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/** True when changes to this meeting or row are already waiting, so a new one must wait behind them. */
export function waitingFor(change: Change): boolean {
  const target = targetOf(change);
  return items.some((i) => i.target === target);
}

/**
 * Keeps a change on the device: makes it on the copy (the screens show it at once) and adds it to the list to send.
 * Returns what the server would have answered. A form with problems is refused here, as the server would.
 */
export async function queueChange(change: Change): Promise<unknown> {
  await loadOutbox();
  const copy = currentCopy() ?? (await loadCopy());
  if (!copy) throw new NetworkError();
  const applied = applyChange(copy, change);
  await saveCopy(applied.copy);
  if (applied.change) {
    const target = targetOf(applied.change);
    // Arranging a list again replaces the order still waiting.
    const kept =
      applied.change.kind === 'list.order'
        ? items.filter((i) => !(i.target === target && i.state === 'waiting'))
        : items;
    const label = describe(applied.copy, applied.change);
    await save([
      ...kept,
      {
        key: newKey(),
        at: new Date().toISOString(),
        change: applied.change,
        target,
        ...label,
        state: 'waiting',
      },
    ]);
    // Reachable after all (it waited behind earlier changes): send now. Not while the server or Google is known to be
    // failing: the retry every minute, or the next good answer, sends it.
    if (connection() === 'online' && !dataTrouble()) void flushOutbox();
  }
  return applied.response;
}

/** The server's current version of what a change is about, or null if it is not there. */
async function serverVersion(
  c: Change,
): Promise<{ values: Record<string, FieldValue>; rev: number; deleted: boolean } | null> {
  if (c.kind === 'list.order') return null;
  const path = c.kind.startsWith('meeting.')
    ? `/api/meetings/${encodeURIComponent((c as { id: string }).id)}`
    : `/api/trackers/${encodeURIComponent((c as { slug: string }).slug)}/rows/${encodeURIComponent((c as { id: string }).id)}`;
  const res = await fetch(path, { headers: { 'X-Requested-With': 'mm' }, cache: 'no-store' });
  if (res.status === 404) return null;
  if (!res.ok || notFromServer(res)) throw new NetworkError();
  const body = (await res.json()) as {
    meeting?: { values: Record<string, FieldValue>; rev: number; deleted_at: string | null };
    row?: { values: Record<string, FieldValue>; rev: number; deleted_at: string };
  };
  const found = body.meeting ?? body.row;
  return found
    ? { values: found.values, rev: found.rev, deleted: Boolean(found.deleted_at) }
    : null;
}

const revIn = (data: unknown): number | undefined => {
  const d = data as { meeting?: { rev?: number }; row?: { rev?: number } } | null;
  return d?.meeting?.rev ?? d?.row?.rev;
};

/**
 * Sends the waiting changes, oldest first. Stops at the first sign the server is unreachable. A change to the same
 * meeting or row as an earlier one is sent with the revision the server gave the earlier one. Returns how many were sent.
 */
export function flushOutbox(): Promise<number> {
  // Asked again while sending (a choice was just made, or a change was queued): go round once more after.
  if (flushing) {
    again = true;
    return flushing;
  }
  flushing = (async () => {
    await loadOutbox();
    const run = async () => {
      const revs = new Map<string, number>();
      const blocked = new Set<string>();
      let sent = 0;
      // Always on the list as it is now: a change may be queued while this one is being sent.
      const update = async (key: string, change: Partial<Waiting> | null) => {
        await save(
          change
            ? items.map((i) => (i.key === key ? { ...i, ...change } : i))
            : items.filter((i) => i.key !== key),
        );
      };

      for (const item of [...items]) {
        if (item.state !== 'waiting' || blocked.has(item.target)) {
          blocked.add(item.target);
          continue;
        }
        const req = requestOf(item.change, revs.get(item.target) ?? item.rev);
        let res: Response;
        try {
          res = await fetch(`/api${req.path}`, {
            method: req.method,
            headers: {
              'X-Requested-With': 'mm',
              ...(req.body === undefined ? {} : { 'Content-Type': 'application/json' }),
            },
            body: req.body === undefined ? undefined : JSON.stringify(req.body),
            signal: AbortSignal.timeout(60_000),
          });
        } catch {
          markOffline();
          break;
        }
        if (notFromServer(res)) {
          markOffline();
          break;
        }
        // Signed out meanwhile: keep everything for after the next sign-in.
        if (res.status === 401) {
          if (res.headers.get('content-type')?.includes('json')) {
            const code = (
              (await res.json().catch(() => null)) as { error?: { code?: string } } | null
            )?.error?.code;
            setTrouble(troubleOf(401, code));
          }
          break;
        }
        const data = (await res.json().catch(() => null)) as {
          error?: { code?: string; message?: string };
        } | null;
        // Google can't take changes now (its sign-in ended, or it is down), or the server is failing: keep everything
        // and try again later. A change the server keeps failing on (the same error five times) is set aside, so it
        // can't hold up the changes behind it; the owner sees it with the server's words and can remove it.
        const trouble = troubleOf(res.status, data?.error?.code);
        if (trouble) {
          setTrouble(trouble);
          const tries = (item.tries ?? 0) + 1;
          if (trouble === 'server' && res.status === 500 && tries >= 5) {
            blocked.add(item.target);
            await update(item.key, {
              state: 'failed',
              tries,
              problem: data?.error?.message ?? 'The server did not accept this change.',
            });
            continue;
          }
          await update(item.key, { tries });
          break;
        }

        if (res.ok) {
          const rev = revIn(data);
          if (rev !== undefined) revs.set(item.target, rev);
          await update(item.key, null);
          sent += 1;
          continue;
        }

        if (res.status === 409 || res.status === 404) {
          let server: Awaited<ReturnType<typeof serverVersion>>;
          try {
            server = await serverVersion(item.change);
          } catch {
            markOffline();
            break;
          }
          // It reached the server earlier and only the answer was lost.
          if (alreadyThere(item.change, server)) {
            if (server) revs.set(item.target, server.rev);
            await update(item.key, null);
            sent += 1;
            continue;
          }
          blocked.add(item.target);
          if (server && res.status === 409 && data?.error?.code !== 'next_exists') {
            await update(item.key, {
              state: 'conflict',
              theirs: server.values,
              rev: server.rev,
              problem: data?.error?.message,
            });
          } else {
            await update(item.key, {
              state: 'failed',
              problem: data?.error?.message ?? "We couldn't find it any more.",
            });
          }
          continue;
        }

        blocked.add(item.target);
        await update(item.key, {
          state: 'failed',
          problem: data?.error?.message ?? 'The server did not accept this change.',
        });
      }
      return sent;
    };
    let total = 0;
    try {
      do {
        again = false;
        // One window at a time sends the list; another waits its turn.
        const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
        total += locks ? await locks.request('mm-outbox', run) : await run();
      } while (again);
      return total;
    } finally {
      flushing = null;
    }
  })();
  return flushing;
}

/** The owner chose this version over the one changed elsewhere: send it again over the server's version. */
export async function keepMine(key: string): Promise<void> {
  await save(
    items.map((i) =>
      i.key === key ? { ...i, state: 'waiting', problem: undefined, theirs: undefined } : i,
    ),
  );
}

/** Drops a change that could not be sent (or whose other version the owner chose). */
export async function dropChange(key: string): Promise<void> {
  await save(items.filter((i) => i.key !== key));
}

/** Sign-out: nothing of this account stays on the device. */
export async function forgetOutbox(): Promise<void> {
  loaded = null;
  await save([]);
}
