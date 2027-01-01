import { Component, input, output, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { Store } from '@ngrx/store';
import { TranslateModule } from '@ngx-translate/core';
import { EMPTY, of } from 'rxjs';
import { LazySnackBar } from '@iptvnator/services/lazy-snack-bar';
import { DialogService } from '@iptvnator/ui/components';
import { RuntimeCapabilitiesService, SettingsStore } from '@iptvnator/services';
import {
    COLLECTION_VIEW_STATE_KEY,
    WorkspaceViewCommandService,
} from '@iptvnator/portal/shared/util';
import {
    FavoriteChannelFoldersService,
    UnifiedFavoritesDataService,
    UnifiedRecentDataService,
} from '@iptvnator/portal/shared/data-access';
import {
    selectAllPlaylistsMeta,
    selectPlaylistsLoadingFlag,
} from '@iptvnator/m3u-state';
import { UnifiedCollectionPageComponent } from './unified-collection-page.component';
import { UnifiedLiveTabComponent } from './unified-live-tab.component';

@Component({
    selector: 'app-unified-live-tab',
    template: '',
})
class StubLiveTabComponent {
    readonly items = input<unknown>();
    readonly folderView = input<unknown>();
    readonly mode = input<unknown>();
    readonly searchTerm = input<unknown>();
    readonly autoOpenItem = input<unknown>();
    readonly favoriteUids = input<unknown>();
    readonly sortMode = input<unknown>();
    readonly isSidebarCollapsed = input<unknown>();
    readonly reloading = input<unknown>();
    readonly removeItem = output<unknown>();
    readonly favoriteToggled = output<unknown>();
    readonly reorderItems = output<unknown>();
    readonly itemPlayed = output<unknown>();
    readonly autoOpenHandled = output<void>();
    readonly restoreSidebarRequested = output<void>();
}

const EMPTY_STATE = '[data-test-id="collection-playlist-scope-empty"]';

describe('collection playlist-scope empty state', () => {
    const ready = signal(true);
    const sources = signal([{ _id: 'playlist-1' }, { _id: 'other' }]);
    const favoritesData = {
        getFavorites: jest.fn(),
        removeFavorite: jest.fn(),
    };
    let fixture: ComponentFixture<UnifiedCollectionPageComponent>;
    const collectionScope = signal<'switch' | 'all'>('switch');

    beforeEach(async () => {
        ready.set(true);
        collectionScope.set('switch');
        sources.set([{ _id: 'playlist-1' }, { _id: 'other' }]);
        favoritesData.getFavorites
            .mockReset()
            .mockImplementation(async (scope) =>
                scope === 'all'
                    ? [
                          {
                              uid: 'm3u::other::live:1',
                              name: 'Synthetic channel',
                              contentType: 'live',
                              sourceType: 'm3u',
                              playlistId: 'other',
                              playlistName: 'Other playlist',
                          },
                      ]
                    : []
            );
        favoritesData.removeFavorite.mockReset();
        const paramMap = convertToParamMap({ id: 'playlist-1' });
        const queryParamMap = convertToParamMap({});
        const route = {
            snapshot: {
                paramMap,
                queryParamMap,
                params: { id: 'playlist-1' },
                queryParams: {},
                data: {},
                parent: null,
            },
            paramMap: of(paramMap),
            queryParamMap: of(queryParamMap),
            pathFromRoot: [] as unknown[],
        };
        route.pathFromRoot = [route];

        await TestBed.configureTestingModule({
            imports: [
                UnifiedCollectionPageComponent,
                TranslateModule.forRoot(),
            ],
            providers: [
                { provide: ActivatedRoute, useValue: route },
                {
                    provide: Router,
                    useValue: {
                        navigate: jest.fn(),
                        url: '/workspace',
                        events: EMPTY,
                    },
                },
                {
                    provide: Store,
                    useValue: {
                        selectSignal: (selector: unknown) =>
                            selector === selectPlaylistsLoadingFlag
                                ? ready
                                : selector === selectAllPlaylistsMeta
                                  ? sources
                                  : signal(null),
                    },
                },
                {
                    provide: SettingsStore,
                    useValue: { collectionScope },
                },
                {
                    provide: FavoriteChannelFoldersService,
                    useValue: {
                        folders: signal([]),
                        load: jest.fn().mockResolvedValue(undefined),
                        hasAssignments: () => false,
                        canFile: () => false,
                    },
                },
                {
                    provide: UnifiedFavoritesDataService,
                    useValue: favoritesData,
                },
                {
                    provide: UnifiedRecentDataService,
                    useValue: {
                        getRecentItems: jest.fn().mockResolvedValue([]),
                    },
                },
                { provide: LazySnackBar, useValue: { open: jest.fn() } },
                { provide: DialogService, useValue: {} },
                {
                    provide: WorkspaceViewCommandService,
                    useValue: { registerCommand: () => () => undefined },
                },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { supportsEpg: false },
                },
            ],
        })
            .overrideComponent(UnifiedCollectionPageComponent, {
                remove: { imports: [UnifiedLiveTabComponent] },
                add: { imports: [StubLiveTabComponent] },
            })
            .compileComponents();

        // The page keeps the chosen scope in history state.
        window.history.replaceState({}, document.title);
        fixture = TestBed.createComponent(UnifiedCollectionPageComponent);
        fixture.componentRef.setInput('mode', 'favorites');
        fixture.componentRef.setInput('portalType', 'm3u');
        fixture.componentRef.setInput('defaultScope', 'playlist');
    });

    async function render(): Promise<void> {
        fixture.detectChanges();
        await fixture.whenStable();
        // The folder load settles a few promise turns after the data load.
        await new Promise((resolve) => setTimeout(resolve));
        fixture.detectChanges();
    }

    async function returnToSource(): Promise<void> {
        expect(fixture.componentInstance.scope()).toBe('all');
        expect(fixture.debugElement.query(By.css(EMPTY_STATE))).toBeNull();
        fixture.componentInstance.onScopeChange('playlist');
        await render();
        expect(fixture.componentInstance.scope()).toBe('playlist');
    }

    it('respects a local scope restored from browser history', async () => {
        fixture.destroy();
        window.history.replaceState(
            { [COLLECTION_VIEW_STATE_KEY]: { scope: 'playlist' } },
            document.title
        );
        fixture = TestBed.createComponent(UnifiedCollectionPageComponent);
        fixture.componentRef.setInput('mode', 'favorites');
        fixture.componentRef.setInput('portalType', 'm3u');
        await render();
        expect(fixture.componentInstance.scope()).toBe('playlist');
        expect(fixture.componentInstance.otherFavorites()).toBe(true);
    });

    it('waits for the source inventory and reuses the global read', async () => {
        ready.set(false);
        sources.set([]);
        await render();
        expect(fixture.componentInstance.scope()).toBe('playlist');
        sources.set([{ _id: 'playlist-1' }, { _id: 'other' }]);
        ready.set(true);
        await render();
        expect(fixture.componentInstance.scope()).toBe('all');
        expect(fixture.componentInstance.allItems()[0]?.playlistId).toBe(
            'other'
        );
        expect(
            favoritesData.getFavorites.mock.calls.filter(
                ([scope]) => scope === 'all'
            )
        ).toHaveLength(1);
    });

    it('reconsiders the default after moving to another playlist in place', async () => {
        favoritesData.getFavorites.mockResolvedValueOnce([
            {
                uid: 'local',
                playlistId: 'playlist-1',
                contentType: 'live',
            },
        ]);
        await render();
        expect(fixture.componentInstance.scope()).toBe('playlist');
        window.history.replaceState({}, document.title);
        fixture.componentRef.setInput('playlistId', 'empty');
        await render();
        expect(fixture.componentInstance.scope()).toBe('all');
    });

    it('restores a manual choice after visiting a populated source and going back', async () => {
        await render();
        await returnToSource();
        const saved = window.history.state;
        expect(saved[COLLECTION_VIEW_STATE_KEY].scope).toBe('playlist');
        window.history.replaceState({}, document.title);
        favoritesData.getFavorites.mockResolvedValueOnce([
            { uid: 'local', playlistId: 'other', contentType: 'live' },
        ]);
        fixture.componentRef.setInput('playlistId', 'other');
        await render();
        expect(fixture.componentInstance.allItems()).toHaveLength(1);
        window.history.replaceState(saved, document.title);
        fixture.componentInstance.restoreFromHistory();
        fixture.componentRef.setInput('playlistId', 'playlist-1');
        await render();
        expect(fixture.componentInstance.scope()).toBe('playlist');
        expect(fixture.componentInstance.otherFavorites()).toBe(true);
    });

    it('stays local when favorites appear elsewhere after opening an empty source', async () => {
        sources.set([{ _id: 'playlist-1' }]);
        await render();
        sources.set([{ _id: 'playlist-1' }, { _id: 'other' }]);
        await render();
        expect(fixture.componentInstance.scope()).toBe('playlist');
        expect(fixture.componentInstance.otherFavorites()).toBe(true);
    });
    it('shows the heart and saving hint without checking a single source twice', async () => {
        sources.set([{ _id: 'playlist-1' }]);
        await render();
        const empty = fixture.debugElement.query(By.css(EMPTY_STATE));
        expect(empty.componentInstance.mascot()).toBe('favorites');
        expect(empty.componentInstance.description()).toBe(
            'WORKSPACE.GLOBAL_FAVORITES.NO_ITEMS_BODY'
        );
        expect(empty.nativeElement.querySelector('button')).toBeNull();
        expect(favoritesData.getFavorites).toHaveBeenCalledTimes(1);
        expect(fixture.componentInstance.scope()).toBe('playlist');
    });

    it.each(['empty', 'failed', 'same source'])(
        'omits the shortcut when the global check returns %s',
        async (result) => {
            favoritesData.getFavorites.mockResolvedValueOnce([]);
            if (result === 'failed') {
                favoritesData.getFavorites.mockRejectedValueOnce(
                    new Error('offline')
                );
            } else {
                favoritesData.getFavorites.mockResolvedValueOnce(
                    result === 'empty' ? [] : [{ playlistId: 'playlist-1' }]
                );
            }
            await render();
            const empty = fixture.debugElement.query(By.css(EMPTY_STATE));
            expect(empty.componentInstance.mascot()).toBe('favorites');
            expect(empty.nativeElement.querySelector('button')).toBeNull();
            expect(favoritesData.getFavorites).toHaveBeenCalledWith('all');
            expect(fixture.componentInstance.scope()).toBe('playlist');
        }
    );

    it.each(['movie', 'series'] as const)(
        'offers All playlists after removing the last %s with folders enabled',
        async (contentType) => {
            const item = {
                uid: `xtream::playlist-1::${contentType}:42`,
                name: 'Synthetic saved item',
                contentType,
                sourceType: 'xtream' as const,
                playlistId: 'playlist-1',
                playlistName: 'Synthetic source',
                xtreamId: 42,
            };
            favoritesData.getFavorites.mockResolvedValueOnce([item]);
            favoritesData.removeFavorite.mockResolvedValueOnce(true);
            fixture.componentRef.setInput('portalType', 'xtream');
            fixture.componentRef.setInput('enableFavoriteFolders', true);
            await render();
            const grid = fixture.debugElement.query(
                By.css('app-unified-grid-tab')
            );
            expect(grid).not.toBeNull();
            grid.triggerEventHandler('removeItem', item);
            await render();
            expect(favoritesData.removeFavorite).toHaveBeenCalledWith(item);
            const empty = fixture.debugElement.query(By.css(EMPTY_STATE));
            expect(empty).not.toBeNull();
            expect(empty.nativeElement.querySelector('button')).not.toBeNull();
            empty.triggerEventHandler('action');
            await render();
            expect(fixture.componentInstance.scope()).toBe('all');
        }
    );

    it.each(['favorites', 'recent'] as const)(
        'offers All playlists when the %s playlist scope is empty',
        async (mode) => {
            fixture.componentRef.setInput('mode', mode);
            await render();
            if (mode === 'favorites') await returnToSource();

            const emptyState = fixture.debugElement.query(By.css(EMPTY_STATE));
            expect(emptyState).not.toBeNull();
            expect(emptyState.componentInstance.heading()).toBe(
                mode === 'favorites'
                    ? 'WORKSPACE.GLOBAL_FAVORITES.PLAYLIST_EMPTY_TITLE'
                    : 'WORKSPACE.GLOBAL_RECENT.PLAYLIST_EMPTY_TITLE'
            );
            expect(emptyState.componentInstance.description()).toBe(
                mode === 'favorites'
                    ? 'WORKSPACE.GLOBAL_FAVORITES.PLAYLIST_EMPTY_BODY'
                    : 'WORKSPACE.GLOBAL_RECENT.PLAYLIST_EMPTY_BODY'
            );

            expect(emptyState.componentInstance.mascot()).toBe(
                mode === 'favorites' ? 'favorites' : null
            );
            expect(
                emptyState.nativeElement.querySelector('button')
            ).not.toBeNull();
            emptyState.triggerEventHandler('action');
            await render();

            expect(fixture.componentInstance.scope()).toBe('all');
            expect(
                mode === 'favorites'
                    ? favoritesData.getFavorites
                    : TestBed.inject(UnifiedRecentDataService).getRecentItems
            ).toHaveBeenLastCalledWith('all', 'playlist-1', 'm3u');
            expect(fixture.debugElement.query(By.css(EMPTY_STATE))).toBeNull();
        }
    );

    it('hands focus to the scope toggle after the empty-state action', async () => {
        document.body.appendChild(fixture.nativeElement);
        await render();
        await returnToSource();

        const action = fixture.nativeElement.querySelector(
            `${EMPTY_STATE} button`
        ) as HTMLButtonElement;
        action.focus();
        action.click();
        await render();

        expect(fixture.debugElement.query(By.css(EMPTY_STATE))).toBeNull();
        expect(
            document.activeElement
                ?.closest('.scope-toggle mat-button-toggle')
                ?.getAttribute('value')
        ).toBe('all');
        fixture.nativeElement.remove();
    });

    it('shows every source and no switch when Settings says always all', async () => {
        collectionScope.set('all');
        await render();

        expect(favoritesData.getFavorites).toHaveBeenLastCalledWith(
            'all',
            expect.anything(),
            'm3u'
        );
        expect(fixture.debugElement.query(By.css(EMPTY_STATE))).toBeNull();
        expect(fixture.nativeElement.querySelector('.scope-toggle')).toBeNull();
    });

    it('fills the source pane with the Favorites standby screen and keeps header controls', async () => {
        fixture.componentRef.setInput('enableFavoriteFolders', true);
        await render();
        await returnToSource();

        const page = fixture.nativeElement;
        const standby = fixture.debugElement.query(
            By.css('app-standby-view' + EMPTY_STATE)
        );
        expect(standby).not.toBeNull();
        expect(standby.componentInstance.mascot()).toBe('favorites');
        expect(standby.componentInstance.plate()).toBe(
            'WORKSPACE.GLOBAL_FAVORITES.EMPTY_PLATE'
        );
        expect(page.querySelector('app-unified-live-tab')).toBeNull();
        expect(page.querySelector('.collection-sidebar-toggle')).toBeNull();
        expect(
            page.querySelector('.collection-header .scope-toggle')
        ).not.toBeNull();
        expect(
            page.querySelector('[data-test-id="favorite-first-folder"]')
        ).not.toBeNull();
    });

    it('hands focus to the header toggle after the action on folder-enabled Favorites', async () => {
        fixture.componentRef.setInput('enableFavoriteFolders', true);
        document.body.appendChild(fixture.nativeElement);
        await render();
        await returnToSource();

        const action = fixture.nativeElement.querySelector(
            `${EMPTY_STATE} button`
        ) as HTMLButtonElement;
        action.focus();
        action.click();
        await render();

        expect(fixture.debugElement.query(By.css(EMPTY_STATE))).toBeNull();
        expect(
            document.activeElement
                ?.closest('.collection-header .scope-toggle mat-button-toggle')
                ?.getAttribute('value')
        ).toBe('all');
        fixture.nativeElement.remove();
    });

    it('leaves focus where the user moved it after the empty-state action', async () => {
        const outside = document.createElement('button');
        document.body.append(fixture.nativeElement, outside);
        await render();
        await returnToSource();

        const action = fixture.nativeElement.querySelector(
            `${EMPTY_STATE} button`
        ) as HTMLButtonElement;
        action.focus();
        action.click();
        outside.focus();
        await render();

        expect(document.activeElement).toBe(outside);
        fixture.nativeElement.remove();
        outside.remove();
    });

    it('stops following a toggle that stays once focus leaves it', async () => {
        favoritesData.getFavorites.mockResolvedValue([
            {
                uid: 'm3u::other::live:1',
                name: 'Synthetic channel',
                contentType: 'live',
                sourceType: 'm3u',
                playlistId: 'other',
                playlistName: 'Other playlist',
            },
        ]);
        fixture.componentRef.setInput('enableFavoriteFolders', true);
        const outside = document.createElement('button');
        document.body.append(fixture.nativeElement, outside);
        await render();

        const toggle = fixture.nativeElement.querySelector(
            '.scope-toggle [value="playlist"] button'
        ) as HTMLButtonElement;
        toggle.focus();
        fixture.componentInstance.onScopeChange('all');
        outside.focus();
        // Any later render of the page reads the move and stops following.
        fixture.nativeElement.append(document.createElement('span'));
        await render();

        expect(document.activeElement).toBe(outside);
        fixture.nativeElement.remove();
        outside.remove();
    });
});
