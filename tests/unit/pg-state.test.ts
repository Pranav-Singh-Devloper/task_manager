import { describe, expect, it } from 'vitest';
import { connectionFailed, PostgresStateStore } from '../../server/services/pgState';

/** A stand-in for the database: one table of rows by key, and a count of the queries that reached it. */
function fakeDb() {
  const rows = new Map<string, unknown>();
  let queries = 0;
  const db = {
    get queries() {
      return queries;
    },
    rows,
    query: async (sql: string, params: unknown[] = []) => {
      queries += 1;
      if (sql.startsWith('CREATE')) return { rows: [] };
      if (sql.startsWith('SELECT')) {
        const v = rows.get('state');
        return { rows: v ? [{ value: v }] : [] };
      }
      if (sql.startsWith('INSERT')) {
        rows.set('state', JSON.parse(String(params[0])));
        return { rows: [] };
      }
      if (sql.startsWith('UPDATE')) {
        rows.set(String(params[0]), rows.get('state'));
        rows.delete('state');
        return { rows: [] };
      }
      throw new Error(`unexpected ${sql}`);
    },
  };
  return db;
}

describe('state kept in Postgres', () => {
  it('starts empty, keeps what is written, and reads from memory after the first time', async () => {
    const db = fakeDb();
    const store = new PostgresStateStore(db as never, 'owner@example.com');
    expect(await store.read()).toBeNull();
    await store.write({ ownerEmail: 'owner@example.com', activeSpreadsheetId: 'abc', jobs: {} });
    const before = db.queries;
    expect(await store.read()).toMatchObject({ activeSpreadsheetId: 'abc' });
    expect(db.queries).toBe(before);

    // A restarted server reads it back.
    const again = new PostgresStateStore(db as never, 'owner@example.com');
    expect(await again.read()).toMatchObject({ activeSpreadsheetId: 'abc' });
  });

  it('does not write when only the jobs’ last-run notes changed, so the database can sleep', async () => {
    const db = fakeDb();
    const store = new PostgresStateStore(db as never);
    await store.write({ ownerEmail: 'o@example.com', jobs: {} });
    const before = db.queries;
    await store.write({
      ownerEmail: 'o@example.com',
      jobs: { 'calendar-retry': { lastRunAt: '2026-11-30T10:00:00.000Z', ok: true } },
    });
    expect(db.queries).toBe(before);
    expect((await store.read())?.jobs['calendar-retry']?.ok).toBe(true);
    await store.write({ ownerEmail: 'o@example.com', activeSpreadsheetId: 'new', jobs: {} });
    expect(db.queries).toBe(before + 1);
  });

  it('keeps a different owner’s row aside and starts again', async () => {
    const db = fakeDb();
    db.rows.set('state', { ownerEmail: 'old@example.com', activeSpreadsheetId: 'old', jobs: {} });
    const store = new PostgresStateStore(db as never, 'new@example.com');
    expect(await store.read()).toBeNull();
    expect([...db.rows.keys()].some((k) => k.startsWith('previous-owner-'))).toBe(true);
  });

  it('tries again when the connection fails (the database waking), but not when the query is wrong', async () => {
    const db = fakeDb();
    let drops = 2;
    const flaky = {
      query: async (sql: string, params?: unknown[]) => {
        if (drops > 0) {
          drops -= 1;
          throw Object.assign(new Error('Connection terminated unexpectedly'), {});
        }
        return db.query(sql, params);
      },
    };
    const store = new PostgresStateStore(flaky as never, 'owner@example.com');
    store.retryDelayMs = 0;
    expect(await store.read()).toBeNull();

    const broken = {
      query: async () => {
        throw Object.assign(new Error('relation does not exist'), { code: '42P01' });
      },
    };
    let calls = 0;
    const counted = { query: async () => (calls++, broken.query()) };
    const bad = new PostgresStateStore(counted as never);
    bad.retryDelayMs = 0;
    await expect(bad.read()).rejects.toThrow('relation does not exist');
    expect(calls).toBe(1);
  });

  it('knows a connection failure from a query error', () => {
    expect(connectionFailed(Object.assign(new Error('x'), { code: 'ECONNRESET' }))).toBe(true);
    expect(connectionFailed(Object.assign(new Error('x'), { code: '57P01' }))).toBe(true);
    expect(connectionFailed(Object.assign(new Error('x'), { code: '08006' }))).toBe(true);
    expect(connectionFailed(new Error('timeout exceeded when trying to connect'))).toBe(true);
    expect(connectionFailed(Object.assign(new Error('x'), { code: '23505' }))).toBe(false);
  });
});
