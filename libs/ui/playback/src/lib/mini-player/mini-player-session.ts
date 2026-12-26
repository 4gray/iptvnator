import {
    type ResolvedPortalPlayback,
    VideoPlayer,
} from '@iptvnator/shared/interfaces';
import type { MiniPlayerReturnTarget } from './mini-player-return';

/** What a page player hands over when its page is left while it plays. */
export interface MiniPlayerOffer {
    readonly playback: ResolvedPortalPlayback;
    readonly isLive: boolean;
    /** Seconds reached on the page; where the mini player resumes a title. */
    readonly position: number;
    /** Engine the page played it with (HTML5 for a DASH channel, say). */
    readonly player?: VideoPlayer | null;
}

/** The stream playing in the mini player, and the page it came from. */
export interface MiniPlayerSession extends MiniPlayerOffer {
    /** Distinguishes two hand-overs of the same stream. */
    readonly key: string;
    readonly returnUrl: string;
    readonly returnState: unknown;
    /**
     * A channel started in the window itself, from a list that stays on
     * screen (`MiniPlayerPreviewService`). When the setting is off,
     * it lives only as long as the page of that list.
     */
    readonly preview?: {
        readonly channel: string;
        /** The channel's own page, where a click on the window leads. */
        readonly target: MiniPlayerReturnTarget;
    };
}

/**
 * Finds what follows the episode the mini player plays. The window has no
 * page behind it, so the app provides this from the source's own data.
 */
export interface MiniPlayerNextEpisode {
    renew(session: MiniPlayerSession): Promise<ResolvedPortalPlayback | null>;
    next(
        session: MiniPlayerSession,
        signal: AbortSignal
    ): Promise<ResolvedPortalPlayback | null>;
}

/** The old stream's address and credentials are valid only for its first connection. */
async function renewMiniPlayerSession(
    session: MiniPlayerSession,
    load: () => Promise<MiniPlayerNextEpisode>
): Promise<MiniPlayerSession | null> {
    if (session.isLive) return null;
    try {
        const fresh = await (await load()).renew(session);
        if (!fresh?.streamUrl) return null;
        return {
            ...session,
            playback: {
                ...fresh,
                title: session.playback.title,
                contentInfo: session.playback.contentInfo,
                startTime: session.position,
                requiresFreshStreamUrl: true,
            },
        };
    } catch {
        // Never retry the consumed URL if the provider cannot renew it.
        return null;
    }
}

export function prepareMiniPlayerSession(
    offer: MiniPlayerOffer,
    leaving: { url: string; state: unknown },
    sequence: number,
    load: () => Promise<MiniPlayerNextEpisode>
) {
    const session = {
        ...offer,
        // Embedded MPV takes its start from the descriptor itself.
        playback: offer.isLive
            ? offer.playback
            : { ...offer.playback, startTime: offer.position },
        key: `mini-player-${sequence}`,
        returnUrl: leaving.url,
        returnState: leaving.state,
    };
    return offer.player !== VideoPlayer.EmbeddedMpv &&
        offer.playback.requiresFreshStreamUrl
        ? renewMiniPlayerSession(session, load)
        : session;
}

/**
 * The native-view Embedded MPV engine draws in a platform window under
 * the page, which cannot follow a floating element yet.
 */
export async function canFloatPlayer(
    player: VideoPlayer | null | undefined
): Promise<boolean> {
    if (player === VideoPlayer.MPV || player === VideoPlayer.VLC) return false;
    if (player !== VideoPlayer.EmbeddedMpv) return true;
    try {
        const support = await window.electron?.getEmbeddedMpvSupport?.();
        return support?.supported === true && support.engine === 'frame-copy';
    } catch {
        return false;
    }
}
