import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    mergeFavoriteSource,
    queueFavorite,
    resolveFavoriteMedia,
} from '@iptvnator/tv/data-access';
import {
    initialData,
    type Media,
    type Source,
    type UserData,
} from '@iptvnator/tv/util';
import { favoriteAddressKey } from '@iptvnator/shared/interfaces/favorites-sync';

const source: Source = {
    id: 'synthetic-source',
    libraryId: 'synthetic-library',
    provider: 'xtream',
    name: 'Synthetic source',
    url: 'https://portal.example',
};
const context = {
    sourceId: source.libraryId!,
    sourceIncarnation: 'current',
    provider: 'xtream' as const,
};
const address = {
    instanceId: 'synthetic-server',
    scope: 'shared' as const,
    sourceId: context.sourceId,
    sourceIncarnation: context.sourceIncarnation,
    content: { provider: 'xtream' as const, kind: 'movie' as const, id: '42' },
};
const key = favoriteAddressKey(address);
const known = {
    title: 'Synthetic saved movie',
    tmdbId: '100',
    releaseYear: '2020',
};
const original = resolveFavoriteMedia(source, address, known)!;
const sparse: Media = { ...original, title: 'Synthetic sparse movie', raw: {} };
const initial = (): UserData =>
    mergeFavoriteSource(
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
        [{ address, state: { revision: 1, member: true, snapshot: known } }],
        new Map([[key, original]])
    );
const queue = (
    data: UserData,
    item: Parameters<typeof queueFavorite>[2],
    member = true
) =>
    queueFavorite(
        data,
        source,
        item,
        member,
        context,
        address.content,
        data.favoritesConsent,
        'synthetic-device'
    );

for (const member of [true, false])
    test(`a sparse Xtream edit cannot choose between contradictory local and shared identities (${member})`, () => {
        const other = resolveFavoriteMedia(source, address, {
            title: 'Synthetic other movie',
            tmdbId: '200',
        })!;
        const data = { ...initial(), favorites: [other] };
        assert.throws(
            () => queue(data, sparse, member),
            /identity|unavailable/i
        );
        assert.equal(data.sharedFavorites[key].record.pending.length, 0);
        assert.deepEqual(
            data.sharedFavorites[key].record.state.snapshot,
            known
        );
    });

for (const snapshotOnly of [true, false])
    test(`a compatible sparse Xtream edit retains known shared identity hints (snapshot ${snapshotOnly})`, () => {
        const queued = queue(
            initial(),
            snapshotOnly ? { title: sparse.title } : sparse
        ).entry;
        assert.deepEqual(queued.record.pending[0].operation.snapshot, {
            ...known,
            title: sparse.title,
        });
        assert.equal(queued.record.state.snapshot?.tmdbId, known.tmdbId);
        assert.equal(
            queued.record.state.snapshot?.releaseYear,
            known.releaseYear
        );
    });
