import { expect, test } from '@playwright/test';
import { addSource, moreAction, nav, start } from './helpers';
import { snapshot } from './library-fixtures';
import type { Media, UserData } from '@iptvnator/tv/util';

test('watching an unresolved series does not change either conflicting historical identity', async ({
    page,
}) => {
    await start(page);
    await page.route('**/xtream?**', async (route) => {
        const action = new URL(route.request().url()).searchParams.get(
            'action'
        );
        if (action === 'get_series')
            return route.fulfill({
                json: {
                    payload: [
                        {
                            series_id: 42,
                            name: 'Synthetic unresolved series',
                            tmdb: 90,
                        },
                    ],
                },
            });
        if (action === 'get_series_info')
            return route.fulfill({
                json: {
                    payload: {
                        info: { name: 'Synthetic unresolved series', tmdb: 90 },
                        episodes: {
                            '1': [
                                {
                                    id: 71,
                                    season: 1,
                                    episode_num: 1,
                                    title: 'Synthetic unresolved episode',
                                    container_extension: 'mp4',
                                },
                            ],
                        },
                    },
                },
            });
        return route.fallback();
    });
    await addSource(page, 'xtream', { name: 'Synthetic identity portal' });
    const ids = await page.evaluate(async () => {
        const db = await new Promise<IDBDatabase>((resolve) => {
            const r = indexedDB.open('iptvnator-tv-user-data');
            r.onsuccess = () => resolve(r.result);
        });
        const ids: string[] = [];
        await new Promise<void>((resolve, reject) => {
            const tx = db.transaction('state', 'readwrite');
            const store = tx.objectStore('state');
            const r = store.get('user');
            r.onsuccess = () => {
                const saved = r.result as { data: UserData };
                const source = saved.data.sources[0];
                const base = JSON.stringify([
                    source.id,
                    'xtream',
                    'episode',
                    '42:1:71',
                ]);
                const progress = ['2020', '2021'].map((releaseYear, index) => {
                    const parent: Media = {
                        id: JSON.stringify([
                            source.id,
                            'xtream',
                            'series',
                            '42',
                        ]),
                        providerId: '42',
                        sourceId: source.id,
                        kind: 'series',
                        title: 'Synthetic historical series',
                        raw: {
                            localFavoriteHints: { tmdbId: '90', releaseYear },
                        },
                    };
                    const item: Media = {
                        id: index ? 'synthetic-other-viewing-record' : base,
                        providerId: '71',
                        sourceId: source.id,
                        kind: 'episode',
                        title: 'Synthetic historical episode',
                        parentId: parent.id,
                        parentSeries: parent,
                        season: 1,
                        episode: 1,
                        raw: {},
                    };
                    ids.push(item.id);
                    return {
                        item,
                        seconds: index ? 25 : 99,
                        duration: 100,
                        updated: index + 1,
                        watched: index === 0,
                    };
                });
                saved.data.history = progress;
                saved.data.positions = Object.fromEntries(
                    progress.map((entry) => [entry.item.id, entry])
                );
                store.put(saved, 'user');
            };
            tx.oncomplete = () => resolve();
            tx.onerror = tx.onabort = () =>
                reject(new Error('Synthetic identity seed failed'));
        });
        db.close();
        return ids;
    });
    await page.reload();
    await nav(page, 'Series');
    await page.locator('.poster-card').first().click();
    const item = page.locator('.episode').first();
    await expect(item).toHaveClass(/unwatched/);
    await item.focus();
    await moreAction(page, 'Mark watched', '[data-focus="episode-options"]');
    await expect(item).toHaveClass(/\bwatched\b/);
    await item.focus();
    await moreAction(page, 'Reset progress', '[data-focus="episode-options"]');
    await expect(item).toHaveClass(/unwatched/);
    const saved = await snapshot(page);
    expect(saved.positions[ids[0]]).toMatchObject({
        seconds: 99,
        watched: true,
        updated: 1,
    });
    expect(saved.positions[ids[1]]).toMatchObject({
        seconds: 25,
        watched: false,
        updated: 2,
    });
    expect(
        Object.values(saved.positions).some(
            (entry) => !ids.includes(entry.item.id) && entry.reset
        )
    ).toBe(true);
});

test('unnumbered episode watch actions for a reused series ID keep the original title progress intact', async ({
    page,
}) => {
    await start(page);
    let seriesId = '';
    await page.route('**/xtream?**', async (route) => {
        const action = new URL(route.request().url()).searchParams.get(
            'action'
        );
        if (action !== 'get_series' && action !== 'get_series_info')
            return route.fallback();
        const response = await route.fetch();
        const body = await response.json();
        if (action === 'get_series') {
            const first = body.payload[0];
            seriesId = String(first.series_id);
            body.payload = [
                {
                    ...first,
                    name: 'Synthetic replacement series',
                    tmdb: undefined,
                    tmdb_id: undefined,
                },
            ];
        } else {
            body.payload.info = {
                ...body.payload.info,
                name: 'Synthetic replacement series',
                tmdb: 200,
                tmdb_id: 200,
            };
            body.payload.episodes = {
                '1': [
                    {
                        id: 71,
                        season: 1,
                        episode_num: undefined,
                        title: 'Synthetic replacement episode',
                        container_extension: 'mp4',
                    },
                    {
                        id: 72,
                        season: 1,
                        episode_num: 2,
                        title: 'Synthetic next episode',
                        container_extension: 'mp4',
                    },
                ],
            };
        }
        await route.fulfill({ response, json: body });
    });
    await addSource(page, 'xtream', { name: 'Synthetic identity portal' });
    await nav(page, 'Series');
    await expect(page.locator('.poster-card')).toHaveCount(1);
    expect(seriesId).not.toBe('');
    const oldId = await page.evaluate(async (seriesId) => {
        const db = await new Promise<IDBDatabase>((resolve) => {
            const request = indexedDB.open('iptvnator-tv-user-data');
            request.onsuccess = () => resolve(request.result);
        });
        let id = '';
        await new Promise<void>((resolve, reject) => {
            const tx = db.transaction('state', 'readwrite');
            const store = tx.objectStore('state');
            const request = store.get('user');
            request.onsuccess = () => {
                const saved = request.result as { data: UserData };
                const source = saved.data.sources[0];
                const parent: Media = {
                    id: JSON.stringify([
                        source.id,
                        'xtream',
                        'series',
                        seriesId,
                    ]),
                    sourceId: source.id,
                    providerId: seriesId,
                    kind: 'series',
                    title: 'Synthetic original series',
                    raw: { localFavoriteHints: { tmdbId: '100' } },
                };
                id = JSON.stringify([
                    source.id,
                    'xtream',
                    'episode',
                    `${seriesId}:1:71`,
                ]);
                const item: Media = {
                    id,
                    sourceId: source.id,
                    providerId: '71',
                    kind: 'episode',
                    parentId: parent.id,
                    parentSeries: parent,
                    seriesTitle: parent.title,
                    season: 1,
                    episode: 1,
                    title: 'Synthetic original episode',
                    raw: { container_extension: 'mp4' },
                };
                const progress = {
                    item,
                    seconds: 99,
                    duration: 100,
                    watched: true,
                    updated: 1,
                };
                saved.data.history = [progress];
                saved.data.positions = { [id]: progress };
                store.put(saved, 'user');
            };
            tx.oncomplete = () => resolve();
            tx.onerror = tx.onabort = () =>
                reject(new Error('Synthetic progress seed failed'));
        });
        db.close();
        return id;
    }, seriesId);
    await page.reload();
    await nav(page, 'Series');
    await page.locator('.poster-card').first().click();
    const first = page.locator('.episode').first();
    await expect(first).toContainText('Synthetic replacement episode');
    await expect(first).toHaveClass(/unwatched/);
    await first.focus();
    await moreAction(page, 'Mark watched', '[data-focus="episode-options"]');
    await expect(first).toHaveClass(/\bwatched\b/);
    await first.focus();
    await moreAction(page, 'Reset progress', '[data-focus="episode-options"]');
    await expect(first).toHaveClass(/unwatched/);
    const saved = await snapshot(page);
    expect(saved.positions[oldId]).toMatchObject({
        seconds: 99,
        watched: true,
        updated: 1,
    });
    expect(
        Object.values(saved.positions).some(
            (entry) => entry.item.id !== oldId && entry.reset
        )
    ).toBe(true);
});
