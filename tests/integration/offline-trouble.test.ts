import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { api } from '../../lib/api';
import { dataTrouble, markOnline, setTrouble } from '../../lib/offline/connection';
import { saveCopy } from '../../lib/offline/copy';
import type { OfflineCopy } from '../../lib/offline/local';
import { currentOutbox, flushOutbox, forgetOutbox } from '../../lib/offline/outbox';
import type { TrackerRow } from '../../shared/trackerKpis';
import { startServer, withSession, type TestServer } from './helpers';

/**
 * 2026-12-14 to 16: the server was up, but Google had ended the owner's sign-in (and then the new sign-in lacked a
 * permission), so the server answered every request with "please sign in with Google again" or "couldn't reach
 * Google". The app showed nothing. Now those answers mean: show the copy on the device, and keep changes on it.
 */
let s: TestServer;
let cookie: string;
let googleAnswer: { status: number; code: string } | null = null;
const realFetch = globalThis.fetch;

beforeEach(async () => {
  s = await startServer({ seed: 'demo' });
  cookie = await s.signIn();
  googleAnswer = null;
  markOnline();
  setTrouble(null);
  // The app calls the API by path, as in the browser. While "Google is in trouble", every data request gets the
  // server's error answer; the health check and the session still work, as they did.
  globalThis.fetch = ((input: string | URL | Request, init: RequestInit = {}) => {
    if (typeof input !== 'string' || !input.startsWith('/')) return realFetch(input, init);
    if (googleAnswer && input.startsWith('/api/') && !input.startsWith('/api/health')) {
      return Promise.resolve(
        new Response(
          JSON.stringify({ error: { code: googleAnswer.code, message: 'Google says no.' } }),
          { status: googleAnswer.status, headers: { 'content-type': 'application/json' } },
        ),
      );
    }
    return realFetch(`${s.base}${input}`, {
      ...init,
      headers: { ...(init.headers as Record<string, string>), cookie },
    });
  }) as typeof fetch;
  await forgetOutbox();
  const res = await s.get('/api/offline/snapshot', withSession(cookie));
  await saveCopy((await res.json()) as OfflineCopy);
});
afterEach(async () => {
  globalThis.fetch = realFetch;
  setTrouble(null);
  await s?.close();
});

describe('when the server is up but Google is not', () => {
  for (const [what, answer, trouble] of [
    ['the owner must sign in to Google again', { status: 401, code: 'needs_sign_in' }, 'signin'],
    ['Google is not answering', { status: 503, code: 'google_unavailable' }, 'google'],
  ] as const) {
    it(`${what}: reads come from the copy and say why`, async () => {
      googleAnswer = answer;
      const meta = await api<{ trackers: unknown[] }>('/meta');
      expect(meta.trackers.length).toBeGreaterThan(0);
      expect(dataTrouble()).toBe(trouble);
    });
  }

  it('a change waits on the device, and is sent when Google answers again', async () => {
    googleAnswer = { status: 401, code: 'needs_sign_in' };
    const lists = await api<{ trackers: { tracker: { slug: string } }[] }>('/trackers/summary');
    const slug = lists.trackers[0]!.tracker.slug;
    const { rows } = await api<{ rows: TrackerRow[] }>(`/trackers/${slug}/rows`);
    const row = rows[0]!;
    const meta = await api<{
      trackerFields: { category_slug: string; key: string; type: string }[];
    }>('/meta');
    const note = meta.trackerFields.find(
      (f) => f.category_slug === slug && f.type === 'long_text',
    )!;

    await api(`/trackers/${slug}/rows/${row.id}`, {
      method: 'PATCH',
      body: { rev: row.rev, values: { [note.key]: 'Written while Google was away' } },
    });
    expect(currentOutbox()).toHaveLength(1);
    // Shown at once, from the copy.
    const shown = await api<{ row: TrackerRow }>(`/trackers/${slug}/rows/${row.id}`);
    expect(shown.row.values[note.key]).toBe('Written while Google was away');

    // A send while Google is still away keeps it waiting (it is not marked as failed).
    await flushOutbox();
    expect(currentOutbox()[0]?.state).toBe('waiting');

    // Google is back: the next read clears the trouble and sends what waited.
    googleAnswer = null;
    await api('/meta');
    expect(dataTrouble()).toBeNull();
    await flushOutbox();
    expect(currentOutbox()).toEqual([]);
    const now = await s.get(`/api/trackers/${slug}/rows/${row.id}`, withSession(cookie));
    expect(((await now.json()) as { row: TrackerRow }).row.values[note.key]).toBe(
      'Written while Google was away',
    );
  });

  it('a change the server keeps failing on is set aside after five tries, so it holds up nothing', async () => {
    googleAnswer = { status: 500, code: 'error' };
    const lists = await api<{ trackers: { tracker: { slug: string } }[] }>('/trackers/summary');
    expect(dataTrouble()).toBe('server');
    const slug = lists.trackers[0]!.tracker.slug;
    const { rows } = await api<{ rows: TrackerRow[] }>(`/trackers/${slug}/rows`);
    const row = rows[0]!;
    const meta = await api<{
      trackerFields: { category_slug: string; key: string; type: string }[];
    }>('/meta');
    const note = meta.trackerFields.find(
      (f) => f.category_slug === slug && f.type === 'long_text',
    )!;
    await api(`/trackers/${slug}/rows/${row.id}`, {
      method: 'PATCH',
      body: { rev: row.rev, values: { [note.key]: 'The server fails on this' } },
    });
    for (let i = 0; i < 4; i += 1) {
      await flushOutbox();
      expect(currentOutbox()[0]?.state).toBe('waiting');
    }
    await flushOutbox();
    expect(currentOutbox()[0]).toMatchObject({ state: 'failed', tries: 5 });
  });

  it('a request that is simply wrong is still an error, not hidden behind the copy', async () => {
    await expect(api('/meetings/01ARZ3NDEKTSV4RRFFQ69G5FAV/history')).rejects.toMatchObject({
      status: 404,
    });
    expect(dataTrouble()).toBeNull();
  });
});
