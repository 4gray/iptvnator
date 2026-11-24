import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    favoriteDisplayKey,
    favoriteItems,
    queueFavorite,
} from '@iptvnator/tv/data-access';
import { initialData, type Media, type UserData } from '@iptvnator/tv/util';

test('shared Xtream card keys survive enriched hints while replacements and local collisions stay distinct', () => {
    const item: Media = {
        id: 'synthetic-movie',
        sourceId: 'synthetic-source',
        providerId: '42',
        kind: 'movie',
        title: 'Synthetic movie',
        raw: { sharedFavoriteIncarnation: 'first' },
    };
    const enriched = {
        ...item,
        raw: { ...item.raw, tmdb_id: 100, year: '2020' },
    };
    assert.equal(
        favoriteDisplayKey(item, 'xtream'),
        favoriteDisplayKey(enriched, 'xtream')
    );
    const replacement = {
        ...enriched,
        raw: { ...enriched.raw, sharedFavoriteIncarnation: 'second' },
    };
    assert.notEqual(
        favoriteDisplayKey(enriched, 'xtream'),
        favoriteDisplayKey(replacement, 'xtream')
    );
    const local = { ...enriched, raw: { tmdb_id: 100, year: '2020' } };
    const conflict = { ...local, raw: { tmdb_id: 200, year: '2020' } };
    assert.notEqual(
        favoriteDisplayKey(local, 'xtream'),
        favoriteDisplayKey(enriched, 'xtream')
    );
    assert.notEqual(
        favoriteDisplayKey(local, 'xtream'),
        favoriteDisplayKey(conflict, 'xtream')
    );
});

test('re-saving a removed shared title moves it after the newer title in the projection', () => {
    const source = {
        id: 'synthetic-source',
        libraryId: 'synthetic-library',
        name: 'Synthetic provider',
        provider: 'xtream' as const,
        url: 'https://portal.example',
    };
    const context = {
        sourceId: source.libraryId,
        sourceIncarnation: 'first',
        provider: source.provider,
    };
    let data = {
        ...initialData(),
        sources: [source],
        favoritesMode: 'shared' as const,
        favoritesConsent: 'synthetic-consent',
        favoritesDeviceId: 'synthetic-device',
        sharedFavoriteContexts: { [context.sourceId]: context },
        library: {
            instanceId: 'synthetic-instance',
            url: 'https://library.example',
            token: '',
            lastSync: 0,
            originals: {},
        },
    } as UserData;
    function edit(id: string, member: boolean) {
        const item: Media = {
            id,
            providerId: id,
            sourceId: source.id,
            kind: 'movie',
            title: `Synthetic movie ${id}`,
            raw: {},
        };
        data = queueFavorite(
            data,
            source,
            item,
            member,
            context,
            { provider: 'xtream', kind: 'movie', id },
            data.favoritesConsent,
            data.favoritesDeviceId
        ).data;
    }
    edit('42', true);
    edit('43', true);
    assert.deepEqual(
        favoriteItems(data).map((item) => item.providerId),
        ['42', '43']
    );
    edit('42', false);
    edit('42', true);
    assert.deepEqual(
        favoriteItems(data).map((item) => item.providerId),
        ['43', '42']
    );

    const archived = [100, 200].map((tmdbId): Media => ({
        id: 'archived-42',
        providerId: '42',
        sourceId: source.id,
        kind: 'movie',
        title: `Synthetic archive ${tmdbId}`,
        raw: { sharedFavoriteIncarnation: 'first', tmdb_id: tmdbId },
    }));
    for (const mode of ['local', 'shared'] as const) {
        const cards = favoriteItems({
            ...data,
            favoritesMode: mode,
            favorites: archived,
        });
        const keys = cards.map((item) => favoriteDisplayKey(item, 'xtream'));
        assert.equal(new Set(keys).size, cards.length);
        assert.equal(
            cards.filter((item) => item.raw.localFavoriteArchive).length,
            2
        );
    }
});
