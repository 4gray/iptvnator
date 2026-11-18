import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    commitFavoriteResult,
    favoriteItems,
    mergeFavoriteSource,
    queueFavorite,
    resolveFavoriteConflict,
    resolveFavoriteEntries,
    restoreLocalFavoriteEdits,
    scopeFavoriteViewing,
} from '@iptvnator/tv/data-access';
import {
    continueWatching,
    identity,
    initialData,
    recordProgress,
    xtreamMediaFavoriteHints,
    withSeriesContext,
    type Media,
    type Source,
    type UserData,
} from '@iptvnator/tv/util';
import {
    favoriteAddressKey,
    m3uFavoriteReference,
} from '@iptvnator/shared/interfaces/favorites-sync';

const source: Source = {
    id: 'synthetic-local',
    libraryId: 'synthetic-remote',
    provider: 'xtream',
    name: 'Synthetic portal',
    url: 'https://portal.example',
};
const scope = {
    instanceId: 'synthetic-instance',
    scope: 'shared' as const,
    sourceId: source.libraryId!,
    sourceIncarnation: 'generation',
};
const context = {
    sourceId: scope.sourceId,
    sourceIncarnation: scope.sourceIncarnation,
    provider: source.provider,
};
const data: UserData = {
    ...initialData(),
    sources: [source],
    favoritesMode: 'shared',
    favoritesConsent: 'synthetic-consent',
    favoritesDeviceId: 'synthetic-device',
    library: {
        instanceId: scope.instanceId,
        url: 'https://library.example',
        token: '',
        lastSync: 0,
        originals: {},
    },
};
const movie: Media = {
    id: identity(source, 'movie', '42'),
    providerId: '42',
    sourceId: source.id,
    kind: 'movie',
    title: 'Synthetic original film',
    raw: { tmdb_id: '100', year: '2000' },
};
const watched = (item: Media, seconds: number) => ({
    item,
    seconds,
    duration: 100,
    updated: seconds,
});

for (const raw of [{}, { tmdb_id: '100' }, { year: '2000' }])
    test(`sparse checkpoints retain the known movie identity (${JSON.stringify(raw)})`, () => {
        const saved = recordProgress(data, watched(movie, 20));
        const sparse = scopeFavoriteViewing({ ...movie, raw }, saved);
        assert.equal(sparse.id, movie.id);
        const current = recordProgress(saved, watched(sparse, 40));
        assert.deepEqual(
            xtreamMediaFavoriteHints(current.positions[movie.id].item),
            { tmdbId: '100', releaseYear: '2000' }
        );
        assert.equal(current.positions[movie.id].seconds, 40);
        assert.notEqual(
            scopeFavoriteViewing({ ...movie, raw: { tmdb_id: '200' } }, current)
                .id,
            movie.id
        );
    });

test('repairing an exact historical episode without a parent snapshot preserves its progress key', () => {
    const parent: Media = {
        ...movie,
        id: identity(source, 'series', '42'),
        kind: 'series',
        title: 'Synthetic series',
        raw: { series_id: 42 },
    };
    const legacy: Media = {
        ...movie,
        id: identity(source, 'episode', '42:1:71'),
        kind: 'episode',
        providerId: '71',
        parentId: parent.id,
        season: 1,
        episode: 1,
        title: 'Synthetic episode',
        seriesTitle: parent.title,
        raw: { id: '71' },
    };
    const saved = recordProgress(data, watched(legacy, 25));
    const fresh = withSeriesContext(legacy, parent);
    const current = scopeFavoriteViewing(fresh, saved);
    assert.equal(current.id, legacy.id);
    assert.equal(
        continueWatching(saved, 8, new Map([[parent.id, [current]]]))[0]
            .seconds,
        25
    );
    for (const replacement of [
        { ...fresh, episode: 2 },
        { ...fresh, providerId: '72' },
        {
            ...fresh,
            parentId: 'synthetic-other-parent',
            parentSeries: {
                ...parent,
                id: 'synthetic-other-parent',
                providerId: '43',
            },
        },
    ])
        assert.notEqual(scopeFavoriteViewing(replacement, saved).id, legacy.id);
});

for (const sparse of [{ tmdb_id: '200' }, { year: '2001' }])
    test(`a replacement movie retains a uniquely compatible saved key when metadata becomes sparse (${JSON.stringify(sparse)})`, () => {
        const saved = recordProgress(data, watched(movie, 20));
        assert.equal(scopeFavoriteViewing(movie, saved), movie);
        const replacement = {
            ...movie,
            title: 'Synthetic replacement film',
            raw: { tmdb_id: '200', year: '2001' },
        };
        const scoped = scopeFavoriteViewing(replacement, saved);
        const current = recordProgress(saved, watched(scoped, 45));
        const reopened = scopeFavoriteViewing(
            { ...replacement, raw: sparse },
            current
        );
        assert.equal(reopened.id, scoped.id);
        assert.equal(current.positions[reopened.id].seconds, 45);
        assert.equal(current.positions[movie.id].seconds, 20);
        const other = scopeFavoriteViewing(
            { ...replacement, raw: { tmdb_id: '300', year: '2002' } },
            current
        );
        const ambiguous = recordProgress(current, watched(other, 65));
        const unknown = scopeFavoriteViewing(
            { ...replacement, raw: { year: '2001' } },
            ambiguous
        );
        assert.equal(unknown.id, scoped.id);
    });

test('a partial movie identity never chooses between conflicting compatible saved identities', () => {
    let saved = recordProgress(data, watched(movie, 20));
    const replacement = { ...movie, raw: { tmdb_id: '200', year: '2001' } };
    const first = scopeFavoriteViewing(replacement, saved);
    saved = recordProgress(saved, watched(first, 45));
    const second = scopeFavoriteViewing(
        { ...replacement, raw: { tmdb_id: '200', year: '2002' } },
        saved
    );
    saved = recordProgress(saved, watched(second, 65));
    const reopened = scopeFavoriteViewing(
        { ...replacement, raw: { tmdb_id: '200' } },
        saved
    );
    assert.notEqual(reopened.id, first.id);
    assert.notEqual(reopened.id, second.id);
    assert.equal(saved.positions[reopened.id], undefined);
});

test('confirming a removal uses the current wire identity and preserves the original local edit', async () => {
    const address = {
        ...scope,
        content: {
            provider: 'xtream' as const,
            kind: 'movie' as const,
            id: '42',
        },
    };
    const replacement = {
        ...movie,
        title: 'Synthetic replacement film',
        raw: { tmdb_id: '200', year: '2001' },
    };
    const entries = [
        {
            address,
            state: {
                member: true,
                revision: 1,
                snapshot: { tmdbId: '100', releaseYear: '2000' },
            },
        },
    ];
    const start = mergeFavoriteSource(
        { ...data, favorites: [movie, replacement] },
        source,
        context,
        entries,
        await resolveFavoriteEntries(source, entries)
    );
    const removed = queueFavorite(
        start,
        source,
        movie,
        false,
        context,
        address.content,
        data.favoritesConsent,
        data.favoritesDeviceId
    );
    const key = favoriteAddressKey(address);
    const latest = {
        member: true,
        revision: 3,
        snapshot: { tmdbId: '200', releaseYear: '2001' },
    };
    const conflict = commitFavoriteResult(
        removed.data,
        key,
        removed.entry.record.pending[0].operation.operationId,
        { status: 'conflict', state: latest }
    );
    const chosen = resolveFavoriteConflict(conflict, key, true);
    const pending = chosen.sharedFavorites[key].record.pending[0];
    assert.equal(pending.operation.member, false);
    assert.equal(pending.operation.expectedRevision, latest.revision);
    assert.equal(pending.operation.snapshot?.tmdbId, '200');
    assert.equal(pending.media?.raw.tmdb_id, '100');
    assert.deepEqual(restoreLocalFavoriteEdits(chosen).favorites, [
        replacement,
    ]);
});

test('a deferred M3U list cannot declare a newly re-saved tombstone unavailable', async () => {
    const playlist: Source = {
        ...source,
        provider: 'm3u',
        url: '',
        m3uItems: [
            { url: 'https://media.example/a', name: 'Synthetic channel A' },
            { url: 'https://media.example/b', name: 'Synthetic channel B' },
        ],
    };
    const playlistContext = { ...context, provider: 'm3u' as const };
    const address = {
        ...scope,
        content: await m3uFavoriteReference('https://media.example/a'),
    };
    const other = {
        ...scope,
        content: await m3uFavoriteReference('https://media.example/b'),
    };
    const entries = [
        { address, state: { member: false, revision: 1 } },
        { address: other, state: { member: true, revision: 1 } },
    ];
    const initial = mergeFavoriteSource(
        { ...data, sources: [playlist] },
        playlist,
        playlistContext,
        entries,
        undefined
    );
    const item: Media = {
        ...movie,
        kind: 'live',
        id: 'synthetic-channel-a',
        providerId: 'https://media.example/a',
        title: 'Synthetic channel A',
        raw: { url: 'https://media.example/a' },
    };
    const queued = queueFavorite(
        initial,
        playlist,
        item,
        true,
        playlistContext,
        address.content,
        data.favoritesConsent,
        data.favoritesDeviceId
    );
    const key = favoriteAddressKey(address);
    const acknowledged = commitFavoriteResult(
        queued.data,
        key,
        queued.entry.record.pending[0].operation.operationId,
        { status: 'applied', state: queued.entry.record.state }
    );
    const media = await resolveFavoriteEntries(playlist, entries);
    assert.equal(media.has(key), false);
    const refreshed = mergeFavoriteSource(
        acknowledged,
        playlist,
        playlistContext,
        entries,
        media
    );
    assert.equal(refreshed.sharedFavorites[key].record.state.member, true);
    assert.equal(refreshed.sharedFavorites[key].m3uMissing, false);
    assert(
        favoriteItems(refreshed).some(
            (channel) => channel.providerId === item.providerId
        )
    );
});
