import { currentStage, parseStages } from './stages';
import { isClosed, rowName, type TrackerRow } from './trackerKpis';
import type { FieldDef, TrackerRoles } from './types';

/**
 * How a list is ordered on screen. Choosing a sort never changes the owner's own order ("Arrange rows"): that is
 * kept in the list's settings and is always one choice away ("My order").
 *
 * - mine: the owner's order; rows not arranged yet come after, as in "usual".
 * - usual: unfinished rows first, then by the date that matters (BDD for Award Plan).
 * - any column key: by that column, the way its kind of value reads (dates by date, numbers by size, text A to Z).
 *   Blanks always go last, whichever way.
 */
export type SortBy = 'mine' | 'usual' | 'name' | (string & {});
export type SortDir = 'asc' | 'desc';

/** How a column's values are compared, which also decides the words for the two directions. */
export type SortKind = 'date' | 'number' | 'text' | 'yesno';

export function sortKind(type: FieldDef['type']): SortKind | null {
  switch (type) {
    case 'date':
      return 'date';
    case 'number':
    case 'auto_number':
      return 'number';
    case 'checkbox':
      return 'yesno';
    case 'text':
    case 'long_text':
    case 'select':
    case 'multi_select':
    case 'url':
    case 'time':
    case 'stages':
      return 'text';
    default:
      return null;
  }
}

/** The columns a list can be sorted by. */
export const sortableFields = (fields: FieldDef[]): FieldDef[] =>
  fields.filter((f) => !f.archived && sortKind(f.type) !== null);

const blank = (v: unknown) =>
  v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0);

function keyOf(row: TrackerRow, f: FieldDef): string | number | null {
  const v = row.values[f.key];
  if (blank(v)) return null;
  switch (sortKind(f.type)) {
    case 'number': {
      const n = typeof v === 'number' ? v : Number(v);
      return Number.isFinite(n) ? n : null;
    }
    case 'yesno':
      return v === true ? 1 : 0;
    case 'date':
      return String(v);
    default: {
      if (f.type === 'stages' && Array.isArray(v)) {
        const now = currentStage(parseStages(v.map(String)));
        return now ? now.stage.name.toLowerCase() : null;
      }
      return (Array.isArray(v) ? v.join(', ') : String(v)).toLowerCase();
    }
  }
}

/**
 * Dates, earliest first, counted from today: today and the days ahead come first, then the days already gone, the
 * most recent of them first (requested by the owner, 2026-12-05). Without `today`, plain earliest first.
 */
export function fromToday(a: string, b: string, today = ''): number {
  const pastA = a < today;
  const pastB = b < today;
  if (pastA !== pastB) return pastA ? 1 : -1;
  if (a === b) return 0;
  return (a < b ? -1 : 1) * (pastA ? -1 : 1);
}

/** Unfinished first, then the date that matters (from today, see fromToday), then the row number. */
export function usualOrder(roles: TrackerRoles, today = '') {
  const due = (r: TrackerRow) => {
    const v = r.values[roles.due_key];
    return blank(v) ? null : String(v);
  };
  return (a: TrackerRow, b: TrackerRow): number => {
    const ca = isClosed(a, roles) ? 1 : 0;
    const cb = isClosed(b, roles) ? 1 : 0;
    if (ca !== cb) return ca - cb;
    const da = due(a);
    const db = due(b);
    if (da !== db) {
      if (da === null) return 1;
      if (db === null) return -1;
      const c = fromToday(da, db, today);
      if (c !== 0) return c;
    }
    return (Number(a.values.sr_no) || 0) - (Number(b.values.sr_no) || 0);
  };
}

/** The owner's order first; rows not in it come after, in the usual order. */
export function mineOrder(order: string[], roles: TrackerRoles, today = '') {
  const position = new Map(order.map((id, i) => [id, i]));
  const usual = usualOrder(roles, today);
  return (a: TrackerRow, b: TrackerRow): number => {
    const ia = position.get(a.id);
    const ib = position.get(b.id);
    if (ia !== undefined && ib !== undefined) return ia - ib;
    if (ia !== undefined) return -1;
    if (ib !== undefined) return 1;
    return usual(a, b);
  };
}

export function sortRows(
  rows: TrackerRow[],
  options: {
    by: SortBy;
    dir: SortDir;
    fields: FieldDef[];
    roles: TrackerRoles;
    order: string[];
    /** YYYY-MM-DD: dates sort from today, with the days gone last. */
    today?: string;
  },
): TrackerRow[] {
  const { by, dir, fields, roles, order, today = '' } = options;
  const usual = usualOrder(roles, today);
  if (by === 'mine') return [...rows].sort(mineOrder(order, roles, today));
  if (by === 'usual') return [...rows].sort(usual);

  const field =
    by === 'name' ? null : fields.find((f) => f.key === by && sortKind(f.type) !== null);
  if (by !== 'name' && !field) return [...rows].sort(usual);
  const key = (r: TrackerRow) =>
    field ? keyOf(r, field) : rowName(r.values, roles).toLowerCase() || null;
  const sign = dir === 'desc' ? -1 : 1;
  return rows
    .map((r) => ({ r, k: key(r) }))
    .sort((a, b) => {
      // Blanks always last, whichever way it is sorted.
      if (a.k === null || b.k === null)
        return a.k === b.k ? usual(a.r, b.r) : a.k === null ? 1 : -1;
      // Earliest first goes from today, the days gone last; latest first is simply the latest first.
      if (field && sortKind(field.type) === 'date' && dir === 'asc') {
        const c = fromToday(String(a.k), String(b.k), today);
        return c !== 0 ? c : usual(a.r, b.r);
      }
      const c =
        typeof a.k === 'number' && typeof b.k === 'number'
          ? a.k - b.k
          : String(a.k).localeCompare(String(b.k), 'en', { numeric: true });
      return c !== 0 ? sign * c : usual(a.r, b.r);
    })
    .map((x) => x.r);
}
