import {
    buildStalkerLiveNavigationTarget,
    buildXtreamNavigationTarget,
    OPEN_M3U_CHANNEL_ID_STATE_KEY,
    OPEN_M3U_CHANNEL_URL_STATE_KEY,
    resolveOpenM3uChannelId,
} from '@iptvnator/portal/shared/util';
import type { ResolvedPortalPlayback } from '@iptvnator/shared/interfaces';

export interface MiniPlayerReturnTarget {
    readonly url: string;
    readonly state?: Record<string, unknown>;
    /** The page must start the title again itself (movies and episodes). */
    readonly resume: boolean;
}

interface ReturnSource {
    readonly playback: ResolvedPortalPlayback;
    readonly isLive: boolean;
    readonly returnUrl: string;
    readonly returnState: unknown;
}

/** A URL without its query and fragment: two URLs of one page compare equal. */
export function pagePath(url: string): string {
    return url.split(/[?#]/)[0].replace(/\/+$/, '');
}

/**
 * Where the mini player's "back" leads.
 *
 * A live channel and any M3U entry go through the open-on-arrival contract
 * of their source (the same one global favorites and search use), so the
 * channel is selected and playing in its own category. A portal movie or
 * episode goes back to the page it was left on, with that page's history
 * state, and the page starts it again from the saved position.
 */
export function miniPlayerReturnTarget(
    source: ReturnSource
): MiniPlayerReturnTarget {
    const { playback, returnUrl } = source;
    const fallback: MiniPlayerReturnTarget = {
        url: returnUrl,
        state: historyState(source.returnState),
        resume: !source.isLive,
    };
    const [, workspace, kind, playlistId] = pagePath(returnUrl).split('/');
    if (workspace !== 'workspace' || !playlistId) return fallback;
    // Rows can share an address. Catch-up plays a different address
    // altogether, so its page provides the underlying channel id.
    if (kind === 'playlists' && playback.streamUrl) {
        const channelId = String(
            playback.catalogIdentity?.id ??
                resolveOpenM3uChannelId(source.returnState)
        ).trim();
        return {
            url: `/workspace/playlists/${playlistId}/all`,
            state: channelId
                ? { [OPEN_M3U_CHANNEL_ID_STATE_KEY]: channelId }
                : { [OPEN_M3U_CHANNEL_URL_STATE_KEY]: playback.streamUrl },
            resume: false,
        };
    }
    if (!source.isLive) return fallback;
    const itemId = playback.catalogIdentity?.id;

    if (kind === 'xtreams' && itemId !== undefined) {
        const target = buildXtreamNavigationTarget({
            playlistId,
            type: 'live',
            itemId,
            title: playback.title,
            imageUrl: playback.thumbnail ?? null,
        });
        return target.state
            ? { url: joinLink(target.link), state: target.state, resume: false }
            : fallback;
    }
    if (kind === 'stalker' && itemId !== undefined) {
        const target = buildStalkerLiveNavigationTarget({
            playlistId,
            itemId,
            title: playback.title,
            imageUrl: playback.thumbnail ?? null,
        });
        return target
            ? { url: joinLink(target.link), state: target.state, resume: false }
            : fallback;
    }
    return fallback;
}

function joinLink(link: readonly unknown[]): string {
    return link
        .map((segment, index) =>
            index === 0 ? String(segment) : encodeURIComponent(String(segment))
        )
        .join('/');
}

/** The left page's own history state, without the router's bookkeeping. */
function historyState(state: unknown): Record<string, unknown> | undefined {
    if (!state || typeof state !== 'object') return undefined;
    const rest = { ...(state as Record<string, unknown>) };
    delete rest['navigationId'];
    return Object.keys(rest).length ? rest : undefined;
}

/** A Stalker search detail has no route or saved item to reopen. */
export function canReturnToMiniPlayerPage(url: string): boolean {
    return !/^\/workspace\/stalker\/[^/]+\/search(?:[/?#]|$)/.test(url);
}
