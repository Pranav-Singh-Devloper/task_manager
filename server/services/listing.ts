import {
  listMeetings,
  type ListContext,
  type ListItem,
  type ListOptions,
  type Page,
} from '../../shared/listing';
import type { Meeting } from '../../shared/meeting';
import { missingRequired } from '../../shared/validation';
import type { CategoryConfig } from './config';
import { titleOf, toMeeting } from './meetingView';
import type { Entry, SheetStore, Snapshot } from './store';

export { isOpenStatus, type ListOptions, type Page } from '../../shared/listing';

interface Row extends ListItem {
  cfg: CategoryConfig;
  entry: Entry;
}

/** The rows of every visible category, ready for listMeetings. */
export function listRows(snap: Snapshot): Row[] {
  const rows: Row[] = [];
  for (const [slug, data] of snap.categories) {
    const cfg = snap.config.byCategory.get(slug);
    if (!cfg) continue;
    for (const entry of data.entries.values()) {
      const { values, system } = entry.record;
      rows.push({
        id: entry.id,
        slug,
        values,
        deleted: Boolean(system.deleted_at),
        awaiting: Boolean(system.awaiting_next),
        cfg,
        entry,
      });
    }
  }
  return rows;
}

/**
 * How the server answers listMeetings' questions on the cached copy. A meeting is only fully built (title, calculated
 * columns) when a filter or sort needs it, or when it is on the page being returned.
 */
export function listContext(store: SheetStore, snap: Snapshot): ListContext<Row> {
  const built = new Map<string, Meeting>();
  const meetingOf = (r: Row): Meeting => {
    let m = built.get(r.id);
    if (!m) {
      m = toMeeting(store, snap, r.slug, r.entry);
      built.set(r.id, m);
    }
    return m;
  };
  return {
    timezone: snap.config.settings.timezone,
    defaultMinutes: Number(snap.config.settings.default_duration_min),
    now: store.now(),
    fields: snap.config.fields,
    workspaces: snap.config.workspaces,
    category: (slug) => {
      const cfg = snap.config.byCategory.get(slug);
      return cfg && { name: cfg.category.name, fields: cfg.fields };
    },
    title: (r) => titleOf(snap, r.slug, r.values),
    computed: (r, key) => meetingOf(r).computed[key] ?? null,
    incomplete: (r) =>
      missingRequired(r.cfg.fields, r.values, Boolean(r.cfg.category.title_template)).length > 0,
    fileNames: (r) => snap.fileNames.get(r.id) ?? [],
    build: meetingOf,
  };
}

/** Finds, orders and pages meetings on the cached copy (§4.6). */
export function queryMeetings(store: SheetStore, snap: Snapshot, o: ListOptions): Page {
  return listMeetings(listRows(snap), listContext(store, snap), o);
}
