import { expect, test } from '@playwright/test';
import { backend, chooseTv, fillTvField, nav, start, xtream } from './helpers';
import { tvOrigins } from '../ports';

test('saved rows render before cold art then retain decoded artwork during periodic server read', async ({
    page,
    request,
}) => {
    // Mock broker posters must never use external image services in this proof.
    await page.route(
        (url) => !['127.0.0.1', 'localhost'].includes(url.hostname),
        (route) => {
            if (route.request().resourceType() !== 'image')
                return route.abort();
            return route.fulfill({
                contentType: 'image/svg+xml',
                body: '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="120"><rect width="80" height="120" fill="#535353"/></svg>',
            });
        }
    );
    const server = tvOrigins.library;
    const headers = { Authorization: 'Bearer tv-library-test' };
    expect(
        (await request.delete(server + '/v1/playlists', { headers })).ok()
    ).toBeTruthy();
    expect(
        (
            await request.put(server + '/v1/playlists/catalogue-source', {
                headers,
                data: {
                    _id: 'catalogue-source',
                    title: 'Synthetic large library',
                    importDate: '',
                    lastUsage: '',
                    autoRefresh: false,
                    count: 0,
                    serverUrl: xtream,
                    username: 'large',
                    password: 'large',
                },
            })
        ).ok()
    ).toBeTruthy();
    await start(page);
    await fillTvField(page.getByLabel('IPTVnator backend URL'), backend);
    await page.getByRole('button', { name: 'Check and connect' }).click();
    const settings = async () => {
        await nav(page, 'Settings');
        await page.getByRole('tab', { name: 'Library & sync' }).click();
    };
    await settings();
    await fillTvField(page.getByLabel('Library server URL'), server);
    await fillTvField(
        page.getByLabel('Library access token (if required)'),
        'tv-library-test'
    );
    await page
        .getByRole('button', { name: 'Connect library', exact: true })
        .click();
    const pane = page.locator('form').filter({
        has: page.getByRole('heading', { name: 'Search and browsing' }),
    });
    await expect(
        pane.getByRole('combobox', { name: 'Search and browsing' })
    ).toHaveText('Use this TV');
    // Wait for the actual authenticated capability check to complete.
    await expect(
        pane.getByText('Use my server requires a compatible Xtream source')
    ).toHaveCount(0);
    await chooseTv(page, 'Search and browsing', 'server');
    await pane.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(pane.getByRole('status')).toHaveText('Saved.');

    await chooseTv(page, 'Recently viewed', 'server');
    await expect(
        page.getByRole('button', { name: 'Refresh recently viewed' })
    ).toBeVisible();
    // Get one synthetic bounded page from the fixture backend, and choose a movie
    // beyond the 12-title Home rail so only exact-ID artwork can fill its cover.
    const source = await request.get(
        server + '/v1/playlists/catalogue-source',
        { headers }
    );
    expect(source.ok()).toBeTruthy();
    const etag = source.headers()['etag'];
    const instance = await (await request.get(server + '/v1/instance')).json();
    const indexed = await request.get(
        server +
            '/v1/playlists/catalogue-source/catalog?kind=movie&sort=recent&page=0&limit=40',
        {
            headers: {
                ...headers,
                'If-Match': etag,
                'X-IPTVnator-Instance-Id': instance.instanceId,
            },
        }
    );
    expect(indexed.ok()).toBeTruthy();
    const movies = (await indexed.json()).items;
    expect(movies).toHaveLength(40);
    const movieId = String(movies[30].stream_id ?? movies[30].id);
    await page.evaluate(async (providerId) => {
        await new Promise<void>((resolve, reject) => {
            const req = indexedDB.open('iptvnator-tv-user-data', 1);
            req.onerror = () => reject(Error('fixture open'));
            req.onsuccess = () => {
                const db = req.result,
                    tx = db.transaction('state', 'readwrite'),
                    st = tx.objectStore('state'),
                    q = st.get('user');
                q.onsuccess = () => {
                    const saved = q.result,
                        d = saved.data,
                        sourceId = d.activeId;
                    const media = (
                        kind: string,
                        id: string,
                        title: string
                    ) => ({
                        sourceId,
                        providerId: id,
                        id: JSON.stringify([sourceId, 'xtream', kind, id]),
                        kind,
                        title,
                        raw: {},
                    });
                    const movie = media(
                        'movie',
                        providerId,
                        'Synthetic saved exact title'
                    );
                    const now = Date.now();
                    const positions: Array<{
                        item: Record<string, unknown>;
                        seconds: number;
                        duration: number;
                        updated: number;
                        activityRemote: boolean;
                    }> = [];
                    for (let i = 0; i < 300; i++) {
                        const parent = media(
                            'series',
                            'synthetic-parent-' + Math.floor(i / 10),
                            'Synthetic parent ' + Math.floor(i / 10)
                        );
                        const episode = {
                            ...media(
                                'episode',
                                'synthetic-episode-' + i,
                                'Episode ' + i
                            ),
                            parentId: parent.id,
                            seriesTitle: parent.title,
                            parentSeries: parent,
                        };
                        positions.push({
                            item: episode,
                            seconds: 15,
                            duration: 120,
                            updated: now - i - 100,
                            activityRemote: true,
                        });
                    }
                    positions.unshift({
                        item: movie,
                        seconds: 15,
                        duration: 120,
                        updated: now,
                        activityRemote: true,
                    });
                    d.history = positions.slice(0, 38);
                    d.positions = Object.fromEntries(
                        positions.map((p) => [p.item.id, p])
                    );
                    d.favorites = [
                        movie,
                        ...Array.from({ length: 76 }, (_, i) =>
                            media(
                                i % 3 === 0
                                    ? 'live'
                                    : i % 3 === 1
                                      ? 'series'
                                      : 'movie',
                                'synthetic-favorite-' + i,
                                'Synthetic saved ' + i
                            )
                        ),
                    ];
                    st.put(saved, 'user');
                };
                tx.oncomplete = () => {
                    db.close();
                    resolve();
                };
                tx.onerror = () => {
                    db.close();
                    reject(Error('fixture write'));
                };
            };
        });
    }, movieId);
    const exactPoster = xtream + '/synthetic-home-artwork.png';
    await page.route(exactPoster, (route) =>
        route.fulfill({
            contentType: 'image/svg+xml',
            body: '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="120"><rect width="80" height="120" fill="#347e93"/></svg>',
        })
    );
    const parentPoster = xtream + '/synthetic-parent-art.png';
    await page.route(parentPoster, (route) =>
        route.fulfill({
            contentType: 'image/svg+xml',
            body: '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="120"><rect width="80" height="120" fill="#954b24"/></svg>',
        })
    );
    let deadCase = false;
    let deadReads = 0;
    let recoveryReads = 0;
    let recoveredImageReads = 0;
    let holdRecovered = false;
    let releaseRecovered!: () => void;
    let recoveredGate = Promise.resolve();
    const deadPoster = xtream + '/synthetic-dead-poster.png';
    const recoveredPoster = xtream + '/synthetic-recovered-poster.png';
    await page.route(deadPoster, (route) => {
        deadReads++;
        return route.fulfill({ status: 404, body: 'fixture missing' });
    });
    await page.route(recoveredPoster, async (route) => {
        recoveredImageReads++;
        if (holdRecovered) await recoveredGate;
        return route.fulfill({
            headers: { 'Cache-Control': 'no-store' },
            contentType: 'image/svg+xml',
            body: '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="120"><rect width="80" height="120" fill="#477a68"/></svg>',
        });
    });
    await page.route('**/provider-meta?**', async (route) => {
        const url = new URL(route.request().url());
        if (deadCase && url.searchParams.get('mediaId') === movieId) {
            recoveryReads++;
            expect(route.request().headers()['if-match']).toBeTruthy();
            return route.fulfill({
                json: {
                    action: url.searchParams.get('action'),
                    payload: { info: { cover: recoveredPoster } },
                },
            });
        }
        return route.continue();
    });
    let parentLookups = 0;
    let exactLookups = 0;
    let holdSaved = false;
    let releaseSaved!: () => void;
    let savedGate = Promise.resolve();
    let holdHome = false;
    let homeHeld = false;
    let releaseHome!: () => void;
    let homeGate = Promise.resolve();
    await page.route('**/catalog?**', async (route) => {
        const url = new URL(route.request().url());
        const result = await route.fetch();
        const ids = url.searchParams.get('ids');
        if (holdHome && !ids) {
            homeHeld = true;
            await homeGate;
        }
        if (ids && JSON.parse(ids).includes(movieId)) {
            exactLookups++;
            if (holdSaved) await savedGate;
            const body = await result.json();
            for (const row of body.items)
                if (String(row.stream_id ?? row.id) === movieId)
                    row.stream_icon = deadCase ? deadPoster : exactPoster;
            await route.fulfill({ response: result, json: body });
        } else if (ids && JSON.parse(ids).includes('synthetic-parent-0')) {
            parentLookups++;
            if (holdSaved) await savedGate;
            const body = await result.json();
            body.items.push({
                series_id: 'synthetic-parent-0',
                name: 'Synthetic parent 0',
                cover: parentPoster,
            });
            body.total = body.items.length;
            await route.fulfill({ response: result, json: body });
        } else await route.fulfill({ response: result });
    });
    // On an older runtime native loading="lazy" is unavailable. CPU throttling
    // helps catch a render loop; this is not an emulation of physical C9 speed.
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    let history: ReturnType<typeof page.locator> | undefined;
    for (const view of ['Favorites', 'History'] as const) {
        // Reload gives each route a fresh app-owned artwork cache. The full
        // catalogue is independently held, not the exact-ID artwork endpoint.
        holdSaved = true;
        savedGate = new Promise<void>((resolve) => {
            releaseSaved = resolve;
        });
        holdHome = true;
        homeHeld = false;
        homeGate = new Promise<void>((resolve) => {
            releaseHome = resolve;
        });
        const before = exactLookups;
        try {
            await page.reload();
            await expect.poll(() => homeHeld).toBe(true);
            const started = Date.now();
            await nav(page, view);
            const row = page
                .locator(
                    view === 'Favorites'
                        ? '.poster-card'
                        : '.history-list .resume-card'
                )
                .filter({ hasText: 'Synthetic saved exact title' });
            await expect(row).toBeVisible();
            expect(await row.locator('img').count()).toBe(0);
            const rowMs = Date.now() - started;
            await expect.poll(() => exactLookups).toBeGreaterThan(before);
            holdSaved = false;
            releaseSaved();
            await expect(row.locator('img')).toHaveAttribute(
                'src',
                exactPoster
            );
            await expect
                .poll(() =>
                    row
                        .locator('img')
                        .evaluate((e: HTMLImageElement) => e.naturalWidth)
                )
                .toBeGreaterThan(0);
            expect(homeHeld && holdHome).toBe(true);
            console.log(
                view +
                    ' cold saved row/decoded art before full catalogue release',
                {
                    rowMs,
                    artMs: Date.now() - started,
                    exactLookups: exactLookups - before,
                    homeHeld,
                }
            );
            if (view === 'History') history = row;
        } finally {
            holdSaved = false;
            holdHome = false;
            releaseSaved();
            releaseHome();
        }
    }
    expect(history).toBeDefined();
    if (!history) throw Error('History fixture missing');
    const image = await history.locator('img').elementHandle();
    let historyReads = 0;
    let releaseRead!: () => void;
    const readGate = new Promise<void>((resolve) => (releaseRead = resolve));
    await page.route('**/history/sources/**', async (route) => {
        historyReads++;
        const result = await route.fetch();
        await readGate;
        await route.fulfill({ response: result });
    });
    const before = exactLookups;
    try {
        await page.evaluate(() =>
            document.dispatchEvent(new Event('visibilitychange'))
        );
        await expect.poll(() => historyReads).toBeGreaterThan(0);
        expect(
            await history
                .locator('img')
                .evaluate(
                    (e, old) =>
                        e === old && (e as HTMLImageElement).naturalWidth > 0,
                    image
                )
        ).toBe(true);
        await page.waitForTimeout(120);
        expect(
            await history
                .locator('img')
                .evaluate(
                    (e, old) =>
                        e === old && (e as HTMLImageElement).naturalWidth > 0,
                    image
                )
        ).toBe(true);
    } finally {
        releaseRead();
    }
    await page.waitForTimeout(250);
    expect(
        await history
            .locator('img')
            .evaluate(
                (e, old) =>
                    e === old && (e as HTMLImageElement).naturalWidth > 0,
                image
            )
    ).toBe(true);
    expect(exactLookups).toBe(before);
    console.log(
        'Cold History same decoded image across real fixture refresh:',
        { historyReads, extraExactLookups: exactLookups - before }
    );
    // A persisted nonempty but dead URL is distinct from a missing cover.
    // Force the warm list to return that same failed URL, then recover only
    // through the authorized exact provider metadata response.
    deadCase = true;
    await page.evaluate(
        ({ id, dead }) =>
            new Promise<void>((resolve, reject) => {
                const req = indexedDB.open('iptvnator-tv-user-data', 1);
                req.onerror = () => reject(Error('fixture open'));
                req.onsuccess = () => {
                    const db = req.result,
                        tx = db.transaction('state', 'readwrite'),
                        store = tx.objectStore('state'),
                        q = store.get('user');
                    q.onsuccess = () => {
                        const saved = q.result;
                        for (const row of saved.data.favorites)
                            if (row.providerId === id) row.poster = dead;
                        store.put(saved, 'user');
                    };
                    tx.oncomplete = () => {
                        db.close();
                        resolve();
                    };
                    tx.onerror = () => {
                        db.close();
                        reject(Error('fixture write'));
                    };
                };
            }),
        { id: movieId, dead: deadPoster }
    );
    await page.reload();
    await nav(page, 'Favorites');
    const recovered = page
        .locator('.poster-card')
        .filter({ hasText: 'Synthetic saved exact title' })
        .locator('img');
    await expect(recovered).toHaveAttribute('src', deadPoster);
    await expect(recovered).toHaveAttribute('src', recoveredPoster, {
        timeout: 10000,
    });
    await expect
        .poll(() => recovered.evaluate((e: HTMLImageElement) => e.naturalWidth))
        .toBeGreaterThan(0);
    expect(deadReads).toBeGreaterThan(0);
    expect(recoveryReads).toBe(1);
    await nav(page, 'History');
    await expect(
        page
            .locator('.history-list .resume-card')
            .filter({ hasText: 'Synthetic saved exact title' })
            .locator('img')
    ).toHaveAttribute('src', recoveredPoster);
    expect(recoveryReads).toBe(1);
    console.log('dead saved image recovered via one exact verified detail', {
        deadReads,
        recoveryReads,
    });
    // Reopening a warm Favorites card must not need metadata again; HTTP
    // no-store can still require actual image bytes for a fresh DOM node.
    const warmExact = exactLookups,
        warmRecovery = recoveryReads,
        warmImageReads = recoveredImageReads;
    holdRecovered = true;
    recoveredGate = new Promise<void>((resolve) => {
        releaseRecovered = resolve;
    });
    try {
        const started = Date.now();
        await nav(page, 'Favorites');
        await expect(recovered).toHaveAttribute('src', recoveredPoster, {
            timeout: 2000,
        });
        expect(exactLookups).toBe(warmExact);
        expect(recoveryReads).toBe(warmRecovery);
        console.log('warm Favorites reference before no-store image release', {
            referenceMs: Date.now() - started,
            metadataLookups: exactLookups - warmExact,
            imageRequests: recoveredImageReads - warmImageReads,
        });
    } finally {
        holdRecovered = false;
        releaseRecovered();
    }
    await expect
        .poll(() => recovered.evaluate((e: HTMLImageElement) => e.naturalWidth))
        .toBeGreaterThan(0);
    expect(exactLookups).toBe(warmExact);
    expect(recoveryReads).toBe(warmRecovery);
});
