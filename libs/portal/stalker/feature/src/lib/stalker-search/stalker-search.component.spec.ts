import { setActivePersonalScope } from '@iptvnator/services/profiles';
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
import { ActivatedRoute, convertToParamMap, Router } from '@angular/router';
import { MatSnackBar } from '@angular/material/snack-bar';
import { TranslateService } from '@ngx-translate/core';
import { BehaviorSubject, of } from 'rxjs';
import { PlaylistContextFacade } from '@iptvnator/playlist/shared/util';
import {
    PORTAL_EXTERNAL_PLAYBACK,
    PORTAL_PLAYBACK_POSITIONS,
    PORTAL_PLAYER,
    STALKER_SIMILAR_ORIGIN,
} from '@iptvnator/portal/shared/util';
import {
    StalkerPortalRepairService,
    StalkerSessionService,
} from '@iptvnator/portal/stalker/data-access';
import { StalkerStore } from '@iptvnator/portal/stalker/data-access/store';
import { createPlaybackSessionKey } from '@iptvnator/playback/util';
import {
    DataService,
    ParentalLockService,
    PlaylistsService,
} from '@iptvnator/services';
import {
    ALL_CATEGORIES_WITHHELD,
    CONNECTIVITY_GUARD_RESET,
} from '@iptvnator/shared/interfaces';
import type { ResolvedPortalPlayback } from '@iptvnator/shared/interfaces';
import { StalkerVodSources } from '../stalker-vod-sources/stalker-vod-sources.service';
import { StalkerSearchComponent } from './stalker-search.component';

function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((resolvePromise, rejectPromise) => {
        resolve = resolvePromise;
        reject = rejectPromise;
    });
    return { promise, reject, resolve };
}

@Component({
    selector: 'app-stalker-inline-detail',
    standalone: true,
    changeDetection: ChangeDetectionStrategy.Eager,
    template: '',
})
class StubStalkerInlineDetailComponent {
    readonly playbackSessionKey = input.required<string>();
    readonly similarSearchReturn = input<unknown>(null);
    readonly inlinePlayback = input<unknown>(null);
    readonly inlinePlaybackClosed = output<void>();
}

async function flushMicrotasks(): Promise<void> {
    for (let index = 0; index < 4; index += 1) {
        await Promise.resolve();
    }
}

describe('StalkerSearchComponent playback session key', () => {
    let fixture: ComponentFixture<StalkerSearchComponent>;
    const playlist = signal({
        _id: 'playlist|one',
        title: 'Search portal',
        portalUrl: 'https://stalker.example',
        macAddress: '00:1A:79:12:34:56',
    });
    const selectedItem = signal<unknown>(null);
    const resolveVodPlayback = jest.fn();
    const snackBar = { open: jest.fn() };

    beforeEach(async () => {
        playlist.set({
            _id: 'playlist|one',
            title: 'Search portal',
            portalUrl: 'https://stalker.example',
            macAddress: '00:1A:79:12:34:56',
        });
        selectedItem.set(null);
        resolveVodPlayback.mockReset();
        snackBar.open.mockReset();
        await TestBed.configureTestingModule({
            imports: [StalkerSearchComponent],
            providers: [
                {
                    provide: ActivatedRoute,
                    useValue: {
                        queryParamMap: of(convertToParamMap({})),
                        snapshot: {
                            data: {},
                            queryParamMap: convertToParamMap({}),
                            routeConfig: { path: 'search' },
                        },
                    },
                },
                { provide: Location, useValue: { back: jest.fn() } },
                { provide: DataService, useValue: {} },
                {
                    provide: PlaylistContextFacade,
                    useValue: { activePlaylist: playlist },
                },
                {
                    provide: PlaylistsService,
                    useValue: { getPortalFavorites: () => of([]) },
                },
                {
                    provide: StalkerStore,
                    useValue: {
                        selectedItem,
                        setSelectedContentType: jest.fn(),
                        setSelectedItem: jest.fn((item) =>
                            selectedItem.set(item)
                        ),
                        addToFavorites: jest.fn(),
                        removeFromFavorites: jest.fn(),
                        resolveVodPlayback,
                    },
                },
                { provide: StalkerSessionService, useValue: {} },
                { provide: StalkerPortalRepairService, useValue: {} },
                {
                    provide: PORTAL_EXTERNAL_PLAYBACK,
                    useValue: { activeSession: signal(null) },
                },
                {
                    provide: PORTAL_PLAYBACK_POSITIONS,
                    useValue: {
                        getPlaybackPosition: jest.fn().mockResolvedValue(null),
                        savePlaybackPosition: jest.fn(),
                    },
                },
                {
                    provide: PORTAL_PLAYER,
                    useValue: {
                        isEmbeddedPlayer: () => true,
                        openResolvedPlayback: jest.fn(),
                        openExternalPlayback: jest.fn(),
                    },
                },
                { provide: MatSnackBar, useValue: snackBar },
                {
                    provide: TranslateService,
                    useValue: { instant: (key: string) => key },
                },
            ],
        })
            .overrideComponent(StalkerSearchComponent, {
                set: {
                    imports: [StubStalkerInlineDetailComponent],
                    template: `
                        @if (showingDetails) {
                            <app-stalker-inline-detail
                                [playbackSessionKey]="playbackSessionKey()"
                                [inlinePlayback]="inlinePlayback()"
                                (inlinePlaybackClosed)="closeInlinePlayer()"
                            />
                        }
                    `,
                },
            })
            .compileComponents();
        fixture = TestBed.createComponent(StalkerSearchComponent);
    });

    afterEach(() => {
        fixture?.destroy();
        setActivePersonalScope('shared');
    });

    it('clears and reloads a mounted Search Resume position when profiles switch', async () => {
        const positions = TestBed.inject(PORTAL_PLAYBACK_POSITIONS);
        const incoming = deferred<
            import('@iptvnator/shared/interfaces').PlaybackPositionData | null
        >();
        jest.mocked(positions.getPlaybackPosition)
            .mockResolvedValueOnce({
                playlistId: 'playlist|one',
                contentXtreamId: 42,
                contentType: 'vod',
                positionSeconds: 120,
                durationSeconds: 300,
            })
            .mockReturnValueOnce(incoming.promise);
        const favorites = jest.spyOn(
            TestBed.inject(PlaylistsService),
            'getPortalFavorites'
        );
        fixture.detectChanges();
        await fixture.whenStable();
        favorites.mockClear();
        const component = fixture.componentInstance;
        component.selectedFilterType.set('vod');
        component.selectItem({
            id: '42',
            name: 'Synthetic movie',
            cmd: '/media/file_42.mpg',
        });
        await flushMicrotasks();
        expect(component.selectedVodPosition()?.positionSeconds).toBe(120);
        component.inlinePlayback.set({
            streamUrl: 'https://media.example.test/movie',
            title: 'Synthetic movie',
        });
        component.isSelectedVodFavorite.set(true);
        setActivePersonalScope('profile:11111111-1111-4111-8111-111111111111');
        window.dispatchEvent(new Event('iptvnator-profile-switched'));
        expect(component.selectedVodPosition()).toBeNull();
        expect(component.inlinePlayback()).toBeNull();
        expect(component.isSelectedVodFavorite()).toBe(false);
        incoming.resolve({
            playlistId: 'playlist|one',
            contentXtreamId: 42,
            contentType: 'vod',
            positionSeconds: 60,
            durationSeconds: 300,
        });
        fixture.detectChanges();
        await fixture.whenStable();
        expect(favorites).toHaveBeenCalled();
        expect(component.selectedVodPosition()?.positionSeconds).toBe(60);
    });

    it('owns the original item identity and threads it unchanged through payload replacement', () => {
        const first = {
            id: 'movie|one',
            cmd: 'ffrt4://movie/one',
            name: 'Movie One',
            info: { name: 'Movie One' },
        };
        fixture.componentInstance.selectItem(first);
        fixture.detectChanges();
        const expected = createPlaybackSessionKey({
            kind: 'vod',
            sourceId: 'playlist|one',
            contentId: 'movie|one',
        });
        const detail = fixture.debugElement.query(
            By.directive(StubStalkerInlineDetailComponent)
        ).componentInstance as StubStalkerInlineDetailComponent;
        expect(fixture.componentInstance.playbackSessionKey()).toBe(expected);
        expect(detail.playbackSessionKey()).toBe(expected);

        fixture.componentInstance.inlinePlayback.set({
            streamUrl: 'https://alternative.example/replaced.mkv',
            title: 'Alternative movie',
            contentInfo: {
                playlistId: 'alternative-playlist',
                contentXtreamId: 999,
                contentType: 'vod',
            },
        });
        expect(fixture.componentInstance.playbackSessionKey()).toBe(expected);

        fixture.componentInstance.selectItem({
            ...first,
            id: 'movie|two',
        });
        expect(fixture.componentInstance.playbackSessionKey()).not.toBe(
            expected
        );
        const itemChangedKey = fixture.componentInstance.playbackSessionKey();
        playlist.set({ ...playlist(), _id: 'playlist|two' });
        expect(fixture.componentInstance.playbackSessionKey()).not.toBe(
            itemChangedKey
        );
    });

    it('clears committed playback when the route playlist owner changes for the same provider id', async () => {
        const item = {
            id: 'movie|one',
            cmd: 'ffrt4://movie/one',
            name: 'Movie One',
            info: { name: 'Movie One' },
        };
        resolveVodPlayback.mockResolvedValue({
            streamUrl: 'https://a.example/movie.mpg',
        });
        fixture.componentInstance.selectItem(item);
        fixture.componentInstance.onVodPlay(
            fixture.componentInstance.vodDetailsItem()!
        );
        await fixture.whenStable();
        expect(fixture.componentInstance.inlinePlayback()).not.toBeNull();

        playlist.set({ ...playlist(), _id: 'playlist|two' });
        fixture.detectChanges();
        await fixture.whenStable();

        expect(fixture.componentInstance.inlinePlayback()).toBeNull();
        expect(fixture.componentInstance.playbackSessionKey()).toBe(
            createPlaybackSessionKey({
                kind: 'vod',
                sourceId: 'playlist|two',
                contentId: 'movie|one',
            })
        );
    });

    it('suppresses a pending old-playlist error for the same provider id', async () => {
        const pending = deferred<ResolvedPortalPlayback>();
        resolveVodPlayback.mockReturnValue(pending.promise);
        fixture.componentInstance.selectItem({
            id: 'movie|one',
            cmd: 'ffrt4://movie/one',
            name: 'Movie One',
            info: { name: 'Movie One' },
        });
        fixture.componentInstance.onVodPlay(
            fixture.componentInstance.vodDetailsItem()!
        );
        await Promise.resolve();

        playlist.set({ ...playlist(), _id: 'playlist|two' });
        fixture.detectChanges();
        pending.reject(new Error('stale playlist failure'));
        await fixture.whenStable();

        expect(fixture.componentInstance.inlinePlayback()).toBeNull();
        expect(snackBar.open).not.toHaveBeenCalled();
    });

    it('preserves committed playback when the same canonical owner object refreshes', async () => {
        const item = {
            id: 'movie|one',
            cmd: 'ffrt4://movie/one',
            name: 'Movie One',
            info: { name: 'Movie One' },
        };
        const playback = { streamUrl: 'https://a.example/movie.mpg' };
        resolveVodPlayback.mockResolvedValue(playback);
        fixture.componentInstance.selectItem(item);
        fixture.componentInstance.onVodPlay(
            fixture.componentInstance.vodDetailsItem()!
        );
        await fixture.whenStable();

        selectedItem.set({ ...item, screenshot_uri: 'refreshed.jpg' });
        fixture.detectChanges();
        await fixture.whenStable();

        expect(fixture.componentInstance.inlinePlayback()).toBe(playback);
    });
});

describe('StalkerSearchComponent result paging', () => {
    let component: StalkerSearchComponent;
    const queryParamMap = new BehaviorSubject(convertToParamMap({}));
    const navigation = signal<{
        id: number;
        trigger: 'imperative' | 'popstate';
    } | null>(null);
    let dataService: { sendIpcEvent: jest.Mock };
    let parentalLock: {
        active: jest.Mock<boolean, []>;
        version: ReturnType<typeof signal<number>>;
        lockedStalkerIds: jest.Mock<string[], [string, string]>;
        isStalkerCategoryLocked: jest.Mock;
    };
    let stalkerStoreMock: {
        selectedItem: ReturnType<typeof signal<unknown>>;
        setSelectedContentType: jest.Mock;
        setSelectedItem: jest.Mock;
        addToFavorites: jest.Mock;
        removeFromFavorites: jest.Mock;
        resolveVodPlayback: jest.Mock;
    };

    async function flush(): Promise<void> {
        TestBed.flushEffects();
        await Promise.resolve();
        await Promise.resolve();
        TestBed.flushEffects();
        await Promise.resolve();
    }

    async function waitFor(predicate: () => boolean, attempts = 40) {
        for (let index = 0; index < attempts; index += 1) {
            if (predicate()) {
                return;
            }
            await flush();
        }
        throw new Error('Timed out waiting for the search resource');
    }
    const activePlaylist = signal({
        _id: 'playlist|one',
        title: 'Search portal',
        portalUrl: 'http://demo.example/stalker_portal/server/load.php',
        macAddress: '00:1A:79:00:00:01',
        isFullStalkerPortal: false,
    });

    function searchItems(prefix: string, count: number) {
        return Array.from({ length: count }, (_, index) => ({
            id: `${prefix}-${index + 1}`,
            name: `${prefix} ${index + 1}`,
        }));
    }

    beforeEach(() => {
        queryParamMap.next(convertToParamMap({}));
        navigation.set(null);
        dataService = {
            sendIpcEvent: jest.fn().mockResolvedValue({ js: { data: [] } }),
        };
        parentalLock = {
            active: jest.fn(() => false),
            version: signal(0),
            lockedStalkerIds: jest.fn(
                (_playlistId: string, _type: string): string[] => []
            ),
            isStalkerCategoryLocked: jest.fn(() => false),
        };
        stalkerStoreMock = {
            selectedItem: signal(null),
            setSelectedContentType: jest.fn(),
            setSelectedItem: jest.fn(),
            addToFavorites: jest.fn(),
            removeFromFavorites: jest.fn(),
            resolveVodPlayback: jest.fn(),
        };
        activePlaylist.set({
            _id: 'playlist|one',
            title: 'Search portal',
            portalUrl: 'http://demo.example/stalker_portal/server/load.php',
            macAddress: '00:1A:79:00:00:01',
            isFullStalkerPortal: false,
        });
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: ActivatedRoute,
                    useValue: {
                        queryParamMap,
                        snapshot: {
                            data: {},
                            queryParamMap: convertToParamMap({}),
                            routeConfig: { path: 'search' },
                        },
                    },
                },
                { provide: Location, useValue: { back: jest.fn() } },
                {
                    provide: Router,
                    useValue: { lastSuccessfulNavigation: navigation },
                },
                { provide: DataService, useValue: dataService },
                {
                    provide: PlaylistContextFacade,
                    useValue: { activePlaylist },
                },
                {
                    provide: PlaylistsService,
                    useValue: { getPortalFavorites: () => of([]) },
                },
                { provide: StalkerStore, useValue: stalkerStoreMock },
                { provide: ParentalLockService, useValue: parentalLock },
                {
                    provide: StalkerSessionService,
                    useValue: { ensureToken: async () => ({ token: '' }) },
                },
                {
                    provide: StalkerPortalRepairService,
                    useValue: {
                        applyOverride: (playlist: unknown) => playlist,
                        shouldAttemptRepair: () => false,
                    },
                },
                {
                    provide: PORTAL_EXTERNAL_PLAYBACK,
                    useValue: { activeSession: signal(null) },
                },
                {
                    provide: PORTAL_PLAYBACK_POSITIONS,
                    useValue: {
                        getPlaybackPosition: jest.fn().mockResolvedValue(null),
                        savePlaybackPosition: jest.fn(),
                    },
                },
                {
                    provide: PORTAL_PLAYER,
                    useValue: {
                        isEmbeddedPlayer: () => true,
                        openResolvedPlayback: jest.fn(),
                        openExternalPlayback: jest.fn(),
                    },
                },
                {
                    provide: StalkerVodSources,
                    useValue: { bind: jest.fn(), track: () => true },
                },
                { provide: MatSnackBar, useValue: { open: jest.fn() } },
                {
                    provide: TranslateService,
                    useValue: { instant: (key: string) => key },
                },
            ],
        });
        component = TestBed.runInInjectionContext(
            () => new StalkerSearchComponent()
        );
    });

    it.each([false, true])(
        'restores the search and checks the original category on Back (relocked: %s)',
        async (relocked) => {
            const query = 'Fixture crossing';
            const second = { id: 'fixture-2', name: query, category_id: 9 };
            dataService.sendIpcEvent.mockImplementation(
                async (_event, { params }) => ({
                    js: {
                        data:
                            params.search === query
                                ? [
                                      params.p === 1
                                          ? {
                                                id: 'fixture-1',
                                                name: 'First page',
                                            }
                                          : second,
                                  ]
                                : [],
                        total_items: params.search === query ? 2 : 0,
                    },
                })
            );
            navigation.set({ id: 21, trigger: 'imperative' });
            queryParamMap.next(convertToParamMap({ q: query }));
            await waitFor(() => component.searchResults().length === 1);
            component.loadMoreSearchResults();
            await waitFor(() => component.searchResults().length === 2);
            component.selectItem(second);
            const item = component.itemDetails();
            const search = component.similarSearchReturn();
            component.onVodBack();
            queryParamMap.next(convertToParamMap({}));
            await waitFor(() => component.searchResults().length === 0);

            if (relocked) {
                parentalLock.version.set(1);
                parentalLock.active.mockReturnValue(true);
                parentalLock.lockedStalkerIds.mockReturnValue(['9']);
                parentalLock.isStalkerCategoryLocked.mockReturnValue(true);
            }
            const previousHistory = window.history.state;
            window.history.replaceState(
                {
                    [STALKER_SIMILAR_ORIGIN]: {
                        playlistId: activePlaylist()._id,
                        catalog: 'vod',
                        item,
                        search: { ...search, scrollTop: 420 },
                    },
                },
                ''
            );
            try {
                dataService.sendIpcEvent.mockClear();
                queryParamMap.next(convertToParamMap({ q: query }));
                navigation.set({ id: 23, trigger: 'popstate' });
                await flush();
                expect(
                    window.history.state[STALKER_SIMILAR_ORIGIN]
                ).toBeUndefined();
                expect(
                    parentalLock.isStalkerCategoryLocked
                ).toHaveBeenCalledWith(activePlaylist()._id, 'vod', '9');
                if (relocked) {
                    await waitFor(() => component.searchResults().length === 1);
                    expect(component.itemDetails()).toBeNull();
                } else {
                    expect(component.itemDetails()?.id).toBe(second.id);
                    expect(
                        component.searchResults().map((entry) => entry.id)
                    ).toEqual(['fixture-1', second.id]);
                    expect(dataService.sendIpcEvent).not.toHaveBeenCalled();
                }
            } finally {
                window.history.replaceState(previousHistory, '');
            }
        }
    );

    it('rebuilds search after a visibility edit and advances through a hidden first page', async () => {
        const row = { id: 'film', category_id: '09', name: 'Fixture film' };
        const other = { id: 'other', category_id: '5', name: 'Other fixture' };
        dataService.sendIpcEvent.mockImplementation(
            async (_event, { params }) => ({
                js: { data: [params.p === 1 ? row : other], total_items: 2 },
            })
        );
        queryParamMap.next(convertToParamMap({ q: 'fixture' }));
        await waitFor(() => component.searchResults()[0]?.id === row.id);
        activePlaylist.update((playlist) => ({
            ...playlist,
            hiddenStalkerCategories: { vod: ['09'] },
        }));
        await waitFor(() => component.searchResults()[0]?.id === other.id);
        expect(component.searchResults()).toHaveLength(1);
        expect(component.searchHasMore()).toBe(false);
        expect(parentalLock.lockedStalkerIds).not.toHaveBeenCalled();
    });

    it('starts a prefilled two-character search in the series catalog', async () => {
        queryParamMap.next(convertToParamMap({ q: 'up', kind: 'series' }));
        await waitFor(() => dataService.sendIpcEvent.mock.calls.length > 0);

        expect(component.filters().series).toBe(true);
        expect(dataService.sendIpcEvent.mock.calls).toEqual([
            [
                expect.any(String),
                expect.objectContaining({
                    params: expect.objectContaining({
                        type: 'series',
                        search: 'up',
                    }),
                }),
            ],
        ]);
    });

    it('keeps the manual catalog until the search route moves to another portal', async () => {
        queryParamMap.next(
            convertToParamMap({ q: 'Fixture comet', kind: 'series' })
        );
        await waitFor(() => dataService.sendIpcEvent.mock.calls.length === 1);

        component.updateFilter('vod', true);
        await waitFor(() => dataService.sendIpcEvent.mock.calls.length === 2);
        expect(component.filters().vod).toBe(true);

        activePlaylist.update((playlist) => ({
            ...playlist,
            title: 'Renamed fixture portal',
        }));
        expect(component.filters().vod).toBe(true);

        activePlaylist.update((playlist) => ({
            ...playlist,
            _id: 'playlist|two',
        }));
        queryParamMap.next(
            convertToParamMap({ q: 'Fixture orbit', kind: 'series' })
        );
        await waitFor(() =>
            dataService.sendIpcEvent.mock.calls.some(
                ([, { params }]) => params.search === 'Fixture orbit'
            )
        );

        expect(component.filters().series).toBe(true);
        expect(
            dataService.sendIpcEvent.mock.lastCall?.[1].params
        ).toMatchObject({
            search: 'Fixture orbit',
            type: 'series',
        });
    });

    it('accumulates deduplicated pages and derives hasMore from the total', () => {
        const pageOne = [
            ...searchItems('page1', 3),
            { id: 'shared', name: 'Shared item' },
        ];
        component.paging.applySearchPageSuccess(1, pageOne, 7);
        expect(component.searchResults()).toHaveLength(4);
        expect(component.searchHasMore()).toBe(true);

        // The portal shifted `shared` between pages — it must not duplicate.
        component.paging.applySearchPageSuccess(
            2,
            [...searchItems('page2', 2), { id: 'shared', name: 'Shared item' }],
            7
        );
        expect(component.searchResults()).toHaveLength(6);
        expect(component.searchHasMore()).toBe(true);

        component.paging.applySearchPageSuccess(3, searchItems('page3', 1), 7);
        expect(component.searchResults()).toHaveLength(7);
        expect(component.searchHasMore()).toBe(false);
    });

    it('advances past a page made only of parental-locked rows, but not past a repeated one', async () => {
        component.paging.applySearchPageSuccess(1, searchItems('page1', 3), 10);
        const pageBefore = component.paging.searchPage();

        // Locked rows the list had not seen: schedule the next page.
        component.paging.advancePastWithheldPage(pageBefore, 0, 2, () => true);
        await flushMicrotasks();
        expect(component.paging.searchPage()).toBe(pageBefore + 1);

        // A page with visible rows, or one adding no new withheld ids, or a
        // request that is no longer current: stay put.
        component.paging.advancePastWithheldPage(
            pageBefore + 1,
            1,
            2,
            () => true
        );
        component.paging.advancePastWithheldPage(
            pageBefore + 1,
            0,
            0,
            () => true
        );
        component.paging.advancePastWithheldPage(
            pageBefore + 1,
            0,
            2,
            () => false
        );
        await flushMicrotasks();
        expect(component.paging.searchPage()).toBe(pageBefore + 1);
    });

    it('drops withheld rows on screen at relock time, page 1 included', () => {
        component.paging.applySearchPageSuccess(
            1,
            [
                { id: 'news-1', name: 'News', category_id: '5' },
                { id: 'adult-1', name: 'Adult', category_id: '9' },
            ],
            2
        );
        expect(component.searchResults()).toHaveLength(2);

        component.paging.applyVisibilityToResults(new Set(['9']), 'vod');

        expect(component.searchResults().map((item) => item.id)).toEqual([
            'news-1',
        ]);
    });

    it.each(['9', 9])(
        'closes an open detail in category %p on relock',
        (categoryId) => {
            component.selectItem({
                id: 'adult-9',
                name: 'A',
                category_id: categoryId,
            });
            expect(component.itemDetails()).not.toBeNull();

            // Another genre locked: the detail stays.
            component.closeWithheldDetail(new Set(['5']));
            expect(component.itemDetails()).not.toBeNull();

            component.closeWithheldDetail(new Set(['9']));
            expect(component.itemDetails()).toBeNull();
            expect(component.vodDetailsItem()).toBeNull();
            expect(stalkerStoreMock.setSelectedItem).toHaveBeenLastCalledWith(
                null
            );
        }
    );

    it('closes a genre-less detail on relock only in fail-closed mode', () => {
        component.selectItem({ id: 'no-genre', name: 'N' });
        expect(component.itemDetails()).not.toBeNull();

        component.closeWithheldDetail(new Set(['9']));
        expect(component.itemDetails()).not.toBeNull();

        component.closeWithheldDetail(ALL_CATEGORIES_WITHHELD);
        expect(component.itemDetails()).toBeNull();
    });

    it('keeps paging past a page whose rows were all withheld by the parental lock', () => {
        component.paging.applySearchPageSuccess(1, searchItems('page1', 3), 10);
        expect(component.searchHasMore()).toBe(true);

        // The portal sent rows, every one of them locked: no visible growth,
        // but not the end of the results either.
        component.paging.applySearchPageSuccess(2, [], 10, true);
        expect(component.searchResults()).toHaveLength(3);
        expect(component.searchHasMore()).toBe(true);

        // An actually empty page still ends it.
        component.paging.applySearchPageSuccess(3, [], 10, false);
        expect(component.searchHasMore()).toBe(false);
    });

    it('stops paging when a total-backed append makes no progress', () => {
        component.paging.applySearchPageSuccess(1, searchItems('page1', 3), 10);
        expect(component.searchHasMore()).toBe(true);

        // The portal repeats page 1 under a larger claimed total — dedupe
        // yields no growth, which must still end the paging loop.
        component.paging.applySearchPageSuccess(2, searchItems('page1', 3), 10);
        expect(component.searchResults()).toHaveLength(3);
        expect(component.searchHasMore()).toBe(false);
    });

    it('stops paging without a total once pages stop making progress', () => {
        component.paging.applySearchPageSuccess(
            1,
            searchItems('page1', 3),
            undefined
        );
        expect(component.searchHasMore()).toBe(true);

        // The portal ignores paging and repeats the same page — dedupe
        // yields no growth, which must terminate the loop.
        component.paging.applySearchPageSuccess(
            2,
            searchItems('page1', 3),
            undefined
        );
        expect(component.searchHasMore()).toBe(false);
    });

    it('keeps accumulated pages on a failed append and retries the SAME page', async () => {
        component.paging.applySearchPageSuccess(1, searchItems('page1', 3), 6);
        expect(component.searchHasMore()).toBe(true);

        component.paging.applySearchPageFailure(2);
        // The failed append kept page 1 on screen and flagged the error.
        expect(component.searchResults()).toHaveLength(3);
        expect(component.searchAppendError()).toBe(true);
        expect(component.searchHasMore()).toBe(true);

        // The real resource never settles in this template-less harness —
        // substitute a deterministic stand-in for the guard checks.
        const reload = jest.fn(() => true);
        Object.defineProperty(component.paging, 'searchResultsResource', {
            configurable: true,
            value: { isLoading: () => false, reload },
        });

        // The next near-end must RETRY page 2 (page stays put, the error is
        // consumed) instead of advancing to page 3 and skipping results.
        const pageBefore = component.paging.searchPage();
        component.loadMoreSearchResults();
        expect(component.paging.searchPage()).toBe(pageBefore);
        // Cleared synchronously, so a second near-end cannot re-enter the retry
        // while the connectivity-guard reset is still in flight.
        expect(component.searchAppendError()).toBe(false);

        // The reload itself waits for that reset: a tripped guard would
        // otherwise fast-fail this retry without contacting the portal.
        expect(reload).not.toHaveBeenCalled();
        await flushMicrotasks();
        expect(reload).toHaveBeenCalledTimes(1);
        expect(dataService.sendIpcEvent).toHaveBeenCalledWith(
            CONNECTIVITY_GUARD_RESET,
            { url: activePlaylist().portalUrl }
        );

        // With the error cleared, the following near-end advances normally.
        component.loadMoreSearchResults();
        expect(component.paging.searchPage()).toBe(pageBefore + 1);
        expect(reload).toHaveBeenCalledTimes(1);
    });

    it("clears the previous query's results when a fresh search fails", () => {
        component.paging.applySearchPageSuccess(1, searchItems('matrix', 3), 3);
        expect(component.searchResults()).toHaveLength(3);

        component.paging.applySearchPageFailure(1);

        expect(component.searchResults()).toHaveLength(0);
        expect(component.searchHasMore()).toBe(false);
        expect(component.searchAppendError()).toBe(false);
        expect(component.paging.searchError()).toBe(true);
        component.paging.applySearchPageSuccess(1, [], 0);
        expect(component.paging.searchError()).toBe(false);
    });

    it('retries a failed first page after resetting connectivity without losing the query or filter', async () => {
        component.searchTerm.set('matrix');
        component.selectedFilterType.set('series');
        component.paging.applySearchPageFailure(1);
        const reload = jest.fn(() => true);
        Object.defineProperty(component.paging, 'searchResultsResource', {
            configurable: true,
            value: { isLoading: () => false, reload },
        });

        await component.paging.retrySearchPage();

        expect(component.searchTerm()).toBe('matrix');
        expect(component.selectedFilterType()).toBe('series');
        expect(component.paging.searchPage()).toBe(1);
        expect(component.paging.searchError()).toBe(false);
        expect(reload).toHaveBeenCalledTimes(1);
        expect(dataService.sendIpcEvent).toHaveBeenCalledWith(
            CONNECTIVITY_GUARD_RESET,
            { url: activePlaylist().portalUrl }
        );
    });

    it('restores the results scroll after an inline detail round trip', () => {
        // Regression: the layout destroys the results container while an
        // inline detail is open and recreates it at offset zero.
        const rafCallbacks: FrameRequestCallback[] = [];
        jest.spyOn(window, 'requestAnimationFrame').mockImplementation(
            (callback: FrameRequestCallback) => {
                rafCallbacks.push(callback);
                return rafCallbacks.length;
            }
        );
        try {
            const layout = {
                getResultsScrollTop: jest.fn(() => 860),
                restoreResultsScrollTop: jest.fn(),
            };
            Object.defineProperty(component, 'searchLayout', {
                configurable: true,
                value: () => layout,
            });

            component.selectItem({ id: '42', name: 'Deep result' });
            expect(layout.getResultsScrollTop).toHaveBeenCalledTimes(1);

            component.onVodBack();
            while (rafCallbacks.length) {
                const callback = rafCallbacks.shift();
                callback?.(0);
            }
            expect(layout.restoreResultsScrollTop).toHaveBeenCalledWith(860);

            // The captured offset is one-shot.
            component.onVodBack();
            while (rafCallbacks.length) {
                const callback = rafCallbacks.shift();
                callback?.(0);
            }
            expect(layout.restoreResultsScrollTop).toHaveBeenCalledTimes(1);
        } finally {
            jest.restoreAllMocks();
        }
    });

    it('empties the accumulator and paging flags for unsearchable portals', () => {
        // The loader calls this on every no-portal early return (deleted or
        // malformed playlist on a reused route, short term) so the previous
        // portal's cards cannot keep rendering under the new context.
        component.paging.applySearchPageSuccess(
            1,
            searchItems('portalA', 3),
            6
        );
        component.paging.applySearchPageFailure(2);
        expect(component.searchResults()).toHaveLength(3);

        component.paging.resetSearchAccumulator();

        expect(component.searchResults()).toHaveLength(0);
        expect(component.searchHasMore()).toBe(false);
        expect(component.searchAppendError()).toBe(false);
    });

    it('resets paging when the active playlist changes on a reused route', () => {
        // Regression: /stalker/A/search -> /stalker/B/search reuses the
        // component; a surviving page number would append portal B's later
        // page onto portal A's results and skip B's first page.
        Object.defineProperty(component.paging, 'searchResultsResource', {
            configurable: true,
            value: { isLoading: () => false, reload: jest.fn(() => true) },
        });
        component.paging.applySearchPageSuccess(
            1,
            searchItems('portalA', 3),
            6
        );
        component.loadMoreSearchResults();
        expect(component.paging.searchPage()).toBe(2);

        activePlaylist.set({
            _id: 'playlist|two',
            title: 'Other portal',
            portalUrl: 'http://other.example/stalker_portal/server/load.php',
            macAddress: '00:1A:79:00:00:02',
            isFullStalkerPortal: false,
        });

        expect(component.paging.searchPage()).toBe(1);
        expect(component.searchScrollResetKey()).toContain('playlist|two');
    });
});
