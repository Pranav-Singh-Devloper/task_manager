import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { choose } from './choose';
import { createViaApi, others, uid, ulid } from './meetings.helpers';

async function serious(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  return results.violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`);
}

const noSideways = async (page: Page) =>
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
  ).toBeLessThanOrEqual(0);

async function openList(page: Page, slug: string, name: string) {
  await page.goto(`/trackers/${slug}`);
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
  await expect(page.getByText('Loading…')).toHaveCount(0);
}

/** The rows shown, by their name link, whether as phone cards or a table. */
const rowLinks = (page: Page, slug: string) =>
  page.locator(`main a[href^="/trackers/${slug}/"]:visible`).filter({ hasNotText: /^Add/ });

test.describe('the home page', () => {
  test('has a card for every list, and a red number opens the list already filtered', async ({
    page,
  }) => {
    await page.goto('/');
    for (const name of ['Award Plan', 'Discussions', 'DPR', 'Track', 'Under Observation'])
      await expect(page.getByRole('heading', { level: 3, name })).toBeVisible();

    const dpr = page.locator('section').filter({ has: page.getByRole('heading', { name: 'DPR' }) });
    await dpr.getByRole('link', { name: /Late/ }).click();
    await expect(page).toHaveURL(/\/trackers\/dpr\?show=overdue/);
    await expect(page.getByRole('status').getByText('Past due date')).toBeVisible();
    await expect(rowLinks(page, 'dpr')).toHaveCount(2);
    await page.getByRole('button', { name: 'Show everything' }).click();
    await expect(rowLinks(page, 'dpr')).toHaveCount(5);
  });

  test('lists what needs attention across all the lists', async ({ page }) => {
    await page.goto('/');
    const attention = page
      .locator('section')
      .filter({ has: page.getByRole('heading', { name: 'Needs attention' }) });
    await expect(attention.getByRole('link', { name: /^DPR: 2 · Late/ })).toBeVisible();
    await expect(
      attention.getByRole('link', { name: /^Track: 1 · Not moved in 15 days/ }),
    ).toBeVisible();
  });
});

test.describe('adding and changing rows', () => {
  test('a discussion is added from the list, found by search, changed and moved to the Trash with Undo', async ({
    page,
  }) => {
    const topic = `Topic ${uid()}`;
    await openList(page, 'discussions', 'Discussions');
    await page.getByRole('main').getByRole('link', { name: 'Add discussion' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'New discussion' })).toBeVisible();
    await page.getByLabel('Discussion with').fill('Member(T)');
    await page.getByRole('option', { name: 'Member(T)' }).first().click();
    await page.getByLabel(/^Topic/).fill(topic);
    await page.getByRole('button', { name: 'Tomorrow' }).click();
    await page.getByRole('button', { name: 'Save' }).click();

    await expect(page.getByRole('heading', { level: 1, name: 'Discussions' })).toBeVisible();
    await expect(page.getByText('Added.', { exact: true })).toBeVisible();
    await page.getByRole('searchbox', { name: 'Search Discussions' }).fill(topic);
    await expect(rowLinks(page, 'discussions')).toHaveCount(1);

    await rowLinks(page, 'discussions').first().click();
    await expect(page.getByRole('heading', { level: 1, name: topic })).toBeVisible();
    await page.getByRole('radio', { name: 'Done' }).click();
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('Saved.', { exact: true })).toBeVisible();

    await page.goto(`/trackers/discussions?q=${encodeURIComponent(topic)}`);
    await rowLinks(page, 'discussions').first().click();
    await page.getByRole('button', { name: 'Move to Trash' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Move to Trash' }).click();
    await expect(page.getByText('Moved to the Trash.', { exact: true })).toBeVisible();
    await expect(page.getByRole('searchbox', { name: 'Search Discussions' })).toBeVisible();
    await page.getByRole('searchbox', { name: 'Search Discussions' }).fill(topic);
    await expect(page.getByText('Nothing matches.')).toBeVisible();
    // Undo brings it straight back.
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(page.getByText('Brought back.', { exact: true })).toBeVisible();
    await expect(rowLinks(page, 'discussions')).toHaveCount(1);
  });

  test('the required name is asked for in plain words', async ({ page }) => {
    await page.goto('/trackers/under_observation/new');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('Please fill in Project/work.')).toBeVisible();
  });

  test('a Track event takes its own states, and the list shows where it is now', async ({
    page,
  }) => {
    const event = `Event ${uid()}`;
    await page.goto('/trackers/track/new');
    await page.getByLabel(/^Event/).fill(event);
    await page.getByLabel('State 1', { exact: true }).fill('Sent to Member');
    await page.getByRole('button', { name: 'Reached today' }).first().click();
    await page.getByRole('button', { name: 'Add a state' }).click();
    await page.getByLabel('State 2', { exact: true }).fill('Approved');
    await page.getByRole('button', { name: 'Save' }).click();

    await expect(page.getByText('Added.', { exact: true })).toBeVisible();
    await page.getByRole('searchbox', { name: 'Search Track' }).fill(event);
    const row = page.locator('main').locator(':is(tr, li):visible').filter({ hasText: event });
    await expect(row).toContainText('Sent to Member');
    await expect(row).not.toContainText('Approved');
  });

  test('the award target is set in place and shown under the numbers', async ({ page }) => {
    await openList(page, 'award_plan', 'Award Plan');
    await page.getByRole('button', { name: /target/ }).click();
    await page.getByLabel('Target length (km)').fill('500');
    await page.getByLabel('Target cost (₹ Cr)').fill('9000');
    await page.getByRole('button', { name: 'Save target' }).click();
    await expect(page.getByText('Target: 500 km · ₹ 9,000 Cr')).toBeVisible();
  });
});

test.describe('accessibility and layout', () => {
  for (const path of ['/', '/trackers/dpr', '/trackers/track', '/trackers/award_plan/new']) {
    test(`${path} has no serious problems and fits with high contrast at the largest size (A)`, async ({
      page,
    }) => {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await expect(page.getByText('Loading…')).toHaveCount(0);
      expect(await serious(page)).toEqual([]);
      const banner = page.getByRole('banner');
      await banner.getByRole('button', { name: /^A\s/ }).click();
      await banner.getByRole('button', { name: /High contrast/ }).click();
      // Let the buttons finish their short colour change before contrast is measured.
      await expect(page.locator('html')).toHaveAttribute('data-contrast', 'high');
      await page.waitForTimeout(400);
      await noSideways(page);
      expect(await serious(page)).toEqual([]);
    });
  }

  test('on a phone the floating button adds to the list on screen', async ({ page }, info) => {
    test.skip(info.project.name !== 'mobile');
    await openList(page, 'dpr', 'DPR');
    await page.getByRole('link', { name: '+ Add DPR' }).click();
    await expect(page).toHaveURL(/\/trackers\/dpr\/new$/);
  });
});

test.describe('a new list', () => {
  test('is made from the sidebar, gets its columns in Admin, and has its own page and Add', async ({
    page,
  }, info) => {
    test.skip(info.project.name !== 'desktop', 'Admin works best on a computer');
    const name = `Visits ${uid()}`;
    await page.goto('/');
    await page
      .getByRole('navigation', { name: 'Main menu' })
      .getByRole('link', { name: '+ New list' })
      .click();
    await page.getByLabel(/^Name of the list/).fill(name);
    await page.getByLabel(/^What is one row called/).fill('visit');
    await page.getByRole('button', { name: 'Make the list' }).click();
    await expect(page.getByRole('heading', { name: `Columns of ${name}` })).toBeVisible();
    await expect(page.getByText(`Settings of ${name}`)).toBeVisible();

    await page
      .getByRole('navigation', { name: 'Main menu' })
      .getByRole('link', { name: `Add — ${name}` })
      .click();
    await page.getByLabel(/^Name/).fill('Bridge at Km 12');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Bridge at Km 12' })).toBeVisible();
  });
});

test.describe('a short name', () => {
  test('stands in for a long name in the list, and the full name is on the row’s page', async ({
    page,
  }) => {
    const headers = { 'X-Requested-With': 'mm' };
    const made = await page.request.post('/api/admin/trackers', {
      headers,
      data: { name: `Works ${uid()}`, item_name: 'work', color: '#1D4ED8' },
    });
    const { tracker } = (await made.json()) as { tracker: { slug: string; name: string } };
    const field = await page.request.post('/api/admin/fields', {
      headers,
      data: {
        category: tracker.slug,
        label: 'Name in short',
        type: 'long_text',
        show_in_table: true,
      },
    });
    const { field: short } = (await field.json()) as { field: { key: string } };
    await page.request.patch(`/api/admin/trackers/${tracker.slug}`, {
      headers,
      data: { roles: { short_key: short.key } },
    });
    const long =
      'Construction of a four lane road from one town to another, a very long official name';
    await page.request.post(`/api/trackers/${tracker.slug}/rows`, {
      headers,
      data: { id: ulid(), values: { name: long, [short.key]: 'Town road' } },
    });

    await openList(page, tracker.slug, tracker.name);
    await expect(rowLinks(page, tracker.slug)).toHaveText(['Town road']);
    await expect(page.getByText(long)).toHaveCount(0);
    await rowLinks(page, tracker.slug).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Town road' })).toBeVisible();
    await expect(page.getByText(long, { exact: true })).toBeVisible();
    await expect(page.getByLabel(/^Name/).first()).toHaveValue(long);
  });
});

/** A new list of its own with a date and a notes column, so tests running at the same time can't touch it. */
async function freshList(page: Page, rows: { name: string; date: string }[]) {
  const headers = { 'X-Requested-With': 'mm' };
  const made = await page.request.post('/api/admin/trackers', {
    headers,
    data: { name: `Bids ${uid()}`, item_name: 'bid', color: '#1D4ED8' },
  });
  const { tracker } = (await made.json()) as { tracker: { slug: string; name: string } };
  for (const [label, type] of [
    ['Bid due', 'date'],
    ['Notes', 'long_text'],
  ] as const) {
    await page.request.post('/api/admin/fields', {
      headers,
      data: { category: tracker.slug, label, type, show_in_table: true },
    });
  }
  await page.request.patch(`/api/admin/trackers/${tracker.slug}`, {
    headers,
    data: { roles: { due_key: 'bid_due' } },
  });
  for (const r of rows)
    await page.request.post(`/api/trackers/${tracker.slug}/rows`, {
      headers,
      data: { id: ulid(), values: { name: r.name, bid_due: r.date } },
    });
  await openList(page, tracker.slug, tracker.name);
  return tracker;
}

test.describe('changing a list in place', () => {
  test('a row’s date and notes are changed from the list with Edit', async ({ page }) => {
    const tracker = await freshList(page, [{ name: 'Ring road', date: '2030-03-01' }]);
    await page.getByRole('button', { name: 'Edit Ring road' }).locator('visible=true').click();
    const form = page.getByRole('form', { name: 'Edit Ring road' }).locator('visible=true');
    await form.getByLabel('Bid due').fill('2030-04-15');
    await form.getByLabel('Notes').fill('Pre-bid meeting held');
    await form.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('Saved Ring road.').first()).toBeVisible();
    await expect(form).toHaveCount(0);
    await expect(page.getByText('Pre-bid meeting held').locator('visible=true')).toBeVisible();
    await expect(page.getByText(/15 Apr 2030/).locator('visible=true')).toBeVisible();
    expect(tracker.slug).toBeTruthy();
  });

  test('rows are arranged in the owner’s order, kept after a reload, and a sort never loses it', async ({
    page,
  }) => {
    await freshList(page, [
      { name: 'First by date', date: '2030-01-01' },
      { name: 'Second by date', date: '2030-02-01' },
      { name: 'Third by date', date: '2030-03-01' },
    ]);
    const slug = new URL(page.url()).pathname.split('/')[2]!;
    await expect(rowLinks(page, slug)).toHaveText([
      'First by date',
      'Second by date',
      'Third by date',
    ]);
    await page.getByRole('button', { name: 'Arrange rows' }).click();
    const up = () =>
      page.getByRole('button', { name: 'Move Third by date up' }).locator('visible=true').click();
    await up();
    await up();
    await expect(rowLinks(page, slug)).toHaveText([
      'Third by date',
      'First by date',
      'Second by date',
    ]);
    await expect(
      page.getByRole('button', { name: 'Move Third by date up' }).locator('visible=true'),
    ).toBeDisabled();

    // A move made by mistake is taken back, one at a time.
    await page
      .getByRole('button', { name: 'Move First by date down' })
      .locator('visible=true')
      .click();
    await expect(rowLinks(page, slug)).toHaveText([
      'Third by date',
      'Second by date',
      'First by date',
    ]);
    await page.getByRole('button', { name: 'Undo last move' }).click();
    await expect(rowLinks(page, slug)).toHaveText([
      'Third by date',
      'First by date',
      'Second by date',
    ]);
    await page.getByRole('button', { name: 'Done arranging' }).click();

    // Saved for everyone: still in that order after a reload.
    await expect
      .poll(
        async () => {
          await page.reload();
          await expect(page.getByText('Loading…')).toHaveCount(0);
          return rowLinks(page, slug).allTextContents();
        },
        { timeout: 15000 },
      )
      .toEqual(['Third by date', 'First by date', 'Second by date']);

    // Sorting by the date shows the date order, and the owner's order is still one choice away.
    await choose(page.getByLabel('Sort by'), { label: 'Unfinished first, then Bid due' });
    await expect(rowLinks(page, slug)).toHaveText([
      'First by date',
      'Second by date',
      'Third by date',
    ]);
    await choose(page.getByLabel('Sort by'), { label: 'My order (as arranged)' });
    await expect(rowLinks(page, slug)).toHaveText([
      'Third by date',
      'First by date',
      'Second by date',
    ]);
  });

  test('any column sorts either way, blanks last, and units sit in the heading only', async ({
    page,
  }) => {
    const tracker = await freshList(page, [
      { name: 'Short road', date: '2030-05-01' },
      { name: 'Long road', date: '2030-01-01' },
      { name: 'No length yet', date: '2030-03-01' },
    ]);
    const headers = { 'X-Requested-With': 'mm' };
    await page.request.post('/api/admin/fields', {
      headers,
      data: {
        category: tracker.slug,
        label: 'Length',
        type: 'number',
        unit: 'km',
        show_in_table: true,
      },
    });
    const rows = (await (await page.request.get(`/api/trackers/${tracker.slug}/rows`)).json()) as {
      rows: { id: string; rev: number; values: { name: string } }[];
    };
    for (const [name, km] of [
      ['Short road', 12.5],
      ['Long road', 222],
    ] as const) {
      const r = rows.rows.find((x) => x.values.name === name)!;
      await page.request.patch(`/api/trackers/${tracker.slug}/rows/${r.id}`, {
        headers,
        data: { rev: r.rev, values: { length: km } },
      });
    }
    await openList(page, tracker.slug, tracker.name);

    await choose(page.getByLabel('Sort by'), { label: 'Length (km)' });
    await expect(rowLinks(page, tracker.slug)).toHaveText([
      'Short road',
      'Long road',
      'No length yet',
    ]);
    await page.getByRole('button', { name: 'Largest first' }).click();
    await expect(rowLinks(page, tracker.slug)).toHaveText([
      'Long road',
      'Short road',
      'No length yet',
    ]);

    await choose(page.getByLabel('Sort by'), { label: 'Bid due' });
    await expect(page.getByRole('button', { name: 'Earliest first' })).toBeVisible();
    await expect(rowLinks(page, tracker.slug)).toHaveText([
      'Long road',
      'No length yet',
      'Short road',
    ]);

    // On a computer, a heading sorts too, and says which way.
    const table = page.locator('table:visible');
    if (await table.count()) {
      await table.getByRole('button', { name: 'Length (km)' }).click();
      await expect(table.getByRole('columnheader', { name: /Length \(km\)/ })).toHaveAttribute(
        'aria-sort',
        'ascending',
      );
      await expect(table.getByRole('cell', { name: '222', exact: true })).toBeVisible();
      await expect(table.getByText('222 km')).toHaveCount(0);
    }
  });
});

test.describe('lists and meetings together', () => {
  test('a meeting with Member(T) shows the open topics to raise with them', async ({ page }) => {
    const m = await createViaApi(
      page,
      'others',
      others({ topic: `Meeting with Member(T) ${uid()}` }),
    );
    await page.goto(`/meetings/${m.id}`);
    const card = page.locator('div').filter({
      has: page.getByRole('heading', { name: /topics? to raise with Member\(T\)/ }),
    });
    await expect(
      card.getByRole('link', { name: 'File 4521: extension of time' }).first(),
    ).toBeVisible();
    // A finished topic is not listed.
    await expect(page.getByRole('link', { name: 'Toll plaza shifting' })).toHaveCount(0);
  });

  test('a row moved to the Trash from a list can be restored in Admin', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'Admin works best on a computer');
    const name = `Trash me ${uid()}`;
    const id = ulid();
    const headers = { 'X-Requested-With': 'mm' };
    const made = await page.request.post('/api/trackers/under_observation/rows', {
      headers,
      data: { id, values: { work: name } },
    });
    const { row } = (await made.json()) as { row: { rev: number } };
    await page.request.delete(`/api/trackers/under_observation/rows/${id}?rev=${row.rev}`, {
      headers,
    });
    await page.goto('/admin/trash');
    await page.getByRole('button', { name: `Restore — ${name}` }).click();
    await expect(page.getByText(`Restored ${name}`)).toBeVisible();
    await page.goto(`/trackers/under_observation?q=${encodeURIComponent(name)}`);
    await expect(page.getByRole('link', { name })).toHaveCount(1, { timeout: 10000 });
  });
});

test.describe('room for the table', () => {
  test('the menu, the numbers and the row spacing can each be put away, and stay that way', async ({
    page,
    isMobile,
  }) => {
    await openList(page, 'award_plan', 'Award Plan');

    // The numbers fold into one line beside the name; the breakdowns go with them.
    await page.getByRole('button', { name: 'Hide the numbers' }).click();
    await expect(page.locator('#list-summary')).toBeHidden();
    const glance = page.getByRole('list', { name: 'The list in numbers' }).locator('visible=true');
    await expect(glance.getByRole('link').first()).toBeVisible();

    await page.getByRole('button', { name: /Compact rows/ }).click();
    await expect(page.locator('html')).toHaveAttribute('data-rows', 'compact');

    if (!isMobile) {
      // The menu goes, and the Menu button brings it over the page when needed.
      await page.getByRole('button', { name: 'Hide the menu' }).click();
      await expect(
        page.locator('aside').getByRole('link', { name: 'Award Plan', exact: true }),
      ).toBeHidden();
      await page.getByRole('button', { name: 'Menu', exact: true }).click();
      await expect(
        page.getByRole('dialog').getByRole('link', { name: 'Award Plan', exact: true }),
      ).toBeVisible();
      await page.keyboard.press('Escape');
    }

    // Remembered on this device.
    await page.reload();
    await expect(page.locator('#list-summary')).toBeHidden();
    await expect(page.locator('html')).toHaveAttribute('data-rows', 'compact');
    if (!isMobile) {
      await expect(
        page.locator('aside').getByRole('link', { name: 'Award Plan', exact: true }),
      ).toBeHidden();
      await page.getByRole('button', { name: 'Menu', exact: true }).click();
      await page.getByRole('button', { name: 'Keep the menu open at the side' }).click();
      await expect(
        page.locator('aside').getByRole('link', { name: 'Award Plan', exact: true }),
      ).toBeVisible();
    }
    await page.getByRole('button', { name: 'Show the numbers' }).click();
    await expect(page.locator('#list-summary')).toBeVisible();
    await page.getByRole('button', { name: /Compact rows/ }).click();
    await expect(page.locator('html')).toHaveAttribute('data-rows', 'roomy');
  });
});

test.describe('columns and dragging', () => {
  test('a column is made wider by dragging its edge, and keeps that width', async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, 'columns are a computer thing');
    await openList(page, 'award_plan', 'Award Plan');
    const heading = page.locator('table:visible th[data-col="mode"]');
    const before = (await heading.boundingBox())!.width;
    const edge = page.getByRole('separator', { name: /^Width of Mode/ });
    const box = (await edge.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + 150, box.y + box.height / 2, { steps: 8 });
    await page.mouse.up();
    await expect
      .poll(async () => (await heading.boundingBox())!.width)
      .toBeGreaterThan(before + 100);
    await page.reload();
    await expect
      .poll(async () => (await heading.boundingBox())!.width)
      .toBeGreaterThan(before + 100);
    // The arrow keys work on the edge too, and the widths can go back to automatic.
    await edge.focus();
    await page.keyboard.press('ArrowLeft');
    await page.getByRole('button', { name: 'Reset column widths' }).click();
    await expect
      .poll(async () => Math.round((await heading.boundingBox())!.width))
      .toBe(Math.round(before));
  });

  test('a row is dragged by its handle into a new place, and the order is kept', async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, 'on a phone the ↑ and ↓ buttons are checked above');
    // A list of its own, so tests running at the same time can't change its order.
    const tracker = await freshList(page, [
      { name: 'Drag first', date: '2030-01-01' },
      { name: 'Drag second', date: '2030-02-01' },
      { name: 'Drag third', date: '2030-03-01' },
    ]);
    // The numbers folded away, so every row is on the screen to be dragged.
    await page.getByRole('button', { name: 'Hide the numbers' }).click();
    await page.getByRole('button', { name: 'Arrange rows' }).click();
    const names = () => rowLinks(page, tracker.slug).allTextContents();
    const start = await names();
    const handles = page.locator('table:visible').getByRole('button', { name: /^Drag / });
    const from = (await handles.last().boundingBox())!;
    const to = (await handles.first().boundingBox())!;
    // Like a hand: press, move up past the other rows, pause, settle above the first, let go.
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + to.width / 2, to.y + to.height, { steps: 15 });
    await page.waitForTimeout(250);
    await page.mouse.move(to.x + to.width / 2, to.y - 10, { steps: 5 });
    await page.mouse.up();
    await expect.poll(names).toEqual([start[start.length - 1], ...start.slice(0, -1)]);
    await page.getByRole('button', { name: 'Undo last move' }).click();
    await expect.poll(names).toEqual(start);
    await page.getByRole('button', { name: 'Done arranging' }).click();
  });
});

test('the app can be put on the computer from the menu', async ({ page, isMobile }) => {
  test.skip(isMobile, 'the Mac app is a computer thing');
  await page.goto('/settings');
  await page.getByRole('button', { name: 'Install on this computer' }).first().click();
  // Without Chrome's own offer (as in a test browser), the steps are shown.
  await expect(
    page.getByRole('dialog', { name: 'Put Personal Manager on this Mac' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Done' }).click();
});
