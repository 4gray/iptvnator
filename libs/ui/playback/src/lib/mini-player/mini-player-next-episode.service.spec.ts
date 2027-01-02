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
    episodeBefore,
    MiniPlayerNextEpisodeService,
} from './mini-player-next-episode.service';
import {
    SecondStreamVodService,
    type SecondStreamEpisode,
} from '@iptvnator/portal/shared/data-access';

function row(id: number, season: number, number: number): SecondStreamEpisode {
    return {
        episode: {
            id: String(id),
            episode_num: number,
            season,
            title: `Episode ${number}`,
        },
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
    it('finds the previous episode across seasons and refuses the first/unknown episode', () => {
        expect(
            episodeBefore(
                rows,
                info({ contentXtreamId: 21, seasonNumber: 2, episodeNumber: 1 })
            )
        ).toBe(rows[1]);
        expect(episodeBefore(rows, info())).toBeNull();
        expect(
            episodeBefore(
                rows,
                info({ contentXtreamId: 99, episodeNumber: undefined })
            )
        ).toBeNull();
    });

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

    it('reads availability and next title without resolving or opening any stream', async () => {
        const { service, vod } = setup();
        const playing = session({
            playback: {
                ...session().playback,
                contentInfo: info({ contentXtreamId: 12, episodeNumber: 2 }),
            },
        });
        await expect(service.availability(playing, signal)).resolves.toEqual({
            canPrevious: true,
            canNext: true,
            nextTitle: 'Episode 1',
        });
        expect(vod.episodes).toHaveBeenCalledTimes(1);
        expect(vod.resolveEpisode).not.toHaveBeenCalled();
    });

    it('reports no next at the series boundary without guessing', async () => {
        const { service, vod } = setup();
        const playing = session({
            playback: {
                ...session().playback,
                contentInfo: info({ contentXtreamId: 21, seasonNumber: 2 }),
            },
        });
        await expect(service.availability(playing, signal)).resolves.toEqual({
            canPrevious: true,
            canNext: false,
        });
        expect(vod.resolveEpisode).not.toHaveBeenCalled();
    });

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

    it('resolves the previous episode across seasons through the same app source resolver', async () => {
        const { service, vod, next } = setup();
        const playing = session({
            playback: {
                ...session().playback,
                contentInfo: info({
                    contentXtreamId: 21,
                    seasonNumber: 2,
                    episodeNumber: 1,
                }),
            },
        });
        await expect(service.next(playing, signal, -1)).resolves.toBe(next);
        expect(vod.resolveEpisode).toHaveBeenCalledWith(
            expect.anything(),
            rows[1]
        );
        vod.resolveEpisode.mockClear();
        await expect(service.next(session(), signal, -1)).resolves.toBeNull();
        expect(vod.resolveEpisode).not.toHaveBeenCalled();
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

    it.each(['regular', 'lazy'] as const)(
        'keeps the next %s Stalker episode identifiable without a numeric series ID',
        async (mode) => {
            const { service, vod, next } = setup({
                _id: 'p1',
                macAddress: '00:1A:79:00:00:01',
            });
            const seriesId = mode === 'regular' ? 'show-a' : '40:2';
            function stalkerRow(id: number, season: number, episode: number) {
                const entry = row(id, season, episode);
                entry.episode.activityIdentity = {
                    provider: 'stalker',
                    kind: 'episode',
                    seriesId,
                    mode,
                    seasonKey: String(season),
                    id:
                        mode === 'regular'
                            ? String(episode)
                            : `file-${episode}`,
                    episodeNumber: episode,
                };
                return entry;
            }

            // Regular seasons may reuse a command. Lazy IDs may be hashed
            // with different parent keys on the page and in multiview.
            const current = stalkerRow(mode === 'regular' ? 11 : 91, 2, 1);
            const following = stalkerRow(22, 2, 2);
            vod.episodes.mockResolvedValue([
                stalkerRow(11, 1, 1),
                current,
                following,
            ]);
            const playing = session({
                returnUrl:
                    mode === 'regular'
                        ? '/workspace/stalker/p1/series/5'
                        : '/workspace/stalker/p1/vod/5',
                returnState: { openStalkerItem: { id: seriesId } },
            });
            playing.playback.contentInfo = info({
                seriesXtreamId: 0,
                seasonNumber: 2,
                activityIdentity: current.episode.activityIdentity,
            });

            const resolved = await service.next(playing, signal);

            expect(vod.resolveEpisode).toHaveBeenCalledWith(
                expect.anything(),
                following
            );
            expect(resolved).toEqual({
                ...next,
                returnInfo: info({
                    seriesXtreamId: 0,
                    contentXtreamId: 22,
                    seasonNumber: 2,
                    episodeNumber: 2,
                    activityIdentity: following.episode.activityIdentity,
                }),
            });
            expect(resolved?.contentInfo).toBeUndefined();
            expect(next.contentInfo).toBeUndefined();
        }
    );

    it('supplies the same embedded season ID as a detail opened from an older favorite', async () => {
        const { service, vod } = setup();
        const item = {
            uid: 'stalker::p1::42',
            name: 'Synthetic collection',
            contentType: 'movie',
            sourceType: 'stalker',
            playlistId: 'p1',
            playlistName: 'Portal',
            stalkerId: '42',
            stalkerItem: { stream_id: '42', series: ['1', '2'] },
        };
        await service.next(
            session({
                returnState: { openCollectionDetailItem: { item } },
            }),
            signal
        );
        expect(vod.episodes).toHaveBeenCalledWith(
            expect.objectContaining({
                stalkerItem: { ...item.stalkerItem, id: '42' },
            }),
            signal
        );
        expect(item.stalkerItem).not.toHaveProperty('id');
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
