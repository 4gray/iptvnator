import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    UserDataRepository,
    mergeFavoriteSource,
    resolveFavoriteEntries,
} from '@iptvnator/tv/data-access';
import { initialData, type Source } from '@iptvnator/tv/util';
import {
    favoriteAddressKey,
    m3uFavoriteReference,
    type FavoriteAddress,
} from '@iptvnator/shared/interfaces/favorites-sync';

test('unchanged favorite polls do not rewrite a stored large playlist; changed media and scopes still persist', async () => {
    const source: Source = {
        id: 'synthetic-source',
        libraryId: 'synthetic-library',
        name: 'Synthetic playlist',
        provider: 'm3u',
        url: 'https://playlist.example',
        m3uItems: Array.from({ length: 10000 }, (_, index) => ({
            name: `Synthetic channel ${index}`,
            url: `https://media.example/stream-${index}`,
        })),
    };
    const context = {
        provider: 'm3u' as const,
        sourceId: source.libraryId!,
        sourceIncarnation: 'first',
    };
    const address: FavoriteAddress = {
        instanceId: 'synthetic-server',
        scope: 'shared',
        sourceId: context.sourceId,
        sourceIncarnation: context.sourceIncarnation,
        content: await m3uFavoriteReference('https://media.example/stream-0'),
    };
    const entries = [
        {
            address,
            state: {
                revision: 1,
                member: true,
                snapshot: { title: 'Synthetic channel' },
            },
        },
    ];
    const media = await resolveFavoriteEntries(source, entries);
    const seed = mergeFavoriteSource(
        {
            ...initialData(),
            sources: [source],
            favoritesMode: 'shared',
            favoritesConsent: 'synthetic-consent',
            library: {
                instanceId: address.instanceId,
                url: 'https://library.example',
                token: '',
                lastSync: 0,
                originals: {},
            },
        },
        source,
        context,
        entries,
        media
    );
    let writes = 0;
    let notifications = 0;
    const repo = new UserDataRepository(
        {
            read: async () => seed,
            write: async () => {
                writes++;
            },
        },
        () => {
            notifications++;
        }
    );
    await repo.load();
    await repo.update((data) => data);
    await repo.update((data) =>
        mergeFavoriteSource(data, source, { ...context }, entries, undefined)
    );
    await repo.update((data) =>
        mergeFavoriteSource(
            data,
            source,
            { ...context },
            entries,
            new Map(
                [...media].map(([key, item]) => [
                    key,
                    { ...item, raw: { ...item.raw } },
                ])
            )
        )
    );
    assert.equal(writes, 0);
    assert.equal(notifications, 1);
    assert.equal(repo.data, seed);
    const key = favoriteAddressKey(address);
    const updated = { ...media.get(key)!, title: 'Synthetic updated channel' };
    await repo.update((data) =>
        mergeFavoriteSource(
            data,
            source,
            context,
            entries,
            new Map([[key, updated]])
        )
    );
    assert.equal(writes, 1);
    assert.equal(repo.data.sharedFavorites[key].media?.title, updated.title);
    await repo.update((data) =>
        mergeFavoriteSource(
            data,
            source,
            { ...context, sourceIncarnation: 'second' },
            [],
            new Map()
        )
    );
    assert.equal(writes, 2);
    assert.equal(
        repo.data.sharedFavoriteContexts[context.sourceId].sourceIncarnation,
        'second'
    );
});
