import { getStalkerLiveRowGenre } from '@iptvnator/shared/interfaces';
import {
    buildStalkerLiveNavigationTarget,
    buildXtreamNavigationTarget,
    WorkspaceNavigationTarget,
} from './workspace-portal-navigation';

/**
 * History-state key the M3U player consumes on arrival to select the channel
 * with this stream URL (`VideoPlayerComponent`, `all` view). Global search
 * writes the same key.
 */
export const OPEN_M3U_CHANNEL_URL_STATE_KEY = 'openM3uChannelUrl';

/**
 * History-state key the M3U player consumes on arrival to select the channel
 * with this id (`Channel.id` of the saved playlist document). For callers
 * that know the channel but must not hold its stream address, such as the
 * Sports lab, whose answers come from the read-only EPG worker.
 */
export const OPEN_M3U_CHANNEL_ID_STATE_KEY = 'openM3uChannelId';

/** Lands on an M3U playlist's `all` view with the channel selected. */
export function buildM3uChannelNavigationTarget(
    playlistId: string,
    channelId: string
): WorkspaceNavigationTarget | null {
    const playlist = (playlistId ?? '').trim();
    const channel = (channelId ?? '').trim();
    if (!playlist || !channel) return null;
    return {
        link: ['/workspace', 'playlists', playlist, 'all'],
        state: { [OPEN_M3U_CHANNEL_ID_STATE_KEY]: channel },
    };
}

/**
 * The stream URL an arrival asks the M3U player to open: the URL handed over
 * directly, else the URL of the channel named by id. Empty when neither
 * names a channel of this playlist.
 */
export function resolveOpenM3uChannelUrl(
    state: unknown,
    channels: readonly { id?: string; url?: string }[]
): string {
    const record = (state ?? {}) as Record<string, unknown>;
    const url = record[OPEN_M3U_CHANNEL_URL_STATE_KEY];
    if (typeof url === 'string' && url.trim()) return url.trim();
    const id = record[OPEN_M3U_CHANNEL_ID_STATE_KEY];
    if (typeof id !== 'string' || !id.trim()) return '';
    return channels.find((channel) => channel.id === id.trim())?.url ?? '';
}

/**
 * The channel id an arrival names, when it names the channel by id and not
 * by URL. Two rows of a playlist may share a stream URL, so an id target
 * must be selected by id.
 */
export function resolveOpenM3uChannelId(state: unknown): string {
    const record = (state ?? {}) as Record<string, unknown>;
    const url = record[OPEN_M3U_CHANNEL_URL_STATE_KEY];
    if (typeof url === 'string' && url.trim()) return '';
    const id = record[OPEN_M3U_CHANNEL_ID_STATE_KEY];
    return typeof id === 'string' ? id.trim() : '';
}

/**
 * Whether a channel is the one an arrival asks for: the row with the named
 * id, else a row with the target stream URL.
 */
export function isOpenM3uChannelTarget(
    state: unknown,
    channel: { id?: string; url?: string },
    targetUrl: string
): boolean {
    const id = resolveOpenM3uChannelId(state);
    return id ? channel.id === id : channel.url === targetUrl;
}

/**
 * The fields a live collection row needs to be located inside its owning
 * playlist. Both `UnifiedCollectionItem` and `UnifiedFavoriteChannel` satisfy
 * it, so the EPG-panel chip (resolved from the active item) and the row
 * context menu (resolved from the list row) share one verdict.
 */
export interface LiveCollectionPlaylistNavigationSource {
    sourceType: string;
    playlistId: string;
    /** Absent on `UnifiedFavoriteChannel`, whose rows are always live. */
    contentType?: string;
    name?: string;
    logo?: string | null;
    xtreamId?: number | null;
    streamUrl?: string;
    /** Stalker channel id (`UnifiedCollectionItem.stalkerId`). */
    stalkerId?: string | number | null;
    /**
     * Stalker: used as the fallback genre unless it is a section marker.
     * Favorites/recent rows written by the app carry the SECTION marker here
     * (`'itv'`), which is not a genre.
     */
    categoryId?: string | number | null;
    /** Stalker: the stored row; its `tv_genre_id` is the channel's real genre. */
    stalkerItem?: unknown;
    /** Stalker: the genre already resolved by `resolveStalkerLiveGenreId` (list rows). */
    stalkerGenreId?: string | null;
    /** `'true'` for radio stations, which live in a different Stalker section. */
    radio?: string;
}

/**
 * "Open in playlist" for a live channel shown outside its playlist (global
 * favorites/recent, a portal's own favorites/recent tabs).
 *
 * The target is the channel itself, not the playlist root: Xtream lands on
 * the live layout with `openXtreamLiveItemId`, which its auto-open state
 * service turns into a playing, selected channel; M3U lands on the player's
 * `all` view with `openM3uChannelUrl`, which selects the channel by URL;
 * Stalker lands on the ITV section with `openStalkerLiveItemId`, which
 * `StalkerLiveAutoOpen` resolves through the full channel list cache. Stalker
 * radio stations return `null`: they live in the separate `radio` section,
 * whose station list is legacy-paged and has no open-on-arrival contract.
 *
 * Like `getUnifiedCollectionDetailNavigation`, this never degrades to a
 * playlist-only route: without a positive stream id (Xtream), a stream URL
 * (M3U) or a channel id (Stalker) the caller is expected to hide the action.
 */
export function getLiveCollectionPlaylistNavigation(
    source: LiveCollectionPlaylistNavigationSource
): WorkspaceNavigationTarget | null {
    if (source.contentType !== undefined && source.contentType !== 'live') {
        return null;
    }

    const playlistId = (source.playlistId ?? '').trim();
    if (!playlistId) {
        return null;
    }

    if (source.sourceType === 'xtream') {
        const streamId = Number(source.xtreamId);
        if (!Number.isFinite(streamId) || streamId <= 0) {
            return null;
        }

        return buildXtreamNavigationTarget({
            playlistId,
            type: 'live',
            itemId: streamId,
            title: source.name,
            imageUrl: source.logo ?? null,
        });
    }

    if (source.sourceType === 'm3u') {
        const streamUrl = (source.streamUrl ?? '').trim();
        if (!streamUrl) {
            return null;
        }

        return {
            link: ['/workspace', 'playlists', playlistId, 'all'],
            state: { [OPEN_M3U_CHANNEL_URL_STATE_KEY]: streamUrl },
        };
    }

    if (source.sourceType === 'stalker') {
        if (source.radio === 'true') {
            return null;
        }
        // The stored row is the authority on the provider id: the collection
        // services mint a synthetic list-only id (`<playlist>-<index>`, or
        // `-` for a blank `id` beside a valid `stream_id`) for rows they
        // cannot identify, and the ITV catalog can never match those.
        const itemId =
            source.stalkerItem === undefined || source.stalkerItem === null
                ? source.stalkerId
                : resolveStalkerProviderId(source.stalkerItem);
        if (!itemId) {
            return null;
        }

        return buildStalkerLiveNavigationTarget({
            playlistId,
            itemId,
            categoryId: resolveStalkerLiveGenreId(source),
            title: source.name,
            imageUrl: source.logo ?? null,
        });
    }

    return null;
}

/**
 * The Stalker live row's genre for the auto-open fallback: an already
 * resolved value, else the stored row's `tv_genre_id` (genre ids are opaque
 * portal strings, numeric on most panels but not all), else `categoryId`
 * unless it is a section marker — app-written favorites/recent carry
 * `'itv'` there, which is not a genre.
 */
export function resolveStalkerLiveGenreId(
    source: Pick<
        LiveCollectionPlaylistNavigationSource,
        'stalkerGenreId' | 'stalkerItem' | 'categoryId'
    >
): string | null {
    const stored = source.stalkerItem;
    return (
        String(source.stalkerGenreId ?? '').trim() ||
        getStalkerLiveRowGenre(stored, source.categoryId) ||
        // An authoritative row answers even without a genre: a genreless
        // channel lives in the All list, and a portal without a full list
        // would otherwise land on the empty "select a category" screen.
        (stored === undefined || stored === null ? null : '*')
    );
}

/**
 * The stored Stalker LIVE row's provider id: the first NON-BLANK of
 * `id`/`stream_id`, or `null` for an id-less row. Exactly the fields the
 * ITV cache mapper and crawler identify a channel by — `series_id` /
 * `movie_id` name VOD entities that no channel list can match, so a row
 * carrying only those is not openable here. (Unlike the collection
 * services' extractor, a blank `id` does not shadow a valid `stream_id`.)
 */
export function resolveStalkerProviderId(item: unknown): string | null {
    if (!item || typeof item !== 'object') {
        return null;
    }
    const raw = item as Record<string, unknown>;
    for (const key of ['id', 'stream_id']) {
        const value = String(raw[key] ?? '').trim();
        if (value) {
            return value;
        }
    }
    return null;
}
