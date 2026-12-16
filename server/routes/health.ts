import { Router } from 'express';
import type { Env } from '../env';
import { NotSetUpError } from '../lib/errors';
import type { DataLayer } from '../services/data';
import { isGoogleApiError } from '../services/google/errors';
import type { GoogleServices } from '../services/google/types';

export const APP_VERSION = '1.0.0';

/** The commit this server was built from (set when the image is built), so a deploy can be seen to have gone live. */
export const APP_BUILD = process.env.APP_BUILD || 'dev';

/** How long a deep check's answer is reused, so it never costs Google more than a few reads an hour. */
const DEEP_CHECK_MS = 10 * 60_000;

export type GoogleAccess = 'ok' | 'mock' | 'needs_sign_in' | 'not_set_up' | 'error';

/**
 * Can the server really read the owner's Sheet right now? Reads the whole Sheet afresh, as a page would (two reads),
 * so a Sheet the app can no longer understand is found too, not only a lost sign-in. The plain
 * health check only looks at the server itself, and said "connected" all through 2026-12-14 to 16 while Google had
 * signed the app out.
 */
export async function checkGoogle(
  google: GoogleServices,
  data: DataLayer,
): Promise<{ google: GoogleAccess; reason?: string }> {
  const state = await google.state.read().catch(() => null);
  if (google.mode === 'live' && (!state?.refreshTokenEnc || state.tokenInvalid))
    return { google: 'needs_sign_in' };
  try {
    const { store } = await data.use();
    await store.refresh();
    return { google: google.mode === 'mock' ? 'mock' : 'ok' };
  } catch (err) {
    if (err instanceof NotSetUpError) return { google: 'not_set_up' };
    if (
      isGoogleApiError(err) &&
      ['invalid_grant', 'insufficient_scopes', 'needs_sign_in'].includes(err.reason)
    )
      return { google: 'needs_sign_in', reason: err.reason };
    return {
      google: 'error',
      reason: isGoogleApiError(err) ? `${err.status} ${err.reason}` : 'server error',
    };
  }
}

export function healthRouter(env: Env, google: GoogleServices, data?: DataLayer): Router {
  const router = Router();

  router.get('/health', async (_req, res) => {
    const state = await google.state.read().catch(() => null);
    const googleStatus =
      env.googleMode === 'mock' ? 'mock' : state?.refreshTokenEnc ? 'connected' : 'needs_sign_in';
    res.status(200).json({
      ok: true,
      version: APP_VERSION,
      build: APP_BUILD,
      mode: env.googleMode,
      stateFile: state ? 'ok' : 'missing',
      google: googleStatus,
    });
  });

  /**
   * The check a watcher outside the app calls (.github/workflows/watch.yml): 200 only when the owner's Sheet can
   * really be read, 503 with the reason otherwise, so a broken sign-in is noticed within hours, not by the owner.
   * Says nothing but the state.
   */
  let last: { at: number; result: Awaited<ReturnType<typeof checkGoogle>> } | null = null;
  router.get('/health/deep', async (_req, res) => {
    if (!data) return res.status(404).end();
    // A good answer is reused for ten minutes; a bad one for one, so a fix shows at once.
    const good = last && (last.result.google === 'ok' || last.result.google === 'mock');
    if (!last || Date.now() - last.at > (good ? DEEP_CHECK_MS : 60_000)) {
      last = { at: Date.now(), result: await checkGoogle(google, data) };
    }
    const ok = last.result.google === 'ok' || last.result.google === 'mock';
    res.set('Cache-Control', 'no-store');
    res.status(ok ? 200 : 503).json({
      ok,
      version: APP_VERSION,
      build: APP_BUILD,
      checkedAt: new Date(last.at).toISOString(),
      ...last.result,
    });
  });

  return router;
}
