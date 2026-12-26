import { TestBed } from '@angular/core/testing';
import { PlaylistsService } from '@iptvnator/services';
import type {
    PlayerContentInfo,
    ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import type { MiniPlayerSession } from './mini-player.service';
import { of } from 'rxjs';
import {
    episodeAfter,
    MiniPlayerNextEpisodeService,
} from './mini-player-next-episode.service';
import {
    SecondStreamVodService,
    type SecondStreamEpisode,
} from '@iptvnator/portal/shared/data-access';

function row(id: number, season: number, number: number): SecondStreamEpisode {
    return {
        episode: { id: String(id), episode_num: number, season },
        season,
        position: null,
    } as unknown as SecondStreamEpisode;
}

const rows = [row(11, 1, 1), row(12, 1, 2), row(21, 2, 1)];

function info(patch: Partial<PlayerContentInfo> = {}): PlayerContentInfo {
    return {
        playlistId: 'p1',
        contentType: 'episode',
        contentXtreamId: 11,
        seriesXtreamId: 1,
        seasonNumber: 1,
        episodeNumber: 1,
        ...patch,
    } as PlayerContentInfo;
}

function session(patch: Partial<MiniPlayerSession> = {}): MiniPlayerSession {
    return {
        key: 'mini-player-1',
        playback: {
            streamUrl: 'http://provider.test/series/11.mp4',
            title: 'Synthetic series',
            contentInfo: info(),
        } as ResolvedPortalPlayback,
        isLive: false,
        position: 10,
        returnUrl: '/workspace/xtreams/p1/series/3/1',
        returnState: null,
        ...patch,
    };
}

describe('episodeAfter', () => {
    it('follows the list order across seasons', () => {
        expect(episodeAfter(rows, info())).toBe(rows[1]);
        expect(episodeAfter(rows, info({ contentXtreamId: 12 }))).toBe(rows[2]);
    });

    it('has nothing after the last episode or for an unknown one', () => {
        expect(episodeAfter(rows, info({ contentXtreamId: 21 }))).toBeNull();
        expect(
            episodeAfter(
                rows,
                info({ contentXtreamId: 99, episodeNumber: undefined })
            )
        ).toBeNull();
    });

    it('falls back to season and number when the ids differ', () => {
        expect(
            episodeAfter(
                rows,
                info({ contentXtreamId: 99, seasonNumber: 1, episodeNumber: 2 })
            )
        ).toBe(rows[2]);
    });
});

describe('MiniPlayerNextEpisodeService', () => {
    function setup(playlist: unknown = { _id: 'p1', title: 'Source' }) {
        const next = {
            streamUrl: 'http://provider.test/series/12.mp4',
            title: 'Episode 2',
        } as ResolvedPortalPlayback;
        const vod = {
            episodes: vi.fn(async () => rows),
            resolveMovie: vi.fn(async () => ({ playback: next })),
            resolveEpisode: vi.fn(async () => ({ playback: next })),
        };
        TestBed.configureTestingModule({
            providers: [
                { provide: SecondStreamVodService, useValue: vod },
                {
                    provide: PlaylistsService,
                    useValue: { getPlaylistById: () => of(playlist) },
                },
            ],
        });
        return {
            service: TestBed.inject(MiniPlayerNextEpisodeService),
            vod,
            next,
        };
    }
    const signal = new AbortController().signal;

    it('resolves the episode after the playing one of an Xtream series', async () => {
        const { service, vod, next } = setup();

        await expect(service.next(session(), signal)).resolves.toBe(next);

        expect(vod.episodes).toHaveBeenCalledWith(
            expect.objectContaining({
                sourceType: 'xtream',
                contentType: 'series',
                playlistId: 'p1',
                xtreamId: 1,
                categoryId: 3,
            }),
            signal
        );
        expect(vod.resolveEpisode).toHaveBeenCalledWith(
            expect.anything(),
            rows[1]
        );
    });

    it('renews the current Stalker episode or movie without advancing it', async () => {
        const { service, vod, next } = setup({
            _id: 'p1',
            title: 'Portal',
            macAddress: '00:1A:79:00:00:01',
        });
        const current = session({
            returnUrl: '/workspace/stalker/p1/series/5',
            returnState: { openStalkerItem: { id: '1', category_id: '5' } },
        });
        expect(await service.renew(current)).toBe(next);
        expect(vod.resolveEpisode).toHaveBeenCalledWith(
            expect.anything(),
            rows[0]
        );
        expect(
            await service.renew({
                ...current,
                playback: {
                    ...current.playback,
                    contentInfo: info({ contentType: 'vod' }),
                },
            })
        ).toBe(next);
        expect(vod.resolveMovie).toHaveBeenCalledWith(
            expect.objectContaining({ stalkerId: '1', contentType: 'movie' })
        );
        expect(
            await service.renew({ ...current, returnState: null })
        ).toBeNull();
        expect(await service.renew({ ...current, isLive: true })).toBeNull();
    });

    it('reads a Stalker series from the row its page showed', async () => {
        const { service, vod } = setup({
            _id: 'p1',
            title: 'Portal',
            macAddress: '00:1A:79:00:00:01',
        });
        const stalkerRow = { id: '40', category_id: '5', name: 'Series' };

        await service.next(
            session({
                returnUrl: '/workspace/stalker/p1/series/5',
                returnState: { openStalkerItem: stalkerRow },
            }),
            signal
        );

        expect(vod.episodes).toHaveBeenCalledWith(
            expect.objectContaining({
                sourceType: 'stalker',
                stalkerId: '40',
                categoryId: '5',
                stalkerItem: { ...stalkerRow, favoriteContentType: 'series' },
            }),
            signal
        );

        // Opened from Movies, it is a series of the VOD catalog.
        await service.next(
            session({
                returnUrl: '/workspace/stalker/p1/vod/5',
                returnState: { openStalkerItem: stalkerRow },
            }),
            signal
        );
        expect(vod.episodes).toHaveBeenLastCalledWith(
            expect.objectContaining({
                stalkerItem: { ...stalkerRow, favoriteContentType: 'vod' },
            }),
            signal
        );
    });

    it('takes the series a collection kept in its history entry', async () => {
        const { service, vod } = setup();
        const item = {
            uid: 'stalker::p1::40',
            name: 'Synthetic series',
            contentType: 'series',
            sourceType: 'stalker',
            playlistId: 'p1',
            playlistName: 'Portal',
            stalkerId: '40',
        };

        await service.next(
            session({
                returnState: { openCollectionDetailItem: { item } },
            }),
            signal
        );

        expect(vod.episodes).toHaveBeenCalledWith(
            expect.objectContaining(item),
            signal
        );
    });

    it('has no next episode without a series to read', async () => {
        const movie = session({
            playback: {
                streamUrl: 'http://provider.test/movie/1.mp4',
                title: 'Film',
            } as ResolvedPortalPlayback,
        });
        const stalker = setup({ _id: 'p1', macAddress: '00:1A:79:00:00:01' });
        await expect(stalker.service.next(movie, signal)).resolves.toBeNull();
        // A Stalker episode whose page left no row behind.
        await expect(
            stalker.service.next(session(), signal)
        ).resolves.toBeNull();
        expect(stalker.vod.episodes).not.toHaveBeenCalled();
        TestBed.resetTestingModule();

        const gone = setup(null);
        await expect(gone.service.next(session(), signal)).resolves.toBeNull();
        TestBed.resetTestingModule();

        const last = setup();
        await expect(
            last.service.next(
                session({
                    playback: {
                        streamUrl: 'x',
                        title: 'Last',
                        contentInfo: info({ contentXtreamId: 21 }),
                    } as ResolvedPortalPlayback,
                }),
                signal
            )
        ).resolves.toBeNull();
        expect(last.vod.resolveEpisode).not.toHaveBeenCalled();
    });

    it('stops when the window moved on meanwhile', async () => {
        const { service } = setup();
        const controller = new AbortController();
        controller.abort();
        await expect(
            service.next(session(), controller.signal)
        ).rejects.toBeDefined();
    });
});
