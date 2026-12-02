import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { ParentalLockService, PlaylistsService } from '@iptvnator/services';
import type { Playlist, StalkerPortalItem } from '@iptvnator/shared/interfaces';
import { StalkerCollectionMetadataService } from './stalker-collection-metadata.service';
import { StalkerFavoritePlaybackResolver } from './stalker-favorite-playback.service';

const source = {
    _id: 'synthetic-source',
    portalUrl: 'https://portal.example/load.php',
    macAddress: '00:11:22:33:44:55',
    sourceSyncRevision: 'synthetic-first',
} as Playlist;
const sparse = {
    id: '42',
    title: 'Synthetic series',
    favoriteContentType: 'vod',
    series: [1, 2, 3, 4],
} as StalkerPortalItem;
const fresh = {
    ...sparse,
    cover: 'https://artwork.example/series.jpg',
    description: 'Synthetic provider synopsis',
    cmd: 'synthetic-private-command',
};
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe('received Stalker collection metadata', () => {
    let service: StalkerCollectionMetadataService;
    let metadata: jest.Mock;
    let current: Playlist;
    let version: number;
    let isStalkerCategoryLocked: jest.Mock;
    beforeEach(() => {
        current = { ...source };
        version = 0;
        isStalkerCategoryLocked = jest.fn(() => false);
        metadata = jest.fn(async () => fresh);
        TestBed.configureTestingModule({
            providers: [
                StalkerCollectionMetadataService,
                {
                    provide: PlaylistsService,
                    useValue: { getPlaylistById: () => of(current) },
                },
                {
                    provide: ParentalLockService,
                    useValue: {
                        version: () => version,
                        isStalkerCategoryLocked,
                    },
                },
                {
                    provide: StalkerFavoritePlaybackResolver,
                    useValue: { metadata },
                },
            ],
        });
        service = TestBed.inject(StalkerCollectionMetadataService);
    });
    afterEach(() => jest.restoreAllMocks());

    it.each(['regular', 'embedded', 'lazy'] as const)(
        'fills favorites and recent artwork/description in the background (%s)',
        async (mode) => {
            const item = {
                ...sparse,
                favoriteContentType:
                    mode === 'regular' ? ('series' as const) : ('vod' as const),
                series: mode === 'embedded' ? [1, 2, 3, 4] : undefined,
                is_series: mode === 'lazy' ? true : undefined,
            };
            const playlist = {
                ...source,
                favorites: [item],
                recentlyViewed: [{ ...item, added_at: '2026-01-01T00:00:00Z' }],
            };
            expect(service.project(playlist).favorites![0]).toBe(item);
            await settle();
            const projected = service.project(playlist);
            expect(projected.favorites![0]).toMatchObject({
                id: '42',
                cover: fresh.cover,
                info: { description: fresh.description },
            });
            expect(projected.recentlyViewed![0]).toMatchObject({
                cover: fresh.cover,
                added_at: '2026-01-01T00:00:00Z',
            });
            expect(metadata).toHaveBeenCalledTimes(1);
            expect(JSON.stringify(projected)).not.toContain(fresh.cmd);
            expect(playlist.favorites[0]).toEqual(item);
            expect(service.revision()).toBe(1);
        }
    );

    it('shows saved favorite artwork on matching history before portal hydration', () => {
        const recent = { ...sparse, added_at: '2026-01-01T00:00:00Z' };
        const playlist = {
            ...source,
            favorites: [{ ...fresh, cover: '/artwork/synthetic.jpg' }],
            recentlyViewed: [recent],
        };

        const projected = service.project(playlist).recentlyViewed?.[0];
        expect(projected).toEqual({
            ...recent,
            cover: 'https://portal.example/artwork/synthetic.jpg',
            favoriteArtwork: {
                url: 'https://portal.example/artwork/synthetic.jpg',
                fillsCover: true,
            },
        });
        expect(recent).not.toHaveProperty('cover');
    });

    it('keeps the history cover primary and the favorite cover available', () => {
        const recent = {
            ...sparse,
            cover: 'https://artwork.example/history.jpg',
        };
        const playlist = {
            ...source,
            favorites: [fresh],
            recentlyViewed: [recent],
        };

        expect(service.project(playlist).recentlyViewed?.[0]).toMatchObject({
            cover: recent.cover,
            favoriteArtwork: { url: fresh.cover, fillsCover: false },
        });
        expect(recent).not.toHaveProperty('favoriteArtwork');
    });

    it('keeps saved artwork and parental checks scoped to the recorded catalog', () => {
        const favorite = {
            ...fresh,
            favoriteContentType: 'series' as const,
            category_id: '99',
        };
        const regular = {
            ...sparse,
            favoriteContentType: 'series' as const,
            series: [],
        };
        const playlist = {
            ...source,
            favorites: [favorite],
            recentlyViewed: [sparse, regular],
        };
        const [vod, series] = service.project(playlist).recentlyViewed!;
        expect(vod).not.toHaveProperty('favoriteArtwork');
        expect(series).toMatchObject({ favoriteArtwork: { url: fresh.cover } });
        expect(isStalkerCategoryLocked).toHaveBeenCalledWith(
            source._id,
            'series',
            favorite.category_id
        );
        isStalkerCategoryLocked.mockReturnValue(true);
        expect(
            service.project(playlist).recentlyViewed?.[1]
        ).not.toHaveProperty('favoriteArtwork');
    });

    it('matches local artwork for historical IDs outside the sync format', async () => {
        const id = 'synthetic/local item';
        const recent = { ...sparse, id };
        const playlist = {
            ...source,
            favorites: [
                { id: 'synthetic/live item', category_id: 'itv' },
                { ...fresh, id },
            ],
            recentlyViewed: [recent],
        };

        expect(service.project(playlist).recentlyViewed?.[0]).toMatchObject({
            id,
            cover: fresh.cover,
        });
        await settle();
        expect(metadata).toHaveBeenCalledTimes(1);
    });

    it('retains a borrowed favorite cover’s match and original artwork', () => {
        const cover = 'https://image.tmdb.org/t/p/w500/synthetic.jpg';
        const playlist = {
            ...source,
            favorites: [
                {
                    ...fresh,
                    cover,
                    info: {
                        movie_image: cover,
                        tmdb_id: 42,
                        tmdb_match_mode: 'automatic',
                        tmdb_provider_info: {
                            movie_image: '/artwork/original.jpg',
                        },
                    },
                },
            ],
            recentlyViewed: [sparse],
        };
        expect(service.project(playlist).recentlyViewed?.[0]).toMatchObject({
            cover: 'https://portal.example/artwork/original.jpg',
            favoriteArtwork: {
                url: cover,
                tmdbMatch: {
                    tmdbId: 42,
                    mode: 'automatic',
                    original: '/artwork/original.jpg',
                    mediaType: 'tv',
                },
            },
        });
    });

    it('keeps a favorite provider screenshot alongside a saved TMDB cover', () => {
        const cover = 'https://image.tmdb.org/t/p/w500/synthetic.jpg';
        const providerCover = 'https://portal.example/artwork/screenshot.jpg';
        const playlist = {
            ...source,
            favorites: [
                {
                    ...fresh,
                    cover,
                    screenshot_uri: '/artwork/screenshot.jpg',
                    info: {
                        movie_image: cover,
                        tmdb_id: 42,
                        tmdb_match_mode: 'automatic',
                    },
                },
            ],
            recentlyViewed: [sparse],
        };
        expect(service.project(playlist).recentlyViewed?.[0]).toMatchObject({
            cover: providerCover,
            favoriteArtwork: {
                url: cover,
                tmdbMatch: { original: providerCover },
            },
        });
    });

    it('keeps nested TMDB history artwork separate from the projected provider cover', () => {
        const movieImage = 'https://image.tmdb.org/t/p/w500/synthetic.jpg';
        const info = {
            description: 'Synthetic synopsis',
            movie_image: movieImage,
            tmdb_id: 42,
            tmdb_match_mode: 'automatic',
        };
        const playlist = {
            ...source,
            favorites: [fresh],
            recentlyViewed: [{ ...sparse, info }],
        };
        expect(service.project(playlist).recentlyViewed?.[0]).toMatchObject({
            cover: fresh.cover,
            info: { movie_image: movieImage },
            favoriteArtwork: { url: fresh.cover, fillsCover: true },
        });
    });

    it('uses portal artwork when it arrives after a borrowed favorite cover', async () => {
        const cover = 'https://image.tmdb.org/t/p/w500/synthetic.jpg';
        const playlist = {
            ...source,
            favorites: [
                {
                    ...fresh,
                    cover,
                    info: {
                        movie_image: cover,
                        tmdb_id: 42,
                        tmdb_match_mode: 'automatic',
                    },
                },
            ],
            recentlyViewed: [sparse],
        };
        expect(service.project(playlist).recentlyViewed?.[0]).toMatchObject({
            cover: undefined,
            favoriteArtwork: { url: cover, fillsCover: false },
        });
        await settle();
        const recent = service.project(playlist).recentlyViewed?.[0];
        expect(recent).toMatchObject({
            cover: fresh.cover,
            info: { movie_image: fresh.cover },
            favoriteArtwork: { url: cover, fillsCover: false },
        });
        expect(metadata).toHaveBeenCalledTimes(1);
    });

    it.each(['kind', 'mode', 'lock'] as const)(
        'withholds the saved favorite poster when the %s differs',
        (reason) => {
            const favorite = { ...fresh, category_id: '99' };
            if (reason === 'kind') favorite.series = [];
            if (reason === 'mode') {
                favorite.series = [];
                favorite.is_series = true;
            }
            if (reason === 'lock') {
                isStalkerCategoryLocked.mockImplementation(
                    (_id, _kind, category) => category === '99'
                );
            }
            const playlist = {
                ...source,
                favorites: [favorite],
                recentlyViewed: [sparse],
            };

            expect(service.project(playlist).recentlyViewed?.[0]).toBe(sparse);
        }
    );

    it.each([
        [
            { cover: 'HTTPS://artwork.example/synthetic.jpg' },
            'https://artwork.example/synthetic.jpg',
        ],
        [
            { screenshot_uri: '/artwork/synthetic.jpg' },
            'https://portal.example/artwork/synthetic.jpg',
        ],
        [
            { cover: 'artwork/synthetic.jpg' },
            'https://portal.example/artwork/synthetic.jpg',
        ],
        [
            { info: { movie_image: '//artwork.example/synthetic.jpg' } },
            'https://artwork.example/synthetic.jpg',
        ],
        [
            {
                cover: 'javascript:synthetic',
                screenshot_uri: '/artwork/synthetic.jpg',
            },
            'https://portal.example/artwork/synthetic.jpg',
        ],
    ])(
        'resolves received artwork against the portal (%j)',
        async (artwork, cover) => {
            metadata.mockResolvedValueOnce({
                ...fresh,
                cover: undefined,
                ...artwork,
            });
            service.item(source, sparse);
            await settle();
            expect(service.item(source, sparse)).toMatchObject({
                cover,
                info: { movie_image: cover },
            });
        }
    );

    it.each(['source', 'device', 'locks'] as const)(
        'discards a late lookup after %s changes',
        async (change) => {
            let release!: (value: typeof fresh) => void;
            metadata.mockImplementationOnce(
                () =>
                    new Promise((resolve) => {
                        release = resolve;
                    })
            );
            service.item(source, sparse);
            await settle();
            if (change === 'source')
                current = {
                    ...source,
                    sourceSyncRevision: 'synthetic-replacement',
                };
            else if (change === 'device')
                current = {
                    ...source,
                    stalkerSerialNumber: 'synthetic-replacement',
                };
            else version++;
            release(fresh);
            await settle();
            expect(service.revision()).toBe(0);
            expect(service.item(source, sparse)).toBe(sparse);
        }
    );

    it('preserves enriched presentation, playback commands and episode arrays while filling artwork', async () => {
        const episodes = [1];
        const item = {
            ...sparse,
            series: episodes,
            cmd: 'synthetic-active-command',
            info: {
                name: 'Synthetic existing title',
                description: 'Synthetic enriched synopsis',
            },
        };
        service.item(source, item);
        await settle();
        const projected = service.item(source, item);
        expect(projected).toMatchObject({
            cover: fresh.cover,
            cmd: item.cmd,
            info: item.info,
        });
        expect(projected.series).toBe(episodes);
        expect(item.cover).toBeUndefined();
    });

    it('keeps the snapshot readable during an outage and retries after a backoff', async () => {
        const now = jest.spyOn(Date, 'now').mockReturnValue(1000);
        metadata.mockRejectedValueOnce(new Error('Synthetic portal offline'));
        expect(service.item(source, sparse)).toBe(sparse);
        await settle();
        expect(service.item(source, sparse)).toBe(sparse);
        expect(metadata).toHaveBeenCalledTimes(1);
        now.mockReturnValue(31_001);
        service.item(source, sparse);
        await settle();
        expect(service.item(source, sparse)).toMatchObject({
            cover: fresh.cover,
        });
        expect(metadata).toHaveBeenCalledTimes(2);
    });

    it('shares hydrated metadata with a native inventory row that omits payload-only fields', async () => {
        current = { ...source, stalkerSerialNumber: 'synthetic-device' };
        service.item(current, sparse);
        await settle();
        const {
            sourceSyncRevision: _revision,
            stalkerSerialNumber: _serial,
            ...nativeMeta
        } = current;
        expect(service.item(nativeMeta, sparse)).toMatchObject({
            cover: fresh.cover,
        });
        expect(metadata).toHaveBeenCalledTimes(1);
    });

    it('serializes sparse-card lookups without blocking their initial projection', async () => {
        let release!: (value: typeof fresh) => void;
        metadata.mockImplementationOnce(
            () =>
                new Promise((resolve) => {
                    release = resolve;
                })
        );
        service.item(source, sparse);
        service.item(source, { ...sparse, id: '43' });
        await settle();
        expect(metadata).toHaveBeenCalledTimes(1);
        release(fresh);
        await settle();
        expect(metadata).toHaveBeenCalledTimes(2);
    });
});
