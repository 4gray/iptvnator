import { expect, test } from '@playwright/test';
import {
    backend,
    addSource,
    chooseTv,
    fillTvField,
    moreAction,
    nav,
    start,
    xtream,
} from './helpers';
import { connect, headers, put, server, snapshot } from './library-fixtures';
import type { UserData } from '@iptvnator/tv/util';

for (const mode of ['retired', 'removed', 'restored'])
    for (const action of ['Start over', 'Mark watched', 'Mark unwatched'])
        test(`${action} cannot write a checkpoint queued behind source retirement (${mode})`, async ({
            page,
            request,
        }) => {
            expect(
                (
                    await request.delete(`${server}/v1/playlists`, { headers })
                ).ok()
            ).toBe(true);
            const sourceId = 'synthetic-retiring-watch';
            await put(request, sourceId, {
                serverUrl: xtream,
                username: 'user1',
                password: 'pass1',
            });
            await start(page);
            await page.route(`${backend}/xtream?**`, (route) => {
                const action = new URL(route.request().url()).searchParams.get(
                    'action'
                );
                const movie = {
                    stream_id: 42,
                    name: 'Synthetic movie',
                    tmdb_id: 100,
                    year: '2020',
                    container_extension: 'mp4',
                };
                if (action === 'get_vod_streams')
                    return route.fulfill({ json: { payload: [movie] } });
                if (action === 'get_vod_info')
                    return route.fulfill({
                        json: { payload: { movie_data: movie, info: movie } },
                    });
                return route.fallback();
            });
            await fillTvField(
                page.getByLabel('IPTVnator backend URL'),
                backend
            );
            await page
                .getByRole('button', { name: 'Check and connect' })
                .click();
            if (mode === 'restored')
                await addSource(page, 'xtream', {
                    name: 'Synthetic local original',
                });
            const pane = await connect(page);
            await chooseTv(page, 'Favorites', 'shared');
            await expect(
                pane
                    .getByRole('region', { name: 'Shared favorites' })
                    .getByRole('status')
            ).toHaveText('Synced');
            await page.evaluate(
                async ({ sourceId, watched }) => {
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
                            const item = {
                                id: JSON.stringify([
                                    source.id,
                                    'xtream',
                                    'movie',
                                    '42',
                                ]),
                                sourceId: source.id,
                                providerId: '42',
                                kind: 'movie' as const,
                                title: 'Synthetic movie',
                                raw: {
                                    stream_id: 42,
                                    tmdb_id: 100,
                                    year: '2020',
                                    sharedFavoriteIncarnation:
                                        saved.data.sharedFavoriteContexts[
                                            sourceId
                                        ].sourceIncarnation,
                                },
                            };
                            const progress = {
                                item,
                                seconds: 75,
                                duration: 300,
                                updated: 1,
                                watched,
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
                            reject(Error('Synthetic history seed failed'));
                    });
                },
                { sourceId, watched: action === 'Mark unwatched' }
            );
            await page.reload();
            await nav(page, 'Movies');
            await page.locator('.poster-card').first().click();
            await expect(
                page.locator('[data-focus="detail-more"]')
            ).toBeVisible();
            const beforeData = await snapshot(page);
            const before = beforeData.positions;
            const tvSourceId = beforeData.sources.find(
                (s) => s.libraryId === sourceId
            )!.id;
            if (mode === 'restored')
                expect(beforeData.library!.originals[tvSourceId]).toBeDefined();
            await page.evaluate(
                ({ sourceId, tvSourceId, mode }) => {
                    const state = window as unknown as {
                        retirementHeld?: boolean;
                        releaseRetirement?: () => void;
                    };
                    const original = IDBObjectStore.prototype.put;
                    const assign = Object.getOwnPropertyDescriptor(
                        IDBTransaction.prototype,
                        'oncomplete'
                    )?.set;
                    if (!assign)
                        throw Error('Synthetic retirement gate unavailable');
                    IDBObjectStore.prototype.put = function (value, key) {
                        if (
                            key === 'user' &&
                            (mode === 'retired'
                                ? !value.data.sharedFavoriteContexts[sourceId]
                                : value.data.sources.find(
                                      (s: { id: string; libraryId?: string }) =>
                                          s.id === tvSourceId
                                  )?.libraryId !== sourceId)
                        ) {
                            IDBObjectStore.prototype.put = original;
                            Object.defineProperty(
                                this.transaction,
                                'oncomplete',
                                {
                                    configurable: true,
                                    set(callback: (event: Event) => void) {
                                        assign.call(this, (event: Event) => {
                                            state.retirementHeld = true;
                                            state.releaseRetirement = () => {
                                                state.releaseRetirement =
                                                    undefined;
                                                callback.call(this, event);
                                            };
                                        });
                                    },
                                }
                            );
                        }
                        return original.call(this, value, key);
                    };
                },
                { sourceId, tvSourceId, mode }
            );
            try {
                if (mode === 'retired')
                    await put(request, sourceId, {
                        serverUrl: xtream,
                        username: 'synthetic-replacement',
                        password: 'synthetic-password',
                    });
                else
                    expect(
                        (
                            await request.delete(
                                `${server}/v1/playlists/${sourceId}`,
                                { headers }
                            )
                        ).ok()
                    ).toBe(true);
                await nav(page, 'Settings');
                await page
                    .getByRole('tab', { name: 'Library & sync', exact: false })
                    .click();
                await pane
                    .getByRole('button', {
                        name:
                            mode === 'retired'
                                ? 'Refresh favorites now'
                                : 'Refresh library now',
                        exact: true,
                    })
                    .click();
                await expect
                    .poll(() =>
                        page.evaluate(() =>
                            Boolean(
                                (
                                    window as unknown as {
                                        retirementHeld?: boolean;
                                    }
                                ).retirementHeld
                            )
                        )
                    )
                    .toBe(true);
                await nav(page, 'Movies');
                await page.locator('.poster-card').first().click();
                if (action === 'Start over') {
                    await page
                        .locator('[data-focus="detail-start-over"]')
                        .click();
                } else await moreAction(page, action);
                await page.evaluate(async () => {
                    (
                        window as unknown as { releaseRetirement?: () => void }
                    ).releaseRetirement?.();
                    for (let frame = 0; frame < 3; frame++)
                        await new Promise<void>((resolve) =>
                            requestAnimationFrame(() => resolve())
                        );
                });
                expect((await snapshot(page)).positions).toEqual(before);
                if (mode === 'restored')
                    expect(
                        (await snapshot(page)).sources.find(
                            (s) => s.id === tvSourceId
                        )?.name
                    ).toBe('Synthetic local original');
                if (action !== 'Start over') {
                    await expect(page.getByRole('alert')).toContainText(
                        'Viewing status could not be resolved'
                    );
                    await page
                        .getByRole('button', { name: 'Retry viewing status' })
                        .click();
                    await expect(page.getByRole('alert')).toContainText(
                        'Viewing status could not be resolved'
                    );
                    expect((await snapshot(page)).positions).toEqual(before);
                }
                await expect(
                    page.locator('video[src],video source')
                ).toHaveCount(0);
            } finally {
                await page.evaluate(() =>
                    (
                        window as unknown as { releaseRetirement?: () => void }
                    ).releaseRetirement?.()
                );
            }
        });
