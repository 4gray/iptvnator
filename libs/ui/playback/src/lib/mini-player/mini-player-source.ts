import {
    DestroyRef,
    effect,
    inject,
    InjectionToken,
    untracked,
} from '@angular/core';
import type {
    ResolvedPortalPlayback,
    VideoPlayer,
} from '@iptvnator/shared/interfaces';
import type { PlayerTimeUpdate } from '../playback-history/player-time-update';
import { MiniPlayerService } from './mini-player.service';

/** Set by the mini player on its own player, which must not hand itself over. */
export const MINI_PLAYER_HOST = new InjectionToken<boolean>('MINI_PLAYER_HOST');

/** A position older than this no longer proves the stream is playing. */
const PLAYING_WINDOW_MS = 4000;

/** What a page player reports so its stream can move to the mini player. */
export interface MiniPlayerSource {
    position(update: PlayerTimeUpdate, isLive: boolean): void;
    started(playback: ResolvedPortalPlayback): void;
    ended(): void;
}

const IDLE: MiniPlayerSource = {
    position: () => undefined,
    started: () => undefined,
    ended: () => undefined,
};

/**
 * Makes the player being constructed a page player: while it has a stream
 * the mini player stands down, and when it is destroyed while playing its
 * stream is offered to the mini player. Call in an injection context.
 */
export function createMiniPlayerSource(
    streamUrl: () => string | null | undefined,
    player: () => VideoPlayer | null = () => null
): MiniPlayerSource {
    if (inject(MINI_PLAYER_HOST, { optional: true })) return IDLE;
    const service = inject(MiniPlayerService);
    let playback: ResolvedPortalPlayback | null = null;
    let isLive = false;
    let position = 0;
    let playingAt = 0;
    let open = false;

    let url: string | null = null;

    effect(() => {
        const next = streamUrl() || null;
        const hasStream = next !== null;
        untracked(() => {
            // Another stream in the same player: what the previous one
            // reported says nothing about this one until it plays.
            if (next !== url) {
                url = next;
                playback = null;
                playingAt = 0;
            }
            if (hasStream === open) return;
            open = hasStream;
            if (open) service.pageStreamOpened(next ?? undefined, player());
            else service.pageStreamClosed(null);
        });
    });
    inject(DestroyRef).onDestroy(() => {
        if (!open) return;
        const playing =
            playback !== null && Date.now() - playingAt < PLAYING_WINDOW_MS;
        service.pageStreamClosed(
            playing && playback
                ? { playback, isLive, position, player: player() }
                : null
        );
    });

    return {
        position(update, live) {
            isLive = live;
            if (Number.isFinite(update.currentTime))
                position = update.currentTime;
            // A pause or seek report says so; only playing reports count.
            playingAt = update.playing === false ? 0 : Date.now();
        },
        started(current) {
            playback = current;
        },
        ended() {
            playback = null;
        },
    };
}
