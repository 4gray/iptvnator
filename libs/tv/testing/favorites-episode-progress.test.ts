import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    createProvider,
    ProviderTransport,
    resolveFavoriteMedia,
    scopeViewingItems,
    sameFavorite,
} from '@iptvnator/tv/data-access';
import {
    initialData,
    nextEpisode,
    recordProgress,
    recoverSeriesContext,
    seriesAction,
    setWatchState,
    withSeriesContext,
    seriesForEpisode,
    xtreamMediaFavoriteHints,
    type Media,
    type Source,
} from '@iptvnator/tv/util';

const source: Source = {
    id: 'synthetic-source',
    name: 'Synthetic portal',
    provider: 'xtream',
    url: 'https://portal.example',
};
function series(tmdbId: string): Media {
    return {
        id: 'synthetic-series',
        sourceId: source.id,
        providerId: '42',
        kind: 'series',
        title: 'Synthetic series',
        raw: { sharedFavoriteHints: { tmdbId } },
    };
}
function episode(parent: Media, id = '71', number = 1): Media {
    return withSeriesContext(
        {
            id: `synthetic-episode-${id}`,
            sourceId: source.id,
            providerId: id,
            kind: 'episode',
            title: `Synthetic episode ${number}`,
            parentId: parent.id,
            season: 1,
            episode: number,
            raw: {},
        },
        parent
    );
}

test('replacement episode watch actions cannot modify the original series progress', () => {
    const parent = series('100');
    const original = episode(parent);
    const data = recordProgress(
        { ...initialData(), sources: [source] },
        {
            item: original,
            seconds: 99,
            duration: 100,
            watched: true,
            updated: 1,
        }
    );
    const replacement = series('200');
    const [fresh] = scopeViewingItems([episode(replacement)], data);
    assert.notEqual(fresh.id, original.id);
    assert.equal(seriesAction(replacement, [fresh], data)?.kind, 'start');
    const watched = setWatchState(data, fresh, 'watched', 2);
    const reset = setWatchState(watched, fresh, 'reset', 3);
    assert.equal(reset.positions[fresh.id].reset, true);
    assert.equal(reset.positions[original.id], data.positions[original.id]);
    assert.equal(reset.positions[original.id].seconds, 99);
    assert.equal(reset.positions[original.id].watched, true);
    const historyOnly = { ...data, positions: {} };
    const [withoutPosition] = scopeViewingItems(
        [episode(replacement)],
        historyOnly
    );
    assert.notEqual(withoutPosition.id, original.id);
    const recorded = recordProgress(historyOnly, {
        item: withoutPosition,
        seconds: 10,
        duration: 100,
        updated: 2,
    });
    assert(recorded.history.some((entry) => entry.item === original));
});

for (const shared of [false, true])
    test(`sparse episode checkpoints retain parent identity and existing playback scope (shared ${shared})`, () => {
        const parent = {
            ...series('100'),
            raw: { series_id: 42, tmdb_id: 100 },
        };
        if (shared)
            Object.assign(parent.raw, {
                sharedFavoriteHints: { tmdbId: '100' },
            });
        const original = episode(parent);
        const data = recordProgress(
            { ...initialData(), sources: [source] },
            {
                item: original,
                seconds: 20,
                duration: 100,
                updated: 1,
            }
        );
        const sparse = { ...parent, raw: { series_id: 42 } };
        const [current] = scopeViewingItems([episode(sparse)], data);
        assert.equal(current.id, original.id);
        const saved = recordProgress(data, {
            item: current,
            seconds: 40,
            duration: 100,
            updated: 2,
        });
        const retained = seriesForEpisode(saved.positions[original.id].item)!;
        assert.equal(xtreamMediaFavoriteHints(retained).tmdbId, '100');
        assert.deepEqual(
            retained.raw.sharedFavoriteHints,
            shared ? { tmdbId: '100' } : undefined
        );
        assert.equal(retained.raw.localFavoriteHints, undefined);
        assert.notEqual(
            scopeViewingItems(
                [episode({ ...parent, raw: { tmdb_id: 200 } })],
                saved
            )[0].id,
            original.id
        );
    });

test('a changed episode stream ID retains its resume key, successor and local favorite membership', () => {
    const parent = series('100');
    const original = episode(parent);
    const data = recordProgress(
        { ...initialData(), sources: [source], favorites: [original] },
        { item: original, seconds: 15, duration: 100, updated: 1 }
    );
    const [current, next] = scopeViewingItems(
        [episode(parent, '72'), episode(parent, '73', 2)],
        data
    );
    assert.equal(current.id, original.id);
    assert.equal(current.providerId, '72');
    assert(sameFavorite(original, current, 'xtream'));
    assert.equal(nextEpisode(original, [current, next]), next);
    assert.equal(
        seriesAction(parent, [current, next], data)?.progress?.seconds,
        15
    );
    assert.equal(data.positions[original.id].item.providerId, '71');
    const enrichedParent = { ...parent, year: '2026' };
    const combined = scopeViewingItems(
        [original, episode(enrichedParent, '72')],
        data
    );
    assert.equal(combined.length, 1);
    assert.equal(combined[0].id, original.id);
    assert.equal(combined[0].providerId, '72');
});

test('reused episode stream IDs and ambiguous coordinates cannot borrow another episode progress', () => {
    const parent = series('100');
    const original = episode(parent);
    const data = recordProgress(
        { ...initialData(), sources: [source] },
        { item: original, seconds: 15, duration: 100, updated: 1 }
    );
    const [first, second] = scopeViewingItems(
        [episode(parent, '72'), episode(parent, '71', 2)],
        data
    );
    assert.equal(first.id, original.id);
    assert.notEqual(second.id, first.id);
    assert(!sameFavorite(original, second, 'xtream'));
    assert.equal(nextEpisode(original, [first, second]), second);
    const duplicates = scopeViewingItems(
        [episode(parent, '72'), episode(parent, '73')],
        data
    );
    assert.equal(new Set(duplicates.map((item) => item.id)).size, 2);
    assert(duplicates.every((item) => item.id !== original.id));
    assert(!sameFavorite(duplicates[0], duplicates[1], 'xtream'));
});

test('ordinary Xtream catalog metadata cannot replace saved parent identity hints', () => {
    const parent = series('100');
    const original = episode(parent);
    const data = {
        ...initialData(),
        history: [{ item: original, seconds: 15, duration: 100, updated: 1 }],
    };
    const changed = { ...parent, raw: { series_id: 42, tmdb_id: 200 } };
    assert.equal(recoverSeriesContext(data, [changed]), data);
    const sparse = {
        ...parent,
        title: 'Synthetic updated title',
        raw: { series_id: 42 },
    };
    const repaired = recoverSeriesContext(data, [sparse]).history[0].item;
    assert.deepEqual(repaired.parentSeries?.raw.sharedFavoriteHints, {
        tmdbId: '100',
    });
    assert.equal(repaired.seriesTitle, sparse.title);
    const empty = {
        ...sparse,
        raw: { sharedFavoriteHints: { tmdbId: undefined } },
    };
    const retained = recoverSeriesContext(data, [empty]).history[0].item;
    assert.deepEqual(retained.parentSeries?.raw.sharedFavoriteHints, {
        tmdbId: '100',
    });
});

for (const snapshot of [false, true])
    test(`repair from a shared parent keeps ordinary episodes playable offline (snapshot ${snapshot})`, async () => {
        const parent = {
            ...series('100'),
            raw: { series_id: 42, tmdb_id: 100 },
        };
        const original = episode(parent);
        if (!snapshot) delete original.parentSeries;
        original.raw.container_extension = 'mp4';
        const shared = resolveFavoriteMedia(
            source,
            {
                instanceId: 'synthetic-server',
                scope: 'shared',
                sourceId: 'synthetic-library',
                sourceIncarnation: 'current',
                content: { provider: 'xtream', kind: 'series', id: '42' },
            },
            { tmdbId: '100' }
        )!;
        shared.id = parent.id;
        const data = recordProgress(
            { ...initialData(), sources: [source] },
            {
                item: original,
                seconds: 15,
                duration: 100,
                updated: 1,
            }
        );
        const repaired = recoverSeriesContext(data, [shared]);
        const item = repaired.history[0].item;
        assert.equal(item.parentSeries?.raw.sharedFavoriteHints, undefined);
        assert.equal(item.parentSeries?.raw.sharedReference, undefined);
        assert.equal(item.parentSeries?.raw.localFavoriteHints, undefined);
        assert.equal(item.parentSeries?.raw.tmdb_id, '100');
        assert.equal(recoverSeriesContext(repaired, [shared]), repaired);
        let requests = 0;
        const transport = new ProviderTransport('https://backend.example');
        transport.request = async () => {
            requests++;
            throw new Error('Synthetic outage');
        };
        const provider = createProvider(
            source,
            transport,
            async () => undefined
        );
        try {
            assert.match(
                (await provider.resolve(item, new AbortController().signal))
                    .url,
                /\/71\.mp4$/
            );
            assert.equal(requests, 0);
        } finally {
            provider.dispose();
        }
    });

test('a Stalker title-filtered exact hit cannot bypass an unfiltered legacy collision', async () => {
    const portal: Source = { ...source, provider: 'stalker', full: false };
    const transport = new ProviderTransport('https://backend.example');
    transport.request = async (_source, _route, params) => {
        if (params.action === 'get_all_channels') return { js: [] };
        if (params.action === 'create_link') return { js: { cmd: params.cmd } };
        return {
            js: {
                total_items: params.search ? 1 : 2,
                data: params.search
                    ? [
                          {
                              id: '42',
                              name: 'Synthetic renamed channel',
                              cmd: 'https://media.example/wrong',
                          },
                      ]
                    : [
                          { id: '42', cmd: 'https://media.example/wrong' },
                          {
                              id: '1042',
                              stream_id: '42',
                              cmd: 'https://media.example/original',
                          },
                      ],
            },
        };
    };
    const item = resolveFavoriteMedia(
        portal,
        {
            instanceId: 'synthetic-server',
            scope: 'shared',
            sourceId: 'synthetic-shared-source',
            sourceIncarnation: 'generation',
            content: { provider: 'stalker', kind: 'live', id: '42' },
        },
        { title: 'Synthetic renamed channel' }
    );
    assert(item);
    const provider = createProvider(portal, transport, async () => undefined);
    await assert.rejects(
        provider.resolve(item, new AbortController().signal),
        /ambiguous/
    );
    provider.dispose();
});

test('a partial Stalker bulk exact hit is checked against an unfiltered legacy alias', async () => {
    const portal: Source = { ...source, provider: 'stalker', full: false };
    const transport = new ProviderTransport('https://backend.example');
    transport.request = async (_source, _route, params) => ({
        js:
            params.action === 'get_all_channels'
                ? [
                      {
                          id: '42',
                          cmd: 'https://media.example/wrong',
                          use_http_tmp_link: 0,
                          use_load_balancing: 0,
                      },
                  ]
                : {
                      total_items: 1,
                      data: [
                          {
                              id: '1042',
                              stream_id: '42',
                              cmd: 'https://media.example/original',
                          },
                      ],
                  },
    });
    const item = resolveFavoriteMedia(portal, {
        instanceId: 'synthetic-server',
        scope: 'shared',
        sourceId: 'synthetic-shared-source',
        sourceIncarnation: 'generation',
        content: { provider: 'stalker', kind: 'live', id: '42' },
    });
    assert(item);
    const provider = createProvider(portal, transport, async () => undefined);
    await assert.rejects(
        provider.resolve(item, new AbortController().signal),
        /ambiguous/
    );
    provider.dispose();
});

test('a failed Stalker handshake stops fallback scans and consumes the attempt budget', async () => {
    let handshakes = 0;
    let ordered = 0;
    const portal: Source = {
        ...source,
        provider: 'stalker',
        full: false,
        macAddress: '00:00:00:00:00:01',
    };
    const transport = new ProviderTransport('https://backend.example');
    transport.request = async (_source, _route, params) => {
        if (params.action === 'handshake') {
            handshakes++;
            throw new Error('Synthetic handshake failure');
        }
        if (params.action === 'get_ordered_list') ordered++;
        return 'Authorization failed.';
    };
    const item = resolveFavoriteMedia(portal, {
        instanceId: 'synthetic-server',
        scope: 'shared',
        sourceId: 'synthetic-shared-source',
        sourceIncarnation: 'generation',
        content: { provider: 'stalker', kind: 'live', id: '42' },
    });
    assert(item);
    const provider = createProvider(portal, transport, async () => undefined);
    try {
        await assert.rejects(
            provider.resolve(item, new AbortController().signal),
            /repair the session/
        );
        assert.equal(handshakes, 1);
        assert.equal(ordered, 0);
    } finally {
        provider.dispose();
    }
});
