import { expect, test } from '@playwright/test';
import { backend, chooseTv, fillTvField, nav, start, xtream } from './helpers';
import { connect, headers, put, server, snapshot } from './library-fixtures';
import type { UserData } from '@iptvnator/tv/util';

test('bulk import keeps conflicting titles and retired source favorites local', async ({
    page,
    request,
}) => {
    expect(
        (await request.delete(`${server}/v1/playlists`, { headers })).ok()
    ).toBe(true);
    const sourceId = 'synthetic-import-identity';
    const connection = {
        serverUrl: xtream,
        username: 'user1',
        password: 'pass1',
    };
    await put(request, sourceId, connection);
    await start(page);
    await fillTvField(page.getByLabel('IPTVnator backend URL'), backend);
    await page.getByRole('button', { name: 'Check and connect' }).click();
    await connect(page);
    const instanceId = (await snapshot(page)).library!.instanceId;
    const favoriteHeaders = {
        ...headers,
        'x-iptvnator-instance-id': instanceId,
    };
    async function incarnation() {
        const response = await request.get(
            `${server}/v1/favorites/sources/${sourceId}`,
            { headers: favoriteHeaders }
        );
        expect(response.ok()).toBe(true);
        return (await response.json()).sourceIncarnation as string;
    }
    const retired = await incarnation();
    expect(
        (
            await request.delete(`${server}/v1/playlists/${sourceId}`, {
                headers,
            })
        ).ok()
    ).toBe(true);
    await put(request, sourceId, connection);
    const current = await incarnation();
    expect(current).not.toBe(retired);
    await page.addInitScript(() => {
        const writes: number[] = [];
        Object.defineProperty(window, 'syntheticFavoriteImportWrites', {
            value: writes,
        });
        const put = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function (
            value: unknown,
            key?: IDBValidKey
        ) {
            if (this.name === 'state' && key === 'user') {
                const data = (value as { data: UserData }).data;
                const pending = Object.values(data.sharedFavorites).reduce(
                    (total, entry) =>
                        total + (entry.importOperations?.length ?? 0),
                    0
                );
                if (pending > (writes.at(-1) ?? 0)) writes.push(pending);
            }
            return put.call(this, value, key);
        };
    });
    const address = page.url();
    await page.route(address, (route) =>
        route.fulfill({ contentType: 'text/html', body: '<!doctype html>' })
    );
    try {
        await page.goto(address);
    } finally {
        await page.unroute(address);
    }
    await page.evaluate(
        async ({ sourceId, retired, current }) => {
            const db = await new Promise<IDBDatabase>((resolve) => {
                const r = indexedDB.open('iptvnator-tv-user-data');
                r.onsuccess = () => resolve(r.result);
            });
            await new Promise<void>((resolve, reject) => {
                const tx = db.transaction('state', 'readwrite');
                const store = tx.objectStore('state');
                const r = store.get('user');
                r.onsuccess = () => {
                    const saved = r.result as { data: UserData };
                    const source = saved.data.sources.find(
                        (s) => s.libraryId === sourceId
                    )!;
                    saved.data.favorites = [100, 200].map((tmdb) => ({
                        id: `synthetic-archived-movie-${tmdb}`,
                        sourceId: source.id,
                        providerId: '42',
                        kind: 'movie',
                        title: `Synthetic movie ${tmdb}`,
                        raw: {
                            stream_id: 42,
                            tmdb_id: tmdb,
                            localFavoriteHints: { tmdbId: String(tmdb) },
                        },
                    }));
                    saved.data.favorites.push(
                        {
                            id: 'synthetic-current-film',
                            sourceId: source.id,
                            providerId: '45',
                            kind: 'movie',
                            title: 'Synthetic current movie',
                            raw: {
                                stream_id: 45,
                                tmdb_id: 300,
                                sharedFavoriteIncarnation: current,
                            },
                        },
                        {
                            id: 'synthetic-archived-tracked',
                            sourceId: source.id,
                            providerId: '43',
                            kind: 'movie',
                            title: 'Synthetic archived movie',
                            raw: {
                                stream_id: 43,
                                sharedFavoriteIncarnation: retired,
                                sharedFavoriteEditIncarnation: current,
                            },
                        },
                        {
                            id: 'synthetic-archived-edit',
                            sourceId: source.id,
                            providerId: '44',
                            kind: 'movie',
                            title: 'Synthetic archived edit',
                            raw: {
                                stream_id: 44,
                                sharedFavoriteEditIncarnation: retired,
                            },
                        }
                    );
                    store.put(saved, 'user');
                };
                tx.oncomplete = () => {
                    db.close();
                    resolve();
                };
                tx.onerror = () =>
                    reject(Error('Synthetic favorites seed failed'));
            });
        },
        { sourceId, retired, current }
    );
    await page.goto(address);
    await nav(page, 'Settings');
    await page
        .getByRole('tab', { name: 'Library & sync', exact: false })
        .click();
    await chooseTv(page, 'Favorites', 'shared');
    await page.getByRole('button', { name: 'Upload TV favorites' }).click();
    const sharing = page.getByRole('region', { name: 'Shared favorites' });
    await expect(sharing.getByRole('status')).toContainText(
        '3 TV favorites kept local'
    );
    const data = await snapshot(page);
    expect(data.favorites).toHaveLength(5);
    expect(
        await page.evaluate(() =>
            Reflect.get(window, 'syntheticFavoriteImportWrites')
        )
    ).toEqual([2]);
    const response = await request.get(
        `${server}/v1/favorites/sources/${sourceId}/items`,
        {
            headers: favoriteHeaders,
        }
    );
    const entries = (await response.json()).entries;
    expect(entries).toHaveLength(2);
    expect(
        entries
            .map(
                (entry: { state: { snapshot: { tmdbId: string } } }) =>
                    entry.state.snapshot.tmdbId
            )
            .sort()
    ).toEqual(['100', '300']);
    await page.route(`${server}/v1/favorites/**`, (route) =>
        route.fulfill({ status: 503 })
    );
    await nav(page, 'Favorites');
    await page
        .locator('.poster-card')
        .filter({ hasText: 'Synthetic archived movie' })
        .click();
    await page.locator('[data-focus="favorite"]').click();
    await expect
        .poll(async () =>
            (await snapshot(page)).favorites.some(
                ({ id }) => id === 'synthetic-archived-tracked'
            )
        )
        .toBe(false);
    expect(
        await (
            await request.get(
                `${server}/v1/favorites/sources/${sourceId}/items`,
                { headers: favoriteHeaders }
            )
        ).json()
    ).toEqual({ entries });
});
