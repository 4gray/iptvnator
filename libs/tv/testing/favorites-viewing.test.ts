import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    favoriteItems,
    mergeFavoriteSource,
    resolveFavoriteMedia,
    sameFavorite,
    scopeFavoriteSelection,
} from '@iptvnator/tv/data-access';
import {
    hydrateUserData,
    initialData,
    recordProgress,
    recoverSeriesContext,
    withSeriesContext,
    type Media,
    type Source,
} from '@iptvnator/tv/util';
import {
    favoriteAddressKey,
    type FavoriteAddress,
} from '@iptvnator/shared/interfaces/favorites-sync';

const source: Source = {
    id: 'synthetic-source',
    libraryId: 'synthetic-shared-source',
    name: 'Synthetic portal',
    provider: 'xtream',
    url: 'https://portal.example',
};
const address: FavoriteAddress = {
    instanceId: 'synthetic-server',
    scope: 'shared',
    sourceId: source.libraryId!,
    sourceIncarnation: 'generation',
    content: { provider: 'xtream', kind: 'movie', id: '42' },
};

test('distinct Xtream favorites retain separate resume records without moving the original progress', () => {
    const original = resolveFavoriteMedia(source, address, {
        title: 'Synthetic original movie',
        tmdbId: '100',
    });
    const replacement = resolveFavoriteMedia(source, address, {
        title: 'Synthetic replacement movie',
        tmdbId: '200',
    });
    assert(original && replacement);
    original.raw = { stream_id: 42, tmdb_id: 100, container_extension: 'mp4' };
    const base = {
        ...initialData(),
        sources: [source],
        favorites: [original],
        favoritesMode: 'shared' as const,
        favoritesConsent: 'synthetic-consent',
        library: {
            instanceId: address.instanceId,
            url: 'https://library.example',
            token: '',
            lastSync: 0,
            originals: {},
        },
    };
    const old = { item: original, seconds: 15, duration: 100, updated: 1 };
    const data = mergeFavoriteSource(
        recordProgress(base, old),
        source,
        {
            sourceId: address.sourceId,
            sourceIncarnation: address.sourceIncarnation,
            provider: 'xtream',
        },
        [
            {
                address,
                state: {
                    member: true,
                    revision: 1,
                    snapshot: { tmdbId: '200' },
                },
            },
        ],
        new Map([[favoriteAddressKey(address), replacement]])
    );
    const [local, shared] = favoriteItems(data);
    assert.equal(local.id, original.id);
    assert.notEqual(shared.id, local.id);
    assert.equal(data.positions[shared.id], undefined);
    assert(sameFavorite(shared, replacement, 'xtream'));
    assert(!sameFavorite(shared, original, 'xtream'));
    const current = recordProgress(data, {
        item: shared,
        seconds: 40,
        duration: 120,
        updated: 2,
    });
    assert.equal(current.positions[original.id].seconds, 15);
    assert.equal(current.positions[shared.id].seconds, 40);
    assert.equal(current.history.length, 2);
    const restarted = hydrateUserData(JSON.parse(JSON.stringify(current)));
    assert.equal(favoriteItems(restarted)[1].id, shared.id);
    assert.equal(scopeFavoriteSelection(replacement, restarted).id, shared.id);
    assert.equal(restarted.positions[original.id].seconds, 15);
    const catalog = { ...replacement, raw: { stream_id: 42, tmdb_id: 200 } };
    assert.equal(scopeFavoriteSelection(catalog, restarted).id, shared.id);
    assert.equal(
        scopeFavoriteSelection({ ...catalog, year: '2026' }, restarted).id,
        shared.id
    );
    assert.deepEqual(current.favorites, [original]);
    const oldSeries = resolveFavoriteMedia(
        source,
        {
            ...address,
            content: { provider: 'xtream', kind: 'series', id: '42' },
        },
        { title: 'Synthetic original series', tmdbId: '100' }
    );
    const newSeries = resolveFavoriteMedia(
        source,
        {
            ...address,
            content: { provider: 'xtream', kind: 'series', id: '42' },
        },
        { title: 'Synthetic replacement series', tmdbId: '200' }
    );
    assert(oldSeries && newSeries);
    const episode = withSeriesContext(
        {
            ...original,
            id: 'synthetic-episode',
            kind: 'episode',
            parentId: oldSeries.id,
            title: 'Synthetic episode',
        },
        oldSeries
    );
    assert.equal(withSeriesContext(episode, newSeries), episode);
});

test('a local embedded Stalker episode does not acquire a synced lazy-series reference', () => {
    const portal: Source = { ...source, provider: 'stalker' };
    const embedded = resolveFavoriteMedia(
        portal,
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
        portal,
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
    delete embedded.raw.sharedReference;
    const episode: Media = withSeriesContext(
        {
            id: 'synthetic-episode',
            sourceId: portal.id,
            providerId: '1',
            kind: 'episode',
            title: 'Synthetic episode',
            parentId: embedded.id,
            raw: {},
        },
        embedded
    );
    const data = {
        ...initialData(),
        history: [{ item: episode, seconds: 15, duration: 100, updated: 1 }],
    };
    assert.equal(recoverSeriesContext(data, [lazy]), data);
    assert.equal(withSeriesContext(episode, lazy), episode);
    const current = { ...embedded, title: 'Synthetic updated embedded series' };
    assert.equal(
        recoverSeriesContext(data, [lazy, current]).history[0].item.seriesTitle,
        current.title
    );
});
