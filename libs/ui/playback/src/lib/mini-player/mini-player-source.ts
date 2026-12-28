import {
    computed,
    DestroyRef,
    effect,
    inject,
    signal,
    untracked,
} from '@angular/core';
import type {
    ResolvedPortalPlayback,
    VideoPlayer,
} from '@iptvnator/shared/interfaces';
import type { PlayerTimeUpdate } from '../playback-history/player-time-update';
import { MiniPlayerService } from './mini-player.service';
import { MINI_PLAYER_HOST } from './mini-player-action';
export { MINI_PLAYER_HOST } from './mini-player-action';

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
    player: () => VideoPlayer | null = () => null,
    canMove: () => boolean = () => true,
    revision: () => symbol | null = () => null
): MiniPlayerSource {
    if (inject(MINI_PLAYER_HOST, { optional: true })) return IDLE;
    const service = inject(MiniPlayerService);
    const playback = signal<ResolvedPortalPlayback | null>(null);
    const playing = signal(false);
    let isLive = false;
    let position = 0;
    let playingAt = 0;
    let open = false;

    let url: string | null = null;
    let token: symbol | null = null;
    // Clear eligibility as soon as the view enters multiview, recording
    // or recovery, even if navigation beats the next position update.
    const eligibleNow = computed(canMove);
    const fresh = () => playing() && Date.now() - playingAt < PLAYING_WINDOW_MS;
    const ready = () =>
        !!playback() && fresh() && revision() === token && canMove();

    effect(() => {
        const next = streamUrl() || null;
        const hasStream = next !== null;
        const application = revision();
        if (!eligibleNow()) playing.set(false);
        untracked(() => {
            // Another stream in the same player: what the previous one
            // reported says nothing about this one until it plays.
            if (next !== url || token !== application) {
                url = next;
                token = application;
                playback.set(null);
                playing.set(false);
                playingAt = 0;
            }
            if (hasStream === open) return;
            open = hasStream;
            if (open)
                service.pageStreamOpened(next ?? undefined, player(), ready);
            else service.pageStreamClosed(null, ready);
        });
    });
    inject(DestroyRef).onDestroy(() => {
        if (!open) return;
        // Child views can already be gone. Eligibility was sampled with
        // the last owned position, before teardown.
        const current = playback();
        service.pageStreamClosed(
            current && fresh() && token === revision()
                ? { playback: current, isLive, position, player: player() }
                : null,
            ready
        );
    });

    return {
        position(update, live) {
            isLive = live;
            if (Number.isFinite(update.currentTime))
                position = update.currentTime;
            // A pause or seek report says so; only playing reports count.
            const eligible = update.playing !== false && canMove();
            playing.set(eligible);
            if (eligible) playingAt = Date.now();
        },
        started(current) {
            playback.set(current);
        },
        ended() {
            playback.set(null);
            playing.set(false);
        },
    };
}
