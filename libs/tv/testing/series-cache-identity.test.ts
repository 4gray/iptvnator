import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as tv from '@iptvnator/tv/util';

test('Home never borrows another typed Stalker series list and retains each mode independently', () => {
    const source: tv.Source = {
        id: 'synthetic-source',
        provider: 'stalker',
        name: 'Synthetic portal',
        url: 'https://portal.example',
    };
    const episodes = (mode: 'embedded' | 'lazy' | 'regular') => {
        const parent: tv.Media = {
            id: 'synthetic-parent',
            sourceId: source.id,
            providerId: '42',
            kind: 'series',
            title: `Synthetic ${mode} series`,
            raw: {
                id: '42',
                origin: mode === 'regular' ? 'series' : 'vod',
                is_series: true,
                sharedReference: {
                    provider: 'stalker',
                    kind: 'series',
                    mode,
                    id: '42',
                },
            },
        };
        return [1, 2].map((number) =>
            tv.withSeriesContext(
                {
                    id: `synthetic-${mode}-${number}`,
                    sourceId: source.id,
                    providerId: String(70 + number),
                    kind: 'episode',
                    parentId: parent.id,
                    title: `Synthetic episode ${number}`,
                    season: 1,
                    episode: number,
                    raw: {},
                },
                parent
            )
        );
    };
    const embedded = episodes('embedded'),
        lazy = episodes('lazy'),
        regular = episodes('regular');
    const malformed = {
        ...tv.seriesForEpisode(lazy[0])!,
        raw: {
            sharedReference: {
                provider: 'stalker',
                kind: 'series',
                mode: 'invalid',
                id: '42',
            },
        },
    };
    assert.equal(tv.seriesListKey(malformed), undefined);
    const save = (data: tv.UserData, item: tv.Media, updated: number) =>
        tv.recordProgress(data, { item, seconds: 95, duration: 100, updated });
    let data = save({ ...tv.initialData(), sources: [source] }, lazy[0], 1);
    assert.deepEqual(
        tv.continueWatching(data, 8, new Map([[lazy[0].parentId!, embedded]])),
        []
    );
    assert.equal(
        tv.seriesAction(tv.seriesForEpisode(lazy[0])!, embedded, data),
        undefined
    );
    assert.deepEqual(
        tv
            .orderedEpisodes(tv.seriesForEpisode(lazy[0])!, [
                ...embedded,
                ...lazy,
            ])
            .map((episode) => episode.id),
        lazy.map((episode) => episode.id)
    );
    assert.equal(
        tv.nextEpisode({ ...lazy[0], parentSeries: undefined }, lazy)?.id,
        lazy[1].id
    );
    const key = (episode: tv.Media) => tv.seriesListKey(episode)!;
    assert.equal(
        new Set([embedded, lazy, regular].map((list) => key(list[0]))).size,
        3
    );
    assert.deepEqual(
        tv.continueWatching(data, 8, new Map([[key(lazy[0]), embedded]])),
        []
    );
    data = save(data, embedded[0], 2);
    data = save(data, regular[0], 3);
    const lists = new Map(
        [embedded, lazy, regular].map((list) => [key(list[0]), list])
    );
    assert.deepEqual(
        tv.continueWatching(data, 8, lists).map((progress) => progress.item.id),
        [regular[1].id, embedded[1].id, lazy[1].id]
    );
});

test('Home separates reused Xtream parent IDs while compatible sparse snapshots share a list', () => {
    const source: tv.Source = {
        id: 'synthetic-xtream',
        provider: 'xtream',
        name: 'Synthetic portal',
        url: 'https://portal.example',
    };
    const episode = (id: string, tmdb_id?: string, year?: string): tv.Media =>
        tv.withSeriesContext(
            {
                id,
                sourceId: source.id,
                providerId: '71',
                kind: 'episode',
                parentId: 'synthetic-parent',
                title: 'Synthetic episode',
                season: 1,
                episode: 1,
                raw: {},
            },
            {
                id: 'synthetic-parent',
                sourceId: source.id,
                providerId: '42',
                kind: 'series',
                title: 'Synthetic series',
                raw: { tmdb_id, year },
            }
        );
    const original = episode('synthetic-original', '100', '2020');
    const replacement = episode('synthetic-replacement', '200', '2021');
    const sparse = episode('synthetic-sparse', undefined, '2020');
    let data = tv.recordProgress(
        { ...tv.initialData(), sources: [source] },
        { item: original, seconds: 30, duration: 100, updated: 1 }
    );
    data = tv.recordProgress(data, {
        item: replacement,
        seconds: 30,
        duration: 100,
        updated: 2,
    });
    assert.deepEqual(
        tv.continueWatching(data).map((p) => p.item.id),
        [replacement.id, original.id]
    );
    const key = (item: tv.Media) =>
        tv.seriesListKey(item, tv.seriesForEpisode(item), data);
    assert.notEqual(key(original), key(replacement));
    assert.equal(key(original), key(sparse));
    assert.equal(key(episode('synthetic-unknown')), undefined);
    data = tv.recordProgress(data, {
        item: sparse,
        seconds: 30,
        duration: 100,
        updated: 3,
    });
    assert.deepEqual(
        tv.continueWatching(data).map((p) => p.item.id),
        [sparse.id, replacement.id]
    );
});

test('a sparse Stalker series inherits hints from its own mode when another mode shares its ID', () => {
    const source: tv.Source = {
        id: 'synthetic-source',
        name: 'Synthetic portal',
        provider: 'stalker',
        url: 'https://portal.example',
    };
    const parent = (mode: 'regular' | 'lazy', tmdb?: number): tv.Media => ({
        id: 'synthetic-parent',
        sourceId: source.id,
        providerId: '42',
        kind: 'series',
        title: `Synthetic ${mode} series`,
        raw: {
            sharedReference: {
                provider: 'stalker',
                kind: 'series',
                mode,
                id: '42',
            },
            tmdb,
        },
    });
    const regular = parent('regular', 100);
    const knownLazy = parent('lazy', 100);
    const sparseLazy = parent('lazy');
    const data = {
        ...tv.initialData(),
        sources: [source],
        favorites: [regular, knownLazy],
    };
    assert.equal(
        tv.seriesListKey(sparseLazy, sparseLazy, data),
        tv.seriesListKey(knownLazy, knownLazy, data)
    );
    assert.notEqual(
        tv.seriesListKey(sparseLazy, sparseLazy, data),
        tv.seriesListKey(regular, regular, data)
    );
});
