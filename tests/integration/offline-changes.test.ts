import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ApiError } from '../../lib/api-errors';
import { applyChange, requestOf, type Change } from '../../lib/offline/changes';
import { markOffline, markOnline } from '../../lib/offline/connection';
import { saveCopy } from '../../lib/offline/copy';
import type { OfflineCopy } from '../../lib/offline/local';
import {
  currentOutbox,
  flushOutbox,
  forgetOutbox,
  keepMine,
  queueChange,
} from '../../lib/offline/outbox';
import { newId } from '../../shared/ids';
import type { Meeting } from '../../shared/meeting';
import type { TrackerRow } from '../../shared/trackerKpis';
import { startServer, withSession, type TestServer } from './helpers';

/**
 * Changes made while the server can't be reached are made on the device first, then sent. What the device shows must
 * be what the server then makes, and sending must never duplicate or silently overwrite.
 */
let s: TestServer;
let cookie: string;
const realFetch = globalThis.fetch;

beforeEach(async () => {
  s = await startServer({ seed: 'demo' });
  cookie = await s.signIn();
  // The outbox calls the API by path, as in the browser.
  globalThis.fetch = ((input: string | URL | Request, init: RequestInit = {}) =>
    typeof input === 'string' && input.startsWith('/')
      ? realFetch(`${s.base}${input}`, {
          ...init,
          headers: { ...(init.headers as Record<string, string>), cookie },
        })
      : realFetch(input, init)) as typeof fetch;
  await forgetOutbox();
  // Changes are queued while the server can't be reached; each test says when it is back.
  markOffline();
});
afterEach(async () => {
  markOnline();
  globalThis.fetch = realFetch;
  await s?.close();
});

async function read<T>(path: string): Promise<T> {
  const res = await s.get(`/api${path}`, withSession(cookie));
  return (await res.json()) as T;
}
const copyNow = () => read<OfflineCopy>('/offline/snapshot');

async function send(change: Change, rev?: number) {
  const req = requestOf(change, rev);
  const res = await s.get(`/api${req.path}`, {
    method: req.method,
    headers: { cookie, 'x-requested-with': 'mm', 'content-type': 'application/json' },
    body: req.body === undefined ? undefined : JSON.stringify(req.body),
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

const firstList = (copy: OfflineCopy) => copy.trackers.find((t) => t.rows.length > 1)!;
const textField = (copy: OfflineCopy, slug: string) =>
  copy.meta.trackerFields.find((f) => f.category_slug === slug && f.type === 'long_text')!;

describe('a change made on the device', () => {
  it('shows what the server then makes, for every kind of change', async () => {
    const copy = await copyNow();
    const list = firstList(copy);
    const row = list.rows[0]!;
    const note = textField(copy, list.tracker.slug).key;
    const meeting = copy.meetings.find(
      (m) => m.values.meeting_status === 'Scheduled' && !m.awaiting_next,
    )!;
    const newMeeting = newId();
    const nextMeeting = newId();
    const newRow = newId();

    const changes: Change[] = [
      {
        kind: 'row.edit',
        slug: list.tracker.slug,
        id: row.id,
        rev: row.rev,
        values: { [note]: 'Checked offline' },
      },
      {
        kind: 'row.create',
        slug: list.tracker.slug,
        id: newRow,
        values: { ...row.values, [note]: 'New offline' },
      },
      {
        kind: 'meeting.create',
        id: newMeeting,
        category: 'others',
        values: { date: '2027-01-12', start_time: '10:30', topic: 'Made offline' },
      },
      {
        kind: 'meeting.edit',
        id: meeting.id,
        rev: meeting.rev,
        values: { topic: 'Renamed offline' },
      },
    ];
    let local = copy;
    for (const change of changes) {
      const applied = applyChange(local, change);
      local = applied.copy;
      const sent = await send(applied.change!);
      expect(sent.status, change.kind).toBeLessThan(300);
    }
    // Then on the meeting just renamed: moved, then marked done with a next date.
    const after = (await read<{ meeting: Meeting }>(`/meetings/${meeting.id}`)).meeting;
    const more: Change[] = [
      {
        kind: 'meeting.reschedule',
        id: meeting.id,
        rev: after.rev,
        date: '2027-02-03',
        start_time: '15:00',
      },
    ];
    for (const change of more) {
      local = applyChange(local, change).copy;
      expect((await send(change)).status).toBe(200);
    }
    const moved = (await read<{ meeting: Meeting }>(`/meetings/${meeting.id}`)).meeting;
    const done: Change = {
      kind: 'meeting.complete',
      id: meeting.id,
      rev: moved.rev,
      notes: 'Agreed next steps',
      next: { id: nextMeeting, date: '2027-03-03', start_time: '15:00' },
    };
    local = applyChange(local, done).copy;
    expect((await send(done)).status).toBe(200);

    const server = await copyNow();
    const pick = (c: OfflineCopy, id: string) => c.meetings.find((m) => m.id === id)!;
    for (const id of [meeting.id, newMeeting, nextMeeting]) {
      const mine = pick(local, id);
      const theirs = pick(server, id);
      expect(mine.values, id).toEqual(theirs.values);
      expect(mine.title).toBe(theirs.title);
      expect(mine.incomplete).toEqual(theirs.incomplete);
      expect(mine.previous_id).toBe(theirs.previous_id);
    }
    const rowsOf = (c: OfflineCopy) =>
      c.trackers.find((t) => t.tracker.slug === list.tracker.slug)!.rows;
    for (const id of [row.id, newRow]) {
      const mine = rowsOf(local).find((r) => r.id === id)!;
      const theirs = rowsOf(server).find((r) => r.id === id)!;
      expect(mine.values, id).toEqual(theirs.values);
      expect(mine.incomplete).toEqual(theirs.incomplete);
    }
  });

  it('refuses a form with problems with the same words as the server', async () => {
    const copy = await copyNow();
    const change: Change = {
      kind: 'meeting.create',
      id: newId(),
      category: 'others',
      values: { date: '2027-01-12', start_time: '10:30' },
    };
    let local: unknown;
    try {
      applyChange(copy, change);
    } catch (e) {
      local = e;
    }
    expect(local).toBeInstanceOf(ApiError);
    const server = await send(change);
    expect(server.status).toBe(400);
    const err = local as ApiError;
    expect({ message: err.message, issues: err.issues }).toEqual({
      message: (server.body.error as { message: string }).message,
      issues: (server.body.error as { issues: unknown }).issues,
    });
  });
});

describe('sending what waited on the device', () => {
  it('sends changes in order, each to the same row with the revision the last one got', async () => {
    const copy = await copyNow();
    await saveCopy(copy);
    const list = firstList(copy);
    const row = list.rows[0]!;
    const note = textField(copy, list.tracker.slug).key;
    await queueChange({
      kind: 'row.edit',
      slug: list.tracker.slug,
      id: row.id,
      rev: row.rev,
      values: { [note]: 'First' },
    });
    await queueChange({
      kind: 'row.edit',
      slug: list.tracker.slug,
      id: row.id,
      rev: row.rev,
      values: { [note]: 'Second' },
    });
    expect(currentOutbox()).toHaveLength(2);

    expect((markOnline(), await flushOutbox())).toBe(2);
    expect(currentOutbox()).toEqual([]);
    const now = (await read<{ row: TrackerRow }>(`/trackers/${list.tracker.slug}/rows/${row.id}`))
      .row;
    expect(now.values[note]).toBe('Second');
    expect(now.rev).toBe(row.rev + 2);
  });

  it('a change that reached the server but lost its answer is not sent twice, nor called a conflict', async () => {
    const copy = await copyNow();
    await saveCopy(copy);
    const meeting = copy.meetings.find((m) => m.values.meeting_status === 'Scheduled')!;
    const change: Change = {
      kind: 'meeting.edit',
      id: meeting.id,
      rev: meeting.rev,
      values: { topic: 'Arrived once' },
    };
    expect((await send(change)).status).toBe(200);
    await queueChange(change);

    expect((markOnline(), await flushOutbox())).toBe(1);
    expect(currentOutbox()).toEqual([]);
    const history = await read<{ audit: unknown[] }>(`/meetings/${meeting.id}/history`);
    const now = (await read<{ meeting: Meeting }>(`/meetings/${meeting.id}`)).meeting;
    expect(now.values.topic).toBe('Arrived once');
    expect(now.rev).toBe(meeting.rev + 1);
    expect(history.audit.length).toBeGreaterThan(0);
  });

  it('a row changed in the Sheet meanwhile waits for a choice, and "Keep mine" then wins', async () => {
    const copy = await copyNow();
    await saveCopy(copy);
    const list = firstList(copy);
    const row = list.rows[1]!;
    const note = textField(copy, list.tracker.slug).key;
    await queueChange({
      kind: 'row.edit',
      slug: list.tracker.slug,
      id: row.id,
      rev: row.rev,
      values: { [note]: 'Mine' },
    });
    // Someone changes the same row while this computer is offline.
    expect(
      (
        await send({
          kind: 'row.edit',
          slug: list.tracker.slug,
          id: row.id,
          rev: row.rev,
          values: { [note]: 'Theirs' },
        })
      ).status,
    ).toBe(200);

    expect((markOnline(), await flushOutbox())).toBe(0);
    const [item] = currentOutbox();
    expect(item).toMatchObject({ state: 'conflict', theirs: { [note]: 'Theirs' } });
    const path = `/trackers/${list.tracker.slug}/rows/${row.id}`;
    expect((await read<{ row: TrackerRow }>(path)).row.values[note]).toBe('Theirs');

    await keepMine(item!.key);
    expect((markOnline(), await flushOutbox())).toBe(1);
    expect((await read<{ row: TrackerRow }>(path)).row.values[note]).toBe('Mine');
  });

  it('a new meeting sent twice is made once', async () => {
    const copy = await copyNow();
    await saveCopy(copy);
    const id = newId();
    const change: Change = {
      kind: 'meeting.create',
      id,
      category: 'others',
      values: { date: '2027-01-20', start_time: '09:00', topic: 'Only once' },
    };
    expect((await send(change)).status).toBe(201);
    await queueChange({ ...change, id: newId() }); // another one, made offline
    // The same one again: the device's copy is older and does not have it yet.
    await queueChange(change);
    expect((markOnline(), await flushOutbox())).toBe(2);
    const found = await read<{ total: number }>(`/meetings?q=${encodeURIComponent('Only once')}`);
    expect(found.total).toBe(2);
  });
});
