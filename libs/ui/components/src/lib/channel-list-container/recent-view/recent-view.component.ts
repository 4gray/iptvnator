import { ScrollingModule } from '@angular/cdk/scrolling';
import { NgTemplateOutlet } from '@angular/common';
import { ChannelScrollFocusDirective } from '../../channel-scroll-focus/channel-scroll-focus.directive';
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
import { resolveChannelEpgLookupKey } from '@iptvnator/m3u-state';
import { EpgPreferencesService, SettingsStore } from '@iptvnator/services';
import {
    foldSearchText,
    Channel,
    EpgProgram,
    epgProviderClockMs,
} from '@iptvnator/shared/interfaces';
import { ChannelContextMenuComponent } from '../channel-context-menu/channel-context-menu.component';
import { M3U_FAVORITE_FOLDER_MENU } from '../channel-context-menu/m3u-favorite-folder-menu';
import { EpgMappingDialogComponent } from '../epg-mapping-dialog/epg-mapping-dialog.component';
import { injectM3uChannelHiding } from '../m3u-channel-hiding';
import { ChannelStreamUrlCopier } from '../channel-stream-url-copier';
import { ChannelDetailsDialogComponent } from '../channel-details-dialog/channel-details-dialog.component';
import { resolveChannelLogo } from '../channel-logo-fallback.util';
import {
    calculateEpgProgress,
    isM3uChannelListFastPathEnabled,
    resolveChannelEpgProgram,
} from '../epg-enrichment.util';
import { ChannelListItemComponent } from '../channel-list-item/channel-list-item.component';
import { StateViewComponent } from '@iptvnator/ui/state';

export interface RecentViewItem {
    channel: Channel;
    viewedAt: string;
}

@Component({
    selector: 'app-recent-view',
    templateUrl: './recent-view.component.html',
    styleUrls: ['./recent-view.component.scss'],
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [
        StateViewComponent,
        ChannelContextMenuComponent,
        ChannelScrollFocusDirective,
        ChannelListItemComponent,
        MatIconModule,
        NgTemplateOutlet,
        ScrollingModule,
        TranslatePipe,
    ],
})
export class RecentViewComponent {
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
    readonly folderMenu = inject(M3U_FAVORITE_FOLDER_MENU, { optional: true });

    readonly recentItems = input.required<RecentViewItem[]>();
    readonly searchTerm = input('');
    readonly channelEpgMap = input.required<Map<string, EpgProgram | null>>();
    readonly channelIconMap = input.required<Map<string, string>>();
    readonly progressTick = input.required<number>();
    readonly shouldShowEpg = input.required<boolean>();
    /** Row height for the virtual viewport; rows are uniform per list. */
    readonly itemSize = input(68);
    /** The fast-path kill switch also restores the non-virtual list. */
    readonly virtualScroll = isM3uChannelListFastPathEnabled();
    readonly openOnDoubleClick = input(false);
    readonly activeChannelUrl = input<string | undefined>();

    readonly channelSelected = output<Channel>();
    readonly channelPlaybackRequested = output<Channel>();
    readonly removeRecent = output<string>();

    /** The saved source these channels belong to; null for an opened file. */
    readonly playlistId = input<string | null>(null);
    readonly hiding = injectM3uChannelHiding();

    readonly contextMenuChannel = signal<Channel | null>(null);

    readonly filteredRecentItems = computed(() => {
        const recentItems = this.recentItems();
        const term = foldSearchText(this.searchTerm().trim());

        if (!term) {
            return recentItems;
        }

        return recentItems.filter(({ channel }) =>
            foldSearchText(
                `${channel.name ?? ''} ${channel.group?.title ?? ''}`
            ).includes(term)
        );
    });

    readonly enrichedRecentItems = computed(() => {
        const recentItems = this.filteredRecentItems();
        const epgMap = this.channelEpgMap();
        const iconMap = this.channelIconMap();
        const preferEpgLogos =
            this.settingsStore.preferEpgChannelLogos?.() ?? false;
        this.progressTick();
        // Progress is measured in the provider's EPG clock: the rows keep the
        // raw programme and the item shifts its times for display.
        const epgClockMs = epgProviderClockMs(
            Date.now(),
            this.settingsStore.resolvedEpgOffsetMinutes()
        );

        return recentItems.map(({ channel, viewedAt }) => {
            const epgProgram = resolveChannelEpgProgram(channel, epgMap);

            return {
                channel,
                viewedAt,
                epgKey: resolveChannelEpgLookupKey(channel) ?? '',
                epgProgram,
                logo: resolveChannelLogo(channel, iconMap, preferEpgLogos),
                progressPercentage: calculateEpgProgress(
                    epgProgram,
                    epgClockMs
                ),
            };
        });
    });

    trackByFn(_: number, item: RecentViewItem): string {
        return item.channel?.url;
    }

    onChannelClick(channel: Channel): void {
        this.channelSelected.emit(channel);
    }

    onChannelActivate(channel: Channel): void {
        if (this.openOnDoubleClick()) {
            this.channelPlaybackRequested.emit(channel);
        }
    }

    onRemoveRecent(channel: Channel, event: MouseEvent): void {
        event.stopPropagation();
        this.removeRecent.emit(channel.url);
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

    removeContextMenuChannel(): void {
        const channel = this.contextMenuChannel();
        if (!channel) {
            return;
        }

        this.channelContextMenu().close();
        this.removeRecent.emit(channel.url);
    }
}
