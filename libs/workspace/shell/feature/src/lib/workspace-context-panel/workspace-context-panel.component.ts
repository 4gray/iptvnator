import {
    Type,
    Component,
    computed,
    DestroyRef,
    effect,
    inject,
    input,
    output,
    signal,
    viewChild,
    ElementRef,
    ChangeDetectionStrategy,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatIconButton } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIcon } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltip } from '@angular/material/tooltip';
import { Router } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { asStalkerPortalError } from '@iptvnator/portal/stalker/data-access';
import { StalkerStore } from '@iptvnator/portal/stalker/data-access/store';
import {
    LiveLayoutSidebarStateService,
    PortalCategorySortMode,
    PortalCategorySortStateService,
    sortPortalCategoryItems,
} from '@iptvnator/portal/shared/util';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access/store';
import {
    ParentalLockService,
    RuntimeCapabilitiesService,
    SourceActivityService,
    injectTranslationTick,
} from '@iptvnator/services';
import {
    toParentalLockStalkerCategoryType,
    toParentalLockXtreamCategoryType,
} from '@iptvnator/shared/interfaces';
import {
    CategoryLockMenuComponent,
    MenuItemRadioCheckDirective,
    MenuItemRadioDirective,
} from '@iptvnator/ui/components';
import {
    WorkspaceCategoryViewItem,
    WorkspaceContextCategoryViewComponent,
} from './components/workspace-context-category-view.component';
import {
    CategoryLockTarget,
    WorkspaceCategoryLockActionService,
} from './workspace-category-lock-action.service';
import { isCategorySkeletonVisible } from './workspace-context-panel-loading.utils';
import {
    clearCategoryScope,
    hasActiveLiveCategoryRoute,
} from './workspace-context-panel-route.utils';
import { WorkspaceShellContextDrawerService } from '@iptvnator/workspace/shell/util';
import { foldSearchText } from '@iptvnator/shared/interfaces';
import { dialogSize } from '@iptvnator/ui/dialog/dialog-size';
import { StateViewComponent } from '@iptvnator/ui/state';
import { WorkspaceShellSearchSyncService } from '../workspace-shell/services/workspace-shell-search-sync.service';

type WorkspaceProvider = 'xtreams' | 'stalker' | 'playlists';

interface WorkspaceContextRoute {
    provider: WorkspaceProvider;
    playlistId: string;
}

interface XtreamCategoryLike {
    id?: number | string;
    category_id?: number | string;
}

interface WorkspaceCategoryLike {
    readonly category_id?: string | number;
    readonly category_name?: string;
    readonly id?: string | number;
    readonly labelKey?: string;
    readonly name?: string;
}

@Component({
    selector: 'app-workspace-context-panel',
    imports: [
        CategoryLockMenuComponent,
        MatIconButton,
        MatIcon,
        MatMenuModule,
        MatTooltip,
        MenuItemRadioCheckDirective,
        MenuItemRadioDirective,
        TranslatePipe,
        WorkspaceContextCategoryViewComponent,
        StateViewComponent,
    ],
    templateUrl: './workspace-context-panel.component.html',
    changeDetection: ChangeDetectionStrategy.OnPush,
    styleUrl: './workspace-context-panel.component.scss',
})
export class WorkspaceContextPanelComponent {
    private readonly router = inject(Router);
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly sourceActivity = inject(SourceActivityService);
    private readonly xtreamStore = inject(XtreamStore);
    private readonly stalkerStore = inject(StalkerStore);
    private readonly searchSync = inject(WorkspaceShellSearchSyncService);
    private readonly dialog = inject(MatDialog);
    private readonly destroyRef = inject(DestroyRef);
    private readonly translate = inject(TranslateService);
    /**
     * Computeds below that call `translate.instant` (or filter by a
     * translated label) read this, so a runtime language switch re-runs them
     * instead of keeping the text of the language they first ran in.
     */
    private readonly languageTick = injectTranslationTick();
    // Root-provided; optional keeps standalone unit tests light. Only relevant
    // when the panel renders as the phone drawer. Some selections here (e.g.
    // Stalker ITV/radio) update the store without navigating, so the drawer's
    // NavigationEnd auto-close never fires for them.
    private readonly contextDrawer = inject(
        WorkspaceShellContextDrawerService,
        {
            optional: true,
        }
    );
    private readonly liveSidebarState = inject(LiveLayoutSidebarStateService);
    private readonly parentalLock = inject(ParentalLockService);
    private readonly categoryLockAction = inject(
        WorkspaceCategoryLockActionService
    );
    private readonly categoryLockMenu =
        viewChild<CategoryLockMenuComponent>('categoryLockMenu');
    private categoryLockTarget: CategoryLockTarget | null = null;

    readonly context = input.required<WorkspaceContextRoute>();
    readonly section = input.required<string>();
    /**
     * `sidebar` is the in-flow shell rail and offers the "hide categories"
     * chevron on live sections; `popover` is the same panel stamped into the
     * live categories dropdown while that rail is folded, where the chevron
     * would be meaningless (the popover's own footer restores the rail).
     */
    readonly presentation = input<'sidebar' | 'popover'>('sidebar');
    /** A category was picked; the popover host closes on it. */
    readonly categorySelected = output<void>();

    readonly isLiveSection = computed(() => {
        const section = this.section();
        return (
            (this.context().provider === 'xtreams' && section === 'live') ||
            (this.context().provider === 'stalker' &&
                (section === 'itv' || section === 'radio'))
        );
    });
    // Every live view carries its own way back (the channels header or the
    // all-items header). Not in the open phone drawer: its stylesheet ignores
    // the folded state, so the tap would change nothing visible while
    // persisting a preference that only bites once the window is wide again.
    // Nor on a blocked Xtream portal, whose error view has no way back and
    // keeps the rail unfolded (the fold would only apply after a retry).
    readonly canHideCategories = computed(
        () =>
            this.presentation() === 'sidebar' &&
            this.isLiveSection() &&
            !this.contextDrawer?.isOpen() &&
            !(
                this.context().provider === 'xtreams' &&
                this.xtreamStore.isContentBlocked()
            )
    );
    private readonly hideCategoriesButton = viewChild('hideCategoriesButton', {
        read: ElementRef<HTMLElement>,
    });
    private readonly firstHeaderAction = viewChild('firstHeaderAction', {
        read: ElementRef<HTMLElement>,
    });

    readonly isXtreamCategories = computed(
        () =>
            this.context().provider === 'xtreams' &&
            (this.section() === 'vod' ||
                this.section() === 'series' ||
                this.section() === 'live')
    );
    readonly isStalkerCategories = computed(
        () =>
            this.context().provider === 'stalker' &&
            (this.section() === 'vod' ||
                this.section() === 'series' ||
                this.section() === 'itv' ||
                this.section() === 'radio')
    );

    readonly xtreamCategories = this.xtreamStore.getCategoriesBySelectedType;
    readonly xtreamCategoryItemCounts = this.xtreamStore.getCategoryItemCounts;
    readonly xtreamSelectedCategoryId = this.xtreamStore.selectedCategoryId;
    readonly xtreamSelectedTypeContentState =
        this.xtreamStore.selectedTypeContentState;
    readonly xtreamSelectedTypeContentReady =
        this.xtreamStore.selectedTypeContentReady;
    readonly xtreamSelectedTypeCountsReady =
        this.xtreamStore.selectedTypeCountsReady;
    readonly isXtreamImporting = this.xtreamStore.isImporting;
    readonly xtreamImportPhase = this.xtreamStore.currentImportPhase;
    readonly isXtreamCategoryLoading = computed(() =>
        isCategorySkeletonVisible({
            active: this.isXtreamCategories(),
            loading: this.xtreamStore.isLoadingCategories(),
            blocked: this.xtreamStore.isContentBlocked(),
            categoryCount: this.xtreamCategories().length,
        })
    );
    readonly isXtreamCategoryInteractionEnabled = computed(
        () =>
            !this.isXtreamCategoryLoading() &&
            this.xtreamSelectedTypeContentReady()
    );
    readonly xtreamCountDisplayMode = computed<'loading' | 'ready'>(() =>
        this.isXtreamCategoryInteractionEnabled() ? 'ready' : 'loading'
    );
    readonly canManageXtreamCategories = computed(
        () => this.isXtreamCategories() && this.xtreamSelectedTypeCountsReady()
    );
    readonly canManageStalkerCategories = computed(
        () =>
            this.isStalkerCategories() &&
            this.stalkerStore.currentPlaylist()?._id ===
                this.context().playlistId &&
            this.stalkerStore.selectedContentType() === this.section() &&
            !this.isStalkerCategoryLoading() &&
            !this.isStalkerCategoryFailed()
    );
    /**
     * Locked categories of the current section that are currently withheld.
     * The rail shows one row for them so the parent can unlock from here;
     * their names never reach the rail while locked.
     */
    readonly withheldCategoryCount = computed(() => {
        this.parentalLock.version();
        if (!this.parentalLock.active()) {
            return 0;
        }
        const playlistId = this.context().playlistId;
        if (this.isXtreamCategories()) {
            const type = toParentalLockXtreamCategoryType(this.section());
            return type
                ? this.parentalLock.lockedXtreamIds(playlistId, type).length
                : 0;
        }
        if (this.isStalkerCategories()) {
            const type = toParentalLockStalkerCategoryType(this.section());
            return type
                ? this.parentalLock.lockedStalkerIds(playlistId, type).length
                : 0;
        }
        return 0;
    });
    /**
     * Fail-closed mode (the lock store could not be read): every category
     * is withheld, but which ones are locked is unknown, so the count above
     * is zero. The rail still offers the unlock row, without a count.
     */
    readonly withholdsAllCategories = computed(
        () =>
            (this.isXtreamCategories() || this.isStalkerCategories()) &&
            this.parentalLock.withholdsEverything()
    );
    readonly xtreamStatusText = computed(() => {
        this.languageTick();
        if (
            !this.isXtreamCategories() ||
            this.isXtreamCategoryLoading() ||
            !this.isXtreamImporting() ||
            this.xtreamSelectedTypeContentState() !== 'loading'
        ) {
            return '';
        }

        const syncLabel = this.translate.instant(
            this.getXtreamSyncLabelKey(this.section())
        );
        const phaseKey = this.getXtreamImportPhaseLabelKey(
            this.xtreamImportPhase()
        );
        const phaseLabel = phaseKey ? this.translate.instant(phaseKey) : '';

        return phaseLabel ? `${syncLabel} ${phaseLabel}` : syncLabel;
    });

    readonly stalkerCategories = this.stalkerStore.getCategoryResource;
    readonly stalkerSelectedCategoryId = this.stalkerStore.selectedCategoryId;
    readonly isStalkerCategoryLoading =
        this.stalkerStore.isCategoryResourceLoading;
    readonly isStalkerCategoryFailed =
        this.stalkerStore.isCategoryResourceFailed;

    /** Asks the portal for the section's categories again after a failure. */
    retryStalkerCategories(): void {
        this.stalkerStore.reloadCategories();
    }
    /**
     * When category loading failed because the portal refused the session,
     * the portal's own explanation (msg/block_msg or the documented
     * plain-text failure body) replaces the generic hint; a login-required
     * refusal gets its own actionable text.
     */
    readonly stalkerCategoryErrorDescription = computed(() => {
        this.languageTick();
        const portalError = asStalkerPortalError(
            this.isStalkerCategoryFailed()
        );
        // Device conflicts are the exception to "the portal explains itself":
        // its own wording blames the hardware, so the actionable sentence
        // leads and the portal's text follows it.
        if (portalError?.kind === 'device-conflict') {
            const hint = this.translate.instant(
                'PORTALS.ERROR_VIEW.STALKER_DEVICE_CONFLICT'
            );
            return portalError.portalText
                ? `${hint} ${portalError.portalText}`
                : hint;
        }
        if (portalError?.portalText) {
            return portalError.portalText;
        }
        if (portalError?.kind === 'login-required') {
            return this.translate.instant(
                'PORTALS.ERROR_VIEW.STALKER_LOGIN_REQUIRED'
            );
        }
        return this.translate.instant(
            'WORKSPACE.CONTEXT.LOAD_CATEGORIES_ERROR_HINT'
        );
    });
    // Category count badges are only available for Stalker Live TV, where the
    // full channel list is cached — VOD/series/radio still page lazily, so
    // their per-category totals are unknown.
    readonly stalkerCategoryItemCounts =
        this.stalkerStore.itvCategoryItemCounts;
    readonly stalkerShowCounts = computed(
        () =>
            this.isStalkerCategories() &&
            this.section() === 'itv' &&
            (this.stalkerStore.itvFullListActive() ||
                this.stalkerStore.itvFullListLoading())
    );
    readonly stalkerCountDisplayMode = computed<'loading' | 'ready'>(() =>
        this.stalkerStore.itvFullListActive() ? 'ready' : 'loading'
    );
    readonly skeletonRows = Array.from({ length: 14 }, (_, index) => index);
    readonly skeletonLabelWidths = [
        78, 66, 74, 59, 83, 69, 76, 62, 81, 64, 72, 67, 79, 61,
    ];

    readonly searchInput =
        viewChild<ElementRef<HTMLInputElement>>('searchInput');
    readonly isSearchOpen = signal(false);
    readonly categorySearchTerm = signal('');
    // Shared with the popover copy of this panel; see the service's note.
    private readonly categorySort = inject(PortalCategorySortStateService);
    readonly categorySortMode = this.categorySort.mode;
    readonly categorySortLabelKey = computed(() =>
        this.getCategorySortLabelKey(this.categorySortMode())
    );
    readonly categorySortOptions: ReadonlyArray<{
        mode: PortalCategorySortMode;
        translationKey: string;
        icon: string;
    }> = [
        {
            mode: 'server',
            translationKey: 'WORKSPACE.SORT_SERVER',
            icon: 'dns',
        },
        {
            mode: 'name-asc',
            translationKey: 'WORKSPACE.SORT_NAME_ASC',
            icon: 'sort_by_alpha',
        },
        {
            mode: 'name-desc',
            translationKey: 'WORKSPACE.SORT_NAME_DESC',
            icon: 'arrow_downward',
        },
    ];
    readonly categorySortIcon = computed(
        () =>
            this.categorySortOptions.find(
                (option) => option.mode === this.categorySortMode()
            )?.icon ?? 'dns'
    );

    readonly canSearchCategories = computed(
        () =>
            (this.isXtreamCategories() && this.xtreamCategories().length > 0) ||
            (this.isStalkerCategories() && this.stalkerCategories().length > 0)
    );
    /** Search and sort show while the list loads (disabled) or has items. */
    readonly showCategoryListActions = computed(
        () =>
            this.canSearchCategories() ||
            this.isXtreamCategoryLoading() ||
            (this.isStalkerCategories() && this.isStalkerCategoryLoading())
    );

    readonly filteredXtreamCategories = computed(() => {
        this.languageTick();
        const cats = this.xtreamCategories();
        const term = foldSearchText(this.categorySearchTerm().trim());
        const filtered = term
            ? cats.filter((category) =>
                  foldSearchText(this.getCategoryLabel(category)).includes(term)
              )
            : cats;

        return sortPortalCategoryItems(
            filtered,
            this.categorySortMode(),
            (category) => this.getCategoryLabel(category),
            (category) => this.isAllCategory(category)
        );
    });

    readonly filteredStalkerCategories = computed(() => {
        this.languageTick();
        const cats = this.stalkerCategories();
        const term = foldSearchText(this.categorySearchTerm().trim());
        const filtered = term
            ? cats.filter((category) =>
                  foldSearchText(this.getCategoryLabel(category)).includes(term)
              )
            : cats;

        return sortPortalCategoryItems(
            filtered,
            this.categorySortMode(),
            (category) => this.getCategoryLabel(category),
            (category) => this.isAllCategory(category)
        );
    });

    readonly title = computed(() => {
        if (this.isXtreamCategories()) {
            if (this.section() === 'vod') {
                return 'WORKSPACE.CONTEXT.MOVIE_CATEGORIES';
            }
            if (this.section() === 'series') {
                return 'WORKSPACE.CONTEXT.SERIES_CATEGORIES';
            }
            return 'WORKSPACE.CONTEXT.LIVE_CATEGORIES';
        }

        if (this.isStalkerCategories()) {
            if (this.section() === 'vod') {
                return 'WORKSPACE.CONTEXT.MOVIE_CATEGORIES';
            }
            if (this.section() === 'series') {
                return 'WORKSPACE.CONTEXT.SERIES_CATEGORIES';
            }
            if (this.section() === 'radio') {
                return 'WORKSPACE.CONTEXT.RADIO_CATEGORIES';
            }
            return 'WORKSPACE.CONTEXT.LIVE_CATEGORIES';
        }

        return 'WORKSPACE.CONTEXT.CATEGORIES';
    });

    readonly subtitle = computed(() => {
        if (this.isXtreamCategories()) {
            return 'WORKSPACE.CONTEXT.XTREAM_SOURCE';
        }
        if (this.isStalkerCategories()) {
            return 'WORKSPACE.SHELL.STALKER_PORTAL';
        }
        return '';
    });

    constructor() {
        effect(() => {
            if (this.isSearchOpen()) {
                queueMicrotask(() => {
                    this.searchInput()?.nativeElement.focus();
                });
            }
        });
    }

    /**
     * The control the shell sidebar hands focus to once this rail has
     * unfolded (the button the user activated to bring it back is gone by
     * then): the hide chevron when it is offered, else the first header
     * action. `null` while neither is usable — categories still loading
     * (the action is rendered but disabled), or a failed Stalker load — and
     * the sidebar falls back to the rail itself.
     */
    focusTarget(): HTMLElement | null {
        const firstAction = this.firstHeaderAction()?.nativeElement;
        return (
            this.hideCategoriesButton()?.nativeElement ??
            (firstAction && !firstAction.hasAttribute('disabled')
                ? firstAction
                : null)
        );
    }

    toggleCategorySearch(): void {
        const opening = !this.isSearchOpen();
        this.isSearchOpen.set(opening);
        if (!opening) {
            this.categorySearchTerm.set('');
        }
    }

    onSearchInput(event: Event): void {
        const value = (event.target as HTMLInputElement).value;
        this.categorySearchTerm.set(value);
    }

    clearCategorySearch(): void {
        this.categorySearchTerm.set('');
        this.searchInput()?.nativeElement.focus();
    }

    setCategorySortMode(mode: PortalCategorySortMode): void {
        this.categorySort.setMode(mode);
    }

    async requestParentalUnlock(): Promise<void> {
        await this.parentalLock.requestUnlock();
    }

    /**
     * Right-click accelerator: one row's lock toggled without the dialog.
     * Silently no menu while the feature is off — the row keeps its
     * ordinary behaviour.
     */
    onCategoryContextMenu(
        provider: 'xtreams' | 'stalker',
        request: { item: WorkspaceCategoryViewItem; event: MouseEvent }
    ): void {
        if (!this.categoryLockAction.enabled()) {
            return;
        }
        const target: CategoryLockTarget = {
            provider,
            playlistId: this.context().playlistId,
            section: this.section(),
            item: request.item,
        };
        if (
            provider === 'stalker' &&
            String(request.item.category_id ?? request.item.id) === '*'
        ) {
            return;
        }
        this.categoryLockTarget = target;
        this.categoryLockMenu()?.open(
            request.event,
            this.categoryLockAction.isLocked(target)
        );
    }

    async onCategoryLockToggle(locked: boolean): Promise<void> {
        const target = this.categoryLockTarget;
        this.categoryLockTarget = null;
        if (target) {
            await this.categoryLockAction.setLocked(target, locked);
        }
    }

    async openManageStalkerCategories(): Promise<void> {
        if (!this.canManageStalkerCategories()) {
            return;
        }
        // Captured before any await (the PIN prompt loads lazily on first
        // use) and re-checked after each: the store follows the CURRENT
        // route, and another portal's categories must not reach a dialog
        // that saves them under this playlist.
        const context = this.context();
        const section = this.section();
        const contentType = toParentalLockStalkerCategoryType(section);
        const unchanged = (): boolean =>
            this.context().playlistId === context.playlistId &&
            this.context().provider === context.provider &&
            this.section() === section &&
            this.canManageStalkerCategories();
        if (!contentType || !(await this.parentalLock.requestUnlock())) {
            return;
        }
        // The dialog's draft is the lock store's list: built from the empty
        // fail-closed snapshot it would erase the real locks on Save.
        if (
            !unchanged() ||
            (this.parentalLock.enabled() &&
                !(await this.parentalLock.ensureLocksReadable()))
        ) {
            return;
        }
        if (!unchanged()) {
            return;
        }
        const dialogComponent = await this.loadStalkerCategoryDialog();
        if (!unchanged() || this.parentalLock.active()) return;
        const categories = this.stalkerStore
            .getAllCategoriesForSelectedType()
            .filter((category) => String(category.category_id) !== '*');
        this.dialog.open(dialogComponent, {
            ...dialogSize('md'),
            data: {
                playlistId: context.playlistId,
                contentType,
                categories,
                hiddenIds:
                    this.stalkerStore.currentPlaylist()
                        ?.hiddenStalkerCategories?.[contentType] ?? [],
                itemCounts:
                    contentType === 'itv' &&
                    this.stalkerStore.itvFullListActive()
                        ? this.stalkerStore.manageItvCategoryCounts()
                        : undefined,
            },
        });
    }

    /** The dynamic import; a field so specs can substitute it. */
    loadStalkerCategoryDialog = (): Promise<Type<unknown>> =>
        import('@iptvnator/portal/stalker/feature').then(
            (module) => module.StalkerCategoryLockDialogComponent
        );

    /** The dynamic import; a field so specs can substitute it. */
    loadXtreamCategoryDialog = (): Promise<Type<unknown>> =>
        import('@iptvnator/portal/xtream/feature').then(
            (module) => module.CategoryManagementDialogComponent
        );

    async openManageCategories(): Promise<void> {
        if (!this.canManageXtreamCategories()) {
            return;
        }
        // Captured before any await (the PIN prompt and the dialog load
        // lazily) and re-checked after each: the dialog saves visibility and
        // locks for the playlist it was opened for, which must still be the
        // one on screen.
        const context = this.context();
        const section = this.section();
        const samePlaylist = (): boolean =>
            this.context().playlistId === context.playlistId &&
            this.context().provider === context.provider;
        const unchanged = (): boolean =>
            samePlaylist() &&
            this.section() === section &&
            this.canManageXtreamCategories();
        const contentType =
            section === 'series'
                ? 'series'
                : section === 'live'
                  ? 'live'
                  : 'vod';
        // Hidden AND locked categories are listed there by name, so the
        // dialog itself sits behind the PIN while the lock is on.
        if (!(await this.parentalLock.requestUnlock()) || !unchanged()) {
            return;
        }
        const dialogComponent = await this.loadXtreamCategoryDialog();
        if (!unchanged()) {
            return;
        }
        const dialogRef = this.dialog.open(dialogComponent, {
            data: {
                playlistId: context.playlistId,
                contentType,
                itemCounts: this.xtreamStore.getCategoryItemCounts(),
            },
            ...dialogSize('md'),
        });
        dialogRef
            .afterClosed()
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe(async (result) => {
                if (!result || !samePlaylist()) return;
                const lockVersion = this.parentalLock.version();
                const shouldPublish = () =>
                    !this.destroyRef.destroyed &&
                    samePlaylist() &&
                    this.parentalLock.version() === lockVersion;
                if (this.runtime.supportsXtreamSqliteDataSource) {
                    // A cache miss during replacement could refill the live
                    // categories before the worker restores their SQLite IDs.
                    await this.sourceActivity.runWhenIdle(
                        context.playlistId,
                        async () => {
                            if (shouldPublish()) {
                                await this.xtreamStore.reloadCategories(
                                    shouldPublish
                                );
                            }
                        }
                    );
                    return;
                }
                await this.xtreamStore.reloadCategories(shouldPublish);
                if (shouldPublish()) {
                    await this.xtreamStore.reloadCachedContent(shouldPublish);
                }
            });
    }

    hideCategories(): void {
        this.liveSidebarState.hideCategories('portal');
    }

    onXtreamCategoryClicked(category: XtreamCategoryLike): void {
        if (!this.isXtreamCategoryInteractionEnabled()) {
            return;
        }

        const context = this.context();
        const section = this.section();
        const rawCategoryId = category.category_id ?? category.id;
        if (rawCategoryId === undefined || rawCategoryId === null) {
            return;
        }
        const numericCategoryId = Number(rawCategoryId);
        if (Number.isNaN(numericCategoryId)) {
            return;
        }
        const categoryId = numericCategoryId;
        this.contextDrawer?.close();
        this.categorySelected.emit();

        const currentSelectedId = this.xtreamSelectedCategoryId();
        if (
            currentSelectedId !== null &&
            Number(currentSelectedId) === categoryId
        ) {
            clearCategoryScope({
                router: this.router,
                provider: 'xtreams',
                store: this.xtreamStore,
                playlistId: context.playlistId,
                section,
                searchQuery: this.searchSync.searchQuery(),
            });
            return;
        }

        if (section === 'live') {
            this.xtreamStore.setSelectedCategory(categoryId);
            const liveRouteHasCategory = hasActiveLiveCategoryRoute(
                this.router.routerState.snapshot.root
            );
            if (liveRouteHasCategory) {
                void this.router.navigate(
                    [
                        '/workspace',
                        'xtreams',
                        context.playlistId,
                        'live',
                        categoryId,
                    ],
                    {
                        queryParamsHandling: 'preserve',
                        replaceUrl: true,
                    }
                );
            }
            return;
        }

        this.xtreamStore.setSelectedItem(null);
        this.xtreamStore.setSelectedCategory(categoryId);
        this.router.navigate([
            '/workspace',
            'xtreams',
            context.playlistId,
            section,
            categoryId,
        ]);
    }

    onStalkerCategoryClicked(item: { category_id?: string | number }): void {
        const context = this.context();
        const section = this.section();
        const categoryId = String(item.category_id ?? '*');

        this.contextDrawer?.close();
        this.categorySelected.emit();

        const currentSelectedId = this.stalkerSelectedCategoryId();
        if (
            currentSelectedId &&
            currentSelectedId !== '*' &&
            currentSelectedId === categoryId
        ) {
            clearCategoryScope({
                router: this.router,
                provider: 'stalker',
                store: this.stalkerStore,
                playlistId: context.playlistId,
                section,
                searchQuery: this.searchSync.searchQuery(),
            });
            return;
        }

        this.stalkerStore.setSelectedCategory(categoryId);
        this.stalkerStore.setPage(0);

        if (section === 'itv' || section === 'radio') {
            // Live TV / radio: the category only re-filters the channel
            // sidebar, the selected channel keeps playing (Xtream parity,
            // #936). The live layout gates its player on `selectedItem`, so
            // clearing it here would tear the player down for a channel the
            // user never switched away from.
            return;
        }

        this.stalkerStore.clearSelectedItem();

        if (categoryId === '*') {
            this.router.navigate([
                '/workspace',
                'stalker',
                context.playlistId,
                section,
            ]);
            return;
        }

        this.router.navigate([
            '/workspace',
            'stalker',
            context.playlistId,
            section,
            categoryId,
        ]);
    }

    private getXtreamSyncLabelKey(section: string): string {
        switch (section) {
            case 'live':
                return 'WORKSPACE.CONTEXT.XTREAM_SYNCING_LIVE';
            case 'series':
                return 'WORKSPACE.CONTEXT.XTREAM_SYNCING_SERIES';
            case 'vod':
            default:
                return 'WORKSPACE.CONTEXT.XTREAM_SYNCING_MOVIES';
        }
    }

    private getXtreamImportPhaseLabelKey(phase: string | null): string {
        switch (phase) {
            case 'loading-cached':
                return 'WORKSPACE.SHELL.XTREAM_IMPORT_LOADING_CACHED';
            case 'preparing-content':
                return 'WORKSPACE.SHELL.XTREAM_IMPORT_PREPARING';
            case 'loading-categories':
            case 'loading-live':
            case 'loading-movies':
            case 'loading-series':
                return 'WORKSPACE.SHELL.XTREAM_IMPORT_LOADING';
            case 'saving-categories':
            case 'saving-content':
                return 'WORKSPACE.SHELL.XTREAM_IMPORT_SAVING';
            case 'restoring-favorites':
                return 'WORKSPACE.SHELL.XTREAM_IMPORT_RESTORING_FAVORITES';
            case 'restoring-recently-viewed':
                return 'WORKSPACE.SHELL.XTREAM_IMPORT_RESTORING_RECENT';
            default:
                return '';
        }
    }

    private getCategorySortLabelKey(mode: PortalCategorySortMode): string {
        switch (mode) {
            case 'name-asc':
                return 'WORKSPACE.SORT_NAME_ASC';
            case 'name-desc':
                return 'WORKSPACE.SORT_NAME_DESC';
            case 'server':
            default:
                return 'WORKSPACE.SORT_SERVER';
        }
    }

    /** The label the rail shows, so the search filters what is on screen. */
    private getCategoryLabel(category: WorkspaceCategoryLike): string {
        if (category.labelKey) {
            return this.translate.instant(category.labelKey);
        }
        return category.category_name ?? category.name ?? '';
    }

    private isAllCategory(category: WorkspaceCategoryLike): boolean {
        return String(category.category_id ?? category.id) === '*';
    }
}
