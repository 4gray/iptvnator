import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    PORTAL_PLAYBACK_POSITIONS,
    type UnifiedCollectionItem,
} from '@iptvnator/portal/shared/util';
import type { PlaybackPositionData } from '@iptvnator/shared/interfaces';
import {
    collectionItemProgress,
    createCollectionWatchProgress,
    indexPlaylistPositions,
} from './unified-collection-watch-progress';

function item(
    overrides: Partial<UnifiedCollectionItem>
): UnifiedCollectionItem {
    return {
        uid: 'xtream::pl-1::movie:7',
        name: 'Synthetic Movie',
        contentType: 'movie',
        sourceType: 'xtream',
        playlistId: 'pl-1',
        playlistName: 'Synthetic source',
        xtreamId: 7,
        ...overrides,
    };
}

function row(overrides: Partial<PlaybackPositionData>): PlaybackPositionData {
    return {
        contentXtreamId: 7,
        contentType: 'vod',
        positionSeconds: 600,
        durationSeconds: 1200,
        ...overrides,
    } as PlaybackPositionData;
}

const flush = () => new Promise((resolve) => setTimeout(resolve));

describe('collectionItemProgress', () => {
    const positions = indexPlaylistPositions([
        row({}),
        row({ contentXtreamId: 8, positionSeconds: 1200 }),
        row({
            contentXtreamId: 501,
            contentType: 'episode',
            seriesXtreamId: 40,
        }),
    ]);

    it('draws a started movie as the catalog does', () => {
        expect(collectionItemProgress(item({}), positions)).toEqual({
            progress: 50,
            watchState: 'in-progress',
        });
    });

    it('marks a finished movie watched', () => {
        expect(
            collectionItemProgress(item({ xtreamId: 8 }), positions)
        ).toEqual({ progress: 100, watchState: 'watched' });
    });

    it('marks a series with any episode row as started', () => {
        expect(
            collectionItemProgress(
                item({ contentType: 'series', xtreamId: 40 }),
                positions
            )
        ).toEqual({ watchState: 'in-progress' });
    });

    it('finds an older history row that names an episode', () => {
        expect(
            collectionItemProgress(
                item({ contentType: 'series', xtreamId: 501 }),
                positions,
                true
            )
        ).toEqual({ watchState: 'in-progress' });
    });

    it('never matches a favorite series by an episode id', () => {
        expect(
            collectionItemProgress(
                item({ contentType: 'series', xtreamId: 501 }),
                positions
            )
        ).toEqual({});
    });

    it('reads Stalker ids and its is_series movies', () => {
        const stalker = item({
            sourceType: 'stalker',
            xtreamId: undefined,
            stalkerId: ' 40 ',
            stalkerItem: { id: '40', is_series: 1 },
        });
        expect(collectionItemProgress(stalker, positions)).toEqual({
            watchState: 'in-progress',
        });
    });

    it('treats a saved scalar series marker as lazy progress', () => {
        const tagged = indexPlaylistPositions([
            row({
                contentXtreamId: 1,
                contentType: 'episode',
                seriesXtreamId: 40,
                activityIdentity: {
                    provider: 'stalker',
                    kind: 'episode',
                    mode: 'lazy',
                    seriesId: '40',
                    id: '1',
                    seasonKey: '1',
                    episodeNumber: 1,
                },
            }),
        ]);
        const stalker = item({
            sourceType: 'stalker',
            xtreamId: undefined,
            stalkerId: '40',
            stalkerItem: { id: '40', favoriteContentType: 'vod', series: 1 },
        });
        expect(collectionItemProgress(stalker, tagged)).toEqual({
            watchState: 'in-progress',
        });
    });

    it('keeps a Stalker regular series and a VOD series with one id apart', () => {
        const tagged = indexPlaylistPositions([
            row({
                contentXtreamId: 1,
                contentType: 'episode',
                seriesXtreamId: 40,
                activityIdentity: {
                    provider: 'stalker',
                    kind: 'episode',
                    mode: 'regular',
                    seriesId: '40',
                    id: '1',
                    seasonKey: '1',
                    episodeNumber: 1,
                },
            }),
        ]);
        const base = {
            sourceType: 'stalker' as const,
            xtreamId: undefined,
            stalkerId: '40',
        };
        expect(
            collectionItemProgress(
                item({
                    ...base,
                    contentType: 'series',
                    stalkerItem: { id: '40' },
                }),
                tagged
            )
        ).toEqual({ watchState: 'in-progress' });
        expect(
            collectionItemProgress(
                item({ ...base, stalkerItem: { id: '40', is_series: 1 } }),
                tagged
            )
        ).toEqual({});
    });

    it('leaves untouched titles and unknown playlists bare', () => {
        expect(
            collectionItemProgress(item({ xtreamId: 9 }), positions)
        ).toEqual({});
        expect(collectionItemProgress(item({}), undefined)).toEqual({});
    });
});

describe('createCollectionWatchProgress', () => {
    it('reads each playlist once and skips live and M3U items', async () => {
        const getAllPlaybackPositions = jest.fn(async () => [row({})]);
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: PORTAL_PLAYBACK_POSITIONS,
                    useValue: { getAllPlaybackPositions },
                },
            ],
        });
        const items = signal<UnifiedCollectionItem[]>([
            item({}),
            item({ uid: 'b', xtreamId: 8 }),
            item({ uid: 'c', sourceType: 'm3u', playlistId: 'm3u-1' }),
            item({ uid: 'd', contentType: 'live', playlistId: 'pl-2' }),
        ]);
        const progress = TestBed.runInInjectionContext(() =>
            createCollectionWatchProgress(items, signal('favorites' as const))
        );
        TestBed.tick();
        await flush();

        expect(getAllPlaybackPositions).toHaveBeenCalledTimes(1);
        expect(getAllPlaybackPositions).toHaveBeenCalledWith('pl-1');
        expect(progress.progressFor(item({}))).toEqual({
            progress: 50,
            watchState: 'in-progress',
        });

        // Same playlists: no second read.
        items.set([item({})]);
        TestBed.tick();
        expect(getAllPlaybackPositions).toHaveBeenCalledTimes(1);

        progress.refresh();
        TestBed.tick();
        expect(getAllPlaybackPositions).toHaveBeenCalledTimes(2);
    });

    it('shows titles bare when a playlist read fails', async () => {
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: PORTAL_PLAYBACK_POSITIONS,
                    useValue: {
                        getAllPlaybackPositions: jest.fn(async () => {
                            throw new Error('synthetic');
                        }),
                    },
                },
            ],
        });
        const progress = TestBed.runInInjectionContext(() =>
            createCollectionWatchProgress(
                signal([item({})]),
                signal('favorites' as const)
            )
        );
        TestBed.tick();
        await flush();
        expect(progress.progressFor(item({}))).toEqual({});
    });
});
