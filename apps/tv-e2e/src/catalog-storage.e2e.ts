import { expect, Page, test } from '@playwright/test';
import { addSource, backend, nav, start, xtream } from './helpers';

const HOUR = 60 * 60 * 1000;
const title = (page: Page) => page.locator('.poster-card strong').first();

/** Lists the saved whole lists, optionally aging them, without creating their index. */
function storedLists(page: Page, olderBy = 0) {
    return page.evaluate(
        (age) =>
            new Promise<{ sourceId: string; part: string; savedAt: number }[]>(
                (resolve, reject) => {
                    const open = indexedDB.open('iptvnator-tv-lists');
                    open.onupgradeneeded = () => open.transaction?.abort();
                    open.onerror = () => resolve([]);
                    open.onsuccess = () => {
                        const db = open.result;
                        const transaction = db.transaction(
                            'headers',
                            'readwrite'
                        );
                        const found: {
                            sourceId: string;
                            part: string;
                            savedAt: number;
                        }[] = [];
                        const cursor = transaction
                            .objectStore('headers')
                            .openCursor();
                        cursor.onsuccess = () => {
                            const current = cursor.result;
                            if (!current) return;
                            const header = {
                                ...current.value,
                                savedAt: current.value.savedAt - age,
                            };
                            if (age) current.update(header);
                            found.push(header);
                            current.continue();
                        };
                        transaction.oncomplete = () => {
                            db.close();
                            resolve(found);
                        };
                        transaction.onerror = () => {
                            db.close();
                            reject(transaction.error);
                        };
                    };
                }
            ),
        olderBy
    );
}
const parts = async (page: Page) =>
    (await storedLists(page)).map((list) => list.part).sort();
/** Each saved list lives in a database of its own. */
const listDatabases = (page: Page) =>
    page.evaluate(async () =>
        (await indexedDB.databases())
            .map((database) => database.name ?? '')
            .filter((name) => name.startsWith('iptvnator-tv-list-'))
    );
const film = (name: string) => ({
    stream_id: 1,
    name,
    category_id: '1',
    added: '1700000000',
    container_extension: 'mp4',
});

test('the Movies header shows when its list was updated, why an update failed, and Update now replaces it in place', async ({
    page,
}) => {
    await start(page);
    let version = 'First';
    let failing = false;
    await page.route(`${backend}/xtream?**`, async (route) => {
        const action = new URL(route.request().url()).searchParams.get(
            'action'
        );
        if (action !== 'get_vod_streams') return route.fallback();
        if (failing)
            return route.fulfill({
                json: { message: 'Service Unavailable', status: 503 },
            });
        await route.fulfill({
            json: { payload: [film(`${version} header film`)] },
        });
    });
    await addSource(page, 'xtream');
    await nav(page, 'Movies');
    await expect(title(page)).toHaveText('First header film');
    const sync = page.locator('.catalog-sync');
    await expect(sync).toContainText('Last updated today');
    await expect(sync).toContainText('Up to date');

    await storedLists(page, 7 * HOUR);
    failing = true;
    await page.reload();
    await nav(page, 'Movies');
    await expect(title(page)).toHaveText('First header film');
    await expect(sync).toContainText('Update failed: provider error 503');

    failing = false;
    version = 'Second';
    const update = page.getByRole('button', { name: 'Update now' });
    await update.focus();
    await page.keyboard.press('Enter');
    await expect(title(page)).toHaveText('Second header film');
    await expect(sync).toContainText('Up to date');
    await expect(update).toBeFocused();
});

test('a list larger than the server allows names the limit and gets no timed reconnects', async ({
    page,
}) => {
    await start(page);
    let downloads = 0;
    await page.route(`${backend}/xtream?**`, (route) => {
        if (
            new URL(route.request().url()).searchParams.get('action') !==
            'get_vod_streams'
        )
            return route.fallback();
        downloads++;
        return route.fulfill({
            json: {
                message: 'Provider response exceeds the configured size limit',
                status: 413,
                code: 'PROVIDER_RESPONSE_TOO_LARGE',
            },
        });
    });
    await addSource(page, 'xtream');
    await nav(page, 'Movies');
    await expect(page.locator('.error')).toContainText(
        'increase IPTVNATOR_MAX_PROVIDER_RESPONSE_MB'
    );
    await expect(page.locator('.catalog-sync')).toContainText(
        'Update failed: list is too large'
    );
    const seen = downloads;
    // Past the first automatic retry (2 s), which a size limit must not schedule.
    await page.waitForTimeout(2500);
    await expect(
        page.getByRole('status').filter({ hasText: 'Reconnecting in' })
    ).toHaveCount(0);
    expect(downloads).toBe(seen);
});

test('a playlist larger than the home server allows names the limit and gets no timed reconnects', async ({
    page,
}) => {
    await start(page);
    let downloads = 0;
    await page.route(`${backend}/parse?**`, (route) => {
        downloads++;
        return route.fulfill({
            status: 413,
            json: {
                message: 'Provider response exceeds the configured size limit',
                status: 413,
                code: 'PROVIDER_RESPONSE_TOO_LARGE',
            },
        });
    });
    await addSource(page, 'm3u', { connects: false });
    await expect(page.locator('.error')).toContainText(
        'increase IPTVNATOR_MAX_PROVIDER_RESPONSE_MB'
    );
    const seen = downloads;
    await page.waitForTimeout(2500);
    await expect(
        page.getByRole('status').filter({ hasText: 'Reconnecting in' })
    ).toHaveCount(0);
    expect(downloads).toBe(seen);
});

test('Xtream lists open from the TV after a relaunch and an old copy refreshes in the background', async ({
    page,
}) => {
    await start(page);
    let version = 'First';
    let downloads = 0;
    let held = Promise.resolve();
    await page.route(`${backend}/xtream?**`, async (route) => {
        const action = new URL(route.request().url()).searchParams.get(
            'action'
        );
        if (action !== 'get_vod_streams') return route.fallback();
        downloads++;
        const name = `${version} stored film`;
        await held;
        await route.fulfill({
            json: {
                payload: [
                    {
                        stream_id: 1,
                        name,
                        category_id: '1',
                        added: '1700000000',
                        container_extension: 'mp4',
                    },
                ],
            },
        });
    });
    await addSource(page, 'xtream');
    await nav(page, 'Movies');
    await expect(title(page)).toHaveText('First stored film');
    await expect.poll(() => parts(page)).toEqual(['live', 'series', 'vod']);

    await page.reload();
    await nav(page, 'Movies');
    await expect(title(page)).toHaveText('First stored film');
    expect(downloads).toBe(1);

    await storedLists(page, 7 * HOUR);
    version = 'Second';
    let release!: () => void;
    held = new Promise<void>((resolve) => (release = resolve));
    await page.reload();
    await nav(page, 'Movies');
    await expect(title(page)).toHaveText('First stored film');
    await expect.poll(() => downloads).toBe(2);
    release();
    await expect
        .poll(
            async () =>
                (await storedLists(page)).find((list) => list.part === 'vod')
                    ?.savedAt ?? 0
        )
        .toBeGreaterThan(Date.now() - HOUR);
    await expect.poll(async () => (await listDatabases(page)).length).toBe(3);
    await expect(title(page)).toHaveText('First stored film');

    await nav(page, 'Home');
    await expect(page.getByText('Second stored film').first()).toBeVisible();
    await nav(page, 'Movies');
    await expect(title(page)).toHaveText('Second stored film');
    await page.reload();
    await nav(page, 'Movies');
    await expect(title(page)).toHaveText('Second stored film');
    expect(downloads).toBe(2);
});

test('an M3U playlist opens from the TV after a relaunch without parsing it again', async ({
    page,
}) => {
    await start(page);
    let parses = 0;
    await page.route(`${backend}/parse?**`, (route) => {
        parses++;
        return route.fulfill({
            json: {
                playlist: {
                    items: [
                        {
                            name: 'Stored playlist film',
                            url: `${xtream}/movie/stored.mp4`,
                        },
                    ],
                },
            },
        });
    });
    await addSource(page, 'm3u');
    await nav(page, 'Movies');
    await expect(title(page)).toHaveText('Stored playlist film');
    await expect(page.locator('.catalog-sync')).toContainText('Up to date');
    await expect.poll(() => parts(page)).toEqual(['playlist']);
    await page.reload();
    await nav(page, 'Movies');
    await expect(title(page)).toHaveText('Stored playlist film');
    expect(parses).toBe(1);
});

test('removing a source deletes its stored lists', async ({ page }) => {
    await start(page);
    await addSource(page, 'xtream');
    await expect.poll(() => parts(page)).toEqual(['live', 'series', 'vod']);
    expect(await listDatabases(page)).toHaveLength(3);
    page.on('dialog', (dialog) => void dialog.accept());
    await nav(page, 'Sources');
    await page.getByRole('button', { name: 'Remove', exact: true }).click();
    await expect.poll(() => parts(page)).toEqual([]);
    await expect.poll(() => listDatabases(page)).toEqual([]);
});

test('nearly full storage deletes other sources lists and stores nothing past the limit', async ({
    page,
}) => {
    await page.addInitScript(() => {
        const usage = () => Number(sessionStorage.getItem('fixture-usage'));
        Object.defineProperty(navigator, 'storage', {
            configurable: true,
            value: { estimate: async () => ({ usage: usage(), quota: 100 }) },
        });
    });
    await start(page);
    await addSource(page, 'xtream', { name: 'First' });
    await expect.poll(() => parts(page)).toEqual(['live', 'series', 'vod']);
    await page.evaluate(() => sessionStorage.setItem('fixture-usage', '85'));
    await addSource(page, 'xtream', {
        name: 'Second',
        username: 'marketing',
        password: 'marketing',
    });
    await expect(page.locator('.poster-card').first()).toBeVisible();
    await expect.poll(() => parts(page)).toEqual([]);

    await page.evaluate(() => sessionStorage.setItem('fixture-usage', '10'));
    await page.reload();
    await expect
        .poll(async () =>
            (await storedLists(page)).map((list) => list.part).sort()
        )
        .toEqual(['live', 'series', 'vod']);
});

test('a save for a source the TV left deletes no lists of the source it opened', async ({
    page,
}) => {
    await page.addInitScript(() => {
        const held: (() => void)[] = [];
        const fixture = window as unknown as {
            heldEstimates: number;
            releaseEstimates: () => void;
        };
        fixture.heldEstimates = 0;
        fixture.releaseEstimates = () => {
            sessionStorage.removeItem('fixture-hold');
            held.splice(0).forEach((release) => release());
        };
        Object.defineProperty(navigator, 'storage', {
            configurable: true,
            value: {
                estimate: async () => {
                    if (sessionStorage.getItem('fixture-hold')) {
                        fixture.heldEstimates++;
                        await new Promise<void>((resolve) =>
                            held.push(resolve)
                        );
                    }
                    return {
                        usage: Number(sessionStorage.getItem('fixture-usage')),
                        quota: 100,
                    };
                },
            },
        });
    });
    await start(page);
    await addSource(page, 'xtream', { name: 'First' });
    await expect.poll(() => parts(page)).toEqual(['live', 'series', 'vod']);
    const first = (await storedLists(page))[0].sourceId;
    const firstParts = async () =>
        (await storedLists(page))
            .filter((list) => list.sourceId === first)
            .map((list) => list.part)
            .sort();
    // Second's save waits for its storage estimate, which reports nearly full storage.
    await page.evaluate(() => {
        sessionStorage.setItem('fixture-usage', '85');
        sessionStorage.setItem('fixture-hold', '1');
    });
    await addSource(page, 'xtream', {
        name: 'Second',
        username: 'marketing',
        password: 'marketing',
    });
    await expect
        .poll(() =>
            page.evaluate(
                () =>
                    (window as unknown as { heldEstimates: number })
                        .heldEstimates
            )
        )
        .toBeGreaterThan(0);
    // The viewer opens First again while Second's save still waits.
    await nav(page, 'Sources');
    await page
        .locator('.source-row', { hasText: 'First' })
        .getByRole('button')
        .first()
        .click();
    await expect(
        page.getByRole('heading', { name: 'Films · First' })
    ).toBeVisible();
    await page.evaluate(() =>
        (
            window as unknown as { releaseEstimates: () => void }
        ).releaseEstimates()
    );
    // Long enough for the released save to delete lists, had it gone on.
    await page.waitForTimeout(1500);
    expect(await firstParts()).toEqual(['live', 'series', 'vod']);
});
test('the storage switch keeps lists in memory only', async ({ page }) => {
    await page.addInitScript(() =>
        localStorage.setItem('iptvnator.tv.disableCatalogStorage', '1')
    );
    await start(page);
    let downloads = 0;
    page.on('request', (request) => {
        if (
            new URL(request.url()).searchParams.get('action') ===
            'get_vod_streams'
        )
            downloads++;
    });
    await addSource(page, 'xtream');
    await nav(page, 'Movies');
    await page.reload();
    await nav(page, 'Movies');
    await expect(title(page)).toBeVisible();
    expect(downloads).toBe(2);
    expect(await parts(page)).toEqual([]);
});
