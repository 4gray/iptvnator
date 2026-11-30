import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    favoriteAddressKey,
    m3uFavoriteReference,
} from '@iptvnator/shared/interfaces/favorites-sync';
import {
    createProvider,
    disconnectLibrary,
    editLocalFavorite,
    favoriteItems,
    hasRetiredViewingSource,
    mergeFavoriteSource,
    mergeLibrary,
    ProviderTransport,
    queueFavorite,
    retireFavoriteContexts,
    scopeFavoriteSelection,
} from '@iptvnator/tv/data-access';
import {
    identity,
    initialData,
    recordProgress,
    withSeriesContext,
    findEpisode,
    setWatchState,
    type Media,
    type UserData,
    type Source,
} from '@iptvnator/tv/util';

const url = 'https://media.example/channel';
const source: Source = {
    id: 'synthetic-source',
    libraryId: 'synthetic-library',
    provider: 'm3u',
    name: 'Synthetic playlist',
    url: '',
    m3uItems: [{ name: 'Synthetic channel', url }],
};
const item: Media = {
    id: identity(source, 'live', url),
    sourceId: source.id,
    providerId: url,
    kind: 'live',
    title: 'Synthetic channel',
    raw: { url },
};
const seed = (): UserData => ({
    ...initialData(),
    sources: [source],
    favoritesMode: 'shared',
    library: {
        url: 'https://library.example',
        instanceId: 'synthetic-instance',
        token: '',
        originals: {},
        lastSync: 0,
    },
    sharedFavoriteContexts: {
        'synthetic-library': {
            sourceId: 'synthetic-library',
            provider: 'm3u',
            sourceIncarnation: 'first',
        },
    },
});

for (const hasLegacyCopy of [false, true])
    test(`an unsynced save retains its source after retirement (legacy copy ${hasLegacyCopy})`, async () => {
        let data: UserData = {
            ...seed(),
            favoritesConsent: 'synthetic-consent',
            favoritesDeviceId: 'synthetic-tv',
        };
        const context = data.sharedFavoriteContexts['synthetic-library'];
        const content = await m3uFavoriteReference(url);
        if (hasLegacyCopy) {
            const address = {
                instanceId: 'synthetic-instance',
                scope: 'shared' as const,
                sourceId: context.sourceId,
                sourceIncarnation: context.sourceIncarnation,
                content,
            };
            data = mergeFavoriteSource(
                { ...data, favorites: [item] },
                source,
                context,
                [{ address, state: { member: false, revision: 1 } }],
                undefined,
                new Map([[favoriteAddressKey(address), item]])
            );
            assert.deepEqual(favoriteItems(data), []);
        }
        const selection = scopeFavoriteSelection(
            item,
            hasLegacyCopy
                ? data
                : {
                      ...data,
                      sharedFavoriteContexts: {},
                  }
        );
        assert.equal(
            selection.raw.sharedFavoriteIncarnation,
            hasLegacyCopy ? context.sourceIncarnation : null
        );
        const queued = queueFavorite(
            data,
            source,
            selection,
            true,
            context,
            content,
            data.favoritesConsent,
            data.favoritesDeviceId
        ).data;
        const retired = retireFavoriteContexts(queued, [context.sourceId]);
        const refreshed = mergeFavoriteSource(
            retired,
            source,
            { ...context, sourceIncarnation: 'replacement' },
            [],
            undefined
        );
        assert.equal(
            refreshed.favorites[0]?.raw.sharedFavoriteIncarnation,
            context.sourceIncarnation
        );
        const [archive] = favoriteItems(refreshed);
        assert(archive);
        assert.equal(refreshed.favorites.length, 1);
        assert.equal(hasRetiredViewingSource(archive, refreshed), true);
    });

test('disconnecting preserves the edit scope of each archived copy of a channel', () => {
    const original = {
        ...item,
        raw: { url, sharedFavoriteIncarnation: 'original' },
    };
    const replacement = {
        ...item,
        raw: { url, sharedFavoriteIncarnation: 'replacement' },
    };
    const local = disconnectLibrary({
        ...seed(),
        favorites: [original, replacement, item],
    });
    const [card] = favoriteItems(local);
    assert(card);
    const selected = scopeFavoriteSelection(card, local);
    assert.equal(hasRetiredViewingSource(selected, local), false);
    assert.deepEqual(editLocalFavorite(local, selected, false).data.favorites, [
        replacement,
        item,
    ]);
});

test('fresh TV-only M3U selections use a separate key after payload refresh retires the shared context', async () => {
    const start = seed();
    const played = scopeFavoriteSelection(item, start);
    const progress = { item: played, seconds: 25, duration: 100, updated: 1 };
    const saved = recordProgress(start, progress);
    const next = {
        ...source,
        m3uItems: [{ name: 'Synthetic refreshed channel', url }],
    };
    const current = mergeLibrary(
        { ...saved, favoritesMode: 'local' },
        saved.library!,
        [next]
    );
    assert.equal(
        current.sharedFavoriteContexts['synthetic-library'],
        undefined
    );
    const selected = scopeFavoriteSelection(
        { ...item, title: 'Synthetic refreshed channel', raw: { url } },
        current
    );
    assert.notEqual(selected.id, played.id);
    assert.equal(hasRetiredViewingSource(selected, current), false);
    assert.equal(hasRetiredViewingSource(played, current), true);
    const [archived] = favoriteItems({ ...current, favorites: [played] });
    assert.equal(hasRetiredViewingSource(archived, current), true);
    const provider = createProvider(
        next,
        new ProviderTransport('https://backend.example'),
        async () => undefined
    );
    try {
        assert.equal(
            (await provider.resolve(selected, new AbortController().signal))
                .url,
            url
        );
    } finally {
        provider.dispose();
    }
    const written = recordProgress(current, {
        ...progress,
        item: selected,
        seconds: 5,
        updated: 2,
    });
    assert.deepEqual(written.positions[played.id], progress);
});

for (const incarnation of ['first', null])
    for (const change of [
        'removed',
        'unlinked',
        'disconnected',
        'different-instance',
        'payload',
        'provider',
    ])
        test(`a captured linked viewing intent rejects ${change} even with ${incarnation} provenance`, () => {
            const start = seed();
            const selected = {
                ...item,
                raw: { ...item.raw, sharedFavoriteIncarnation: incarnation },
            };
            const current =
                change === 'disconnected'
                    ? disconnectLibrary(start)
                    : change === 'different-instance'
                      ? {
                            ...start,
                            library: {
                                ...start.library!,
                                instanceId: 'synthetic-replacement-instance',
                            },
                        }
                      : {
                            ...start,
                            sources:
                                change === 'removed'
                                    ? []
                                    : change === 'payload'
                                      ? [
                                            {
                                                ...source,
                                                m3uItems: [
                                                    {
                                                        name: 'Synthetic changed payload',
                                                        url,
                                                    },
                                                ],
                                            },
                                        ]
                                      : change === 'provider'
                                        ? [
                                              {
                                                  ...source,
                                                  provider: 'xtream' as const,
                                              },
                                          ]
                                        : [{ ...source, libraryId: undefined }],
                        };
            assert.equal(
                hasRetiredViewingSource(selected, current, start),
                true
            );
        });

test('a new offline archive intent remains valid after an explicit disconnect', () => {
    const current = disconnectLibrary(seed());
    assert.equal(
        hasRetiredViewingSource(
            { ...item, raw: { sharedFavoriteIncarnation: 'first' } },
            current,
            current
        ),
        false
    );
});

test('marking a pre-verification checkpoint watched records its verified source without changing its media', () => {
    const first = seed();
    const legacy = {
        ...item,
        raw: { ...item.raw, sharedFavoriteIncarnation: null },
    };
    const saved = recordProgress(first, {
        item: legacy,
        seconds: 25,
        duration: 100,
        updated: 1,
    });
    const selected = scopeFavoriteSelection(item, saved);
    assert.equal(selected.id, legacy.id);
    const watched = setWatchState(
        saved,
        { ...selected, title: 'Synthetic refreshed label' },
        'watched'
    );
    assert.equal(
        watched.positions[item.id].item.raw.sharedFavoriteIncarnation,
        'first'
    );
    assert.equal(watched.positions[item.id].item.title, legacy.title);
    assert.equal(watched.positions[item.id].seconds, 25);
    const replacement = {
        ...watched,
        sharedFavoriteContexts: {
            'synthetic-library': {
                ...first.sharedFavoriteContexts['synthetic-library'],
                sourceIncarnation: 'second',
            },
        },
    };
    const current = scopeFavoriteSelection(item, replacement);
    assert.notEqual(current.id, item.id);
    assert.equal(replacement.positions[current.id], undefined);
});

test('a changed Xtream episode stream cannot borrow progress without confirming the saved parent', () => {
    const portal: Source = {
        ...source,
        provider: 'xtream',
        url: 'https://portal.example',
        m3uItems: undefined,
    };
    const parent: Media = {
        id: identity(portal, 'series', '42'),
        sourceId: portal.id,
        providerId: '42',
        kind: 'series',
        title: 'Synthetic series',
        raw: { sharedFavoriteHints: { tmdbId: '100' } },
    };
    const make = (id: string, context: Media): Media =>
        withSeriesContext(
            {
                id: identity(portal, 'episode', id),
                sourceId: portal.id,
                providerId: id,
                kind: 'episode',
                title: 'Synthetic episode',
                parentId: parent.id,
                episode: 1,
                season: 1,
                raw: {},
            },
            context
        );
    const checkpoint = make('71', parent);
    const data = recordProgress(
        { ...initialData(), sources: [portal] },
        {
            item: checkpoint,
            seconds: 35,
            duration: 100,
            updated: 1,
        }
    );
    const sparse = make('72', { ...parent, raw: { series_id: 42 } });
    const fresh = scopeFavoriteSelection(sparse, data);
    assert.notEqual(fresh.id, checkpoint.id);
    assert.equal(findEpisode(checkpoint, [sparse], 'xtream'), undefined);
    const confirmed = make('72', parent);
    assert.equal(scopeFavoriteSelection(confirmed, data).id, checkpoint.id);
    assert.equal(findEpisode(checkpoint, [confirmed], 'xtream'), confirmed);
});
