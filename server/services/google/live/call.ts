import { withBackoff } from '../../../lib/backoff';
import { GoogleApiError } from '../errors';

/** What every live adapter needs: a way to get the owner's authorised client, and a hook for a dead token. */
export interface LiveContext {
  authClient: () => Promise<import('google-auth-library').OAuth2Client>;
  onInvalidGrant: () => Promise<void>;
}

const NETWORK_CODES = [
  'ECONNRESET',
  'ETIMEDOUT',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ECONNREFUSED',
  'EPIPE',
  'ECONNABORTED',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_SOCKET',
  // A request that ran past its time limit (gaxios sets these from AbortSignal.timeout).
  'TimeoutError',
  'AbortError',
];

/**
 * How long one Google request may take before it is given up as a network failure. Without a limit a request that
 * Google never answers holds the page open forever. Uploads get longer (Drive sets its own).
 */
export const REQUEST_TIMEOUT_MS = 45_000;
export const UPLOAD_TIMEOUT_MS = 10 * 60_000;

interface GaxiosLike {
  code?: string | number;
  message?: string;
  status?: number;
  response?: { status?: number; data?: unknown };
  errors?: { reason?: string }[];
}

/** Turns whatever the Google client threw into a GoogleApiError so callers only branch on status and reason. */
export function toGoogleError(err: unknown): GoogleApiError {
  if (err instanceof GoogleApiError) return err;
  const e = (err ?? {}) as GaxiosLike;
  const data = (e.response?.data ?? {}) as { error?: unknown; error_description?: string };
  const message = e.message ?? 'Google request failed';

  if (typeof e.code === 'string' && NETWORK_CODES.includes(e.code)) {
    return new GoogleApiError(0, message, 'network');
  }
  if (/fetch failed|network|socket hang up|timed out|due to timeout/i.test(message) && !e.response) {
    return new GoogleApiError(0, message, 'network');
  }

  const oauthError = typeof data.error === 'string' ? data.error : undefined;
  if (oauthError === 'invalid_grant' || /invalid_grant/.test(message)) {
    return new GoogleApiError(401, data.error_description ?? message, 'invalid_grant');
  }

  const status = e.response?.status ?? e.status ?? (typeof e.code === 'number' ? e.code : 500);
  // The token works but lacks a permission (a box left unticked on Google's consent screen): only a new sign-in
  // with every box ticked fixes it, so it is handled like an expired sign-in.
  if (
    status === 403 &&
    (/insufficient authentication scopes/i.test(message) ||
      /ACCESS_TOKEN_SCOPE_INSUFFICIENT/.test(JSON.stringify(data)))
  ) {
    return new GoogleApiError(401, message, 'insufficient_scopes');
  }
  const nested = (data.error as { errors?: { reason?: string }[] } | undefined)?.errors?.[0]
    ?.reason;
  const reason = oauthError ?? e.errors?.[0]?.reason ?? nested ?? 'unknown';
  return new GoogleApiError(status, message, reason);
}

export interface RunOptions {
  /**
   * The call only reads, so trying it again after a network failure cannot change anything twice. Writes are not
   * retried after a network failure: Google may have done them already (an append would be doubled).
   */
  read?: boolean;
}

/** Network failures a read is retried after, at most. Each can take up to REQUEST_TIMEOUT_MS. */
const NETWORK_RETRIES = 2;

/** Runs a Google call with retry on 429 / 5xx and normalised errors. A dead refresh token is reported once. */
export async function run<T>(
  ctx: LiveContext,
  fn: () => Promise<T>,
  options: RunOptions = {},
): Promise<T> {
  let networkRetries = 0;
  try {
    return await withBackoff(
      async () => {
        try {
          return await fn();
        } catch (err) {
          throw toGoogleError(err);
        }
      },
      (err) =>
        err instanceof GoogleApiError &&
        (err.retryable ||
          (options.read === true &&
            err.reason === 'network' &&
            networkRetries++ < NETWORK_RETRIES)),
    );
  } catch (err) {
    const normalised = toGoogleError(err);
    if (normalised.reason === 'invalid_grant' || normalised.reason === 'insufficient_scopes')
      await ctx.onInvalidGrant();
    throw normalised;
  }
}
