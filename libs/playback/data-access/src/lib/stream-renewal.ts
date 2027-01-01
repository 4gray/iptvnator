import type { ResolvedPortalPlayback } from '@iptvnator/shared/interfaces';

/**
 * A new connection may need an entirely new address and request headers.
 * Symbol keys follow renderer object spreads, but neither structured clone
 * (IPC / history) nor JSON carries the callback or its provider context.
 */
const renewal = Symbol('streamRenewal');
type Connection = Pick<
    ResolvedPortalPlayback,
    'streamUrl' | 'headers' | 'origin' | 'referer' | 'userAgent'
>;
type Renew = () => Promise<Connection>;

export function withStreamRenewal(
    playback: ResolvedPortalPlayback,
    renew: Renew
): ResolvedPortalPlayback {
    if (!playback.requiresFreshStreamUrl) return playback;
    return Object.assign(playback, { [renewal]: renew });
}

export function streamRenewalFor(
    playback: ResolvedPortalPlayback
): Renew | undefined {
    return (playback as ResolvedPortalPlayback & { [renewal]?: Renew })[
        renewal
    ];
}
