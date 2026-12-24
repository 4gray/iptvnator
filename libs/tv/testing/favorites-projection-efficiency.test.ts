import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    favoriteItems,
    isFavoriteItem,
    queueFavorite,
    sharedFavoriteCounts,
} from '@iptvnator/tv/data-access';
import type { FavoriteAddress } from '@iptvnator/shared/interfaces/favorites-sync';
import { identity, type Source } from '@iptvnator/tv/util';
import {
    source,
    context,
    liveItem,
    address,
    sharedData,
} from './favorites-fixture';

test('favorite projection validation scales with shared rows, not local × shared', () => {
    const items = Array.from({ length: 100 }, (_, i) => ({
        ...liveItem,
        id: identity(source, 'live', String(i + 1)),
        providerId: String(i + 1),
    }));
    let data = sharedData({ favorites: items });
    for (const item of items) {
        data = queueFavorite(
            data,
            source,
            item,
            false,
            context,
            { provider: 'xtream', kind: 'live', id: item.providerId },
            data.favoritesConsent,
            'tv-1'
        ).data;
    }
    let reads = 0;
    for (const entry of Object.values(data.sharedFavorites)) {
        const value = entry.address;
        Object.defineProperty(entry, 'address', {
            get: () => {
                reads++;
                return value;
            },
        });
    }
    let sourceReads = 0;
    const sources: Source[] = Array.from({ length: 40 }, (_, i) => ({
        ...source,
        id: 'other-' + i,
        libraryId: 'other-' + i,
    }));
    sources.push({ ...source });
    for (const candidate of sources) {
        const value = candidate.libraryId;
        Object.defineProperty(candidate, 'libraryId', {
            get: () => {
                sourceReads++;
                return value;
            },
        });
    }
    assert.deepEqual(favoriteItems({ ...data, sources }), []);
    assert.ok(
        sourceReads <= sources.length * 3,
        'expected bounded link reads, got ' + sourceReads
    );
    assert.ok(
        reads <= items.length,
        `expected one validation per row, got ${reads}`
    );
});

test('ordered duplicate membership, foreign rows, unresolved rows and local archive retain original semantics', () => {
    const second = { ...liveItem, id: 'second' };
    const localOnly = { ...liveItem, id: 'local-only' };
    const foreign = { ...liveItem, id: 'foreign' };
    const orphan = { ...liveItem, id: 'orphan', sourceId: 'retired-source' };
    const row = (
        media: typeof liveItem | undefined,
        member: boolean,
        change: Partial<FavoriteAddress> = {}
    ) => ({
        address: { ...address, ...change },
        media,
        record: {
            base: { revision: 1, member },
            state: { revision: 1, member },
            pending: [],
        },
    });
    const data = sharedData({
        favorites: [liveItem, second, localOnly],
        sharedFavorites: {
            inactive: row(liveItem, true, { instanceId: 'foreign' }),
            wrongProfile: row(liveItem, true, {
                scope: 'profile:11111111-2222-4333-8444-555555555555',
            }),
            first: row(liveItem, false),
            later: row(liveItem, true),
            second: row(second, true),
            secondRemoval: row(second, false),
            foreign: row(foreign, true, { sourceIncarnation: 'old' }),
            orphan: row(orphan, true),
            unresolved: row(undefined, true),
            additional: row({ ...liveItem, id: 'new' }, true),
            additionalDuplicate: row({ ...liveItem, id: 'new' }, true),
        },
    });
    assert.deepEqual(
        favoriteItems(data).map((item) => item.id),
        ['second', 'local-only', 'new', 'new']
    );
    assert.deepEqual(favoriteItems(data, false), favoriteItems(data, true));
    assert.deepEqual(
        sharedFavoriteCounts(data, false),
        sharedFavoriteCounts(data, true)
    );
    assert.equal(isFavoriteItem(data, liveItem), false);
    assert.equal(isFavoriteItem(data, second), true);
    assert.strictEqual(
        favoriteItems({ ...data, favoritesMode: 'local' }),
        data.favorites
    );
});
