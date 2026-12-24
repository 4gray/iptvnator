import { Component, input, output, signal } from '@angular/core';
import type { WritableSignal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { Store } from '@ngrx/store';
import { TranslateModule } from '@ngx-translate/core';
import { EMPTY, of } from 'rxjs';
import { LazySnackBar } from '@iptvnator/services/lazy-snack-bar';
import { DialogService } from '@iptvnator/ui/components';
import { RuntimeCapabilitiesService, SettingsStore } from '@iptvnator/services';
import { WorkspaceViewCommandService } from '@iptvnator/portal/shared/util';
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
    template: ` <ng-content select="[unifiedLiveEmpty]" /> `,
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

const STANDBY = '[data-test-id="collection-nothing-saved"]';

describe('collection with nothing saved', () => {
    let fixture: ComponentFixture<UnifiedCollectionPageComponent>;
    let folders: WritableSignal<unknown[]>;
    let navigate: jest.Mock;

    beforeEach(async () => {
        folders = signal<unknown[]>([]);
        navigate = jest.fn();
        const paramMap = convertToParamMap({});
        const queryParamMap = convertToParamMap({});
        const route = {
            snapshot: {
                paramMap,
                queryParamMap,
                params: {},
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
                    useValue: { navigate, url: '/workspace', events: EMPTY },
                },
                {
                    provide: Store,
                    useValue: {
                        selectSignal: (selector: unknown) =>
                            selector === selectPlaylistsLoadingFlag
                                ? signal(true)
                                : selector === selectAllPlaylistsMeta
                                  ? signal([])
                                  : signal(null),
                    },
                },
                {
                    provide: SettingsStore,
                    useValue: { collectionScope: signal('all') },
                },
                {
                    provide: FavoriteChannelFoldersService,
                    useValue: {
                        folders,
                        load: jest.fn().mockResolvedValue(undefined),
                        hasAssignments: () => false,
                    },
                },
                {
                    provide: UnifiedFavoritesDataService,
                    useValue: {
                        getFavorites: jest.fn().mockResolvedValue([]),
                        removeFavorite: jest.fn(),
                    },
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

        window.history.replaceState({}, document.title);
        fixture = TestBed.createComponent(UnifiedCollectionPageComponent);
        fixture.componentRef.setInput('defaultScope', 'all');
    });

    async function render(): Promise<void> {
        fixture.detectChanges();
        await fixture.whenStable();
        // The folder load settles a few promise turns after the data load.
        await new Promise((resolve) => setTimeout(resolve));
        fixture.detectChanges();
    }

    it.each([
        ['favorites', 'favorites', 'WORKSPACE.GLOBAL_FAVORITES'],
        ['recent', 'history', 'WORKSPACE.GLOBAL_RECENT'],
    ] as const)(
        'shows the %s page as one standby screen with the %s mascot',
        async (mode, mascot, keys) => {
            fixture.componentRef.setInput('mode', mode);
            fixture.componentRef.setInput(
                'enableFavoriteFolders',
                mode === 'favorites'
            );
            await render();

            const standby = fixture.debugElement.query(By.css(STANDBY));
            expect(standby).not.toBeNull();
            expect(standby.componentInstance.mascot()).toBe(mascot);
            expect(standby.componentInstance.plate()).toBe(
                `${keys}.EMPTY_PLATE`
            );
            expect(standby.componentInstance.heading()).toBe(
                `${keys}.NO_ITEMS_TITLE`
            );
            // No folder rail, list or player beside it, and nothing to fold.
            expect(
                fixture.nativeElement.querySelector('app-unified-live-tab')
            ).toBeNull();
            expect(
                fixture.nativeElement.querySelector(
                    '.collection-sidebar-toggle'
                )
            ).toBeNull();

            standby.triggerEventHandler('action');
            expect(navigate).toHaveBeenCalledWith(['/workspace', 'dashboard']);
        }
    );

    it('keeps the folder rail while a folder waits to be filled', async () => {
        folders.set([{ id: 'folder-1', name: 'Synthetic folder' }]);
        fixture.componentRef.setInput('mode', 'favorites');
        fixture.componentRef.setInput('enableFavoriteFolders', true);
        await render();

        expect(fixture.debugElement.query(By.css(STANDBY))).toBeNull();
        expect(
            fixture.nativeElement.querySelector('app-unified-live-tab')
        ).not.toBeNull();
    });
});
