import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { useFavoritesSync } from '@iptvnator/tv/feature';
import { favoriteContextKey } from '@iptvnator/tv/data-access';
import {
    a,
    aId,
    bId,
    media,
    server,
    setup,
    signal,
} from './profile-runtime-fixture';
import { address, context, liveItem, source } from './favorites-fixture';
import { identity } from '@iptvnator/tv/util';
import { favoriteAddressKey } from '@iptvnator/shared/interfaces/favorites-sync';

for (const rollback of [false, true])
    test(`favorites projection ${rollback ? 'rollback' : 'memo'} preserves named scope, local mode and Default`, async (t) => {
        server(t);
        const { storage, repo, library } = await setup(t);
        const item = media('Named local');
        const shared = {
            ...liveItem,
            id: identity(source, 'live', '43'),
            providerId: '43',
            title: 'Named shared',
        };
        const row = (
            scope: typeof address.scope,
            member: boolean,
            favorite: typeof shared
        ) => ({
            address: {
                ...address,
                scope,
                content: { ...address.content, id: favorite.providerId },
            },
            record: {
                base: { revision: 1, member },
                state: { revision: 1, member },
                pending: [],
            },
            media: favorite,
        });
        const removal = row(a.scope, false, item);
        const named = row(a.scope, true, shared);
        await storage.updateProfileState(library, a, (state) => ({
            ...state,
            favorites: [item],
            favoritesMode: 'shared',
            favoritesConsent: 'named-consent',
            sharedFavoriteContexts: {
                [favoriteContextKey(
                    library.instanceId,
                    context.sourceId,
                    a.scope
                )]: context,
            },
            sharedFavorites: {
                [favoriteAddressKey(removal.address)]: removal,
                [favoriteAddressKey(named.address)]: named,
            },
        }));
        const dom = new JSDOM('<div id="root"></div>', {
            url: 'https://tv.test',
        });
        if (rollback)
            dom.window.localStorage.setItem(
                'iptvnator.tv.disableFavoritesProjection',
                '1'
            );
        const previous = {
            document: globalThis.document,
            window: globalThis.window,
        };
        Object.assign(globalThis, {
            document: dom.window.document,
            window: dom.window,
        });
        const root = document.getElementById('root')!;
        let viewSignal = signal();
        let result!: ReturnType<typeof useFavoritesSync>;
        function View({ playing }: { playing: boolean }) {
            result = useFavoritesSync(
                {
                    data: repo.data,
                    repo: { current: repo },
                    storageReady: false,
                    namedProfile: repo.isNamedProfile,
                    viewSignal,
                } as Parameters<typeof useFavoritesSync>[0],
                playing
            );
            return null;
        }
        try {
            await act(() => render(h(View, { playing: false }), root));
            assert.deepEqual(
                result.bindings.favoriteItems().map((item) => item.title),
                ['Default']
            );
            const first = result.bindings.favoriteItems();
            const firstCounts = result.counts;
            await act(() => render(h(View, { playing: true }), root));
            if (rollback) {
                assert.notStrictEqual(result.bindings.favoriteItems(), first);
                assert.notStrictEqual(result.counts, firstCounts);
                assert.deepEqual(result.bindings.favoriteItems(), first);
                assert.deepEqual(result.counts, firstCounts);
            } else {
                assert.strictEqual(result.bindings.favoriteItems(), first);
                assert.strictEqual(result.counts, firstCounts);
            }

            await repo.activateProfile(aId, '1234', signal(), () => undefined);
            viewSignal = signal();
            await act(() => render(h(View, { playing: false }), root));
            assert.deepEqual(
                result.bindings.favoriteItems().map((item) => item.title),
                ['Named shared']
            );
            assert.equal(result.counts.members, 1);
            assert.notStrictEqual(result.bindings.favoriteItems(), first);
            await repo.update((data) => ({
                ...data,
                favoritesMode: 'local',
                favoritesConsent: '',
            }));
            await act(() => render(h(View, { playing: false }), root));
            assert.deepEqual(
                result.bindings.favoriteItems().map((item) => item.title),
                ['Named local']
            );
            await repo.activateProfile(bId, '', signal(), () => undefined);
            viewSignal = signal();
            await act(() => render(h(View, { playing: false }), root));
            assert.deepEqual(result.bindings.favoriteItems(), []);
            await repo.returnToDefault(() => undefined);
            viewSignal = signal();
            await act(() => render(h(View, { playing: false }), root));
            assert.deepEqual(
                result.bindings.favoriteItems().map((item) => item.title),
                ['Default']
            );
            assert.notStrictEqual(result.bindings.favoriteItems(), first);
        } finally {
            await act(() => render(null, root));
            Object.assign(globalThis, previous);
            dom.window.close();
        }
    });
