import { EpgPreferencesService, injectChannelFrame } from '@iptvnator/services';
import { Store } from '@ngrx/store';
import { ClipboardModule } from '@angular/cdk/clipboard';
import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import {
    MAT_DIALOG_DATA,
    MatDialog,
    MatDialogModule,
    MatDialogRef,
} from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { EpgRuntimeBridgeService } from '@iptvnator/epg/data-access';
import {
    getM3uArchiveDays,
    isM3uCatchupPlaybackSupported,
} from '@iptvnator/shared/m3u-utils';
import { Channel } from '@iptvnator/shared/interfaces';
import {
    resolveChannelEpgLookupKey,
    selectActivePlaylistId,
} from '@iptvnator/m3u-state';
import { EpgMappingDialogComponent } from '../epg-mapping-dialog/epg-mapping-dialog.component';
import { DialogShellComponent } from '@iptvnator/ui/dialog';
import { dialogSize } from '@iptvnator/ui/dialog/dialog-size';
import { DialogFooterDirective } from '@iptvnator/ui/dialog';

interface ChannelDetailRow {
    readonly labelKey: string;
    readonly monospace: boolean;
    readonly value: string;
    /** What the copy button copies when the shown value is shortened or masked. */
    readonly copyValue?: string;
}

/**
 * A channel of an Xtream or Stalker source, mapped to the M3U channel shape
 * by its list. The dialog shows what is set and leaves out what only a
 * playlist has: the "not set" line and its own EPG mapping button (the
 * channel menu maps the guide for a portal channel).
 */
export interface PortalChannelDetails {
    readonly portalChannel: Channel;
    /** Days of archive the portal keeps; omit when the portal does not say. */
    readonly archiveDays?: number;
    /** The stream address as shown, with the password masked. */
    readonly shownStreamUrl?: string;
    /** The source, for the channel's kept frame (Labs). */
    readonly playlistId?: string;
}

/** An M3U channel, opened from a list outside its playlist. */
interface PlaylistChannelDetails {
    readonly channel: Channel;
    readonly playlistId: string;
}

type DetailField = readonly [
    labelKey: string,
    value: string | null | undefined,
    monospace?: boolean,
    copyValue?: string,
];

@Component({
    selector: 'app-channel-details-dialog',
    templateUrl: './channel-details-dialog.component.html',
    styleUrls: ['./channel-details-dialog.component.scss'],
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [
        DialogFooterDirective,
        DialogShellComponent,
        ClipboardModule,
        MatButtonModule,
        MatDialogModule,
        MatIconModule,
        TranslatePipe,
    ],
})
export class ChannelDetailsDialogComponent {
    private readonly epgPreferences = inject(EpgPreferencesService);
    private readonly translate = inject(TranslateService);
    private readonly data = inject<
        Channel | PortalChannelDetails | PlaylistChannelDetails
    >(MAT_DIALOG_DATA);
    readonly portal = 'portalChannel' in this.data ? this.data : null;
    private readonly playlistChannel =
        'playlistId' in this.data && 'channel' in this.data ? this.data : null;
    readonly channel =
        this.portal?.portalChannel ??
        this.playlistChannel?.channel ??
        (this.data as Channel);

    /** The channel's kept frame (Labs: channel frames), as a banner. */
    readonly frame = computed(() =>
        this.frameOf(this.playlistId, this.channel.name)
    );
    private readonly frameOf = injectChannelFrame();
    private readonly playlistId =
        this.portal?.playlistId ??
        this.playlistChannel?.playlistId ??
        inject(Store, { optional: true })?.selectSignal(
            selectActivePlaylistId
        )();

    /** Opens the dialog with the size every entry point shares. */
    static open(
        dialog: MatDialog,
        channel: Channel,
        playlistId?: string
    ): MatDialogRef<ChannelDetailsDialogComponent> {
        return dialog.open(ChannelDetailsDialogComponent, {
            ...dialogSize('md'),
            data: playlistId ? { channel, playlistId } : channel,
        });
    }

    /** The same dialog for a channel of an Xtream or Stalker source. */
    static openForPortal(
        dialog: MatDialog,
        details: PortalChannelDetails
    ): MatDialogRef<ChannelDetailsDialogComponent> {
        return dialog.open(ChannelDetailsDialogComponent, {
            ...dialogSize('md'),
            data: details,
        });
    }
    private readonly dialog = inject(MatDialog);
    private readonly dialogRef = inject(MatDialogRef, { optional: true });
    private readonly epgBridge = inject(EpgRuntimeBridgeService);
    get supportsEpgMapping(): boolean {
        return (
            !this.portal &&
            this.epgPreferences.enabled() &&
            this.epgBridge.supportsEpgMapping
        );
    }

    readonly archiveDays = this.portal
        ? (this.portal.archiveDays ?? 0)
        : getM3uArchiveDays(this.channel);
    readonly catchupAvailable = this.archiveDays > 0;
    readonly catchupPlaybackSupported = this.portal
        ? this.catchupAvailable
        : isM3uCatchupPlaybackSupported(this.channel);
    /** A portal that does not report its archive gets no catch-up row. */
    readonly showCatchup =
        !this.portal || this.portal.archiveDays !== undefined;

    readonly archiveWindowKey =
        this.archiveDays === 1
            ? 'CHANNELS.DETAILS_DIALOG.DAYS_ONE'
            : 'CHANNELS.DETAILS_DIALOG.DAYS_OTHER';

    /** Group, and "Radio" for a radio channel, under the channel name. */
    readonly subtitle =
        [
            this.channel.group?.title?.trim(),
            this.channel.radio === 'true'
                ? this.translate.instant('CHANNELS.DETAILS_DIALOG.RADIO')
                : '',
        ]
            .filter(Boolean)
            .join(' \u00b7 ') ||
        this.translate.instant('CHANNELS.DETAILS_DIALOG.TITLE');

    /** Every field the playlist sets for the channel, in reading order. */
    readonly rows: ChannelDetailRow[] = this.present([
        [
            'CHANNELS.DETAILS_DIALOG.STREAM_URL',
            this.portal?.shownStreamUrl ?? this.channel.url,
            true,
            this.channel.url,
        ],
        ['CHANNELS.DETAILS_DIALOG.CHANNEL_ID', this.channel.id, true],
        ...this.guideFields(),
        ['CHANNELS.DETAILS_DIALOG.TVG_REC', this.channel.tvg?.rec],
        ['CHANNELS.DETAILS_DIALOG.TIMESHIFT', this.channel.timeshift],
        ['CHANNELS.DETAILS_DIALOG.CATCHUP_TYPE', this.channel.catchup?.type],
        [
            'CHANNELS.DETAILS_DIALOG.CATCHUP_SOURCE',
            this.channel.catchup?.source,
            true,
        ],
        [
            'CHANNELS.DETAILS_DIALOG.HTTP_ORIGIN',
            this.channel.http?.origin,
            true,
        ],
        [
            'CHANNELS.DETAILS_DIALOG.HTTP_REFERRER',
            this.channel.http?.referrer,
            true,
        ],
        [
            'CHANNELS.DETAILS_DIALOG.HTTP_USER_AGENT',
            this.channel.http?.['user-agent'],
            true,
        ],
    ]);

    /**
     * Guide fields the playlist leaves out, named in one line. Archive and
     * HTTP fields are not listed: the catch-up row covers the first, and a
     * playlist without request headers is the usual case.
     */
    readonly missingLabelKeys: string[] = this.portal
        ? []
        : this.guideFields()
              .filter(([, value]) => !value?.trim())
              .map(([labelKey]) => labelKey);

    private guideFields(): DetailField[] {
        const tvg = this.channel.tvg;
        return [
            ['CHANNELS.DETAILS_DIALOG.TVG_ID', tvg?.id, true],
            ['CHANNELS.DETAILS_DIALOG.TVG_NAME', tvg?.name],
            ['CHANNELS.DETAILS_DIALOG.TVG_LOGO', tvg?.logo, true],
            ['CHANNELS.DETAILS_DIALOG.TVG_URL', tvg?.url, true],
            [
                'CHANNELS.DETAILS_DIALOG.EPG_PARAMS',
                this.channel.epgParams,
                true,
            ],
        ];
    }

    private present(fields: readonly DetailField[]): ChannelDetailRow[] {
        return fields
            .map(([labelKey, value, monospace = false, copyValue]) => ({
                copyValue,
                labelKey,
                monospace,
                value: value?.trim() ?? '',
            }))
            .filter((row) => row.value !== '');
    }

    openEpgMapping(): void {
        const channelKey = resolveChannelEpgLookupKey(this.channel);
        if (!channelKey) {
            return;
        }

        // The mapping dialog takes this one's place: two stacked dialogs
        // would need two dismissals to get back to the list.
        this.dialogRef?.close();
        EpgMappingDialogComponent.open(this.dialog, {
            channelKey,
            channelName: this.channel.name ?? channelKey,
        });
    }
}
