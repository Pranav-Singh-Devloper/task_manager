import { isUpcoming } from './dates';
import { filterMatches, kindOf, type FilterSpec } from './filters';
import type { Value } from './formula';
import type { Meeting } from './meeting';
import type { FieldType, FieldValue } from './types';

/**
 * Finding, ordering and paging meetings (§4.6). The server runs it on the Sheet's cached copy; the app runs the same code
 * on the copy kept on the device when the server cannot be reached, so both always answer alike.
 */

export interface ListOptions {
  scope?: 'upcoming' | 'past' | 'all';
  category?: string;
  workspace?: string;
  status?: string;
  deleted?: 'exclude' | 'only' | 'include';
  /** Case-insensitive search over every text field, the title, the category, the workspace and file names. */
  q?: string;
  /** Inclusive date range, YYYY-MM-DD. */
  from?: string;
  to?: string;
  /** "date" (default), "time", "title", "category", "status", "workspace", or any column key. */
  sort?: string;
  dir?: 'asc' | 'desc';
  filters?: FilterSpec[];
  /** Only meetings waiting for a next date. */
  awaiting?: boolean;
  /** Only meetings with a required detail missing. */
  incomplete?: boolean;
  limit?: number;
  offset?: number;
}

export interface Page {
  meetings: Meeting[];
  /** How many meetings match, before paging. */
  total: number;
  /** Where the next page starts, or null at the end. */
  nextOffset: number | null;
}

/** The little a row needs for the cheap checks. Anything costly is asked of the context, only when needed. */
export interface ListItem {
  id: string;
  slug: string;
  values: Record<string, FieldValue>;
  deleted: boolean;
  awaiting: boolean;
}

export interface ListContext<T extends ListItem> {
  timezone: string;
  defaultMinutes: number;
  now: Date;
  /** Every meeting column (all categories), for the type of a key. */
  fields: { key: string; type: FieldType }[];
  workspaces: { slug: string; name: string }[];
  /** The category's name and its own columns; undefined when the category is hidden. */
  category(slug: string): { name: string; fields: { key: string; type: FieldType }[] } | undefined;
  title(item: T): string;
  computed(item: T, key: string): Value;
  incomplete(item: T): boolean;
  fileNames(item: T): string[];
  /** The full meeting, built only for the rows on the page being returned. */
  build(item: T): Meeting;
}

const OPEN = new Set(['Scheduled', 'Rescheduled']);
export const isOpenStatus = (s: unknown) => OPEN.has(String(s || 'Scheduled'));

export function listMeetings<T extends ListItem>(
  items: Iterable<T>,
  ctx: ListContext<T>,
  o: ListOptions,
): Page {
  const scope = o.scope ?? 'all';
  const needle = (o.q ?? '').trim().toLowerCase();
  const typeByKey = new Map<string, FieldType>();
  for (const f of ctx.fields) if (!typeByKey.has(f.key)) typeByKey.set(f.key, f.type);
  const workspaceName = new Map(ctx.workspaces.map((w) => [w.slug, w.name]));

  const rows: T[] = [];
  for (const item of items) {
    if (o.category && o.category !== item.slug) continue;
    if (!ctx.category(item.slug)) continue;
    rows.push(item);
  }

  const matches = (r: T): boolean => {
    const { values } = r;
    if (o.deleted === 'only' ? !r.deleted : o.deleted === 'include' ? false : r.deleted)
      return false;
    if (o.workspace && values.workspace !== o.workspace) return false;
    if (o.status && values.meeting_status !== o.status) return false;
    if (o.awaiting && !r.awaiting) return false;
    if (o.incomplete && !ctx.incomplete(r)) return false;

    const date = typeof values.date === 'string' ? values.date : null;
    if ((o.from || o.to) && (!date || (o.from && date < o.from) || (o.to && date > o.to)))
      return false;
    if (scope !== 'all') {
      if (!date || typeof values.start_time !== 'string') return false;
      const upcoming = isUpcoming(
        date,
        values.start_time,
        values.end_time as string | null,
        ctx.defaultMinutes,
        ctx.timezone,
        ctx.now,
      );
      if ((scope === 'upcoming') !== upcoming) return false;
    }

    if (needle && !haystack(r).includes(needle)) return false;

    for (const spec of o.filters ?? []) {
      const kind = kindOf(
        spec.field === 'title' || spec.field === 'category'
          ? spec.field
          : (typeByKey.get(spec.field) ?? 'text'),
      );
      let value: unknown;
      if (spec.field === 'title') value = ctx.title(r);
      else if (spec.field === 'category') value = ctx.category(r.slug)?.name;
      else if (typeByKey.get(spec.field) === 'computed') value = ctx.computed(r, spec.field);
      else value = values[spec.field];
      if (!filterMatches(spec, value as FieldValue, kind)) return false;
    }
    return true;
  };

  /** Everything a person could search for, in one lower-case string. Fields are separated so words never run together. */
  function haystack(r: T): string {
    const { values } = r;
    const cat = ctx.category(r.slug);
    const parts: string[] = [ctx.title(r), cat?.name ?? ''];
    const ws = workspaceName.get(String(values.workspace ?? ''));
    if (ws) parts.push(ws);
    for (const f of cat?.fields ?? []) {
      if (f.type === 'computed' || f.type === 'auto_number') continue;
      const v = values[f.key];
      if (v === null || v === undefined || v === '' || typeof v === 'boolean') continue;
      parts.push(Array.isArray(v) ? v.join(' ') : String(v));
    }
    parts.push(...ctx.fileNames(r));
    return parts.join('\n').toLowerCase();
  }

  const found = rows.filter(matches);

  // ---- order ----
  const sort = o.sort || 'date';
  const dir = o.dir ?? (scope === 'past' ? 'desc' : 'asc');
  const timeKey = (r: T) => `${r.values.date ?? ''} ${r.values.start_time ?? ''}`;
  const sortValue = (r: T): string | number | null => {
    const v = r.values;
    switch (sort) {
      case 'date':
        return v.date ? timeKey(r) : null;
      case 'time':
        return (v.start_time as string) ?? null;
      case 'title':
        return ctx.title(r).toLowerCase();
      case 'category':
        return (ctx.category(r.slug)?.name ?? '').toLowerCase();
      case 'workspace':
        return (workspaceName.get(String(v.workspace ?? '')) ?? '').toLowerCase() || null;
      case 'status':
        return String(v.meeting_status ?? '').toLowerCase() || null;
      default: {
        const raw = typeByKey.get(sort) === 'computed' ? ctx.computed(r, sort) : v[sort];
        if (raw === null || raw === undefined || raw === '') return null;
        if (typeof raw === 'number') return raw;
        return (Array.isArray(raw) ? raw.join(', ') : String(raw)).toLowerCase();
      }
    }
  };
  const keyed = found.map((r) => ({ r, k: sortValue(r) }));
  keyed.sort((a, b) => {
    // Blanks always go last, whichever way it is sorted.
    if (a.k === null || b.k === null) return a.k === b.k ? 0 : a.k === null ? 1 : -1;
    const c =
      typeof a.k === 'number' && typeof b.k === 'number'
        ? a.k - b.k
        : String(a.k).localeCompare(String(b.k), 'en', { numeric: true });
    return dir === 'desc' ? -c : c;
  });
  // Equal values keep a steady order: by date and time, then id.
  const settle = (x: { r: T; k: unknown }, y: { r: T; k: unknown }) =>
    timeKey(x.r).localeCompare(timeKey(y.r)) || x.r.id.localeCompare(y.r.id);
  for (let i = 0; i < keyed.length;) {
    let j = i + 1;
    while (j < keyed.length && keyed[j]!.k === keyed[i]!.k) j += 1;
    if (j - i > 1) {
      const run = keyed.slice(i, j).sort(dir === 'desc' ? (a, b) => settle(b, a) : settle);
      keyed.splice(i, j - i, ...run);
    }
    i = j;
  }

  // ---- page ----
  const offset = Math.max(0, o.offset ?? 0);
  const end = o.limit === undefined ? keyed.length : Math.min(keyed.length, offset + o.limit);
  return {
    meetings: keyed.slice(offset, end).map(({ r }) => ctx.build(r)),
    total: keyed.length,
    nextOffset: end < keyed.length ? end : null,
  };
}

/** The top of the dashboard: the next three open meetings, and how many need attention. */
export interface MeetingsSummary {
  next: Meeting | null;
  upcoming: Meeting[];
  incomplete: number;
  waiting: number;
  unsynced: number;
}

export function summarize<T extends ListItem>(
  items: T[],
  ctx: ListContext<T>,
  unsynced: number,
): MeetingsSummary {
  const upcoming = listMeetings(items, ctx, {
    scope: 'upcoming',
    sort: 'date',
    dir: 'asc',
  }).meetings;
  const incomplete = listMeetings(items, ctx, { incomplete: true }).total;
  const waiting = listMeetings(items, ctx, { awaiting: true }).total;
  const soonest = upcoming.filter((m) => isOpenStatus(m.values.meeting_status)).slice(0, 3);
  return { next: soonest[0] ?? null, upcoming: soonest, incomplete, waiting, unsynced };
}
