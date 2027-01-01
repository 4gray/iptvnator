import { LIVE_ROOT_EPG_STUB } from './live-stream-layout-stubs.spec-data';
import {
    EpgArchiveDownloadService,
    LiveEpgPanelComponent,
} from '@iptvnator/ui/epg';
import { EpgArchiveCopyService } from '@iptvnator/ui/epg';
import {
    Component,
    input,
    output,
    signal,
    ChangeDetectionStrategy,
} from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { TranslateModule, TranslatePipe } from '@ngx-translate/core';
import { MockPipe } from 'ng-mocks';
import { BehaviorSubject, Subject, of } from 'rxjs';
import {
    LIVE_CATEGORIES_POPOVER,
    LiveLayoutSidebarStateService,
    liveSidebarStateStorageKey,
    PORTAL_PLAYER,
} from '@iptvnator/portal/shared/util';
import {
    ChannelListHiddenStateComponent,
    GridListComponent,
} from '@iptvnator/portal/shared/ui';
import {
    FavoritesService,
    XtreamUrlService,
} from '@iptvnator/portal/xtream/data-access';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access/store';
import { RuntimeCapabilitiesService, SettingsStore } from '@iptvnator/services';
import { WebPlayerViewComponent } from '@iptvnator/ui/playback';
import { PortalChannelsListComponent } from '../portal-channels-list/portal-channels-list.component';
import { LiveStreamLayoutComponent } from './live-stream-layout.component';

/**
 * The channels header while the shell's categories rail is folded: the
 * category dropdown, the show-categories chevron and the collapse-all
 * chevron. Split from `live-stream-layout.component.spec.ts`, which sits at
 * the spec line cap; the harness here renders no player, no EPG and no
 * channel list.
 */

@Component({
    selector: 'app-portal-channels-list',
    standalone: true,
    changeDetection: ChangeDetectionStrategy.Eager,
    template: '',
})
class StubPortalChannelsListComponent {
    readonly sortMode = input('server');
    readonly channelsOverride = input<unknown[] | null>(null);
    readonly searchTermInput = input('');
    readonly searchClearable = input(false);
    readonly clearSearchRequested = output<void>();
    readonly fullscreenPanelCopy = input(false);
    readonly revealRequest = input<unknown>(null);
    readonly filteredChannels = signal<unknown[]>([]);
    readonly playClicked = output<unknown>();
    readonly playbackRequested = output<unknown>();
}

@Component({
    selector: 'app-channel-list-hidden-state',
    standalone: true,
    changeDetection: ChangeDetectionStrategy.Eager,
    template: '<div data-test-id="hidden-state-stub"></div>',
})
class StubChannelListHiddenStateComponent {
    readonly restore = output<void>();
}

@Component({
    selector: 'app-grid-list',
    standalone: true,
    changeDetection: ChangeDetectionStrategy.Eager,
    template: '',
})
class StubGridListComponent {
    readonly items = input<unknown[]>([]);
    readonly showEpg = input(false);
    readonly isLoading = input(false);
    readonly searchTerm = input('');
    readonly variant = input('poster');
    readonly type = input<string>();
    readonly itemClicked = output<unknown>();
}

@Component({
    selector: 'app-web-player-view, app-epg-timeline, app-epg-list-view',
    standalone: true,
    changeDetection: ChangeDetectionStrategy.Eager,
    template: '',
})
class StubPassiveComponent {}

describe('LiveStreamLayoutComponent sidebar levels', () => {
    let fixture: ComponentFixture<LiveStreamLayoutComponent>;
    let service: LiveLayoutSidebarStateService;
    const categoriesPopover = {
        open: jest.fn(),
        close: jest.fn(),
        showCategoriesPanel: jest.fn(),
    };
    const selectedCategoryId = signal<number | null>(1);
    const emptyList = signal<unknown[]>([]);
    const rootChannels = signal<unknown[]>([]);
    const openOnDoubleClick = signal(false);
    const xtreamStore = {
        getCategoriesBySelectedType: signal([
            { category_id: 1, category_name: 'News' },
        ]),
        getCategoryItemCounts: signal(new Map<number, number>([[1, 7]])),
        getPaginatedContent: rootChannels,
        hasMoreContent: signal(false),
        epgItems: emptyList,
        currentEpgItem: signal(null),
        isLoadingEpg: signal(false),
        selectedTypeContentLoading: signal(false),
        selectedCategoryId,
        selectedContentType: signal('live'),
        // No selected item: the content area shows the empty state, so the
        // header is the only thing under test.
        selectedItem: signal(null),
        currentPlaylist: signal({ _id: 'pl-1', title: 'Playlist' }),
        liveStreams: emptyList,
        isContentInitialized: signal(true),
        selectItemsFromSelectedCategory: jest.fn((): unknown[] => []),
        constructStreamUrl: jest.fn(() => ''),
        openPlayer: jest.fn(),
        setSelectedItem: jest.fn(),
        setSelectedCategory: jest.fn(),
        loadMoreContent: jest.fn(),
    };

    const routeQuery = new BehaviorSubject(convertToParamMap({}));

    function query<T extends HTMLElement>(selector: string): T | null {
        return fixture.nativeElement.querySelector(selector);
    }

    beforeEach(async () => {
        routeQuery.next(convertToParamMap({}));
        localStorage.removeItem(liveSidebarStateStorageKey('portal'));
        categoriesPopover.open.mockClear();
        categoriesPopover.close.mockClear();
        categoriesPopover.showCategoriesPanel.mockClear();
        selectedCategoryId.set(1);
        xtreamStore.selectItemsFromSelectedCategory.mockReturnValue([]);

        await TestBed.configureTestingModule({
            imports: [
                TranslateModule.forRoot(),
                LiveStreamLayoutComponent,
                NoopAnimationsModule,
            ],
            providers: [
                {
                    provide: EpgArchiveDownloadService,
                    useValue: { start: jest.fn() },
                },
                {
                    provide: EpgArchiveCopyService,
                    useValue: { copy: jest.fn() },
                },
                {
                    provide: ActivatedRoute,
                    useValue: {
                        snapshot: {
                            data: {},
                            queryParamMap: convertToParamMap({}),
                        },
                        queryParamMap: routeQuery.asObservable(),
                    },
                },
                {
                    provide: Router,
                    useValue: {
                        events: new Subject().asObservable(),
                        navigate: jest.fn(),
                    },
                },
                { provide: XtreamStore, useValue: xtreamStore },
                {
                    provide: FavoritesService,
                    useValue: { getFavorites: jest.fn(() => of([])) },
                },
                {
                    provide: XtreamUrlService,
                    useValue: { resolveCatchupUrl: jest.fn() },
                },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: {
                        supportsProviderEpg: false,
                        isElectron: false,
                        supportsRemoteControl: false,
                    },
                },
                {
                    provide: SettingsStore,
                    useValue: {
                        openStreamOnDoubleClick: openOnDoubleClick,
                        resolvedEpgViewMode: signal('timeline'),
                        resolvedEpgOffsetMinutes: signal(0),
                    },
                },
                {
                    provide: PORTAL_PLAYER,
                    useValue: {
                        isEmbeddedPlayer: () => true,
                        openExternalPlayback: jest.fn(),
                    },
                },
                {
                    provide: LIVE_CATEGORIES_POPOVER,
                    useValue: categoriesPopover,
                },
            ],
        })
            .overrideComponent(LiveStreamLayoutComponent, {
                remove: {
                    imports: [
                        ChannelListHiddenStateComponent,
                        LiveEpgPanelComponent,
                        GridListComponent,
                        PortalChannelsListComponent,
                        TranslatePipe,
                        WebPlayerViewComponent,
                    ],
                },
                add: {
                    imports: [
                        StubChannelListHiddenStateComponent,
                        StubGridListComponent,
                        StubPassiveComponent,
                        StubPortalChannelsListComponent,
                        MockPipe(TranslatePipe, (value: string) => value),
                    ],
                },
            })
            .overrideProvider(...LIVE_ROOT_EPG_STUB)
            .compileComponents();

        fixture = TestBed.createComponent(LiveStreamLayoutComponent);
        service = TestBed.inject(LiveLayoutSidebarStateService);
        service.setState('portal', 'expanded');
    });

    afterEach(() => {
        service.setState('portal', 'expanded');
        fixture.destroy();
        localStorage.removeItem(liveSidebarStateStorageKey('portal'));
    });

    it('keeps the plain category heading while the rail is expanded', () => {
        fixture.detectChanges();

        expect(query('[data-test-id="live-category-dropdown"]')).toBeNull();
        expect(query('[data-test-id="live-show-categories"]')).toBeNull();
        expect(query('.category-heading')?.textContent).toContain('News');
    });

    it('keeps the plain heading for a search-only rail with no selected category', () => {
        selectedCategoryId.set(null);
        service.hideCategories('portal');
        fixture.detectChanges();

        // No category and no search term: the layout renders no rail at all.
        expect(query('.sidebar')).toBeNull();
        expect(query('[data-test-id="live-category-dropdown"]')).toBeNull();
    });

    it('offers the way back from the "All Items" grid while the rail is folded, and only then', () => {
        selectedCategoryId.set(null);
        fixture.detectChanges();
        expect(query('[data-test-id="live-show-categories"]')).toBeNull();

        service.hideCategories('portal');
        fixture.detectChanges();

        const button = query<HTMLButtonElement>(
            '[data-test-id="live-show-categories"]'
        );
        expect(button).not.toBeNull();
        expect(query('.category-content-header--rail-folded')).not.toBeNull();
        expect(button?.getAttribute('aria-label')).toBe(
            'LAYOUT.SHOW_CATEGORIES'
        );

        button?.click();
        expect(categoriesPopover.showCategoriesPanel).toHaveBeenCalledTimes(1);

        service.collapse('portal');
        fixture.detectChanges();
        expect(query('[data-test-id="live-show-categories"]')).toBeNull();
        expect(query('.sidebar-restore')).not.toBeNull();
        // The restore handle floats over the same header start.
        expect(
            query('.category-content-header--panels-collapsed')
        ).not.toBeNull();
    });

    it('switches the "All channels" overview between the grid and the list', () => {
        localStorage.removeItem('xtream-live-overview-view-mode');
        selectedCategoryId.set(null);
        fixture.detectChanges();
        expect(query('app-grid-list.live-all-items-grid')).not.toBeNull();
        expect(query('.live-all-items-list')).toBeNull();

        query<HTMLButtonElement>('[data-view-mode="list"] button')?.click();
        fixture.detectChanges();

        // Nothing to list: the grid keeps the empty and loading states.
        expect(query('.live-all-items-list')).toBeNull();
        expect(localStorage.getItem('xtream-live-overview-view-mode')).toBe(
            'list'
        );

        rootChannels.set([{ xtream_id: 7, title: 'Aurora News' }]);
        fixture.detectChanges();

        expect(query('app-grid-list.live-all-items-grid')).toBeNull();
        expect(
            query('.live-all-items-list app-channel-list-item')?.getAttribute(
                'data-catalog-focus-key'
            )
        ).toBe('7');
        rootChannels.set([]);
        localStorage.removeItem('xtream-live-overview-view-mode');
    });

    it('waits for the second click on an overview row when streams open on double click', () => {
        const component = fixture.componentInstance;
        const playLive = jest
            .spyOn(component, 'playLive')
            .mockImplementation(() => undefined);
        const channel = { xtream_id: 7, title: 'Aurora News' };
        openOnDoubleClick.set(true);

        component.onLiveRootRowClick(channel);
        expect(playLive).not.toHaveBeenCalled();

        component.onLiveRootItemClick(channel, true);
        expect(playLive).toHaveBeenCalledWith(channel, true, expect.any(Array));

        openOnDoubleClick.set(false);
        component.onLiveRootRowClick(channel);
        expect(playLive).toHaveBeenLastCalledWith(
            channel,
            undefined,
            expect.any(Array)
        );
    });

    it('keeps the same show-categories button, and its focus, across the loading to ready swap', async () => {
        xtreamStore.selectedTypeContentLoading.set(true);
        selectedCategoryId.set(null);
        fixture.detectChanges();
        service.hideCategories('portal');
        fixture.detectChanges();
        await new Promise<void>((resolve) => queueMicrotask(() => resolve()));

        const button = query('[data-test-id="live-show-categories"]');
        expect(button).not.toBeNull();
        expect(query('.live-loading-content')).not.toBeNull();
        expect(document.activeElement).toBe(button);

        xtreamStore.selectedTypeContentLoading.set(false);
        fixture.detectChanges();

        expect(query('.live-all-items-content')).not.toBeNull();
        expect(query('[data-test-id="live-show-categories"]')).toBe(button);
        expect(document.activeElement).toBe(button);
        xtreamStore.selectedTypeContentLoading.set(false);
    });

    it('hands focus to the "All Items" show-categories button when the rail folds', async () => {
        selectedCategoryId.set(null);
        fixture.detectChanges();
        (document.activeElement as HTMLElement | null)?.blur();

        service.hideCategories('portal');
        fixture.detectChanges();
        await new Promise<void>((resolve) => queueMicrotask(() => resolve()));

        expect(document.activeElement).toBe(
            query('[data-test-id="live-show-categories"]')
        );
    });

    it('hands focus from the dropdown to the "All Items" button when the category scope clears', async () => {
        fixture.detectChanges();
        service.hideCategories('portal');
        fixture.detectChanges();
        await fixture.whenStable();
        const dropdown = query<HTMLButtonElement>(
            '[data-test-id="live-category-dropdown"]'
        );
        // Closing the popover restores focus to its trigger before clearing.
        dropdown?.focus();
        expect(document.activeElement).toBe(dropdown);

        selectedCategoryId.set(null);
        fixture.detectChanges();
        await fixture.whenStable();

        expect(document.activeElement).toBe(
            query('.all-items-show-categories')
        );
    });

    it('leaves focus alone when the category scope clears after the user leaves the controls', async () => {
        fixture.detectChanges();
        service.hideCategories('portal');
        fixture.detectChanges();
        await fixture.whenStable();
        const showButton = query<HTMLButtonElement>(
            '[data-test-id="live-show-categories"]'
        );
        expect(document.activeElement).toBe(showButton);
        showButton?.blur();
        await fixture.whenStable();

        selectedCategoryId.set(null);
        fixture.detectChanges();
        await fixture.whenStable();

        expect(document.activeElement).toBe(document.body);
    });

    it('counts the "All Items" entry like a category in the channels header', () => {
        xtreamStore.selectItemsFromSelectedCategory.mockReturnValue([
            {},
            {},
            {},
        ]);
        selectedCategoryId.set(null);
        fixture.detectChanges();
        expect(fixture.componentInstance.sidebarItemCount()).toBe(3);

        selectedCategoryId.set(1);
        fixture.detectChanges();
        expect(fixture.componentInstance.sidebarItemCount()).toBe(7);
    });

    it('says what a search left of the category and offers the way out when nothing matched', () => {
        routeQuery.next(convertToParamMap({ q: 'xyzzy' }));
        fixture.detectChanges();
        const component = fixture.componentInstance;
        const count = () => query('.category-count')?.textContent?.trim();

        const prompt = () => query('app-standby-panel');
        // The list has not reported yet: the plain total, the usual prompt.
        expect(count()).toBe('7');
        expect(prompt()).not.toBeNull();

        component.listedChannelCount.set(0);
        fixture.detectChanges();
        expect(count()).toBe('CHANNELS.COUNT_OF_TOTAL');
        // The list carries the message and the way out; the content area
        // no longer asks for a channel there is none of.
        const list = fixture.debugElement.query(
            By.directive(StubPortalChannelsListComponent)
        ).componentInstance as StubPortalChannelsListComponent;
        expect(list.searchClearable()).toBe(true);
        expect(prompt()).toBeNull();

        list.clearSearchRequested.emit();
        expect(TestBed.inject(Router).navigate).toHaveBeenCalledWith(
            [],
            expect.objectContaining({
                queryParams: { q: null },
                queryParamsHandling: 'merge',
            })
        );

        // Search gone: the total and the select prompt are back.
        routeQuery.next(convertToParamMap({}));
        component.listedChannelCount.set(7);
        fixture.detectChanges();
        expect(count()).toBe('7');
        expect(prompt()).not.toBeNull();
    });

    it('turns the heading into a category dropdown that opens the shell popover', () => {
        service.hideCategories('portal');
        fixture.detectChanges();

        const dropdown = query<HTMLButtonElement>(
            '[data-test-id="live-category-dropdown"]'
        );
        expect(dropdown).not.toBeNull();
        expect(dropdown?.textContent).toContain('News');
        expect(dropdown?.textContent).toContain('7');
        expect(dropdown?.getAttribute('aria-label')).toBe(
            'LAYOUT.CHOOSE_CATEGORY'
        );
        expect(query('.category-heading')).toBeNull();

        dropdown?.click();

        expect(categoriesPopover.open).toHaveBeenCalledWith(dropdown);
    });

    it('asks the shell to restore the rail from the show-categories button', () => {
        service.hideCategories('portal');
        fixture.detectChanges();

        query<HTMLButtonElement>(
            '[data-test-id="live-show-categories"]'
        )?.click();

        expect(categoriesPopover.showCategoriesPanel).toHaveBeenCalledTimes(1);
    });

    it('collapses both rails from the header chevron and comes back to the same level', () => {
        service.hideCategories('portal');
        fixture.detectChanges();

        query<HTMLButtonElement>(
            '.sidebar-header [aria-label="LAYOUT.HIDE_PANELS"]'
        )?.click();
        fixture.detectChanges();

        expect(service.stateOf('portal')()).toBe('collapsed');
        expect(query('.sidebar')?.classList).toContain('sidebar-collapsed');
        const restore = query<HTMLButtonElement>('.sidebar-restore');
        expect(restore?.getAttribute('aria-label')).toBe('LAYOUT.SHOW_PANELS');

        restore?.click();

        expect(service.stateOf('portal')()).toBe('categories-hidden');
    });

    it('picks focus up on the show-categories button when the rail folds and focus was lost', async () => {
        fixture.detectChanges();
        (document.activeElement as HTMLElement | null)?.blur();

        service.hideCategories('portal');
        fixture.detectChanges();
        await new Promise<void>((resolve) => queueMicrotask(() => resolve()));

        expect(document.activeElement).toBe(
            query('[data-test-id="live-show-categories"]')
        );
    });

    it('leaves focus alone when a control still owns it', async () => {
        fixture.detectChanges();
        const sort = query<HTMLButtonElement>(
            '.sidebar-header [aria-label="CHANNELS.SORT_CHANNELS"]'
        );
        sort?.focus();

        service.hideCategories('portal');
        fixture.detectChanges();
        await new Promise<void>((resolve) => queueMicrotask(() => resolve()));

        expect(document.activeElement).toBe(sort);
    });

    it('hands focus to the floating restore handle at player-only and back to show-categories on expand', async () => {
        service.hideCategories('portal');
        fixture.detectChanges();
        (document.activeElement as HTMLElement | null)?.blur();

        service.collapse('portal');
        fixture.detectChanges();
        await new Promise<void>((resolve) => queueMicrotask(() => resolve()));
        expect(document.activeElement).toBe(query('.sidebar-restore'));

        // The handle is removed with the expand, so focus is lost again.
        service.expand('portal');
        fixture.detectChanges();
        await new Promise<void>((resolve) => queueMicrotask(() => resolve()));
        expect(document.activeElement).toBe(
            query('[data-test-id="live-show-categories"]')
        );
    });

    it('hands focus to show-categories when the first category selection folds the rail on the live root', async () => {
        selectedCategoryId.set(null);
        service.hideCategories('portal');
        fixture.detectChanges();
        (document.activeElement as HTMLElement | null)?.blur();

        // The category button the user activated is inert now: focus lost.
        selectedCategoryId.set(1);
        fixture.detectChanges();
        await new Promise<void>((resolve) => queueMicrotask(() => resolve()));

        expect(document.activeElement).toBe(
            query('[data-test-id="live-show-categories"]')
        );
    });

    it('shows the floating restore button at player-only even without a selected category, and hides it when expanded', () => {
        selectedCategoryId.set(null);
        service.collapse('portal');
        fixture.detectChanges();
        expect(query('.sidebar-restore')).not.toBeNull();

        selectedCategoryId.set(1);
        service.expand('portal');
        fixture.detectChanges();
        expect(query('.sidebar-restore')).toBeNull();
    });

    it('persists the channels sidebar width under a dedicated storage key', () => {
        // The shell context panel (category sidebar) is visible at the same
        // time as this sidebar and persists its width under the shared
        // "sidebar-width" key. Reusing that key here makes the two panels
        // overwrite each other's stored width across reloads.
        fixture.detectChanges();

        expect(query('.sidebar')?.getAttribute('storageKey')).toBe(
            'live-channels-sidebar-width'
        );
    });

    it('marks the folded channels rail inert at player-only', () => {
        service.collapse('portal');
        fixture.detectChanges();

        expect(query('.sidebar')?.hasAttribute('inert')).toBe(true);

        service.expand('portal');
        fixture.detectChanges();

        expect(query('.sidebar')?.hasAttribute('inert')).toBe(false);
    });

    it('answers Cmd/Ctrl+B with the same nested toggle', () => {
        service.hideCategories('portal');
        fixture.detectChanges();

        document.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'b', ctrlKey: true })
        );
        expect(service.stateOf('portal')()).toBe('collapsed');

        document.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'b', metaKey: true })
        );
        expect(service.stateOf('portal')()).toBe('categories-hidden');
    });
});
