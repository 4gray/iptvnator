import { DestroyRef, inject, Injector } from '@angular/core';
import {
    channelFrameHashDistance,
    channelFrameKey,
    ChannelFramesService,
    ParentalLockService,
    scopedChannelFrameKey,
    SettingsStore,
} from '@iptvnator/services';
import {
    activePersonalScope,
    personalScopeGeneration,
} from '@iptvnator/services/profiles/active-scope';
import type { PersonalScope } from '@iptvnator/shared/interfaces/profiles';
import type { ResolvedPortalPlayback } from '@iptvnator/shared/interfaces';
import {
    encodeChannelFrame,
    findPlayingSource,
    grabChannelFrameSource,
    type ChannelFrameCandidate,
    type ChannelFrameSource,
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
    /** The profile watching when the session began, and its epoch. */
    readonly scope: PersonalScope;
    readonly generation: number;
    /** `ChannelFramesService.clearEpoch` at the start: a clear retires it. */
    readonly clearEpoch: number;
    /** `null` until the store answered whether the channel is due. */
    due: boolean | null;
    playedMs: number;
    next: number;
    best: ChannelFrameCandidate | null;
    lastHash: string | null;
    done: boolean;
    /** A grab is waiting for an animation frame. */
    grabbing: boolean;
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
 * Watches the picture under `host` every few seconds (the web players'
 * `<video>` or Embedded MPV's frame-copy canvas):
 * after 25, 70 and 150 s of playback it rates the picture and keeps the best
 * usable one, saved when the session ends or after the last candidate. A
 * channel captured less than a day ago is left alone, and nothing is taken
 * while the parental lock is open (locked categories are visible then).
 *
 * Call in an injection context; stops with it.
 */
export interface ChannelFrameCaptureIo {
    readonly findPlayingSource: typeof findPlayingSource;
    readonly grabChannelFrame: (
        source: ChannelFrameSource
    ) =>
        | ChannelFrameCandidate
        | 'tainted'
        | null
        | Promise<ChannelFrameCandidate | 'tainted' | null>;
    readonly encodeChannelFrame: typeof encodeChannelFrame;
}

const DOM_IO: ChannelFrameCaptureIo = {
    findPlayingSource,
    grabChannelFrame: grabChannelFrameSource,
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
        settings.channelFramesLab?.() === true && !parentalUnlocked();

    const flush = (finished: CaptureState | null) => {
        if (!finished || finished.done || !finished.best) return;
        finished.done = true;
        const { canvas, score } = finished.best;
        finished.best = null;
        // The lab or the profile may change while the picture encodes.
        void io.encodeChannelFrame(canvas).then((blob) =>
            blob &&
            blob.size > 0 &&
            enabled() &&
            personalScopeGeneration() === finished.generation &&
            frames.clearEpoch === finished.clearEpoch
                ? frames
                      .save({
                          playlistId: finished.target.playlistId,
                          title: finished.target.title,
                          blob,
                          score: score.score,
                          scope: finished.scope,
                      })
                      .catch((error) => logger.warn('Save failed', error))
                : undefined
        );
    };

    const consider = async (
        current: CaptureState,
        source: ChannelFrameSource
    ) => {
        current.grabbing = true;
        const candidate = await io.grabChannelFrame(source);
        current.grabbing = false;
        if (current.done) return;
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
            // An earlier, different picture stays the best one.
            if (
                current.best &&
                channelFrameHashDistance(current.best.score.hash, score.hash) <=
                    STILL_DISTANCE
            )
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
        // Nothing is read or kept while the lab is off or the lock is open.
        if (!enabled()) {
            state = null;
            return;
        }
        const target = channelFrameTarget(options.playback());
        if (
            target?.key !== state?.target.key ||
            state?.generation !== personalScopeGeneration() ||
            state?.clearEpoch !== frames.clearEpoch
        ) {
            flush(state);
            const scope = activePersonalScope();
            state = target
                ? {
                      target,
                      scope,
                      generation: personalScopeGeneration(),
                      clearEpoch: frames.clearEpoch,
                      due: null,
                      playedMs: 0,
                      next: 0,
                      best: null,
                      lastHash: null,
                      done: false,
                      grabbing: false,
                  }
                : null;
            const fresh = state;
            if (fresh) {
                void frames
                    .isDue(
                        scopedChannelFrameKey(
                            target?.playlistId,
                            target?.title,
                            scope
                        ) ?? ''
                    )
                    .then((due) => (fresh.due = due))
                    .catch(() => (fresh.done = true));
            }
        }
        const current = state;
        if (!current || current.done || current.due !== true) return;
        if (current.grabbing) return;
        const source = io.findPlayingSource(options.host);
        if (!source) return;
        current.playedMs += TICK_MS;
        const at = CHANNEL_FRAME_CANDIDATE_AT_S[current.next];
        if (at === undefined || current.playedMs < at * 1000) return;
        current.next += 1;
        void consider(current, source).then(() => {
            if (current.next >= CHANNEL_FRAME_CANDIDATE_AT_S.length) {
                flush(current);
                current.done = true;
            }
        });
    };

    const timer = setInterval(tick, TICK_MS);
    inject(DestroyRef).onDestroy(() => {
        clearInterval(timer);
        if (state && enabled()) flush(state);
        state = null;
    });
}
