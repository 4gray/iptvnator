import { withStreamRenewal } from '@iptvnator/playback/data-access';
import type {
    PlaylistMeta,
    ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import {
    buildStalkerExternalPlaybackHeaders,
    getStalkerPortalOrigin,
    isCrossOriginStalkerStream,
    STALKER_MAG_USER_AGENT,
} from '../../stalker-live-playback.utils';
import {
    resolveStalkerPlaybackLink,
    type StalkerPlayerRequestDeps,
} from './stalker-player-request.utils';

type LinkRequest = Parameters<typeof resolveStalkerPlaybackLink>[1];

function connection(
    deps: StalkerPlayerRequestDeps,
    playlist: PlaylistMeta,
    streamUrl: string
) {
    const token = deps.stalkerSession.getCachedToken(playlist._id);
    const headers = buildStalkerExternalPlaybackHeaders(
        playlist,
        token,
        streamUrl
    );
    const crossOrigin = isCrossOriginStalkerStream(playlist, streamUrl);
    const portal = getStalkerPortalOrigin(playlist);
    return {
        streamUrl,
        headers,
        userAgent:
            headers['User-Agent'] ||
            playlist.userAgent ||
            STALKER_MAG_USER_AGENT,
        referer: crossOrigin ? undefined : playlist.referrer || portal,
        origin: crossOrigin ? undefined : playlist.origin || portal,
    };
}

/** Capture the exact resolved command while the page still owns its selection. */
export function stalkerPlaybackWithRenewal(
    deps: StalkerPlayerRequestDeps,
    request: LinkRequest,
    playback: ResolvedPortalPlayback
): ResolvedPortalPlayback {
    const { playlist, selectedContentType, cmd, series, forcedContentType } =
        request;
    const current = () =>
        deps.portalRepair?.applyOverride(playlist) ?? playlist;
    const transport = connection(
        deps,
        request.freshLink ? current() : playlist,
        playback.streamUrl
    );
    return withStreamRenewal({ ...playback, ...transport }, async () => {
        // One create_link for the playing item. No catalog, history write
        // or access to a store that might already show another playlist.
        const { streamUrl } = await resolveStalkerPlaybackLink(deps, {
            playlist,
            selectedContentType,
            cmd,
            series,
            forcedContentType,
            freshLink: true,
        });
        return connection(deps, current(), streamUrl);
    });
}
