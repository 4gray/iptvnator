import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import {
    provideRouter,
    Router,
    withComponentInputBinding,
} from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { Store } from '@ngrx/store';
import {
    selectAllPlaylistsMeta,
    selectPlaylistsLoadingFlag,
} from '@iptvnator/m3u-state';
import { PlaylistContextFacade } from '@iptvnator/playlist/shared/util';
import {
    UnifiedFavoritesDataService,
    UnifiedRecentDataService,
    WorkspaceBackNavigationService,
} from '@iptvnator/portal/shared/data-access';
import { UnifiedCollectionPageComponent } from '@iptvnator/portal/shared/ui';
import {
    PORTAL_PLAYBACK_POSITIONS,
    type UnifiedCollectionItem,
    WorkspaceViewCommandService,
} from '@iptvnator/portal/shared/util';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import { DialogService } from '@iptvnator/ui/components';
import { DashboardSeriesEpisodesService } from '@iptvnator/workspace/dashboard/data-access';
import { WORKSPACE_SHELL_ACTIONS } from '@iptvnator/workspace/shell/util';
import { TranslateModule } from '@ngx-translate/core';
import { GlobalCollectionRouteComponent } from './global-collection-route.component';

const activeSource = { _id: 'active-source', title: 'Active source' };
const otherSource = {
    _id: 'other-source',
    title: 'Synthetic source',
    serverUrl: 'https://example.test',
};

describe('Global watched history route', () => {
    const registerCommand = jest.fn(() => jest.fn());
    const openConfirmDialog = jest.fn();
    const getRecentItems = jest.fn<
        Promise<UnifiedCollectionItem[]>,
        unknown[]
    >();
    const getPlaybackPositions = jest.fn();

    beforeEach(() => {
        jest.clearAllMocks();
        getRecentItems.mockResolvedValue([]);
        getPlaybackPositions.mockResolvedValue([]);
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [
                provideRouter(
                    [
                        {
                            path: 'workspace/global-recent',
                            component: GlobalCollectionRouteComponent,
                            data: { mode: 'recent', defaultScope: 'all' },
                        },
                        {
                            path: 'workspace/global-favorites',
                            component: GlobalCollectionRouteComponent,
                            data: { mode: 'favorites', defaultScope: 'all' },
                        },
                    ],
                    withComponentInputBinding()
                ),
                {
                    provide: Store,
                    useValue: {
                        selectSignal: (selector: unknown) =>
                            selector === selectAllPlaylistsMeta
                                ? signal([activeSource, otherSource])
                                : signal(
                                      selector === selectPlaylistsLoadingFlag
                                  ),
                    },
                },
                {
                    provide: PlaylistContextFacade,
                    useValue: {
                        activePlaylist: signal(activeSource),
                        getProviderForPlaylist: (playlist: { _id: string }) =>
                            playlist._id === otherSource._id
                                ? 'xtreams'
                                : 'playlists',
                    },
                },
                { provide: WORKSPACE_SHELL_ACTIONS, useValue: {} },
                {
                    provide: PORTAL_PLAYBACK_POSITIONS,
                    useValue: { getAllPlaybackPositions: getPlaybackPositions },
                },
                { provide: DashboardSeriesEpisodesService, useValue: {} },
                { provide: RuntimeCapabilitiesService, useValue: {} },
                {
                    provide: UnifiedFavoritesDataService,
                    useValue: { getFavorites: async () => [] },
                },
                {
                    provide: UnifiedRecentDataService,
                    useValue: { getRecentItems },
                },
                {
                    provide: WorkspaceViewCommandService,
                    useValue: { registerCommand },
                },
                { provide: DialogService, useValue: { openConfirmDialog } },
            ],
        });
        window.history.replaceState({}, document.title);
    });

    it('defaults a direct recent visit to all playlists and respects explicit scope', async () => {
        const harness = await RouterTestingHarness.create();
        await harness.navigateByUrl('/workspace/global-recent');
        expect(getRecentItems).toHaveBeenLastCalledWith(
            'all',
            'active-source',
            'm3u'
        );

        await harness.navigateByUrl('/workspace/global-recent?scope=playlist');
        expect(getRecentItems).toHaveBeenLastCalledWith(
            'playlist',
            'active-source',
            'm3u'
        );
    });

    it('keeps favorites playlist-scoped even with the watched query present', async () => {
        const harness = await RouterTestingHarness.create();
        const route = await harness.navigateByUrl(
            '/workspace/global-favorites?view=watched',
            GlobalCollectionRouteComponent
        );
        expect(route.effectiveDefaultScope()).toBe('playlist');
        route.selectWatchedTab(false);
        expect(TestBed.inject(Router).url).toBe(
            '/workspace/global-favorites?view=watched'
        );
        expect(
            harness.routeNativeElement?.querySelector(
                '[data-testid="workspace-recent-watched-full"]'
            )
        ).toBeNull();
    });

    it('selects Watched in the existing tabs, preserves source scope and returns to Movies', async () => {
        getRecentItems.mockResolvedValue([
            {
                uid: 'movie',
                name: 'Fixture movie',
                sourceType: 'xtream',
                contentType: 'movie',
                playlistId: otherSource._id,
                playlistName: 'Fixture source',
                xtreamId: 1,
            },
        ]);
        getPlaybackPositions.mockResolvedValue([
            {
                contentXtreamId: 1,
                contentType: 'vod',
                positionSeconds: 100,
                durationSeconds: 100,
            },
        ]);
        const harness = await RouterTestingHarness.create(
            '/workspace/global-recent?scope=playlist&playlistId=other-source'
        );
        for (let turn = 0; turn < 10; turn++) {
            TestBed.tick();
            await Promise.resolve();
        }
        harness.detectChanges();
        const root = () => harness.routeNativeElement as HTMLElement;
        expect(
            root().querySelector(
                '[data-testid="workspace-recent-watched-rail"]'
            )
        ).toBeNull();
        // Only the Movies grid's watch marks read positions; the Watched
        // history waits for its tab.
        expect(getPlaybackPositions).toHaveBeenCalledTimes(1);
        expect(
            root().querySelector('app-unified-grid-tab .progress-capsule')
        ).not.toBeNull();
        (
            root().querySelector(
                '.content-toggle mat-button-toggle[value="watched"] button'
            ) as HTMLButtonElement
        ).click();
        await harness.fixture.whenStable();
        for (let turn = 0; turn < 10; turn++) {
            TestBed.tick();
            await Promise.resolve();
        }
        harness.detectChanges();
        expect(TestBed.inject(Router).url).toContain('view=watched');
        expect(TestBed.inject(Router).url).toContain('playlistId=other-source');
        expect(
            root()
                .querySelector('.content-toggle [value="watched"] button')
                ?.getAttribute('aria-checked')
        ).toBe('true');
        expect(
            root().querySelector(
                '[data-testid="workspace-recent-watched-full"]'
            )?.textContent
        ).toContain('Fixture movie');
        expect(root().querySelector('app-unified-live-tab')).toBeNull();
        (
            root().querySelector(
                '.content-toggle mat-button-toggle[value="movie"] button'
            ) as HTMLButtonElement
        ).click();
        for (let turn = 0; turn < 10; turn++) {
            TestBed.tick();
            await Promise.resolve();
        }
        harness.detectChanges();
        expect(TestBed.inject(Router).url).not.toContain('view=watched');
        expect(
            root().querySelector('app-unified-grid-tab')?.textContent
        ).toContain('Fixture movie');
    });

    it.each(['movie', 'series'] as const)(
        'saves the regular recent %s grid position before opening detail',
        async (contentType) => {
            const item: UnifiedCollectionItem = {
                uid: `xtream::other-source::${contentType}:77`,
                name: 'Scroll fixture',
                contentType,
                sourceType: 'xtream',
                playlistId: otherSource._id,
                playlistName: 'Fixture source',
                xtreamId: 77,
            };
            getRecentItems.mockResolvedValue([item]);
            const harness = await RouterTestingHarness.create(
                '/workspace/global-recent'
            );
            for (let turn = 0; turn < 10; turn++) {
                TestBed.tick();
                await Promise.resolve();
            }
            harness.detectChanges();
            const scroller =
                harness.routeNativeElement?.querySelector<HTMLElement>(
                    '[data-collection-scroll="grid"]'
                );
            expect(scroller).toBeTruthy();
            if (!scroller) throw new Error('Expected the regular history grid');
            scroller.scrollTop = 428;
            const page = harness.routeDebugElement?.query(
                By.directive(UnifiedCollectionPageComponent)
            )?.componentInstance as UnifiedCollectionPageComponent;
            page.onGridItemSelected(item);
            expect(
                window.history.state.collectionScroll.positions.grid
            ).toEqual([0, 428]);
        }
    );

    it('pins the requested playlist in the full view and does not offer Clear', async () => {
        getRecentItems.mockResolvedValue([
            {
                uid: 'xtream::other-source::movie:42',
                name: 'Synthetic movie',
                sourceType: 'xtream',
                contentType: 'movie',
                playlistId: 'other-source',
                playlistName: 'Synthetic source',
            },
        ]);
        const harness = await RouterTestingHarness.create(
            '/workspace/global-recent?view=watched&scope=playlist&playlistId=other-source'
        );

        for (let turn = 0; turn < 10; turn++) {
            TestBed.tick();
            await Promise.resolve();
        }
        harness.detectChanges();
        expect(getRecentItems).toHaveBeenLastCalledWith(
            'playlist',
            'other-source',
            'xtream'
        );
        const full = harness.routeNativeElement?.querySelector(
            '[data-testid="workspace-recent-watched-full"]'
        );
        expect(full).not.toBeNull();
        expect(
            harness.routeNativeElement?.querySelector('.collection-header')
        ).not.toBeNull();
        expect(registerCommand).not.toHaveBeenCalled();
        const page = harness.routeDebugElement?.query(
            By.directive(UnifiedCollectionPageComponent)
        )?.componentInstance as UnifiedCollectionPageComponent;
        page.clearAllCurrent();
        expect(openConfirmDialog).not.toHaveBeenCalled();
    });

    it('filters the watched grid from workspace search and provides one Back target', async () => {
        getRecentItems.mockResolvedValue(
            ['Night Atlas', 'Harbour Signal'].map((name, index) => ({
                uid: `xtream::other-source::movie:${index + 1}`,
                name,
                sourceType: 'xtream',
                contentType: 'movie',
                playlistId: 'other-source',
                playlistName: 'Synthetic source',
                xtreamId: index + 1,
            }))
        );
        getPlaybackPositions.mockResolvedValue(
            [1, 2].map((contentXtreamId) => ({
                contentXtreamId,
                contentType: 'vod',
                positionSeconds: 95,
                durationSeconds: 100,
            }))
        );
        const harness = await RouterTestingHarness.create(
            '/workspace/global-recent?view=watched&q=atlas'
        );
        const route = harness.routeDebugElement
            ?.componentInstance as GlobalCollectionRouteComponent;
        for (let turn = 0; turn < 10 && !route.watched.items().length; turn++) {
            TestBed.tick();
            await Promise.resolve();
        }
        harness.detectChanges();
        expect(getPlaybackPositions).toHaveBeenCalledWith(otherSource._id);
        const full = harness.routeNativeElement?.querySelector(
            '[data-testid="workspace-recent-watched-full"]'
        );
        expect(full?.textContent).toContain('Night Atlas');
        expect(full?.textContent).not.toContain('Harbour Signal');
        expect(
            full?.querySelector(
                'button:not([data-test-id="collection-item-actions"])'
            )
        ).toBeNull();
        expect(
            TestBed.inject(WorkspaceBackNavigationService).target()
        ).not.toBeNull();
    });
    it('retains the source selected after opening Watched from all sources', async () => {
        TestBed.overrideProvider(PlaylistContextFacade, {
            useValue: {
                activePlaylist: signal(otherSource),
                getProviderForPlaylist: () => 'xtreams',
            },
        });
        const items: UnifiedCollectionItem[] = [otherSource, activeSource].map(
            (source, index) => ({
                uid: `xtream::${source._id}::movie:${index + 1}`,
                name:
                    index === 0
                        ? 'Scoped fixture movie'
                        : 'Other fixture movie',
                sourceType: 'xtream',
                contentType: 'movie',
                playlistId: source._id,
                playlistName: source.title,
                xtreamId: index + 1,
            })
        );
        getRecentItems.mockImplementation(async (scope, id) =>
            scope === 'playlist'
                ? items.filter((item) => item.playlistId === id)
                : items
        );
        getPlaybackPositions.mockResolvedValue(
            [1, 2].map((contentXtreamId) => ({
                contentXtreamId,
                contentType: 'vod',
                positionSeconds: 100,
                durationSeconds: 100,
            }))
        );
        const harness = await RouterTestingHarness.create(
            '/workspace/global-recent'
        );
        const settle = async () => {
            for (let turn = 0; turn < 15; turn++) {
                TestBed.tick();
                await Promise.resolve();
            }
            harness.detectChanges();
        };
        await settle();
        const root = () => harness.routeNativeElement as HTMLElement;
        const click = (selector: string) => {
            const button = root().querySelector<HTMLButtonElement>(selector);
            expect(button).not.toBeNull();
            button?.click();
        };
        click('.content-toggle [value="watched"] button');
        await harness.fixture.whenStable();
        await settle();
        expect(TestBed.inject(Router).url).toContain('scope=all');
        click('.scope-toggle [value="playlist"] button');
        await settle();
        await harness.fixture.whenStable();
        await settle();
        const page = harness.routeDebugElement?.query(
            By.directive(UnifiedCollectionPageComponent)
        )?.componentInstance as UnifiedCollectionPageComponent;
        expect(page.effectiveScope()).toBe('playlist');
        expect(
            root()
                .querySelector('.scope-toggle [value="playlist"] button')
                ?.getAttribute('aria-checked')
        ).toBe('true');
        expect(getRecentItems).toHaveBeenLastCalledWith(
            'playlist',
            otherSource._id,
            'xtream'
        );
        const watched = root().querySelector(
            '[data-testid="workspace-recent-watched-full"]'
        );
        expect(watched?.textContent).toContain('Scoped fixture movie');
        expect(watched?.textContent).not.toContain('Other fixture movie');
        page.restoreFromHistory();
        await settle();
        expect(page.effectiveScope()).toBe('playlist');
    });
});
