import assert from 'node:assert/strict';
import { test } from 'node:test';
import { favoriteDisplayKey } from '@iptvnator/tv/data-access';
import type { Media } from '@iptvnator/tv/util';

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
