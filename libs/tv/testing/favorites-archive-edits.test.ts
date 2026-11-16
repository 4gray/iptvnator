import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    favoriteAddressKey,
    m3uFavoriteReference,
    type FavoriteAddress,
} from '@iptvnator/shared/interfaces/favorites-sync';
import {
    favoriteDecisions,
    mergeFavoriteSource,
    queueFavorite,
    resolveFavoriteMedia,
    restoreLocalFavoriteEdits,
} from '@iptvnator/tv/data-access';
import { initialData, type Media, type Source } from '@iptvnator/tv/util';

function fixture(content: FavoriteAddress['content']) {
    const source: Source = {
        id: 'tv-source',
        libraryId: 'shared-source',
        name: 'Synthetic source',
        url: 'https://portal.example',
        provider: content.provider,
    };
    const context = {
        sourceId: 'shared-source',
        sourceIncarnation: 'generation',
        provider: content.provider,
    };
    const address: FavoriteAddress = {
        instanceId: 'synthetic-instance',
        scope: 'shared',
        sourceId: context.sourceId,
        sourceIncarnation: context.sourceIncarnation,
        content,
    };
    const data = {
        ...initialData(),
        sources: [source],
        favoritesMode: 'shared' as const,
        favoritesConsent: 'synthetic-consent',
        favoritesDeviceId: 'synthetic-tv',
        library: {
            instanceId: address.instanceId,
            url: 'https://library.example',
            token: '',
            lastSync: 0,
            originals: {},
        },
    };
    return { source, context, address, data, key: favoriteAddressKey(address) };
}

test('leaving shared mode applies each queued Xtream edit to its original movie', () => {
    const { source, context, address, data, key } = fixture({
        provider: 'xtream',
        kind: 'movie',
        id: '42',
    });
    const oldSnapshot = { title: 'Synthetic original', tmdbId: '100' };
    const original = resolveFavoriteMedia(source, address, oldSnapshot);
    assert(original);
    const replacement = {
        ...original,
        title: 'Synthetic replacement',
        raw: { tmdb_id: '200', stream_id: 42, container_extension: 'mp4' },
    };
    const other = {
        ...original,
        title: 'Synthetic other prior movie',
        raw: { tmdb_id: '300' },
    };
    const merged = mergeFavoriteSource(
        { ...data, favorites: [original, other] },
        source,
        context,
        [
            {
                address,
                state: { member: true, revision: 1, snapshot: oldSnapshot },
            },
        ],
        new Map([[key, original]])
    );
    const save = (current: typeof merged, item: Media, member: boolean) =>
        queueFavorite(
            current,
            source,
            item,
            member,
            context,
            address.content,
            data.favoritesConsent,
            data.favoritesDeviceId
        ).data;
    const queued = structuredClone(
        save(save(merged, original, false), replacement, true)
    );
    assert.deepEqual(restoreLocalFavoriteEdits(queued).favorites, [
        other,
        replacement,
    ]);
    // Older snapshots have operation hints and a single final edit item.
    for (const intent of queued.sharedFavorites[key].record.pending)
        delete intent.media;
    assert.deepEqual(restoreLocalFavoriteEdits(queued).favorites, [
        other,
        replacement,
    ]);
});

test('a membership-only M3U refresh preserves the last successful playlist result', async () => {
    const url = 'https://media.example/stream';
    const { source, context, address, data, key } = fixture(
        await m3uFavoriteReference(url)
    );
    const entries = [{ address, state: { member: true, revision: 1 } }];
    const loading = mergeFavoriteSource(
        data,
        source,
        context,
        entries,
        undefined
    );
    assert.deepEqual(favoriteDecisions(loading), []);
    const missing = mergeFavoriteSource(
        loading,
        source,
        context,
        entries,
        new Map()
    );
    const retry = mergeFavoriteSource(
        missing,
        source,
        context,
        entries,
        undefined
    );
    assert.equal(favoriteDecisions(retry)[0]?.key, key);
    const item: Media = {
        id: 'synthetic channel',
        sourceId: source.id,
        providerId: url,
        kind: 'live',
        title: 'Synthetic channel',
        raw: { url },
    };
    const recovered = mergeFavoriteSource(
        retry,
        source,
        context,
        entries,
        new Map([[key, item]])
    );
    assert.deepEqual(favoriteDecisions(recovered), []);
});
