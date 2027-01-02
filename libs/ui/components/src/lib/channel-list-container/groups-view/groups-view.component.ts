import { ChannelScrollFocusDirective } from '../../channel-scroll-focus/channel-scroll-focus.directive';
import { NgTemplateOutlet, TitleCasePipe } from '@angular/common';
import { A11yModule } from '@angular/cdk/a11y';
import {
    CdkOverlayOrigin,
    ConnectedPosition,
    OverlayModule,
} from '@angular/cdk/overlay';
import {
    ChangeDetectionStrategy,
    Component,
    DestroyRef,
    ElementRef,
    OutputEmitterRef,
    afterRenderEffect,
    computed,
    effect,
    inject,
    Injector,
    input,
    output,
    signal,
    viewChild,
} from '@angular/core';
import {
    CdkVirtualScrollViewport,
    ScrollingModule,
} from '@angular/cdk/scrolling';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslatePipe } from '@ngx-translate/core';
import { EpgRuntimeBridgeService } from '@iptvnator/epg/data-access';
import { resolveChannelEpgLookupKey } from '@iptvnator/m3u-state';
import {
    EpgPreferencesService,
    ParentalLockService,
    SettingsStore,
} from '@iptvnator/services';
import { categorySelectionClientFor } from '@iptvnator/services/category-selection';
import {
    foldSearchText,
    Channel,
    EpgProgram,
    epgProviderClockMs,
    getNameSortModeLabelKey,
    NameSortMode,
    persistNameSortMode,
    restoreNameSortMode,
    sortByName,
} from '@iptvnator/shared/interfaces';
import { ChannelContextMenuComponent } from '../channel-context-menu/channel-context-menu.component';
import { M3U_FAVORITE_FOLDER_MENU } from '../channel-context-menu/m3u-favorite-folder-menu';
import { buildChannelEpgMetadataMap } from '../epg-enrichment.util';
import { scrollChannelViewportToIndex } from '../channel-reveal.util';
import { resolveChannelLogo } from '../channel-logo-fallback.util';
import { EpgMappingDialogComponent } from '../epg-mapping-dialog/epg-mapping-dialog.component';
import { ChannelStreamUrlCopier } from '../channel-stream-url-copier';
import { ChannelDetailsDialogComponent } from '../channel-details-dialog/channel-details-dialog.component';
import { ChannelListItemComponent } from '../channel-list-item/channel-list-item.component';
import {
    MenuItemRadioCheckDirective,
    MenuItemRadioDirective,
} from '../../menu-item-radio/menu-item-radio.directive';
import { CategoryLockMenuComponent } from '../../category-lock-menu/category-lock-menu.component';
import { CategoryRailHeaderComponent } from '../../category-rail-header/category-rail-header.component';
import { ResizableDirective } from '../../resizable/resizable.directive';
import {
    GroupManagementDialogComponent,
    GroupManagementDialogGroup,
} from './group-management-dialog/group-management-dialog.component';
import { capturePersonalScopeGuard } from '@iptvnator/services/profiles/active-scope';
import { NotificationService } from '@iptvnator/services/notifications';
import type { CategorySelectionSnapshot } from '@iptvnator/shared/interfaces/category-selection';
import { dialogSize } from '@iptvnator/ui/dialog/dialog-size';
import { createGroupsRailReveal } from './groups-rail-reveal';
import { StateViewComponent } from '@iptvnator/ui/state';
import { LiveLayoutSidebarStateService } from '@iptvnator/portal/shared/util';

const GROUP_SORT_STORAGE_KEY = 'm3u-groups-sort-mode';
const GROUP_CHANNEL_SORT_STORAGE_KEY = 'm3u-groups-channel-sort-mode';
/** Rail width inside the fullscreen channel panel; see the `compact` input. */
const COMPACT_GROUPS_NAV_WIDTH = 148;
/** The groups rail's default width; see `navDefaultWidth`. */
const GROUPS_NAV_DEFAULT_WIDTH = 232;
const GROUPS_NAV_STORAGE_KEY = 'm3u-groups-nav-width';
/**
 * The width the last fold took from the sidebar, so unfolding restores it
 * exactly: the rail and the sidebar can both render narrower than saved.
 */
const GROUPS_SIDEBAR_UNFOLD_DELTA_STORAGE_KEY =
    'm3u-groups-sidebar-unfold-delta';

/** Map keeps insertion order for numeric group names ("10", "2") where plain objects hoist integer keys. */
function groupedChannelEntries(
    grouped: ReadonlyMap<string, Channel[]> | Record<string, Channel[]>
): Iterable<[string, Channel[]]> {
    return grouped instanceof Map ? grouped.entries() : Object.entries(grouped);
}

interface GroupView {
    readonly channels: Channel[];
    readonly count: number;
    readonly key: string;
}

interface FilteredGroupView {
    readonly channels: Channel[];
    readonly count: number;
    readonly key: string;
    readonly titleMatches: boolean;
}

@Component({
    selector: 'app-groups-view',
    templateUrl: './groups-view.component.html',
    styleUrls: ['./groups-view.component.scss'],
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [
        A11yModule,
        StateViewComponent,
        ChannelContextMenuComponent,
        CategoryLockMenuComponent,
        CategoryRailHeaderComponent,
        ChannelScrollFocusDirective,
        ChannelListItemComponent,
        MatButtonModule,
        MatIconModule,
        MatMenuModule,
        MatTooltipModule,
        MenuItemRadioCheckDirective,
        MenuItemRadioDirective,
        NgTemplateOutlet,
        OverlayModule,
        ResizableDirective,
        ScrollingModule,
        TitleCasePipe,
        TranslatePipe,
    ],
})
export class GroupsViewComponent {
    private readonly epgPreferences = inject(EpgPreferencesService);
    private readonly dialog = inject(MatDialog);
    private readonly destroyRef = inject(DestroyRef);
    private readonly streamUrlCopier = inject(ChannelStreamUrlCopier);
    private readonly parentalLock = inject(ParentalLockService);
    private readonly epgBridge = inject(EpgRuntimeBridgeService);
    private readonly settingsStore = inject(SettingsStore);
    get supportsEpgMapping(): boolean {
        return (
            this.epgPreferences.enabled() && this.epgBridge.supportsEpgMapping
        );
    }
    private readonly hostEl = inject(ElementRef<HTMLElement>);

    readonly canFavorite = input(true);
    readonly channelContextMenu = viewChild.required(
        ChannelContextMenuComponent
    );
    readonly folderMenu = inject(M3U_FAVORITE_FOLDER_MENU, { optional: true });

    /** Grouped channels map or object */
    readonly groupedChannels = input.required<
        ReadonlyMap<string, Channel[]> | Record<string, Channel[]>
    >();
    readonly searchTerm = input('');
    /**
     * The selected group's title / sort / collapse header over the channel
     * pane. Off inside the fullscreen channel panel; the groups rail keeps
     * its own header since it carries the group search.
     */
    readonly showHeader = input(true);
    /**
     * Whether the list's title is the page's h1. False while the content
     * beside the list names the page itself (an M3U movie's detail).
     */
    readonly pageHeading = input(true);
    /**
     * Inside the fullscreen channel panel (≤400px wide): the groups rail is
     * pinned to {@link COMPACT_GROUPS_NAV_WIDTH} with no resize handle, and
     * the sidebar's persisted `m3u-groups-nav-width` — up to 320px — is
     * neither read nor written, since it would leave the channel pane a few
     * dozen pixels wide.
     */
    readonly compact = input(false);
    readonly navMinWidth = computed(() =>
        this.compact() ? COMPACT_GROUPS_NAV_WIDTH : 164
    );
    readonly navMaxWidth = computed(() =>
        this.compact() ? COMPACT_GROUPS_NAV_WIDTH : 320
    );
    readonly navDefaultWidth = computed(() =>
        this.compact() ? COMPACT_GROUPS_NAV_WIDTH : GROUPS_NAV_DEFAULT_WIDTH
    );
    /** A key of its own, so the pinned width never overwrites the sidebar's. */
    readonly navStorageKey = computed(() =>
        this.compact()
            ? 'm3u-groups-nav-width-fullscreen'
            : GROUPS_NAV_STORAGE_KEY
    );

    private readonly liveSidebarState = inject(LiveLayoutSidebarStateService);
    private readonly groupsFolded =
        this.liveSidebarState.areCategoriesHiddenFor('m3u');
    /**
     * The groups rail can fold away like the Xtream/Stalker categories rail
     * (`LiveSidebarState` `categories-hidden` of the `m3u` surface): the
     * channel header's title then becomes a dropdown of the same list. Only
     * where that header exists; the fullscreen panel keeps its pinned rail.
     */
    readonly canHideGroupsRail = computed(
        () => !this.compact() && this.showHeader()
    );
    readonly groupsRailHidden = computed(
        () => this.canHideGroupsRail() && this.groupsFolded()
    );
    readonly isGroupsPopoverOpen = signal(false);
    readonly groupsPopoverPositions: ConnectedPosition[] = [
        {
            originX: 'start',
            originY: 'bottom',
            overlayX: 'start',
            overlayY: 'top',
            offsetY: 6,
        },
        {
            originX: 'start',
            originY: 'top',
            overlayX: 'start',
            overlayY: 'bottom',
            offsetY: -6,
        },
    ];
    private readonly groupDropdown =
        viewChild<CdkOverlayOrigin>('groupDropdown');
    private readonly groupsPopover = viewChild('groupsPopover', {
        read: ElementRef,
    });
    private readonly showGroupsButton = viewChild('showGroupsButton', {
        read: ElementRef,
    });

    /** EPG map for channel enrichment */
    readonly channelEpgMap = input.required<Map<string, EpgProgram | null>>();
    readonly channelIconMap = input.required<Map<string, string>>();

    /** Progress tick to trigger progress recalculation */
    readonly progressTick = input.required<number>();

    /** Whether to show EPG data */
    readonly shouldShowEpg = input.required<boolean>();
    readonly openOnDoubleClick = input(false);

    /** Currently active channel URL */
    readonly activeChannelUrl = input<string | undefined>();

    /** Set of favorite channel URLs */
    readonly favoriteIds = input<Set<string>>(new Set());
    readonly hiddenGroupTitles = input<string[]>([]);
    readonly legacyHiddenGroupTitles = input<string[] | undefined>(undefined);
    private readonly injector = inject(Injector);
    /**
     * Parental lock. `lockedGroupTitles` is `null` while the lock feature is
     * off (no toggles in the dialog); `managementGroups` lists EVERY group
     * of the playlist, locked ones included, because `groupedChannels`
     * arrives with the withheld groups already removed.
     */
    /**
     * The playlist the groups belong to. The management dialog's result is
     * applied only while it is still the open one: the host saves hidden
     * and locked groups under the CURRENT playlist.
     */
    readonly playlistId = input<string | null>(null);
    readonly lockedGroupTitles = input<string[] | null>(null);
    readonly managementGroups = input<GroupManagementDialogGroup[] | null>(
        null
    );
    /** Groups the active lock withholds; > 0 renders the unlock row. */
    readonly withheldGroupCount = input(0);

    /** Current outer sidebar width */
    readonly sidebarWidth = input<number | null>(null);

    /** Whether the menu offers "Hide channel": the source keeps that choice. */
    readonly canHide = input(false);

    /** Emits when a channel is selected */
    readonly channelSelected = output<Channel>();
    readonly channelPlaybackRequested = output<Channel>();
    readonly hideRequested = output<Channel>();

    /** Emits when favorite is toggled */
    readonly favoriteToggled = output<{
        channel: Channel;
        event: MouseEvent;
    }>();

    /** Emits while the groups rail requests a larger total sidebar width */
    readonly sidebarWidthRequested = output<number>();

    /** Emits when the groups rail resize ends */
    readonly sidebarWidthRequestEnded = output<number>();
    readonly hiddenGroupTitlesChanged = output<string[]>();
    readonly lockedGroupTitlesChanged = output<string[]>();
    /** Right-click toggle of ONE group; the host applies it in the lock store's queue. */
    readonly groupLockToggled = output<{ groupKey: string; locked: boolean }>();

    /** Emits when the user clicks the inline collapse toggle in the groups header */
    readonly sidebarToggleRequested = output<void>();
    /** Emits when revealing the playing channel requires clearing an active search filter */
    readonly clearSearchRequested = output<void>();

    private readonly viewport = viewChild(CdkVirtualScrollViewport);
    private readonly revealRequest = signal<{
        url: string;
        groupKey: string;
        sequence: number;
    } | null>(null);
    private revealSequence = 0;

    readonly canRevealPlayingChannel = computed(() => {
        const groupKey = this.activeChannelGroupKey();
        return (
            groupKey !== null &&
            this.visibleGroups().some((group) => group.key === groupKey)
        );
    });

    /**
     * The group currently shown in the channel pane, by title. Emitted for
     * both manual clicks and the auto-selection below, so a host can follow
     * what the user is looking at — the M3U player seeds the programme
     * guide's initial scope from it.
     */
    readonly selectedGroupChange = output<string | null>();

    private readonly groupLockMenu =
        viewChild<CategoryLockMenuComponent>('groupLockMenu');
    private groupLockKey: string | null = null;

    readonly isGroupSearchOpen = signal(false);
    readonly localGroupSearchTerm = signal('');
    readonly selectedGroupKey = signal<string | null>(null);
    readonly groupSortMode = signal<NameSortMode>(
        restoreNameSortMode(GROUP_SORT_STORAGE_KEY)
    );
    readonly groupChannelSortMode = signal<NameSortMode>(
        restoreNameSortMode(GROUP_CHANNEL_SORT_STORAGE_KEY)
    );
    readonly groupChannelSortLabelKey = computed(() =>
        getNameSortModeLabelKey(
            this.groupChannelSortMode(),
            'CHANNELS.SORT_PLAYLIST_ORDER'
        )
    );
    readonly hasSearchQuery = computed(
        () =>
            this.searchTerm().trim().length > 0 ||
            this.localGroupSearchTerm().trim().length > 0
    );
    readonly itemSize = computed(() => (this.shouldShowEpg() ? 68 : 52));
    readonly contextMenuChannel = signal<Channel | null>(null);

    private previousActiveChannelUrl: string | undefined;
    private preservedContentWidth = 0;
    /** The outer sidebar's width when a rail resize started. */
    private sidebarWidthAtResizeStart: number | null = null;

    constructor() {
        effect(() => {
            const filteredGroups = this.filteredGroups();
            const visibleGroupKeys = new Set(
                filteredGroups.map((group) => group.key)
            );
            const currentSelection = this.selectedGroupKey();
            const activeGroupKey = this.activeChannelGroupKey();
            const activeChannelUrl = this.activeChannelUrl();
            const pendingReveal = this.revealRequest();
            const activeChannelChanged =
                activeChannelUrl !== this.previousActiveChannelUrl;

            this.previousActiveChannelUrl = activeChannelUrl;

            let nextSelection: string | null;

            if (
                pendingReveal &&
                pendingReveal.url === activeChannelUrl &&
                visibleGroupKeys.has(pendingReveal.groupKey)
            ) {
                nextSelection = pendingReveal.groupKey;
            } else if (
                activeChannelChanged &&
                activeGroupKey &&
                visibleGroupKeys.has(activeGroupKey)
            ) {
                nextSelection = activeGroupKey;
            } else if (
                currentSelection &&
                visibleGroupKeys.has(currentSelection)
            ) {
                nextSelection = currentSelection;
            } else if (activeGroupKey && visibleGroupKeys.has(activeGroupKey)) {
                nextSelection = activeGroupKey;
            } else {
                nextSelection = filteredGroups[0]?.key ?? null;
            }

            if (nextSelection !== currentSelection) {
                this.selectedGroupKey.set(nextSelection);
            }
        });

        // A signal effect only re-runs when the value actually changes, so
        // this emits once per selection — `selectGroup()` included, since it
        // writes the same signal.
        effect(() => {
            this.selectedGroupChange.emit(this.selectedGroupKey());
        });

        // The popover belongs to the folded rail's dropdown: unfolding the
        // rail, by any route, drops it.
        effect(() => {
            if (!this.groupsRailHidden()) {
                this.isGroupsPopoverOpen.set(false);
            }
        });

        // Reveal lifecycle lives in its own controller: this component
        // only wires its selection and rows to it.
        createGroupsRailReveal({
            selectedGroupKey: this.selectedGroupKey,
            rowsChanged: () => this.filteredGroups(),
            listRoot: () =>
                this.isGroupsPopoverOpen()
                    ? (this.groupsPopover()?.nativeElement ?? null)
                    : this.groupsRailHidden()
                      ? null
                      : (this.hostEl.nativeElement as HTMLElement),
        });

        let appliedReveal = -1;
        afterRenderEffect((onCleanup) => {
            const request = this.revealRequest();
            const viewport = this.viewport();
            const channels = this.selectedGroupChannels();
            const selectedKey = this.selectedGroupKey();
            const activeUrl = this.activeChannelUrl();
            if (
                !request ||
                !viewport ||
                appliedReveal === request.sequence ||
                request.url !== activeUrl ||
                selectedKey !== request.groupKey
            ) {
                return;
            }
            const index = channels.findIndex(
                (channel) => channel.url === request.url
            );
            if (index < 0) {
                return;
            }
            const frame = requestAnimationFrame(() => {
                if (
                    this.revealRequest()?.sequence !== request.sequence ||
                    this.viewport() !== viewport ||
                    this.activeChannelUrl() !== request.url ||
                    this.selectedGroupKey() !== request.groupKey
                ) {
                    return;
                }
                appliedReveal = request.sequence;
                scrollChannelViewportToIndex(viewport, index, this.itemSize());
                this.revealRequest.set(null);
            });
            onCleanup(() => cancelAnimationFrame(frame));
        });
    }

    readonly allGroups = computed<GroupView[]>(() => {
        const groups = Array.from(
            groupedChannelEntries(this.groupedChannels()),
            ([key, channels]) => ({
                channels,
                count: channels.length,
                key,
            })
        );

        return [
            ...sortByName(groups, this.groupSortMode(), (group) => group.key),
        ];
    });

    readonly visibleGroups = computed(() => {
        const hiddenGroupTitles = new Set(this.hiddenGroupTitles());

        return this.allGroups().filter(
            (group) =>
                !hiddenGroupTitles.has(group.key) && group.channels.length > 0
        );
    });

    readonly workspaceFilteredGroups = computed<FilteredGroupView[]>(() => {
        const term = foldSearchText(this.searchTerm().trim());
        const groups = this.visibleGroups();

        if (!term) {
            return groups.map((group) => ({
                channels: group.channels,
                count: group.count,
                key: group.key,
                titleMatches: false,
            }));
        }

        return groups.reduce<FilteredGroupView[]>((acc, group) => {
            const titleMatches = foldSearchText(group.key).includes(term);
            const channels = titleMatches
                ? group.channels
                : group.channels.filter((channel) =>
                      foldSearchText(`${channel.name ?? ''}`).includes(term)
                  );

            if (channels.length === 0) {
                return acc;
            }

            acc.push({
                channels,
                count: channels.length,
                key: group.key,
                titleMatches,
            });
            return acc;
        }, []);
    });

    readonly filteredGroups = computed<FilteredGroupView[]>(() => {
        const term = foldSearchText(this.localGroupSearchTerm().trim());
        const groups = this.workspaceFilteredGroups();

        if (!term) {
            return groups;
        }

        return groups.filter((group) =>
            foldSearchText(group.key).includes(term)
        );
    });

    readonly hasAnyGroups = computed(() => this.allGroups().length > 0);

    readonly selectedGroup = computed(() => {
        const selectedGroupKey = this.selectedGroupKey();
        return (
            this.filteredGroups().find(
                (group) => group.key === selectedGroupKey
            ) ?? null
        );
    });

    /**
     * Channels for the currently selected group, sorted but NOT cloned.
     * Recomputes only when the selected group or sort mode changes — no longer
     * tied to progressTick, so we don't re-sort/re-allocate every 30 s.
     */
    readonly selectedGroupChannels = computed<readonly Channel[]>(() => {
        const group = this.selectedGroup();
        const sortMode = this.groupChannelSortMode();

        if (!group) {
            return [];
        }

        return sortByName(group.channels, sortMode, (channel) => channel?.name);
    });

    /**
     * Side-car EPG metadata keyed by channel EPG lookup key. Rebuilt every
     * progressTick (~30 s) but only contains entries for channels with EPG
     * data — typically a small fraction of the playlist. Replaces the previous
     * spread-clone-every-channel pattern.
     */
    readonly epgMetadataMap = computed(() => {
        // Read progressTick to create a dependency for the ~30s progress refresh.
        this.progressTick();
        // Progress is measured in the provider's EPG clock: the map keeps the
        // raw programme rows and the item shifts their times for display.
        return buildChannelEpgMetadataMap(
            this.channelEpgMap(),
            epgProviderClockMs(
                Date.now(),
                this.settingsStore.resolvedEpgOffsetMinutes()
            )
        );
    });

    /** Resolves the EPG lookup key the side-car map is keyed by. */
    getChannelEpgKey(channel: Channel): string {
        return resolveChannelEpgLookupKey(channel) ?? '';
    }

    /** Resolves the channel logo. Called per visible row from the template. */
    getLogoForChannel(channel: Channel): string {
        return resolveChannelLogo(
            channel,
            this.channelIconMap(),
            this.settingsStore.preferEpgChannelLogos?.() ?? false
        );
    }

    private readonly groupKeyByChannelUrl = computed(() => {
        const groupKeys = new Map<string, string>();

        for (const [groupKey, channels] of groupedChannelEntries(
            this.groupedChannels()
        )) {
            for (const channel of channels) {
                const channelUrl = channel.url;
                if (!groupKeys.has(channelUrl)) {
                    groupKeys.set(channelUrl, groupKey);
                }
            }
        }

        return groupKeys;
    });

    readonly activeChannelGroupKey = computed(() => {
        const activeChannelUrl = this.activeChannelUrl();
        if (!activeChannelUrl) {
            return null;
        }

        return this.groupKeyByChannelUrl().get(activeChannelUrl) ?? null;
    });

    selectGroup(groupKey: string): void {
        this.selectedGroupKey.set(groupKey);
    }

    /** A group row: picking one in the popover also closes it. */
    onGroupPicked(groupKey: string): void {
        this.selectGroup(groupKey);
        if (this.isGroupsPopoverOpen()) {
            this.closeGroupsPopover();
        }
    }

    /**
     * Folds the groups rail. The sidebar gives the rail's width back to the
     * player instead of handing it to the channel list, as the portal
     * layouts do when their categories rail folds.
     */
    hideGroupsRail(): void {
        const host = this.hostEl.nativeElement as HTMLElement;
        const navWidth = this.readWidth(
            host.querySelector('.groups-nav-panel')
        );
        const preferred = this.sidebarWidth();
        // The live layout caps the sidebar with the viewport (36vw), so the
        // stored width can be wider than what is on screen: fold from what
        // is rendered, or the freed width would stay in the channel pane.
        const rendered = this.readWidth(host.closest('.sidebar'));
        this.liveSidebarState.hideCategories('m3u');
        if (preferred !== null && navWidth > 0) {
            const base =
                rendered > 0 ? Math.min(preferred, rendered) : preferred;
            const folded = Math.round(base - navWidth);
            this.sidebarWidthRequestEnded.emit(folded);
            try {
                // What unfolding adds back: the rail plus any width the
                // viewport cap hid, so a resize while folded is kept.
                localStorage.setItem(
                    GROUPS_SIDEBAR_UNFOLD_DELTA_STORAGE_KEY,
                    String(Math.round(preferred) - folded)
                );
            } catch {
                // Storage unavailable: unfolding adds the rail's width back.
            }
        }
        afterNextFrame(() =>
            (
                this.showGroupsButton()?.nativeElement as
                    HTMLElement | undefined
            )?.focus()
        );
    }

    showGroupsRail(): void {
        this.closeGroupsPopover(false);
        this.liveSidebarState.showCategories('m3u');
        this.resizeSidebarBy(this.takeUnfoldDelta() ?? this.savedNavWidth());
        afterNextFrame(() =>
            (this.hostEl.nativeElement as HTMLElement)
                .querySelector<HTMLElement>('[data-test-id="m3u-hide-groups"]')
                ?.focus()
        );
    }

    toggleGroupsPopover(): void {
        if (this.isGroupsPopoverOpen()) {
            this.closeGroupsPopover();
            return;
        }
        this.isGroupsPopoverOpen.set(true);
    }

    closeGroupsPopover(restoreFocus = true): void {
        if (!this.isGroupsPopoverOpen()) {
            return;
        }
        this.isGroupsPopoverOpen.set(false);
        if (restoreFocus) {
            (
                this.groupDropdown()?.elementRef.nativeElement as
                    HTMLElement | undefined
            )?.focus();
        }
    }

    /**
     * Escape from anywhere in the popover. Bound on the panel as well as the
     * overlay: a header action's tooltip is an overlay of its own, stacked
     * above this one, and would take the overlay keydown stream.
     */
    onGroupsPopoverKeydown(event: KeyboardEvent): void {
        if (event.key === 'Escape' && !event.defaultPrevented) {
            event.preventDefault();
            // The search field's own Escape has just closed the search.
            if ((event.target as Element | null)?.closest?.('.rail-search')) {
                return;
            }
            // The group search closes first, as it does in the rail.
            if (this.isGroupSearchOpen()) {
                this.closeGroupSearch();
                return;
            }
            this.closeGroupsPopover();
        }
    }

    private resizeSidebarBy(delta: number): void {
        const current = this.sidebarWidth();
        if (current === null || !delta) {
            return;
        }
        this.sidebarWidthRequestEnded.emit(Math.round(current + delta));
    }

    /** The width the last fold took from the sidebar, once. */
    private takeUnfoldDelta(): number | null {
        try {
            const width = Number.parseInt(
                localStorage.getItem(GROUPS_SIDEBAR_UNFOLD_DELTA_STORAGE_KEY) ??
                    '',
                10
            );
            localStorage.removeItem(GROUPS_SIDEBAR_UNFOLD_DELTA_STORAGE_KEY);
            return Number.isFinite(width) && width > 0 ? width : null;
        } catch {
            return null;
        }
    }

    /** The rail's width as the resize directive will restore it. */
    private savedNavWidth(): number {
        try {
            const stored = Number.parseInt(
                localStorage.getItem(GROUPS_NAV_STORAGE_KEY) ?? '',
                10
            );
            if (Number.isFinite(stored) && stored > 0) {
                return Math.min(320, Math.max(164, stored));
            }
        } catch {
            // Storage unavailable: the directive falls back to the default.
        }
        return GROUPS_NAV_DEFAULT_WIDTH;
    }

    revealPlayingChannel(): void {
        const url = this.activeChannelUrl();
        const groupKey = this.activeChannelGroupKey();
        if (!url || groupKey === null || !this.canRevealPlayingChannel()) {
            return;
        }
        this.closeGroupSearch();
        const targetGroup = this.workspaceFilteredGroups().find(
            (group) => group.key === groupKey
        );
        if (
            this.searchTerm().trim() &&
            !targetGroup?.channels.some((channel) => channel.url === url)
        ) {
            this.clearSearchRequested.emit();
        }
        this.selectGroup(groupKey);
        this.revealRequest.set({
            url,
            groupKey,
            sequence: ++this.revealSequence,
        });
    }

    closeGroupSearch(): void {
        this.localGroupSearchTerm.set('');
        this.isGroupSearchOpen.set(false);
    }

    /**
     * Right-click accelerator of the parental lock for one group; the host
     * persists the emitted list exactly as it does for the dialog. No menu
     * while the feature is off (`lockedGroupTitles` is null then).
     */
    onGroupContextMenu(groupKey: string, event: MouseEvent): void {
        const locked = this.lockedGroupTitles();
        if (locked === null) {
            return;
        }
        this.groupLockKey = groupKey;
        this.groupLockMenu()?.open(event, locked.includes(groupKey));
    }

    /**
     * Emitted at once: the host asks for the PIN itself, after capturing the
     * playlist the toggle belongs to — this view does not know it, and the
     * user may navigate while the (lazily loaded) prompt is pending.
     */
    onGroupLockToggle(lock: boolean): void {
        const groupKey = this.groupLockKey;
        this.groupLockKey = null;
        if (groupKey === null || this.lockedGroupTitles() === null) {
            return;
        }
        this.groupLockToggled.emit({ groupKey, locked: lock });
    }

    async requestParentalUnlock(): Promise<void> {
        await this.parentalLock.requestUnlock();
    }

    async openGroupManagement(): Promise<void> {
        // The dialog lists every group by name, locked ones included, and can
        // rewrite the locks — so it sits behind the PIN like the portal
        // dialogs do.
        const playlistId = this.playlistId();
        const requireScope = capturePersonalScopeGuard();
        const isCurrent = () =>
            !this.destroyRef.destroyed && this.playlistId() === playlistId;
        if (!(await this.parentalLock.requestUnlock()) || !isCurrent()) {
            return;
        }
        const rawGroups =
            this.managementGroups() ??
            this.allGroups().map<GroupManagementDialogGroup>(
                ({ key, count }) => ({
                    key,
                    count,
                })
            );
        const groups = [
            ...sortByName(
                rawGroups,
                this.groupSortMode(),
                (group) => group.key
            ),
        ];
        // Lock toggles only from a lock store that was read: a draft built
        // from the empty fail-closed snapshot would, if storage recovered by
        // Save, replace the real locks with nothing. Hidden groups stay
        // editable either way.
        const lockedGroupTitles =
            this.lockedGroupTitles() !== null &&
            playlistId &&
            (await this.parentalLock.ensureLocksReadable()) &&
            isCurrent()
                ? this.parentalLock.lockedGroupTitles(playlistId)
                : null;
        // Relocked while the store was being read: the dialog lists every
        // group, locked ones included.
        if (this.parentalLock.active() || !isCurrent()) {
            return;
        }
        let snapshot: CategorySelectionSnapshot | undefined;
        try {
            if (playlistId)
                snapshot = await categorySelectionClientFor(
                    this.injector
                )?.read(
                    { sourceId: playlistId, provider: 'm3u', section: 'live' },
                    true
                );
            requireScope();
            if (this.parentalLock.active() || !isCurrent()) return;
        } catch {
            if (!isCurrent()) return;
            this.injector
                .get(NotificationService)
                .error('PORTALS.CATALOG_LOAD_ERROR.TITLE');
            return;
        }
        const dialogRef = this.dialog.open(GroupManagementDialogComponent, {
            data: {
                playlistId,
                groups,
                hiddenGroupTitles: snapshot
                    ? (this.legacyHiddenGroupTitles() ??
                      this.hiddenGroupTitles())
                    : this.hiddenGroupTitles(),
                ...(snapshot ? { snapshot, isCurrent } : {}),
                ...(lockedGroupTitles ? { lockedGroupTitles } : {}),
            },
            ...dialogSize('md'),
        });

        dialogRef.afterClosed().subscribe((result) => {
            if (result === undefined || !isCurrent()) {
                return;
            }

            try {
                requireScope();
            } catch {
                return;
            }
            if (!result.remoteSelectionSaved)
                this.hiddenGroupTitlesChanged.emit(result.hiddenGroupTitles);
            if (result.lockedGroupTitles) {
                this.lockedGroupTitlesChanged.emit(result.lockedGroupTitles);
            }
        });
    }

    setGroupSortMode(mode: NameSortMode): void {
        this.groupSortMode.set(mode);
        persistNameSortMode(GROUP_SORT_STORAGE_KEY, mode);
    }

    setGroupChannelSortMode(mode: NameSortMode): void {
        this.groupChannelSortMode.set(mode);
        persistNameSortMode(GROUP_CHANNEL_SORT_STORAGE_KEY, mode);
    }

    onGroupsNavResizeStart(): void {
        if (this.compact()) return;
        this.preservedContentWidth =
            this.measureContentPanelWidth() + this.measureSidebarChrome();
        this.sidebarWidthAtResizeStart = this.sidebarWidth();
    }

    onGroupsNavWidthChange(width: number): void {
        // The pinned panel rail must never ask the page's sidebar to resize.
        if (this.compact()) return;
        this.emitSidebarWidthRequest(width, this.sidebarWidthRequested);
    }

    onGroupsNavResizeEnd(width: number): void {
        if (this.compact()) return;
        this.emitSidebarWidthRequest(width, this.sidebarWidthRequestEnded);
        this.preservedContentWidth = 0;
    }

    /**
     * The rail's edge did not move (a click, or a drag the sidebar's
     * responsive cap stopped): nothing is committed, and the live width the
     * drag requested goes back to where it started.
     */
    onGroupsNavResizeCancel(): void {
        if (this.compact()) return;
        const width = this.sidebarWidthAtResizeStart;
        if (width !== null && width > 0) {
            this.sidebarWidthRequested.emit(width);
        }
        this.preservedContentWidth = 0;
        this.sidebarWidthAtResizeStart = null;
    }

    trackByChannel(_: number, channel: Channel): string {
        return channel?.id;
    }

    trackByGroupKey(_: number, group: FilteredGroupView): string {
        return group.key;
    }

    onChannelClick(channel: Channel): void {
        this.channelSelected.emit(channel);
    }

    onChannelActivate(channel: Channel): void {
        if (this.openOnDoubleClick()) {
            this.channelPlaybackRequested.emit(channel);
        }
    }

    onFavoriteToggle(channel: Channel, event: MouseEvent): void {
        this.favoriteToggled.emit({ channel, event });
    }

    requestHideChannel(): void {
        const channel = this.contextMenuChannel();
        if (channel) this.hideRequested.emit(channel);
    }

    onChannelContextMenu(channel: Channel, event: MouseEvent): void {
        this.contextMenuChannel.set(channel);
        this.channelContextMenu().open(event);
    }

    openEpgMapping(): void {
        const channel = this.contextMenuChannel();
        if (!channel) {
            return;
        }

        this.channelContextMenu().close();
        const channelKey = resolveChannelEpgLookupKey(channel);
        if (!channelKey) {
            return;
        }

        EpgMappingDialogComponent.open(this.dialog, {
            channelKey,
            channelName: channel.name ?? channelKey,
        });
    }

    copyStreamUrl(): void {
        void this.streamUrlCopier.copy(this.contextMenuChannel()?.url);
    }

    openChannelDetails(): void {
        const channel = this.contextMenuChannel();
        if (!channel) {
            return;
        }

        this.channelContextMenu().close();
        ChannelDetailsDialogComponent.open(this.dialog, channel);
    }

    private emitSidebarWidthRequest(
        navWidth: number,
        emitter: OutputEmitterRef<number>
    ): void {
        const preservedContentWidth =
            this.preservedContentWidth ||
            this.measureContentPanelWidth(navWidth);
        const requestedWidth = Math.round(navWidth + preservedContentWidth);

        if (requestedWidth > 0) {
            emitter.emit(requestedWidth);
        }
    }

    private measureContentPanelWidth(currentNavWidth?: number): number {
        const contentPanel = this.hostEl.nativeElement.querySelector(
            '.groups-content-panel'
        );
        const measuredContentWidth = this.readWidth(contentPanel);
        if (measuredContentWidth > 0) {
            return measuredContentWidth;
        }

        const hostWidth = this.readWidth(this.hostEl.nativeElement);
        const totalWidth =
            hostWidth > 0 ? hostWidth : Math.max(0, this.sidebarWidth() ?? 0);
        const navPanel =
            this.hostEl.nativeElement.querySelector('.groups-nav-panel');
        const navWidth = currentNavWidth ?? this.readWidth(navPanel);

        if (totalWidth > 0 && navWidth > 0) {
            return Math.max(0, totalWidth - navWidth);
        }

        return 0;
    }

    /**
     * The part of the enclosing resizable sidebar's `width` that is neither
     * rail nor channel pane (its padding and border). A requested sidebar
     * width that left it out took that much from the rail on every commit
     * once the rail's responsive cap followed the sidebar.
     */
    private measureSidebarChrome(): number {
        const host: HTMLElement = this.hostEl.nativeElement;
        const sidebar =
            host.parentElement?.closest<HTMLElement>('.resizable-element');
        if (!sidebar) return 0;
        const sidebarWidth = parseFloat(getComputedStyle(sidebar).width);
        const hostWidth = this.readWidth(host);
        if (!Number.isFinite(sidebarWidth) || hostWidth <= 0) return 0;
        return Math.max(0, sidebarWidth - hostWidth);
    }

    private readWidth(element: Element | null): number {
        if (!element) {
            return 0;
        }

        const rectWidth = element.getBoundingClientRect().width;
        if (rectWidth > 0) {
            return rectWidth;
        }

        if (!(element instanceof HTMLElement)) {
            return 0;
        }

        if (element.offsetWidth > 0) {
            return element.offsetWidth;
        }

        const inlineWidth = Number.parseFloat(element.style.width);
        if (Number.isFinite(inlineWidth) && inlineWidth > 0) {
            return inlineWidth;
        }

        const computedWidth = Number.parseFloat(
            window.getComputedStyle(element).width
        );
        if (Number.isFinite(computedWidth) && computedWidth > 0) {
            return computedWidth;
        }

        return 0;
    }
}

function afterNextFrame(run: () => void): void {
    requestAnimationFrame(() => run());
}
