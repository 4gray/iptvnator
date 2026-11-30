import { expect, test } from '@playwright/test';
import {
    backend,
    chooseTv,
    fillTvField,
    moreAction,
    nav,
    start,
    xtream,
} from './helpers';
import { connect, headers, put, server, snapshot } from './library-fixtures';
import type { UserData } from '@iptvnator/tv/util';

test('a queued old checkpoint keeps its owner when a replacement watch action and retry commit', async ({
    page,
    request,
}) => {
    expect(
        (await request.delete(`${server}/v1/playlists`, { headers })).ok()
    ).toBe(true);
    const sourceId = 'synthetic-checkpoint-owner';
    const fields = { serverUrl: xtream, username: 'user1', password: 'pass1' };
    await put(request, sourceId, fields);
    await start(page);
    await page.route(`${backend}/xtream?**`, (route) => {
        const action = new URL(route.request().url()).searchParams.get(
            'action'
        );
        const movie = {
            stream_id: 42,
            name: 'Synthetic replacement movie',
            tmdb_id: 100,
            year: '2020',
            container_extension: 'mp4',
        };
        if (action === 'get_vod_streams')
            return route.fulfill({ json: { payload: [movie] } });
        if (action === 'get_vod_info')
            return route.fulfill({
                json: { payload: { info: movie, movie_data: movie } },
            });
        return route.fallback();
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
    await nav(page, 'Movies');
    await page.locator('.poster-card').first().click();
    await expect(page.locator('[data-focus="detail-more"]')).toBeVisible();
    await page.evaluate((sourceId) => {
        const state = window as unknown as {
            ownerHeld?: boolean;
            releaseOwner?: () => void;
        };
        const put = IDBObjectStore.prototype.put;
        const assign = Object.getOwnPropertyDescriptor(
            IDBTransaction.prototype,
            'oncomplete'
        )!.set!;
        IDBObjectStore.prototype.put = function (value, key) {
            const data = value.data as UserData;
            const source = data?.sources.find((s) => s.libraryId === sourceId);
            if (key === 'user' && source?.name === 'Synthetic renamed source') {
                IDBObjectStore.prototype.put = put;
                const item = {
                    id: JSON.stringify([source.id, 'xtream', 'movie', '42']),
                    sourceId: source.id,
                    providerId: '42',
                    kind: 'movie' as const,
                    title: 'Synthetic old movie',
                    raw: {
                        tmdb_id: 200,
                        year: '2020',
                        sharedFavoriteIncarnation:
                            data.sharedFavoriteContexts[sourceId]
                                .sourceIncarnation,
                    },
                };
                const checkpoint = {
                    item,
                    seconds: 75,
                    duration: 300,
                    updated: 1,
                };
                data.positions = { [item.id]: checkpoint };
                data.history = [checkpoint];
                Object.defineProperty(this.transaction, 'oncomplete', {
                    configurable: true,
                    set(callback: (event: Event) => void) {
                        assign.call(this, (event: Event) => {
                            state.ownerHeld = true;
                            state.releaseOwner = () => {
                                state.releaseOwner = undefined;
                                callback.call(this, event);
                            };
                        });
                    },
                });
            }
            return put.call(this, value, key);
        };
    }, sourceId);
    try {
        await put(request, sourceId, {
            ...fields,
            title: 'Synthetic renamed source',
        });
        await nav(page, 'Settings');
        await page
            .getByRole('tab', { name: 'Library & sync', exact: false })
            .click();
        await pane
            .getByRole('button', { name: 'Refresh library now', exact: true })
            .click();
        await expect
            .poll(() =>
                page.evaluate(
                    () =>
                        (window as unknown as { ownerHeld?: boolean }).ownerHeld
                )
            )
            .toBe(true);
        const before = (await snapshot(page)).positions;
        const [id] = Object.keys(before);
        await nav(page, 'Movies');
        await page.locator('.poster-card').first().click();
        await moreAction(page, 'Mark watched');
        await page.evaluate(() =>
            (
                window as unknown as { releaseOwner?: () => void }
            ).releaseOwner?.()
        );
        await expect
            .poll(
                async () =>
                    (await page
                        .getByRole('button', {
                            name: 'Retry viewing status',
                            exact: true,
                        })
                        .isVisible()) ||
                    ((await snapshot(page)).positions[id].revision ?? 0) > 0
            )
            .toBe(true);
        expect((await snapshot(page)).positions).toEqual(before);
        await expect(
            page.getByRole('button', {
                name: 'Retry viewing status',
                exact: true,
            })
        ).toBeVisible();
        await page
            .getByRole('button', { name: 'Retry viewing status', exact: true })
            .click();
        await expect
            .poll(
                async () => Object.keys((await snapshot(page)).positions).length
            )
            .toBe(2);
        const after = (await snapshot(page)).positions;
        expect(after[id]).toEqual(before[id]);
        const replacement = Object.values(after).find(
            (p) => p.item.raw.tmdb_id === 100
        )!;
        expect(replacement.watched).toBe(true);
        expect(replacement.item.id).not.toBe(id);
    } finally {
        await page.evaluate(() =>
            (
                window as unknown as { releaseOwner?: () => void }
            ).releaseOwner?.()
        );
    }
});
