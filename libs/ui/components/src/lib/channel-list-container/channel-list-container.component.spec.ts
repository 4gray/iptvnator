import type { Mock } from 'vitest';
import { signal, WritableSignal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import {
    convertToParamMap,
    ActivatedRoute,
    NavigationEnd,
    Router,
} from '@angular/router';
import { MatSnackBar } from '@angular/material/snack-bar';
import { TranslateService } from '@ngx-translate/core';
import { Store } from '@ngrx/store';
import { BehaviorSubject, firstValueFrom, of, Subject } from 'rxjs';
import { EpgService } from '@iptvnator/epg/data-access';
import { PlaylistContextFacade } from '@iptvnator/playlist/shared/util';
import {
    ChannelActions,
    PlaylistActions,
    selectFavoritesReady,
} from '@iptvnator/m3u-state';
import {
    ParentalLockService,
    PlaylistsService,
    RuntimeCapabilitiesService,
    SettingsStore,
} from '@iptvnator/services';
import { CategorySelectionService } from '@iptvnator/services/category-selection';
import {
    Channel,
    EpgProgram,
    PlaylistMeta,
} from '@iptvnator/shared/interfaces';
import { sourceConnection } from '@iptvnator/services/source-sync/connection';
import { linkedGroups, linkedServer } from './linked-groups.fixture';
import { ChannelListContainerComponent } from './channel-list-container.component';
import { M3U_CHANNEL_LIST_FAST_PATH_KILL_SWITCH_KEY } from './epg-enrichment.util';
import {
    M3U_VISIBLE_ROWS_EPG_KILL_SWITCH_KEY,
    VISIBLE_EPG_FETCH_DEBOUNCE_MS,
    VisibleEpgKeys,
} from './visible-epg-keys';

vi.mock(
    '@iptvnator/services/source-sync/connection',
    async (importOriginal) => ({
        ...(await importOriginal<object>()),
        sourceConnection: vi.fn(),
    })
);

function createChannel(id: string, url: string): Channel {
    return {
        id,
        url,
        name: id,
        group: { title: 'Group' },
        tvg: {
            id,
            name: id,
            url: '',
            logo: '',
            rec: '',
        },
        http: {
            referrer: '',
            'user-agent': '',
            origin: '',
        },
        radio: 'false',
    };
}

function createTrackedUrlChannel(
    id: string,
    url: string,
    onUrlRead: () => void
): Channel {
    const channel = createChannel(id, url);

    Object.defineProperty(channel, 'url', {
        configurable: true,
        enumerable: true,
        get: () => {
            onUrlRead();
            return url;
        },
    });

    return channel;
}

describe('ChannelListContainerComponent', () => {
    let fixture: ComponentFixture<ChannelListContainerComponent>;
    const selectionClient = {
        observe: vi.fn(() => 'shared'),
        mayRequireSelection: vi.fn(() => true),
        peek: vi.fn(),
        read: vi.fn(),
    };
    let dispatch: Mock;
    let activePlaylistSignal: ReturnType<typeof signal<PlaylistMeta | null>>;
    let epgService: {
        epgAvailable$: BehaviorSubject<boolean>;
        epgDataRefreshed$: Subject<void>;
        getChannelMetadataForChannels: Mock;
        getCurrentProgramsForChannels: Mock;
    };
    let favoriteChannelIds$: BehaviorSubject<string[]>;
    let runtimeCapabilities: { supportsEpg: boolean };
    let globalEpgUrls: WritableSignal<string[]>;

    // The template is blank here, so no row registers as rendered. These
    // tests cover the whole-list lookup the kill switch keeps; the
    // "rendered rows" block below turns the default path back on.
    afterEach(() =>
        localStorage.removeItem(M3U_VISIBLE_ROWS_EPG_KILL_SWITCH_KEY)
    );

    beforeEach(async () => {
        vi.mocked(sourceConnection).mockReturnValue(null);
        selectionClient.peek.mockReset();
        selectionClient.read.mockReset();
        localStorage.setItem(M3U_VISIBLE_ROWS_EPG_KILL_SWITCH_KEY, 'off');
        const routerEvents$ = new Subject<NavigationEnd>();
        dispatch = vi.fn();
        favoriteChannelIds$ = new BehaviorSubject<string[]>([]);
        runtimeCapabilities = { supportsEpg: true };
        globalEpgUrls = signal([]);
        epgService = {
            epgAvailable$: new BehaviorSubject<boolean>(false),
            epgDataRefreshed$: new Subject<void>(),
            getChannelMetadataForChannels: vi
                .fn()
                .mockReturnValue(of(new Map())),
            getCurrentProgramsForChannels: vi
                .fn()
                .mockReturnValue(of(new Map())),
        };
        activePlaylistSignal = signal<PlaylistMeta | null>({
            _id: 'playlist-1',
            title: 'Playlist One',
            count: 0,
            importDate: '2026-04-11T00:00:00.000Z',
            hiddenGroupTitles: ['News'],
        } as PlaylistMeta);

        const route = {
            snapshot: {
                paramMap: convertToParamMap({}),
                queryParamMap: convertToParamMap({}),
                params: {},
                queryParams: {},
            },
            pathFromRoot: [
                {
                    snapshot: {
                        paramMap: convertToParamMap({}),
                        params: {},
                    },
                    paramMap: of(convertToParamMap({})),
                },
            ],
            paramMap: of(convertToParamMap({})),
            queryParamMap: of(convertToParamMap({})),
        } as unknown as ActivatedRoute;

        await TestBed.configureTestingModule({
            imports: [ChannelListContainerComponent],
            providers: [
                {
                    provide: CategorySelectionService,
                    useValue: selectionClient,
                },
                { provide: MatSnackBar, useValue: { open: vi.fn() } },
                {
                    provide: TranslateService,
                    useValue: { instant: (key: string) => key },
                },
                {
                    provide: EpgService,
                    useValue: epgService,
                },
                {
                    provide: PlaylistsService,
                    useValue: {},
                },
                {
                    provide: SettingsStore,
                    useValue: {
                        epgUrl: globalEpgUrls,
                        openStreamOnDoubleClick: signal(false),
                        resolvedEpgOffsetMinutes: signal(0),
                    },
                },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: runtimeCapabilities,
                },
                {
                    provide: Store,
                    useValue: {
                        dispatch,
                        select: vi
                            .fn()
                            .mockReturnValue(
                                favoriteChannelIds$.asObservable()
                            ),
                        selectSignal: vi.fn((selector) =>
                            signal(
                                selector === selectFavoritesReady
                                    ? true
                                    : undefined
                            )
                        ),
                    },
                },
                {
                    provide: Router,
                    useValue: {
                        url: '/workspace/playlists/demo/all',
                        events: routerEvents$.asObservable(),
                        navigate: vi.fn(),
                    },
                },
                {
                    provide: ActivatedRoute,
                    useValue: route,
                },
                {
                    provide: PlaylistContextFacade,
                    useValue: {
                        activePlaylist: activePlaylistSignal,
                        resolvedPlaylistId: signal(null),
                    },
                },
            ],
        })
            .overrideComponent(ChannelListContainerComponent, {
                set: {
                    template: '',
                    imports: [],
                },
            })
            .compileComponents();

        fixture = TestBed.createComponent(ChannelListContainerComponent);
    });

    it('does not dispatch favorite edits or reorders before membership is ready', () => {
        const component = fixture.componentInstance;
        dispatch.mockClear();
        const readiness = component.canFavorite as WritableSignal<boolean>;
        readiness.set(false);
        const channel = createChannel(
            'synthetic-channel',
            'https://streams.example.test/live'
        );
        component.onFavoriteToggled({
            channel,
            event: new MouseEvent('click'),
        });
        component.onFavoritesReordered([channel.url]);
        expect(dispatch).not.toHaveBeenCalled();
        readiness.set(true);
        component.onFavoriteToggled({
            channel,
            event: new MouseEvent('click'),
        });
        component.onFavoritesReordered([channel.url]);
        expect(dispatch).toHaveBeenCalledTimes(2);
    });

    it('keeps the groups view (and its unlock row) when every group is withheld', () => {
        const withheld = signal(0);
        Object.defineProperty(fixture.componentInstance, 'withheldGroupCount', {
            value: withheld,
        });
        fixture.componentRef.setInput('activeView', 'groups');
        fixture.detectChanges();
        const component = fixture.componentInstance;

        // No channels and nothing withheld: the generic empty state.
        expect(component.showChannelViews()).toBe(false);

        withheld.set(3);
        expect(component.showChannelViews()).toBe(true);

        // Other views have no unlock row to show.
        fixture.componentRef.setInput('activeView', 'all');
        expect(component.showChannelViews()).toBe(false);
    });

    it('drops a group lock toggle whose playlist changed while the PIN was asked', async () => {
        const parentalLock = TestBed.inject(ParentalLockService);
        const setM3uLocks = vi
            .spyOn(parentalLock, 'setM3uLocks')
            .mockResolvedValue(true);
        vi.spyOn(parentalLock, 'requestUnlock').mockImplementation(async () => {
            activePlaylistSignal.set({
                _id: 'playlist-2',
                title: 'Playlist Two',
                count: 0,
                importDate: '2026-04-11T00:00:00.000Z',
            } as PlaylistMeta);
            return true;
        });

        await fixture.componentInstance.onGroupLockToggled({
            groupKey: 'News',
            locked: false,
        });

        expect(setM3uLocks).not.toHaveBeenCalled();
    });

    it('saves a group lock toggle under the playlist it was requested for', async () => {
        const parentalLock = TestBed.inject(ParentalLockService);
        const setM3uLocks = vi
            .spyOn(parentalLock, 'setM3uLocks')
            .mockResolvedValue(true);
        vi.spyOn(parentalLock, 'requestUnlock').mockResolvedValue(true);

        await fixture.componentInstance.onGroupLockToggled({
            groupKey: 'News',
            locked: true,
        });

        expect(setM3uLocks).toHaveBeenCalledWith(
            'playlist-1',
            expect.any(Function)
        );
    });

    it('does not clear the shared channel list on destroy', () => {
        fixture.detectChanges();

        fixture.destroy();

        expect(dispatch).toHaveBeenCalledTimes(1);
        expect(dispatch).toHaveBeenCalledWith(
            ChannelActions.resetActiveChannel()
        );
    });

    it('keeps the active channel on destroy when the host opts out (fullscreen panel copy)', () => {
        fixture.componentRef.setInput('resetActiveChannelOnDestroy', false);
        fixture.detectChanges();

        fixture.destroy();

        expect(dispatch).not.toHaveBeenCalledWith(
            ChannelActions.resetActiveChannel()
        );
    });

    it('prefers a host-supplied search term over the route query parameter', () => {
        fixture.componentRef.setInput('searchTerm', '  News ');
        fixture.detectChanges();

        expect(fixture.componentInstance.workspaceSearchTerm()).toBe('news');

        fixture.componentRef.setInput('searchTerm', null);
        fixture.detectChanges();

        expect(fixture.componentInstance.workspaceSearchTerm()).toBe('');
    });

    it('does not enable EPG rows when runtime EPG support is unavailable', () => {
        runtimeCapabilities.supportsEpg = false;
        globalEpgUrls.set(['https://example.test/epg.xml']);

        fixture.detectChanges();

        expect(fixture.componentInstance.shouldShowEpg()).toBe(false);
        expect(fixture.componentInstance.itemSize()).toBe(52);
    });

    it('enables EPG rows when a global guide becomes available in settings', () => {
        fixture.detectChanges();
        expect(fixture.componentInstance.shouldShowEpg()).toBe(false);

        globalEpgUrls.set(['https://example.test/epg.xml']);
        expect(fixture.componentInstance.shouldShowEpg()).toBe(true);
        expect(fixture.componentInstance.itemSize()).toBe(68);
    });

    it('enables EPG rows and scopes lookups when the active M3U playlist has detected EPG URLs', () => {
        runtimeCapabilities.supportsEpg = true;
        activePlaylistSignal.set({
            _id: 'playlist-1',
            title: 'Playlist One',
            count: 1,
            importDate: '2026-04-11T00:00:00.000Z',
            epgUrls: ['https://playlist.example.com/guide.xml'],
        } as PlaylistMeta);

        fixture.detectChanges();
        fixture.componentInstance.channelList = [
            createChannel('guide-news', 'https://example.com/news.m3u8'),
        ];

        expect(fixture.componentInstance.shouldShowEpg()).toBe(true);
        expect(epgService.getCurrentProgramsForChannels).toHaveBeenCalledWith(
            ['guide-news'],
            { sourceUrls: ['https://playlist.example.com/guide.xml'] }
        );
        expect(epgService.getChannelMetadataForChannels).toHaveBeenCalledWith(
            ['guide-news'],
            { sourceUrls: ['https://playlist.example.com/guide.xml'] }
        );
    });

    it('drops a superseded EPG refresh that completes after the newer one', () => {
        runtimeCapabilities.supportsEpg = true;
        globalEpgUrls.set(['https://example.test/epg.xml']);
        const first = new Subject<Map<string, EpgProgram | null>>();
        const program = (title: string): EpgProgram => ({
            start: '2026-04-11T10:00:00.000Z',
            stop: '2026-04-11T11:00:00.000Z',
            channel: 'guide-news',
            title,
            desc: null,
            category: null,
        });
        epgService.getCurrentProgramsForChannels
            .mockReturnValueOnce(first.asObservable())
            .mockReturnValueOnce(
                of(new Map([['guide-news', program('Fresh')]]))
            );

        fixture.detectChanges();
        const channels = [
            createChannel('guide-news', 'https://example.com/news.m3u8'),
        ];
        fixture.componentInstance.channelList = channels;
        // A second fetch (e.g. the display offset changed) supersedes the first.
        fixture.componentInstance.channelList = channels;
        expect(
            fixture.componentInstance.channelEpgMap().get('guide-news')?.title
        ).toBe('Fresh');

        // The stale first fetch lands last and must not overwrite the map.
        first.next(new Map([['guide-news', program('Stale')]]));
        first.complete();

        expect(
            fixture.componentInstance.channelEpgMap().get('guide-news')?.title
        ).toBe('Fresh');
    });

    it('skips programme lookups until an EPG source is configured while preserving XMLTV logo fallback for logo-less channels', () => {
        runtimeCapabilities.supportsEpg = true;

        fixture.detectChanges();
        const withLogo = createChannel(
            'has-logo',
            'https://example.com/has-logo.m3u8'
        );
        withLogo.tvg.logo = 'https://cdn.example.com/existing.png';
        fixture.componentInstance.channelList = [
            createChannel('guide-news', 'https://example.com/news.m3u8'),
            withLogo,
        ];
        expect(epgService.getCurrentProgramsForChannels).not.toHaveBeenCalled();
        expect(epgService.getChannelMetadataForChannels).toHaveBeenCalledWith(
            ['guide-news'],
            undefined
        );
        epgService.getChannelMetadataForChannels.mockClear();

        activePlaylistSignal.set({
            _id: 'playlist-1',
            title: 'Playlist One',
            count: 2,
            importDate: '2026-04-11T00:00:00.000Z',
            epgUrls: ['https://playlist.example.com/guide.xml'],
        } as PlaylistMeta);
        fixture.detectChanges();

        expect(epgService.getCurrentProgramsForChannels).toHaveBeenCalledWith(
            ['guide-news', 'has-logo'],
            { sourceUrls: ['https://playlist.example.com/guide.xml'] }
        );
        expect(epgService.getChannelMetadataForChannels).toHaveBeenCalledWith(
            ['guide-news'],
            { sourceUrls: ['https://playlist.example.com/guide.xml'] }
        );
    });

    it('debounces visible channel EPG row refreshes after EPG imports complete', () => {
        vi.useFakeTimers();
        try {
            runtimeCapabilities.supportsEpg = true;
            activePlaylistSignal.set({
                _id: 'playlist-1',
                title: 'Playlist One',
                count: 1,
                importDate: '2026-04-11T00:00:00.000Z',
                epgUrls: ['https://playlist.example.com/guide.xml'],
            } as PlaylistMeta);

            fixture.detectChanges();
            fixture.componentInstance.channelList = [
                createChannel('guide-news', 'https://example.com/news.m3u8'),
            ];
            epgService.getCurrentProgramsForChannels.mockClear();

            epgService.epgDataRefreshed$.next();
            epgService.epgDataRefreshed$.next();
            vi.advanceTimersByTime(1999);

            expect(
                epgService.getCurrentProgramsForChannels
            ).not.toHaveBeenCalled();

            vi.advanceTimersByTime(1);

            expect(
                epgService.getCurrentProgramsForChannels
            ).toHaveBeenCalledTimes(1);
            expect(
                epgService.getCurrentProgramsForChannels
            ).toHaveBeenCalledWith(['guide-news'], {
                sourceUrls: ['https://playlist.example.com/guide.xml'],
            });
        } finally {
            fixture.destroy();
            vi.useRealTimers();
        }
    });

    describe('refetch triggers', () => {
        const listChannels = () => {
            fixture.detectChanges();
            fixture.componentInstance.channelList = [
                createChannel('guide-news', 'https://example.com/news.m3u8'),
            ];
        };
        const metadataReads = () =>
            epgService.getChannelMetadataForChannels.mock.calls.length;

        beforeEach(() => vi.useFakeTimers());
        afterEach(() => {
            localStorage.removeItem(M3U_CHANNEL_LIST_FAST_PATH_KILL_SWITCH_KEY);
            fixture.destroy();
            vi.useRealTimers();
        });

        it('reads nothing again when a schedule read reports availability', () => {
            globalEpgUrls.set(['https://example.test/epg.xml']);
            // The guide knows the channel: no retry of an empty answer.
            epgService.getChannelMetadataForChannels.mockReturnValue(
                of(new Map([['guide-news', { id: 'guide-news' }]]))
            );
            listChannels();
            epgService.getChannelMetadataForChannels.mockClear();
            epgService.getCurrentProgramsForChannels.mockClear();

            for (const available of [true, true, true, false, true]) {
                epgService.epgAvailable$.next(available);
                vi.advanceTimersByTime(2_500);
            }

            expect(metadataReads()).toBe(0);
            expect(
                epgService.getCurrentProgramsForChannels
            ).not.toHaveBeenCalled();
        });

        it('reads once when mounted after the guide was already available', () => {
            epgService.epgAvailable$.next(true);
            listChannels();
            vi.advanceTimersByTime(5_000);

            expect(metadataReads()).toBe(1);
        });

        it('reads once for two refreshes within two seconds', () => {
            listChannels();
            epgService.getChannelMetadataForChannels.mockClear();

            epgService.epgDataRefreshed$.next();
            vi.advanceTimersByTime(1_000);
            epgService.epgDataRefreshed$.next();
            vi.advanceTimersByTime(1_999);
            expect(metadataReads()).toBe(0);
            vi.advanceTimersByTime(1);
            expect(metadataReads()).toBe(1);
        });

        it('listens to availability again with the kill switch', () => {
            localStorage.setItem(
                M3U_CHANNEL_LIST_FAST_PATH_KILL_SWITCH_KEY,
                'off'
            );
            listChannels();
            epgService.getChannelMetadataForChannels.mockClear();

            epgService.epgAvailable$.next(true);
            vi.advanceTimersByTime(2_000);
            expect(metadataReads()).toBe(1);
        });
    });

    it('dispatches playlist meta updates when hidden group titles change', () => {
        fixture.componentInstance.onHiddenGroupTitlesChanged([
            'Movies',
            'Sports',
        ]);

        expect(dispatch).toHaveBeenCalledWith(
            PlaylistActions.updatePlaylistMeta({
                playlist: {
                    _id: 'playlist-1',
                    hiddenGroupTitles: ['Movies', 'Sports'],
                } as PlaylistMeta,
            })
        );
    });

    it('maps favorite URLs with one channel lookup pass while preserving order and first duplicate match', async () => {
        let urlReadCount = 0;
        const firstDuplicate = createTrackedUrlChannel(
            'first-duplicate',
            'duplicate-url',
            () => {
                urlReadCount += 1;
            }
        );
        const sports = createTrackedUrlChannel('sports', 'sports-url', () => {
            urlReadCount += 1;
        });
        const secondDuplicate = createTrackedUrlChannel(
            'second-duplicate',
            'duplicate-url',
            () => {
                urlReadCount += 1;
            }
        );

        fixture.componentInstance.channelList = [
            firstDuplicate,
            sports,
            secondDuplicate,
        ];
        favoriteChannelIds$.next([
            'sports-url',
            'missing-url',
            'duplicate-url',
        ]);
        urlReadCount = 0;

        const favorites = await firstValueFrom(
            fixture.componentInstance.favorites$
        );

        expect(favorites).toHaveLength(2);
        expect(favorites[0]).toBe(sports);
        expect(favorites[1]).toBe(firstDuplicate);
        expect(urlReadCount).toBe(3);
    });

    it('skips scanning channels for favorites and recents when those lists are empty', async () => {
        let urlReadCount = 0;
        const tracked = createTrackedUrlChannel('ch-1', 'url-1', () => {
            urlReadCount += 1;
        });
        fixture.componentInstance.channelList = [tracked];
        favoriteChannelIds$.next([]);
        urlReadCount = 0;

        const favorites = await firstValueFrom(
            fixture.componentInstance.favorites$
        );
        expect(favorites).toEqual([]);
        expect(fixture.componentInstance.recentChannelItems()).toEqual([]);
        expect(urlReadCount).toBe(0);

        fixture.componentRef.setInput('recentItems', [
            {
                id: 'r-1',
                url: 'url-1',
                title: 'Ch 1',
                source: 'm3u',
                added_at: '2026-04-11T00:00:00.000Z',
            },
        ]);
        fixture.componentInstance.channelList = [];
        expect(fixture.componentInstance.recentChannelItems()).toEqual([]);
    });

    it('keeps only non-empty icons, gates 30s progress ticks, and clears maps when EPG sources are removed', () => {
        vi.useFakeTimers();
        try {
            runtimeCapabilities.supportsEpg = true;
            globalEpgUrls.set(['https://example.test/epg.xml']);
            epgService.getCurrentProgramsForChannels.mockReturnValue(
                of(
                    new Map([
                        [
                            'guide-news',
                            {
                                start: '2026-04-11T10:00:00.000Z',
                                stop: '2026-04-11T11:00:00.000Z',
                                channel: 'guide-news',
                                title: 'News',
                                desc: null,
                                category: null,
                            },
                        ],
                    ])
                )
            );
            epgService.getChannelMetadataForChannels.mockReturnValue(
                of(
                    new Map([
                        [
                            'guide-news',
                            {
                                id: 'guide-news',
                                displayName: 'News',
                                iconUrl: ' https://cdn.example.com/news.png ',
                            },
                        ],
                        [
                            'guide-empty',
                            {
                                id: 'guide-empty',
                                displayName: 'Empty',
                                iconUrl: '   ',
                            },
                        ],
                    ])
                )
            );

            fixture.detectChanges();
            expect(fixture.componentInstance.progressTick()).toBe(0);

            // Empty channelEpgMap does not tick.
            vi.advanceTimersByTime(30_000);
            expect(fixture.componentInstance.progressTick()).toBe(0);

            fixture.componentInstance.channelList = [
                createChannel('guide-news', 'https://example.com/news.m3u8'),
            ];
            expect(
                fixture.componentInstance.channelIconMap().get('guide-news')
            ).toBe('https://cdn.example.com/news.png');
            expect(
                fixture.componentInstance.channelIconMap().has('guide-empty')
            ).toBe(false);

            // Active EPG with entries ticks every 30 s.
            vi.advanceTimersByTime(30_000);
            expect(fixture.componentInstance.progressTick()).toBe(1);

            // Removing all EPG sources clears programme map and stops ticking while keeping XMLTV logo fallback.
            globalEpgUrls.set([]);
            fixture.detectChanges();
            expect(fixture.componentInstance.channelEpgMap().size).toBe(0);
            expect(
                fixture.componentInstance.channelIconMap().get('guide-news')
            ).toBe('https://cdn.example.com/news.png');

            const tickBefore = fixture.componentInstance.progressTick();
            epgService.getCurrentProgramsForChannels.mockClear();
            epgService.getChannelMetadataForChannels.mockClear();
            vi.advanceTimersByTime(60_000);
            expect(fixture.componentInstance.progressTick()).toBe(tickBefore);
            expect(
                epgService.getCurrentProgramsForChannels
            ).not.toHaveBeenCalled();

            // Background imports or mapping edits notify epgDataRefreshed$, refreshing logo metadata.
            epgService.getChannelMetadataForChannels.mockClear();
            epgService.epgDataRefreshed$.next();
            vi.advanceTimersByTime(2_000);
            expect(
                epgService.getCurrentProgramsForChannels
            ).not.toHaveBeenCalled();
            expect(
                epgService.getChannelMetadataForChannels
            ).toHaveBeenCalledTimes(1);
        } finally {
            fixture.destroy();
            vi.useRealTimers();
        }
    });

    it('refetches programmes only when the earliest listed programme ends', () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-04-11T10:30:00.000Z'));
        try {
            runtimeCapabilities.supportsEpg = true;
            globalEpgUrls.set(['https://example.test/epg.xml']);
            epgService.getCurrentProgramsForChannels.mockReturnValue(
                of(
                    new Map([
                        [
                            'guide-news',
                            {
                                start: '2026-04-11T10:00:00.000Z',
                                stop: '2026-04-11T10:35:00.000Z',
                                channel: 'guide-news',
                                title: 'News',
                                desc: null,
                                category: null,
                            },
                        ],
                    ])
                )
            );

            // The guide knows this channel: nothing to retry.
            epgService.getChannelMetadataForChannels.mockReturnValue(
                of(
                    new Map([
                        [
                            'guide-news',
                            {
                                id: 'guide-news',
                                displayName: 'News',
                                iconUrl: null,
                            },
                        ],
                    ])
                )
            );

            fixture.detectChanges();
            fixture.componentInstance.channelList = [
                createChannel('guide-news', 'https://example.com/news.m3u8'),
            ];
            epgService.getCurrentProgramsForChannels.mockClear();
            epgService.getChannelMetadataForChannels.mockClear();

            // No fixed one-minute poll on the fast path.
            vi.advanceTimersByTime(4 * 60_000);
            expect(
                epgService.getCurrentProgramsForChannels
            ).not.toHaveBeenCalled();

            // The programme ends at 10:35; the refresh follows its boundary.
            vi.advanceTimersByTime(60_000 + 1_500);
            expect(
                epgService.getCurrentProgramsForChannels
            ).toHaveBeenCalledTimes(1);
            expect(
                epgService.getChannelMetadataForChannels
            ).not.toHaveBeenCalled();
        } finally {
            fixture.destroy();
            vi.useRealTimers();
        }
    });

    it('retries a failed metadata read without programme lookups', () => {
        vi.useFakeTimers();
        try {
            // EPG on, but no guide URL: logos only, no boundary timer.
            runtimeCapabilities.supportsEpg = true;
            fixture.detectChanges();
            fixture.componentInstance.channelList = [
                createChannel('guide-news', 'https://example.com/news.m3u8'),
            ];
            expect(fixture.componentInstance.shouldShowEpg()).toBe(false);
            expect(
                epgService.getChannelMetadataForChannels
            ).toHaveBeenCalledTimes(1);

            vi.advanceTimersByTime(30 * 60_000);
            expect(
                epgService.getChannelMetadataForChannels
            ).toHaveBeenCalledTimes(4);
            expect(
                epgService.getCurrentProgramsForChannels
            ).not.toHaveBeenCalled();
        } finally {
            fixture.destroy();
            vi.useRealTimers();
        }
    });

    it('retries a failed metadata read at the next boundary', () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-04-11T10:30:00.000Z'));
        try {
            runtimeCapabilities.supportsEpg = true;
            globalEpgUrls.set(['https://example.test/epg.xml']);
            epgService.getCurrentProgramsForChannels.mockReturnValue(
                of(
                    new Map([
                        [
                            'guide-news',
                            {
                                start: '2026-04-11T10:00:00.000Z',
                                stop: '2026-04-11T10:35:00.000Z',
                                channel: 'guide-news',
                                title: 'News',
                                desc: null,
                                category: null,
                            },
                        ],
                    ])
                )
            );

            fixture.detectChanges();
            fixture.componentInstance.channelList = [
                createChannel('guide-news', 'https://example.com/news.m3u8'),
            ];
            epgService.getCurrentProgramsForChannels.mockClear();
            epgService.getChannelMetadataForChannels.mockClear();

            // The failed read (an empty map) is retried with the programmes.
            vi.advanceTimersByTime(5 * 60_000 + 1_500);
            expect(
                epgService.getChannelMetadataForChannels
            ).toHaveBeenCalledTimes(1);

            // A guide that never knows these channels: retried a few times.
            vi.advanceTimersByTime(30 * 60_000);
            expect(
                epgService.getChannelMetadataForChannels
            ).toHaveBeenCalledTimes(3);
        } finally {
            fixture.destroy();
            vi.useRealTimers();
        }
    });

    it('restores previous EPG polling, icon map, and progress ticks when the rollback kill switch is off', () => {
        vi.useFakeTimers();
        localStorage.setItem(M3U_CHANNEL_LIST_FAST_PATH_KILL_SWITCH_KEY, 'off');
        try {
            runtimeCapabilities.supportsEpg = true;
            epgService.getChannelMetadataForChannels.mockReturnValue(
                of(
                    new Map([
                        [
                            'guide-news',
                            {
                                id: 'guide-news',
                                displayName: 'News',
                                iconUrl: '',
                            },
                        ],
                    ])
                )
            );

            fixture.detectChanges();
            fixture.componentInstance.channelList = [
                createChannel('guide-news', 'https://example.com/news.m3u8'),
            ];

            expect(
                epgService.getCurrentProgramsForChannels
            ).toHaveBeenCalledWith(['guide-news'], undefined);
            expect(
                fixture.componentInstance.channelIconMap().get('guide-news')
            ).toBe('');

            vi.advanceTimersByTime(30_000);
            expect(fixture.componentInstance.progressTick()).toBe(1);

            // The kill switch keeps the fixed one-minute programme poll.
            epgService.getCurrentProgramsForChannels.mockClear();
            vi.advanceTimersByTime(30_000);
            expect(
                epgService.getCurrentProgramsForChannels
            ).toHaveBeenCalledTimes(1);
        } finally {
            localStorage.removeItem(M3U_CHANNEL_LIST_FAST_PATH_KILL_SWITCH_KEY);
            fixture.destroy();
            vi.useRealTimers();
        }
    });

    it('delegates logo metadata when aggregate supportsEpg is false and skips metadata when all channels have tvg-logo', () => {
        runtimeCapabilities.supportsEpg = false;
        epgService.getChannelMetadataForChannels.mockReturnValue(
            of(
                new Map([
                    [
                        'guide-news',
                        {
                            id: 'guide-news',
                            displayName: 'News',
                            iconUrl: 'https://cdn.example.com/news.png',
                        },
                    ],
                ])
            )
        );

        fixture.detectChanges();
        fixture.componentInstance.channelList = [
            createChannel('guide-news', 'https://example.com/news.m3u8'),
        ];

        expect(epgService.getChannelMetadataForChannels).toHaveBeenCalledWith(
            ['guide-news'],
            undefined
        );
        expect(
            fixture.componentInstance.channelIconMap().get('guide-news')
        ).toBe('https://cdn.example.com/news.png');

        epgService.getChannelMetadataForChannels.mockClear();
        const withLogo = createChannel(
            'has-logo',
            'https://example.com/has-logo.m3u8'
        );
        withLogo.tvg.logo = 'https://cdn.example.com/existing.png';
        fixture.componentInstance.channelList = [withLogo];

        expect(epgService.getChannelMetadataForChannels).not.toHaveBeenCalled();
        expect(fixture.componentInstance.channelIconMap().size).toBe(0);
    });

    it('clears the route search query when clearSearchRequested triggers without a host searchTerm', () => {
        const router = TestBed.inject(Router);
        const route = TestBed.inject(ActivatedRoute);

        fixture.componentInstance.onClearSearchRequested();
        expect(router.navigate).toHaveBeenCalledWith([], {
            relativeTo: route,
            queryParams: { q: null },
            queryParamsHandling: 'merge',
        });

        (router.navigate as Mock).mockClear();
        fixture.componentRef.setInput('searchTerm', 'host-filter');
        fixture.componentInstance.onClearSearchRequested();
        expect(router.navigate).not.toHaveBeenCalled();
    });

    it('preserves insertion order for integer-only group names in groupedChannels and managementGroups', () => {
        const makeChannelInGroup = (
            id: string,
            groupTitle: string
        ): Channel => ({
            ...createChannel(id, `https://example.com/${id}.m3u8`),
            group: { title: groupTitle },
        });

        fixture.componentInstance.channelList = [
            makeChannelInGroup('ch-sports', 'Sports'),
            makeChannelInGroup('ch-10', '10'),
            makeChannelInGroup('ch-2', '2'),
            makeChannelInGroup('ch-sports-2', 'Sports'),
        ];

        expect(
            fixture.componentInstance
                .groupedChannels()
                .get('Sports')
                ?.map((channel) => channel.id)
        ).toEqual(['ch-sports', 'ch-sports-2']);
        expect(
            Array.from(fixture.componentInstance.groupedChannels().keys())
        ).toEqual(['Sports', '10', '2']);
        expect(
            fixture.componentInstance
                .managementGroups()
                .map((group) => group.key)
        ).toEqual(['Sports', '10', '2']);
    });

    it('filters M3U synced selections by exact source group before All browsing while preserving management rows', async () => {
        const component = fixture.componentInstance;
        const sourceId = 'linked-source';
        vi.mocked(sourceConnection).mockReturnValue(linkedServer);
        const snapshot = linkedGroups(sourceId);
        selectionClient.peek.mockReturnValue(snapshot);
        selectionClient.read.mockResolvedValue(snapshot);
        activePlaylistSignal.update(
            (playlist) =>
                playlist && {
                    ...playlist,
                    _id: sourceId,
                    hiddenGroupTitles: ['News'],
                }
        );
        const channels = ['News', 'news', ''].map((title, index) => ({
            ...createChannel(String(index), 'https://example.test/' + index),
            group: { title },
        }));
        component.channelList = channels;
        fixture.detectChanges();
        await fixture.whenStable();
        expect(component.hiddenGroupTitles()).toEqual(['news']);
        expect(component.allViewChannels()).toEqual([channels[0], channels[2]]);
        expect(component.managementGroups().map((row) => row.key)).toEqual([
            'News',
            'news',
            '',
        ]);
    });

    it('withholds all groups on a failed linked read and restores local choices for an unlinked source', async () => {
        vi.mocked(sourceConnection).mockReturnValue(linkedServer);
        selectionClient.read.mockRejectedValue(new Error('Offline'));
        const component = fixture.componentInstance;
        component.channelList = [createChannel('1', 'https://example.test/1')];
        fixture.detectChanges();
        await fixture.whenStable();
        expect(component.allViewChannels()).toEqual([]);
        expect(component.hiddenGroupTitles()).toEqual(['Group']);
        selectionClient.mayRequireSelection.mockReturnValueOnce(false);
        activePlaylistSignal.update(
            (playlist) => playlist && { ...playlist, _id: 'local' }
        );
        fixture.detectChanges();
        expect(component.hiddenGroupTitles()).toEqual(['News']);
        expect(component.allViewChannels()).toHaveLength(1);
    });

    it('keeps numeric group order while filtering hidden and parentally locked groups', async () => {
        const parentalLock = TestBed.inject(ParentalLockService);
        const lockActive = signal(true);
        vi.spyOn(parentalLock, 'active').mockImplementation(() => lockActive());
        vi.spyOn(parentalLock, 'withholdsEverything').mockReturnValue(false);
        vi.spyOn(parentalLock, 'lockedGroupTitles').mockReturnValue(['Sports']);
        activePlaylistSignal.set({
            ...activePlaylistSignal()!,
            hiddenGroupTitles: ['10'],
        });
        const channels = ['Sports', '10', '2'].map((title, index) => ({
            ...createChannel(
                `channel-${index}`,
                `https://example.test/${index}.m3u8`
            ),
            group: { title },
        }));
        const component = fixture.componentInstance;
        component.channelList = channels;
        favoriteChannelIds$.next(channels.map((channel) => channel.url));

        expect(Array.from(component.groupedChannels().keys())).toEqual([
            '10',
            '2',
        ]);
        expect(component.managementGroups().map((group) => group.key)).toEqual([
            'Sports',
            '10',
            '2',
        ]);
        expect(component.withheldGroupCount()).toBe(1);
        expect(component.allViewChannels()).toEqual([channels[2]]);
        expect(await firstValueFrom(component.favorites$)).toEqual(
            channels.slice(1)
        );

        lockActive.set(false);
        expect(Array.from(component.groupedChannels().keys())).toEqual([
            'Sports',
            '10',
            '2',
        ]);
        expect(component.allViewChannels()).toEqual([channels[0], channels[2]]);
    });

    it('excludes hiddenGroupTitles from allViewChannels without dropping them from groups, favorites, or recent', async () => {
        const newsChannel: Channel = {
            ...createChannel('news-1', 'https://example.com/news.m3u8'),
            group: { title: 'News' },
        };
        const sportsChannel: Channel = {
            ...createChannel('sports-1', 'https://example.com/sports.m3u8'),
            group: { title: 'Sports' },
        };

        fixture.componentInstance.channelList = [newsChannel, sportsChannel];
        favoriteChannelIds$.next([newsChannel.url, sportsChannel.url]);
        fixture.componentRef.setInput('recentItems', [
            {
                id: newsChannel.id,
                url: newsChannel.url,
                title: newsChannel.name,
                source: 'm3u',
                added_at: '2026-04-11T10:00:00.000Z',
            },
        ]);

        // beforeEach sets hiddenGroupTitles: ['News']
        expect(fixture.componentInstance.allViewChannels()).toEqual([
            sportsChannel,
        ]);
        expect(
            Array.from(fixture.componentInstance.groupedChannels().keys())
        ).toEqual(['News', 'Sports']);
        expect(
            await firstValueFrom(fixture.componentInstance.favorites$)
        ).toEqual([newsChannel, sportsChannel]);
        expect(
            fixture.componentInstance
                .recentChannelItems()
                .map((item) => item.channel)
        ).toEqual([newsChannel]);

        // Even when all groups are hidden, Groups view stays mountable so
        // Manage groups remains reachable.
        activePlaylistSignal.set({
            ...activePlaylistSignal()!,
            hiddenGroupTitles: ['News', 'Sports'],
        });
        fixture.componentRef.setInput('activeView', 'groups');
        expect(fixture.componentInstance.allViewChannels()).toEqual([]);
        expect(fixture.componentInstance.showChannelViews()).toBe(true);
    });

    describe('rendered rows', () => {
        const program = (channel: string, stop: string): EpgProgram => ({
            start: '2026-04-11T10:00:00.000Z',
            stop,
            channel,
            title: `On ${channel}`,
            desc: null,
            category: null,
        });
        const answer = (...keys: string[]) =>
            of(
                new Map(
                    keys.map((key) => [
                        key,
                        program(key, '2026-04-11T11:00:00.000Z'),
                    ])
                )
            );
        let rows: VisibleEpgKeys;

        beforeEach(() => {
            localStorage.removeItem(M3U_VISIBLE_ROWS_EPG_KILL_SWITCH_KEY);
            vi.useFakeTimers();
            vi.setSystemTime(new Date('2026-04-11T10:30:00.000Z'));
            runtimeCapabilities.supportsEpg = true;
            globalEpgUrls.set(['https://example.test/epg.xml']);
            rows = fixture.debugElement.injector.get(VisibleEpgKeys);
            fixture.detectChanges();
            fixture.componentInstance.channelList = Array.from(
                { length: 500 },
                (_, index) =>
                    createChannel(
                        `guide-${index}`,
                        `https://example.com/${index}.m3u8`
                    )
            );
            epgService.getCurrentProgramsForChannels.mockClear();
        });

        afterEach(() => {
            fixture.destroy();
            vi.useRealTimers();
        });

        it('asks only for rendered rows, once they settle', () => {
            epgService.getCurrentProgramsForChannels.mockReturnValue(
                answer('guide-0')
            );
            rows.add('guide-0');
            rows.add('guide-1');
            expect(
                epgService.getCurrentProgramsForChannels
            ).not.toHaveBeenCalled();

            vi.advanceTimersByTime(VISIBLE_EPG_FETCH_DEBOUNCE_MS);

            expect(
                epgService.getCurrentProgramsForChannels
            ).toHaveBeenCalledTimes(1);
            expect(
                epgService.getCurrentProgramsForChannels
            ).toHaveBeenCalledWith(['guide-0', 'guide-1'], undefined);
            const map = fixture.componentInstance.channelEpgMap();
            expect(map.get('guide-0')?.title).toBe('On guide-0');
            // Left out of the answer: recorded, so it is not asked again.
            expect(map.get('guide-1')).toBeNull();
        });

        it('adds rows that scroll in without asking again for known ones', () => {
            epgService.getCurrentProgramsForChannels.mockReturnValueOnce(
                answer('guide-0')
            );
            rows.add('guide-0');
            vi.advanceTimersByTime(VISIBLE_EPG_FETCH_DEBOUNCE_MS);
            epgService.getCurrentProgramsForChannels.mockReturnValueOnce(
                answer('guide-40')
            );

            rows.remove('guide-0');
            rows.add('guide-40');
            vi.advanceTimersByTime(VISIBLE_EPG_FETCH_DEBOUNCE_MS);

            expect(
                epgService.getCurrentProgramsForChannels
            ).toHaveBeenLastCalledWith(['guide-40'], undefined);
            const map = fixture.componentInstance.channelEpgMap();
            expect([...map.keys()]).toEqual(['guide-0', 'guide-40']);

            rows.add('guide-0');
            vi.advanceTimersByTime(VISIBLE_EPG_FETCH_DEBOUNCE_MS);
            expect(
                epgService.getCurrentProgramsForChannels
            ).toHaveBeenCalledTimes(2);
        });

        it('keeps the boundary refresh due while rows keep scrolling in', () => {
            epgService.getCurrentProgramsForChannels.mockReturnValue(
                answer('guide-0')
            );
            rows.add('guide-0');
            vi.advanceTimersByTime(VISIBLE_EPG_FETCH_DEBOUNCE_MS);
            // guide-0 ends at 11:00. From 10:59 a new row arrives every 10 s,
            // faster than the 15 s minimum refresh delay.
            vi.advanceTimersByTime(29 * 60_000);
            const fullRefresh = () =>
                epgService.getCurrentProgramsForChannels.mock.calls.some(
                    ([keys]) => keys.includes('guide-0') && keys.length > 1
                );
            for (let step = 1; step <= 12 && !fullRefresh(); step++) {
                rows.add(`guide-${step}`);
                vi.advanceTimersByTime(10_000);
            }

            expect(fullRefresh()).toBe(true);
        });

        it('refreshes only the rendered rows at a programme boundary', () => {
            epgService.getCurrentProgramsForChannels.mockReturnValue(
                answer('guide-0', 'guide-1')
            );
            rows.add('guide-0');
            rows.add('guide-1');
            vi.advanceTimersByTime(VISIBLE_EPG_FETCH_DEBOUNCE_MS);
            rows.remove('guide-0');
            epgService.getCurrentProgramsForChannels.mockClear();

            // The programmes end at 11:00; the list refetches just after.
            vi.advanceTimersByTime(31 * 60_000);

            expect(
                epgService.getCurrentProgramsForChannels
            ).toHaveBeenCalledWith(['guide-1'], undefined);
            expect([
                ...fixture.componentInstance.channelEpgMap().keys(),
            ]).toEqual(['guide-1']);
        });
    });
});
