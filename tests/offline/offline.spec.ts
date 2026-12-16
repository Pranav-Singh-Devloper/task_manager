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
    rows: { id: string; rev: number; values: Record<string, unknown> }[];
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

/** A long text column of the list, shown on its form: changed in the tests below. */
async function noteField(page: Page, slug: string) {
  const meta = (await (await page.request.get(`${h.base}/api/meta`)).json()) as {
    trackerFields: {
      category_slug: string;
      key: string;
      label: string;
      type: string;
      show_in_form: boolean;
    }[];
  };
  return meta.trackerFields.find(
    (f) => f.category_slug === slug && f.type === 'long_text' && f.show_in_form,
  )!;
}

test('a change made with the server down is kept, shown, and sent when it is back', async ({
  page,
}) => {
  const copy = await prepare(page);
  const list = copy.trackers.find((t) => t.rows.length > 1)!;
  const row = list.rows[0]!;
  const note = await noteField(page, list.tracker.slug);
  const text = `Discussed offline ${Date.now()}`;

  h.setMode('down');
  await page.goto(`${h.base}/trackers/${list.tracker.slug}/${row.id}`);
  await expect(banner(page)).toBeVisible();
  await page.getByLabel(note.label).fill(text);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/trackers/${list.tracker.slug}$`));
  await expect(page.getByText(/1 change is saved on this computer/)).toBeVisible();

  // Still there after closing and opening the app, with the server still down.
  await page.goto(`${h.base}/trackers/${list.tracker.slug}/${row.id}`);
  await expect(page.getByLabel(note.label)).toHaveValue(text);
  await expect(page.getByText(/1 change is saved on this computer/)).toBeVisible();

  h.setMode('up');
  await page.getByRole('button', { name: 'Check again' }).click();
  await expect(page.getByText(/saved on this computer|being sent/)).toHaveCount(0, {
    timeout: 30_000,
  });
  const res = await page.request.get(`${h.base}/api/trackers/${list.tracker.slug}/rows/${row.id}`);
  expect(
    ((await res.json()) as { row: { values: Record<string, unknown> } }).row.values[note.key],
  ).toBe(text);
});

test('a row changed elsewhere meanwhile is not overwritten without asking', async ({ page }) => {
  const copy = await prepare(page);
  const list = copy.trackers.find((t) => t.rows.length > 1)!;
  const row = list.rows[1]!;
  const note = await noteField(page, list.tracker.slug);
  const cookies = await page.context().cookies();
  const cookie = cookies.map((c) => `${c.name}=${c.value}`).join('; ');

  h.setMode('down');
  await page.goto(`${h.base}/trackers/${list.tracker.slug}/${row.id}`);
  await page.getByLabel(note.label).fill('Mine');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/trackers/${list.tracker.slug}$`));
  await expect(page.getByText(/1 change is saved on this computer/)).toBeVisible();

  // Meanwhile the same row is changed in the Sheet (here: straight on the server).
  const elsewhere = await fetch(`${h.appBase}/api/trackers/${list.tracker.slug}/rows/${row.id}`, {
    method: 'PATCH',
    headers: { cookie, 'x-requested-with': 'mm', 'content-type': 'application/json' },
    body: JSON.stringify({ rev: row.rev, values: { [note.key]: 'Theirs' } }),
  });
  expect(elsewhere.status).toBe(200);

  h.setMode('up');
  await page.getByRole('button', { name: 'Check again' }).click();
  const stuck = page.getByRole('region', { name: 'A change that was not sent' });
  await expect(stuck).toContainText('also changed in your Google Sheet', { timeout: 30_000 });
  await expect(stuck).toContainText('Yours: Mine');
  await expect(stuck).toContainText('In the Sheet: Theirs');

  await stuck.getByRole('button', { name: 'Keep mine' }).click();
  await expect(stuck).toHaveCount(0, { timeout: 30_000 });
  await expect(page.getByText(/saved on this computer|being sent/)).toHaveCount(0, {
    timeout: 30_000,
  });
  const res = await page.request.get(`${h.base}/api/trackers/${list.tracker.slug}/rows/${row.id}`);
  expect(
    ((await res.json()) as { row: { values: Record<string, unknown> } }).row.values[note.key],
  ).toBe('Mine');
});

for (const [mode, title] of [
  ['signin', 'Google has signed the app out'],
  ['google', "Google isn't answering right now"],
] as const) {
  test(`when the server is up but ${mode === 'signin' ? 'Google signed the app out' : 'Google is down'}, the copy is shown and changes wait`, async ({
    page,
  }) => {
    const copy = await prepare(page);
    const list = copy.trackers.find((t) => t.rows.length > 1)!;
    const row = list.rows[0]!;
    const note = await noteField(page, list.tracker.slug);
    const text = `While Google was away ${Date.now()}`;

    h.setMode(mode);
    await page.goto(`${h.base}/`);
    await expect(page.getByText(title)).toBeVisible();
    // The home page has its lists and numbers, from the copy.
    await expect(page.getByRole('link', { name: list.tracker.name }).first()).toBeVisible();

    await page.goto(`${h.base}/trackers/${list.tracker.slug}/${row.id}`);
    await page.getByLabel(note.label).fill(text);
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/trackers/${list.tracker.slug}$`));
    await expect(page.getByText(/1 change is saved on this computer/)).toBeVisible();

    h.setMode('up');
    await page.getByRole('button', { name: 'Check again' }).click();
    await expect(page.getByText(title)).toBeHidden({ timeout: 30_000 });
    await expect(page.getByText(/saved on this computer|being sent/)).toHaveCount(0, {
      timeout: 30_000,
    });
    const res = await page.request.get(
      `${h.base}/api/trackers/${list.tracker.slug}/rows/${row.id}`,
    );
    expect(
      ((await res.json()) as { row: { values: Record<string, unknown> } }).row.values[note.key],
    ).toBe(text);
  });
}

test('the whole app is saved on the computer, so a screen never opened works offline too', async ({
  page,
}) => {
  await prepare(page);
  // Every built file listed for this version is in the saved copy.
  await expect
    .poll(
      () =>
        page.evaluate(async () => {
          const { files } = (await (await fetch('/precache.json')).json()) as { files: string[] };
          const cache = await caches.open('mm-static-v1');
          const have = new Set((await cache.keys()).map((r) => new URL(r.url).pathname));
          return files.filter((f) => !have.has(f)).length;
        }),
      { timeout: 60_000 },
    )
    .toBe(0);

  h.setMode('down');
  await page.goto(`${h.base}/meetings`);
  await expect(banner(page)).toBeVisible();
  // The calendar view is loaded only when it is first shown: it was never opened while online.
  await page.getByRole('button', { name: 'Calendar', exact: true }).click();
  await expect(page.locator('.fc')).toBeVisible();
});

test('when the server itself fails, the copy is shown too', async ({ page }) => {
  const copy = await prepare(page);
  const list = copy.trackers.find((t) => t.rows.length > 1)!;
  h.setMode('broken');
  await page.goto(`${h.base}/trackers/${list.tracker.slug}`);
  await expect(page.getByText('The server has a problem right now')).toBeVisible();
  await expect(page.getByRole('heading', { name: list.tracker.name, level: 1 })).toBeVisible();
  await expect(page.getByRole('row').nth(1)).toBeVisible();
});
