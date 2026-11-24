import {
    expect,
    test,
    type APIRequestContext,
    type Page,
} from '@playwright/test';
import {
    backend,
    cardAction,
    chooseTv,
    fillTvField,
    moreAction,
    nav,
    start,
    xtream,
} from './helpers';
import { connect, headers, put, server, snapshot } from './library-fixtures';
import type { UserData } from '@iptvnator/tv/util';

async function pendingWatch(
    page: Page,
    request: APIRequestContext,
    holdHome = false
) {
    expect(
        (await request.delete(`${server}/v1/playlists`, { headers })).ok()
    ).toBe(true);
    const sourceId = 'synthetic-watch-order';
    await put(request, sourceId, {
        serverUrl: xtream,
        username: 'user1',
        password: 'pass1',
    });
    await start(page);
    let hold = false,
        reads = 0;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
        release = resolve;
    });
    let homeReads = 0;
    let holdCatalog = false;
    let releaseHome!: () => void;
    const homeGate = new Promise<void>((resolve) => {
        releaseHome = resolve;
    });
    await page.route(`${backend}/xtream?**`, async (route) => {
        const action = new URL(route.request().url()).searchParams.get(
            'action'
        );
        if (holdCatalog && action === 'get_live_categories') {
            homeReads++;
            await homeGate;
            return route
                .fulfill({ json: { payload: [] } })
                .catch(() => undefined);
        }
        if (action === 'get_vod_streams')
            return route.fulfill({
                json: {
                    payload: [
                        {
                            stream_id: '0042',
                            name: 'Synthetic movie',
                            year: '2020',
                        },
                    ],
                },
            });
        if (action !== 'get_vod_info') return route.fallback();
        if (hold) {
            reads++;
            await gate;
        }
        await route
            .fulfill({
                json: {
                    payload: {
                        info: { tmdb_id: 100, year: '2020' },
                        movie_data: {
                            stream_id: 42,
                            container_extension: 'mp4',
                        },
                    },
                },
            })
            .catch(() => undefined);
    });
    await fillTvField(page.getByLabel('IPTVnator backend URL'), backend);
    await page.getByRole('button', { name: 'Check and connect' }).click();
    const pane = await connect(page);
    await chooseTv(page, 'Favorites', 'shared');
    await expect(
        pane
            .getByRole('region', { name: 'Shared favorites' })
            .getByRole('status')
    ).toHaveText('Synced');
    const address = page.url();
    await page.route(address, (route) =>
        route.fulfill({ contentType: 'text/html', body: '<!doctype html>' })
    );
    try {
        await page.goto(address);
    } finally {
        await page.unroute(address);
    }
    await page.evaluate(async (sourceId) => {
        const db = await new Promise<IDBDatabase>((resolve) => {
            const r = indexedDB.open('iptvnator-tv-user-data');
            r.onsuccess = () => resolve(r.result);
        });
        await new Promise<void>((resolve, reject) => {
            const tx = db.transaction('state', 'readwrite'),
                store = tx.objectStore('state'),
                r = store.get('user');
            r.onsuccess = () => {
                const saved = r.result as { data: UserData };
                const source = saved.data.sources.find(
                    (s) => s.libraryId === sourceId
                )!;
                const item = {
                    id: JSON.stringify([source.id, 'xtream', 'movie', '42']),
                    sourceId: source.id,
                    providerId: '42',
                    kind: 'movie' as const,
                    title: 'Synthetic movie',
                    raw: {
                        tmdb_id: 100,
                        year: '2020',
                        sharedFavoriteIncarnation:
                            saved.data.sharedFavoriteContexts[sourceId]
                                .sourceIncarnation,
                    },
                };
                const progress = {
                    item,
                    seconds: 75,
                    duration: 300,
                    updated: 1,
                };
                saved.data.history = [progress];
                saved.data.positions = { [item.id]: progress };
                store.put(saved, 'user');
            };
            tx.oncomplete = () => {
                db.close();
                resolve();
            };
            tx.onerror = () =>
                reject(Error('Synthetic watch-order seed failed'));
        });
    }, sourceId);
    holdCatalog = holdHome;
    await page.goto(address);
    const id = (await snapshot(page)).history[0].item.id;
    await nav(page, 'Movies');
    hold = true;
    await page.locator('.poster-card').first().click();
    await expect.poll(() => reads).toBe(1);
    await moreAction(page, 'Reset progress');
    await expect.poll(() => reads).toBe(2);
    return { id, release, releaseHome, homeReads: () => homeReads };
}

test('watch actions on padded and canonical Xtream IDs keep their click order across views', async ({
    page,
    request,
}) => {
    const { id, release } = await pendingWatch(page, request);
    try {
        await nav(page, 'History');
        await cardAction(
            page,
            page.locator('.resume-card').first(),
            'Mark as watched'
        );
        release();
        await expect
            .poll(async () => (await snapshot(page)).positions[id].revision)
            .toBe(2);
        expect((await snapshot(page)).positions[id].watched).toBe(true);
        expect(Object.keys((await snapshot(page)).positions)).toEqual([id]);
    } finally {
        release();
    }
});

test('Home completes its catalog load after a prior detail watch action resolves', async ({
    page,
    request,
}) => {
    const { id, release, releaseHome, homeReads } = await pendingWatch(
        page,
        request,
        true
    );
    try {
        const previousReads = homeReads();
        await page
            .getByRole('navigation')
            .getByRole('button', { name: 'Home', exact: true })
            .click();
        await expect.poll(homeReads).toBeGreaterThan(previousReads);
        const films = page.getByRole('heading', { name: /^Films ·/ });
        await expect(films).toHaveCount(0);
        release();
        await expect
            .poll(async () => (await snapshot(page)).positions[id].revision)
            .toBe(1);
        releaseHome();
        await expect(films).toBeVisible();
    } finally {
        release();
        releaseHome();
    }
});
