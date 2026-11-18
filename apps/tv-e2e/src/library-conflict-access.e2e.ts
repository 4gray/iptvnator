import { expect, test } from '@playwright/test';
import { favoriteAddressKey } from '@iptvnator/shared/interfaces/favorites-sync';
import { backend, fillTvField, nav, start, xtream } from './helpers';
import { connect, headers, put, server, snapshot } from './library-fixtures';
import type { UserData } from '@iptvnator/tv/util';

for (const choice of ['Keep server choice', 'Use this TV’s choice'])
    test(`${choice} retains unresolved edits while access is refused and retries after verification`, async ({
        page,
        request,
    }) => {
        expect(
            (await request.delete(`${server}/v1/playlists`, { headers })).ok()
        ).toBe(true);
        await put(request, 'synthetic-conflict', {
            serverUrl: xtream,
            username: 'user1',
            password: 'pass1',
        });
        const { instanceId } = await (
            await request.get(`${server}/v1/instance`)
        ).json();
        const auth = { ...headers, 'x-iptvnator-instance-id': instanceId };
        const context = await (
            await request.get(
                `${server}/v1/favorites/sources/synthetic-conflict`,
                { headers: auth }
            )
        ).json();
        const address = {
            instanceId,
            scope: 'shared' as const,
            sourceId: 'synthetic-conflict',
            sourceIncarnation: context.sourceIncarnation,
            content: {
                provider: 'xtream' as const,
                kind: 'movie' as const,
                id: '42',
            },
        };
        for (const expectedRevision of [0, 1])
            expect(
                (
                    await request.post(`${server}/v1/favorites/operations`, {
                        headers: auth,
                        data: {
                            address,
                            operation: {
                                operationId: `synthetic-remote-${context.sourceIncarnation}-${expectedRevision}`,
                                deviceId: 'synthetic-remote',
                                expectedRevision,
                                member: true,
                                snapshot: {
                                    title: `Synthetic remote ${expectedRevision}`,
                                    tmdbId: '100',
                                },
                            },
                        },
                    })
                ).ok()
            ).toBe(true);
        await start(page);
        await fillTvField(page.getByLabel('IPTVnator backend URL'), backend);
        await page.getByRole('button', { name: 'Check and connect' }).click();
        await connect(page);
        await expect
            .poll(async () =>
                (await snapshot(page)).sources.some(
                    (source) => source.libraryId === address.sourceId
                )
            )
            .toBe(true);
        const key = favoriteAddressKey(address);
        const app = page.url();
        await page.route(app, (route) =>
            route.fulfill({ contentType: 'text/html', body: '<html></html>' })
        );
        await page.reload();
        await page.evaluate(
            async ({ address, key, context }) => {
                const db = await new Promise<IDBDatabase>((resolve) => {
                    const request = indexedDB.open('iptvnator-tv-user-data');
                    request.onsuccess = () => resolve(request.result);
                });
                await new Promise<void>((resolve, reject) => {
                    const tx = db.transaction('state', 'readwrite'),
                        store = tx.objectStore('state'),
                        request = store.get('user');
                    request.onsuccess = () => {
                        const saved = request.result as { data: UserData };
                        const source = saved.data.sources.find(
                            (source) => source.libraryId === address.sourceId
                        )!;
                        saved.data.favoritesMode = 'shared';
                        saved.data.favoritesConsent = 'synthetic-consent';
                        saved.data.favoritesDeviceId = 'synthetic-device';
                        saved.data.sharedFavoriteContexts = {
                            [address.sourceId]: context,
                        };
                        const snapshot = {
                            title: 'Synthetic conflict movie',
                            tmdbId: '100',
                        };
                        saved.data.sharedFavorites = {
                            [key]: {
                                address,
                                media: {
                                    id: 'synthetic-movie',
                                    sourceId: source.id,
                                    providerId: '42',
                                    kind: 'movie',
                                    title: snapshot.title,
                                    raw: { sharedFavoriteHints: snapshot },
                                },
                                record: {
                                    base: {
                                        revision: 1,
                                        member: true,
                                        snapshot,
                                    },
                                    state: {
                                        revision: 1,
                                        member: false,
                                        snapshot,
                                    },
                                    conflict: {
                                        revision: 2,
                                        member: true,
                                        snapshot,
                                    },
                                    pending: [
                                        {
                                            address,
                                            consentGeneration:
                                                'synthetic-consent',
                                            operation: {
                                                operationId:
                                                    'synthetic-local-pending',
                                                deviceId: 'synthetic-device',
                                                expectedRevision: 1,
                                                member: false,
                                                snapshot,
                                            },
                                        },
                                    ],
                                },
                            },
                        };
                        store.put(saved, 'user');
                    };
                    tx.oncomplete = () => resolve();
                    tx.onerror = tx.onabort = () =>
                        reject(Error('Synthetic conflict seed failed'));
                });
                db.close();
            },
            { address, key, context }
        );
        await page.unroute(app);
        let refused = true;
        await page.route(`${server}/v1/favorites/**`, (route) =>
            refused
                ? route.fulfill({
                      status: 403,
                      json: {
                          error: 'access_denied',
                          message: 'Synthetic access refusal',
                      },
                  })
                : route.continue()
        );
        await page.reload();
        await nav(page, 'Settings');
        await page.getByRole('tab', { name: 'Library & sync' }).click();
        await expect
            .poll(
                async () =>
                    (await snapshot(page)).library?.favoritesAccessRefused
            )
            .toBe(true);
        const before = (await snapshot(page)).sharedFavorites[key].record;
        await page.getByRole('button', { name: choice, exact: true }).click();
        await expect(page.getByRole('alert')).toBeVisible();
        expect((await snapshot(page)).sharedFavorites[key].record).toEqual(
            before
        );
        refused = false;
        await page.getByRole('button', { name: choice, exact: true }).click();
        await expect
            .poll(
                async () =>
                    (await snapshot(page)).sharedFavorites[key].record.conflict
            )
            .toBeUndefined();
        expect(
            (await snapshot(page)).sharedFavorites[key].record.state.member
        ).toBe(choice === 'Keep server choice');
    });
