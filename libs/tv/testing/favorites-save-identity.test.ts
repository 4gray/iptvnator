import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    mergeFavoriteSource,
    queueFavorite,
    resolveFavoriteMedia,
    createProvider,
    ProviderTransport,
    verifyXtreamFavoriteSelection,
    editLocalFavorite,
    favoriteItems,
    isFavoriteIn,
    scopeFavoriteSelection,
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

for (const tmdbId of [100, undefined])
    test(`a favorite saved before Xtream details load stays selected and can be removed (${tmdbId ?? 'year only'})`, async () => {
        const catalog = { stream_id: 42, tmdb_id: tmdbId, year: 2020 };
        const item: Media = { ...sparse, raw: catalog };
        const data = editLocalFavorite(
            { ...initialData(), sources: [source] },
            item,
            true
        ).data;
        const transport = new ProviderTransport('https://backend.example');
        let catalogRequests = 0;
        let reopenedCatalog = catalog;
        transport.request = async (_source, _route, params) => {
            if (params.action === 'get_vod_streams') {
                catalogRequests++;
                return [reopenedCatalog];
            }
            return {
                movie_data: {
                    stream_id: 42,
                    release_year: 2020,
                    container_extension: 'mp4',
                },
                info: { tmdb_id: 100, releaseDate: '2021-01-01' },
            };
        };
        const provider = createProvider(
            source,
            transport,
            async () => undefined
        );
        const signal = new AbortController().signal;
        try {
            const detailed = scopeFavoriteSelection(
                await provider.details(item, signal),
                data
            );
            assert(isFavoriteIn(favoriteItems(data), detailed, data.sources));
            const [saved] = favoriteItems(data);
            const beforeReopen = catalogRequests;
            assert.match(
                (await provider.resolve(saved, signal)).url,
                /\/42\.mp4$/
            );
            if (!tmdbId) {
                assert.equal(catalogRequests, beforeReopen + 1);
                reopenedCatalog = { ...catalog, tmdb_id: 101 };
                await assert.rejects(provider.resolve(saved, signal), {
                    code: 'identity_conflict',
                });
            }
            const verified = await verifyXtreamFavoriteSelection(
                detailed,
                { ...known, tmdbId: tmdbId?.toString() },
                undefined,
                signal
            );
            assert.equal(
                editLocalFavorite(data, verified).data.favorites.length,
                0
            );
            const shared = queue(initial(), detailed, false);
            assert.equal(shared.entry.record.state.member, false);
            assert.equal(
                shared.entry.record.state.snapshot?.releaseYear,
                '2020'
            );
            const unrelated = { ...item, raw: { ...catalog, year: 2019 } };
            const differentTmdb = {
                ...item,
                raw: { ...catalog, tmdb_id: 101 },
            };
            for (const other of [unrelated, differentTmdb]) {
                assert.equal(
                    isFavoriteIn([other], detailed, data.sources),
                    false
                );
            }
        } finally {
            provider.dispose();
        }
    });

test('removing an existing Xtream membership requires its known identity for a catalog selection', () => {
    assert.throws(
        () => queue(initial(), sparse, false),
        /identity.*confirmed/i
    );
    assert.equal(
        queue(initial(), original, false).entry.record.state.member,
        false
    );
    assert.equal(
        queue(initial(), undefined, false).entry.record.state.member,
        false
    );
});

test('local favorite retries are idempotent and do not recreate a deleted source', () => {
    const data = { ...initialData(), sources: [source] };
    const added = editLocalFavorite(data, original);
    assert.equal(added.member, true);
    assert.equal(
        editLocalFavorite(added.data, original, added.member).data.favorites
            .length,
        1
    );
    const removed = editLocalFavorite(added.data, original);
    assert.equal(removed.member, false);
    assert.equal(
        editLocalFavorite(removed.data, original, removed.member).data.favorites
            .length,
        0
    );
    const deleted = { ...data, sources: [] };
    assert.equal(editLocalFavorite(deleted, original, true).data, deleted);
    assert.equal(
        editLocalFavorite(
            { ...deleted, favorites: [original] },
            original,
            false
        ).data.favorites.length,
        0
    );
});

test('a fully identified saved favorite can be removed without a provider lookup', async () => {
    assert.equal(
        await verifyXtreamFavoriteSelection(
            original,
            known,
            undefined,
            new AbortController().signal
        ),
        original
    );
});

for (const observed of [
    { tmdb: 100, year: '2020', stream: 42, matches: true },
    { tmdb: 200, year: '2020', stream: 42, matches: false },
    { tmdb: undefined, year: undefined, stream: 42, matches: false },
    { tmdb: 100, year: '2020', stream: 999, matches: false },
])
    test(`a weak favorite selection checks actual details before removal (${observed.tmdb}/${observed.stream})`, async () => {
        const transport = new ProviderTransport('https://backend.example');
        transport.request = async () => ({
            info: { tmdb: observed.tmdb, year: observed.year },
            movie_data: {
                stream_id: observed.stream,
                container_extension: 'mp4',
            },
        });
        const provider = createProvider(
            source,
            transport,
            async () => undefined
        );
        try {
            const verify = verifyXtreamFavoriteSelection(
                sparse,
                known,
                provider,
                new AbortController().signal
            );
            if (observed.matches)
                assert.equal((await verify).raw.details !== undefined, true);
            else
                await assert.rejects(
                    verify,
                    /identity (changed|could not be confirmed)/
                );
        } finally {
            provider.dispose();
        }
    });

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
