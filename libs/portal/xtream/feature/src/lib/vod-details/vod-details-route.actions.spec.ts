import { Location } from '@angular/common';
import {
    Component,
    input,
    output,
    signal,
    ChangeDetectionStrategy,
} from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { MatSnackBar } from '@angular/material/snack-bar';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import {
    PORTAL_EXTERNAL_PLAYBACK,
    PORTAL_PLAYBACK_POSITIONS,
    PORTAL_PLAYER,
} from '@iptvnator/portal/shared/util';
import {
    XTREAM_DATA_SOURCE,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access';
import {
    CrossPortalSimilarService,
    type DownloadItem,
    DownloadsService,
    PlaybackPositionRuntimeBridgeService,
    RuntimeCapabilitiesService,
    SettingsStore,
} from '@iptvnator/services';
import {
    PlaybackPositionData,
    VideoPlayer,
    XtreamCategory,
    XtreamVodDetails,
    XtreamVodStream,
} from '@iptvnator/shared/interfaces';
import { PortalInlinePlayerComponent } from '@iptvnator/ui/playback';
import { BehaviorSubject, NEVER, of } from 'rxjs';
import { VodDetailsRouteComponent } from './vod-details-route.component';
import { VodDetailsSelectionService } from './vod-details-selection.service';
import { createPlaybackSessionKey } from '@iptvnator/playback/util';

@Component({
    selector: 'app-portal-inline-player',
    standalone: true,
    changeDetection: ChangeDetectionStrategy.Eager,
    template: '<div data-testid="inline-vod-player"></div>',
})
class StubPortalInlinePlayerComponent {
    readonly playbackSessionKey = input.required<string>();
    readonly playback = input<unknown>(null);
    // Multi-source wiring: the real player takes these, so the stub has to
    // accept them or the template binding fails to compile.
    readonly alternativeSources = input<unknown>([]);
    readonly allSources = input<unknown>([]);
    readonly sourcesMatchKind = input<unknown>(null);
    readonly sourcesAutoFailoverEnabled = input(false);
    readonly sourcesAutoFailoverSupported = input(true);
    readonly sourcesPlaybackLive = input(false);
    readonly sourcesAutoFailoverToggled = output<boolean>();
    readonly alternativeSourceRequested = output<string>();
    readonly sourcePinRequested = output<string>();
    readonly sourceCheckRequested = output<string>();
    readonly playbackFailed = output<unknown>();
    readonly timeUpdate = output<unknown>();
    readonly closed = output<void>();
    readonly backClicked = output<void>();
    readonly streamUrlCopied = output<void>();
    readonly externalFallbackRequested = output<unknown>();
}
type SparseVodItem = XtreamVodDetails & {
    readonly container_extension: string;
    readonly name: string;
    readonly stream_icon: string;
    readonly stream_id: number;
};
describe('VodDetailsRouteComponent fallback actions', () => {
    let fixture: ComponentFixture<VodDetailsRouteComponent>;
    const selectedItem = signal<XtreamVodDetails | null>(null);
    const downloadsAvailable = signal(false);
    const isFavorite = signal(false);
    const downloads = signal<DownloadItem[]>([]);
    const activeSession = signal<unknown>(null);
    const defaultPlaylist = {
        id: 'playlist-1',
        userAgent: 'IPTVnator',
        referrer: 'https://referrer.example',
        origin: 'https://origin.example',
    };
    const currentPlaylist = signal<typeof defaultPlaylist | null>(
        defaultPlaylist
    );
    const vodStreams = signal<Partial<XtreamVodStream>[]>([]);
    const vodCategories = signal<Partial<XtreamCategory>[]>([]);
    const vodStreamsPlaylistId = signal<string | null>('playlist-1');
    const vodCategoriesPlaylistId = signal<string | null>('playlist-1');
    const routeParams = new BehaviorSubject({
        vodId: '650020',
        categoryId: '235',
    });
    const constructVodStreamUrl = jest
        .fn()
        .mockReturnValue('http://example.com/movie/650020.mp4');
    const isEmbeddedPlayer = jest.fn().mockReturnValue(true);
    const openResolvedPlayback = jest.fn();
    const startDownload = jest.fn().mockResolvedValue(undefined);
    const isDownloaded = jest.fn().mockReturnValue(false);
    const getDownloadedFilePath = jest.fn();
    const playDownload = jest.fn().mockResolvedValue(undefined);
    const revealFile = jest.fn().mockResolvedValue({ success: true });
    const toggleFavorite = jest.fn();
    const runtimeNative = signal(false);
    const getContentByXtreamId = jest.fn();
    const checkFavoriteStatus = jest.fn();
    const backfillContentMetadata = jest.fn();
    const savePlaybackPositionOrThrow = jest.fn().mockResolvedValue(undefined);
    const loadAllPositions = jest.fn().mockResolvedValue(undefined);
    const sparseItem = (): SparseVodItem => ({
        info: [],
        stream_id: 650020,
        container_extension: 'mp4',
        name: 'Catalog movie',
        stream_icon: 'https://example.com/catalog-poster.jpg',
    });
    const richItem = (movieData?: Record<string, unknown>): XtreamVodDetails =>
        ({
            info: {
                name: 'Metadata movie',
                description: 'A populated description',
                movie_image: 'https://example.com/metadata-poster.jpg',
                releasedate: '2025-01-02',
            },
            movie_data: {
                stream_id: 650020,
                name: 'Metadata movie',
                container_extension: 'mp4',
                ...movieData,
            },
        }) as XtreamVodDetails;
    const unplayableRichItem = (): XtreamVodDetails =>
        ({
            ...richItem(),
            movie_data: {
                stream_id: 650020,
                name: 'Metadata movie',
                container_extension: '',
            },
        }) as XtreamVodDetails;
    beforeEach(async () => {
        window.history.replaceState({}, '', window.location.href);
        routeParams.next({ vodId: '650020', categoryId: '235' });
        selectedItem.set(null);
        downloads.set([]);
        downloadsAvailable.set(false);
        activeSession.set(null);
        isFavorite.set(false);
        currentPlaylist.set({
            id: 'playlist-1',
            userAgent: 'IPTVnator',
            referrer: 'https://referrer.example',
            origin: 'https://origin.example',
        });
        vodStreams.set([]);
        vodCategories.set([]);
        vodStreamsPlaylistId.set('playlist-1');
        vodCategoriesPlaylistId.set('playlist-1');
        constructVodStreamUrl.mockClear();
        isEmbeddedPlayer.mockReset().mockReturnValue(true);
        openResolvedPlayback.mockClear();
        startDownload.mockClear();
        isDownloaded
            .mockReset()
            .mockImplementation(
                (
                    xtreamId: number,
                    playlistId: string,
                    contentType: 'vod' | 'episode'
                ) => {
                    const item = downloads().find(
                        (download) =>
                            download.xtreamId === xtreamId &&
                            download.playlistId === playlistId &&
                            download.contentType === contentType
                    );
                    return (
                        item?.status === 'completed' &&
                        !!item.filePath &&
                        item.fileAvailability !== 'missing'
                    );
                }
            );
        getDownloadedFilePath
            .mockReset()
            .mockImplementation(
                (
                    xtreamId: number,
                    playlistId: string,
                    contentType: 'vod' | 'episode'
                ) => {
                    const item = downloads().find(
                        (download) =>
                            download.xtreamId === xtreamId &&
                            download.playlistId === playlistId &&
                            download.contentType === contentType
                    );
                    return item?.status === 'completed' &&
                        item.fileAvailability !== 'missing'
                        ? item.filePath
                        : undefined;
                }
            );
        playDownload.mockClear();
        revealFile.mockClear();
        toggleFavorite.mockClear();
        runtimeNative.set(false);
        getContentByXtreamId.mockReset();
        checkFavoriteStatus.mockClear();
        backfillContentMetadata.mockClear();
        savePlaybackPositionOrThrow.mockClear().mockResolvedValue(undefined);
        loadAllPositions.mockClear();
        await TestBed.configureTestingModule({
            imports: [VodDetailsRouteComponent],
            providers: [
                {
                    provide: ActivatedRoute,
                    useValue: {
                        params: routeParams,
                        snapshot: {
                            params: {
                                vodId: '650020',
                                categoryId: '235',
                            },
                        },
                    },
                },
                {
                    provide: Router,
                    useValue: { navigate: jest.fn() },
                },
                {
                    provide: TranslateService,
                    useValue: {
                        instant: (key: string) => key,
                        get: (key: string) => of(key),
                        stream: (key: string) => of(key),
                        onLangChange: NEVER,
                        onTranslationChange: NEVER,
                        onDefaultLangChange: NEVER,
                    },
                },
                {
                    provide: XTREAM_DATA_SOURCE,
                    useValue: { getContentByXtreamId },
                },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: {
                        get supportsXtreamSqliteDataSource() {
                            return runtimeNative();
                        },
                    },
                },
                {
                    provide: XtreamStore,
                    useValue: {
                        selectedItem,
                        isLoadingDetails: signal(false),
                        detailsError: signal(null),
                        isFavorite,
                        currentPlaylist,
                        vodStreams,
                        vodCategories,
                        vodStreamsPlaylistId,
                        vodCategoriesPlaylistId,
                        fetchVodDetailsWithMetadata: jest.fn(),
                        cancelDetailsRequest: jest.fn(),
                        checkFavoriteStatus,
                        setSelectedItem: jest.fn(),
                        toggleFavorite,
                        constructVodStreamUrl,
                        addRecentItem: jest.fn(),
                        backfillContentMetadata,
                        loadAllPositions,
                    },
                },
                {
                    provide: DownloadsService,
                    useValue: {
                        isAvailable: downloadsAvailable,
                        downloads,
                        isDownloaded,
                        isDownloading: jest.fn().mockReturnValue(false),
                        isPaused: jest.fn().mockReturnValue(false),
                        resumeDownloadByContent: jest.fn(),
                        startDownload,
                        getDownloadedFilePath,
                        getDownloadByContent: jest.fn(),
                        getProgressPercent: jest.fn().mockReturnValue(0),
                        cancelDownload: jest.fn().mockResolvedValue({
                            success: true,
                        }),
                        revealFile,
                        playDownload,
                    },
                },
                {
                    provide: PORTAL_PLAYER,
                    useValue: {
                        isEmbeddedPlayer,
                        openResolvedPlayback,
                        openExternalPlayback: jest.fn(),
                    },
                },
                {
                    provide: PORTAL_EXTERNAL_PLAYBACK,
                    useValue: {
                        activeSession,
                        closeSession: jest.fn(),
                    },
                },
                {
                    provide: PORTAL_PLAYBACK_POSITIONS,
                    useValue: {
                        getPlaybackPosition: jest.fn().mockResolvedValue(null),
                        savePlaybackPosition: jest.fn(),
                        savePlaybackPositionOrThrow,
                        clearPlaybackPositionOrThrow: jest
                            .fn()
                            .mockResolvedValue(undefined),
                    },
                },
                {
                    provide: PlaybackPositionRuntimeBridgeService,
                    useValue: {
                        onPlaybackPositionUpdate: jest.fn(),
                    },
                },
                {
                    provide: CrossPortalSimilarService,
                    useValue: {
                        isAvailable: false,
                        buildLink: jest.fn(),
                        matchRecommendations: jest.fn(),
                        visible: <T>(items: T[]) => items,
                    },
                },
                {
                    provide: SettingsStore,
                    useValue: {
                        theme: signal('dark'),
                        language: signal('en'),
                        ageRatingCountry: signal('auto'),
                        player: signal(VideoPlayer.Html5Player),
                    },
                },
                { provide: MatSnackBar, useValue: { open: jest.fn() } },
                { provide: Location, useValue: { back: jest.fn() } },
            ],
        })
            .overrideComponent(VodDetailsRouteComponent, {
                remove: { imports: [PortalInlinePlayerComponent] },
                add: { imports: [StubPortalInlinePlayerComponent] },
            })
            .compileComponents();
        fixture = TestBed.createComponent(VodDetailsRouteComponent);
    });

    afterEach(() => {
        window.history.replaceState({}, '', window.location.href);
        fixture?.destroy();
    });
    it('ignores catalog data owned by another playlist', () => {
        currentPlaylist.set({
            id: 'playlist-b',
            userAgent: 'IPTVnator',
            referrer: 'https://referrer.example',
            origin: 'https://origin.example',
        });
        vodStreamsPlaylistId.set('playlist-a');
        vodCategoriesPlaylistId.set('playlist-a');
        vodStreams.set([
            {
                name: 'Stale catalog title',
                stream_id: 650020,
                container_extension: 'mkv',
            },
        ]);
        vodCategories.set([
            {
                category_id: '235',
                category_name: 'Stale category',
            },
        ]);

        fixture.detectChanges();

        expect(fixture.componentInstance.selectedCatalogItem()).toBeNull();
        expect(fixture.componentInstance.selectedCategory()).toBeNull();
    });
    it('marks the movie watched from the action row and refreshes catalog badges', async () => {
        selectedItem.set(richItem());
        fixture.detectChanges();
        const host = fixture.nativeElement as HTMLElement;
        const toggle = host.querySelector<HTMLButtonElement>(
            '[data-testid="vod-watched-toggle"]'
        );
        expect(toggle).not.toBeNull();
        expect(toggle?.getAttribute('aria-pressed')).toBe('false');

        toggle?.click();
        await fixture.whenStable();
        fixture.detectChanges();

        expect(savePlaybackPositionOrThrow).toHaveBeenCalledWith(
            'playlist-1',
            expect.objectContaining({
                contentXtreamId: 650020,
                contentType: 'vod',
            })
        );
        expect(loadAllPositions).toHaveBeenCalledWith('playlist-1');
        expect(
            host
                .querySelector('[data-testid="vod-watched-toggle"]')
                ?.getAttribute('aria-pressed')
        ).toBe('true');
        // A watched copy reads Play, never "Resume" from its final seconds.
        expect(host.querySelector('.play-btn--resume')).toBeNull();
    });
    it('starts playable sparse VOD inline with catalog presentation', () => {
        const item = sparseItem();
        selectedItem.set(item);
        downloadsAvailable.set(true);
        fixture.detectChanges();
        const host = fixture.nativeElement as HTMLElement;
        expect(host.querySelector('button.play-btn')).not.toBeNull();
        expect(
            host.querySelector('[data-testid="vod-favorite-toggle"]')
        ).not.toBeNull();
        expect(
            host.querySelector('[data-testid="vod-download-start"]')
        ).not.toBeNull();
        host.querySelector<HTMLButtonElement>('button.play-btn')?.click();
        fixture.detectChanges();
        expect(constructVodStreamUrl).toHaveBeenCalledWith(item);
        const inlinePlayer = fixture.debugElement.query(
            By.directive(StubPortalInlinePlayerComponent)
        ).componentInstance as StubPortalInlinePlayerComponent;
        expect(inlinePlayer.playback()).toEqual(
            expect.objectContaining({
                streamUrl: 'http://example.com/movie/650020.mp4',
                title: 'Catalog movie',
                thumbnail: 'https://example.com/catalog-poster.jpg',
            })
        );
        const expectedKey = createPlaybackSessionKey({
            kind: 'vod',
            sourceId: 'playlist-1',
            contentId: 650020,
        });
        expect(inlinePlayer.playbackSessionKey()).toBe(expectedKey);

        fixture.componentInstance.inlinePlayback.set({
            streamUrl: 'https://copy.example/movie/9001.mkv',
            title: 'Catalog movie',
            headers: { 'User-Agent': 'Copy Provider' },
            contentInfo: {
                playlistId: 'copy-playlist',
                contentXtreamId: 9001,
                contentType: 'vod',
            },
        });
        fixture.detectChanges();
        expect(inlinePlayer.playbackSessionKey()).toBe(expectedKey);
        expect(
            host.querySelector('app-portal-detail-shell')?.classList
        ).toContain('shell-host--watch');
    });
    it.each([2024, null])(
        'uses the confirmed SQLite row for enrichment, status and saves (stored year %s)',
        async (storedYear) => {
            runtimeNative.set(true);
            getContentByXtreamId.mockImplementation(
                async (_id, _playlist, _type, identity) =>
                    identity.releaseYear === 2024
                        ? {
                              id: 7,
                              tmdb_id: 200,
                              release_year: storedYear,
                              catalog_release_year: 2024,
                          }
                        : { id: 8, tmdb_id: null, release_year: null }
            );
            const item = richItem({ release_year: 2024, tmdb_id: 200 });
            const artwork = 'https://example.com/synthetic-backdrop.jpg';
            if (item.info && !Array.isArray(item.info)) {
                item.info.backdrop_path = [artwork];
            }
            selectedItem.set(item);
            fixture.detectChanges();
            await fixture.whenStable();
            fixture.nativeElement
                .querySelector('[data-testid="vod-favorite-toggle"]')
                .click();
            await fixture.whenStable();
            const identity = {
                tmdbId: 200,
                releaseYear: storedYear ?? 2025,
                backdropUrl: artwork,
            };
            expect(backfillContentMetadata).toHaveBeenCalledWith(
                expect.objectContaining({
                    contentId: 7,
                    patch: {
                        ...identity,
                        releaseYear: 2025,
                        ...(storedYear == null
                            ? {}
                            : { corroboratingCatalogYear: storedYear }),
                    },
                })
            );
            expect(checkFavoriteStatus).toHaveBeenLastCalledWith(
                650020,
                'playlist-1',
                'movie',
                identity
            );
            expect(toggleFavorite).toHaveBeenCalledWith(
                '650020',
                'playlist-1',
                'movie',
                artwork,
                identity
            );
        }
    );

    it('uses the route to toggle a favorite before provider metadata is available', () => {
        fixture.componentInstance.toggleFavorite();
        selectedItem.set({ ...richItem(), info: [] });
        fixture.componentInstance.toggleFavorite();
        expect(toggleFavorite.mock.calls).toEqual([
            ['650020', 'playlist-1', 'movie', undefined, undefined],
            ['650020', 'playlist-1', 'movie', undefined, undefined],
        ]);
    });

    it('requires both the native playlist and the selected stream for a catalog lookup', () => {
        runtimeNative.set(true);
        const selection = fixture.debugElement.injector.get(
            VodDetailsSelectionService
        );
        expect(selection.resolveCollectionPatch()).toBeUndefined();
        selectedItem.set(richItem());
        currentPlaylist.set(null);
        expect(selection.resolveCollectionPatch()).toBeUndefined();
        expect(getContentByXtreamId).not.toHaveBeenCalled();
    });

    it.each([
        'selection changed',
        'provider conflict',
        'lookup failure',
    ] as const)(
        'leaves the favorite alone when the native identity cannot be used (%s)',
        async (unavailable) => {
            runtimeNative.set(true);
            const item = richItem({ release_year: 2024, tmdb_id: 200 });
            if (item.info && !Array.isArray(item.info)) {
                item.info.tmdb_id =
                    unavailable === 'provider conflict' ? 300 : 200;
            }
            selectedItem.set(item);
            const catalog = {
                id: 7,
                tmdb_id: 200,
                release_year: unavailable === 'selection changed' ? null : 2024,
                catalog_release_year: 2024,
            };
            if (unavailable === 'lookup failure')
                getContentByXtreamId.mockRejectedValue(
                    new Error('Lookup unavailable')
                );
            else getContentByXtreamId.mockResolvedValue(catalog);
            const toggle = fixture.componentInstance.toggleFavorite();
            if (unavailable === 'selection changed') {
                routeParams.next({ vodId: '650021', categoryId: '235' });
            }
            await toggle;
            expect(toggleFavorite).not.toHaveBeenCalled();
        }
    );

    it('reuses the sparse item for resume, favorite, and download', async () => {
        const item = sparseItem();
        selectedItem.set(item);
        downloadsAvailable.set(true);
        fixture.detectChanges();
        await fixture.whenStable();
        const storedPosition = {
            contentXtreamId: 650020,
            contentType: 'vod',
            playlistId: 'playlist-1',
            positionSeconds: 42,
            durationSeconds: 120,
        } satisfies PlaybackPositionData;
        // Both, as `loadPosition` does: the Resume button reads the ROUTE
        // copy's row, while `vodPlaybackPosition` follows whichever copy last
        // reported — multi-source can put those on different streams.
        fixture.componentInstance.vodPlaybackPosition.set(storedPosition);
        fixture.componentInstance.routePlaybackPosition.set(storedPosition);
        fixture.detectChanges();
        const host = fixture.nativeElement as HTMLElement;
        host.querySelector<HTMLButtonElement>(
            '[data-testid="vod-primary-action"]'
        )?.click();
        fixture.detectChanges();
        host.querySelector<HTMLButtonElement>(
            '[data-testid="vod-favorite-toggle"]'
        )?.click();
        host.querySelector<HTMLButtonElement>(
            '[data-testid="vod-download-start"]'
        )?.click();
        await fixture.whenStable();

        expect(constructVodStreamUrl).toHaveBeenNthCalledWith(1, item);
        expect(constructVodStreamUrl).toHaveBeenNthCalledWith(2, item);
        expect(toggleFavorite).toHaveBeenCalledWith(
            '650020',
            'playlist-1',
            'movie',
            undefined,
            undefined
        );
        expect(startDownload).toHaveBeenCalledWith(
            expect.objectContaining({
                headers: {
                    origin: 'https://origin.example',
                    referer: 'https://referrer.example',
                    userAgent: 'IPTVnator',
                },
                title: 'Catalog movie',
                posterUrl: 'https://example.com/catalog-poster.jpg',
                url: 'http://example.com/movie/650020.mp4',
            })
        );
        const inlinePlayer = fixture.debugElement.query(
            By.directive(StubPortalInlinePlayerComponent)
        ).componentInstance as StubPortalInlinePlayerComponent;
        expect(inlinePlayer.playback()).toEqual(
            expect.objectContaining({ startTime: 42 })
        );
    });

    it('passes a resolved direct address to external playback and downloads', async () => {
        const url = 'https://media.example/film?token=demo';
        const item = {
            ...richItem(),
            movie_data: {
                ...richItem().movie_data,
                container_extension: null,
                direct_source: url,
            },
        } as unknown as XtreamVodDetails;
        selectedItem.set(item);
        downloadsAvailable.set(true);
        isEmbeddedPlayer.mockReturnValue(false);
        fixture.detectChanges();
        constructVodStreamUrl.mockReturnValueOnce(url);
        await fixture.componentInstance.playVod(item);
        expect(openResolvedPlayback).toHaveBeenCalledWith(
            expect.objectContaining({
                streamUrl: url,
                contentInfo: {
                    playlistId: 'playlist-1',
                    contentXtreamId: 650020,
                    contentType: 'vod',
                },
            }),
            true
        );
        constructVodStreamUrl.mockReturnValueOnce(url);
        await fixture.componentInstance.downloadVod(item);
        expect(startDownload).toHaveBeenCalledWith(
            expect.objectContaining({
                url,
                xtreamId: 650020,
                playlistId: 'playlist-1',
            })
        );
    });

    it('cannot launch or download when URL construction rejects stored credentials', async () => {
        const item = richItem();
        selectedItem.set(item);
        downloadsAvailable.set(true);
        fixture.detectChanges();
        constructVodStreamUrl.mockReturnValueOnce('');
        await fixture.componentInstance.playVod(item);
        constructVodStreamUrl.mockReturnValueOnce('');
        await fixture.componentInstance.downloadVod(item);
        expect(openResolvedPlayback).not.toHaveBeenCalled();
        expect(startDownload).not.toHaveBeenCalled();
        expect(fixture.componentInstance.inlinePlayback()).toBeNull();
    });

    it('keeps external playback in the browse shell', () => {
        const item = sparseItem();
        selectedItem.set(item);
        isEmbeddedPlayer.mockReturnValue(false);
        fixture.detectChanges();

        const host = fixture.nativeElement as HTMLElement;
        host.querySelector<HTMLButtonElement>('button.play-btn')?.click();
        fixture.detectChanges();

        expect(openResolvedPlayback).toHaveBeenCalledWith(
            expect.objectContaining({
                title: 'Catalog movie',
                thumbnail: 'https://example.com/catalog-poster.jpg',
            }),
            true
        );
        expect(
            fixture.debugElement.query(
                By.directive(StubPortalInlinePlayerComponent)
            )
        ).toBeNull();
        expect(
            host.querySelector('app-portal-detail-shell')?.classList
        ).not.toContain('shell-host--watch');
    });

    it('renders Offline and offline-first actions for sparse downloaded details', async () => {
        selectedItem.set(sparseItem());
        downloadsAvailable.set(true);
        isDownloaded.mockReturnValue(true);
        getDownloadedFilePath.mockReturnValue('/downloads/catalog-movie.mp4');

        fixture.detectChanges();

        const host = fixture.nativeElement as HTMLElement;
        const primary =
            host.querySelector<HTMLButtonElement>('button.play-btn');
        expect(host.textContent).toContain('DOWNLOADS.OFFLINE');
        expect(primary?.textContent).toContain('DOWNLOADS.PLAY_LOCAL');
        // The download slot flips to the done state: a checkmark whose click
        // reveals the finished file, replacing the old labeled secondary.
        expect(
            host.querySelector('[data-testid="vod-download-done"]')
        ).not.toBeNull();
        expect(
            host.querySelector('[data-testid="vod-download-start"]')
        ).toBeNull();

        primary?.click();
        await fixture.whenStable();

        expect(playDownload).toHaveBeenCalledWith(
            '/downloads/catalog-movie.mp4'
        );
        expect(constructVodStreamUrl).not.toHaveBeenCalled();
    });

    it('keeps a missing completed file on provider playback', async () => {
        selectedItem.set(sparseItem());
        downloadsAvailable.set(true);
        downloads.set([
            {
                contentType: 'vod',
                fileAvailability: 'missing',
                filePath: '/downloads/catalog-movie.mp4',
                id: 42,
                playlistId: 'playlist-1',
                status: 'completed',
                title: 'Catalog movie',
                url: 'https://example.test/catalog-movie.mp4',
                xtreamId: 650020,
            },
        ]);

        fixture.detectChanges();

        const host = fixture.nativeElement as HTMLElement;
        const primary =
            host.querySelector<HTMLButtonElement>('button.play-btn');
        expect(host.textContent).not.toContain('DOWNLOADS.OFFLINE');
        expect(primary?.textContent).toContain('XTREAM.PLAY');

        primary?.click();
        await fixture.whenStable();

        expect(playDownload).not.toHaveBeenCalled();
        expect(constructVodStreamUrl).toHaveBeenCalled();
    });

    it('renders Offline in rich downloaded details', () => {
        selectedItem.set(richItem());
        downloadsAvailable.set(true);
        isDownloaded.mockReturnValue(true);

        fixture.detectChanges();

        const host = fixture.nativeElement as HTMLElement;
        expect(
            host.querySelector('[data-testid="xtream-vod-fallback"]')
        ).toBeNull();
        expect(host.textContent).toContain('DOWNLOADS.OFFLINE');
        expect(
            host.querySelector<HTMLButtonElement>('button.play-btn')
                ?.textContent
        ).toContain('DOWNLOADS.PLAY_LOCAL');
    });

    it('keeps provider playback and hides offline actions in provider-only mode', async () => {
        window.history.replaceState(
            { detailPresentation: 'provider-only' },
            '',
            window.location.href
        );
        selectedItem.set(richItem());
        downloadsAvailable.set(true);
        isDownloaded.mockReturnValue(true);
        getDownloadedFilePath.mockReturnValue('/downloads/metadata-movie.mp4');

        fixture.detectChanges();

        const host = fixture.nativeElement as HTMLElement;
        const primary =
            host.querySelector<HTMLButtonElement>('button.play-btn');
        expect(fixture.componentInstance.providerOnly()).toBe(true);
        expect(host.textContent).not.toContain('DOWNLOADS.OFFLINE');
        expect(host.textContent).not.toContain('DOWNLOADS.PLAY_LOCAL');
        expect(host.textContent).not.toContain(
            'PORTALS.MULTI_SOURCE.PLAY_FROM_SOURCE'
        );
        expect(primary?.textContent).toContain('XTREAM.PLAY');

        primary?.click();
        await fixture.whenStable();

        expect(constructVodStreamUrl).toHaveBeenCalled();
        expect(playDownload).not.toHaveBeenCalled();
    });

    it('does not leak provider-only mode when the route host is reused', () => {
        window.history.replaceState(
            { detailPresentation: 'provider-only' },
            '',
            window.location.href
        );
        selectedItem.set(richItem());
        fixture.detectChanges();
        expect(fixture.componentInstance.providerOnly()).toBe(true);
        const firstSessionKey = fixture.componentInstance.playbackSessionKey();

        window.history.replaceState({}, '', window.location.href);
        selectedItem.set({
            ...richItem(),
            movie_data: {
                ...richItem().movie_data,
                stream_id: 650021,
            },
        } as XtreamVodDetails);
        routeParams.next({ vodId: '650021', categoryId: '236' });
        fixture.detectChanges();

        expect(fixture.componentInstance.providerOnly()).toBe(false);
        expect(fixture.componentInstance.playbackSessionKey()).not.toBe(
            firstSessionKey
        );
        expect(fixture.componentInstance.playbackSessionKey()).toBe(
            createPlaybackSessionKey({
                kind: 'vod',
                sourceId: 'playlist-1',
                contentId: 650021,
            })
        );
    });

    it.each([null, undefined, '', '   '])(
        'keeps collection actions without a playback extension %p',
        async (extension) => {
            selectedItem.set({
                ...richItem(),
                movie_data: {
                    ...richItem().movie_data,
                    container_extension: extension,
                },
            } as XtreamVodDetails);
            fixture.detectChanges();
            await fixture.whenStable();
            fixture.detectChanges();
            const host = fixture.nativeElement as HTMLElement;
            const primary =
                host.querySelector<HTMLButtonElement>('button.play-btn');
            expect(primary).not.toBeNull();
            expect(primary?.disabled).toBe(true);
            expect(host.textContent).toContain(
                'XTREAM.DETAIL_FALLBACK.PLAYBACK_UNAVAILABLE'
            );
            host.querySelector<HTMLButtonElement>(
                '[data-testid="vod-favorite-toggle"]'
            )?.click();
            expect(toggleFavorite).toHaveBeenCalledWith(
                '650020',
                'playlist-1',
                'movie',
                undefined,
                expect.anything()
            );
            const watched = host.querySelector<HTMLButtonElement>(
                '[data-testid="vod-watched-toggle"]'
            );
            expect(watched).not.toBeNull();
            expect(watched?.disabled).toBe(false);
            watched?.click();
            await fixture.whenStable();
            expect(savePlaybackPositionOrThrow).toHaveBeenCalled();
            expect(constructVodStreamUrl).not.toHaveBeenCalled();
            expect(startDownload).not.toHaveBeenCalled();
            expect(openResolvedPlayback).not.toHaveBeenCalled();
        }
    );

    it('plays a rich downloaded movie locally without a usable provider source', async () => {
        selectedItem.set(unplayableRichItem());
        downloadsAvailable.set(true);
        isDownloaded.mockReturnValue(true);
        getDownloadedFilePath.mockReturnValue('/downloads/metadata-movie.mp4');

        fixture.detectChanges();

        const host = fixture.nativeElement as HTMLElement;
        const primary =
            host.querySelector<HTMLButtonElement>('button.play-btn');
        expect(fixture.componentInstance.playableVodItem()).toBeNull();
        expect(host.textContent).toContain('DOWNLOADS.OFFLINE');
        expect(primary?.textContent).toContain('DOWNLOADS.PLAY_LOCAL');
        expect(host.textContent).not.toContain(
            'PORTALS.MULTI_SOURCE.PLAY_FROM_SOURCE'
        );

        primary?.click();
        await fixture.whenStable();

        expect(playDownload).toHaveBeenCalledWith(
            '/downloads/metadata-movie.mp4'
        );
        expect(constructVodStreamUrl).not.toHaveBeenCalled();
        expect(openResolvedPlayback).not.toHaveBeenCalled();
    });

    it('still offers provider playback for a downloaded movie with no alternatives', async () => {
        // The primary button plays the local file once downloaded, and the
        // sources chip only appears when another playlist carries the film —
        // so without this control a single-playlist library loses every way
        // to stream the provider's copy.
        selectedItem.set(sparseItem());
        downloadsAvailable.set(true);
        isDownloaded.mockReturnValue(true);
        const playPinned = jest
            .spyOn(fixture.componentInstance.multiSource, 'playPinnedSource')
            .mockResolvedValue('played');

        fixture.detectChanges();

        const host = fixture.nativeElement as HTMLElement;
        expect(fixture.componentInstance.multiSource.hasAlternatives()).toBe(
            false
        );
        const providerButton = host.querySelector<HTMLButtonElement>(
            '[data-testid="vod-play-provider"]'
        );
        expect(providerButton).not.toBeNull();

        providerButton?.click();
        await fixture.whenStable();

        expect(playPinned).toHaveBeenCalled();
        expect(playDownload).not.toHaveBeenCalled();
    });

    it('reveals the finished file from the downloaded state button', async () => {
        selectedItem.set(sparseItem());
        downloadsAvailable.set(true);
        isDownloaded.mockReturnValue(true);
        getDownloadedFilePath.mockReturnValue('/downloads/catalog-movie.mp4');

        fixture.detectChanges();

        (fixture.nativeElement as HTMLElement)
            .querySelector<HTMLButtonElement>(
                '[data-testid="vod-download-done"]'
            )
            ?.click();
        await fixture.whenStable();

        expect(revealFile).toHaveBeenCalledWith('/downloads/catalog-movie.mp4');
        expect(playDownload).not.toHaveBeenCalled();
        expect(constructVodStreamUrl).not.toHaveBeenCalled();
    });

    it('hides Restart and provider playback while a downloaded movie is opening externally', async () => {
        selectedItem.set(sparseItem());
        downloadsAvailable.set(true);
        isDownloaded.mockReturnValue(true);
        activeSession.set({
            player: 'mpv',
            status: 'launching',
            contentInfo: {
                playlistId: 'playlist-1',
                contentXtreamId: 650020,
                contentType: 'vod',
            },
        });
        const position = {
            contentXtreamId: 650020,
            contentType: 'vod',
            playlistId: 'playlist-1',
            positionSeconds: 42,
            durationSeconds: 120,
        } satisfies PlaybackPositionData;

        fixture.detectChanges();
        fixture.componentInstance.vodPlaybackPosition.set(position);
        fixture.componentInstance.routePlaybackPosition.set(position);
        fixture.detectChanges();
        await fixture.whenStable();

        const host = fixture.nativeElement as HTMLElement;
        const primary = host.querySelector<HTMLButtonElement>(
            '[data-testid="vod-primary-action"]'
        );
        expect(primary?.disabled).toBe(true);
        expect(primary?.textContent).toContain('EXTERNAL_PLAYER.OPENING_IN');
        expect(
            Array.from(host.querySelectorAll('button')).some((button) =>
                button.textContent?.includes('XTREAM.RESTART')
            )
        ).toBe(false);
        expect(
            Array.from(host.querySelectorAll('button')).some((button) =>
                button.textContent?.includes(
                    'PORTALS.MULTI_SOURCE.PLAY_FROM_SOURCE'
                )
            )
        ).toBe(false);
    });
});
