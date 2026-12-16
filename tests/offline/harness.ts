import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';

/**
 * How the server looks to the browser:
 * - up: answers normally;
 * - down: every connection is cut (the VM is off, or the internet is gone);
 * - waking: Render's free plan starting up: pages get its "Application loading" page (503, HTML), everything else
 *   waits with no answer.
 * - signin / google: the server is up, but Google refuses: every data request gets "please sign in with Google
 *   again" (401) or "couldn't reach Google" (503), as on 2026-12-14 to 16. Pages, the health check and the session
 *   still work.
 * - broken: the same, but the server itself fails (500), as when its own database is down.
 */
export type Mode = 'up' | 'down' | 'waking' | 'signin' | 'google' | 'broken';

export interface Harness {
  base: string;
  /** The app itself, past the proxy: for changes made "elsewhere" while the browser is offline. */
  appBase: string;
  setMode: (mode: Mode) => void;
  close: () => Promise<void>;
}

const free = (): Promise<number> =>
  new Promise((resolve) => {
    const s = http.createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address() as AddressInfo;
      s.close(() => resolve(port));
    });
  });

export async function startHarness(): Promise<Harness> {
  const appPort = await free();
  const proxy = http.createServer();
  proxy.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => proxy.once('listening', resolve));
  const base = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`;

  const dataDir = mkdtempSync(path.join(tmpdir(), 'mm-offline-'));
  const app: ChildProcess = spawn(process.execPath, ['dist/server/index.js'], {
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(appPort),
      APP_URL: base,
      GOOGLE_MODE: 'mock',
      DATA_DIR: dataDir,
      // Test values only, so a local .env is never used.
      SESSION_SECRET: randomBytes(32).toString('hex'),
      OWNER_EMAIL: 'owner@example.com',
      ALLOWED_EMAILS: 'owner@example.com',
      TOKEN_ENCRYPTION_KEY: '',
      GOOGLE_REDIRECT_URI: '',
      MOCK_FAIL: '',
      DATABASE_URL: '',
    },
    stdio: 'ignore',
  });
  for (let i = 0; i < 60; i += 1) {
    const ok = await fetch(`http://127.0.0.1:${appPort}/api/health`)
      .then((r) => r.ok)
      .catch(() => false);
    if (ok) break;
    await new Promise((r) => setTimeout(r, 500));
  }

  let mode: Mode = 'up';
  const held = new Set<http.ServerResponse>();
  const sockets = new Set<Socket>();
  proxy.on('connection', (s) => {
    sockets.add(s);
    s.on('close', () => sockets.delete(s));
    if (mode === 'down') s.destroy();
  });
  proxy.on('request', (req, res) => {
    if (mode === 'down') return req.socket.destroy();
    const url = req.url ?? '';
    if (
      (mode === 'signin' || mode === 'google' || mode === 'broken') &&
      url.startsWith('/api/') &&
      !url.startsWith('/api/health') &&
      !url.startsWith('/api/auth/')
    ) {
      res.writeHead(mode === 'signin' ? 401 : mode === 'broken' ? 500 : 503, {
        'content-type': 'application/json',
      });
      return res.end(
        JSON.stringify({
          error:
            mode === 'signin'
              ? { code: 'needs_sign_in', message: 'Please sign in with Google again.' }
              : mode === 'broken'
                ? { code: 'error', message: 'Something went wrong on our side.' }
                : { code: 'google_unavailable', message: "We couldn't reach Google right now." },
        }),
      );
    }
    if (mode === 'waking') {
      if ((req.headers.accept ?? '').includes('text/html')) {
        res.writeHead(503, {
          'content-type': 'text/html; charset=utf-8',
          'retry-after': '5',
          'x-render-routing': 'hibernate-pending-wake',
        });
        return res.end('<title>Render - Application loading</title>');
      }
      held.add(res);
      return;
    }
    const up = http.request(
      { host: '127.0.0.1', port: appPort, path: req.url, method: req.method, headers: req.headers },
      (r) => {
        res.writeHead(r.statusCode ?? 502, r.headers);
        r.pipe(res);
      },
    );
    up.on('error', () => res.destroy());
    req.pipe(up);
  });

  return {
    base,
    appBase: `http://127.0.0.1:${appPort}`,
    setMode(next) {
      mode = next;
      if (next !== 'waking') {
        for (const r of held) r.destroy();
        held.clear();
      }
      // Kept-alive connections would otherwise still reach the app.
      if (next === 'down') for (const s of sockets) s.destroy();
    },
    async close() {
      for (const r of held) r.destroy();
      for (const s of sockets) s.destroy();
      await new Promise<void>((resolve) => proxy.close(() => resolve()));
      app.kill();
      rmSync(dataDir, { recursive: true, force: true });
    },
  };
}
