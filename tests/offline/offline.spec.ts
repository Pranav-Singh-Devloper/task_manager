import { expect, test, type Page } from '@playwright/test';
import { startHarness, type Harness } from './harness';

interface Copy {
  at: string;
  meetings: { id: string; title: string; values: Record<string, unknown> }[];
  trackers: {
    tracker: {
      slug: string;
      name: string;
      settings: { roles: { title_key: string; short_key: string } };
    };
    rows: { id: string; values: Record<string, unknown> }[];
  }[];
}

let h: Harness;
test.beforeEach(async () => {
  h = await startHarness();
});
test.afterEach(async () => {
  await h.close();
});

/** Signs in, opens the app once, and waits until the data copy and the saved pages are on the device. */
async function prepare(page: Page): Promise<Copy> {
  await page.goto(`${h.base}/api/auth/google`);
  await page.waitForURL(`${h.base}/`);
  // The worker takes over this page once it is installed; warm-up runs when the copy is refreshed with it in charge.
  await page.waitForFunction(() => Boolean(navigator.serviceWorker?.controller), null, {
    timeout: 30_000,
  });
  await page.reload();
  await expect
    .poll(
      () =>
        page.evaluate(async () => {
          const pages = await caches.open('mm-pages-v1');
          return (await pages.keys()).map((r) => new URL(r.url).pathname).sort();
        }),
      { timeout: 60_000 },
    )
    .toEqual(
      expect.arrayContaining([
        '/',
        '/meetings',
        '/meetings/[id]',
        '/meetings/[id]/edit',
        '/trackers/[slug]',
        '/trackers/[slug]/[id]',
        '/trackers/[slug]/new',
      ]),
    );
  const res = await page.request.get(`${h.base}/api/offline/snapshot`);
  return (await res.json()) as Copy;
}

const banner = (page: Page) => page.getByText("Working offline: the server can't be reached");

test('with the server down, every screen opens from the saved copy, even ones never opened', async ({
  page,
}) => {
  const copy = await prepare(page);
  h.setMode('down');

  // A list never opened before.
  const list = copy.trackers.find((t) => t.rows.length > 1)!;
  await page.goto(`${h.base}/trackers/${list.tracker.slug}`);
  await expect(banner(page)).toBeVisible();
  await expect(page.getByRole('heading', { name: list.tracker.name, level: 1 })).toBeVisible();

  // A row never opened before: the saved page is for another row, but the row shown is the one asked for.
  const row = list.rows[list.rows.length - 1]!;
  const { roles } = list.tracker.settings;
  const name = String(row.values[roles.short_key] || row.values[roles.title_key]);
  await page.goto(`${h.base}/trackers/${list.tracker.slug}/${row.id}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(name);

  // A meeting.
  const meeting = copy.meetings[copy.meetings.length - 1]!;
  await page.goto(`${h.base}/meetings/${meeting.id}`);
  await expect(page.getByRole('heading', { name: meeting.title, level: 1 })).toBeVisible();
  await expect(banner(page)).toBeVisible();

  // Moving around inside the app works too.
  await page.goto(`${h.base}/`);
  await page.getByRole('navigation').getByRole('link', { name: list.tracker.name }).first().click();
  await expect(page).toHaveURL(new RegExp(`/trackers/${list.tracker.slug}`));
  await expect(page.getByRole('heading', { name: list.tracker.name, level: 1 })).toBeVisible();

  // The server is back: one click on Check again and the banner goes.
  h.setMode('up');
  await page.getByRole('button', { name: 'Check again' }).click();
  await expect(banner(page)).toBeHidden();
});

test('while Render wakes the server, the app opens from the saved copy within seconds', async ({
  page,
}) => {
  const copy = await prepare(page);
  h.setMode('waking');
  const started = Date.now();
  await page.goto(`${h.base}/`);
  await expect(banner(page)).toBeVisible();
  expect(Date.now() - started).toBeLessThan(15_000);
  await expect(page.getByText('Render - Application loading')).toHaveCount(0);

  const meeting = copy.meetings[0]!;
  await page.goto(`${h.base}/meetings/${meeting.id}`);
  await expect(page.getByRole('heading', { name: meeting.title, level: 1 })).toBeVisible();

  // Awake: the app notices by itself and shows the server's data again.
  h.setMode('up');
  await expect(banner(page)).toBeHidden({ timeout: 30_000 });
});

test('signing out leaves nothing of the account on the computer', async ({ page }) => {
  await prepare(page);
  await page.getByRole('button', { name: 'Sign out' }).first().click();
  await page.waitForURL(/\/login/);
  const left = await page.evaluate(async () => {
    const names = await caches.keys();
    let pages = 0;
    for (const n of names) pages += (await (await caches.open(n)).keys()).length;
    const copy = await new Promise<unknown>((resolve) => {
      const req = indexedDB.open('personal-manager', 1);
      req.onsuccess = () => {
        const tx = req.result.transaction('kv', 'readonly').objectStore('kv').get('offline-copy');
        tx.onsuccess = () => resolve(tx.result ?? null);
        tx.onerror = () => resolve(null);
      };
      req.onerror = () => resolve(null);
    });
    return { names, pages, copy };
  });
  expect(left.copy).toBeNull();
  // The worker may put its icons back; no page or data of the account is left.
  expect(left.names).not.toContain('mm-pages-v1');
});
