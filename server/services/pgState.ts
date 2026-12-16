import pg from 'pg';
import type { AppState, StateStore } from './google/types';

/**
 * The same state as state.json (the encrypted owner token and the ids the server needs before it can talk to
 * Google), kept in one row of a Postgres table. Used where the server's disk is wiped on every restart, as on
 * Render's free plan. Set DATABASE_URL to use it.
 *
 * Only this server writes the row, so it is read once and then served from memory. The background jobs' last-run
 * notes change every few minutes and only feed System health, so they are kept in memory and not written: the
 * database can then go to sleep between real changes (sign-in, a new token, a new spreadsheet).
 */
export class PostgresStateStore implements StateStore {
  private readonly pool: Pick<pg.Pool, 'query'>;
  private ready: Promise<void> | null = null;
  private cache: AppState | null | undefined = undefined;
  private saved = '';

  /** `db` is a connection string, or anything that runs queries the same way (tests). */
  constructor(
    db: string | Pick<pg.Pool, 'query'>,
    private readonly ownerEmail?: string,
  ) {
    if (typeof db === 'string') {
      const pool = new pg.Pool({
        connectionString: db,
        max: 2,
        idleTimeoutMillis: 10_000,
        // A database that never answers must not hold sign-in or the first page forever.
        connectionTimeoutMillis: 15_000,
        query_timeout: 20_000,
      });
      // A dropped idle connection (the database went to sleep) must not crash the server.
      pool.on('error', () => undefined);
      this.pool = pool;
    } else this.pool = db;
  }

  /**
   * Runs one query, trying again twice if the connection failed (the database was waking from sleep, or dropped the
   * connection). An error in the query itself is not retried.
   */
  private async query<R extends pg.QueryResultRow>(
    text: string,
    values?: unknown[],
  ): Promise<pg.QueryResult<R>> {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await this.pool.query<R>(text, values);
      } catch (err) {
        if (attempt >= 2 || !connectionFailed(err)) throw err;
        await new Promise((resolve) => setTimeout(resolve, this.retryDelayMs * (attempt + 1)));
      }
    }
  }

  /** Waited before the first retry; doubled before the second. Tests set it to 0. */
  retryDelayMs = 1_000;

  private setup(): Promise<void> {
    this.ready ??= this
      .query(
        `CREATE TABLE IF NOT EXISTS app_state (
           key text PRIMARY KEY,
           value jsonb NOT NULL,
           updated_at timestamptz NOT NULL DEFAULT now()
         )`,
      )
      .then(() => undefined)
      .catch((err: unknown) => {
        this.ready = null;
        throw err;
      });
    return this.ready;
  }

  async read(): Promise<AppState | null> {
    if (this.cache !== undefined) return this.cache && { ...this.cache };
    await this.setup();
    const res = await this.query<{ value: Partial<AppState> }>(
      `SELECT value FROM app_state WHERE key = 'state'`,
    );
    const state = res.rows[0]?.value;
    if (!state || typeof state !== 'object' || Array.isArray(state)) {
      this.cache = null;
      return null;
    }
    // The same rule as the state file: a row for a different owner is kept aside and the app starts again.
    const owner = this.ownerEmail?.toLowerCase();
    if (owner && typeof state.ownerEmail === 'string' && state.ownerEmail.toLowerCase() !== owner) {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      await this.query(`UPDATE app_state SET key = $1 WHERE key = 'state'`, [
        `previous-owner-${stamp}`,
      ]);
      this.cache = null;
      return null;
    }
    const full: AppState = {
      ...state,
      jobs: state.jobs && typeof state.jobs === 'object' ? state.jobs : {},
    };
    this.cache = full;
    this.saved = durable(full);
    return { ...full };
  }

  async write(state: AppState): Promise<void> {
    const next = durable(state);
    if (next !== this.saved) {
      await this.setup();
      await this.query(
        `INSERT INTO app_state (key, value, updated_at) VALUES ('state', $1, now())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
        [next],
      );
      this.saved = next;
    }
    this.cache = { ...state };
  }
}

/**
 * The connection failed rather than the query: no SQL state, or one in class 08 (connection exception), 57P
 * (the server shutting down, as when the database goes to sleep) or 53 (out of resources).
 */
export function connectionFailed(err: unknown): boolean {
  const code = (err as { code?: unknown } | null)?.code;
  if (typeof code !== 'string' || !/^[0-9A-Z]{5}$/.test(code)) return true;
  return code.startsWith('08') || code.startsWith('57P') || code.startsWith('53');
}

/** Everything but the jobs' last-run notes, as stored. */
function durable(state: AppState): string {
  return JSON.stringify({ ...state, jobs: {} });
}
