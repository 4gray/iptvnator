import { classifyDashboardSeries } from './dashboard-series-continuation.util';
import { TestBed } from '@angular/core/testing';
import { XtreamApiService } from '@iptvnator/portal/xtream/data-access';
import type { XtreamSerieDetails } from '@iptvnator/shared/interfaces';
import {
    DASHBOARD_SERIES_EPISODES_MAX_AGE_MS,
    DASHBOARD_SERIES_EPISODES_RETRY_DELAY_MS,
    DashboardSeriesEpisodesService,
    dashboardSeriesEpisodesKey,
    sameDashboardSeriesEpisodesRequests,
    type DashboardSeriesEpisodesRequest,
} from './dashboard-series-episodes.service';

const credentials = {
    serverUrl: 'http://provider.example',
    username: 'user',
    password: 'pass',
};

function request(
    seriesId: number
): Extract<
    DashboardSeriesEpisodesRequest,
    { readonly credentials: typeof credentials }
> {
    return { playlistId: 'xtream-1', seriesId, credentials };
}

function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (error: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

describe('DashboardSeriesEpisodesService', () => {
    let getSeriesInfo: jest.Mock;
    let service: DashboardSeriesEpisodesService;
    const status = (seriesId: number) =>
        service.episodes().get(dashboardSeriesEpisodesKey('xtream-1', seriesId))
            ?.status;

    beforeEach(() => {
        getSeriesInfo = jest.fn();
        TestBed.configureTestingModule({
            providers: [
                { provide: XtreamApiService, useValue: { getSeriesInfo } },
            ],
        });
        service = TestBed.inject(DashboardSeriesEpisodesService);
        jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    });

    afterEach(() => jest.restoreAllMocks());

    it('loads each series once with its playlist credentials', async () => {
        const pending = deferred<XtreamSerieDetails>();
        getSeriesInfo.mockReturnValue(pending.promise);

        service.request([request(900)]);
        service.request([request(900)]);
        expect(status(900)).toBe('loading');

        const seasons = { '1': [{ id: '901', episode_num: 1 }] };
        pending.resolve({ episodes: seasons } as unknown as XtreamSerieDetails);
        await pending.promise;
        await Promise.resolve();

        expect(getSeriesInfo).toHaveBeenCalledTimes(1);
        // A background lookup: a failure must not raise an error toast.
        expect(getSeriesInfo).toHaveBeenCalledWith(credentials, 900, {
            suppressErrorLog: true,
        });
        expect(
            service.episodes().get(dashboardSeriesEpisodesKey('xtream-1', 900))
        ).toEqual({ status: 'loaded', seasons });

        service.request([request(900)]);
        expect(getSeriesInfo).toHaveBeenCalledTimes(1);
    });

    it('retries a blocked lookup immediately after the User-Agent changes', async () => {
        getSeriesInfo.mockRejectedValueOnce(new Error('Forbidden'));
        service.request([request(900)]);
        await new Promise((resolve) => setTimeout(resolve));
        expect(status(900)).toBe('failed');
        getSeriesInfo.mockResolvedValue({ episodes: {} });
        const updated = {
            ...credentials,
            userAgent:
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        };

        service.request([{ ...request(900), credentials: updated }]);
        await new Promise((resolve) => setTimeout(resolve));

        expect(getSeriesInfo).toHaveBeenLastCalledWith(updated, 900, {
            suppressErrorLog: true,
        });
        expect(getSeriesInfo).toHaveBeenCalledTimes(2);
        expect(status(900)).toBe('loaded');
    });

    it('runs at most two lookups at once', async () => {
        const answers = [1, 2, 3].map(() => deferred<XtreamSerieDetails>());
        answers.forEach((answer) =>
            getSeriesInfo.mockReturnValueOnce(answer.promise)
        );

        service.request([request(1), request(2), request(3)]);
        expect(getSeriesInfo).toHaveBeenCalledTimes(2);
        expect(status(3)).toBe('loading');

        answers[0].resolve({ episodes: {} } as unknown as XtreamSerieDetails);
        await answers[0].promise;
        await new Promise((resolve) => setTimeout(resolve));

        expect(getSeriesInfo).toHaveBeenCalledTimes(3);
        expect(getSeriesInfo).toHaveBeenLastCalledWith(credentials, 3, {
            suppressErrorLog: true,
        });
    });

    it('invalidates a cached Xtream list when a refresh misses advertised main-season episodes', async () => {
        let now = Date.now();
        jest.spyOn(Date, 'now').mockImplementation(() => now);
        const episodes = { '1': [{ id: '901', episode_num: 1 }] };
        getSeriesInfo.mockResolvedValueOnce({ episodes }).mockResolvedValue({
            episodes: { '1': [{ id: '901', episode_num: 1 }] },
            seasons: [
                { season_number: 1, episode_count: 1 },
                { season_number: 2, episode_count: 2 },
            ],
        });

        service.request([request(900)], 1);
        await new Promise((resolve) => setTimeout(resolve));
        expect(service.get(request(900))).toEqual({
            status: 'loaded',
            seasons: episodes,
        });
        now += DASHBOARD_SERIES_EPISODES_MAX_AGE_MS;
        service.request([request(900)], 2);
        await new Promise((resolve) => setTimeout(resolve));

        expect(service.get(request(900))).toEqual({ status: 'failed' });
    });

    it.each([0, '0', undefined])(
        'retains an advertised empty main season (%s) without losing known next-up',
        async (episode_count) => {
            const episodes = {
                '1': [
                    { id: '901', season: 1, episode_num: 1 },
                    { id: '902', season: 1, episode_num: 2 },
                ],
            };
            getSeriesInfo.mockResolvedValue({
                episodes,
                seasons: [
                    { season_number: 1, episode_count: 2 },
                    { season_number: 2, episode_count },
                ],
            });
            const lookup = request(900);
            service.request([lookup]);
            await new Promise((resolve) => setTimeout(resolve));
            const loaded = service.get(lookup);
            expect(loaded).toMatchObject({
                status: 'loaded',
                seasons: { '2': [] },
            });
            const first = {
                contentXtreamId: 901,
                contentType: 'episode' as const,
                seriesXtreamId: 900,
                positionSeconds: 100,
                durationSeconds: 100,
                seasonNumber: 1,
                episodeNumber: 1,
            };
            expect(
                classifyDashboardSeries({
                    request: lookup,
                    newest: first,
                    positions: [first],
                    episodes: loaded,
                })
            ).toMatchObject({
                continuation: {
                    kind: 'continue',
                    position: { contentXtreamId: 902 },
                },
                fullyWatched: false,
            });
            const last = { ...first, contentXtreamId: 902, episodeNumber: 2 };
            expect(
                classifyDashboardSeries({
                    request: lookup,
                    newest: last,
                    positions: [first, last],
                    episodes: loaded,
                })
            ).toEqual({
                continuation: { kind: 'unknown' },
                fullyWatched: false,
            });
            expect(episodes).not.toHaveProperty('2');
        }
    );

    describe('in lookup rounds', () => {
        const flush = () => new Promise((resolve) => setTimeout(resolve));
        const entry = (seriesId: number) =>
            service
                .episodes()
                .get(dashboardSeriesEpisodesKey('xtream-1', seriesId));
        const seasons = (...ids: number[]) => ({
            '1': ids.map((id, index) => ({
                id: String(id),
                episode_num: index + 1,
            })),
        });
        let now: number;

        beforeEach(() => {
            now = Date.UTC(2026, 9, 5, 8);
            jest.spyOn(Date, 'now').mockImplementation(() => now);
        });

        it('retries a failed lookup only in a later round, after the retry delay', async () => {
            getSeriesInfo.mockRejectedValueOnce(
                new Error('Portal is not responding')
            );
            service.request([request(900)], 1);
            await flush();
            expect(status(900)).toBe('failed');

            // More series to look past in the same round: no retry.
            service.request([request(900), request(901)], 1);
            expect(getSeriesInfo).toHaveBeenCalledTimes(2);
            expect(getSeriesInfo).toHaveBeenLastCalledWith(credentials, 901, {
                suppressErrorLog: true,
            });

            // A later round too soon after the failure: the portal is left
            // alone, whatever the user does on the dashboard.
            service.request([request(900)], 2);
            expect(getSeriesInfo).toHaveBeenCalledTimes(2);

            now += DASHBOARD_SERIES_EPISODES_RETRY_DELAY_MS;
            getSeriesInfo.mockResolvedValueOnce({ episodes: seasons(901) });
            service.request([request(900)], 3);
            expect(getSeriesInfo).toHaveBeenCalledTimes(3);
            await flush();
            expect(status(900)).toBe('loaded');
        });

        it('allows independent callers to refresh the same shared list', async () => {
            const history = {};
            const ask = service.request.bind(service);
            getSeriesInfo.mockResolvedValue({ episodes: seasons(901) });
            ask([request(900)], 10);
            await flush();
            ask([request(900)], 1, history);

            now += DASHBOARD_SERIES_EPISODES_MAX_AGE_MS;
            ask([request(900)], 1, history);
            expect(getSeriesInfo).toHaveBeenCalledTimes(1);

            getSeriesInfo.mockResolvedValue({ episodes: seasons(901, 902) });
            ask([request(900)], 2, history);
            expect(getSeriesInfo).toHaveBeenCalledTimes(2);
            ask([request(900)], 11);
            await flush();
            expect(getSeriesInfo).toHaveBeenCalledTimes(2);
            expect(entry(900)).toEqual({
                status: 'loaded',
                seasons: seasons(901, 902),
            });
        });

        it('stops asking a source after two failures in a row, until the retry delay has passed', async () => {
            getSeriesInfo
                .mockRejectedValueOnce(new Error('Portal is not responding'))
                .mockRejectedValueOnce(new Error('Portal is not responding'));
            service.request([1, 2, 3, 4].map(request), 1);
            await flush();

            // The first two answered for the portal: the rest are not asked.
            expect(getSeriesInfo).toHaveBeenCalledTimes(2);
            expect([1, 2, 3, 4].map(status)).toEqual([
                'failed',
                'failed',
                'failed',
                'failed',
            ]);

            // Another source is unaffected.
            const other: DashboardSeriesEpisodesRequest = {
                playlistId: 'xtream-2',
                seriesId: 5,
                credentials: {
                    ...credentials,
                    serverUrl: 'http://other.example',
                },
            };
            getSeriesInfo.mockResolvedValueOnce({ episodes: seasons(51) });
            service.request([other], 1);
            await flush();
            expect(getSeriesInfo).toHaveBeenCalledTimes(3);
            expect(
                service
                    .episodes()
                    .get(dashboardSeriesEpisodesKey('xtream-2', 5))?.status
            ).toBe('loaded');

            // A later round before the delay: still left alone.
            service.request([1, 2, 3, 4].map(request), 2);
            expect(getSeriesInfo).toHaveBeenCalledTimes(3);

            now += DASHBOARD_SERIES_EPISODES_RETRY_DELAY_MS;
            getSeriesInfo.mockResolvedValue({ episodes: seasons(9) });
            service.request([1, 2, 3, 4].map(request), 3);
            await flush();
            await flush();
            expect(getSeriesInfo).toHaveBeenCalledTimes(7);
            expect([1, 2, 3, 4].map(status)).toEqual([
                'loaded',
                'loaded',
                'loaded',
                'loaded',
            ]);
        });

        it('lets a recovered source be asked again even when lookups were skipped meanwhile', async () => {
            getSeriesInfo
                .mockRejectedValueOnce(new Error('Portal is not responding'))
                .mockRejectedValueOnce(new Error('Portal is not responding'));
            service.request([1, 2].map(request), 1);
            await flush();
            expect(getSeriesInfo).toHaveBeenCalledTimes(2);

            // A series becomes eligible while the source is left alone: it
            // is skipped, and that must not push the source's cooldown out.
            now += DASHBOARD_SERIES_EPISODES_RETRY_DELAY_MS * 0.8;
            service.request([1, 2, 3].map(request), 2);
            await flush();
            expect(getSeriesInfo).toHaveBeenCalledTimes(2);
            expect(status(3)).toBe('failed');

            // The portal is back: the next round after the delay asks for
            // every series, the skipped one included.
            now += DASHBOARD_SERIES_EPISODES_RETRY_DELAY_MS * 0.4;
            getSeriesInfo.mockResolvedValue({ episodes: seasons(9) });
            service.request([1, 2, 3].map(request), 3);
            await flush();
            await flush();
            expect(getSeriesInfo).toHaveBeenCalledTimes(5);
            expect([1, 2, 3].map(status)).toEqual([
                'loaded',
                'loaded',
                'loaded',
            ]);
        });

        it('asks a source that stopped answering again at once with a corrected password', async () => {
            getSeriesInfo
                .mockRejectedValueOnce(new Error('Wrong password'))
                .mockRejectedValueOnce(new Error('Wrong password'));
            service.request([1, 2, 3].map(request), 1);
            await flush();
            expect(getSeriesInfo).toHaveBeenCalledTimes(2);
            expect(status(3)).toBe('failed');

            const corrected = (seriesId: number) => ({
                ...request(seriesId),
                credentials: { ...credentials, password: 'corrected' },
            });
            getSeriesInfo.mockResolvedValue({ episodes: seasons(9) });
            service.request([1, 2, 3].map(corrected), 1);
            await flush();
            await flush();
            expect(getSeriesInfo).toHaveBeenCalledTimes(5);
            expect([1, 2, 3].map(status)).toEqual([
                'loaded',
                'loaded',
                'loaded',
            ]);
        });

        it('tries a password corrected while the lookup was in flight once the old one fails', async () => {
            const corrected = (seriesId: number) => ({
                ...request(seriesId),
                credentials: { ...credentials, password: 'corrected' },
            });
            const stale = deferred<XtreamSerieDetails>();
            getSeriesInfo.mockReturnValueOnce(stale.promise);
            service.request([request(900)], 1);
            expect(getSeriesInfo).toHaveBeenCalledTimes(1);

            // The playlist is edited while the lookup is out.
            service.request([corrected(900)], 1);
            expect(getSeriesInfo).toHaveBeenCalledTimes(1);

            getSeriesInfo.mockResolvedValueOnce({ episodes: seasons(901) });
            stale.reject(new Error('Wrong password'));
            await flush();

            expect(getSeriesInfo).toHaveBeenCalledTimes(2);
            expect(getSeriesInfo).toHaveBeenLastCalledWith(
                corrected(900).credentials,
                900,
                { suppressErrorLog: true }
            );
            expect(status(900)).toBe('loaded');

            // A list that loaded anyway needs no second lookup.
            const pending = deferred<XtreamSerieDetails>();
            getSeriesInfo.mockReturnValueOnce(pending.promise);
            service.request(
                [
                    {
                        ...request(910),
                        credentials: { ...credentials, password: 'corrected' },
                    },
                ],
                1
            );
            service.request(
                [
                    {
                        ...request(910),
                        credentials: { ...credentials, password: 'newer' },
                    },
                ],
                1
            );
            pending.resolve({
                episodes: seasons(911),
            } as unknown as XtreamSerieDetails);
            await flush();
            expect(getSeriesInfo).toHaveBeenCalledTimes(3);
            expect(status(910)).toBe('loaded');
        });

        it('fetches a list again when asked to, once per retry delay, in a later round', async () => {
            getSeriesInfo.mockResolvedValueOnce({ episodes: seasons(901) });
            service.request([request(900)], 1);
            await flush();

            // The list predates the episode played last, but just loaded.
            const refresh = { ...request(900), refresh: true };
            service.request([refresh], 2);
            expect(getSeriesInfo).toHaveBeenCalledTimes(1);

            now += DASHBOARD_SERIES_EPISODES_RETRY_DELAY_MS;
            // Without the hint the list is still current at this age.
            service.request([request(900)], 3);
            expect(getSeriesInfo).toHaveBeenCalledTimes(1);

            getSeriesInfo.mockResolvedValueOnce({
                episodes: seasons(901, 902),
            });
            service.request([refresh], 4);
            await flush();
            expect(getSeriesInfo).toHaveBeenCalledTimes(2);
            expect(entry(900)).toEqual({
                status: 'loaded',
                seasons: seasons(901, 902),
            });
        });

        it('refreshes a list whose refresh failed at once with a corrected password', async () => {
            getSeriesInfo.mockResolvedValueOnce({ episodes: seasons(901) });
            service.request([request(900)], 1);
            await flush();

            now += DASHBOARD_SERIES_EPISODES_MAX_AGE_MS;
            getSeriesInfo.mockRejectedValueOnce(new Error('Wrong password'));
            service.request([request(900)], 2);
            await flush();
            expect(getSeriesInfo).toHaveBeenCalledTimes(2);
            expect(entry(900)).toEqual({
                status: 'loaded',
                seasons: seasons(901),
            });

            // The playlist is edited: no waiting for the retry delay.
            getSeriesInfo.mockResolvedValueOnce({
                episodes: seasons(901, 902),
            });
            service.request(
                [
                    {
                        ...request(900),
                        credentials: { ...credentials, password: 'corrected' },
                    },
                ],
                2
            );
            await flush();
            expect(getSeriesInfo).toHaveBeenCalledTimes(3);
            expect(entry(900)).toEqual({
                status: 'loaded',
                seasons: seasons(901, 902),
            });
        });

        it('keeps a password corrected for the new source when the old source answers late', async () => {
            const moved = (password = credentials.password) => ({
                ...request(900),
                credentials: {
                    ...credentials,
                    serverUrl: 'http://moved.example',
                    password,
                },
            });
            const oldAnswer = deferred<XtreamSerieDetails>();
            const movedAnswer = deferred<XtreamSerieDetails>();
            getSeriesInfo
                .mockReturnValueOnce(oldAnswer.promise)
                .mockReturnValueOnce(movedAnswer.promise);
            service.request([request(900)], 1);
            // The playlist moves to another server while the lookup is out,
            // and its password is corrected while the new lookup is out.
            service.request([moved()], 1);
            service.request([moved('corrected')], 1);
            expect(getSeriesInfo).toHaveBeenCalledTimes(2);

            // The old server answers late: nothing of the new one is lost.
            oldAnswer.reject(new Error('Gone'));
            await flush();
            expect(getSeriesInfo).toHaveBeenCalledTimes(2);

            getSeriesInfo.mockResolvedValueOnce({ episodes: seasons(901) });
            movedAnswer.reject(new Error('Wrong password'));
            await flush();
            expect(getSeriesInfo).toHaveBeenCalledTimes(3);
            expect(getSeriesInfo).toHaveBeenLastCalledWith(
                moved('corrected').credentials,
                900,
                { suppressErrorLog: true }
            );
            expect(status(900)).toBe('loaded');
        });

        it('leaves a list whose refresh failed alone until the retry delay has passed', async () => {
            getSeriesInfo.mockResolvedValueOnce({ episodes: seasons(901) });
            service.request([request(900)], 1);
            await flush();

            now += DASHBOARD_SERIES_EPISODES_MAX_AGE_MS;
            getSeriesInfo.mockRejectedValueOnce(new Error('Too many requests'));
            service.request([request(900)], 2);
            await flush();
            expect(getSeriesInfo).toHaveBeenCalledTimes(2);

            // Still past its age, but the refresh just failed.
            service.request([request(900)], 3);
            expect(getSeriesInfo).toHaveBeenCalledTimes(2);
            expect(entry(900)).toEqual({
                status: 'loaded',
                seasons: seasons(901),
            });

            now += DASHBOARD_SERIES_EPISODES_RETRY_DELAY_MS;
            getSeriesInfo.mockResolvedValueOnce({
                episodes: seasons(901, 902),
            });
            service.request([request(900)], 4);
            await flush();
            expect(getSeriesInfo).toHaveBeenCalledTimes(3);
            expect(entry(900)).toEqual({
                status: 'loaded',
                seasons: seasons(901, 902),
            });
        });

        it('retries a failed lookup at once with a corrected password, without refetching loaded lists', async () => {
            const corrected = (seriesId: number) => ({
                ...request(seriesId),
                credentials: { ...credentials, password: 'corrected' },
            });
            getSeriesInfo
                .mockRejectedValueOnce(new Error('Wrong password'))
                .mockResolvedValueOnce({ episodes: seasons(911) });
            service.request([request(900), request(910)], 1);
            await flush();
            expect(status(900)).toBe('failed');
            expect(status(910)).toBe('loaded');

            getSeriesInfo.mockResolvedValueOnce({ episodes: seasons(901) });
            service.request([corrected(900), corrected(910)], 1);

            expect(getSeriesInfo).toHaveBeenCalledTimes(3);
            expect(getSeriesInfo).toHaveBeenLastCalledWith(
                corrected(900).credentials,
                900,
                { suppressErrorLog: true }
            );
            await flush();
            expect(status(900)).toBe('loaded');
        });

        it('refreshes a list past its age in a later round, the old one standing meanwhile', async () => {
            getSeriesInfo.mockResolvedValueOnce({ episodes: seasons(901) });
            service.request([request(900)], 1);
            await flush();

            // Still current, even in a later round.
            service.request([request(900)], 2);
            now += DASHBOARD_SERIES_EPISODES_MAX_AGE_MS;
            // Past its age, but the same round.
            service.request([request(900)], 2);
            expect(getSeriesInfo).toHaveBeenCalledTimes(1);

            const refresh = deferred<XtreamSerieDetails>();
            getSeriesInfo.mockReturnValueOnce(refresh.promise);
            service.request([request(900)], 3);
            expect(getSeriesInfo).toHaveBeenCalledTimes(2);
            expect(entry(900)).toEqual({
                status: 'loaded',
                seasons: seasons(901),
            });

            refresh.resolve({
                episodes: seasons(901, 902),
            } as unknown as XtreamSerieDetails);
            await flush();
            expect(entry(900)).toEqual({
                status: 'loaded',
                seasons: seasons(901, 902),
            });
        });

        it('keeps the list when its refresh fails', async () => {
            getSeriesInfo.mockResolvedValueOnce({ episodes: seasons(901) });
            service.request([request(900)], 1);
            await flush();

            now += DASHBOARD_SERIES_EPISODES_MAX_AGE_MS;
            getSeriesInfo.mockRejectedValueOnce(new Error('Too many requests'));
            service.request([request(900)], 2);
            await flush();

            expect(getSeriesInfo).toHaveBeenCalledTimes(2);
            expect(entry(900)).toEqual({
                status: 'loaded',
                seasons: seasons(901),
            });
        });

        it('looks a series up again for another source, and ignores the old answer', async () => {
            const moved = {
                ...request(900),
                credentials: {
                    ...credentials,
                    serverUrl: 'http://moved.example',
                },
            };
            getSeriesInfo.mockResolvedValueOnce({ episodes: seasons(901) });
            service.request([request(900)], 1);
            await flush();

            // Another server: the old provider's list must not stand.
            const movedAnswer = deferred<XtreamSerieDetails>();
            const backAnswer = deferred<XtreamSerieDetails>();
            getSeriesInfo
                .mockReturnValueOnce(movedAnswer.promise)
                .mockReturnValueOnce(backAnswer.promise);
            service.request([moved], 1);
            expect(entry(900)).toEqual({ status: 'loading' });
            expect(getSeriesInfo).toHaveBeenLastCalledWith(
                moved.credentials,
                900,
                { suppressErrorLog: true }
            );
            // And back, with the answer for the moved source still out.
            service.request([request(900)], 1);

            movedAnswer.resolve({
                episodes: seasons(7),
            } as unknown as XtreamSerieDetails);
            await flush();
            expect(entry(900)).toEqual({ status: 'loading' });

            backAnswer.resolve({
                episodes: seasons(901, 902),
            } as unknown as XtreamSerieDetails);
            await flush();
            expect(entry(900)).toEqual({
                status: 'loaded',
                seasons: seasons(901, 902),
            });
        });
    });
});

describe('sameDashboardSeriesEpisodesRequests', () => {
    it('tells request lists apart by series, order, credentials and refresh hint only', () => {
        const same = sameDashboardSeriesEpisodesRequests;

        expect(same([request(1), request(2)], [request(1), request(2)])).toBe(
            true
        );
        expect(same([request(1), request(2)], [request(2), request(1)])).toBe(
            false
        );
        expect(same([request(1)], [request(1), request(2)])).toBe(false);
        expect(
            same([request(1)], [{ ...request(1), playlistId: 'xtream-2' }])
        ).toBe(false);
        expect(same([request(1)], [{ ...request(1), refresh: true }])).toBe(
            false
        );
        expect(same([{ ...request(1), refresh: false }], [request(1)])).toBe(
            true
        );
        for (const field of [
            'serverUrl',
            'username',
            'password',
            'userAgent',
        ] as const) {
            expect(
                same(
                    [request(1)],
                    [
                        {
                            ...request(1),
                            credentials: { ...credentials, [field]: 'changed' },
                        },
                    ]
                )
            ).toBe(false);
        }
    });
});
