import { DestroyRef, inject, Injector } from '@angular/core';
import {
    channelFrameHashDistance,
    channelFrameKey,
    ChannelFramesService,
    ParentalLockService,
    SettingsStore,
} from '@iptvnator/services';
import type { ResolvedPortalPlayback } from '@iptvnator/shared/interfaces';
import {
    encodeChannelFrame,
    findPlayingVideo,
    grabChannelFrame,
    type ChannelFrameCandidate,
} from './channel-frame-grab';
import { createLogger } from '@iptvnator/shared/logging';

const logger = createLogger('Channel frames');

const TICK_MS = 5_000;
/**
 * Seconds of actual playback before each candidate. The first ~20 s after a
 * zap are often a provider ident, a black gap or a buffering spinner.
 */
export const CHANNEL_FRAME_CANDIDATE_AT_S = [25, 70, 150] as const;
/** Candidates this close to the previous one are a still slate. */
const STILL_DISTANCE = 2;

interface CaptureTarget {
    readonly key: string;
    readonly playlistId: string;
    readonly title: string;
}

interface CaptureState {
    readonly target: CaptureTarget;
    /** `null` until the store answered whether the channel is due. */
    due: boolean | null;
    playedMs: number;
    next: number;
    best: ChannelFrameCandidate | null;
    lastHash: string | null;
    done: boolean;
}

export function channelFrameTarget(
    playback: ResolvedPortalPlayback | null
): CaptureTarget | null {
    if (!playback?.isLive) return null;
    const playlistId = playback.catalogIdentity?.playlistId;
    const key = channelFrameKey(playlistId, playback.title);
    return key && playlistId
        ? { key, playlistId, title: playback.title.trim() }
        : null;
}

/**
 * Keeps one good frame per watched live channel for the dashboard covers.
 * Watches the built-in web players' `<video>` under `host` every few seconds:
 * after 25, 70 and 150 s of playback it rates the picture and keeps the best
 * usable one, saved when the session ends or after the last candidate. A
 * channel captured less than a day ago is left alone, and nothing is taken
 * while the parental lock is open (locked categories are visible then).
 *
 * Call in an injection context; stops with it.
 */
export interface ChannelFrameCaptureIo {
    readonly findPlayingVideo: typeof findPlayingVideo;
    readonly grabChannelFrame: typeof grabChannelFrame;
    readonly encodeChannelFrame: typeof encodeChannelFrame;
}

const DOM_IO: ChannelFrameCaptureIo = {
    findPlayingVideo,
    grabChannelFrame,
    encodeChannelFrame,
};

export function startChannelFrameCapture(options: {
    readonly host: HTMLElement;
    readonly playback: () => ResolvedPortalPlayback | null;
    /** Tests replace the canvas work. */
    readonly io?: ChannelFrameCaptureIo;
}): void {
    if (typeof document === 'undefined') return;
    const io = options.io ?? DOM_IO;
    const settings = inject(SettingsStore);
    const frames = inject(ChannelFramesService);
    const injector = inject(Injector);
    let state: CaptureState | null = null;

    // Resolved on use: most player hosts never reach a capture.
    const parentalUnlocked = () =>
        injector.get(ParentalLockService, null)?.unlocked?.() === true;
    const enabled = () =>
        settings.channelFrameCovers?.() !== false && !parentalUnlocked();

    const flush = (finished: CaptureState | null) => {
        if (!finished || finished.done || !finished.best) return;
        finished.done = true;
        const { canvas, score } = finished.best;
        finished.best = null;
        void io.encodeChannelFrame(canvas).then((blob) =>
            blob && blob.size > 0
                ? frames
                      .save({
                          playlistId: finished.target.playlistId,
                          title: finished.target.title,
                          blob,
                          score: score.score,
                      })
                      .catch((error) => logger.warn('Save failed', error))
                : undefined
        );
    };

    const consider = (current: CaptureState, video: HTMLVideoElement) => {
        const candidate = io.grabChannelFrame(video);
        if (candidate === 'tainted') {
            current.done = true;
            current.best = null;
            return;
        }
        if (!candidate) return;
        const { score } = candidate;
        const still =
            current.lastHash !== null &&
            score.hash !== '' &&
            channelFrameHashDistance(current.lastHash, score.hash) <=
                STILL_DISTANCE;
        current.lastHash = score.hash;
        if (still) {
            // Two identical pictures a minute apart: a slate, not a show.
            current.best = null;
            return;
        }
        if (
            score.usable &&
            (!current.best || score.score > current.best.score.score)
        ) {
            current.best = candidate;
        }
    };

    const tick = () => {
        const target = channelFrameTarget(options.playback());
        if (target?.key !== state?.target.key) {
            flush(state);
            state = target
                ? {
                      target,
                      due: null,
                      playedMs: 0,
                      next: 0,
                      best: null,
                      lastHash: null,
                      done: false,
                  }
                : null;
            const fresh = state;
            if (fresh) {
                void frames
                    .isDue(fresh.target.key)
                    .then((due) => (fresh.due = due))
                    .catch(() => (fresh.done = true));
            }
        }
        const current = state;
        if (!current || current.done || current.due !== true) return;
        if (!enabled()) {
            current.best = null;
            return;
        }
        const video = io.findPlayingVideo(options.host);
        if (!video) return;
        current.playedMs += TICK_MS;
        const at = CHANNEL_FRAME_CANDIDATE_AT_S[current.next];
        if (at === undefined || current.playedMs < at * 1000) return;
        current.next += 1;
        consider(current, video);
        if (current.next >= CHANNEL_FRAME_CANDIDATE_AT_S.length) {
            flush(current);
            current.done = true;
        }
    };

    const timer = setInterval(tick, TICK_MS);
    inject(DestroyRef).onDestroy(() => {
        clearInterval(timer);
        if (state && enabled()) flush(state);
        state = null;
    });
}
