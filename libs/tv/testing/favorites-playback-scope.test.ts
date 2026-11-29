import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    createProvider,
    disconnectLibrary,
    favoriteItems,
    hasRetiredViewingSource,
    mergeLibrary,
    ProviderTransport,
    resolveFavoriteMedia,
    scopeFavoriteSelection,
} from '@iptvnator/tv/data-access';
import {
    initialData,
    identity,
    recordProgress,
    recoverSeriesContext,
    seriesForEpisode,
    withSeriesContext,
    type Source,
    type Media,
} from '@iptvnator/tv/util';
import type { FavoriteAddress } from '@iptvnator/shared/interfaces/favorites-sync';

const source: Source = {
    id: 'synthetic-source',
    name: 'Synthetic portal',
    provider: 'stalker',
    url: 'https://portal.example',
    endpoint: 'https://portal.example/server/load.php',
    full: false,
    token: 'synthetic-old',
    macAddress: '00:00:00:00:00:01',
};
const address: FavoriteAddress = {
    instanceId: 'synthetic-server',
    scope: 'shared',
    sourceId: 'synthetic-shared-source',
    sourceIncarnation: 'generation',
    content: { provider: 'stalker', kind: 'live', id: '42' },
};
const signal = new AbortController().signal;

test('replaying a legacy Xtream favorite binds its checkpoint to the verified source', async () => {
    const linked: Source = {
        id: 'synthetic-tv-source',
        libraryId: address.sourceId,
        name: 'Synthetic source',
        provider: 'xtream',
        url: 'https://provider.example',
    };
    const movie: Media = {
        id: identity(linked, 'movie', '42'),
        sourceId: linked.id,
        providerId: '42',
        kind: 'movie',
        title: 'Synthetic original movie',
        raw: { stream_id: 42, container_extension: 'mp4' },
    };
    const library = {
        url: 'https://library.example',
        instanceId: address.instanceId,
        token: '',
        lastSync: 0,
        originals: {},
    };
    const context = {
        sourceId: address.sourceId,
        provider: 'xtream' as const,
        sourceIncarnation: address.sourceIncarnation,
    };
    const progress = { item: movie, seconds: 20, duration: 100, updated: 1 };
    const legacy = recordProgress(
        { ...initialData(), sources: [linked], favorites: [movie] },
        progress
    );
    const connected = {
        ...legacy,
        library,
        sharedFavoriteContexts: { [address.sourceId]: context },
    };
    const selected = scopeFavoriteSelection(
        favoriteItems(connected)[0],
        connected
    );
    assert.equal(
        selected.raw.sharedFavoriteEditIncarnation,
        context.sourceIncarnation
    );
    assert.equal(hasRetiredViewingSource(selected, connected), false);
    const transport = new ProviderTransport('https://backend.example');
    transport.request = async () => ({ movie_data: movie.raw });
    const provider = createProvider(linked, transport, async () => undefined);
    try {
        const detail = scopeFavoriteSelection(
            await provider.details(selected, signal),
            connected
        );
        assert.match((await provider.resolve(detail, signal)).url, /42\.mp4$/);
        const replayed = recordProgress(connected, {
            ...progress,
            item: detail,
            seconds: 35,
            updated: 2,
        });
        const replaced = {
            ...replayed,
            sharedFavoriteContexts: {
                [address.sourceId]: {
                    ...context,
                    sourceIncarnation: 'replacement',
                },
            },
        };
        const replacement = scopeFavoriteSelection(
            { ...movie, title: 'Synthetic replacement movie' },
            replaced
        );
        assert.notEqual(replacement.id, movie.id);
        assert.equal(replaced.positions[replacement.id], undefined);
        const saved = replaced.positions[movie.id];
        assert.equal(saved.seconds, 35);
        assert.equal(
            saved.item.raw.sharedFavoriteIncarnation,
            context.sourceIncarnation
        );
        assert.equal(hasRetiredViewingSource(saved.item, replaced), true);
    } finally {
        provider.dispose();
    }
});

test('a hydrated Stalker archive keeps its source when updating an older checkpoint', async () => {
    const linked = { ...source, libraryId: address.sourceId };
    const library = {
        url: 'https://library.example',
        instanceId: address.instanceId,
        token: '',
        lastSync: 0,
        originals: {},
    };
    const row = resolveFavoriteMedia(linked, {
        ...address,
        content: { provider: 'stalker', kind: 'movie', id: '42' },
    });
    assert(row);
    const progress = { item: row, seconds: 20, duration: 100, updated: 1 };
    const data = recordProgress(
        { ...initialData(), sources: [linked] },
        progress
    );
    const disconnected = disconnectLibrary({
        ...data,
        library,
        favorites: [
            {
                ...row,
                raw: {
                    ...row.raw,
                    sharedFavoriteIncarnation: address.sourceIncarnation,
                },
            },
        ],
    });
    const [archive] = favoriteItems(disconnected);
    assert(archive);
    const transport = new ProviderTransport('https://backend.example');
    const url = 'https://media.example/original.mp4';
    transport.request = async () => ({
        js: {
            total_items: 1,
            data: [{ id: '42', cmd: url, use_http_tmp_link: 0 }],
        },
    });
    const provider = createProvider(
        disconnected.sources[0],
        transport,
        async () => undefined
    );
    try {
        const details = scopeFavoriteSelection(
            await provider.details(archive, signal),
            disconnected
        );
        assert.equal((await provider.resolve(details, signal)).url, url);
        const replayed = recordProgress(disconnected, {
            ...progress,
            item: details,
            updated: 2,
        });
        const relinked = mergeLibrary(
            replayed,
            library,
            [{ ...linked, id: 'synthetic-remote' }],
            {
                [address.sourceId]: {
                    sourceId: address.sourceId,
                    sourceIncarnation: 'replacement',
                    provider: 'stalker',
                },
            }
        );
        const saved = relinked.history[0].item;
        assert.equal(
            saved.raw.sharedFavoriteIncarnation,
            address.sourceIncarnation
        );
        assert.equal(
            hasRetiredViewingSource(
                scopeFavoriteSelection(saved, relinked),
                relinked
            ),
            true
        );
    } finally {
        provider.dispose();
    }
});

test('a watchdog repair consumes the playback repair budget before creating a live link', async () => {
    let handshakes = 0;
    const transport = new ProviderTransport('https://backend.example');
    transport.request = async (_source, _route, params) => {
        if (params.action === 'handshake')
            return {
                js: {
                    token: `synthetic-new-${++handshakes}`,
                    random: 'synthetic',
                },
            };
        if (params.action === 'get_profile')
            return { js: { id: 1, status: 0 } };
        if (params.action === 'create_link' || params.token === 'synthetic-old')
            return 'Authorization failed.';
        return { js: [] };
    };
    const provider = createProvider(
        { ...source, full: true },
        transport,
        async () => undefined
    );
    const item: Media = {
        id: 'synthetic-live',
        sourceId: source.id,
        providerId: '42',
        kind: 'live',
        title: 'Synthetic live channel',
        raw: { cmd: 'https://media.example/current', use_http_tmp_link: 1 },
    };
    try {
        await assert.rejects(
            provider.resolve(item, signal),
            /repaired playback session/
        );
        assert.equal(handshakes, 1);
    } finally {
        provider.dispose();
    }
});

for (const total of [2, undefined])
    test(`Stalker detects a later legacy collision after a row-ID match (total ${total})`, async () => {
        const transport = new ProviderTransport('https://backend.example');
        transport.request = async (_source, _route, params) => ({
            js: {
                total_items: total,
                max_page_items: 1,
                data: [
                    {
                        id: params.p === 1 ? '42' : '1042',
                        stream_id: params.p === 1 ? '76' : '42',
                        cmd: 'https://media.example/current',
                    },
                ],
            },
        });
        const provider = createProvider(
            { ...source },
            transport,
            async () => undefined
        );
        const item = resolveFavoriteMedia(source, address);
        assert(item);
        await assert.rejects(provider.resolve(item, signal), /ambiguous/);
        provider.dispose();
    });

test('a shared playback repair budget includes the refreshed lookup and resets for the next play', async () => {
    let handshakes = 0;
    const transport = new ProviderTransport('https://backend.example');
    transport.request = async (_source, _route, params) => {
        if (params.action === 'handshake')
            return {
                js: {
                    token: `synthetic-new-${++handshakes}`,
                    random: 'synthetic',
                },
            };
        if (params.action === 'get_profile')
            return { js: { id: 1, status: 0 } };
        if (
            params.action === 'get_all_channels' ||
            params.action === 'get_ordered_list'
        ) {
            if (params.token === 'synthetic-new-1')
                return 'Authorization failed.';
            return {
                js: [
                    {
                        id: '42',
                        cmd: 'https://media.example/current',
                        use_http_tmp_link: 1,
                    },
                ],
            };
        }
        if (params.action === 'create_link')
            return params.token === 'synthetic-old'
                ? 'Authorization failed.'
                : { js: { cmd: params.cmd } };
        return { js: [] };
    };
    const provider = createProvider(
        { ...source },
        transport,
        async () => undefined
    );
    const item = resolveFavoriteMedia(source, address);
    assert(item);
    try {
        await assert.rejects(
            provider.resolve(item, signal),
            /repaired playback session/
        );
        assert.equal(handshakes, 1);
        assert.equal(
            (await provider.resolve(item, signal)).url,
            'https://media.example/current'
        );
        assert.equal(handshakes, 2);
    } finally {
        provider.dispose();
    }
});

test('episode presentation repair keeps its typed Stalker parent and incarnation', () => {
    const embedded = resolveFavoriteMedia(
        source,
        {
            ...address,
            content: {
                provider: 'stalker',
                kind: 'series',
                mode: 'embedded',
                id: '42',
            },
        },
        { title: 'Synthetic embedded series', episodes: [1] }
    );
    const lazy = resolveFavoriteMedia(
        source,
        {
            ...address,
            content: {
                provider: 'stalker',
                kind: 'series',
                mode: 'lazy',
                id: '42',
            },
        },
        { title: 'Synthetic lazy series' }
    );
    assert(embedded && lazy);
    embedded.raw.sharedFavoriteIncarnation = address.sourceIncarnation;
    lazy.raw.sharedFavoriteIncarnation = address.sourceIncarnation;
    assert.equal(embedded.id, lazy.id);
    const episode: Media = withSeriesContext(
        {
            id: 'synthetic-episode',
            sourceId: source.id,
            providerId: '1',
            kind: 'episode',
            title: 'Synthetic episode',
            parentId: embedded.id,
            raw: { cmd: 'https://media.example/episode' },
        },
        embedded
    );
    const current = { ...embedded, title: 'Synthetic updated embedded series' };
    const untagged = {
        ...lazy,
        raw: { ...lazy.raw, sharedReference: undefined },
    };
    assert.equal(withSeriesContext(episode, lazy), episode);
    assert.equal(seriesForEpisode(episode, [untagged, lazy, current]), current);
    const progress = { item: episode, seconds: 15, duration: 100, updated: 1 };
    const repaired = recoverSeriesContext(
        {
            ...initialData(),
            history: [progress],
            positions: { [episode.id]: progress },
            favorites: [episode],
        },
        [untagged, current, lazy]
    );
    for (const saved of [
        repaired.history[0].item,
        repaired.positions[episode.id].item,
        repaired.favorites[0],
    ]) {
        assert.deepEqual(
            saved.parentSeries?.raw.sharedReference,
            embedded.raw.sharedReference
        );
        assert.equal(saved.seriesTitle, current.title);
    }
    const replacement = {
        ...current,
        raw: { ...current.raw, sharedFavoriteIncarnation: 'replacement' },
    };
    assert.equal(withSeriesContext(episode, replacement), episode);
    assert.equal(repaired.positions[episode.id].seconds, 15);
});

test('offline Stalker episode checkpoints retain the original parent source', () => {
    const parent = resolveFavoriteMedia(source, {
        ...address,
        content: {
            provider: 'stalker',
            kind: 'series',
            mode: 'regular',
            id: '42',
        },
    });
    assert(parent);
    const episode = withSeriesContext(
        {
            id: 'synthetic-episode',
            sourceId: source.id,
            providerId: '1',
            kind: 'episode',
            title: 'Synthetic episode',
            parentId: parent.id,
            raw: {},
        },
        parent
    );
    const verified = {
        ...parent,
        raw: {
            ...parent.raw,
            sharedFavoriteIncarnation: address.sourceIncarnation,
        },
    };
    const archive = {
        ...parent,
        raw: {
            ...parent.raw,
            localFavoriteArchive: true,
            sharedFavoriteEditIncarnation: address.sourceIncarnation,
        },
    };
    for (const [original, replay] of [
        [parent, archive],
        [verified, parent],
    ]) {
        const progress = {
            item: withSeriesContext(episode, original),
            seconds: 10,
            duration: 100,
            updated: 1,
        };
        const data = recordProgress(
            { ...initialData(), sources: [source] },
            progress
        );
        const recorded = recordProgress(data, {
            ...progress,
            item: withSeriesContext(episode, replay),
            seconds: 25,
            updated: 2,
        });
        assert.equal(
            seriesForEpisode(recorded.positions[episode.id].item)?.raw
                .sharedFavoriteIncarnation,
            address.sourceIncarnation
        );
    }
});
