import { Channel } from '@iptvnator/shared/interfaces';
import { PortalChannelDetails } from './channel-details-dialog.component';

export interface PortalChannelFields {
    readonly id: string | number;
    readonly name: string;
    readonly logo?: string | null;
    readonly category?: string | null;
    readonly epgId?: string | null;
    readonly streamUrl?: string;
    readonly shownStreamUrl?: string;
    readonly archiveDays?: number;
    /** The source, for the channel's kept frame (Labs). */
    readonly playlistId?: string;
}

/** An Xtream or Stalker channel in the shape the details dialog reads. */
export function toPortalChannelDetails(
    fields: PortalChannelFields
): PortalChannelDetails {
    const portalChannel = {
        id: String(fields.id),
        name: fields.name,
        url: fields.streamUrl ?? '',
        group: { title: fields.category?.trim() ?? '' },
        tvg: {
            id: fields.epgId?.trim() ?? '',
            logo: fields.logo?.trim() ?? '',
            name: '',
            rec: '',
            url: '',
        },
    } as Channel;

    return {
        portalChannel,
        archiveDays: fields.archiveDays,
        shownStreamUrl: fields.shownStreamUrl,
        playlistId: fields.playlistId,
    };
}

/**
 * An Xtream live address is `/live/<user>/<password>/<id>.<ext>`: the dialog
 * shows it without the password, the copy button still copies it whole.
 */
export function maskXtreamLivePassword(url: string): string {
    return url.replace(
        /(\/live\/[^/]+\/)[^/]+(\/[^/]+)$/,
        '$1\u2022\u2022\u2022\u2022\u2022\u2022$2'
    );
}
