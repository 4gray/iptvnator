import { ChannelDrm } from './channel-drm.interface';
import type { PlaybackStreamSourceKind } from './portal-playback.interface';

/**
 * Represents channel object
 * TODO: define channel interface in iptv-parser library
 */
export interface Channel {
    id: string;
    url: string;
    name: string;
    group: {
        title: string;
    };
    tvg: {
        id: string;
        name: string;
        url: string;
        logo: string;
        rec: string;
    };
    epgParams?: string;
    timeshift?: string;
    catchup?: {
        type?: string;
        source?: string;
        days?: string;
    };
    http: {
        referrer: string;
        'user-agent': string;
        origin: string;
    };
    radio: string;
    drm?: ChannelDrm;
    /** Engine learned from the stream bytes; see `ResolvedPortalPlayback`. */
    sourceKind?: PlaybackStreamSourceKind;
    /** CORS mode of the media element; set only for a cross-origin retry. */
    crossOrigin?: 'anonymous';
    /** Raw M3U block of the entry as preserved by the playlist parser. */
    raw?: string;
}
