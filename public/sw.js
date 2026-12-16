// Keeps the app opening when the server can't be reached (§7.12, and DECISIONS: "Working offline").
//
// - Pages: from the server when it answers within a few seconds, otherwise a saved copy. One copy is kept per kind of
//   screen (/meetings/[id], /trackers/[slug]/[id], ...), because the screens read the id from the address bar
//   (components/route-screens.tsx), so a saved page opens any meeting or row. The data comes from the copy kept by the
//   app (lib/offline), not from these pages.
// - Built files (/_next/static) never change under the same name, so a saved copy is always right.
// - Data (/api) is never handled here: lib/api.ts decides between the server and the copy on the device.
const PAGES = 'mm-pages-v1';
const STATIC = 'mm-static-v1';
const SHELL = 'mm-shell-v2';
const KEEP = [PAGES, STATIC, SHELL];
const SHELL_FILES = ['/offline.html', '/icons/icon-192.png', '/icons/icon-512.png', '/icon.svg'];

/** How long a page waits for the server before the saved copy is shown (Render can take a minute to wake up). */
const PAGE_WAIT_MS = 4000;
/** After a failure, saved pages are shown at once for this long; the server is still asked in the background. */
const DOWN_FOR_MS = 30_000;
/** A saved page is fetched again by warm-up only when it is older than this. */
const WARM_AGE_MS = 6 * 60 * 60 * 1000;
const MAX_STATIC = 1500;

let downUntil = 0;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL)
      .then((c) => c.addAll(SHELL_FILES))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => !KEEP.includes(k)).map((k) => caches.delete(k))),
      )
      .then(() => self.clients.claim())
      // The whole app is saved in the background; a failure (offline) is tried again at the next warm-up.
      .then(() => {
        precacheAll().catch(() => undefined);
      }),
  );
});

/**
 * Saves every built file of the app (the list is made at build time: scripts/precache-list.mjs), so every screen
 * opens without the server, even ones never opened before. Only files not saved yet are fetched: a few MB once per
 * update. Files of older builds stay (pages saved before the update still use them) until the oldest are dropped
 * past MAX_STATIC files.
 */
async function precacheAll() {
  const res = await fetch('/precache.json', { cache: 'no-store' });
  if (!res.ok) return;
  const { files } = await res.json();
  if (!Array.isArray(files)) return;
  const cache = await caches.open(STATIC);
  const have = new Set((await cache.keys()).map((r) => new URL(r.url).pathname));
  for (const file of files) {
    if (typeof file !== 'string' || !file.startsWith('/_next/static/') || have.has(file)) continue;
    try {
      const r = await fetch(file);
      if (r.ok) await cache.put(file, r);
    } catch {
      return; // offline again: the next warm-up carries on
    }
  }
}

/** The saved-page key for an address: dynamic parts replaced by their placeholder, the query left out. */
function pageKey(pathname) {
  const p = pathname.replace(/\/+$/, '') || '/';
  const parts = p.split('/').filter(Boolean);
  if (parts[0] === 'meetings' && parts.length >= 2 && parts[1] !== 'new') {
    return ['/meetings/[id]', ...parts.slice(2)].join('/');
  }
  if (parts[0] === 'trackers' && parts.length >= 2 && parts[1] !== 'new') {
    if (parts.length === 2) return '/trackers/[slug]';
    return parts[2] === 'new' ? '/trackers/[slug]/new' : '/trackers/[slug]/[id]';
  }
  if (parts[0] === 'admin' && parts[1] === 'columns' && parts.length >= 3) {
    if (parts.length === 3) return '/admin/columns/[category]';
    return parts[3] === 'new' ? '/admin/columns/[category]/new' : '/admin/columns/[category]/[key]';
  }
  return p;
}

const keyRequest = (pathname) => new Request(new URL(pageKey(pathname), self.location.origin).href);

/** Only the app's own signed-in pages are saved: not redirects (to /login), errors, or a host's "waking up" page. */
function isAppPage(res) {
  return (
    res.ok &&
    res.status === 200 &&
    !res.redirected &&
    res.type === 'basic' &&
    (res.headers.get('content-type') || '').includes('text/html')
  );
}

/** A host's error or "waking up" page in front of the server (Render answers 503 in HTML while it starts). */
const notFromServer = (res) => res.status >= 500;

async function savePage(pathname, res) {
  const cache = await caches.open(PAGES);
  const headers = new Headers(res.headers);
  headers.set('x-mm-saved-at', String(Date.now()));
  const body = await res.blob();
  await cache.put(
    keyRequest(pathname),
    new Response(body, { status: res.status, statusText: res.statusText, headers }),
  );
}

async function savedPage(pathname) {
  const cache = await caches.open(PAGES);
  return cache.match(keyRequest(pathname));
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(() => resolve(null), ms));
}

async function page(event) {
  const req = event.request;
  const url = new URL(req.url);
  const fromNetwork = fetch(req).then((res) => {
    if (notFromServer(res)) {
      downUntil = Date.now() + DOWN_FOR_MS;
      throw new Error('server unavailable');
    }
    downUntil = 0;
    if (isAppPage(res)) event.waitUntil(savePage(url.pathname, res.clone()));
    return res;
  });
  // Keep the request alive after the saved page is shown: it wakes a sleeping server and refreshes the saved copy.
  event.waitUntil(fromNetwork.catch(() => undefined));

  const saved = await savedPage(url.pathname);
  if (!saved) {
    try {
      return await fromNetwork;
    } catch {
      return (await caches.match('/offline.html')) || Response.error();
    }
  }
  if (Date.now() < downUntil) return saved;
  const first = await Promise.race([fromNetwork.catch(() => 'failed'), wait(PAGE_WAIT_MS)]);
  if (first && first !== 'failed') return first;
  if (first === null) downUntil = Date.now() + DOWN_FOR_MS;
  return saved;
}

/**
 * A page change inside the app asks for the next screen's data in Next's own format. If the server doesn't answer
 * in time, the request fails and Next loads the whole page instead, which then comes from page() above.
 */
async function screenData(req) {
  if (Date.now() < downUntil) return Response.error();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PAGE_WAIT_MS);
  try {
    const res = await fetch(req, { signal: controller.signal });
    if (notFromServer(res)) {
      downUntil = Date.now() + DOWN_FOR_MS;
      return Response.error();
    }
    downUntil = 0;
    return res;
  } catch {
    downUntil = Date.now() + DOWN_FOR_MS;
    return Response.error();
  } finally {
    clearTimeout(timer);
  }
}

/** fetch() that gives up after `ms`: a waking server holds requests for up to a minute. */
async function fetchWithin(req, ms) {
  if (Date.now() < downUntil) throw new Error('server unavailable');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    const res = await fetch(req, { signal: controller.signal });
    if (notFromServer(res)) throw new Error('server unavailable');
    return res;
  } catch (err) {
    downUntil = Date.now() + DOWN_FOR_MS;
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function keep(cacheName, req, res) {
  const c = await caches.open(cacheName);
  await c.put(req, res);
  if (cacheName !== STATIC) return;
  const keys = await c.keys();
  // Old builds' files are dropped first (the oldest were saved first).
  for (const k of keys.slice(0, Math.max(0, keys.length - MAX_STATIC))) await c.delete(k);
}

/** Built files: the saved copy if there is one, else the server (within the time limit). */
async function builtFile(req) {
  const hit = await caches.match(req);
  if (hit) return hit;
  const res = await fetchWithin(req, PAGE_WAIT_MS * 3).catch(() => Response.error());
  if (res.ok) {
    const copy = res.clone();
    void keep(STATIC, req, copy);
  }
  return res;
}

/** Anything else the pages load (the app manifest, icons): the server when it answers in time, else the saved copy. */
async function otherFile(req) {
  try {
    const res = await fetchWithin(req, PAGE_WAIT_MS);
    if (res.ok && res.type === 'basic') void keep(SHELL, req, res.clone());
    return res;
  } catch {
    return (await caches.match(req)) || Response.error();
  }
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;

  if (req.mode === 'navigate') {
    event.respondWith(page(event));
    return;
  }
  if (req.headers.get('RSC') === '1') {
    event.respondWith(screenData(req));
    return;
  }
  if (url.pathname.startsWith('/_next/static/') || url.pathname.startsWith('/icons/')) {
    event.respondWith(builtFile(req));
    return;
  }
  event.respondWith(otherFile(req));
});

/**
 * Saves each kind of screen ahead of time, with the built files it needs, so screens he hasn't opened lately still
 * open offline. The app sends the addresses (lib/offline/pages.ts) after it has refreshed its data copy.
 */
async function warm(paths) {
  for (const path of paths) {
    try {
      const saved = await savedPage(path);
      const at = Number(saved?.headers.get('x-mm-saved-at') || 0);
      if (saved && Date.now() - at < WARM_AGE_MS) continue;
      const res = await fetch(path, { credentials: 'same-origin' });
      if (!isAppPage(res)) continue;
      const html = await res.clone().text();
      await savePage(path, res);
      const files = new Set();
      for (const m of html.matchAll(/(?:src|href)="(\/_next\/static\/[^"]+)"/g)) files.add(m[1]);
      for (const m of html.matchAll(/\\?"(\/_next\/static\/[^"\\]+\.(?:js|css))\\?"/g))
        files.add(m[1]);
      await Promise.all([...files].map((f) => builtFile(new Request(f)).catch(() => undefined)));
    } catch {
      // the next warm-up tries again
    }
  }
}

self.addEventListener('message', (event) => {
  const data = event.data || {};
  if (data.type === 'warm' && Array.isArray(data.paths)) {
    event.waitUntil(
      warm(data.paths.filter((p) => typeof p === 'string' && p.startsWith('/'))).then(() =>
        precacheAll().catch(() => undefined),
      ),
    );
  }
  if (data.type === 'forget') {
    event.waitUntil(caches.delete(PAGES));
  }
});
