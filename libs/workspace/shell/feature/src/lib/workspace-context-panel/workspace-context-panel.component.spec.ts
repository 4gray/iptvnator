import { computed, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { Router } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { MatDialog } from '@angular/material/dialog';
import { StalkerPortalError } from '@iptvnator/portal/stalker/data-access';
import { StalkerStore } from '@iptvnator/portal/stalker/data-access/store';
import { WORKSPACE_CATEGORY_SORT_STORAGE_KEY } from '@iptvnator/portal/shared/util';
import { WorkspaceShellContextDrawerService } from '@iptvnator/workspace/shell/util';
import { XtreamContentLoadState } from '@iptvnator/portal/xtream/data-access';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access/store';
// One line on purpose: this spec sits at the file length limit.
// prettier-ignore
import { CatalogCategoriesFoldService, LiveLayoutSidebarStateService } from '@iptvnator/portal/shared/util';
import {
    ParentalLockService,
    RuntimeCapabilitiesService,
    SourceActivityService,
} from '@iptvnator/services';
import { setActivePersonalScope } from '@iptvnator/services/profiles/active-scope';
import { WorkspaceContextPanelComponent } from './workspace-context-panel.component';
import { WorkspaceShellSearchSyncService } from '../workspace-shell/services/workspace-shell-search-sync.service';

const translations: Record<string, string> = {
    'WORKSPACE.CONTEXT.MANAGE_CATEGORIES': 'Manage categories',
    'WORKSPACE.CONTEXT.RADIO_CATEGORIES': 'Radio Categories',
    'WORKSPACE.CONTEXT.XTREAM_SYNCING_LIVE': 'Syncing live categories...',
    'WORKSPACE.CONTEXT.XTREAM_SYNCING_MOVIES': 'Syncing movie categories...',
    'WORKSPACE.CATEGORY_SORT_ARIA': 'Sort categories',
    'WORKSPACE.SORT_LABEL': 'Sort: ',
    'WORKSPACE.SORT_NAME_ASC': 'Name A-Z',
    'WORKSPACE.SORT_NAME_DESC': 'Name Z-A',
    'WORKSPACE.SORT_SERVER': 'Server sorting',
    'WORKSPACE.SHELL.XTREAM_IMPORT_LOADING':
        'Fetching playlist data from source...',
    'PORTALS.ALL_CATEGORIES': 'All Categories',
};

interface RouteSnapshotStub {
    routeConfig: { path: string } | null;
    url: { path: string }[];
    paramMap: { has: (param: string) => boolean };
    children: RouteSnapshotStub[];
}

function createRouteSnapshot(
    path: string | null,
    hasCategoryId = false,
    children: RouteSnapshotStub[] = []
): RouteSnapshotStub {
    return {
        routeConfig: path ? { path } : null,
        url: path ? path.split('/').map((segment) => ({ path: segment })) : [],
        paramMap: {
            has: (param: string) => hasCategoryId && param === 'categoryId',
        },
        children,
    };
}

function getCategoryLabels(
    fixture: ComponentFixture<WorkspaceContextPanelComponent>
): string[] {
    return Array.from(
        (fixture.nativeElement as HTMLElement).querySelectorAll(
            '.category-item .nav-item-label'
        )
    ).map((element: Element) => element.textContent?.trim() ?? '');
}

describe('WorkspaceContextPanelComponent', () => {
    let fixture: ComponentFixture<WorkspaceContextPanelComponent>;
    const xtreamCategories = signal<
        Array<{ id: number; name: string; xtream_id?: number }>
    >([
        { id: 1, name: 'News' },
        { id: 2, name: 'Sports' },
    ]);
    const xtreamCategoryItemCounts = signal(new Map<number, number>());
    const xtreamSelectedCategoryId = signal<number | null>(null);
    const xtreamSelectedTypeContentState =
        signal<XtreamContentLoadState>('loading');
    const xtreamImportPhase = signal<string | null>('loading-live');
    const xtreamIsImporting = signal(true);
    const xtreamIsLoadingCategories = signal(false);
    const xtreamIsContentBlocked = signal(false);

    const xtreamStore = {
        currentPlaylist: signal<{ id: string } | null>(null),
        getCategoriesBySelectedType: xtreamCategories,
        getCategoryItemCounts: xtreamCategoryItemCounts,
        selectedCategoryId: xtreamSelectedCategoryId,
        selectedTypeContentState: xtreamSelectedTypeContentState,
        selectedTypeContentReady: computed(
            () => xtreamSelectedTypeContentState() === 'ready'
        ),
        selectedTypeCountsReady: computed(
            () => xtreamSelectedTypeContentState() === 'ready'
        ),
        isImporting: xtreamIsImporting,
        currentImportPhase: xtreamImportPhase,
        isLoadingCategories: xtreamIsLoadingCategories,
        isContentBlocked: xtreamIsContentBlocked,
        setSelectedItem: jest.fn(),
        setSelectedCategory: jest.fn(),
        reloadCategories: jest.fn(),
        reloadCachedContent: jest.fn(),
    };
    const stalkerStore = {
        currentPlaylist: signal({
            _id: 'stalker-1',
            hiddenStalkerCategories: { itv: ['1'] },
        }),
        selectedContentType: signal('itv'),
        getAllCategoriesForSelectedType: jest.fn(() => [
            { category_id: '*', category_name: 'All' },
            { category_id: '1', category_name: 'News' },
        ]),
        getCategoryResource: signal<
            Array<{
                category_id: string;
                category_name: string;
                labelKey?: string;
            }>
        >([]),
        selectedCategoryId: signal<string | null>(null),
        isCategoryResourceLoading: signal(false),
        isCategoryResourceFailed: signal(false),
        itvFullListActive: signal(false),
        itvFullListLoading: signal(false),
        manageItvCategoryCounts: signal(new Map<string, number>()),
        itvCategoryItemCounts: signal<Map<number, number>>(new Map()),
        setSelectedCategory: jest.fn(),
        reloadCategories: jest.fn(),
        setPage: jest.fn(),
        clearSelectedItem: jest.fn(),
    };
    const router = {
        routerState: {
            snapshot: {
                root: createRouteSnapshot(null),
            },
        },
        navigate: jest.fn(),
    };
    const dialog = {
        open: jest.fn(),
    };
    const drawerOpen = signal(false);
    const searchQuery = signal('');

    beforeEach(async () => {
        searchQuery.set('');
        localStorage.removeItem(WORKSPACE_CATEGORY_SORT_STORAGE_KEY);
        xtreamCategories.set([
            { id: 1, name: 'News' },
            { id: 2, name: 'Sports' },
        ]);
        xtreamCategoryItemCounts.set(new Map());
        xtreamSelectedCategoryId.set(null);
        xtreamIsContentBlocked.set(false);
        xtreamStore.currentPlaylist.set({ id: 'playlist-1' });
        xtreamSelectedTypeContentState.set('loading');
        xtreamImportPhase.set('loading-live');
        xtreamIsImporting.set(true);
        xtreamIsLoadingCategories.set(false);
        xtreamStore.setSelectedItem.mockClear();
        xtreamStore.setSelectedCategory.mockClear();
        xtreamStore.reloadCategories.mockClear();
        xtreamStore.reloadCachedContent.mockClear();
        stalkerStore.selectedContentType.set('itv');
        stalkerStore.getCategoryResource.set([]);
        stalkerStore.selectedCategoryId.set(null);
        stalkerStore.setSelectedCategory.mockClear();
        stalkerStore.setPage.mockClear();
        stalkerStore.clearSelectedItem.mockClear();
        router.routerState.snapshot.root = createRouteSnapshot(null, false, [
            createRouteSnapshot('live'),
        ]);
        router.navigate.mockClear();
        dialog.open.mockClear();
        drawerOpen.set(false);

        await TestBed.configureTestingModule({
            imports: [WorkspaceContextPanelComponent, NoopAnimationsModule],
            providers: [
                {
                    provide: WorkspaceShellSearchSyncService,
                    useValue: { searchQuery },
                },
                {
                    provide: TranslateService,
                    useValue: {
                        instant: (key: string) => translations[key] ?? key,
                        get: (key: string) => of(translations[key] ?? key),
                        stream: (key: string) => of(translations[key] ?? key),
                        onLangChange: of(null),
                        onTranslationChange: of(null),
                        onDefaultLangChange: of(null),
                        currentLang: 'en',
                        defaultLang: 'en',
                    },
                },
                {
                    provide: XtreamStore,
                    useValue: xtreamStore,
                },
                {
                    provide: StalkerStore,
                    useValue: stalkerStore,
                },
                {
                    provide: Router,
                    useValue: router,
                },
                {
                    provide: MatDialog,
                    useValue: dialog,
                },
                {
                    // Root-provided in production; stubbed because the spec's
                    // Router mock has no `events` stream for the real service.
                    provide: WorkspaceShellContextDrawerService,
                    useValue: { close: jest.fn(), isOpen: drawerOpen },
                },
            ],
        }).compileComponents();

        fixture = TestBed.createComponent(WorkspaceContextPanelComponent);
        fixture.componentRef.setInput('context', {
            provider: 'xtreams',
            playlistId: 'playlist-1',
        });
    });

    it('renders loading meta and blocks xtream category clicks until counts are ready', () => {
        fixture.componentRef.setInput('section', 'live');
        fixture.detectChanges();

        const countPlaceholders = fixture.nativeElement.querySelectorAll(
            '.category-item .item-count--loading'
        );
        const categoryButtons = Array.from(
            fixture.nativeElement.querySelectorAll('.category-item')
        ) as HTMLButtonElement[];
        const status = fixture.nativeElement.querySelector(
            '.context-inline-status'
        ) as HTMLElement | null;
        const manageButton = fixture.nativeElement.querySelector(
            '[data-test-id="context-manage-categories"]'
        ) as HTMLButtonElement | null;

        expect(countPlaceholders).toHaveLength(2);
        expect(categoryButtons.every((button) => button.disabled)).toBe(true);
        expect(status?.textContent).toContain('Syncing live categories...');
        expect(status?.textContent).toContain(
            'Fetching playlist data from source...'
        );
        expect(manageButton?.disabled).toBe(true);

        categoryButtons[0]?.click();

        expect(xtreamStore.setSelectedItem).not.toHaveBeenCalled();
        expect(xtreamStore.setSelectedCategory).not.toHaveBeenCalled();
        expect(router.navigate).not.toHaveBeenCalled();
    });

    it('renders the category search and sort actions disabled while the categories load', () => {
        // Present from the skeleton on, so the header row keeps its width
        // when the categories arrive instead of growing by two buttons.
        const loaded = xtreamCategories();
        fixture.componentRef.setInput('section', 'vod');
        xtreamCategories.set([]);
        xtreamIsLoadingCategories.set(true);
        fixture.detectChanges();

        const actions = () =>
            Array.from(
                fixture.nativeElement.querySelectorAll('.rail-header__action')
            ) as HTMLButtonElement[];
        expect(actions()).toHaveLength(3);
        expect(actions().every((button) => button.disabled)).toBe(true);
        expect(fixture.componentInstance.focusTarget()).toBeNull();

        xtreamCategories.set(loaded);
        xtreamIsLoadingCategories.set(false);
        fixture.detectChanges();

        expect(actions()).toHaveLength(3);
        expect(actions()[0].disabled).toBe(false);
        expect(actions()[1].disabled).toBe(false);
        expect(fixture.componentInstance.focusTarget()).toBe(actions()[0]);
    });

    it('keeps local xtream loading states quiet when no import is running', () => {
        fixture.componentRef.setInput('section', 'vod');
        xtreamIsImporting.set(false);
        fixture.detectChanges();

        const countPlaceholders = fixture.nativeElement.querySelectorAll(
            '.category-item .item-count--loading'
        );
        const categoryButtons = Array.from(
            fixture.nativeElement.querySelectorAll('.category-item')
        ) as HTMLButtonElement[];
        const status = fixture.nativeElement.querySelector(
            '.context-inline-status'
        ) as HTMLElement | null;

        expect(countPlaceholders).toHaveLength(2);
        expect(categoryButtons.every((button) => button.disabled)).toBe(true);
        expect(status).toBeNull();
    });

    it('shows real counts and enables navigation once the selected xtream type is ready', () => {
        fixture.componentRef.setInput('section', 'vod');
        xtreamSelectedTypeContentState.set('ready');
        xtreamImportPhase.set(null);
        xtreamCategoryItemCounts.set(
            new Map([
                [1, 3],
                [2, 0],
            ])
        );
        fixture.detectChanges();

        const countTexts = Array.from(
            (fixture.nativeElement as HTMLElement).querySelectorAll(
                '.category-item .item-count'
            )
        ).map((element: Element) => element.textContent?.trim());
        const categoryButtons = Array.from(
            fixture.nativeElement.querySelectorAll('.category-item')
        ) as HTMLButtonElement[];
        const manageButton = fixture.nativeElement.querySelector(
            '[data-test-id="context-manage-categories"]'
        ) as HTMLButtonElement | null;

        expect(countTexts).toEqual(['3', '0']);
        expect(categoryButtons.every((button) => !button.disabled)).toBe(true);
        expect(manageButton?.disabled).toBe(false);

        categoryButtons[1]?.click();

        expect(xtreamStore.setSelectedItem).toHaveBeenCalledWith(null);
        expect(xtreamStore.setSelectedCategory).toHaveBeenCalledWith(2);
        expect(router.navigate).toHaveBeenCalledWith([
            '/workspace',
            'xtreams',
            'playlist-1',
            'vod',
            2,
        ]);

        // The first row stands for "no category": current until one is
        // picked, it carries the total and clears the selection.
        const allRow = () =>
            fixture.nativeElement.querySelector(
                '.category-all-row'
            ) as HTMLButtonElement;
        expect(allRow().getAttribute('aria-current')).toBe('true');
        expect(allRow().textContent).toContain('All Categories');
        expect(allRow().querySelector('.item-count')?.textContent).toContain(
            '3'
        );
        xtreamSelectedCategoryId.set(2);
        fixture.detectChanges();
        expect(allRow().getAttribute('aria-current')).toBeNull();

        allRow().click();

        expect(xtreamStore.setSelectedCategory).toHaveBeenLastCalledWith(null);
    });

    it('keeps xtream categories in server order by default and sorts them from the menu modes', () => {
        fixture.componentRef.setInput('section', 'vod');
        xtreamSelectedTypeContentState.set('ready');
        xtreamCategories.set([
            { id: 1, name: 'Sports' },
            { id: 2, name: 'Movies' },
            { id: 3, name: 'News' },
        ]);
        fixture.detectChanges();

        expect(getCategoryLabels(fixture)).toEqual([
            'Sports',
            'Movies',
            'News',
        ]);

        fixture.componentInstance.setCategorySortMode('name-asc');
        fixture.detectChanges();

        expect(getCategoryLabels(fixture)).toEqual([
            'Movies',
            'News',
            'Sports',
        ]);

        fixture.componentInstance.setCategorySortMode('name-desc');
        fixture.detectChanges();

        expect(getCategoryLabels(fixture)).toEqual([
            'Sports',
            'News',
            'Movies',
        ]);
        expect(localStorage.getItem(WORKSPACE_CATEGORY_SORT_STORAGE_KEY)).toBe(
            'name-desc'
        );
    });

    it.each([
        // Alpha's row is already fully visible: clicking it only stops
        // any in-flight scroll at the current position (scrollTop 500).
        { id: 7, name: 'Alpha', scroll: { behavior: 'instant', top: 500 } },
        // Zulu's row is below the fold: it is centred into view.
        { id: 8, name: 'Zulu', scroll: { behavior: 'smooth', top: 2420 } },
    ])(
        'reveals the selected local category $name when provider IDs collide after sorting',
        async ({ id, name, scroll }) => {
            fixture.componentRef.setInput('section', 'live');
            xtreamSelectedTypeContentState.set('ready');
            // SQLite IDs drive selection; provider IDs can belong to another row.
            xtreamCategories.set([
                { id: 8, xtream_id: 7, name: 'Zulu' },
                { id: 50, xtream_id: 500, name: 'Middle' },
                { id: 7, xtream_id: 8, name: 'Alpha' },
            ]);
            fixture.componentInstance.setCategorySortMode('name-asc');
            fixture.detectChanges();

            const container = fixture.nativeElement.querySelector(
                'app-workspace-context-category-view'
            ) as HTMLElement;
            Object.defineProperties(container, {
                clientHeight: { value: 400 },
                scrollHeight: { value: 3000 },
            });
            container.scrollTop = 500;
            container.getBoundingClientRect = () =>
                new DOMRect(0, 100, 200, 400);
            container.scrollTo = jest.fn();
            const rows = Array.from(
                container.querySelectorAll<HTMLButtonElement>('.category-item')
            );
            rows.forEach((row, index) => {
                row.getBoundingClientRect = () =>
                    new DOMRect(0, [300, 800, 2200][index], 200, 40);
            });
            const selected = rows.find((row) =>
                row.textContent?.includes(name)
            );
            if (!selected) throw new Error(`Missing category ${name}`);
            selected.click();
            expect(xtreamStore.setSelectedCategory).toHaveBeenCalledWith(id);
            xtreamSelectedCategoryId.set(id);
            fixture.detectChanges();
            await fixture.whenStable();

            expect(selected.getAttribute('aria-current')).toBe('true');
            expect(container.scrollTo).toHaveBeenCalledWith(scroll);
        }
    );

    it('shows the category sort mode as the sort action icon', () => {
        fixture.componentRef.setInput('section', 'vod');
        xtreamSelectedTypeContentState.set('ready');
        fixture.detectChanges();

        const sortButton = () =>
            fixture.nativeElement.querySelector(
                '[data-test-id="category-rail-sort"]'
            ) as HTMLButtonElement;

        expect(sortButton().getAttribute('aria-label')).toBe('Sort categories');
        expect(sortButton().textContent?.trim()).toBe('dns');

        fixture.componentInstance.setCategorySortMode('name-desc');
        fixture.detectChanges();

        expect(sortButton().textContent?.trim()).toBe('arrow_downward');
    });

    it('applies the category sort menu modes to stalker categories', () => {
        fixture.componentRef.setInput('context', {
            provider: 'stalker',
            playlistId: 'stalker-1',
        });
        fixture.componentRef.setInput('section', 'series');
        // The store names its every-item entry by a key, not a name.
        stalkerStore.getCategoryResource.set([
            {
                category_id: '*',
                category_name: '',
                labelKey: 'PORTALS.ALL_CATEGORIES',
            },
            { category_id: 'z', category_name: 'Zulu' },
            { category_id: 'a', category_name: 'Alpha' },
            { category_id: 'm', category_name: 'Movies' },
        ]);
        fixture.detectChanges();

        expect(getCategoryLabels(fixture)).toEqual([
            'All Categories',
            'Zulu',
            'Alpha',
            'Movies',
        ]);

        // The filter matches the label on screen, translated key included.
        fixture.componentInstance.categorySearchTerm.set('all c');
        fixture.detectChanges();
        expect(getCategoryLabels(fixture)).toEqual(['All Categories']);
        fixture.componentInstance.categorySearchTerm.set('');
        fixture.detectChanges();

        fixture.componentInstance.setCategorySortMode('name-asc');
        fixture.detectChanges();

        expect(getCategoryLabels(fixture)).toEqual([
            'All Categories',
            'Alpha',
            'Movies',
            'Zulu',
        ]);

        fixture.componentInstance.setCategorySortMode('name-desc');
        fixture.detectChanges();

        expect(getCategoryLabels(fixture)).toEqual([
            'All Categories',
            'Zulu',
            'Movies',
            'Alpha',
        ]);
    });

    it('shows per-genre count badges on stalker Live TV categories when the full list is cached', () => {
        fixture.componentRef.setInput('context', {
            provider: 'stalker',
            playlistId: 'stalker-1',
        });
        fixture.componentRef.setInput('section', 'itv');
        stalkerStore.getCategoryResource.set([
            { category_id: '*', category_name: 'All' },
            { category_id: '1', category_name: 'Documentary' },
            { category_id: '2', category_name: 'Sports' },
        ]);
        stalkerStore.itvFullListActive.set(true);
        stalkerStore.itvCategoryItemCounts.set(
            new Map<number, number>([
                [1, 190],
                [2, 38],
                [Number.NaN, 228],
            ])
        );
        fixture.detectChanges();

        const counts = Array.from(
            fixture.nativeElement.querySelectorAll('.category-item .item-count')
        ).map((el) => (el as HTMLElement).textContent?.trim());
        // "All" (NaN key → total), Documentary, Sports.
        expect(counts).toEqual(['228', '190', '38']);
    });

    it('omits the badge for censored stalker genres missing from the count map', () => {
        fixture.componentRef.setInput('context', {
            provider: 'stalker',
            playlistId: 'stalker-1',
        });
        fixture.componentRef.setInput('section', 'itv');
        stalkerStore.getCategoryResource.set([
            { category_id: '1', category_name: 'Documentary' },
            {
                category_id: '19',
                category_name: 'For adults',
                censored: true,
            } as never,
        ]);
        stalkerStore.itvFullListActive.set(true);
        // Censored genre 19 has no entry — its real count is unknown.
        stalkerStore.itvCategoryItemCounts.set(
            new Map<number, number>([[1, 190]])
        );
        fixture.detectChanges();

        const categoryButtons = Array.from(
            fixture.nativeElement.querySelectorAll('.category-item')
        ) as HTMLElement[];
        const documentary = categoryButtons.find((el) =>
            el.textContent?.includes('Documentary')
        );
        const adults = categoryButtons.find((el) =>
            el.textContent?.includes('For adults')
        );

        expect(
            documentary?.querySelector('.item-count')?.textContent
        ).toContain('190');
        expect(adults?.querySelector('.item-count')).toBeNull();
    });

    it('hides count badges for stalker categories without a cached full list (e.g. VOD)', () => {
        fixture.componentRef.setInput('context', {
            provider: 'stalker',
            playlistId: 'stalker-1',
        });
        fixture.componentRef.setInput('section', 'vod');
        stalkerStore.getCategoryResource.set([
            { category_id: '1', category_name: 'Action' },
        ]);
        stalkerStore.itvFullListActive.set(false);
        fixture.detectChanges();

        expect(
            fixture.nativeElement.querySelector('.category-item .item-count')
        ).toBeNull();
    });

    describe('folded categories rail', () => {
        let liveSidebarService: LiveLayoutSidebarStateService;

        beforeEach(() => {
            liveSidebarService = TestBed.inject(LiveLayoutSidebarStateService);
            liveSidebarService.setState('portal', 'expanded');
        });

        afterEach(() => {
            liveSidebarService.setState('portal', 'expanded');
        });

        function hideButton(): HTMLButtonElement | null {
            return fixture.nativeElement.querySelector(
                '[data-test-id="context-hide-categories"]'
            );
        }

        it('offers the hide-categories chevron on live sections of the sidebar and folds the rail', () => {
            fixture.componentRef.setInput('section', 'live');
            xtreamSelectedCategoryId.set(1);
            fixture.detectChanges();

            const button = hideButton();
            expect(button).not.toBeNull();
            expect(button?.getAttribute('aria-label')).toBe(
                'LAYOUT.HIDE_CATEGORIES'
            );

            button?.click();

            expect(liveSidebarService.stateOf('portal')()).toBe(
                'categories-hidden'
            );
        });

        it('withholds the chevron on a blocked Xtream portal, whose error view has no way back', () => {
            fixture.componentRef.setInput('section', 'live');
            xtreamIsContentBlocked.set(true);
            fixture.detectChanges();
            expect(hideButton()).toBeNull();

            xtreamIsContentBlocked.set(false);
            fixture.detectChanges();
            expect(hideButton()).not.toBeNull();
        });

        it('offers it for Stalker itv and radio too', () => {
            fixture.componentRef.setInput('context', {
                provider: 'stalker',
                playlistId: 'stalker-1',
            });
            fixture.componentRef.setInput('section', 'radio');
            stalkerStore.selectedCategoryId.set('12');
            fixture.detectChanges();

            expect(hideButton()).not.toBeNull();
        });

        it('withholds the chevron inside the open phone drawer, whose stylesheet ignores the folded state', () => {
            fixture.componentRef.setInput('section', 'live');
            xtreamSelectedCategoryId.set(1);
            drawerOpen.set(true);
            fixture.detectChanges();

            expect(hideButton()).toBeNull();
        });

        it('names the chevron as focus target, the first header action without one, and nothing while categories are absent', () => {
            fixture.componentRef.setInput('section', 'live');
            xtreamSelectedCategoryId.set(1);
            fixture.detectChanges();
            expect(fixture.componentInstance.focusTarget()).toBe(hideButton());

            // The chevron is withheld in the popover presentation, so the
            // search action stands in.
            fixture.componentRef.setInput('presentation', 'popover');
            fixture.detectChanges();
            expect(fixture.componentInstance.focusTarget()).toBe(
                fixture.nativeElement.querySelector('.rail-header__action')
            );

            // Nothing loaded yet: no control at all, the caller falls back.
            xtreamCategories.set([]);
            fixture.detectChanges();
            expect(fixture.componentInstance.focusTarget()).toBeNull();
        });

        it('offers the chevron on the live root too, so "All Items" can fold the rail', () => {
            fixture.componentRef.setInput('section', 'live');
            xtreamSelectedCategoryId.set(null);
            fixture.detectChanges();

            expect(hideButton()).not.toBeNull();

            hideButton()?.click();
            expect(liveSidebarService.stateOf('portal')()).toBe(
                'categories-hidden'
            );
        });

        it('offers the chevron on the Stalker live root, with or without the all-items entry selected', () => {
            fixture.componentRef.setInput('context', {
                provider: 'stalker',
                playlistId: 'stalker-1',
            });
            fixture.componentRef.setInput('section', 'itv');

            for (const selected of [null, '*']) {
                stalkerStore.selectedCategoryId.set(selected);
                fixture.detectChanges();
                expect(hideButton()).not.toBeNull();
            }
        });

        it('folds a VOD rail through the catalog fold, not the live panels', () => {
            const fold = TestBed.inject(CatalogCategoriesFoldService);
            const hide = jest.spyOn(fold, 'hide').mockImplementation();
            fixture.componentRef.setInput('section', 'vod');
            xtreamSelectedCategoryId.set(1);
            fixture.detectChanges();
            // No catalog title on screen (a title's own page): no way back.
            expect(hideButton()).toBeNull();
            fold.registerDropdownHost();
            fixture.detectChanges();
            hideButton()?.click();
            expect(hide).toHaveBeenCalledTimes(1);
            expect(liveSidebarService.stateOf('portal')()).toBe('expanded');
        });

        it('renders no chevron in the popover presentation, whose footer restores the rail instead', () => {
            fixture.componentRef.setInput('section', 'live');
            fixture.componentRef.setInput('presentation', 'popover');
            xtreamSelectedCategoryId.set(1);
            fixture.detectChanges();

            expect(hideButton()).toBeNull();
        });

        it('shares the category sort with a second (popover) instance of the panel', () => {
            fixture.componentRef.setInput('section', 'live');
            xtreamSelectedCategoryId.set(1);
            fixture.detectChanges();
            fixture.componentInstance.setCategorySortMode('name-desc');

            const popover = TestBed.createComponent(
                WorkspaceContextPanelComponent
            );
            popover.componentRef.setInput('context', {
                provider: 'xtreams',
                playlistId: 'playlist-1',
            });
            popover.componentRef.setInput('section', 'live');
            popover.componentRef.setInput('presentation', 'popover');
            popover.detectChanges();
            expect(popover.componentInstance.categorySortMode()).toBe(
                'name-desc'
            );

            popover.componentInstance.setCategorySortMode('name-asc');
            expect(fixture.componentInstance.categorySortMode()).toBe(
                'name-asc'
            );
            popover.destroy();
        });

        it('keeps the live-TV column keyboard contract out of the popover', () => {
            fixture.componentRef.setInput('section', 'live');
            xtreamSelectedCategoryId.set(1);
            xtreamSelectedTypeContentState.set('ready');
            fixture.detectChanges();
            expect(
                fixture.nativeElement.querySelector('#portal-categories')
            ).not.toBeNull();

            fixture.componentRef.setInput('presentation', 'popover');
            fixture.detectChanges();
            expect(
                fixture.nativeElement.querySelector('#portal-categories')
            ).toBeNull();

            // ArrowRight on the selected category must not reach the
            // background channels pane from inside the dialog.
            const pane = document.createElement('div');
            pane.id = 'live-channels';
            pane.tabIndex = -1;
            document.body.appendChild(pane);
            pane.checkVisibility = () => true;
            try {
                const selected = fixture.nativeElement.querySelector(
                    '.category-item[aria-current="true"]'
                ) as HTMLButtonElement;
                selected.focus();
                const event = new KeyboardEvent('keydown', {
                    key: 'ArrowRight',
                    bubbles: true,
                    cancelable: true,
                });
                selected.dispatchEvent(event);

                expect(event.defaultPrevented).toBe(false);
                expect(document.activeElement).toBe(selected);
            } finally {
                pane.remove();
            }
        });

        it('reports a category selection so a popover host can close', () => {
            fixture.componentRef.setInput('section', 'live');
            xtreamSelectedTypeContentState.set('ready');
            fixture.detectChanges();
            const selected = jest.fn();
            fixture.componentInstance.categorySelected.subscribe(selected);

            const categoryButtons = Array.from(
                fixture.nativeElement.querySelectorAll('.category-item')
            ) as HTMLButtonElement[];
            categoryButtons[1]?.click();

            expect(selected).toHaveBeenCalledTimes(1);
        });
    });

    it('preserves the active xtream live item when switching live categories', () => {
        fixture.componentRef.setInput('section', 'live');
        xtreamSelectedTypeContentState.set('ready');
        fixture.detectChanges();

        const categoryButtons = Array.from(
            fixture.nativeElement.querySelectorAll('.category-item')
        ) as HTMLButtonElement[];

        categoryButtons[1]?.click();

        expect(xtreamStore.setSelectedCategory).toHaveBeenCalledWith(2);
        expect(xtreamStore.setSelectedItem).not.toHaveBeenCalled();
        expect(router.navigate).not.toHaveBeenCalled();
    });

    it('updates the live category URL without clearing playback when already deep linked', () => {
        fixture.componentRef.setInput('section', 'live');
        router.routerState.snapshot.root = createRouteSnapshot(null, false, [
            createRouteSnapshot('live/:categoryId', true),
        ]);
        xtreamSelectedTypeContentState.set('ready');
        fixture.detectChanges();

        const categoryButtons = Array.from(
            fixture.nativeElement.querySelectorAll('.category-item')
        ) as HTMLButtonElement[];

        categoryButtons[1]?.click();

        expect(xtreamStore.setSelectedCategory).toHaveBeenCalledWith(2);
        expect(xtreamStore.setSelectedItem).not.toHaveBeenCalled();
        expect(router.navigate).toHaveBeenCalledWith(
            ['/workspace', 'xtreams', 'playlist-1', 'live', 2],
            {
                queryParamsHandling: 'preserve',
                replaceUrl: true,
            }
        );
    });

    it('clears the xtream category and keeps the pending search when the selected category is clicked again', () => {
        fixture.componentRef.setInput('section', 'vod');
        xtreamSelectedTypeContentState.set('ready');
        xtreamSelectedCategoryId.set(2);
        searchQuery.set('pending query');
        fixture.detectChanges();

        fixture.componentInstance.onXtreamCategoryClicked({ id: 2 });

        expect(xtreamStore.setSelectedCategory).toHaveBeenCalledWith(null);
        expect(xtreamStore.setSelectedItem).toHaveBeenCalledWith(null);
        expect(router.navigate).toHaveBeenCalledWith(
            ['/workspace', 'xtreams', 'playlist-1', 'vod'],
            {
                info: 'clear-category-scope',
                queryParamsHandling: 'merge',
                queryParams: { q: 'pending query' },
            }
        );
    });

    it('returns a deep-linked xtream live category to the live root with the pending search', () => {
        fixture.componentRef.setInput('section', 'live');
        router.routerState.snapshot.root = createRouteSnapshot(null, false, [
            createRouteSnapshot('live/:categoryId', true),
        ]);
        xtreamSelectedTypeContentState.set('ready');
        xtreamSelectedCategoryId.set(2);
        searchQuery.set('pending query');
        fixture.detectChanges();

        fixture.componentInstance.onXtreamCategoryClicked({ id: 2 });

        expect(xtreamStore.setSelectedCategory).toHaveBeenCalledWith(null);
        expect(xtreamStore.setSelectedItem).not.toHaveBeenCalled();
        expect(router.navigate).toHaveBeenCalledWith(
            ['/workspace', 'xtreams', 'playlist-1', 'live'],
            {
                info: 'clear-category-scope',
                queryParamsHandling: 'merge',
                queryParams: { q: 'pending query' },
                replaceUrl: true,
            }
        );
    });

    it('resets the stalker category to all items when the selected category is clicked again', () => {
        fixture.componentRef.setInput('context', {
            provider: 'stalker',
            playlistId: 'stalker-1',
        });
        fixture.componentRef.setInput('section', 'vod');
        stalkerStore.selectedCategoryId.set('1');
        fixture.detectChanges();

        fixture.componentInstance.onStalkerCategoryClicked({
            category_id: '1',
        });

        expect(stalkerStore.setSelectedCategory).toHaveBeenCalledWith('*');
        expect(stalkerStore.setPage).toHaveBeenCalledWith(0);
        expect(stalkerStore.clearSelectedItem).toHaveBeenCalled();
    });

    it('labels Stalker radio categories and keeps the playing station on a category click', () => {
        fixture.componentRef.setInput('context', {
            provider: 'stalker',
            playlistId: 'stalker-1',
        });
        fixture.componentRef.setInput('section', 'radio');
        stalkerStore.getCategoryResource.set([
            { category_id: '*', category_name: 'All radio' },
        ]);
        fixture.detectChanges();

        const title = fixture.nativeElement.querySelector(
            '.rail-header__title'
        ) as HTMLElement;
        const categoryButton = fixture.nativeElement.querySelector(
            '.category-item'
        ) as HTMLButtonElement;

        expect(title.textContent).toContain('Radio Categories');

        categoryButton.click();

        expect(stalkerStore.setSelectedCategory).toHaveBeenCalledWith('*');
        expect(stalkerStore.setPage).toHaveBeenCalledWith(0);
        // The radio layout renders its audio player only while the store has
        // a selected item — clearing it here would silence the station.
        expect(stalkerStore.clearSelectedItem).not.toHaveBeenCalled();
        expect(router.navigate).not.toHaveBeenCalled();
    });

    it('preserves the playing Stalker ITV channel when switching live categories', () => {
        // Regression: the click handler used to clearSelectedItem() for every
        // Stalker section. The live layout gates its player on selectedItem,
        // so a category switch in the sidebar stopped a channel the user never
        // switched away from — unlike Xtream live (#936) and M3U groups.
        fixture.componentRef.setInput('context', {
            provider: 'stalker',
            playlistId: 'stalker-1',
        });
        fixture.componentRef.setInput('section', 'itv');
        stalkerStore.getCategoryResource.set([
            { category_id: '*', category_name: 'All channels' },
            { category_id: '7', category_name: 'Sports' },
        ]);
        fixture.detectChanges();

        const categoryButtons = Array.from(
            fixture.nativeElement.querySelectorAll('.category-item')
        ) as HTMLButtonElement[];

        categoryButtons[1]?.click();

        expect(stalkerStore.setSelectedCategory).toHaveBeenCalledWith('7');
        expect(stalkerStore.setPage).toHaveBeenCalledWith(0);
        expect(stalkerStore.clearSelectedItem).not.toHaveBeenCalled();
        expect(router.navigate).not.toHaveBeenCalled();
    });

    it('still closes the open Stalker detail when switching VOD categories', () => {
        // VOD/series category clicks navigate to a list route, so the open
        // detail must be dropped there — the live exemption is deliberate and
        // narrow.
        fixture.componentRef.setInput('context', {
            provider: 'stalker',
            playlistId: 'stalker-1',
        });
        fixture.componentRef.setInput('section', 'vod');
        stalkerStore.getCategoryResource.set([
            { category_id: '*', category_name: 'All movies' },
            { category_id: '7', category_name: 'Action' },
        ]);
        fixture.detectChanges();

        const categoryButtons = Array.from(
            fixture.nativeElement.querySelectorAll('.category-item')
        ) as HTMLButtonElement[];

        categoryButtons[1]?.click();

        expect(stalkerStore.setSelectedCategory).toHaveBeenCalledWith('7');
        expect(stalkerStore.clearSelectedItem).toHaveBeenCalled();
        expect(router.navigate).toHaveBeenCalledWith([
            '/workspace',
            'stalker',
            'stalker-1',
            'vod',
            '7',
        ]);
    });

    describe('Stalker category error description', () => {
        afterEach(() => {
            stalkerStore.isCategoryResourceFailed.set(false as never);
        });

        it('leads with the remedy for a device conflict', () => {
            // The portal blames the hardware ("Your STB is damaged"), which
            // is the opposite of actionable — the explanation has to come
            // first, with the portal's own words kept after it.
            stalkerStore.isCategoryResourceFailed.set(
                new StalkerPortalError(
                    'device-conflict',
                    'device conflict - device_id mismatch — Your STB is damaged.'
                ) as never
            );

            expect(
                fixture.componentInstance.stalkerCategoryErrorDescription()
            ).toBe(
                'PORTALS.ERROR_VIEW.STALKER_DEVICE_CONFLICT device conflict - device_id mismatch — Your STB is damaged.'
            );
        });

        it('offers Retry, which asks the portal for the categories again', () => {
            stalkerStore.reloadCategories.mockClear();
            stalkerStore.isCategoryResourceFailed.set(
                new Error('Invalid categories response') as never
            );
            fixture.componentRef.setInput('context', {
                provider: 'stalker',
                playlistId: 'stalker-1',
            });
            fixture.componentRef.setInput('section', 'itv');
            fixture.detectChanges();

            const retry = fixture.nativeElement.querySelector(
                'app-state-view[data-state-variant="error"] [data-state-action="retry"]'
            ) as HTMLButtonElement | null;
            expect(retry).not.toBeNull();
            retry?.click();
            expect(stalkerStore.reloadCategories).toHaveBeenCalledTimes(1);
        });

        it('still relays any other refusal verbatim', () => {
            stalkerStore.isCategoryResourceFailed.set(
                new StalkerPortalError('blocked', 'Account disabled') as never
            );

            expect(
                fixture.componentInstance.stalkerCategoryErrorDescription()
            ).toBe('Account disabled');
        });
    });

    it('offers the unlock row in fail-closed mode, when no locked ids are known', () => {
        const parentalLock = TestBed.inject(ParentalLockService);
        Object.defineProperty(parentalLock, 'withholdsEverything', {
            configurable: true,
            value: signal(true),
        });
        fixture.componentRef.setInput('context', {
            provider: 'stalker',
            playlistId: 'stalker-1',
        });
        fixture.componentRef.setInput('section', 'itv');
        fixture.detectChanges();

        expect(fixture.componentInstance.withheldCategoryCount()).toBe(0);
        expect(
            fixture.nativeElement.querySelector(
                '[data-test-id="context-locked-categories"]'
            )
        ).not.toBeNull();
    });

    it('keeps stale ready counts from opening another Xtream source', () => {
        fixture.componentRef.setInput('section', 'vod');
        xtreamSelectedTypeContentState.set('ready');
        const canManage = fixture.componentInstance.canManageXtreamCategories;
        xtreamStore.currentPlaylist.set(null);
        expect(canManage()).toBe(false);
        xtreamStore.currentPlaylist.set({ id: 'other' });
        expect(canManage()).toBe(false);
    });

    it('opens no Xtream category dialog when the route changed while the PIN was asked', async () => {
        fixture.componentRef.setInput('context', {
            provider: 'xtreams',
            playlistId: 'xtream-1',
        });
        fixture.componentRef.setInput('section', 'vod');
        fixture.detectChanges();
        const component = fixture.componentInstance;
        Object.defineProperty(component, 'canManageXtreamCategories', {
            configurable: true,
            value: () => true,
        });
        const parentalLock = TestBed.inject(ParentalLockService);
        jest.spyOn(parentalLock, 'requestUnlock').mockImplementation(
            async () => {
                fixture.componentRef.setInput('context', {
                    provider: 'xtreams',
                    playlistId: 'xtream-2',
                });
                return true;
            }
        );
        component.loadXtreamCategoryDialog = jest.fn(
            async () => class DialogStub {}
        );

        await component.openManageCategories();

        expect(component.loadXtreamCategoryDialog).not.toHaveBeenCalled();
        expect(dialog.open).not.toHaveBeenCalled();
    });

    it.each([
        { desktop: false, linked: false, switched: false },
        { desktop: true, linked: false, switched: false },
        { desktop: true, linked: true, switched: false },
        { desktop: true, linked: true, switched: true },
    ])(
        'refreshes the original catalog after saving categories ($desktop, $linked, $switched)',
        async ({ desktop, linked, switched }) => {
            fixture.componentRef.setInput('section', 'live');
            xtreamSelectedTypeContentState.set('ready');
            fixture.detectChanges();
            const component = fixture.componentInstance;
            jest.spyOn(
                TestBed.inject(RuntimeCapabilitiesService),
                'supportsXtreamSqliteDataSource',
                'get'
            ).mockReturnValue(desktop);
            jest.spyOn(
                TestBed.inject(ParentalLockService),
                'requestUnlock'
            ).mockResolvedValue(true);
            component.loadXtreamCategoryDialog = async () =>
                class DialogStub {};
            const saved = linked ? { remoteSelectionSaved: true } : true;
            dialog.open.mockReturnValueOnce({ afterClosed: () => of(saved) });
            const activity = TestBed.inject(SourceActivityService);
            const whenIdle = jest.spyOn(activity, 'runWhenIdle');
            const release = activity.begin(['playlist-1']);
            try {
                await component.openManageCategories();
                const isCurrent = dialog.open.mock.calls[0][1].data.isCurrent;
                expect(isCurrent()).toBe(true);
                expect(xtreamStore.reloadCategories).toHaveBeenCalledTimes(
                    desktop ? 0 : 1
                );
                if (switched) {
                    fixture.componentRef.setInput('context', {
                        provider: 'xtreams',
                        playlistId: 'xtream-2',
                    });
                    expect(isCurrent()).toBe(false);
                } else if (!desktop) {
                    setActivePersonalScope(
                        'profile:aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
                    );
                    setActivePersonalScope('shared');
                    expect(isCurrent()).toBe(false);
                }
            } finally {
                release();
            }
            if (desktop) await whenIdle.mock.results[0].value;

            expect(xtreamStore.reloadCategories).toHaveBeenCalledTimes(
                switched ? 0 : 1
            );
            expect(xtreamStore.reloadCachedContent).toHaveBeenCalledTimes(
                switched || (desktop && !linked) ? 0 : 1
            );

            expect(dialog.open).toHaveBeenCalledWith(
                expect.any(Function),
                expect.objectContaining({
                    width: '560px',
                    maxWidth: 'calc(100vw - 32px)',
                })
            );
        }
    );

    describe('Stalker category editor', () => {
        function enableLock(): void {
            const parentalLock = TestBed.inject(ParentalLockService);
            Object.defineProperty(parentalLock, 'enabled', {
                configurable: true,
                value: signal(true),
            });
            Object.defineProperty(parentalLock, 'active', {
                configurable: true,
                value: signal(false),
            });
            jest.spyOn(parentalLock, 'requestUnlock').mockResolvedValue(true);
            jest.spyOn(parentalLock, 'ensureLocksReadable').mockResolvedValue(
                true
            );
        }

        it('opens with all real categories after the PIN gate', async () => {
            enableLock();
            fixture.componentRef.setInput('context', {
                provider: 'stalker',
                playlistId: 'stalker-1',
            });
            fixture.componentRef.setInput('section', 'itv');
            fixture.detectChanges();
            const component = fixture.componentInstance;
            component.loadStalkerCategoryDialog = jest.fn(
                async () => class DialogStub {}
            );

            await component.openManageStalkerCategories();

            expect(dialog.open).toHaveBeenCalledWith(
                expect.any(Function),
                expect.objectContaining({
                    data: {
                        playlistId: 'stalker-1',
                        contentType: 'itv',
                        hiddenIds: ['1'],
                        itemCounts: undefined,
                        categories: [
                            { category_id: '1', category_name: 'News' },
                        ],
                    },
                    maxWidth: 'calc(100vw - 32px)',
                })
            );
        });

        it.each(['itv', 'radio', 'vod', 'series'])(
            'opens %s with locks off and an empty visible rail',
            async (section) => {
                const lock = TestBed.inject(ParentalLockService);
                jest.spyOn(lock, 'requestUnlock').mockResolvedValue(true);
                const readLocks = jest.spyOn(lock, 'ensureLocksReadable');
                fixture.componentRef.setInput('context', {
                    provider: 'stalker',
                    playlistId: 'stalker-1',
                });
                fixture.componentRef.setInput('section', section);
                stalkerStore.selectedContentType.set(section);
                fixture.detectChanges();
                const component = fixture.componentInstance;
                component.loadStalkerCategoryDialog = jest.fn(
                    async () => class DialogStub {}
                );
                expect(
                    fixture.nativeElement.querySelector(
                        '[data-test-id="context-manage-categories"]'
                    ).disabled
                ).toBe(false);
                await component.openManageStalkerCategories();
                expect(readLocks).not.toHaveBeenCalled();
                expect(dialog.open).toHaveBeenCalledWith(
                    expect.any(Function),
                    expect.objectContaining({
                        data: expect.objectContaining({
                            contentType: section,
                            categories: [
                                { category_id: '1', category_name: 'News' },
                            ],
                        }),
                    })
                );
            }
        );

        it('opens nothing when the route changed while the PIN was asked', async () => {
            enableLock();
            fixture.componentRef.setInput('context', {
                provider: 'stalker',
                playlistId: 'stalker-1',
            });
            fixture.componentRef.setInput('section', 'itv');
            fixture.detectChanges();
            const parentalLock = TestBed.inject(ParentalLockService);
            jest.spyOn(parentalLock, 'requestUnlock').mockImplementation(
                async () => {
                    fixture.componentRef.setInput('context', {
                        provider: 'xtreams',
                        playlistId: 'xtream-2',
                    });
                    return true;
                }
            );
            const component = fixture.componentInstance;
            component.loadStalkerCategoryDialog = jest.fn(
                async () => class DialogStub {}
            );

            await component.openManageStalkerCategories();

            expect(component.loadStalkerCategoryDialog).not.toHaveBeenCalled();
            expect(dialog.open).not.toHaveBeenCalled();
        });

        it('opens nothing while the lock store cannot be read', async () => {
            enableLock();
            jest.spyOn(
                TestBed.inject(ParentalLockService),
                'ensureLocksReadable'
            ).mockResolvedValue(false);
            fixture.componentRef.setInput('context', {
                provider: 'stalker',
                playlistId: 'stalker-1',
            });
            fixture.componentRef.setInput('section', 'itv');
            fixture.detectChanges();
            const component = fixture.componentInstance;
            component.loadStalkerCategoryDialog = jest.fn(
                async () => class DialogStub {}
            );

            await component.openManageStalkerCategories();

            expect(dialog.open).not.toHaveBeenCalled();
        });

        it('opens nothing when the route changed during the lazy import', async () => {
            enableLock();
            fixture.componentRef.setInput('context', {
                provider: 'stalker',
                playlistId: 'stalker-1',
            });
            fixture.componentRef.setInput('section', 'itv');
            fixture.detectChanges();
            const component = fixture.componentInstance;
            component.loadStalkerCategoryDialog = jest.fn(async () => {
                fixture.componentRef.setInput('context', {
                    provider: 'stalker',
                    playlistId: 'stalker-2',
                });
                return class DialogStub {};
            });

            await component.openManageStalkerCategories();

            expect(dialog.open).not.toHaveBeenCalled();
        });
    });
});
