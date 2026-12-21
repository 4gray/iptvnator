import { ChannelVisibilityService } from '@iptvnator/m3u-state';
import {
    EpgPreferencesService,
    EpgSourceSettingsService,
} from '@iptvnator/services';
import { CdkFixedSizeVirtualScroll } from '@angular/cdk/scrolling';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { ActivatedRoute } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { of, Subject } from 'rxjs';
import {
    FavoriteItem,
    EpgQueueService,
    FavoritesService,
} from '@iptvnator/portal/xtream/data-access';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access/store';
import { RuntimeCapabilitiesService, SettingsStore } from '@iptvnator/services';
import { ChannelListItemComponent } from '@iptvnator/ui/components';
import { PortalChannelsListComponent } from './portal-channels-list.component';
import { XtreamFavoriteMarksService } from './xtream-favorite-marks.service';
import { EpgRefreshCoordinator } from './epg-refresh-coordinator.service';

import {
    buildEpgItem,
    demoPlaylist,
    outgoingFavorite,
    incomingFavorite,
    createTranslateStub,
} from './test-stubs/portal-channels-list';

describe('PortalChannelsListComponent', () => {
    const testWindow = window as unknown as { electron?: unknown };
    const originalElectron = testWindow.electron;
    let fixture: ComponentFixture<PortalChannelsListComponent>;
    const channelVisibility = { hideChannel: jest.fn() };
    const selectedChannels = signal<unknown[]>([]);
    const selectedItem = signal<unknown>(null);
    const epgItems = signal<unknown[]>([]);
    const selectedTypeContentLoading = signal(true);
    const selectedContentType = signal('live');
    const currentPlaylist = signal<unknown>(null);
    const selectedCategoryId = signal<number | null>(1);
    const storeSignals = {
        selectItemsFromSelectedCategory: selectedChannels,
        selectedItem,
        epgItems,
        selectedTypeContentLoading,
        selectedContentType,
        currentPlaylist,
        selectedCategoryId,
        setSelectedCategory: jest.fn(),
        toggleFavorite: jest.fn().mockResolvedValue(true),
    };
    const epgResults$ = new Subject<{
        streamId: number;
        items: unknown[];
        ownerKey?: string;
    }>();
    const favoritesService = {
        getFavorites: jest.fn().mockReturnValue(of([] as FavoriteItem[])),
    };
    const epgQueueService = {
        epgResult$: epgResults$,
        getCached: jest.fn().mockReturnValue(null),
        enqueue: jest.fn().mockResolvedValue(undefined),
        invalidate: jest.fn(),
        // The queue keys results by account; the mock by server URL.
        isResultFor: jest.fn(
            (
                result: { ownerKey?: string },
                credentials: { serverUrl: string }
            ) =>
                result.ownerKey === undefined ||
                result.ownerKey === credentials.serverUrl
        ),
    };
    let providerEpgAvailable = true;

    beforeEach(async () => {
        providerEpgAvailable = true;
        Object.defineProperty(window, 'electron', {
            configurable: true,
            writable: true,
            value: { platform: 'darwin' },
        });
        storeSignals.setSelectedCategory.mockClear();
        storeSignals.toggleFavorite.mockClear();
        selectedChannels.set([]);
        selectedItem.set(null);
        epgItems.set([]);
        selectedTypeContentLoading.set(true);
        selectedContentType.set('live');
        currentPlaylist.set(null);
        selectedCategoryId.set(1);
        favoritesService.getFavorites
            .mockReset()
            .mockReturnValue(of([] as FavoriteItem[]));
        epgQueueService.getCached.mockReturnValue(null);
        epgQueueService.enqueue.mockClear();
        epgQueueService.invalidate.mockClear();

        await TestBed.configureTestingModule({
            imports: [PortalChannelsListComponent, NoopAnimationsModule],
            providers: [
                {
                    provide: ChannelVisibilityService,
                    useValue: channelVisibility,
                },
                {
                    provide: TranslateService,
                    useValue: createTranslateStub(),
                },
                {
                    provide: XtreamStore,
                    useValue: storeSignals,
                },
                {
                    provide: FavoritesService,
                    useValue: favoritesService,
                },
                {
                    provide: EpgQueueService,
                    useValue: epgQueueService,
                },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: {
                        get supportsProviderEpg() {
                            return providerEpgAvailable;
                        },
                    },
                },
                {
                    provide: SettingsStore,
                    useValue: {
                        openStreamOnDoubleClick: signal(false),
                        resolvedEpgOffsetMinutes: signal(0),
                    },
                },
                {
                    provide: ActivatedRoute,
                    useValue: {
                        snapshot: {
                            params: {},
                        },
                    },
                },
            ],
        }).compileComponents();

        fixture = TestBed.createComponent(PortalChannelsListComponent);
    });

    afterEach(() => {
        jest.useRealTimers();
        Object.defineProperty(window, 'electron', {
            configurable: true,
            writable: true,
            value: originalElectron,
        });
    });

    it('clears visible cached XMLTV previews and re-enqueues after a source changes', () => {
        const component = fixture.componentInstance;
        component.epgPrograms.set(50, { title: 'Removed programme' } as never);
        component.currentProgramsProgress.set(50, 20);
        TestBed.inject(EpgSourceSettingsService).changed$.next();
        expect(component.epgPrograms.size).toBe(0);
        expect(component.currentProgramsProgress.size).toBe(0);
    });

    it('renders a loading placeholder instead of the empty state while xtream live content is still loading', () => {
        fixture.detectChanges();

        expect(
            fixture.nativeElement.querySelector('.channels-loading-state')
        ).not.toBeNull();
        expect(
            fixture.nativeElement.querySelector('app-state-view')
        ).toBeNull();
    });

    it('renders the empty state once loading has finished and the selected category has no channels', () => {
        selectedTypeContentLoading.set(false);

        fixture.detectChanges();

        expect(
            fixture.nativeElement.querySelector('.channels-loading-state')
        ).toBeNull();
        expect(
            fixture.nativeElement.querySelector('app-state-view')
        ).not.toBeNull();
    });

    it('receives guide results after hydration and ignores them while disabled', async () => {
        const preferences = TestBed.inject(EpgPreferencesService);
        const registerRefresh = jest.spyOn(
            TestBed.inject(EpgRefreshCoordinator),
            'register'
        );
        preferences.beginLoad();
        selectedTypeContentLoading.set(false);
        selectedChannels.set([{ title: 'Synthetic channel', xtream_id: 50 }]);
        currentPlaylist.set({
            id: 'synthetic-playlist',
            serverUrl: 'https://example.test',
            username: 'fixture-user',
            password: 'fixture-password',
        });
        fixture.detectChanges();
        const component = fixture.componentInstance;
        const result = {
            streamId: 50,
            items: [
                buildEpgItem({
                    id: 'synthetic-programme',
                    title: 'Synthetic programme',
                    start: new Date(Date.now() - 60_000).toISOString(),
                    stop: new Date(Date.now() + 60_000).toISOString(),
                    startTimestamp: Math.floor((Date.now() - 60_000) / 1000),
                    stopTimestamp: Math.floor((Date.now() + 60_000) / 1000),
                }),
            ],
        };

        expect(epgQueueService.enqueue).not.toHaveBeenCalled();
        await preferences.apply(true);
        epgResults$.next(result);
        expect(component.epgPrograms.get(50)?.title).toBe(
            'Synthetic programme'
        );
        expect(registerRefresh).toHaveBeenCalledTimes(1);
        await preferences.apply(false);
        epgQueueService.enqueue.mockClear();
        epgResults$.next(result);
        expect(component.epgPrograms.size).toBe(0);
        expect(epgQueueService.enqueue).not.toHaveBeenCalled();
        await preferences.apply(true);
        epgResults$.next(result);
        expect(component.epgPrograms.get(50)?.title).toBe(
            'Synthetic programme'
        );
    });

    it('selects the current preview program by timestamps, preserves them, and updates progress from them', () => {
        jest.useFakeTimers();
        const currentStartTimestamp = Math.floor(
            Date.parse('2026-04-05T05:30:00.000Z') / 1000
        );
        const currentStopTimestamp = Math.floor(
            Date.parse('2026-04-05T06:00:00.000Z') / 1000
        );
        const previousStartTimestamp = Math.floor(
            Date.parse('2026-04-05T05:00:00.000Z') / 1000
        );
        const previousStopTimestamp = Math.floor(
            Date.parse('2026-04-05T05:30:00.000Z') / 1000
        );

        jest.setSystemTime(new Date('2026-04-05T05:45:00.000Z'));

        selectedTypeContentLoading.set(false);
        selectedChannels.set([
            {
                title: 'Cartoon Network',
                xtream_id: 50,
            },
        ]);
        currentPlaylist.set(demoPlaylist);

        fixture.detectChanges();

        epgResults$.next({
            streamId: 50,
            items: [
                buildEpgItem({
                    id: 'previous',
                    title: 'Previous Show',
                    start: '2026-04-05T03:00:00.000Z',
                    stop: '2026-04-05T03:30:00.000Z',
                    startTimestamp: previousStartTimestamp,
                    stopTimestamp: previousStopTimestamp,
                }),
                buildEpgItem({
                    id: 'current',
                    title: 'Current Show',
                    start: '2026-04-05T03:00:00.000Z',
                    stop: '2026-04-05T03:30:00.000Z',
                    startTimestamp: currentStartTimestamp,
                    stopTimestamp: currentStopTimestamp,
                }),
            ],
        });

        fixture.detectChanges();

        const component = fixture.componentInstance;
        expect(component.epgPrograms.get(50)).toEqual(
            expect.objectContaining({
                title: 'Current Show',
                startTimestamp: currentStartTimestamp,
                stopTimestamp: currentStopTimestamp,
            })
        );
        expect(component.currentProgramsProgress.get(50)).toBeCloseTo(50, 1);
    });

    /** Sizes the viewport so its rendered range covers the given channels and
     * `lastVisibleChannels` gets populated, matching what a real scroll does. */
    async function renderViewport(
        fixture: ComponentFixture<PortalChannelsListComponent>
    ) {
        const viewport = fixture.componentInstance.viewport();
        if (!viewport) {
            throw new Error('Expected channel viewport');
        }
        Object.defineProperty(
            viewport.elementRef.nativeElement,
            'clientHeight',
            {
                configurable: true,
                value: 520,
            }
        );
        viewport.checkViewportSize();
        fixture.detectChanges();
        await fixture.whenStable();
        jest.advanceTimersByTime(300); // renderedRangeStream's debounceTime
        fixture.detectChanges();
    }

    it('re-picks a channel current program once its end time passes, without a scroll or re-entry (#767)', async () => {
        jest.useFakeTimers();
        const firstStartTimestamp = Math.floor(
            Date.parse('2026-04-05T05:30:00.000Z') / 1000
        );
        const firstStopTimestamp = Math.floor(
            Date.parse('2026-04-05T06:00:00.000Z') / 1000
        );
        const secondStartTimestamp = firstStopTimestamp;
        const secondStopTimestamp = Math.floor(
            Date.parse('2026-04-05T06:30:00.000Z') / 1000
        );

        jest.setSystemTime(new Date('2026-04-05T05:45:00.000Z'));

        selectedTypeContentLoading.set(false);
        selectedChannels.set([
            {
                title: 'Cartoon Network',
                xtream_id: 50,
            },
        ]);
        currentPlaylist.set(demoPlaylist);

        fixture.detectChanges();
        await renderViewport(fixture);

        const firstProgram = buildEpgItem({
            id: 'first',
            title: 'Current Show',
            start: '2026-04-05T05:30:00.000Z',
            stop: '2026-04-05T06:00:00.000Z',
            startTimestamp: firstStartTimestamp,
            stopTimestamp: firstStopTimestamp,
        });
        const secondProgram = buildEpgItem({
            id: 'second',
            title: 'Next Show',
            start: '2026-04-05T06:00:00.000Z',
            stop: '2026-04-05T06:30:00.000Z',
            startTimestamp: secondStartTimestamp,
            stopTimestamp: secondStopTimestamp,
        });

        epgResults$.next({
            streamId: 50,
            items: [firstProgram, secondProgram],
        });
        fixture.detectChanges();

        const component = fixture.componentInstance;
        expect(component.epgPrograms.get(50)?.title).toBe('Current Show');

        // The queue's cache holds both programmes for this channel, as it
        // would once the EPG result above had arrived through the real
        // service.
        epgQueueService.getCached.mockImplementation((streamId: number) =>
            streamId === 50 ? [firstProgram, secondProgram] : null
        );
        epgQueueService.enqueue.mockClear();

        // Wall-clock time moves past the first programme's end with no
        // scroll-out/in and no EPG settings change: the reporter's exact
        // scenario from #767. The channel stays on screen throughout; the
        // 60s interval fires several times along the way, landing on the
        // next programme by the time 20 minutes have passed.
        jest.advanceTimersByTime(20 * 60 * 1000);

        expect(component.epgPrograms.get(50)?.title).toBe('Next Show');
        // The cache was already warm, so the refresh re-picked from it
        // instead of enqueuing a new fetch.
        expect(epgQueueService.enqueue).not.toHaveBeenCalled();
    });

    it("drops another playlist's preview and asks for the new account's guide", async () => {
        // Panels number streams from 1: stream 50 exists on both playlists.
        jest.useFakeTimers();
        jest.setSystemTime(new Date('2026-04-05T05:45:00.000Z'));
        selectedTypeContentLoading.set(false);
        selectedChannels.set([{ title: 'Synthetic Fifty', xtream_id: 50 }]);
        currentPlaylist.set(demoPlaylist);
        fixture.detectChanges();
        await renderViewport(fixture);
        epgResults$.next({
            streamId: 50,
            items: [
                buildEpgItem({
                    id: 'old',
                    title: 'Other Playlist Show',
                    start: '2026-04-05T05:30:00.000Z',
                    stop: '2026-04-05T06:30:00.000Z',
                    startTimestamp:
                        Date.parse('2026-04-05T05:30:00.000Z') / 1000,
                    stopTimestamp:
                        Date.parse('2026-04-05T06:30:00.000Z') / 1000,
                }),
            ],
        });
        const component = fixture.componentInstance;
        expect(component.epgPrograms.get(50)?.title).toBe(
            'Other Playlist Show'
        );

        const other = {
            ...demoPlaylist,
            id: 'playlist-2',
            serverUrl: 'http://other.example',
        };
        currentPlaylist.set(other);
        epgQueueService.enqueue.mockClear();
        jest.advanceTimersByTime(60 * 1000);
        fixture.detectChanges();

        expect(component.epgPrograms.has(50)).toBe(false);
        // The rendered row lets go of it too, with no replacement yet.
        expect(
            fixture.debugElement
                .query(By.directive(ChannelListItemComponent))
                .injector.get(ChannelListItemComponent)
                .epgProgram()
        ).toBeNull();
        expect(epgQueueService.enqueue).toHaveBeenCalledWith(
            [expect.objectContaining({ streamId: 50 })],
            expect.any(Set),
            expect.objectContaining({ serverUrl: other.serverUrl })
        );

        // A late answer for the playlist shown before stays off the row.
        epgResults$.next({
            streamId: 50,
            ownerKey: demoPlaylist.serverUrl,
            items: [
                buildEpgItem({
                    id: 'late',
                    title: 'Late Other Playlist Show',
                    start: '2026-04-05T05:30:00.000Z',
                    stop: '2026-04-05T06:30:00.000Z',
                    startTimestamp:
                        Date.parse('2026-04-05T05:30:00.000Z') / 1000,
                    stopTimestamp:
                        Date.parse('2026-04-05T06:30:00.000Z') / 1000,
                }),
            ],
        });
        expect(component.epgPrograms.has(50)).toBe(false);
    });

    it('re-fetches EPG on the refresh tick once the cache has expired, without blanking the row (#767)', async () => {
        // The queue's own cache is short-lived (a 5 minute TTL); a channel
        // left on screen without a scroll event needs the periodic refresh
        // to re-fetch it, not just re-pick from a cache entry that is gone.
        jest.useFakeTimers();
        jest.setSystemTime(new Date('2026-04-05T05:45:00.000Z'));

        selectedTypeContentLoading.set(false);
        selectedChannels.set([
            {
                title: 'Cartoon Network',
                xtream_id: 50,
            },
        ]);
        currentPlaylist.set(demoPlaylist);

        fixture.detectChanges();
        await renderViewport(fixture);

        epgResults$.next({
            streamId: 50,
            items: [
                buildEpgItem({
                    id: 'first',
                    title: 'Current Show',
                    start: '2026-04-05T05:30:00.000Z',
                    stop: '2026-04-05T06:00:00.000Z',
                    startTimestamp: Math.floor(
                        Date.parse('2026-04-05T05:30:00.000Z') / 1000
                    ),
                    stopTimestamp: Math.floor(
                        Date.parse('2026-04-05T06:00:00.000Z') / 1000
                    ),
                }),
            ],
        });
        fixture.detectChanges();
        const component = fixture.componentInstance;
        expect(component.epgPrograms.get(50)?.title).toBe('Current Show');

        // Simulate the cache having aged out: getCached now returns null.
        epgQueueService.getCached.mockReturnValue(null);
        epgQueueService.enqueue.mockClear();

        jest.advanceTimersByTime(20 * 60 * 1000);

        expect(epgQueueService.enqueue).toHaveBeenCalledWith(
            expect.arrayContaining([expect.objectContaining({ streamId: 50 })]),
            expect.any(Set),
            expect.objectContaining({ serverUrl: 'http://demo.example' })
        );
        // The row is never cleared while the fetch is in flight: it keeps
        // showing the last-known program instead of going blank.
        expect(component.epgPrograms.get(50)?.title).toBe('Current Show');

        // The fetch resolves with the next programme; the row updates.
        epgResults$.next({
            streamId: 50,
            items: [
                buildEpgItem({
                    id: 'second',
                    title: 'Next Show',
                    start: '2026-04-05T06:00:00.000Z',
                    stop: '2026-04-05T06:30:00.000Z',
                    startTimestamp: Math.floor(
                        Date.parse('2026-04-05T06:00:00.000Z') / 1000
                    ),
                    stopTimestamp: Math.floor(
                        Date.parse('2026-04-05T06:30:00.000Z') / 1000
                    ),
                }),
            ],
        });
        fixture.detectChanges();
        expect(component.epgPrograms.get(50)?.title).toBe('Next Show');
    });

    it('does not fetch off-screen channels on the refresh tick when nothing has been scrolled into view', () => {
        // No renderViewport() here: lastVisibleChannels stays empty, as it
        // would before the first scroll event settles.
        jest.useFakeTimers();
        selectedTypeContentLoading.set(false);
        selectedChannels.set(
            Array.from({ length: 60 }, (_, index) => ({
                title: `Channel ${index + 1}`,
                xtream_id: index + 1,
            }))
        );
        currentPlaylist.set(demoPlaylist);

        fixture.detectChanges();
        epgQueueService.enqueue.mockClear();

        jest.advanceTimersByTime(60_000);

        expect(epgQueueService.enqueue).not.toHaveBeenCalled();
    });

    /**
     * One channel on screen, the clock parked at `nowIso`.
     *
     * `keepTimers` is for a second list mounted beside the first: re-installing
     * the fake clock would drop the intervals the first one had registered, and
     * the test would silently observe a single component.
     */
    async function renderSingleChannel(
        fixture: ComponentFixture<PortalChannelsListComponent>,
        nowIso: string,
        options: { keepTimers?: boolean } = {}
    ) {
        if (!options.keepTimers) {
            jest.useFakeTimers();
        }
        jest.setSystemTime(new Date(nowIso));
        selectedTypeContentLoading.set(false);
        selectedChannels.set([{ title: 'Cartoon Network', xtream_id: 50 }]);
        currentPlaylist.set(demoPlaylist);

        fixture.detectChanges();
        await renderViewport(fixture);
        epgQueueService.enqueue.mockClear();
        epgQueueService.invalidate.mockClear();
    }

    function buildProgram(title: string, startIso: string, stopIso: string) {
        return buildEpgItem({
            id: title,
            title,
            start: startIso,
            stop: stopIso,
            startTimestamp: Math.floor(Date.parse(startIso) / 1000),
            stopTimestamp: Math.floor(Date.parse(stopIso) / 1000),
        });
    }

    it('never falls back to a finished program once the cached guide runs out (#767)', async () => {
        // The queue caches a short EPG for five minutes, so a channel whose
        // listings are shorter than that reaches a state where every cached
        // program has already ended -- the shape an uploaded-XMLTV fallback
        // always has, since it caches the single current program.
        await renderSingleChannel(fixture, '2026-04-05T05:45:00.000Z');

        const early = buildProgram(
            'Early Show',
            '2026-04-05T05:30:00.000Z',
            '2026-04-05T06:00:00.000Z'
        );
        const short = buildProgram(
            'Short Show',
            '2026-04-05T06:00:00.000Z',
            '2026-04-05T06:02:00.000Z'
        );
        epgQueueService.getCached.mockImplementation((streamId: number) =>
            streamId === 50 ? [early, short] : null
        );

        epgResults$.next({ streamId: 50, items: [early, short] });
        fixture.detectChanges();
        const component = fixture.componentInstance;
        expect(component.epgPrograms.get(50)?.title).toBe('Early Show');

        // 05:45 -> 06:03: both cached programs are now over. The row must not
        // rewind to the oldest one, which is what the preview pick returns
        // when nothing is on air.
        jest.advanceTimersByTime(18 * 60 * 1000);

        expect(component.epgPrograms.get(50)?.title).toBe('Short Show');
        // The exhausted entry is dropped, because the queue skips any stream
        // that still has a cached answer, and fresh data is requested.
        expect(epgQueueService.invalidate).toHaveBeenCalledWith(50);
        expect(epgQueueService.enqueue).toHaveBeenCalledWith(
            expect.arrayContaining([expect.objectContaining({ streamId: 50 })]),
            expect.any(Set),
            expect.objectContaining({ serverUrl: 'http://demo.example' })
        );

        epgResults$.next({
            streamId: 50,
            items: [
                buildProgram(
                    'Live Show',
                    '2026-04-05T06:02:00.000Z',
                    '2026-04-05T06:40:00.000Z'
                ),
            ],
        });
        fixture.detectChanges();
        expect(component.epgPrograms.get(50)?.title).toBe('Live Show');
    });

    it('keeps the last program when a refill answers with the same stale guide', async () => {
        // The provider has simply stopped publishing for this channel, so the
        // refill returns the window that is already over. Feeding that through
        // the first-paint fallback would walk the row back to the oldest entry.
        await renderSingleChannel(fixture, '2026-04-05T05:45:00.000Z');

        const early = buildProgram(
            'Early Show',
            '2026-04-05T05:30:00.000Z',
            '2026-04-05T06:00:00.000Z'
        );
        const short = buildProgram(
            'Short Show',
            '2026-04-05T06:00:00.000Z',
            '2026-04-05T06:02:00.000Z'
        );
        epgQueueService.getCached.mockImplementation((streamId: number) =>
            streamId === 50 ? [early, short] : null
        );
        epgResults$.next({ streamId: 50, items: [early, short] });
        fixture.detectChanges();

        jest.advanceTimersByTime(18 * 60 * 1000);
        const component = fixture.componentInstance;
        expect(component.epgPrograms.get(50)?.title).toBe('Short Show');

        epgResults$.next({ streamId: 50, items: [early, short] });
        fixture.detectChanges();

        expect(component.epgPrograms.get(50)?.title).toBe('Short Show');
    });

    it('refills an exhausted guide at most once per cache lifetime', async () => {
        // A provider whose guide has genuinely run out answers the refill with
        // the same finished program, so without a floor the row would drop and
        // re-request its cache on every single tick.
        await renderSingleChannel(fixture, '2026-04-05T06:03:00.000Z');

        const finished = buildProgram(
            'Finished Show',
            '2026-04-05T05:30:00.000Z',
            '2026-04-05T06:00:00.000Z'
        );
        epgQueueService.getCached.mockImplementation((streamId: number) =>
            streamId === 50 ? [finished] : null
        );
        epgResults$.next({ streamId: 50, items: [finished] });
        fixture.detectChanges();

        jest.advanceTimersByTime(4 * 60 * 1000);
        expect(epgQueueService.invalidate).toHaveBeenCalledTimes(1);

        jest.advanceTimersByTime(2 * 60 * 1000);
        expect(epgQueueService.invalidate).toHaveBeenCalledTimes(2);
    });

    it('shares the refill floor between the sidebar list and its fullscreen copy', async () => {
        // A live layout mounts this component more than once over one EPG
        // queue. A refill record per component would hand each copy its own
        // allowance, so the same exhausted guide would be dropped and
        // refetched once per mounted list every minute.
        await renderSingleChannel(fixture, '2026-04-05T06:03:00.000Z');
        const fullscreenCopy = TestBed.createComponent(
            PortalChannelsListComponent
        );
        await renderSingleChannel(fullscreenCopy, '2026-04-05T06:03:00.000Z', {
            keepTimers: true,
        });

        const finished = buildProgram(
            'Finished Show',
            '2026-04-05T05:30:00.000Z',
            '2026-04-05T06:00:00.000Z'
        );
        epgQueueService.getCached.mockImplementation((streamId: number) =>
            streamId === 50 ? [finished] : null
        );
        epgResults$.next({ streamId: 50, items: [finished] });
        fixture.detectChanges();
        fullscreenCopy.detectChanges();

        jest.advanceTimersByTime(4 * 60 * 1000);

        expect(epgQueueService.invalidate).toHaveBeenCalledTimes(1);
    });

    it('refreshes the rows on screen now, not the ones a stale snapshot holds', async () => {
        // The viewport's rendered range only emits when the INDEX range
        // changes, so swapping a one-channel category for another leaves the
        // snapshot pointing at the previous list while the indices still
        // describe what is rendered.
        await renderSingleChannel(fixture, '2026-04-05T06:03:00.000Z');

        selectedChannels.set([{ title: 'Boomerang', xtream_id: 77 }]);
        fixture.detectChanges();
        epgQueueService.getCached.mockReturnValue(null);
        epgQueueService.enqueue.mockClear();

        jest.advanceTimersByTime(60_000);

        expect(epgQueueService.enqueue).toHaveBeenCalledWith(
            [expect.objectContaining({ streamId: 77 })],
            new Set([77]),
            expect.objectContaining({ serverUrl: 'http://demo.example' })
        );
    });

    it('loads the first viewport of a list that opened while its content was loading', async () => {
        jest.useFakeTimers();
        // First render shows the loading skeleton: there is no viewport yet.
        fixture.detectChanges();
        expect(fixture.componentInstance.viewport()).toBeUndefined();

        selectedTypeContentLoading.set(false);
        selectedChannels.set([
            { title: 'Sample One', xtream_id: 61 },
            { title: 'Sample Two', xtream_id: 62 },
        ]);
        currentPlaylist.set(demoPlaylist);
        fixture.detectChanges();
        await renderViewport(fixture);

        // Well before the one-minute refresh tick.
        expect(epgQueueService.enqueue).toHaveBeenCalledWith(
            [
                expect.objectContaining({ streamId: 61 }),
                expect.objectContaining({ streamId: 62 }),
            ],
            new Set([61, 62]),
            expect.objectContaining({ serverUrl: 'http://demo.example' })
        );
    });

    it('loads a new category whose rows keep the same index range at once', async () => {
        await renderSingleChannel(fixture, '2026-04-05T06:03:00.000Z');

        selectedChannels.set([{ title: 'Sample Other', xtream_id: 78 }]);
        fixture.detectChanges();
        jest.advanceTimersByTime(300);

        expect(epgQueueService.enqueue).toHaveBeenCalledWith(
            [expect.objectContaining({ streamId: 78 })],
            new Set([78]),
            expect.objectContaining({ serverUrl: 'http://demo.example' })
        );
    });

    it('keeps loading after the viewport is recreated', async () => {
        await renderSingleChannel(fixture, '2026-04-05T06:03:00.000Z');

        // Back to the skeleton and out again: a new viewport instance.
        selectedTypeContentLoading.set(true);
        fixture.detectChanges();
        selectedTypeContentLoading.set(false);
        selectedChannels.set([{ title: 'Sample Again', xtream_id: 79 }]);
        fixture.detectChanges();
        await renderViewport(fixture);

        expect(epgQueueService.enqueue).toHaveBeenCalledWith(
            [expect.objectContaining({ streamId: 79 })],
            new Set([79]),
            expect.objectContaining({ serverUrl: 'http://demo.example' })
        );
    });

    it('refreshes nothing while a search shows no results', async () => {
        // A search with no matches destroys the viewport, so there is no
        // rendered range at all; naming the rows it used to hold would keep
        // fetching channels that are off screen.
        await renderSingleChannel(fixture, '2026-04-05T06:03:00.000Z');
        epgQueueService.getCached.mockReturnValue(null);

        const counts: number[] = [];
        fixture.componentInstance.visibleCountChange.subscribe((count) =>
            counts.push(count)
        );
        fixture.componentRef.setInput('searchTermInput', 'no-such-channel');
        fixture.detectChanges();
        epgQueueService.enqueue.mockClear();
        // The layout words its header count and prompt from this.
        expect(counts.at(-1)).toBe(0);
        const state = (): HTMLElement | null =>
            fixture.nativeElement.querySelector('[data-test-id$="no-matches"]');
        expect(state()).toBeNull();
        // A host that owns the search gets the term and the way out here.
        const cleared = jest.fn();
        fixture.componentInstance.clearSearchRequested.subscribe(cleared);
        fixture.componentRef.setInput('searchClearable', true);
        fixture.detectChanges();
        state()?.querySelector('button')?.click();
        expect(cleared).toHaveBeenCalledTimes(1);

        jest.advanceTimersByTime(5 * 60 * 1000);

        expect(epgQueueService.enqueue).not.toHaveBeenCalled();
        expect(epgQueueService.invalidate).not.toHaveBeenCalled();
    });

    it('does not walk a row back when the selected channel guide has run out', async () => {
        // Selecting a row loads the provider's full guide. When that guide
        // holds only finished programmes, the first-paint fallback would pick
        // the earliest of them and undo what the refresh advanced to.
        await renderSingleChannel(fixture, '2026-04-05T06:03:00.000Z');

        const early = buildProgram(
            'Early Show',
            '2026-04-05T05:30:00.000Z',
            '2026-04-05T06:00:00.000Z'
        );
        const short = buildProgram(
            'Short Show',
            '2026-04-05T06:00:00.000Z',
            '2026-04-05T06:02:00.000Z'
        );
        epgResults$.next({ streamId: 50, items: [short] });
        fixture.detectChanges();
        const component = fixture.componentInstance;
        expect(component.epgPrograms.get(50)?.title).toBe('Short Show');

        selectedItem.set({ xtream_id: 50 });
        epgItems.set([early, short]);
        fixture.detectChanges();

        expect(component.epgPrograms.get(50)?.title).toBe('Short Show');
    });

    it('leaves a channel the provider has no EPG for alone', async () => {
        // An empty answer is cached deliberately; re-requesting it would put
        // one call per EPG-less visible row on the wire every minute.
        await renderSingleChannel(fixture, '2026-04-05T06:03:00.000Z');
        epgQueueService.getCached.mockReturnValue([]);

        jest.advanceTimersByTime(5 * 60 * 1000);

        expect(epgQueueService.enqueue).not.toHaveBeenCalled();
        expect(epgQueueService.invalidate).not.toHaveBeenCalled();
    });

    it('advances the progress bar of a running program without touching the queue', async () => {
        await renderSingleChannel(fixture, '2026-04-05T06:00:00.000Z');
        epgQueueService.getCached.mockReturnValue(null);

        epgResults$.next({
            streamId: 50,
            items: [
                buildProgram(
                    'Long Show',
                    '2026-04-05T05:00:00.000Z',
                    '2026-04-05T07:00:00.000Z'
                ),
            ],
        });
        fixture.detectChanges();
        const component = fixture.componentInstance;
        expect(component.currentProgramsProgress.get(50)).toBeCloseTo(50, 1);
        epgQueueService.getCached.mockClear();

        jest.advanceTimersByTime(30 * 60 * 1000);

        expect(component.currentProgramsProgress.get(50)).toBeCloseTo(75, 1);
        expect(epgQueueService.getCached).not.toHaveBeenCalled();
        expect(epgQueueService.enqueue).not.toHaveBeenCalled();
    });

    it('does not derive or subscribe to row EPG previews without a portal transport', async () => {
        providerEpgAvailable = false;
        selectedTypeContentLoading.set(false);
        selectedChannels.set([
            {
                title: 'Cartoon Network',
                xtream_id: 50,
            },
        ]);
        selectedItem.set({ xtream_id: 50 });
        epgItems.set([
            buildEpgItem({
                id: 'current',
                title: 'Current Show',
                start: new Date(Date.now() - 60_000).toISOString(),
                stop: new Date(Date.now() + 60_000).toISOString(),
                startTimestamp: Math.floor((Date.now() - 60_000) / 1000),
                stopTimestamp: Math.floor((Date.now() + 60_000) / 1000),
            }),
        ]);

        fixture.destroy();
        fixture = TestBed.createComponent(PortalChannelsListComponent);
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();

        epgResults$.next({
            streamId: 50,
            items: [
                buildEpgItem({
                    id: 'queued-current',
                    title: 'Queued Current Show',
                    start: new Date(Date.now() - 60_000).toISOString(),
                    stop: new Date(Date.now() + 60_000).toISOString(),
                    startTimestamp: Math.floor((Date.now() - 60_000) / 1000),
                    stopTimestamp: Math.floor((Date.now() + 60_000) / 1000),
                }),
            ],
        });

        const pwaComponent = fixture.componentInstance;
        expect(pwaComponent.supportsProviderEpg).toBe(false);
        expect(pwaComponent.channelItemSize).toBe(52);
        expect(pwaComponent.epgPrograms.size).toBe(0);
        expect(pwaComponent.currentProgramsProgress.size).toBe(0);

        const virtualScrollElement = fixture.debugElement.query(
            By.css('cdk-virtual-scroll-viewport')
        );
        if (!virtualScrollElement) {
            throw new Error(
                `Expected PWA channel viewport, received: ${fixture.nativeElement.innerHTML.slice(0, 1000)}`
            );
        }
        const virtualScroll = virtualScrollElement.injector.get(
            CdkFixedSizeVirtualScroll
        );
        Object.defineProperty(
            virtualScrollElement.nativeElement,
            'clientHeight',
            {
                configurable: true,
                value: 520,
            }
        );
        pwaComponent.viewport()?.checkViewportSize();
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();
        const channelRow = fixture.debugElement
            .query(By.directive(ChannelListItemComponent))
            .injector.get(ChannelListItemComponent);
        expect(virtualScroll.itemSize).toBe(52);
        expect(channelRow.showEpg()).toBe(false);
        expect(
            fixture.nativeElement
                .querySelector('.channel-list-item')
                .classList.contains('compact')
        ).toBe(true);
    });

    it('derives row EPG previews in browser/PWA mode through the portal transport', async () => {
        Object.defineProperty(window, 'electron', {
            configurable: true,
            writable: true,
            value: undefined,
        });
        selectedTypeContentLoading.set(false);
        selectedChannels.set([{ title: 'Cartoon Network', xtream_id: 50 }]);

        fixture.destroy();
        fixture = TestBed.createComponent(PortalChannelsListComponent);
        fixture.detectChanges();
        await fixture.whenStable();

        epgResults$.next({
            streamId: 50,
            items: [
                buildEpgItem({
                    id: 'pwa-current',
                    title: 'PWA Current Show',
                    start: new Date(Date.now() - 60_000).toISOString(),
                    stop: new Date(Date.now() + 60_000).toISOString(),
                    startTimestamp: Math.floor((Date.now() - 60_000) / 1000),
                    stopTimestamp: Math.floor((Date.now() + 60_000) / 1000),
                }),
            ],
        });

        const component = fixture.componentInstance;
        expect(component.supportsProviderEpg).toBe(true);
        expect(component.channelItemSize).toBe(68);
        expect(component.epgPrograms.get(50)?.title).toBe('PWA Current Show');
    });

    it('refreshes live hearts on synchronization and discards superseded loads', () => {
        const old = outgoingFavorite;
        const next = incomingFavorite;
        favoritesService.getFavorites.mockReturnValue(of([old]));
        currentPlaylist.set({
            id: 'synthetic-playlist',
            serverUrl: 'https://synthetic.invalid',
            username: 'fixture',
            password: 'fixture',
        });
        fixture.detectChanges();
        expect(fixture.componentInstance.favorites.get('live:50')).toBe(true);
        const delayed = new Subject<FavoriteItem[]>();
        favoritesService.getFavorites.mockReturnValueOnce(delayed);
        window.dispatchEvent(new Event('iptvnator-favorites-changed'));
        favoritesService.getFavorites.mockReturnValue(of([next]));
        window.dispatchEvent(new Event('iptvnator-favorites-changed'));
        expect(fixture.componentInstance.favorites.get('live:51')).toBe(true);
        expect(
            fixture.componentInstance.favorites.get('live:50')
        ).toBeUndefined();
        delayed.next([old]);
        expect(
            fixture.componentInstance.favorites.get('live:50')
        ).toBeUndefined();
        const calls = favoritesService.getFavorites.mock.calls.length;
        fixture.destroy();
        window.dispatchEvent(new Event('iptvnator-favorites-changed'));
        expect(favoritesService.getFavorites).toHaveBeenCalledTimes(calls);
    });

    it.each([false, true])(
        'clears mounted hearts and waits for incoming membership (failure=%s)',
        (failure) => {
            const old = outgoingFavorite;
            const incoming = new Subject<FavoriteItem[]>();
            favoritesService.getFavorites
                .mockReturnValueOnce(of([old]))
                .mockReturnValueOnce(incoming);
            currentPlaylist.set({ id: 'synthetic-playlist' });
            fixture.detectChanges();
            const component = fixture.componentInstance;
            expect(component.favorites.has('live:50')).toBe(true);
            window.dispatchEvent(new Event('iptvnator-profile-switched'));
            expect(component.favorites.size).toBe(0);
            component.toggleFavorite(new MouseEvent('click'), {
                xtream_id: 50,
                type: 'live',
            } as never);
            expect(storeSignals.toggleFavorite).not.toHaveBeenCalled();
            if (failure) {
                incoming.error(
                    new Error('Synthetic unavailable incoming favorites')
                );
                expect(component.favorites.size).toBe(0);
                const next = new Subject<FavoriteItem[]>();
                favoritesService.getFavorites.mockReturnValueOnce(next);
                window.dispatchEvent(new Event('iptvnator-favorites-changed'));
                next.next([{ ...old, xtream_id: 51 }]);
            } else incoming.next([{ ...old, xtream_id: 51 }]);
            expect(component.favorites.has('live:50')).toBe(false);
            expect(component.favorites.has('live:51')).toBe(true);
            const calls = favoritesService.getFavorites.mock.calls.length;
            fixture.destroy();
            window.dispatchEvent(new Event('iptvnator-profile-switched'));
            expect(favoritesService.getFavorites).toHaveBeenCalledTimes(calls);
        }
    );

    it('loads favorite readiness when the playlist arrives after the list mounts', () => {
        fixture.detectChanges();
        favoritesService.getFavorites.mockReturnValueOnce(
            of([outgoingFavorite])
        );
        currentPlaylist.set({ id: 'synthetic-playlist' });
        fixture.detectChanges();
        expect(fixture.componentInstance.favorites.get('live:50')).toBe(true);
        expect(fixture.componentInstance.favoritesReady).toBe(true);
    });

    it('does not mark a live item as favorite when only a colliding movie ID is favorited', () => {
        favoritesService.getFavorites.mockReturnValue(
            of([
                {
                    content_id: 42,
                    playlist_id: 'playlist-1',
                    type: 'movie',
                    title: 'Krypton',
                    category_id: 7,
                    xtream_id: 290,
                },
            ] satisfies FavoriteItem[])
        );
        selectedTypeContentLoading.set(false);
        selectedChannels.set([
            {
                title: 'SE: V Film Premiere FHD',
                type: 'live',
                xtream_id: 290,
            },
        ]);
        currentPlaylist.set(demoPlaylist);

        fixture.detectChanges();

        const component = fixture.componentInstance;
        expect(component.favorites.get('movie:290')).toBe(true);
        expect(component.favorites.get('live:290')).toBeUndefined();
        expect(
            component.favoriteKeyFor({
                title: 'SE: V Film Premiere FHD',
                type: 'live',
                xtream_id: 290,
            })
        ).toBe('live:290');
    });

    // OnPush: favorites resolve asynchronously (IPC or IndexedDB), outside
    // any template event, so the heart must follow without a zone tick.
    it('renders favorites that load after the first render', async () => {
        const favorites$ = new Subject<FavoriteItem[]>();
        favoritesService.getFavorites.mockReturnValue(favorites$);
        selectedTypeContentLoading.set(false);
        selectedChannels.set([{ title: 'Cartoon Network', xtream_id: 50 }]);
        currentPlaylist.set(demoPlaylist);
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();
        const viewport = fixture.componentInstance.viewport();
        Object.defineProperty(
            viewport?.elementRef.nativeElement,
            'clientHeight',
            { configurable: true, value: 520 }
        );
        viewport?.checkViewportSize();
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();
        const row = () =>
            fixture.debugElement.query(By.directive(ChannelListItemComponent))
                .componentInstance as ChannelListItemComponent;
        expect(row().isFavorite()).toBe(false);

        // From here the fixture renders on its own: a forced detectChanges()
        // would hide a favorites handler that does not mark the view.
        fixture.autoDetectChanges();
        favorites$.next([
            {
                content_id: 1,
                playlist_id: 'playlist-1',
                type: 'live',
                title: 'Cartoon Network',
                category_id: 7,
                xtream_id: 50,
            },
        ] satisfies FavoriteItem[]);
        await fixture.whenStable();
        await new Promise((resolve) => setTimeout(resolve));

        expect(row().isFavorite()).toBe(true);
    });

    it('scrolls the virtual list to the selected live channel', () => {
        const channels = Array.from({ length: 20 }, (_, index) => ({
            title: `Channel ${index + 1}`,
            xtream_id: index + 1,
        }));
        selectedTypeContentLoading.set(false);
        selectedChannels.set(channels);
        fixture.detectChanges();

        const viewport = fixture.componentInstance.viewport();
        if (!viewport) {
            throw new Error('Expected virtual scroll viewport');
        }
        const scrollToIndex = jest.spyOn(viewport, 'scrollToIndex');

        selectedItem.set({ xtream_id: 16 });
        fixture.detectChanges();

        expect(scrollToIndex).toHaveBeenCalledWith(15, 'smooth');
    });

    it('explicitly reveals and focuses an unchanged selected channel after browsing away', () => {
        const requestFrame = jest
            .spyOn(window, 'requestAnimationFrame')
            .mockReturnValue(100000);
        selectedTypeContentLoading.set(false);
        selectedChannels.set(
            Array.from({ length: 20 }, (_, index) => ({
                xtream_id: index + 1,
                title: `Channel ${index + 1}`,
            }))
        );
        selectedItem.set({ xtream_id: 16 });
        fixture.detectChanges();
        const viewport = fixture.componentInstance.viewport();
        if (!viewport) throw new Error('Expected channel viewport');
        const scroll = jest.spyOn(viewport, 'scrollToIndex');
        const focus = jest.spyOn(viewport.elementRef.nativeElement, 'focus');
        fixture.componentRef.setInput('revealRequest', {
            channelId: 16,
            sequence: 1,
        });
        fixture.detectChanges();
        expect(scroll).not.toHaveBeenCalled();
        const frame =
            requestFrame.mock.calls[requestFrame.mock.calls.length - 1]?.[0];
        frame?.(0);
        requestFrame.mockRestore();
        expect(scroll).toHaveBeenCalledWith(15, 'auto');
        expect(focus).toHaveBeenCalledWith({ preventScroll: true });
        scroll.mockClear();
        selectedChannels.set([...selectedChannels()]);
        fixture.detectChanges();
        expect(scroll).not.toHaveBeenCalled();
    });

    it('does not start smooth alignment when a selected row is already visible', () => {
        selectedTypeContentLoading.set(false);
        selectedChannels.set(
            Array.from({ length: 20 }, (_, index) => ({
                title: `Channel ${index + 1}`,
                xtream_id: index + 1,
            }))
        );
        fixture.detectChanges();
        const viewport = fixture.componentInstance.viewport()!;
        jest.spyOn(viewport, 'getViewportSize').mockReturnValue(400);
        jest.spyOn(viewport, 'measureScrollOffset').mockReturnValue(0);
        const scroll = jest.spyOn(viewport, 'scrollToIndex');
        selectedItem.set({ xtream_id: 2 });
        fixture.detectChanges();
        expect(scroll).not.toHaveBeenCalled();
    });

    it('does not realign after an update to the same selected channel', () => {
        selectedTypeContentLoading.set(false);
        selectedChannels.set(
            Array.from({ length: 20 }, (_, index) => ({
                title: `Channel ${index + 1}`,
                xtream_id: index + 1,
            }))
        );
        fixture.detectChanges();
        const viewport = fixture.componentInstance.viewport()!;
        selectedItem.set({ xtream_id: 2 });
        fixture.detectChanges();
        const scroll = jest.spyOn(viewport, 'scrollToIndex');
        selectedItem.set({ xtream_id: 2 });
        fixture.detectChanges();
        expect(scroll).not.toHaveBeenCalled();
    });

    it('does not re-scroll the virtual list when the search filter changes', () => {
        const channels = Array.from({ length: 20 }, (_, index) => ({
            title: `Channel ${index + 1}`,
            xtream_id: index + 1,
        }));
        selectedTypeContentLoading.set(false);
        selectedChannels.set(channels);
        fixture.detectChanges();

        const viewport = fixture.componentInstance.viewport();
        if (!viewport) {
            throw new Error('Expected virtual scroll viewport');
        }
        const scrollToIndex = jest.spyOn(viewport, 'scrollToIndex');

        selectedItem.set({ xtream_id: 16 });
        fixture.detectChanges();
        expect(scrollToIndex).toHaveBeenCalledWith(15, 'smooth');

        scrollToIndex.mockClear();
        fixture.componentRef.setInput('searchTermInput', 'Channel 16');
        fixture.detectChanges();

        expect(scrollToIndex).not.toHaveBeenCalled();
    });

    it('carries the live-channels pane id only outside the fullscreen panel copy', () => {
        // The category list's ArrowRight hand-off looks the pane up by id,
        // so the panel's second instance must not duplicate it.
        selectedTypeContentLoading.set(false);
        selectedChannels.set([{ title: 'Channel 1', xtream_id: 1 }]);
        fixture.detectChanges();
        const viewport = () =>
            fixture.nativeElement.querySelector(
                'cdk-virtual-scroll-viewport'
            ) as HTMLElement;
        expect(viewport().id).toBe('live-channels');
        expect(viewport().hasAttribute('tabindex')).toBe(true);

        fixture.componentRef.setInput('fullscreenPanelCopy', true);
        fixture.detectChanges();
        expect(viewport().hasAttribute('id')).toBe(false);
        expect(viewport().hasAttribute('tabindex')).toBe(true);
    });

    it('passes the live content type when toggling a channel favorite', async () => {
        selectedTypeContentLoading.set(false);
        currentPlaylist.set(demoPlaylist);

        fixture.detectChanges();

        fixture.componentInstance.toggleFavorite(new MouseEvent('click'), {
            title: 'Cartoon Network',
            xtream_id: 253,
        });
        await Promise.resolve();

        expect(storeSignals.toggleFavorite).toHaveBeenCalledWith(
            253,
            'playlist-1',
            'live'
        );
        expect(fixture.componentInstance.favorites.get('live:253')).toBe(true);
    });

    it('shares favorite toggles with the other list instances of the playlist', async () => {
        // The sidebar and the fullscreen channel panel each mount their own
        // instance; a heart toggled in one must flip in the other too.
        selectedTypeContentLoading.set(false);
        currentPlaylist.set(demoPlaylist);
        fixture.detectChanges();

        const marks = TestBed.inject(XtreamFavoriteMarksService);
        const published: unknown[] = [];
        marks.changes$.subscribe((change) => published.push(change));

        // A toggle here is announced to every instance.
        const item = { title: 'Synthetic live channel', xtream_id: 253 };
        fixture.componentInstance.toggleFavorite(new MouseEvent('click'), item);
        await Promise.resolve();
        expect(published).toEqual([
            { playlistId: 'playlist-1', key: 'live:253', isFavorite: true },
        ]);

        storeSignals.toggleFavorite.mockResolvedValueOnce(undefined);
        fixture.componentInstance.toggleFavorite(new MouseEvent('click'), item);
        await Promise.resolve();
        expect(fixture.componentInstance.favorites.get('live:253')).toBe(true);
        expect(published).toHaveLength(1);

        // A toggle announced by another instance lands here …
        marks.notify({
            playlistId: 'playlist-1',
            key: 'live:7',
            isFavorite: true,
        });
        expect(fixture.componentInstance.favorites.get('live:7')).toBe(true);
        marks.notify({
            playlistId: 'playlist-1',
            key: 'live:253',
            isFavorite: false,
        });
        expect(
            fixture.componentInstance.favorites.get('live:253')
        ).toBeUndefined();

        // … unless it belongs to another playlist.
        marks.notify({
            playlistId: 'playlist-2',
            key: 'live:9',
            isFavorite: true,
        });
        expect(
            fixture.componentInstance.favorites.get('live:9')
        ).toBeUndefined();
    });
});
