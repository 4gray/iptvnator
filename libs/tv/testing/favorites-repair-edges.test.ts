import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as tv from '@iptvnator/tv/util';
import { scopeViewingItems } from '@iptvnator/tv/data-access';

const source: tv.Source = {
    id: 'synthetic-xtream',
    provider: 'xtream',
    name: 'Synthetic portal',
    url: 'https://portal.example',
};
const parent = (incarnation: string | null): tv.Media => ({
    id: 'synthetic-parent',
    sourceId: source.id,
    providerId: '42',
    kind: 'series',
    title: 'Synthetic series',
    raw: {
        localFavoriteHints: { tmdbId: '100' },
        sharedFavoriteIncarnation: incarnation,
    },
});
const episode = (
    series: tv.Media,
    id = 'synthetic-episode',
    providerId = '71'
): tv.Media =>
    tv.withSeriesContext(
        {
            id,
            sourceId: series.sourceId,
            providerId,
            kind: 'episode',
            parentId: series.id,
            title: 'Synthetic episode',
            season: 1,
            episode: 1,
            raw: {},
        },
        series
    );

test('an unverified parent repair preserves a verified checkpoint incarnation', () => {
    const saved = episode(parent('retired'));
    const repaired = tv.withSeriesContext(saved, parent(null), true);
    assert.equal(
        repaired.parentSeries?.raw.sharedFavoriteIncarnation,
        'retired'
    );
    const data = tv.recordProgress(
        { ...tv.initialData(), sources: [source] },
        { item: repaired, seconds: 30, duration: 100, updated: 1 }
    );
    assert.notEqual(
        scopeViewingItems([episode(parent('replacement'))], data)[0].id,
        saved.id
    );
});

test('nonportable local Stalker series IDs remain usable without crashing another provider catalog', () => {
    const stalker: tv.Source = {
        ...source,
        id: 'synthetic-stalker',
        provider: 'stalker',
    };
    const series: tv.Media = {
        ...parent('first'),
        sourceId: stalker.id,
        providerId: 'series/42',
        raw: { id: 'series/42', origin: 'series' },
    };
    const saved = episode(series);
    const movie: tv.Media = {
        id: 'synthetic-movie',
        sourceId: source.id,
        providerId: '42',
        kind: 'movie',
        title: 'Synthetic movie',
        raw: {},
    };
    const data = tv.recordProgress(
        {
            ...tv.initialData(),
            sources: [source, stalker],
            favorites: [series],
        },
        { item: saved, seconds: 30, duration: 100, updated: 1 }
    );
    assert.doesNotThrow(() => scopeViewingItems([movie], data));
    assert.doesNotThrow(() => scopeViewingItems([saved], data));
    assert.equal(tv.sameSeriesIdentity(series, { ...series }), true);
    assert(tv.seriesListKey(saved));
});

test('verified episode stream wins over an older progress key when both streams reappear', () => {
    const series = parent('first');
    const old = episode(series, 'synthetic-original-key', '71');
    const current = { ...old, providerId: '72' };
    const fresh = episode(series, 'synthetic-current-key', '72');
    const next = { ...episode(series, 'synthetic-next', '73'), episode: 2 };
    assert.equal(tv.findEpisode(current, [old, fresh, next])?.providerId, '72');
    assert.equal(tv.nextEpisode(current, [old, fresh, next])?.id, next.id);
});
