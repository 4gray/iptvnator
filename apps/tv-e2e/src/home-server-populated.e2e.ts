import { expect, test } from '@playwright/test';
import { backend, chooseTv, fillTvField, nav, start, xtream } from './helpers';
import { readNamedState } from './profile-picker-storage';
import { tvOrigins } from '../ports';

test('populated server Home remains responsive and resolves exact saved artwork', async ({
    page,
    request,
}, testInfo) => {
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
    let parentLookups = 0;
    let exactLookups = 0;
    let holdSaved = false;
    let releaseSaved!: () => void;
    const savedGate = new Promise<void>((resolve) => {
        releaseSaved = resolve;
    });
    let holdInitialHome = true;
    let initialHomeHeld = false;
    let releaseInitialHome!: () => void;
    const initialHomeGate = new Promise<void>((resolve) => {
        releaseInitialHome = resolve;
    });
    let holdHome = false;
    let homeHeld = false;
    let releaseHome!: () => void;
    const homeGate = new Promise<void>((resolve) => {
        releaseHome = resolve;
    });
    await page.route('**/catalog?**', async (route) => {
        const url = new URL(route.request().url());
        const result = await route.fetch();
        const ids = url.searchParams.get('ids');
        if (holdInitialHome && !ids) {
            initialHomeHeld = true;
            await initialHomeGate;
        }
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
                    row.stream_icon = exactPoster;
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
    await page.reload();
    await expect(page.locator('.resume-card')).toHaveCount(8, {
        timeout: 20_000,
    });
    await expect(
        page.getByRole('heading', { name: 'Saved films' })
    ).toBeVisible();
    const heartbeat = await page.evaluate(
        () =>
            new Promise<number>((resolve) => {
                const t = performance.now();
                setTimeout(() => resolve(performance.now() - t), 100);
            })
    );
    expect(heartbeat).toBeLessThan(2000);
    // Both Hero and saved/continue card must be able to hydrate exact artwork.
    await expect
        .poll(() => exactLookups, { timeout: 20_000 })
        .toBeGreaterThan(0);
    const card = page.locator('.resume-card').first();
    const art = card.locator('img');
    await expect(art).toHaveAttribute('src', exactPoster);
    await expect
        .poll(() => art.evaluate((e: HTMLImageElement) => e.naturalWidth))
        .toBeGreaterThan(0);
    // Artwork is deliberately independent of the first full catalogue load.
    await expect.poll(() => initialHomeHeld).toBe(true);
    holdInitialHome = false;
    releaseInitialHome();
    // The subsequent held-refresh assertion is about previously loaded rails,
    // not a catalogue that never finished in the first place.
    await expect(
        page.getByRole('heading', { name: /Films/ }).last()
    ).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText('All sources', { exact: true })).toHaveCount(0);
    await expect(
        page.getByRole('combobox', { name: 'Active source' })
    ).toHaveCount(0);
    // A card focus/menu must not discard another verified lookup or start over.
    const lookupsBefore = exactLookups;
    await page.locator('.resume-card').nth(1).focus();
    await expect(art).toHaveAttribute('src', exactPoster);
    await card.click();
    await expect(art).toHaveAttribute('src', exactPoster);
    await page
        .getByRole('dialog')
        .getByRole('button', { name: 'Details', exact: true })
        .click();
    await expect(page.locator('.detail-hero')).toBeVisible();
    holdHome = true;
    try {
        await page.keyboard.press('Escape');
        await expect.poll(() => homeHeld).toBe(true);
        // Real server refresh is blocked: existing Home rails and art must be
        // present immediately with no fresh exact lookup, even on older CPUs.
        await expect(page.locator('.home-page .resume-card')).toHaveCount(8);
        await expect(art).toHaveAttribute('src', exactPoster);
        await expect
            .poll(() => art.evaluate((e: HTMLImageElement) => e.naturalWidth))
            .toBeGreaterThan(0);
        expect(exactLookups).toBe(lookupsBefore);
        await expect(
            page.getByRole('heading', { name: /Films/ }).last()
        ).toBeVisible();
    } finally {
        releaseHome();
    }
    await expect.poll(() => parentLookups).toBeGreaterThan(0);
    const parentBefore = parentLookups;
    holdSaved = true;
    const beforeSaved = exactLookups;
    try {
        await nav(page, 'Favorites');
        const saved = page
            .locator('.poster-card')
            .filter({ hasText: 'Synthetic saved exact title' });
        await expect(saved.locator('img')).toHaveAttribute('src', exactPoster, {
            timeout: 2000,
        });
        expect(
            await saved
                .locator('img')
                .evaluate((e: HTMLImageElement) => e.naturalWidth)
        ).toBeGreaterThan(0);
        await saved.click();
        await expect(
            page.locator('.detail-hero .detail-poster img')
        ).toHaveAttribute('src', exactPoster, { timeout: 2000 });
        await page.keyboard.press('Escape');
        await expect(saved.locator('img')).toHaveAttribute('src', exactPoster, {
            timeout: 2000,
        });
        // Exercise saving separately. A new favorite can legitimately carry
        // a different poster returned by the provider's details request.
        await saved.click();
        await expect(
            page.locator('.detail-hero .detail-poster img')
        ).toHaveAttribute('src', exactPoster);
        // The temporary catalogue projection must not become personal data.
        const toggle = page.locator('[data-focus="favorite"]');
        await expect(toggle).toHaveAttribute('aria-pressed', 'true');
        await toggle.click();
        await expect(toggle).toHaveAttribute('aria-pressed', 'false');
        await toggle.click();
        await expect(toggle).toHaveAttribute('aria-pressed', 'true');
        const user = await readNamedState(page, 'user');
        const stored = user.favorites.find(
            (item) => item.providerId === movieId
        );
        expect(stored).toBeDefined();
        expect(stored?.poster).not.toBe(exactPoster);
        await nav(page, 'History');
        const history = page
            .locator('.history-list .resume-card')
            .filter({ hasText: 'Synthetic saved exact title' });
        await expect(history.locator('img')).toHaveAttribute(
            'src',
            exactPoster,
            { timeout: 2000 }
        );
        const episode = page
            .locator('.history-list .resume-card')
            .filter({ hasText: 'Synthetic parent 0' })
            .first();
        await expect(episode.locator('img')).toHaveAttribute(
            'src',
            parentPoster,
            { timeout: 2000 }
        );
        await page.screenshot({
            path: testInfo.outputPath('saved-artwork.png'),
        });
        expect(parentLookups).toBe(parentBefore);
        expect(exactLookups).toBe(beforeSaved);
        console.log(
            `exact artwork requests across Favorites/detail/back/History: ${exactLookups - beforeSaved}`
        );
    } finally {
        releaseSaved();
    }
    await nav(page, 'Settings');
    await expect(
        page.getByRole('tab', { name: 'Library & sync' })
    ).toBeVisible();
    expect(await page.locator('video[src],video source').count()).toBe(0);
});
