import type {
    ResolvedPortalPlayback,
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
    next(
        session: MiniPlayerSession,
        signal: AbortSignal
    ): Promise<ResolvedPortalPlayback | null>;
}
