import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    convertToParamMap,
    NavigationCancel,
    NavigationEnd,
    NavigationStart,
    Router,
} from '@angular/router';
import { EMPTY, Observable, Subject, of } from 'rxjs';
import { PlaylistContextFacade } from '@iptvnator/playlist/shared/util';
import { StalkerStore } from '@iptvnator/portal/stalker/data-access/store';
import { PlaylistsService } from '@iptvnator/services';
import { SourceSyncService } from '@iptvnator/services/source-sync';
import { PlaylistMeta } from '@iptvnator/shared/interfaces';
import { StalkerWorkspaceRouteSession } from './stalker-workspace-route-session.service';

const PLAYLIST_ID = 'stalker-1';
const ACTIVE_PLAYLIST: PlaylistMeta = {
    _id: PLAYLIST_ID,
    filename: 'stalker.m3u',
    macAddress: '00:1A:79:12:34:56',
    portalUrl: 'http://localhost/stalker_portal/server/load.php',
    title: 'Test Stalker',
} as PlaylistMeta;

const OTHER_PLAYLIST_ID = 'stalker-2';
const OTHER_PLAYLIST: PlaylistMeta = {
    ...ACTIVE_PLAYLIST,
    _id: OTHER_PLAYLIST_ID,
    title: 'Other Stalker',
} as PlaylistMeta;

const FULL_STALKER_PLAYLIST: PlaylistMeta = {
    ...ACTIVE_PLAYLIST,
    isFullStalkerPortal: true,
    stalkerSerialNumber: 'CUSTOMSN123',
    stalkerDeviceId1: 'DEVICE-ID-1',
    stalkerDeviceId2: 'DEVICE-ID-2',
    stalkerSignature1: 'SIGNATURE-1',
    stalkerSignature2: 'SIGNATURE-2',
} as PlaylistMeta;

async function flushEffects(): Promise<void> {
    // The route session serializes its syncs on a promise queue, so settling
    // one arrival costs several microtask hops rather than a fixed two.
    for (let i = 0; i < 20; i += 1) {
        await Promise.resolve();
    }
}

function getStalkerSectionFromUrl(url: string): string | null {
    const match = url.match(/^\/workspace\/stalker\/[^/]+\/([^/?]+)(?:\/|$)/);

    return match?.[1] ?? null;
}

describe('StalkerWorkspaceRouteSession', () => {
    const routerEvents = new Subject<
        NavigationStart | NavigationEnd | NavigationCancel
    >();
    const activePlaylist = signal<PlaylistMeta | null>(ACTIVE_PLAYLIST);
    const currentPlaylist = signal<PlaylistMeta | undefined>(undefined);
    const selectedContentType = signal<'vod' | 'itv' | 'series' | 'radio'>(
        'vod'
    );

    const playlistContext = {
        activePlaylist,
        syncFromUrl: jest.fn(),
    };

    const stalkerStore = {
        currentPlaylist,
        setCategoryVisibility: jest.fn(),
        selectedCategoryId: signal<string | null>(null),
        selectedItem: signal<{ id: string } | null>(null),
        resetCategories: jest.fn(),
        reloadCategories: jest.fn(),
        setSelectedCategory: jest.fn(),
        clearSelectedItem: jest.fn(),
        setCurrentPlaylist: jest.fn(
            async (playlist: PlaylistMeta | undefined) => {
                currentPlaylist.set(playlist);
            }
        ),
        setSelectedContentType: jest.fn(
            (type: 'vod' | 'itv' | 'series' | 'radio') => {
                selectedContentType.set(type);
            }
        ),
        setSearchPhrase: jest.fn(),
    };

    const playlistsService = {
        getPlaylistById: jest.fn(() => of(ACTIVE_PLAYLIST)),
    };

    const router = {
        url: `/workspace/stalker/${PLAYLIST_ID}/vod`,
        events: routerEvents.asObservable(),
        navigate: jest.fn(),
        routerState: {
            snapshot: {
                root: { paramMap: convertToParamMap({ categoryId: '8' }) },
            },
        },
    };
    const sourceChanges = new Subject<void>();

    beforeEach(async () => {
        router.url = `/workspace/stalker/${PLAYLIST_ID}/vod`;
        activePlaylist.set(ACTIVE_PLAYLIST);
        currentPlaylist.set(undefined);
        stalkerStore.selectedCategoryId.set(null);
        stalkerStore.selectedItem.set(null);
        router.navigate.mockClear();
        selectedContentType.set('vod');

        playlistContext.syncFromUrl.mockImplementation((url: string) => ({
            inWorkspace: true,
            provider: 'stalker',
            playlistId: PLAYLIST_ID,
            section: getStalkerSectionFromUrl(url) as
                | 'favorites'
                | 'itv'
                | 'radio'
                | 'recent'
                | 'search'
                | 'series'
                | 'vod'
                | null,
        }));

        stalkerStore.resetCategories.mockClear();
        stalkerStore.reloadCategories.mockClear();
        stalkerStore.setSelectedCategory.mockClear();
        stalkerStore.clearSelectedItem.mockClear();
        stalkerStore.setCurrentPlaylist.mockClear();
        stalkerStore.setSelectedContentType.mockClear();
        stalkerStore.setSearchPhrase.mockClear();
        playlistsService.getPlaylistById.mockClear();
        // mockClear keeps a return value a previous case installed, so restore
        // the default here: a leaked pending observable hangs the next sync.
        playlistsService.getPlaylistById.mockReturnValue(of(ACTIVE_PLAYLIST));

        await TestBed.configureTestingModule({
            providers: [
                StalkerWorkspaceRouteSession,
                {
                    provide: SourceSyncService,
                    useValue: { changes: sourceChanges },
                },
                {
                    provide: PlaylistContextFacade,
                    useValue: playlistContext,
                },
                {
                    provide: PlaylistsService,
                    useValue: playlistsService,
                },
                {
                    provide: Router,
                    useValue: router,
                },
                {
                    provide: StalkerStore,
                    useValue: stalkerStore,
                },
            ],
        });
    });

    it.each(['vod', 'series', 'itv', 'radio'] as const)(
        'returns to All when the browsed %s genre becomes hidden, preserving the playing item',
        async (section) => {
            router.url = `/workspace/stalker/${PLAYLIST_ID}/${section}`;
            TestBed.inject(StalkerWorkspaceRouteSession);
            await flushEffects();
            stalkerStore.clearSelectedItem.mockClear();
            stalkerStore.selectedCategoryId.set('8');
            stalkerStore.selectedItem.set({ id: 'playing' });
            const hidden = { [section]: ['8'] };
            activePlaylist.set({
                ...ACTIVE_PLAYLIST,
                hiddenStalkerCategories: hidden,
            });
            TestBed.flushEffects();
            expect(stalkerStore.setCategoryVisibility).toHaveBeenCalledWith(
                PLAYLIST_ID,
                hidden
            );
            expect(stalkerStore.setSelectedCategory).toHaveBeenLastCalledWith(
                '*'
            );
            expect(stalkerStore.clearSelectedItem).not.toHaveBeenCalled();
            expect(router.navigate).not.toHaveBeenCalled();
            stalkerStore.selectedItem.set(null);
            TestBed.flushEffects();
            if (section === 'itv' || section === 'radio') {
                expect(router.navigate).not.toHaveBeenCalled();
            } else {
                expect(router.navigate).toHaveBeenCalledWith(
                    ['/workspace', 'stalker', PLAYLIST_ID, section],
                    expect.objectContaining({ replaceUrl: true })
                );
            }
        }
    );

    it('restarts an open Stalker session when a shared connection changes without navigation', async () => {
        const session = TestBed.inject(StalkerWorkspaceRouteSession);
        await flushEffects();
        const changed = {
            ...ACTIVE_PLAYLIST,
            password: 'changed-password',
            stalkerDeviceId1: 'new-device',
        };
        playlistsService.getPlaylistById.mockReturnValue(of(changed));
        stalkerStore.setCurrentPlaylist.mockClear();
        stalkerStore.reloadCategories.mockClear();
        sourceChanges.next();
        await flushEffects();
        expect(stalkerStore.setCurrentPlaylist).toHaveBeenCalledWith(changed);
        expect(currentPlaylist()).toEqual(changed);
        expect(stalkerStore.reloadCategories).toHaveBeenCalledTimes(1);
        expect(session.isReady()).toBe(true);
    });

    it('keeps the open session and catalog when a shared source is only renamed', async () => {
        TestBed.inject(StalkerWorkspaceRouteSession);
        await flushEffects();
        playlistsService.getPlaylistById.mockReturnValue(
            of({ ...ACTIVE_PLAYLIST, title: 'Renamed' })
        );
        stalkerStore.setCurrentPlaylist.mockClear();
        stalkerStore.resetCategories.mockClear();
        sourceChanges.next();
        await flushEffects();
        expect(currentPlaylist()?.title).toBe('Renamed');
        expect(stalkerStore.resetCategories).not.toHaveBeenCalled();
        expect(stalkerStore.reloadCategories).not.toHaveBeenCalled();
    });

    it('keeps the itv route selection after playlist bootstrap', async () => {
        router.url = `/workspace/stalker/${PLAYLIST_ID}/itv`;

        TestBed.inject(StalkerWorkspaceRouteSession);
        await flushEffects();

        expect(stalkerStore.resetCategories).toHaveBeenCalled();
        expect(stalkerStore.setCurrentPlaylist).toHaveBeenCalledWith(
            ACTIVE_PLAYLIST
        );
        expect(stalkerStore.setSelectedContentType).toHaveBeenCalledWith('itv');
        expect(selectedContentType()).toBe('itv');
        expect(
            stalkerStore.setSelectedContentType.mock.invocationCallOrder[0]
        ).toBeGreaterThan(
            stalkerStore.setCurrentPlaylist.mock.invocationCallOrder[0]
        );
    });

    // A switch must not ask the portal being left for categories: the new
    // owner's params make the resource load on their own.
    it('does not reload categories when the store switches portals', async () => {
        currentPlaylist.set(OTHER_PLAYLIST);

        TestBed.inject(StalkerWorkspaceRouteSession);
        await flushEffects();

        expect(stalkerStore.resetCategories).toHaveBeenCalled();
        expect(currentPlaylist()?._id).toBe(PLAYLIST_ID);
        expect(stalkerStore.reloadCategories).not.toHaveBeenCalled();
    });

    // A handoff installed the destination in the store first: the reset
    // keeps the owner, so only an explicit reload brings the categories back.
    it('reloads the cleared categories once a held destination is installed', async () => {
        currentPlaylist.set(ACTIVE_PLAYLIST);

        TestBed.inject(StalkerWorkspaceRouteSession);
        await flushEffects();

        expect(stalkerStore.reloadCategories).toHaveBeenCalledTimes(1);
        expect(
            stalkerStore.reloadCategories.mock.invocationCallOrder[0]
        ).toBeGreaterThan(
            stalkerStore.setCurrentPlaylist.mock.invocationCallOrder[0]
        );
    });

    it('does not reload categories when the route is torn down', async () => {
        TestBed.inject(StalkerWorkspaceRouteSession);
        await flushEffects();
        stalkerStore.reloadCategories.mockClear();

        TestBed.resetTestingModule();

        expect(stalkerStore.resetCategories).toHaveBeenCalled();
        expect(stalkerStore.reloadCategories).not.toHaveBeenCalled();
    });

    it('reconciles a revisited route when collection detail changed the shared store', async () => {
        const session = TestBed.inject(StalkerWorkspaceRouteSession);
        await flushEffects();
        currentPlaylist.set(OTHER_PLAYLIST);
        routerEvents.next(new NavigationEnd(1, router.url, router.url));
        await flushEffects();
        expect(currentPlaylist()?._id).toBe(PLAYLIST_ID);
        expect(session.isReady()).toBe(true);
    });

    it('withholds readiness during navigation and restores it after cancellation', async () => {
        const session = TestBed.inject(StalkerWorkspaceRouteSession);
        await flushEffects();
        expect(session.isReady()).toBe(true);
        routerEvents.next(
            new NavigationStart(1, '/workspace/stalker/stalker-2/vod')
        );
        expect(session.isReady()).toBe(false);
        routerEvents.next(
            new NavigationCancel(
                1,
                '/workspace/stalker/stalker-2/vod',
                'cancelled'
            )
        );
        await flushEffects();
        expect(session.isReady()).toBe(true);
        expect(currentPlaylist()?._id).toBe(PLAYLIST_ID);
    });

    it('does not install a pending playlist after navigation leaves Stalker', async () => {
        const pending = new Subject<PlaylistMeta>();
        playlistsService.getPlaylistById.mockReturnValue(pending);
        const session = TestBed.inject(StalkerWorkspaceRouteSession);
        await flushEffects();
        router.url = '/workspace/global-recent';
        playlistContext.syncFromUrl.mockReturnValue({
            provider: null,
            playlistId: null,
            section: null,
        });
        routerEvents.next(new NavigationEnd(1, router.url, router.url));
        currentPlaylist.set(OTHER_PLAYLIST);
        pending.next(FULL_STALKER_PLAYLIST);
        pending.complete();
        await flushEffects();
        expect(currentPlaylist()).toBe(OTHER_PLAYLIST);
        expect(session.isReady()).toBe(false);
    });

    it('keeps the radio route selection after playlist bootstrap', async () => {
        router.url = `/workspace/stalker/${PLAYLIST_ID}/radio`;

        TestBed.inject(StalkerWorkspaceRouteSession);
        await flushEffects();

        expect(stalkerStore.setSelectedContentType).toHaveBeenCalledWith(
            'radio'
        );
        expect(selectedContentType()).toBe('radio');
        expect(stalkerStore.setSelectedCategory).toHaveBeenCalledWith(null);
        expect(stalkerStore.clearSelectedItem).toHaveBeenCalled();
        expect(stalkerStore.setSearchPhrase).toHaveBeenCalledWith('');
    });

    it('loads the full Stalker playlist when the active route meta lacks auth fields', async () => {
        activePlaylist.set(ACTIVE_PLAYLIST);
        playlistsService.getPlaylistById.mockReturnValue(
            of(FULL_STALKER_PLAYLIST)
        );

        TestBed.inject(StalkerWorkspaceRouteSession);
        await flushEffects();

        expect(playlistsService.getPlaylistById).toHaveBeenCalledWith(
            PLAYLIST_ID
        );
        expect(stalkerStore.setCurrentPlaylist).toHaveBeenCalledWith(
            FULL_STALKER_PLAYLIST
        );
    });

    it('falls back to the active playlist when the full playlist lookup completes empty', async () => {
        activePlaylist.set(ACTIVE_PLAYLIST);
        playlistsService.getPlaylistById.mockReturnValue(EMPTY);

        TestBed.inject(StalkerWorkspaceRouteSession);
        await flushEffects();

        expect(playlistsService.getPlaylistById).toHaveBeenCalledWith(
            PLAYLIST_ID
        );
        expect(stalkerStore.setCurrentPlaylist).toHaveBeenCalledWith(
            ACTIVE_PLAYLIST
        );
    });

    it('uses active Stalker playlist metadata directly when the portal mode is explicit', async () => {
        activePlaylist.set(FULL_STALKER_PLAYLIST);

        TestBed.inject(StalkerWorkspaceRouteSession);
        await flushEffects();

        expect(playlistsService.getPlaylistById).not.toHaveBeenCalled();
        expect(stalkerStore.setCurrentPlaylist).toHaveBeenCalledWith(
            FULL_STALKER_PLAYLIST
        );
    });
    it('stays unready until an overlapping sync has installed the portal row', async () => {
        // The constructor starts one sync; a NavigationEnd starts a second
        // while the first is still awaiting the playlist. The second must not
        // skip the bootstrap and report ready against the previous row.
        let releasePlaylist: (playlist: PlaylistMeta) => void = () => undefined;
        playlistsService.getPlaylistById.mockReturnValue(
            new Observable<PlaylistMeta>((subscriber) => {
                releasePlaylist = (playlist) => {
                    subscriber.next(playlist);
                    subscriber.complete();
                };
            })
        );

        const session = TestBed.inject(StalkerWorkspaceRouteSession);
        await flushEffects();

        expect(stalkerStore.setCurrentPlaylist).not.toHaveBeenCalled();

        routerEvents.next(
            new NavigationEnd(1, router.url, router.url) as NavigationEnd
        );
        await flushEffects();

        expect(session.isReady()).toBe(false);

        releasePlaylist(FULL_STALKER_PLAYLIST);
        await flushEffects();
        await flushEffects();

        expect(stalkerStore.setCurrentPlaylist).toHaveBeenCalledTimes(1);
        expect(stalkerStore.setCurrentPlaylist).toHaveBeenCalledWith(
            FULL_STALKER_PLAYLIST
        );
        expect(session.isReady()).toBe(true);
    });

    it('does not let a superseded sync publish readiness', async () => {
        const session = TestBed.inject(StalkerWorkspaceRouteSession);
        await flushEffects();

        expect(session.isReady()).toBe(true);

        let releaseSecond: (playlist: PlaylistMeta) => void = () => undefined;
        playlistsService.getPlaylistById.mockReturnValue(
            new Observable<PlaylistMeta>((subscriber) => {
                releaseSecond = (playlist) => {
                    subscriber.next(playlist);
                    subscriber.complete();
                };
            })
        );

        // Arrive at a DIFFERENT portal, then immediately at a third: the
        // first arrival must not flip readiness back on behind the newest one.
        activePlaylist.set(null);
        router.url = `/workspace/stalker/${OTHER_PLAYLIST_ID}/itv`;
        playlistContext.syncFromUrl.mockImplementation((url: string) => ({
            inWorkspace: true,
            provider: 'stalker',
            playlistId: OTHER_PLAYLIST_ID,
            section: getStalkerSectionFromUrl(url) as 'itv',
        }));

        routerEvents.next(
            new NavigationEnd(2, router.url, router.url) as NavigationEnd
        );
        await flushEffects();
        routerEvents.next(
            new NavigationEnd(3, router.url, router.url) as NavigationEnd
        );
        await flushEffects();

        expect(session.isReady()).toBe(false);

        releaseSecond(OTHER_PLAYLIST);
        await flushEffects();
        await flushEffects();

        expect(session.isReady()).toBe(true);
        expect(stalkerStore.setCurrentPlaylist).toHaveBeenCalledWith(
            OTHER_PLAYLIST
        );
    });
});
