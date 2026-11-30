import { format, parseISO } from 'date-fns';
import { addMinutesToTime, parseTimeLoose } from '@/shared/dates';
import type { Meeting } from '@/shared/meeting';
import { renderTitle } from '@/shared/titles';
import type { TrackerRow } from '@/shared/trackerKpis';
import type { FieldDef, FieldValue, ValidationIssue } from '@/shared/types';
import { missingRequired, NOT_EDITABLE, validateValues } from '@/shared/validation';
import { ApiError } from '../api-errors';
import type { OfflineCopy } from './local';

/**
 * The saves that can be made while the server can't be reached. Each is kept on the device, shown at once, and
 * sent to the server in order when it is back (lib/offline/outbox.ts). Uploads, the Trash, Admin and settings
 * still need the server.
 */
export type Change =
  | {
      kind: 'meeting.create';
      id: string;
      category: string;
      values: Record<string, unknown>;
      previous_id?: string;
    }
  | { kind: 'meeting.edit'; id: string; rev: number; values: Record<string, unknown> }
  | { kind: 'meeting.status'; id: string; rev: number; status: string }
  | {
      kind: 'meeting.reschedule';
      id: string;
      rev: number;
      date: string;
      start_time: string;
      end_time?: string | null;
      reason?: string;
      confirm_completed?: boolean;
    }
  | {
      kind: 'meeting.complete';
      id: string;
      rev: number;
      notes?: string;
      next?: { id: string; date: string; start_time: string; end_time?: string | null };
      awaiting_next?: boolean;
      allow_second_next?: boolean;
    }
  | { kind: 'row.create'; slug: string; id: string; values: Record<string, unknown> }
  | { kind: 'row.edit'; slug: string; id: string; rev: number; values: Record<string, unknown> }
  | { kind: 'row.delete'; slug: string; id: string; rev: number }
  | { kind: 'list.order'; slug: string; order: string[] };

type Body = Record<string, unknown>;
const obj = (v: unknown): Body =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Body) : {};
const num = (v: unknown) => (typeof v === 'number' ? v : Number(v));

/** The change a request makes, if it is one that can wait on the device. */
export function changeOf(method: string, fullPath: string, rawBody: unknown): Change | null {
  const url = new URL(fullPath, 'http://local');
  const p = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  const b = obj(rawBody);
  // Files go to Google Drive: a save that attaches new files needs the server.
  if (Array.isArray(b.file_ids) && b.file_ids.length > 0) return null;

  if (p[0] === 'meetings') {
    if (method === 'POST' && p.length === 1 && typeof b.id === 'string')
      return {
        kind: 'meeting.create',
        id: b.id,
        category: String(b.category ?? ''),
        values: obj(b.values),
        ...(typeof b.previous_id === 'string' ? { previous_id: b.previous_id } : {}),
      };
    const id = p[1] ?? '';
    if (method === 'PATCH' && p.length === 2)
      return { kind: 'meeting.edit', id, rev: num(b.rev), values: obj(b.values) };
    if (method === 'POST' && p.length === 3 && p[2] === 'status')
      return { kind: 'meeting.status', id, rev: num(b.rev), status: String(b.status ?? '') };
    if (method === 'POST' && p.length === 3 && p[2] === 'reschedule')
      return {
        kind: 'meeting.reschedule',
        id,
        rev: num(b.rev),
        date: String(b.date ?? ''),
        start_time: String(b.start_time ?? ''),
        end_time: (b.end_time as string | null | undefined) ?? null,
        ...(typeof b.reason === 'string' ? { reason: b.reason } : {}),
        ...(b.confirm_completed ? { confirm_completed: true } : {}),
      };
    if (method === 'POST' && p.length === 3 && p[2] === 'complete') {
      const next = b.next ? obj(b.next) : null;
      return {
        kind: 'meeting.complete',
        id,
        rev: num(b.rev),
        ...(typeof b.notes === 'string' ? { notes: b.notes } : {}),
        ...(next
          ? {
              next: {
                id: String(next.id ?? ''),
                date: String(next.date ?? ''),
                start_time: String(next.start_time ?? ''),
                end_time: (next.end_time as string | null | undefined) ?? null,
              },
            }
          : {}),
        ...(b.awaiting_next ? { awaiting_next: true } : {}),
        ...(b.allow_second_next ? { allow_second_next: true } : {}),
      };
    }
    return null;
  }

  if (p[0] === 'trackers' && p.length >= 3) {
    const slug = p[1]!;
    if (p[2] === 'order' && p.length === 3 && method === 'PATCH')
      return {
        kind: 'list.order',
        slug,
        order: Array.isArray(b.order) ? b.order.map(String) : [],
      };
    if (p[2] !== 'rows') return null;
    if (method === 'POST' && p.length === 3 && typeof b.id === 'string')
      return { kind: 'row.create', slug, id: b.id, values: obj(b.values) };
    const id = p[3] ?? '';
    if (method === 'PATCH' && p.length === 4)
      return { kind: 'row.edit', slug, id, rev: num(b.rev), values: obj(b.values) };
    if (method === 'DELETE' && p.length === 4)
      return { kind: 'row.delete', slug, id, rev: num(url.searchParams.get('rev')) };
  }
  return null;
}

/** The request that sends a change, with the row's current revision when it is known by then. */
export function requestOf(
  c: Change,
  rev?: number,
): { method: 'POST' | 'PATCH' | 'DELETE'; path: string; body?: unknown } {
  const r = (own: number) => rev ?? own;
  const m = (id: string) => `/meetings/${encodeURIComponent(id)}`;
  const t = (slug: string) => `/trackers/${encodeURIComponent(slug)}`;
  switch (c.kind) {
    case 'meeting.create':
      return {
        method: 'POST',
        path: '/meetings',
        body: {
          id: c.id,
          category: c.category,
          values: c.values,
          ...(c.previous_id ? { previous_id: c.previous_id } : {}),
        },
      };
    case 'meeting.edit':
      return { method: 'PATCH', path: m(c.id), body: { rev: r(c.rev), values: c.values } };
    case 'meeting.status':
      return {
        method: 'POST',
        path: `${m(c.id)}/status`,
        body: { status: c.status, rev: r(c.rev) },
      };
    case 'meeting.reschedule':
    case 'meeting.complete': {
      const body: Record<string, unknown> = { ...c, rev: r(c.rev) };
      delete body.kind;
      delete body.id;
      const action = c.kind === 'meeting.reschedule' ? 'reschedule' : 'complete';
      return { method: 'POST', path: `${m(c.id)}/${action}`, body };
    }
    case 'row.create':
      return { method: 'POST', path: `${t(c.slug)}/rows`, body: { id: c.id, values: c.values } };
    case 'row.edit':
      return {
        method: 'PATCH',
        path: `${t(c.slug)}/rows/${encodeURIComponent(c.id)}`,
        body: { rev: r(c.rev), values: c.values },
      };
    case 'row.delete':
      return {
        method: 'DELETE',
        path: `${t(c.slug)}/rows/${encodeURIComponent(c.id)}?rev=${r(c.rev)}`,
      };
    case 'list.order':
      return { method: 'PATCH', path: `${t(c.slug)}/order`, body: { order: c.order } };
  }
}

/** The row or meeting a change is about, so changes to the same one are sent in order with fresh revisions. */
export const targetOf = (c: Change): string =>
  c.kind.startsWith('meeting.')
    ? `meeting:${(c as { id: string }).id}`
    : c.kind === 'list.order'
      ? `order:${c.slug}`
      : `row:${(c as { slug: string }).slug}:${(c as { id: string }).id}`;

// ---------------------------------------------------------------------------------------------------------------

/** The same words the server uses for a form with problems. */
function invalid(issues: ValidationIssue[]): ApiError {
  const message =
    issues.length === 1
      ? issues[0]?.field === 'form'
        ? (issues[0]?.message ?? '')
        : '1 thing needs your attention.'
      : `${issues.length} things need your attention.`;
  return new ApiError(400, 'invalid', message, issues);
}

const notFound = (what: string) => new ApiError(404, 'not_found', `We couldn't find that ${what}.`);

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Only the values a change really changes: on a conflict, only those are compared and kept. */
function changedOnly(
  before: Record<string, FieldValue>,
  after: Record<string, FieldValue>,
): Record<string, FieldValue> {
  const out: Record<string, FieldValue> = {};
  for (const [k, v] of Object.entries(after)) if (!same(before[k], v)) out[k] = v;
  return out;
}

function categoryOf(copy: OfflineCopy, slug: string) {
  const category = copy.meta.categories.find((c) => c.slug === slug);
  if (!category) throw notFound('category');
  const fields = copy.meta.fields
    .filter((f) => f.category_slug === slug)
    .sort((a, b) => a.order - b.order);
  return { category, fields };
}

function titleFor(copy: OfflineCopy, slug: string, values: Record<string, FieldValue>): string {
  const cat = copy.meta.categories.find((c) => c.slug === slug);
  const topic = typeof values.topic === 'string' ? values.topic.trim() : '';
  if (topic) return topic;
  return (cat?.title_template ? renderTitle(cat.title_template, values) : '') || cat?.name || '';
}

function refresh(copy: OfflineCopy, m: Meeting, values: Record<string, FieldValue>, at: string) {
  const { category, fields } = categoryOf(copy, m.category_slug);
  m.values = values;
  m.title = titleFor(copy, m.category_slug, values);
  m.incomplete = missingRequired(fields, values, Boolean(category.title_template));
  m.updated_at = at;
  m.calendar_sync = 'pending';
}

function rowIncomplete(fields: FieldDef[], values: Record<string, FieldValue>): string[] {
  return fields
    .filter((f) => f.required && !f.archived && !NOT_EDITABLE.has(f.type))
    .filter((f) => {
      const v = values[f.key];
      return v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0);
    })
    .map((f) => f.key);
}

const CORE_KEYS = new Set([
  'sr_no',
  'date',
  'start_time',
  'end_time',
  'topic',
  'meeting_status',
  'meeting_link',
  'files',
  'remarks',
  'details',
  'workspace',
  'reminder_minutes',
]);
const COPY_CORE = ['topic', 'meeting_link', 'workspace', 'reminder_minutes'];
const minutesOf = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));

export interface Applied {
  copy: OfflineCopy;
  /** The change as it will be sent: edits keep only the values they really change. Null: nothing to send. */
  change: Change | null;
  /** What the screen gets back, shaped like the server's answer. */
  response: unknown;
}

/**
 * Makes a change on the copy on the device, with the server's own checks (shared/validation.ts), so the screens show
 * it at once and a form with problems says so straight away. The server makes the change for real when it is sent.
 */
export function applyChange(source: OfflineCopy, change: Change, now = new Date()): Applied {
  const copy = structuredClone(source);
  const at = now.toISOString();
  const workspaces = copy.meta.workspaces.map((w) => w.slug);

  const meeting = (id: string) => {
    const m = copy.meetings.find((x) => x.id === id);
    if (!m) throw notFound('meeting');
    return m;
  };
  const list = (slug: string) => {
    const t = copy.trackers.find((x) => x.tracker.slug === slug);
    if (!t) throw new ApiError(404, 'not_found', "We couldn't find that.");
    return t;
  };

  switch (change.kind) {
    case 'meeting.create': {
      const existing = copy.meetings.find((m) => m.id === change.id);
      if (existing)
        return {
          copy,
          change: null,
          response: { meeting: existing, existing: true, undo_token: null },
        };
      const { category, fields } = categoryOf(copy, change.category);
      const supplied: Record<string, unknown> = { ...change.values, meeting_status: 'Scheduled' };
      if (!supplied.workspace) supplied.workspace = category.default_workspace;
      const checked = validateValues(fields, supplied, {
        workspaces,
        hasTitleTemplate: Boolean(category.title_template),
      });
      if (!checked.ok) throw invalid(checked.issues);
      const values = { ...checked.values };
      if (!values.end_time && typeof values.start_time === 'string') {
        const end = addMinutesToTime(
          values.start_time,
          Number(copy.meta.settings.default_duration_min),
        );
        if (!end)
          throw invalid([
            {
              field: 'end_time',
              message: 'A meeting must end before midnight. Please choose an end time.',
            },
          ]);
        values.end_time = end;
      }
      values.sr_no =
        copy.meetings
          .filter((x) => x.category_slug === change.category)
          .reduce((mx, x) => Math.max(mx, Number(x.values.sr_no) || 0), 0) + 1;
      // Every column of the row is there, blank or not, as when it is read back from the Sheet.
      for (const f of fields)
        if (f.type !== 'computed' && !(f.key in values)) values[f.key] = null;
      const m: Meeting = {
        id: change.id,
        category_slug: change.category,
        rev: 0,
        title: '',
        values,
        computed: {},
        created_at: at,
        updated_at: at,
        created_by: '',
        deleted_at: null,
        calendar_event_id: '',
        calendar_sync: 'pending',
        previous_id: change.previous_id ?? '',
        series_id: '',
        files: [],
        awaiting_next: false,
        reschedule_count: 0,
        needs_attention: [],
        incomplete: [],
      };
      refresh(copy, m, values, at);
      copy.meetings.push(m);
      return { copy, change, response: { meeting: m, existing: false, undo_token: null } };
    }

    case 'meeting.edit': {
      const m = meeting(change.id);
      if (m.deleted_at)
        throw new ApiError(
          409,
          'conflict',
          'This meeting is in the Trash. Please restore it first.',
        );
      const { category, fields } = categoryOf(copy, m.category_slug);
      const editable = new Set(
        fields.filter((f) => !f.archived && !NOT_EDITABLE.has(f.type)).map((f) => f.key),
      );
      const merged: Record<string, unknown> = { ...m.values };
      for (const [k, v] of Object.entries(change.values)) if (editable.has(k)) merged[k] = v;
      const checked = validateValues(fields, merged, {
        workspaces,
        existing: m.values,
        hasTitleTemplate: Boolean(category.title_template),
      });
      if (!checked.ok) throw invalid(checked.issues);
      const next = { ...m.values, ...checked.values };
      const values = changedOnly(m.values, next);
      if (Object.keys(values).length === 0)
        return { copy, change: null, response: { meeting: m, undo_token: null } };
      refresh(copy, m, next, at);
      return { copy, change: { ...change, values }, response: { meeting: m, undo_token: null } };
    }

    case 'meeting.status': {
      const m = meeting(change.id);
      refresh(copy, m, { ...m.values, meeting_status: change.status }, at);
      return { copy, change, response: { meeting: m, undo_token: null } };
    }

    case 'meeting.reschedule': {
      const m = meeting(change.id);
      const start = parseTimeLoose(change.start_time) ?? change.start_time;
      let end = change.end_time ?? null;
      if (!end) {
        const os = m.values.start_time;
        const oe = m.values.end_time;
        end =
          typeof os === 'string' && typeof oe === 'string'
            ? addMinutesToTime(start, minutesOf(oe) - minutesOf(os))
            : addMinutesToTime(start, Number(copy.meta.settings.default_duration_min));
      }
      const before = String(m.values.meeting_status || 'Scheduled');
      const status = before === 'Scheduled' || before === 'Rescheduled' ? 'Rescheduled' : before;
      refresh(
        copy,
        m,
        {
          ...m.values,
          date: change.date,
          start_time: start,
          end_time: end,
          meeting_status: status,
        },
        at,
      );
      m.reschedule_count += 1;
      return { copy, change, response: { meeting: m, undo_token: null } };
    }

    case 'meeting.complete': {
      const m = meeting(change.id);
      const { fields } = categoryOf(copy, m.category_slug);
      let next: Meeting | null = null;
      if (change.next) {
        const copied: Record<string, FieldValue> = {};
        for (const f of fields) {
          if (f.archived || f.type === 'computed' || f.type === 'auto_number' || f.type === 'file')
            continue;
          if (!CORE_KEYS.has(f.key) || COPY_CORE.includes(f.key))
            copied[f.key] = m.values[f.key] ?? null;
        }
        const start = parseTimeLoose(change.next.start_time) ?? change.next.start_time;
        let end = change.next.end_time ?? null;
        const os = m.values.start_time;
        const oe = m.values.end_time;
        if (!end && typeof os === 'string' && typeof oe === 'string')
          end = addMinutesToTime(start, minutesOf(oe) - minutesOf(os));
        const made = applyChange(copy, {
          kind: 'meeting.create',
          id: change.next.id,
          category: m.category_slug,
          values: { ...copied, date: change.next.date, start_time: start, end_time: end },
          previous_id: m.id,
        });
        copy.meetings = made.copy.meetings;
        next = (made.response as { meeting: Meeting }).meeting;
      }
      const target = copy.meetings.find((x) => x.id === change.id)!;
      const values = { ...target.values };
      if (String(values.meeting_status || 'Scheduled') !== 'Completed') {
        values.meeting_status = 'Completed';
        const notes = (change.notes ?? '').trim();
        if (notes) {
          const date = typeof values.date === 'string' ? values.date : '';
          const heading = `— Notes, ${date ? format(parseISO(date), 'EEE, d MMM yyyy') : ''} —`;
          const existing = typeof values.details === 'string' ? values.details : '';
          values.details = `${existing ? `${existing}\n\n` : ''}${heading}\n${notes}`;
        }
      }
      refresh(copy, target, values, at);
      target.awaiting_next =
        Boolean(change.awaiting_next) &&
        !change.next &&
        fields.some((f) => f.case_key && !f.archived);
      return {
        copy,
        change,
        response: { meeting: target, next, existing: false, undo_token: null },
      };
    }

    case 'row.create': {
      const t = list(change.slug);
      const existing = t.rows.find((r) => r.id === change.id);
      if (existing) return { copy, change: null, response: { row: existing, existing: true } };
      const supplied: Record<string, unknown> = { ...change.values };
      for (const f of t.fields) {
        const v = supplied[f.key];
        if (f.default_value && (v === undefined || v === null || v === ''))
          supplied[f.key] = f.default_value;
      }
      const checked = validateValues(t.fields, supplied, { workspaces: [] });
      if (!checked.ok) throw invalid(checked.issues);
      const values = { ...checked.values };
      if (t.fields.some((f) => f.key === 'sr_no' && f.type === 'auto_number'))
        values.sr_no = t.rows.reduce((mx, r) => Math.max(mx, Number(r.values.sr_no) || 0), 0) + 1;
      const row: TrackerRow = {
        id: change.id,
        rev: 0,
        values,
        created_at: at,
        updated_at: at,
        deleted_at: '',
        incomplete: rowIncomplete(t.fields, values),
      };
      t.rows.push(row);
      return { copy, change, response: { row, existing: false } };
    }

    case 'row.edit': {
      const t = list(change.slug);
      const row = t.rows.find((r) => r.id === change.id);
      if (!row) throw new ApiError(404, 'not_found', "We couldn't find that.");
      const checked = validateValues(
        t.fields,
        { ...row.values, ...change.values },
        {
          workspaces: [],
          existing: row.values,
        },
      );
      if (!checked.ok) throw invalid(checked.issues);
      const next = { ...row.values, ...checked.values };
      if (t.fields.some((f) => f.key === 'sr_no')) next.sr_no = row.values.sr_no ?? null;
      const values = changedOnly(row.values, next);
      if (Object.keys(values).length === 0) return { copy, change: null, response: { row } };
      row.values = next;
      row.updated_at = at;
      row.incomplete = rowIncomplete(t.fields, next);
      return { copy, change: { ...change, values }, response: { row } };
    }

    case 'row.delete': {
      const t = list(change.slug);
      const row = t.rows.find((r) => r.id === change.id);
      if (!row) return { copy, change, response: { row: null } };
      t.rows = t.rows.filter((r) => r.id !== change.id);
      return { copy, change, response: { row: { ...row, deleted_at: at } } };
    }

    case 'list.order': {
      const t = list(change.slug);
      const known = new Set(t.rows.map((r) => r.id));
      const order = change.order.filter((id) => known.has(id) || /^[0-9A-Z]{26}$/.test(id));
      t.tracker = { ...t.tracker, settings: { ...t.tracker.settings, order } };
      copy.meta.trackers = copy.meta.trackers.map((x) => (x.slug === change.slug ? t.tracker : x));
      return { copy, change: { ...change, order }, response: { tracker: t.tracker } };
    }
  }
}

/**
 * Whether the server already holds what a change wanted: a change that reached the server but whose answer was lost
 * must not count as a conflict when it is sent again.
 */
export function alreadyThere(
  change: Change,
  server: { values: Record<string, FieldValue>; deleted?: boolean } | null,
): boolean {
  if (!server) return change.kind === 'row.delete';
  const v = server.values;
  switch (change.kind) {
    case 'meeting.edit':
    case 'row.edit':
      return Object.entries(change.values).every(([k, x]) => same(v[k], x));
    case 'meeting.status':
      return v.meeting_status === change.status;
    case 'meeting.reschedule':
      return (
        v.date === change.date &&
        v.start_time === (parseTimeLoose(change.start_time) ?? change.start_time)
      );
    case 'meeting.complete':
      return v.meeting_status === 'Completed';
    case 'row.delete':
      return Boolean(server.deleted);
    default:
      return false;
  }
}
