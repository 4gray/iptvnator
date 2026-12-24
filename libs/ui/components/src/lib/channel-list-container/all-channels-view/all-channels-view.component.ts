import { ChannelScrollFocusDirective } from '../../channel-scroll-focus/channel-scroll-focus.directive';
import {
    CdkVirtualScrollViewport,
    ScrollingModule,
} from '@angular/cdk/scrolling';

import {
    ChangeDetectionStrategy,
    Component,
    afterRenderEffect,
    computed,
    inject,
    input,
    output,
    signal,
    viewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslatePipe } from '@ngx-translate/core';
import { EpgRuntimeBridgeService } from '@iptvnator/epg/data-access';
import { EpgPreferencesService, SettingsStore } from '@iptvnator/services';
import { resolveChannelEpgLookupKey } from '@iptvnator/m3u-state';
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
import { scrollChannelViewportToIndex } from '../channel-reveal.util';
import { resolveChannelLogo } from '../channel-logo-fallback.util';
import { buildChannelEpgMetadataMap } from '../epg-enrichment.util';
import { ChannelStreamUrlCopier } from '../channel-stream-url-copier';
import { ChannelDetailsDialogComponent } from '../channel-details-dialog/channel-details-dialog.component';
import { EpgMappingDialogComponent } from '../epg-mapping-dialog/epg-mapping-dialog.component';
import { ChannelListItemComponent } from '../channel-list-item/channel-list-item.component';
import {
    MenuItemRadioCheckDirective,
    MenuItemRadioDirective,
} from '../../menu-item-radio/menu-item-radio.directive';
import { StateViewComponent } from '@iptvnator/ui/state';

const ALL_CHANNELS_SORT_STORAGE_KEY = 'm3u-all-channels-sort-mode';

@Component({
    selector: 'app-all-channels-view',
    templateUrl: './all-channels-view.component.html',
    styleUrls: ['./all-channels-view.component.scss'],
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [
        StateViewComponent,
        ChannelContextMenuComponent,
        ChannelScrollFocusDirective,
        ChannelListItemComponent,
        MatButtonModule,
        MatIconModule,
        MatMenuModule,
        MatTooltipModule,
        MenuItemRadioCheckDirective,
        MenuItemRadioDirective,
        ScrollingModule,
        TranslatePipe,
    ],
})
export class AllChannelsViewComponent {
    private readonly epgPreferences = inject(EpgPreferencesService);
    private readonly dialog = inject(MatDialog);
    private readonly streamUrlCopier = inject(ChannelStreamUrlCopier);
    private readonly epgBridge = inject(EpgRuntimeBridgeService);
    private readonly settingsStore = inject(SettingsStore);
    get supportsEpgMapping(): boolean {
        return (
            this.epgPreferences.enabled() && this.epgBridge.supportsEpgMapping
        );
    }

    readonly canFavorite = input(true);
    readonly channelContextMenu = viewChild.required(
        ChannelContextMenuComponent
    );
    readonly folderMenu = inject(M3U_FAVORITE_FOLDER_MENU, { optional: true });

    /** All channels (will be filtered by search) */
    readonly channels = input.required<Channel[]>();
    readonly searchTerm = input('');
    /**
     * The title / sort / collapse header. Off inside the fullscreen channel
     * panel, whose own chrome names the view; the persisted sort still
     * applies.
     */
    readonly showHeader = input(true);
    /**
     * Whether the list's title is the page's h1. False while the content
     * beside the list names the page itself (an M3U movie's detail).
     */
    readonly pageHeading = input(true);

    /** EPG map for channel enrichment */
    readonly channelEpgMap = input.required<Map<string, EpgProgram | null>>();
    readonly channelIconMap = input.required<Map<string, string>>();

    /** Progress tick to trigger progress recalculation */
    readonly progressTick = input.required<number>();

    /** Whether to show EPG data */
    readonly shouldShowEpg = input.required<boolean>();
    readonly openOnDoubleClick = input(false);

    /** Item size for virtual scroll */
    readonly itemSize = input.required<number>();

    /** Currently active channel URL */
    readonly activeChannelUrl = input<string | undefined>();

    /** Set of favorite channel URLs */
    readonly favoriteIds = input<Set<string>>(new Set());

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

    /** Emits when the user clicks the inline collapse toggle in the list header */
    readonly sidebarToggleRequested = output<void>();
    /** Emits when revealing the playing channel requires clearing an active search filter */
    readonly clearSearchRequested = output<void>();

    private readonly viewport = viewChild(CdkVirtualScrollViewport);
    private readonly revealRequest = signal<{
        url: string;
        sequence: number;
    } | null>(null);
    private revealSequence = 0;

    readonly canRevealPlayingChannel = computed(() => {
        const url = this.activeChannelUrl();
        return !!url && this.channels().some((channel) => channel.url === url);
    });

    constructor() {
        let appliedReveal = -1;
        // A filtered-out viewport recreates on reveal; defer to next animation
        // frame so CDK attaches its scroll strategy before scrollToOffset runs.
        afterRenderEffect((onCleanup) => {
            const request = this.revealRequest();
            const viewport = this.viewport();
            const channels = this.filteredChannels();
            const activeUrl = this.activeChannelUrl();
            if (
                !request ||
                !viewport ||
                appliedReveal === request.sequence ||
                request.url !== activeUrl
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
                    this.activeChannelUrl() !== request.url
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

    readonly contextMenuChannel = signal<Channel | null>(null);
    readonly allChannelsSortMode = signal<NameSortMode>(
        restoreNameSortMode(ALL_CHANNELS_SORT_STORAGE_KEY)
    );
    readonly allChannelsSortLabelKey = computed(() =>
        getNameSortModeLabelKey(
            this.allChannelsSortMode(),
            'CHANNELS.SORT_PLAYLIST_ORDER'
        )
    );

    /**
     * Filtered and sorted channels. Playlist order keeps the original input
     * reference when there is no search term, so large lists avoid cloning.
     */
    readonly filteredChannels = computed(() => {
        const term = foldSearchText(this.searchTerm().trim());
        const channels = this.channels();
        const filteredChannels = term
            ? channels.filter((ch) =>
                  foldSearchText(ch.name ?? '').includes(term)
              )
            : channels;

        return sortByName(
            filteredChannels,
            this.allChannelsSortMode(),
            (channel) => channel?.name
        );
    });

    /**
     * Side-car EPG metadata keyed by channel EPG lookup key.
     * Rebuilt every progressTick (~30 s) but only contains entries for channels
     * that actually have EPG data — typically a small fraction of the playlist.
     * Replaces the previous spread-clone-every-channel pattern that allocated
     * ~90K objects per tick on large M3U playlists.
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

    /**
     * Resolves the channel logo. Called per visible row from the template; under
     * OnPush + virtual scroll only ~50 rows check at a time so direct calls are
     * cheaper than rebuilding a separate logo map per channels/iconMap change.
     */
    getLogoForChannel(channel: Channel): string {
        return resolveChannelLogo(
            channel,
            this.channelIconMap(),
            this.settingsStore.preferEpgChannelLogos?.() ?? false
        );
    }

    trackByFn(_: number, channel: Channel): string {
        return channel?.id;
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

    revealPlayingChannel(): void {
        if (!this.canRevealPlayingChannel()) {
            return;
        }
        const url = this.activeChannelUrl();
        if (!url) {
            return;
        }
        if (
            this.searchTerm().trim() &&
            !this.filteredChannels().some((channel) => channel.url === url)
        ) {
            this.clearSearchRequested.emit();
        }
        this.revealRequest.set({ url, sequence: ++this.revealSequence });
    }

    setAllChannelsSortMode(mode: NameSortMode): void {
        this.allChannelsSortMode.set(mode);
        persistNameSortMode(ALL_CHANNELS_SORT_STORAGE_KEY, mode);
    }

    requestHideChannel(): void {
        const channel = this.contextMenuChannel();
        if (channel) this.hideRequested.emit(channel);
    }

    onChannelContextMenu(channel: Channel, event: MouseEvent): void {
        this.contextMenuChannel.set(channel);
        this.channelContextMenu().open(event);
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
}
