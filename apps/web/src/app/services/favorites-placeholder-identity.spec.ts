import {
    hasXtreamFavoriteIdentityConflict,
    xtreamFavoriteSnapshot,
} from './favorites-reference-adapters';
import { FavoritesXtreamAdapter } from './favorites-xtream-adapter';
import { projectFavoriteBackup } from './favorites-backup-projection';
import { FavoritesPlaylistAdapter } from './favorites-playlist-adapter';
import type { FavoritesSyncClient } from '@iptvnator/services/favorites-sync';
import type { FavoriteEntry } from '@iptvnator/shared/interfaces/favorites-sync';
import type { IXtreamDataSource } from '@iptvnator/portal/xtream/data-access';
import type {
    Playlist,
    XtreamPlaylistBackupEntry,
} from '@iptvnator/shared/interfaces';
const candidate = {
    id: 77,
    xtream_id: 42,
    type: 'movie' as const,
    title: 'Synthetic movie',
    category_id: 3,
    tmdb_id: 100,
    release_year: 2024,
    rating: '',
    added: '',
    poster_url: '',
};
const placeholders = {
    title: 'Synthetic movie',
    tmdbId: '0',
    releaseYear: '0000',
};
const unlocked = {
    active: () => false,
    withholdsEverything: () => false,
    version: () => 0,
};
function fixture() {
    const entry: FavoriteEntry = {
        address: {
            instanceId: 'synthetic-server',
            scope: 'shared',
            sourceId: 'synthetic-source',
            sourceIncarnation: 'first',
            content: { provider: 'xtream', kind: 'movie', id: '42' },
        },
        record: {
            base: { revision: 1, member: true },
            state: { revision: 1, member: true, snapshot: placeholders },
            pending: [],
        },
    };
    const client = {
        options: {
            consent: () => 'synthetic-consent',
            profileActive: () => true,
        },
        contexts: new Map([
            [
                'synthetic-source',
                {
                    sourceId: 'synthetic-source',
                    sourceIncarnation: 'first',
                    provider: 'xtream',
                },
            ],
        ]),
        entries: async () => [entry],
    } as unknown as FavoritesSyncClient;
    return { entry, client };
}

it('treats zero shared hints as unknown while retaining real and explicit conflicts', () => {
    expect(
        hasXtreamFavoriteIdentityConflict(placeholders, candidate, true)
    ).toBe(false);
    expect(
        hasXtreamFavoriteIdentityConflict(
            { tmdbId: '100' },
            { tmdb_id: 0, release_year: 0 }
        )
    ).toBe(false);
    expect(
        hasXtreamFavoriteIdentityConflict(
            { tmdbId: '100' },
            { tmdb_id: 0 },
            true
        )
    ).toBe(true);
    expect(
        hasXtreamFavoriteIdentityConflict({ tmdbId: '200' }, candidate)
    ).toBe(true);
    expect(
        hasXtreamFavoriteIdentityConflict(
            { ...placeholders, identityConflict: true },
            candidate
        )
    ).toBe(true);
    expect(
        hasXtreamFavoriteIdentityConflict(placeholders, {
            ...candidate,
            catalog_missing_reason: 'identity_conflict',
        })
    ).toBe(true);
});

it('never publishes zero numeric placeholders in new shared snapshots', () => {
    expect(
        xtreamFavoriteSnapshot({ ...candidate, tmdb_id: 0, release_year: 0 })
    ).toEqual({ title: candidate.title });
});

it.each([true, false])(
    'preserves current provider identity when projecting legacy zero hints (SQLite %s)',
    async (sqlite) => {
        const f = fixture();
        const raw = {
            getFavorites: async () => [],
            getContentByXtreamId: async () => candidate,
        } as unknown as IXtreamDataSource;
        const rows = await new FavoritesXtreamAdapter(
            f.client,
            () => true,
            sqlite,
            unlocked
        ).project(raw, 'synthetic-source');
        expect(rows[0]).toMatchObject({
            id: 77,
            tmdb_id: 100,
            release_year: 2024,
            catalog_status: 'present',
        });
        expect(rows[0].catalog_missing_reason).toBeUndefined();
        expect(f.entry.record.state.snapshot).toEqual(placeholders);
    }
);

it.each([true, false])(
    'projects a shared favorite with a different catalog date hint (SQLite %s)',
    async (sqlite) => {
        const f = fixture();
        f.entry.record.state.snapshot = {
            title: candidate.title,
            tmdbId: '100',
            releaseYear: '2021',
        };
        const catalog = {
            ...candidate,
            release_year: null,
            catalog_release_year: 2020,
        };
        const raw = {
            getFavorites: async () => [],
            getContentByXtreamId: async () => catalog,
        } as unknown as IXtreamDataSource;
        const rows = await new FavoritesXtreamAdapter(
            f.client,
            () => true,
            sqlite,
            unlocked
        ).project(raw, 'synthetic-source');
        expect(rows[0]).toMatchObject({
            id: 77,
            tmdb_id: 100,
            release_year: 2021,
            catalog_status: 'present',
        });
        expect(rows[0].catalog_missing_reason).toBeUndefined();
        expect(xtreamFavoriteSnapshot(catalog)).not.toHaveProperty(
            'releaseYear'
        );
    }
);

it('keeps compatible retained identity and availability in a backup with shared zero hints', async () => {
    const f = fixture();
    const entry: XtreamPlaylistBackupEntry = {
        portalType: 'xtream',
        exportedId: 'synthetic-source',
        title: 'Synthetic source',
        autoRefresh: false,
        connection: {
            serverUrl: 'https://portal.example',
            username: 'synthetic-user',
        },
        userState: {
            hiddenCategories: [],
            recentlyViewed: [],
            playbackPositions: [],
            favorites: [
                {
                    xtreamId: 42,
                    contentType: 'movie',
                    snapshot: {
                        title: candidate.title,
                        tmdbId: 100,
                        releaseYear: 2024,
                        catalogStatus: 'present',
                    },
                },
            ],
        },
    };
    const result = (await projectFavoriteBackup(
        f.client,
        new FavoritesPlaylistAdapter(f.client, () => true),
        { _id: 'synthetic-source' } as Playlist,
        entry
    )) as XtreamPlaylistBackupEntry;
    expect(result.userState.favorites[0].snapshot).toMatchObject({
        tmdbId: 100,
        releaseYear: 2024,
        catalogStatus: 'present',
    });
    expect(
        result.userState.favorites[0].snapshot?.catalogMissingReason
    ).toBeUndefined();
    expect(entry.userState.favorites[0].snapshot?.tmdbId).toBe(100);
});

it.each([true, false])(
    'preserves a historical saved year instead of adopting a reused ID (SQLite %s)',
    async (sqlite) => {
        const { entry, client } = fixture();
        entry.record.state.snapshot = {
            title: 'Synthetic archived movie',
            releaseYear: '1895',
        };
        const raw = {
            getFavorites: async () => [],
            getContentByXtreamId: async () => candidate,
        } as unknown as IXtreamDataSource;
        const rows = await new FavoritesXtreamAdapter(
            client,
            () => true,
            sqlite,
            unlocked
        ).project(raw, 'synthetic-source');
        expect(rows[0]).toMatchObject({
            title: 'Synthetic archived movie',
            release_year: 1895,
            id: null,
            catalog_missing_reason: 'identity_conflict',
        });
        expect(
            xtreamFavoriteSnapshot({ ...candidate, release_year: 1895 })
                .releaseYear
        ).toBe('1895');
    }
);
