import { ChannelScrollFocusDirective } from '../../channel-scroll-focus/channel-scroll-focus.directive';
import {
    CdkDragDrop,
    DragDropModule,
    moveItemInArray,
} from '@angular/cdk/drag-drop';
import {
    CdkVirtualScrollViewport,
    ScrollingModule,
} from '@angular/cdk/scrolling';
import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    input,
    output,
    signal,
    viewChild,
} from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { EpgRuntimeBridgeService } from '@iptvnator/epg/data-access';
import { EpgPreferencesService, SettingsStore } from '@iptvnator/services';
import { resolveChannelEpgLookupKey } from '@iptvnator/m3u-state';
import {
    foldSearchText,
    Channel,
    EpgProgram,
    epgProviderClockMs,
} from '@iptvnator/shared/interfaces';
import { ChannelContextMenuComponent } from '../channel-context-menu/channel-context-menu.component';
import { M3U_FAVORITE_FOLDER_MENU } from '../channel-context-menu/m3u-favorite-folder-menu';
import {
    buildChannelEpgMetadataMap,
    isM3uChannelListFastPathEnabled,
} from '../epg-enrichment.util';
import { EpgMappingDialogComponent } from '../epg-mapping-dialog/epg-mapping-dialog.component';
import { injectM3uChannelHiding } from '../m3u-channel-hiding';
import { ChannelStreamUrlCopier } from '../channel-stream-url-copier';
import { ChannelDetailsDialogComponent } from '../channel-details-dialog/channel-details-dialog.component';
import { resolveChannelLogo } from '../channel-logo-fallback.util';
import { ChannelListItemComponent } from '../channel-list-item/channel-list-item.component';
import { StateViewComponent } from '@iptvnator/ui/state';
import { APP_ICONS } from '../../app-icons/app-icons';

/**
 * Favorites longer than this render through a virtual viewport. Shorter lists
 * keep every row in the DOM, so a drag can autoscroll across the whole list.
 */
export const FAVORITES_VIRTUAL_SCROLL_THRESHOLD = 60;

@Component({
    selector: 'app-favorites-view',
    templateUrl: './favorites-view.component.html',
    styleUrls: ['./favorites-view.component.scss'],
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [
        StateViewComponent,
        ChannelContextMenuComponent,
        ChannelScrollFocusDirective,
        ChannelListItemComponent,
        DragDropModule,
        MatIconModule,
        ScrollingModule,
        TranslatePipe,
    ],
})
export class FavoritesViewComponent {
    readonly canFavorite = input(true);
    readonly appIcons = APP_ICONS;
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

    readonly channelContextMenu = viewChild.required(
        ChannelContextMenuComponent
    );
    private readonly viewport = viewChild(CdkVirtualScrollViewport);
    readonly folderMenu = inject(M3U_FAVORITE_FOLDER_MENU, { optional: true });

    /** Favorite channels */
    readonly favorites = input.required<Channel[]>();
    readonly searchTerm = input('');

    /** EPG map for channel enrichment */
    readonly channelEpgMap = input.required<Map<string, EpgProgram | null>>();
    readonly channelIconMap = input.required<Map<string, string>>();

    /** Progress tick to trigger progress recalculation */
    readonly progressTick = input.required<number>();

    /** Whether to show EPG data */
    readonly shouldShowEpg = input.required<boolean>();
    readonly openOnDoubleClick = input(false);
    readonly itemSize = input(68);

    /** Currently active channel URL */
    readonly activeChannelUrl = input<string | undefined>();

    /** Emits when a channel is selected */
    readonly channelSelected = output<Channel>();
    readonly channelPlaybackRequested = output<Channel>();

    /** Emits when favorite is toggled (removed) */
    readonly favoriteToggled = output<{
        channel: Channel;
        event: MouseEvent;
    }>();

    /** Emits when favorites order changes via drag-drop */
    readonly favoritesReordered = output<string[]>();

    /** The saved source these channels belong to; null for an opened file. */
    readonly playlistId = input<string | null>(null);
    readonly hiding = injectM3uChannelHiding();

    readonly contextMenuChannel = signal<Channel | null>(null);

    readonly hasSearchTerm = computed(
        () => this.searchTerm().trim().length > 0
    );
    /** Read once: the M3U fast-path kill switch keeps every row. */
    private readonly fastPath = isM3uChannelListFastPathEnabled();
    /** First rendered index when the current drag started. */
    private dragRangeStart = 0;
    /** Locks the viewport's own scrolling while a row is dragged. */
    readonly dragging = signal(false);

    readonly filteredFavorites = computed(() => {
        const favorites = this.favorites();
        const term = foldSearchText(this.searchTerm().trim());

        if (!term) {
            return favorites;
        }

        return favorites.filter((channel) =>
            foldSearchText(
                `${channel.name ?? ''} ${channel.group?.title ?? ''}`
            ).includes(term)
        );
    });

    readonly virtualScroll = computed(
        () =>
            this.fastPath &&
            this.filteredFavorites().length > FAVORITES_VIRTUAL_SCROLL_THRESHOLD
    );

    /**
     * Side-car EPG metadata keyed by channel EPG lookup key. Rebuilt every
     * progressTick (~30 s) but only contains entries for channels with EPG
     * data. Replaces the previous spread-clone-every-channel pattern.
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

    onDragStarted(): void {
        this.dragRangeStart = this.viewport()?.getRenderedRange().start ?? 0;
        this.dragging.set(true);
    }

    onDragEnded(): void {
        this.dragging.set(false);
    }

    onDrop(event: CdkDragDrop<Channel[]>): void {
        if (this.hasSearchTerm()) {
            return;
        }

        // In the virtual viewport the drop list only sees the rendered rows,
        // so its indices start at the first rendered one.
        // Scrolling is locked during a drag; if the window moved anyway the
        // indices no longer share a base, so the drop is dropped.
        const viewport = this.viewport();
        if (
            viewport &&
            viewport.getRenderedRange().start !== this.dragRangeStart
        ) {
            return;
        }
        const offset = viewport ? this.dragRangeStart : 0;
        const favorites = [...this.favorites()];
        moveItemInArray(
            favorites,
            event.previousIndex + offset,
            event.currentIndex + offset
        );
        this.favoritesReordered.emit(favorites.map((item) => item.url));
    }
}
