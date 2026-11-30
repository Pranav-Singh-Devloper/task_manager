import { afterEach, describe, expect, it } from 'vitest';
import { answerLocally, NotKeptOffline, type OfflineCopy } from '../../lib/offline/local';
import { startServer, withSession, type TestServer } from './helpers';

let s: TestServer;
afterEach(() => s?.close());

/**
 * The app answers its own requests from the copy on the device when the server can't be reached. Every screen must
 * then look exactly as it would online, so each answer is checked against the server's own answer.
 */
async function boot() {
  s = await startServer({ seed: 'demo' });
  const cookie = await s.signIn();
  const read = async (path: string) => {
    const res = await s.get(`/api${path}`, withSession(cookie));
    expect(res.status, path).toBe(200);
    return res.json();
  };
  const copy = (await read('/offline/snapshot')) as OfflineCopy;
  return { read, copy };
}

describe('the copy kept on the device', () => {
  it('holds everything the screens read, and no deleted rows', async () => {
    const { copy } = await boot();
    expect(copy.spreadsheetId).toBeTruthy();
    expect(new Date(copy.at).getTime()).toBeGreaterThan(0);
    expect(copy.meetings.length).toBeGreaterThan(5);
    expect(copy.meetings.every((m) => !m.deleted_at)).toBe(true);
    expect(copy.trackers.map((t) => t.tracker.slug)).toEqual(
      copy.meta.trackers.map((t) => t.slug),
    );
    expect(copy.trackers.flatMap((t) => t.rows).every((r) => !r.deleted_at)).toBe(true);
  });

  it('answers every read the same way the server does', async () => {
    const { read, copy } = await boot();
    const meeting = copy.meetings.find((m) => m.previous_id) ?? copy.meetings[0]!;
    const list = copy.trackers.find((t) => t.rows.length > 0)!;
    const filters = encodeURIComponent(
      JSON.stringify([{ field: 'meeting_status', op: 'is', value: 'Scheduled' }]),
    );
    const paths = [
      '/meta',
      '/settings',
      '/meetings/summary',
      '/meetings',
      '/meetings?scope=upcoming',
      '/meetings?scope=past&limit=3',
      '/meetings?scope=past&limit=3&cursor=3',
      '/meetings?scope=all&sort=title&dir=desc',
      '/meetings?q=review',
      '/meetings?awaiting=1',
      '/meetings?incomplete=1',
      `/meetings?filters=${filters}`,
      `/meetings?category=${meeting.category_slug}&from=2020-01-01&to=2030-12-31`,
      `/meetings/${meeting.id}`,
      '/trackers/summary',
      `/trackers/${list.tracker.slug}/rows`,
      `/trackers/${list.tracker.slug}/rows/${list.rows[0]!.id}`,
    ];
    for (const path of paths) {
      // Both are read in the same minute, so "upcoming" and "today" agree.
      expect(answerLocally(copy, path), path).toEqual(await read(path));
    }
  });

  it('says plainly what it does not keep', async () => {
    const { copy } = await boot();
    const list = copy.trackers[0]!.tracker.slug;
    for (const path of [
      '/admin/health',
      '/admin/trash',
      `/meetings/${copy.meetings[0]!.id}/history`,
      `/trackers/${list}/rows?deleted=1`,
      '/meetings/01ARZ3NDEKTSV4RRFFQ69G5FAV',
      '/meetings?scope=sideways',
    ]) {
      expect(() => answerLocally(copy, path), path).toThrow(NotKeptOffline);
    }
  });
});
