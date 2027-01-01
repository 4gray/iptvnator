import {
    Component,
    input,
    output,
    signal,
    ChangeDetectionStrategy,
} from '@angular/core';
import { LazySnackBar } from '@iptvnator/services/lazy-snack-bar';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { Router } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import {
    ContentHeroComponent,
    VIEW_IN_PORTAL_HANDOFF,
} from '@iptvnator/ui/components';
import {
    PORTAL_EXTERNAL_PLAYBACK,
    PORTAL_PLAYBACK_POSITIONS,
    PORTAL_PLAYER,
    UnifiedCollectionItem,
} from '@iptvnator/portal/shared/util';
import { StalkerCollectionMetadataService } from '@iptvnator/portal/stalker/data-access';
import { StalkerStore } from '@iptvnator/portal/stalker/data-access/store';
import {
    PlaybackPositionRuntimeBridgeService,
    PlaylistsService,
} from '@iptvnator/services';
import {
    PlaybackPositionData,
    Playlist,
    ResolvedPortalPlayback,
    VodDetailsItem,
    createStalkerVodItem,
} from '@iptvnator/shared/interfaces';
import { of, Subject } from 'rxjs';
import { stalkerFavoriteReference } from '@iptvnator/shared/interfaces/favorites-sync';
import { StalkerCollectionDetailComponent } from './stalker-collection-detail.component';
import { StalkerInlineDetailComponent } from './stalker-inline-detail/stalker-inline-detail.component';
import { createPlaybackSessionKey } from '@iptvnator/playback/util';

const SUCCESS_TOAST = expect.objectContaining({
    politeness: 'polite',
    panelClass: expect.arrayContaining(['app-notification--success']),
});

@Component({
    selector: 'app-content-hero',
    standalone: true,
    changeDetection: ChangeDetectionStrategy.Eager,
    template: '',
})
class StubContentHeroComponent {
    readonly isLoading = input(false);
}

@Component({
    selector: 'app-stalker-inline-detail',
    standalone: true,
    changeDetection: ChangeDetectionStrategy.Eager,
    template: '',
})
class StubStalkerInlineDetailComponent {
    readonly playbackSessionKey = input.required<string>();
    readonly categoryId = input<'vod' | 'series' | null>(null);
    readonly seriesItem = input<unknown>(null);
    readonly isSeries = input(false);
    readonly vodDetailsItem = input<VodDetailsItem | null>(null);
    readonly isFavorite = input(false);
    readonly playbackPosition = input<number | null>(null);
    readonly inlinePlayback = input<ResolvedPortalPlayback | null>(null);
    readonly externalPlayback = input<unknown>(null);
    readonly isWatched = input(false);
    readonly watchedToggleBusy = input(false);
    readonly watchedToggleReady = input(true);
    readonly playbackStartPending = input(false);
    readonly backClicked = output<void>();
    readonly playClicked = output<VodDetailsItem>();
    readonly resumeClicked = output<unknown>();
    readonly favoriteToggled = output<unknown>();
    readonly watchedToggled = output<{
        item: VodDetailsItem;
        watched: boolean;
    }>();
    readonly inlineTimeUpdated = output<unknown>();
    readonly inlinePlaybackClosed = output<void>();
    readonly streamUrlCopied = output<void>();
    readonly inlineExternalFallbackRequested = output<unknown>();
    readonly externalPlayRequested = output<{
        item: VodDetailsItem;
        player: 'mpv' | 'vlc';
        positionSeconds: number | null;
    }>();
    readonly resetProgressRequested = output<VodDetailsItem>();
}

describe('StalkerCollectionDetailComponent', () => {
    let fixture: ComponentFixture<StalkerCollectionDetailComponent>;
    let currentPlaylist: ReturnType<typeof signal<Playlist | undefined>>;
    let selectedContentType: ReturnType<
        typeof signal<'vod' | 'itv' | 'series'>
    >;
    let selectedCategoryId: ReturnType<typeof signal<string | null>>;
    let selectedItem: ReturnType<typeof signal<unknown>>;
    let stalkerStore: {
        currentPlaylist: typeof currentPlaylist;
        selectedContentType: typeof selectedContentType;
        selectedCategoryId: typeof selectedCategoryId;
        selectedItem: typeof selectedItem;
        setCurrentPlaylist: jest.Mock;
        setSelectedContentType: jest.Mock;
        setSelectedCategory: jest.Mock;
        setSelectedItem: jest.Mock;
        refreshEmbeddedSeriesSelection: jest.Mock;
        addToFavorites: jest.Mock;
        removeFromFavorites: jest.Mock;
        createLinkToPlayVod: jest.Mock;
        resolveVodPlayback: jest.Mock;
    };
    let portalPlayer: {
        isEmbeddedPlayer: jest.Mock;
        openResolvedPlayback: jest.Mock;
        openExternalPlayback: jest.Mock;
    };
    let playbackPositions: {
        savePlaybackPosition: jest.Mock;
        savePlaybackPositionOrThrow: jest.Mock;
        clearPlaybackPositionOrThrow: jest.Mock;
        getPlaybackPosition: jest.Mock;
        getSeriesPlaybackPositions: jest.Mock;
        getAllPlaybackPositions: jest.Mock;
        clearPlaybackPosition: jest.Mock;
    };
    let snackBar: { open: jest.Mock };
    let playbackUpdateHandler:
        ((data: PlaybackPositionData) => void) | undefined;
    let playlistsService: { getPlaylistById: jest.Mock };
    let routerNavigate: jest.Mock;

    const playlist = {
        _id: 'stalker-1',
        title: 'Stalker Portal',
        portalUrl: 'http://portal.example/portal.php',
        macAddress: '00:1A:79:00:00:01',
        favorites: [],
    } as unknown as Playlist;

    beforeEach(async () => {
        currentPlaylist = signal<Playlist | undefined>(undefined);
        selectedContentType = signal<'vod' | 'itv' | 'series'>('vod');
        selectedCategoryId = signal<string | null>(null);
        selectedItem = signal<unknown>(null);
        stalkerStore = {
            currentPlaylist,
            selectedContentType,
            selectedCategoryId,
            selectedItem,
            setCurrentPlaylist: jest.fn(async (value: Playlist | undefined) => {
                currentPlaylist.set(value);
            }),
            setSelectedContentType: jest.fn(
                (value: 'vod' | 'itv' | 'series') => {
                    selectedContentType.set(value);
                }
            ),
            setSelectedCategory: jest.fn((value: string | null) => {
                selectedCategoryId.set(value);
            }),
            setSelectedItem: jest.fn((value: unknown) => {
                selectedItem.set(value);
            }),
            refreshEmbeddedSeriesSelection: jest.fn(async () => false),
            addToFavorites: jest.fn(),
            removeFromFavorites: jest.fn(),
            createLinkToPlayVod: jest.fn(),
            resolveVodPlayback: jest.fn(),
        };
        portalPlayer = {
            isEmbeddedPlayer: jest.fn(() => true),
            openResolvedPlayback: jest.fn(),
            openExternalPlayback: jest.fn(),
        };
        playbackPositions = {
            savePlaybackPosition: jest.fn(),
            savePlaybackPositionOrThrow: jest.fn(async () => undefined),
            clearPlaybackPositionOrThrow: jest.fn(async () => undefined),
            getPlaybackPosition: jest.fn(async () => null),
            getSeriesPlaybackPositions: jest.fn(),
            getAllPlaybackPositions: jest.fn(),
            clearPlaybackPosition: jest.fn(),
        };
        snackBar = { open: jest.fn().mockResolvedValue(null) };
        playbackUpdateHandler = undefined;
        playlistsService = {
            getPlaylistById: jest.fn((playlistId: string) =>
                of({ ...playlist, _id: playlistId })
            ),
        };

        routerNavigate = jest.fn().mockResolvedValue(true);

        await TestBed.configureTestingModule({
            imports: [StalkerCollectionDetailComponent],
            providers: [
                {
                    provide: StalkerStore,
                    useValue: stalkerStore,
                },
                {
                    provide: Router,
                    useValue: {
                        navigate: routerNavigate,
                        url: '/workspace/global-favorites',
                    },
                },
                {
                    provide: PORTAL_PLAYER,
                    useValue: portalPlayer,
                },
                {
                    provide: PORTAL_PLAYBACK_POSITIONS,
                    useValue: playbackPositions,
                },
                {
                    provide: PORTAL_EXTERNAL_PLAYBACK,
                    useValue: {
                        activeSession: signal(null),
                        visibleSession: signal(null),
                        dismissActiveSession: jest.fn(),
                        closeSession: jest.fn(),
                    },
                },
                {
                    provide: LazySnackBar,
                    useValue: snackBar,
                },
                {
                    provide: TranslateService,
                    useValue: {
                        instant: (key: string) => key,
                        get: (key: string) => of(key),
                        stream: (key: string) => of(key),
                        onLangChange: new Subject(),
                        onTranslationChange: new Subject(),
                        onDefaultLangChange: new Subject(),
                    },
                },
                {
                    provide: PlaybackPositionRuntimeBridgeService,
                    useValue: {
                        onPlaybackPositionUpdate: jest.fn(
                            (handler: (data: PlaybackPositionData) => void) => {
                                // The page and its other-sources list each listen.
                                const earlier = playbackUpdateHandler;
                                playbackUpdateHandler = (data) => {
                                    earlier?.(data);
                                    handler(data);
                                };
                                return () => undefined;
                            }
                        ),
                    },
                },
                {
                    provide: PlaylistsService,
                    useValue: {
                        getPlaylistById: playlistsService.getPlaylistById,
                        getPortalFavorites: jest.fn(() => of([])),
                    },
                },
            ],
        })
            .overrideComponent(StalkerCollectionDetailComponent, {
                remove: {
                    imports: [
                        ContentHeroComponent,
                        StalkerInlineDetailComponent,
                    ],
                },
                add: {
                    imports: [
                        StubContentHeroComponent,
                        StubStalkerInlineDetailComponent,
                    ],
                },
            })
            .compileComponents();

        fixture = TestBed.createComponent(StalkerCollectionDetailComponent);
    });

    afterEach(() => {
        fixture?.destroy();
    });

    it('does not repoint the portal after a pending collection load outlives its view', async () => {
        const pending = new Subject<Playlist>();
        playlistsService.getPlaylistById.mockReturnValue(pending);
        fixture.componentRef.setInput('item', buildCollectionItem({}));
        fixture.detectChanges();
        TestBed.tick();
        expect(playlistsService.getPlaylistById).toHaveBeenCalled();

        fixture.destroy();
        const destination = { ...playlist, _id: 'destination' };
        await stalkerStore.setCurrentPlaylist(destination);
        stalkerStore.setSelectedItem({ id: 'destination-item' });
        pending.next(playlist);
        pending.complete();
        for (let i = 0; i < 10; i++) await Promise.resolve();

        expect(currentPlaylist()).toBe(destination);
        expect(selectedItem()).toEqual({ id: 'destination-item' });
    });

    it('opens legacy VOD is_series favorites through the lazy VOD-series flow', async () => {
        fixture.componentRef.setInput(
            'item',
            buildCollectionItem({
                contentType: 'series',
                categoryId: 'series',
                stalkerItem: {
                    id: '1507',
                    title: 'Flagged Series',
                    category_id: 'series',
                    cmd: '/media/file_1507.mpg',
                    is_series: '1',
                },
            })
        );

        await settleDetail(fixture);

        expect(stalkerStore.setSelectedContentType).toHaveBeenLastCalledWith(
            'vod'
        );
        expect(stalkerStore.setSelectedCategory).toHaveBeenLastCalledWith(
            'vod'
        );
        expect(stalkerStore.setSelectedItem).toHaveBeenLastCalledWith(
            expect.objectContaining({
                id: '1507',
                is_series: true,
            })
        );
        expect(fixture.componentInstance.inlineDetail()).toEqual(
            expect.objectContaining({
                categoryId: 'vod',
                isSeries: true,
                vodDetailsItem: null,
            })
        );
    });

    it('retains hydrated lazy-series state during metadata polls and resets on a source edit', async () => {
        const item = buildCollectionItem({
            uid: 'stalker::stalker-1::series:lazy:42',
            stalkerId: '42',
            contentType: 'series',
            stalkerItem: {
                id: '42',
                favoriteContentType: 'vod',
                is_series: '1',
                title: 'Synthetic lazy series',
            },
        });
        fixture.componentRef.setInput('item', item);
        await settleDetail(fixture);
        const hydrated = {
            ...(selectedItem() as object),
            series: [
                {
                    id: 'synthetic-season',
                    episodes: [{ id: 'synthetic-episode' }],
                },
            ],
        };
        selectedItem.set(hydrated);
        await settleDetail(fixture);
        const calls = stalkerStore.setCurrentPlaylist.mock.calls.length;
        fixture.componentRef.setInput('item', {
            ...item,
            name: 'Synthetic refreshed title',
        });
        await settleDetail(fixture);
        expect(stalkerStore.setCurrentPlaylist).toHaveBeenCalledTimes(calls);
        expect(selectedItem()).toBe(hydrated);
        playlistsService.getPlaylistById.mockReturnValue(
            of({ ...playlist, macAddress: '00:1A:79:00:00:02' })
        );
        fixture.componentRef.setInput('item', { ...item });
        await settleDetail(fixture);
        expect(stalkerStore.setCurrentPlaylist).toHaveBeenCalledTimes(
            calls + 1
        );
        expect(selectedItem()).not.toBe(hydrated);
    });

    it('fills open series metadata without resetting hydrated seasons or playback state', async () => {
        const metadata = TestBed.inject(StalkerCollectionMetadataService);
        const revision = signal(0);
        jest.spyOn(metadata, 'revision').mockImplementation(() => revision());
        jest.spyOn(metadata, 'item').mockImplementation((_source, item) => {
            expect(stalkerFavoriteReference(item)).toMatchObject({
                kind: 'series',
                mode: 'lazy',
                id: '42',
            });
            return revision()
                ? {
                      ...item,
                      cover: 'https://artwork.example/series.jpg',
                      info: {
                          ...(item as { info?: object }).info,
                          description: 'Synthetic provider synopsis',
                          movie_image: 'https://artwork.example/series.jpg',
                      },
                  }
                : item;
        });
        fixture.componentRef.setInput(
            'item',
            buildCollectionItem({
                contentType: 'series',
                stalkerId: '42',
                stalkerItem: {
                    id: '42',
                    favoriteContentType: 'vod',
                    is_series: true,
                    title: 'Synthetic sparse series',
                },
            })
        );
        await settleDetail(fixture);
        const seasons = [
            { id: 'synthetic-season', episodes: [{ id: 'synthetic-episode' }] },
        ];
        selectedItem.set({
            ...(selectedItem() as object),
            series: seasons,
            cmd: 'synthetic-active-command',
        });
        await settleDetail(fixture);
        const playlistCalls = stalkerStore.setCurrentPlaylist.mock.calls.length;
        revision.set(1);
        await settleDetail(fixture);
        expect(stalkerStore.setCurrentPlaylist).toHaveBeenCalledTimes(
            playlistCalls
        );
        expect(selectedItem()).toMatchObject({
            cmd: 'synthetic-active-command',
            info: { description: 'Synthetic provider synopsis' },
        });
        expect((selectedItem() as { series: unknown }).series).toBe(seasons);
        expect(playbackPositions.savePlaybackPosition).not.toHaveBeenCalled();
        expect(
            playbackPositions.savePlaybackPositionOrThrow
        ).not.toHaveBeenCalled();
    });

    it('keeps regular Stalker series favorites in regular series mode', async () => {
        fixture.componentRef.setInput(
            'item',
            buildCollectionItem({
                contentType: 'series',
                categoryId: 'series',
                stalkerItem: {
                    id: '30001',
                    series_id: '30001',
                    title: 'Regular Series',
                    category_id: 'series',
                },
            })
        );

        await settleDetail(fixture);

        expect(stalkerStore.setSelectedContentType).toHaveBeenLastCalledWith(
            'series'
        );
        expect(fixture.componentInstance.inlineDetail()).toEqual(
            expect.objectContaining({
                categoryId: 'series',
                isSeries: false,
                vodDetailsItem: null,
            })
        );
    });

    it('keeps embedded VOD series favorites in the embedded VOD-series path', async () => {
        fixture.componentRef.setInput(
            'item',
            buildCollectionItem({
                contentType: 'series',
                categoryId: 'series',
                stalkerItem: {
                    id: '20001',
                    title: 'Embedded Series',
                    category_id: 'series',
                    cmd: '/media/file_20001.mpg',
                    series: [1, 2],
                },
            })
        );

        await settleDetail(fixture);

        expect(stalkerStore.setSelectedContentType).toHaveBeenLastCalledWith(
            'vod'
        );
        expect(fixture.componentInstance.inlineDetail()).toEqual(
            expect.objectContaining({
                categoryId: 'vod',
                isSeries: false,
                vodDetailsItem: null,
            })
        );
        expect(
            fixture.componentInstance.inlineDetail().seriesItem?.series
        ).toEqual([1, 2]);
        // The snapshot renders immediately, but a background portal
        // re-fetch must be triggered so new episodes can appear.
        expect(stalkerStore.refreshEmbeddedSeriesSelection).toHaveBeenCalled();
    });

    it('shows newly released episodes when the background snapshot refresh patches the selection', async () => {
        fixture.componentRef.setInput(
            'item',
            buildCollectionItem({
                contentType: 'series',
                categoryId: 'series',
                stalkerItem: {
                    id: '20001',
                    title: 'Embedded Series',
                    category_id: 'series',
                    cmd: '/media/file_20001.mpg',
                    series: [1],
                },
            })
        );

        await settleDetail(fixture);
        expect(
            fixture.componentInstance.inlineDetail().seriesItem?.series
        ).toEqual([1]);

        // Simulate the store-side refresh completing with a fresh portal row.
        const current = selectedItem() as Record<string, unknown>;
        selectedItem.set({ ...current, series: [1, 2] });
        await settleDetail(fixture);

        expect(
            fixture.componentInstance.inlineDetail().seriesItem?.series
        ).toEqual([1, 2]);
    });

    it('plays regular VOD collection details inline for embedded players instead of using the legacy play wrapper', async () => {
        const sourceItem = createSourceItem();
        const playback: ResolvedPortalPlayback = {
            streamUrl: 'https://streams.example.test/movie.mp4',
            title: 'Collection Movie',
            thumbnail: 'movie.jpg',
        };
        stalkerStore.resolveVodPlayback.mockResolvedValue(playback);

        fixture.componentRef.setInput(
            'item',
            buildCollectionItem({
                contentType: 'movie',
                categoryId: 'vod',
                stalkerItem: sourceItem,
            })
        );

        await settleDetail(fixture);

        fixture.componentInstance.onVodPlay(
            createStalkerVodItem(sourceItem, playlist._id)
        );
        await settleDetail(fixture);

        expect(stalkerStore.resolveVodPlayback).toHaveBeenCalledWith(
            '/media/file_1701.mpg',
            'Collection Movie',
            'movie.jpg'
        );
        expect(stalkerStore.createLinkToPlayVod).not.toHaveBeenCalled();
        expect(portalPlayer.openResolvedPlayback).not.toHaveBeenCalled();
        expect(fixture.componentInstance.inlinePlayback()).toEqual(playback);
        const detail = fixture.debugElement.query(
            By.directive(StubStalkerInlineDetailComponent)
        ).componentInstance as StubStalkerInlineDetailComponent;
        expect(detail.playbackSessionKey()).toBe(
            createPlaybackSessionKey({
                kind: 'vod',
                sourceId: 'stalker-1',
                contentId: '1701',
            })
        );
    });

    it('ignores a pending payload after the collection detail owner changes and lets the new owner commit', async () => {
        const pendingA = deferred<ResolvedPortalPlayback>();
        const pendingB = deferred<ResolvedPortalPlayback>();
        stalkerStore.resolveVodPlayback.mockImplementation((cmd: string) =>
            cmd.includes('1701') ? pendingA.promise : pendingB.promise
        );
        const itemA = buildCollectionItem({
            stalkerId: '1701',
            stalkerItem: buildVodSource('1701', 'Movie A'),
        });
        const itemB = buildCollectionItem({
            stalkerId: '1702',
            stalkerItem: buildVodSource('1702', 'Movie B'),
        });

        fixture.componentRef.setInput('item', itemA);
        await settleDetail(fixture);
        fixture.componentInstance.onVodPlay(
            createStalkerVodItem(itemA.stalkerItem as never, itemA.playlistId)
        );
        await Promise.resolve();

        fixture.componentRef.setInput('item', itemB);
        await settleDetail(fixture);
        pendingA.resolve({
            streamUrl: 'https://streams.test/a.mp4',
            title: 'Movie A',
        });
        await settleDetail(fixture);

        expect(fixture.componentInstance.inlinePlayback()).toBeNull();
        expect(snackBar.open).not.toHaveBeenCalled();
        expect(fixture.componentInstance.playbackSessionKey()).toBe(
            createPlaybackSessionKey({
                kind: 'vod',
                sourceId: 'stalker-1',
                contentId: '1702',
            })
        );

        fixture.componentInstance.onVodPlay(
            createStalkerVodItem(itemB.stalkerItem as never, itemB.playlistId)
        );
        pendingB.resolve({
            streamUrl: 'https://streams.test/b.mp4',
            title: 'Movie B',
        });
        await settleDetail(fixture);

        expect(fixture.componentInstance.inlinePlayback()).toEqual({
            streamUrl: 'https://streams.test/b.mp4',
            title: 'Movie B',
        });
    });

    it('suppresses a pending error after the collection playlist owner changes', async () => {
        const pending = deferred<ResolvedPortalPlayback>();
        stalkerStore.resolveVodPlayback.mockReturnValue(pending.promise);
        const source = buildVodSource('1701', 'Movie A');
        const itemA = buildCollectionItem({
            playlistId: 'stalker-1',
            stalkerId: '1701',
            stalkerItem: source,
        });
        const itemB = buildCollectionItem({
            playlistId: 'stalker-2',
            stalkerId: '1701',
            stalkerItem: { ...source },
        });

        fixture.componentRef.setInput('item', itemA);
        await settleDetail(fixture);
        fixture.componentInstance.onVodPlay(
            createStalkerVodItem(itemA.stalkerItem as never, itemA.playlistId)
        );
        await Promise.resolve();

        fixture.componentRef.setInput('item', itemB);
        await settleDetail(fixture);
        pending.reject(new Error('stale A failure'));
        await settleDetail(fixture);

        expect(fixture.componentInstance.inlinePlayback()).toBeNull();
        expect(snackBar.open).not.toHaveBeenCalled();
        expect(fixture.componentInstance.playbackSessionKey()).toBe(
            createPlaybackSessionKey({
                kind: 'vod',
                sourceId: 'stalker-2',
                contentId: '1701',
            })
        );
    });

    it('keeps a pending request when the same canonical owner is refreshed with a new object', async () => {
        const pending = deferred<ResolvedPortalPlayback>();
        stalkerStore.resolveVodPlayback.mockReturnValue(pending.promise);
        const item = buildCollectionItem({
            stalkerId: '1701',
            stalkerItem: buildVodSource('1701', 'Movie A'),
        });

        fixture.componentRef.setInput('item', item);
        await settleDetail(fixture);
        fixture.componentInstance.onVodPlay(
            createStalkerVodItem(item.stalkerItem as never, item.playlistId)
        );
        await Promise.resolve();

        fixture.componentRef.setInput('item', {
            ...item,
            stalkerItem: { ...(item.stalkerItem as object) },
        });
        await settleDetail(fixture);
        pending.resolve({
            streamUrl: 'https://streams.test/a.mp4',
            title: 'Movie A',
        });
        await settleDetail(fixture);

        expect(fixture.componentInstance.inlinePlayback()).toEqual({
            streamUrl: 'https://streams.test/a.mp4',
            title: 'Movie A',
        });
        expect(snackBar.open).not.toHaveBeenCalled();
    });

    it('marks a collection movie watched under its owning playlist', async () => {
        const sourceItem = createSourceItem();
        fixture.componentRef.setInput(
            'item',
            buildCollectionItem({
                contentType: 'movie',
                categoryId: 'vod',
                stalkerItem: sourceItem,
            })
        );
        await settleDetail(fixture);
        await settleDetail(fixture);

        const detail = fixture.debugElement.query(
            By.directive(StubStalkerInlineDetailComponent)
        ).componentInstance as StubStalkerInlineDetailComponent;
        expect(detail.isWatched()).toBe(false);

        detail.watchedToggled.emit({
            item: createStalkerVodItem(sourceItem, playlist._id),
            watched: true,
        });
        await settleDetail(fixture);

        expect(
            playbackPositions.savePlaybackPositionOrThrow
        ).toHaveBeenCalledWith(
            'stalker-1',
            expect.objectContaining({
                contentXtreamId: 1701,
                contentType: 'vod',
            })
        );
        expect(detail.isWatched()).toBe(true);
        expect(snackBar.open).toHaveBeenCalledWith(
            'XTREAM.MOVIE_MARKED_WATCHED',
            undefined,
            SUCCESS_TOAST
        );
    });

    it('routes the menu launch and reset through the collection actions', async () => {
        const sourceItem = createSourceItem();
        fixture.componentRef.setInput(
            'item',
            buildCollectionItem({
                contentType: 'movie',
                categoryId: 'vod',
                stalkerItem: sourceItem,
            })
        );
        await settleDetail(fixture);
        await settleDetail(fixture);
        const detail = fixture.debugElement.query(
            By.directive(StubStalkerInlineDetailComponent)
        ).componentInstance as StubStalkerInlineDetailComponent;
        const item = createStalkerVodItem(sourceItem, playlist._id);

        stalkerStore.resolveVodPlayback.mockResolvedValue({
            streamUrl: 'http://cdn/1701.mp4',
            title: 'Movie',
        });
        detail.externalPlayRequested.emit({
            item,
            player: 'vlc',
            positionSeconds: null,
        });
        await settleDetail(fixture);
        expect(portalPlayer.openExternalPlayback).toHaveBeenCalledWith(
            expect.objectContaining({ streamUrl: 'http://cdn/1701.mp4' }),
            'vlc'
        );

        detail.resetProgressRequested.emit(item);
        await settleDetail(fixture);
        expect(
            playbackPositions.clearPlaybackPositionOrThrow
        ).toHaveBeenCalledWith('stalker-1', 1701, 'vod');
    });

    it('blocks the watched toggle while a collection Play is still resolving', async () => {
        const sourceItem = createSourceItem();
        let resolve!: (value: ResolvedPortalPlayback) => void;
        stalkerStore.resolveVodPlayback.mockReturnValueOnce(
            new Promise<ResolvedPortalPlayback>((resolvePromise) => {
                resolve = resolvePromise;
            })
        );
        fixture.componentRef.setInput(
            'item',
            buildCollectionItem({
                contentType: 'movie',
                categoryId: 'vod',
                stalkerItem: sourceItem,
            })
        );
        await settleDetail(fixture);
        await settleDetail(fixture);
        const detail = fixture.debugElement.query(
            By.directive(StubStalkerInlineDetailComponent)
        ).componentInstance as StubStalkerInlineDetailComponent;

        fixture.componentInstance.onVodPlay(
            createStalkerVodItem(sourceItem, playlist._id)
        );
        fixture.detectChanges();
        expect(detail.playbackStartPending()).toBe(true);

        detail.watchedToggled.emit({
            item: createStalkerVodItem(sourceItem, playlist._id),
            watched: true,
        });
        await settleDetail(fixture);
        expect(
            playbackPositions.savePlaybackPositionOrThrow
        ).not.toHaveBeenCalled();

        resolve({ streamUrl: 'https://streams.test/a.mp4', title: 'x' });
        await settleDetail(fixture);
        expect(detail.playbackStartPending()).toBe(false);
    });

    it('does not carry a pending collection start over to the next item', async () => {
        const sourceItem = createSourceItem();
        let resolve!: (value: ResolvedPortalPlayback) => void;
        stalkerStore.resolveVodPlayback.mockReturnValueOnce(
            new Promise<ResolvedPortalPlayback>((resolvePromise) => {
                resolve = resolvePromise;
            })
        );
        fixture.componentRef.setInput(
            'item',
            buildCollectionItem({
                contentType: 'movie',
                categoryId: 'vod',
                stalkerItem: sourceItem,
            })
        );
        await settleDetail(fixture);
        await settleDetail(fixture);
        fixture.componentInstance.onVodPlay(
            createStalkerVodItem(sourceItem, playlist._id)
        );
        fixture.detectChanges();
        expect(fixture.componentInstance.playback.playbackStartPending()).toBe(
            true
        );

        fixture.componentRef.setInput(
            'item',
            buildCollectionItem({
                uid: 'stalker::stalker-1::item-2',
                stalkerId: 'item-2',
                contentType: 'movie',
                categoryId: 'vod',
                stalkerItem: { ...sourceItem, id: '1702' },
            })
        );
        await settleDetail(fixture);
        expect(fixture.componentInstance.playback.playbackStartPending()).toBe(
            false
        );

        resolve({ streamUrl: 'https://streams.test/a.mp4', title: 'x' });
        await settleDetail(fixture);
        expect(fixture.componentInstance.playback.playbackStartPending()).toBe(
            false
        );
    });

    it('mirrors an external player position into the collection row', async () => {
        const sourceItem = createSourceItem();
        playbackPositions.getPlaybackPosition.mockResolvedValueOnce({
            playlistId: 'stalker-1',
            contentXtreamId: 1701,
            contentType: 'vod',
            positionSeconds: 5400,
            durationSeconds: 5400,
        });
        fixture.componentRef.setInput(
            'item',
            buildCollectionItem({
                contentType: 'movie',
                categoryId: 'vod',
                stalkerItem: sourceItem,
            })
        );
        await settleDetail(fixture);
        await settleDetail(fixture);
        const detail = fixture.debugElement.query(
            By.directive(StubStalkerInlineDetailComponent)
        ).componentInstance as StubStalkerInlineDetailComponent;
        expect(detail.isWatched()).toBe(true);

        // MPV replays the movie from the start; a foreign item's tick is ignored.
        playbackUpdateHandler?.({
            playlistId: 'stalker-1',
            contentXtreamId: 9999,
            contentType: 'vod',
            positionSeconds: 10,
            durationSeconds: 5400,
        });
        playbackUpdateHandler?.({
            playlistId: 'stalker-1',
            contentXtreamId: 1701,
            contentType: 'vod',
            positionSeconds: 1080,
            durationSeconds: 5400,
        });
        await settleDetail(fixture);

        expect(detail.isWatched()).toBe(false);
        expect(detail.playbackPosition()).toBe(1080);
        expect(detail.watchedToggleReady()).toBe(true);
    });

    it('blocks the collection toggle until the initial position read lands', async () => {
        let resolveRead!: (value: null) => void;
        playbackPositions.getPlaybackPosition.mockReturnValueOnce(
            new Promise<null>((resolve) => {
                resolveRead = resolve;
            })
        );
        const sourceItem = createSourceItem();
        fixture.componentRef.setInput(
            'item',
            buildCollectionItem({
                contentType: 'movie',
                categoryId: 'vod',
                stalkerItem: sourceItem,
            })
        );
        await settleDetail(fixture);
        await settleDetail(fixture);

        const detail = fixture.debugElement.query(
            By.directive(StubStalkerInlineDetailComponent)
        ).componentInstance as StubStalkerInlineDetailComponent;
        expect(detail.watchedToggleReady()).toBe(false);
        detail.watchedToggled.emit({
            item: createStalkerVodItem(sourceItem, playlist._id),
            watched: true,
        });
        await settleDetail(fixture);
        expect(
            playbackPositions.savePlaybackPositionOrThrow
        ).not.toHaveBeenCalled();

        resolveRead(null);
        await settleDetail(fixture);
        expect(detail.watchedToggleReady()).toBe(true);

        detail.watchedToggled.emit({
            item: createStalkerVodItem(sourceItem, playlist._id),
            watched: true,
        });
        await settleDetail(fixture);
        expect(
            playbackPositions.savePlaybackPositionOrThrow
        ).toHaveBeenCalledTimes(1);
        expect(detail.isWatched()).toBe(true);
    });

    it('does not load VOD playback position when the playlist id is missing', async () => {
        playlistsService.getPlaylistById.mockReturnValue(
            of({
                ...playlist,
                _id: '',
            })
        );

        fixture.componentRef.setInput(
            'item',
            buildCollectionItem({
                contentType: 'movie',
                categoryId: 'vod',
                stalkerItem: {
                    id: '1702',
                    title: 'Collection Movie Without Playlist',
                    category_id: 'vod',
                    cmd: '/media/file_1702.mpg',
                },
            })
        );

        await settleDetail(fixture);

        expect(playbackPositions.getPlaybackPosition).not.toHaveBeenCalled();
        expect(fixture.componentInstance.selectedVodPlaybackPosition()).toBe(
            null
        );
    });

    it('provides itself as the view-in-portal handoff on its element injector', () => {
        fixture.componentRef.setInput(
            'item',
            buildCollectionItem({
                contentType: 'series',
                categoryId: '44',
                stalkerId: 'series-9',
                name: 'Series Nine',
            })
        );
        fixture.detectChanges();

        expect(fixture.debugElement.injector.get(VIEW_IN_PORTAL_HANDOFF)).toBe(
            fixture.componentInstance
        );
        expect(fixture.componentInstance.viewInPortalAvailable()).toBe(true);
        expect(fixture.componentInstance.viewInPortalPlaylistName()).toBe(
            'Stalker Portal'
        );
    });

    it('navigates to the portal category with openStalkerItem and return state', () => {
        fixture.componentRef.setInput(
            'item',
            buildCollectionItem({
                contentType: 'series',
                categoryId: '44',
                stalkerId: 'series-9',
                name: 'Series Nine',
            })
        );
        fixture.detectChanges();

        fixture.componentInstance.openInPortal();

        expect(routerNavigate).toHaveBeenCalledWith(
            ['/workspace', 'stalker', 'stalker-1', 'series', '44'],
            {
                state: {
                    openStalkerItem: expect.objectContaining({
                        id: 'series-9',
                        category_id: '44',
                        title: 'Series Nine',
                    }),
                    stalkerReturnTo: '/workspace/global-favorites',
                    // The portal detail's back affordance steps back through
                    // history so the collection keeps its tab and open detail.
                    // Bound to the handed-off item so a later title on the
                    // same history entry does not inherit it.
                    stalkerReturnByHistory: 'series-9',
                },
            }
        );
    });
});

function buildCollectionItem(
    overrides: Partial<UnifiedCollectionItem>
): UnifiedCollectionItem {
    return {
        uid: 'stalker::stalker-1::item-1',
        name: 'Item',
        contentType: 'movie',
        sourceType: 'stalker',
        playlistId: 'stalker-1',
        playlistName: 'Stalker Portal',
        stalkerId: 'item-1',
        ...overrides,
    };
}

function buildVodSource(id: string, title: string) {
    return {
        id,
        title,
        category_id: 'vod',
        cmd: `/media/file_${id}.mpg`,
        info: { name: title },
    };
}

/** Regular (non-series) Stalker VOD item as the collection grid hands it over. */
function createSourceItem() {
    return {
        id: '1701',
        title: 'Collection Movie',
        category_id: 'vod',
        cmd: '/media/file_1701.mpg',
        info: {
            name: 'Collection Movie',
            movie_image: 'movie.jpg',
            description: '',
            actors: '',
            director: '',
            releasedate: '',
            genre: '',
            rating_imdb: '',
            rating_kinopoisk: '',
        },
    };
}

function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((resolvePromise, rejectPromise) => {
        resolve = resolvePromise;
        reject = rejectPromise;
    });
    return { promise, resolve, reject };
}

async function settleDetail(
    fixture: ComponentFixture<StalkerCollectionDetailComponent>
): Promise<void> {
    fixture.detectChanges();
    await fixture.whenStable();
    await Promise.resolve();
    fixture.detectChanges();
}
