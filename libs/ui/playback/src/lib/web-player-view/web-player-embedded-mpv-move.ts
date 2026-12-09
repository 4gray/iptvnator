import {
    computed,
    effect,
    InjectionToken,
    linkedSignal,
    signal,
    untracked,
    type Signal,
} from '@angular/core';
import type { SettingsStore } from '@iptvnator/services';
import { isDashStreamUrl } from '@iptvnator/shared/m3u-utils';
import {
    VideoPlayer,
    type ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import type { PlaybackRecoverySession } from './playback-recovery-session';

interface PositionHandoff {
    readonly playback: ResolvedPortalPlayback;
    readonly startTime: number;
    /** The view has rendered Embedded MPV since the move. */
    reached: boolean;
}

/** Embedded MPV chosen from the notice for one video, not saved. */
interface VideoPlayerChoice {
    /** The saved player at the move; changing it ends the choice. */
    readonly savedPlayer: VideoPlayer;
}

export interface WebPlayerEmbeddedMpvMoveDeps {
    readonly playback: Signal<ResolvedPortalPlayback>;
    readonly isLive: Signal<boolean>;
    /** The player the view renders now. */
    readonly player: Signal<VideoPlayer>;
    readonly playerOverride: Signal<VideoPlayer | null>;
    /** Identifies the video; a new key ends the move's player choice. */
    readonly sessionKey: Signal<string>;
    readonly recovery: PlaybackRecoverySession;
    readonly settings: Pick<InstanceType<typeof SettingsStore>, 'player'>;
}

/**
 * Moves the web player view's current playback to Embedded MPV in place, for
 * the silent-audio notice of its engines. The move applies to this video
 * only: `selected` names Embedded MPV until the playback session key changes
 * or the user changes the saved player, and the saved setting is untouched.
 * It is offered only where the saved player governs this playback: not for
 * DASH or DRM sources, which hosts keep on Shaka engines, and not while a
 * host pins a player other than the saved one. A VOD continues from
 * the engine's position, handed to Embedded MPV for this playback object and
 * for the one Embedded MPV run the move starts: a later source, or a later
 * return to Embedded MPV through the settings, never inherits it.
 *
 * Construct it in an injection context; it watches the rendered player.
 */
export class WebPlayerEmbeddedMpvMove {
    private readonly handoff = signal<PositionHandoff | null>(null);
    /** Reset by every new video, so returning to this one starts afresh. */
    private readonly choice = linkedSignal<string, VideoPlayerChoice | null>({
        source: () => this.deps.sessionKey(),
        computation: () => null,
    });

    /** Embedded MPV while the moved video plays, otherwise `null`. */
    readonly selected = computed<VideoPlayer | null>(() => {
        const choice = this.choice();
        return choice !== null &&
            choice.savedPlayer === this.deps.settings.player()
            ? VideoPlayer.EmbeddedMpv
            : null;
    });

    /** The playback Embedded MPV opens: the view's, with a handed-off start. */
    readonly playback = computed(() => {
        const playback = this.deps.playback();
        const handoff = this.handoff();
        return handoff?.playback === playback
            ? { ...playback, startTime: handoff.startTime }
            : playback;
    });

    constructor(private readonly deps: WebPlayerEmbeddedMpvMoveDeps) {
        effect(() => {
            const onEmbeddedMpv = deps.player() === VideoPlayer.EmbeddedMpv;
            const handoff = untracked(this.handoff);
            if (!handoff) return;
            if (onEmbeddedMpv) {
                handoff.reached = true;
            } else if (handoff.reached) {
                this.handoff.set(null);
            }
        });
    }

    canMove(): boolean {
        const playback = this.deps.playback();
        const pinned = this.deps.playerOverride();
        return (
            !playback.drm &&
            !isDashStreamUrl(playback.streamUrl) &&
            (pinned === null || pinned === this.deps.settings.player())
        );
    }

    /** @param positionSeconds the web engine's current media time */
    move(positionSeconds: number): void {
        const playback = this.deps.playback();
        if (
            !this.deps.isLive() &&
            Number.isFinite(positionSeconds) &&
            positionSeconds > 0
        ) {
            this.handoff.set({
                playback,
                startTime: positionSeconds,
                reached: false,
            });
        }
        // A recovery switch's temporary web engine outranks any preference,
        // so it is dropped in the same turn to move straight to Embedded MPV.
        this.choice.set({
            savedPlayer: this.deps.settings.player(),
        });
        this.deps.recovery.clearTemporaryPlayerOverride();
    }
}

export const WEB_PLAYER_EMBEDDED_MPV_MOVE =
    new InjectionToken<WebPlayerEmbeddedMpvMove>(
        'Moves web player view playback to Embedded MPV'
    );
