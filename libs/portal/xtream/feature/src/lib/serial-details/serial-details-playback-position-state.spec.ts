import { setActivePersonalScope } from '@iptvnator/services/profiles/active-scope';
import type {
    ExternalPlayerSession,
    PlaybackPositionData,
    ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import { getSeriesQuickStartAction } from '@iptvnator/portal/shared/util';
import { SerialDetailsPlaybackPositionState } from './serial-details-playback-position-state';
import type { XtreamSerieDetailsView } from './serial-details-playback.service';

function episode(id: string, season: number, episodeNum: number) {
    return {
        id,
        season,
        episode_num: episodeNum,
        title: `Episode ${episodeNum}`,
    };
}

function seriesView(): XtreamSerieDetailsView {
    return {
        series_id: 103,
        info: {},
        episodes: {
            '1': [episode('1001', 1, 1), episode('1002', 1, 2)],
            '2': [episode('2001', 2, 1)],
        },
    } as unknown as XtreamSerieDetailsView;
}

function position(
    contentXtreamId: number,
    overrides: Partial<PlaybackPositionData> = {}
): PlaybackPositionData {
    return {
        contentXtreamId,
        contentType: 'episode',
        seriesXtreamId: 103,
        seasonNumber: 1,
        episodeNumber: 1,
        positionSeconds: 60,
        durationSeconds: 1200,
        playlistId: 'xtream-1',
        updatedAt: '2026-05-10T12:00:00.000Z',
        ...overrides,
    } as PlaybackPositionData;
}

function playback(
    contentXtreamId: number,
    overrides: Partial<ResolvedPortalPlayback> = {}
): ResolvedPortalPlayback {
    return {
        streamUrl: `http://xtream.example/series/${contentXtreamId}.mp4`,
        title: 'Episode',
        contentInfo: {
            playlistId: 'xtream-1',
            contentXtreamId,
            contentType: 'episode',
            seriesXtreamId: 103,
            seasonNumber: 2,
            episodeNumber: 1,
        },
        ...overrides,
    } as ResolvedPortalPlayback;
}

const session = {
    id: 'vlc-1',
    player: 'vlc',
    status: 'opened',
} as ExternalPlayerSession;

const target = {
    seriesXtreamId: 103,
    contentXtreamId: 2001,
    seasonNumber: 2,
    episodeNumber: 1,
};

describe('SerialDetailsPlaybackPositionState', () => {
    let state: SerialDetailsPlaybackPositionState;

    beforeEach(() => {
        state = new SerialDetailsPlaybackPositionState();
    });

    async function loadPositions(
        positions: PlaybackPositionData[] = [position(2001)]
    ): Promise<void> {
        await state.load('xtream-1', 103, () => Promise.resolve(positions));
    }

    describe('load', () => {
        it('keeps only the latest concurrent load result', async () => {
            let resolveFirst!: (value: PlaybackPositionData[]) => void;
            const first = state.load(
                'xtream-1',
                103,
                () =>
                    new Promise<PlaybackPositionData[]>((resolve) => {
                        resolveFirst = resolve;
                    })
            );
            await loadPositions([position(2001, { positionSeconds: 84 })]);

            resolveFirst([position(1001, { positionSeconds: 5 })]);
            await first;

            expect(state.positions().get(2001)?.positionSeconds).toBe(84);
            expect(state.positions().has(1001)).toBe(false);
        });
    });

    describe('bulk mutators', () => {
        it('dates the rows the page writes, so the episode just played ranks newest', async () => {
            jest.useFakeTimers({ now: new Date('2026-10-04T09:00:00.000Z') });
            try {
                // Stored rows carry the store's time; a player tick, an
                // external-player update and a toggle do not.
                await loadPositions([
                    position(1001, {
                        positionSeconds: 600,
                        updatedAt: '2026-10-03 08:00:00',
                    }),
                ]);
                const tick = position(1002, { positionSeconds: 600 });
                delete tick.updatedAt;

                state.update(tick);

                expect(state.positions().get(1002)?.updatedAt).toBe(
                    '2026-10-04T09:00:00.000Z'
                );
                // The series page resumes the episode just played, not the
                // one stored yesterday.
                expect(
                    getSeriesQuickStartAction({
                        seasons: seriesView().episodes,
                        playbackPositions: state.positions(),
                    })
                ).toMatchObject({ kind: 'resume', episode: { id: '1002' } });

                state.updateMany([{ ...tick, contentXtreamId: 2001 }]);
                expect(state.positions().get(2001)?.updatedAt).toBe(
                    '2026-10-04T09:00:00.000Z'
                );
                // The caller's row is not modified, and a dated row keeps its date.
                expect(tick.updatedAt).toBeUndefined();
                state.update(
                    position(1001, { updatedAt: '2026-10-05 07:00:00' })
                );
                expect(state.positions().get(1001)?.updatedAt).toBe(
                    '2026-10-05 07:00:00'
                );
            } finally {
                jest.useRealTimers();
            }
        });

        it('updates many positions with a single map replacement', async () => {
            await loadPositions([position(1001)]);
            const before = state.positions();

            state.updateMany([
                position(1002, { episodeNumber: 2 }),
                position(2001, { seasonNumber: 2 }),
            ]);

            expect(state.positions()).not.toBe(before);
            expect(state.positions().size).toBe(3);
            expect(state.positions().get(1002)?.episodeNumber).toBe(2);

            state.updateMany([]);
            expect(state.positions().size).toBe(3);
        });

        it('removes many positions and keeps the rest', async () => {
            await loadPositions([
                position(1001),
                position(1002),
                position(2001),
            ]);

            state.removeMany([1001, 2001]);

            expect(state.positions().size).toBe(1);
            expect(state.positions().has(1002)).toBe(true);

            const current = state.positions();
            state.removeMany([]);
            expect(state.positions()).toBe(current);
        });
    });

    describe('takeResumeEpisode', () => {
        it('rejects targets before positions finish loading', () => {
            expect(
                state.takeResumeEpisode({
                    playlistId: 'xtream-1',
                    selectedItem: seriesView(),
                    target,
                })
            ).toBeNull();
        });

        it('rejects targets that belong to another series', async () => {
            await loadPositions();

            expect(
                state.takeResumeEpisode({
                    playlistId: 'xtream-1',
                    selectedItem: seriesView(),
                    target: { ...target, seriesXtreamId: 999 },
                })
            ).toBeNull();
        });

        it('consumes a matching target only once', async () => {
            await loadPositions();
            const request = {
                playlistId: 'xtream-1',
                selectedItem: seriesView(),
                target,
            };

            expect(state.takeResumeEpisode(request)?.id).toBe('2001');
            expect(state.takeResumeEpisode(request)).toBeNull();
        });

        it('falls back to season/episode matching for unknown episode ids', async () => {
            await loadPositions();

            expect(
                state.takeResumeEpisode({
                    playlistId: 'xtream-1',
                    selectedItem: seriesView(),
                    target: { ...target, contentXtreamId: 5555 },
                })?.id
            ).toBe('2001');
        });

        it('leaves unmatched targets unconsumed until episodes arrive', async () => {
            await loadPositions();
            const request = {
                playlistId: 'xtream-1',
                selectedItem: {
                    ...seriesView(),
                    episodes: {},
                } as unknown as XtreamSerieDetailsView,
                target,
            };

            expect(state.takeResumeEpisode(request)).toBeNull();
            expect(
                state.takeResumeEpisode({
                    ...request,
                    selectedItem: seriesView(),
                })?.id
            ).toBe('2001');
        });

        it('stops resolving targets after a reset', async () => {
            await loadPositions();
            state.reset();

            expect(
                state.takeResumeEpisode({
                    playlistId: 'xtream-1',
                    selectedItem: seriesView(),
                    target,
                })
            ).toBeNull();
        });
    });

    describe('update and remove', () => {
        it('updates and removes entries by content id', () => {
            state.update(position(1001));
            expect(state.positions().get(1001)?.positionSeconds).toBe(60);

            state.remove(1001);
            expect(state.positions().has(1001)).toBe(false);
        });
    });

    describe('recordExternalLaunch', () => {
        let save: jest.Mock;

        beforeEach(() => {
            save = jest.fn().mockResolvedValue(undefined);
        });

        it.each([false, true])(
            'does not save a retired fallback launch (return=%s)',
            async (returnToDefault) => {
                let finish!: (value: ExternalPlayerSession) => void;
                const pending = state.recordExternalLaunch(
                    playback(2001, { startTime: 75 }),
                    new Promise<ExternalPlayerSession>(
                        (resolve) => (finish = resolve)
                    ),
                    save
                );
                setActivePersonalScope(
                    'profile:11111111-1111-4111-8111-111111111111'
                );
                if (returnToDefault) setActivePersonalScope('shared');
                try {
                    finish(session);
                    await pending;
                    expect(save).not.toHaveBeenCalled();
                    expect(state.positions().size).toBe(0);
                } finally {
                    setActivePersonalScope('shared');
                }
            }
        );

        it('does not save a fallback launch after leaving its page', async () => {
            await state.recordExternalLaunch(
                playback(2001),
                Promise.resolve(session),
                save,
                () => false
            );
            expect(save).not.toHaveBeenCalled();
        });

        it('absorbs a scope refusal during the save without publishing into the incoming view', async () => {
            let reject!: (error: Error) => void;
            save.mockImplementationOnce(
                () => new Promise<void>((_resolve, fail) => (reject = fail))
            );
            const pending = state.recordExternalLaunch(
                playback(2001),
                Promise.resolve(session),
                save
            );
            await Promise.resolve();
            setActivePersonalScope(
                'profile:11111111-1111-4111-8111-111111111111'
            );
            try {
                reject(new Error('Synthetic retired scope'));
                await expect(pending).resolves.toBeUndefined();
                expect(state.positions().size).toBe(0);
            } finally {
                setActivePersonalScope('shared');
            }
        });

        it('reports a storage failure for the current launch', async () => {
            save.mockRejectedValueOnce(new Error('Synthetic storage failure'));
            await expect(
                state.recordExternalLaunch(
                    playback(2001),
                    Promise.resolve(session),
                    save
                )
            ).rejects.toThrow('Synthetic storage failure');
        });

        it('ignores launches that do not produce a session', async () => {
            await state.recordExternalLaunch(
                playback(2001),
                Promise.resolve(undefined),
                save
            );

            expect(save).not.toHaveBeenCalled();
        });

        it('ignores launches without episode content info', async () => {
            await state.recordExternalLaunch(
                playback(2001, { contentInfo: undefined }),
                Promise.resolve(session),
                save
            );
            await state.recordExternalLaunch(
                playback(2001, {
                    contentInfo: {
                        playlistId: 'xtream-1',
                        contentXtreamId: 2001,
                        contentType: 'vod',
                    } as ResolvedPortalPlayback['contentInfo'],
                }),
                Promise.resolve(session),
                save
            );

            expect(save).not.toHaveBeenCalled();
        });

        it('persists the floored requested start time', async () => {
            await state.recordExternalLaunch(
                playback(2001, { startTime: 42.9 }),
                Promise.resolve(session),
                save
            );

            expect(save).toHaveBeenCalledWith(
                'xtream-1',
                expect.objectContaining({
                    contentXtreamId: 2001,
                    positionSeconds: 42,
                })
            );
            expect(state.positions().get(2001)?.positionSeconds).toBe(42);
        });

        it('keeps the existing saved offset when the launch has none', async () => {
            state.update(
                position(2001, { positionSeconds: 84, durationSeconds: 1200 })
            );

            await state.recordExternalLaunch(
                playback(2001),
                Promise.resolve(session),
                save
            );

            expect(save).toHaveBeenCalledWith(
                'xtream-1',
                expect.objectContaining({
                    positionSeconds: 84,
                    durationSeconds: 1200,
                })
            );
        });

        it('clears a reset duration when explicitly launching that episode again', async () => {
            state.update(
                position(2001, { positionSeconds: 0, durationSeconds: 0 })
            );
            await state.recordExternalLaunch(
                playback(2001),
                Promise.resolve(session),
                save
            );
            expect(save).toHaveBeenCalledWith(
                'xtream-1',
                expect.objectContaining({
                    positionSeconds: 0,
                    durationSeconds: undefined,
                })
            );
            expect(
                state.positions().get(2001)?.durationSeconds
            ).toBeUndefined();
        });

        it('clamps invalid start times to zero', async () => {
            await state.recordExternalLaunch(
                playback(2001, { startTime: Number.NaN }),
                Promise.resolve(session),
                save
            );
            await state.recordExternalLaunch(
                playback(2001, { startTime: -30 }),
                Promise.resolve(session),
                save
            );

            expect(save).toHaveBeenNthCalledWith(
                1,
                'xtream-1',
                expect.objectContaining({ positionSeconds: 0 })
            );
            expect(save).toHaveBeenNthCalledWith(
                2,
                'xtream-1',
                expect.objectContaining({ positionSeconds: 0 })
            );
        });
    });
});
