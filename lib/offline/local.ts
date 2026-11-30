import { todayIn } from '@/shared/dates';
import { listMeetings, summarize, type ListContext, type ListItem } from '@/shared/listing';
import { listQuery } from '@/shared/listQuery';
import type { Meeting } from '@/shared/meeting';
import { trackerKpis } from '@/shared/trackerKpis';
import type { Meta, MeetingSummary, TrackerData } from '../queries';

/** What GET /api/offline/snapshot returns, and what the device keeps. */
export interface OfflineCopy {
  /** When the server made it (ISO). */
  at: string;
  spreadsheetId: string;
  meta: Meta;
  meetings: Meeting[];
  trackers: TrackerData[];
}

/** The request can't be answered from the copy on this device (the Trash, Admin, history, ...). */
export class NotKeptOffline extends Error {
  constructor(readonly path: string) {
    super('not kept offline');
    this.name = 'NotKeptOffline';
  }
}

interface Item extends ListItem {
  meeting: Meeting;
}

function meetingContext(copy: OfflineCopy, now: Date): ListContext<Item> {
  const { meta } = copy;
  const categories = new Map(meta.categories.map((c) => [c.slug, c]));
  const fieldsOf = new Map<string, Meta['fields']>();
  for (const f of meta.fields)
    fieldsOf.set(f.category_slug, [...(fieldsOf.get(f.category_slug) ?? []), f]);
  return {
    timezone: meta.settings.timezone,
    defaultMinutes: Number(meta.settings.default_duration_min),
    now,
    fields: meta.fields,
    workspaces: meta.workspaces,
    category: (slug) => {
      const c = categories.get(slug);
      return c && { name: c.name, fields: fieldsOf.get(slug) ?? [] };
    },
    title: (i) => i.meeting.title,
    computed: (i, key) => i.meeting.computed[key] ?? null,
    incomplete: (i) => i.meeting.incomplete.length > 0,
    fileNames: (i) => i.meeting.files.map((f) => f.name),
    build: (i) => i.meeting,
  };
}

const itemsOf = (copy: OfflineCopy): Item[] =>
  copy.meetings.map((m) => ({
    id: m.id,
    slug: m.category_slug,
    values: m.values,
    deleted: Boolean(m.deleted_at),
    awaiting: m.awaiting_next,
    meeting: m,
  }));

const summaryOf = (m: Meeting): MeetingSummary => ({
  id: m.id,
  title: m.title,
  date: (m.values.date as string) ?? null,
  start_time: (m.values.start_time as string) ?? null,
  status: (m.values.meeting_status as string) ?? null,
});

function trackerOf(copy: OfflineCopy, slug: string, path: string): TrackerData {
  const data = copy.trackers.find((t) => t.tracker.slug === slug);
  if (!data) throw new NotKeptOffline(path);
  return data;
}

/**
 * Answers a GET the way the server would, from the copy on this device. Uses the same listing and KPI code as the
 * server, so lists, filters and numbers come out the same. Throws NotKeptOffline for anything it does not keep.
 */
export function answerLocally(copy: OfflineCopy, fullPath: string, now = new Date()): unknown {
  const url = new URL(fullPath, 'http://local');
  const path = url.pathname.replace(/\/+$/, '');
  const parts = path.split('/').filter(Boolean).map(decodeURIComponent);

  if (path === '/meta') return copy.meta;
  if (path === '/settings') return { settings: copy.meta.settings };

  if (parts[0] === 'meetings') {
    const items = itemsOf(copy);
    const ctx = meetingContext(copy, now);
    if (parts.length === 1) {
      const parsed = listQuery.safeParse(Object.fromEntries(url.searchParams));
      if (!parsed.success) throw new NotKeptOffline(fullPath);
      const q = parsed.data;
      const page = listMeetings(items, ctx, {
        ...q,
        awaiting: Boolean(q.awaiting),
        incomplete: Boolean(q.incomplete),
        offset: q.cursor,
      });
      return {
        meetings: page.meetings,
        total: page.total,
        next_cursor: page.nextOffset === null ? null : String(page.nextOffset),
      };
    }
    if (parts.length === 2 && parts[1] === 'summary') {
      const unsynced = copy.meetings.filter(
        (m) => !m.deleted_at && (m.calendar_sync === 'error' || m.calendar_sync === 'pending'),
      ).length;
      return summarize(items, ctx, unsynced);
    }
    if (parts.length === 2) {
      const meeting = copy.meetings.find((m) => m.id === parts[1]);
      if (!meeting) throw new NotKeptOffline(fullPath);
      const prev = meeting.previous_id
        ? copy.meetings.find((m) => m.id === meeting.previous_id)
        : undefined;
      const next = copy.meetings
        .filter((m) => m.previous_id === meeting.id && m.category_slug === meeting.category_slug)
        .sort((a, b) => String(a.values.date).localeCompare(String(b.values.date)))[0];
      return {
        meeting,
        previous: prev ? summaryOf(prev) : null,
        next: next ? summaryOf(next) : null,
      };
    }
    throw new NotKeptOffline(fullPath);
  }

  if (parts[0] === 'trackers') {
    if (parts.length === 2 && parts[1] === 'summary') {
      const today = todayIn(copy.meta.settings.timezone, now);
      return {
        trackers: copy.trackers
          .filter((t) => t.tracker.active)
          .map((t) => ({
            tracker: t.tracker,
            kpis: trackerKpis(t.tracker, t.fields, t.rows, today),
          })),
      };
    }
    if (parts.length === 3 && parts[2] === 'rows' && url.searchParams.get('deleted') !== '1') {
      return trackerOf(copy, parts[1]!, fullPath);
    }
    if (parts.length === 4 && parts[2] === 'rows') {
      const row = trackerOf(copy, parts[1]!, fullPath).rows.find((r) => r.id === parts[3]);
      if (!row) throw new NotKeptOffline(fullPath);
      return { row };
    }
  }

  throw new NotKeptOffline(fullPath);
}
