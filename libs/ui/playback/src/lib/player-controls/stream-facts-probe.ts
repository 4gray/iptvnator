import { computed, effect, inject, untracked } from '@angular/core';
import type { StreamPassportFacts } from '@iptvnator/shared/interfaces';
import { PLAYBACK_SOURCE_SEARCH } from '../playback-diagnostic-panel/playback-source-search';
import type { PlayerController } from './player-controls.model';
import type { PlayerStreamStats } from './player-stream-stats.model';

/** How long a stream plays before its facts are read. */
export const STREAM_FACTS_AFTER_MS = 30_000;
/** Web engines measure the frame rate between two reads. */
const PRIME_BEFORE_MS = 2000;

const finite = (value: number | null | undefined): number | null =>
    typeof value === 'number' && Number.isFinite(value) && value > 0
        ? value
        : null;

const BROADCAST_FPS = [25, 30, 50, 60];

/**
 * An engine may only estimate the rate, and the estimate runs low (22.5 for
 * a 25 fps channel), so a value just under a broadcast rate is stored as
 * that rate.
 */
function standardFps(fps: number | null): number | null {
    if (fps === null) return null;
    const rate = BROADCAST_FPS.find((standard) => standard >= fps * 0.98);
    return rate && (rate - fps) / rate <= 0.15 ? rate : Math.round(fps);
}

/** A stats read is diagnostic only and must never break playback. */
function sampleStats(controller: PlayerController): Partial<PlayerStreamStats> {
    try {
        return controller.streamStats?.sample() ?? {};
    } catch {
        return {};
    }
}

function audioLanguages(controller: PlayerController): string[] {
    const languages = controller
        .state()
        .audioTracks.map((track) => track.language?.trim().toLowerCase())
        .filter((language): language is string => !!language);
    return [...new Set(languages)];
}

function bitrate(stats: Partial<PlayerStreamStats>): number | null {
    const video = finite(stats.videoBitrateBps);
    const tracks = video ? video + (finite(stats.audioBitrateBps) ?? 0) : null;
    return finite(stats.streamBitrateBps) ?? tracks;
}

/** The facts a passport keeps, or null when the engine knows none. */
export function readStreamFacts(
    controller: PlayerController
): StreamPassportFacts | null {
    const stats = sampleStats(controller);
    const facts: StreamPassportFacts = {
        width: finite(stats.width),
        height: finite(stats.height),
        fps: standardFps(finite(stats.nominalFps) ?? finite(stats.fps)),
        videoCodec: stats.videoCodec || null,
        audioCodec: stats.audioCodec || null,
        audioLanguages: audioLanguages(controller),
        bitrateBps: bitrate(stats),
    };
    const known = [
        facts.height,
        facts.videoCodec,
        facts.audioCodec,
        facts.bitrateBps,
    ].some(Boolean);
    return known ? facts : null;
}

/**
 * Hands the page what the stream delivered once it has played without a
 * break for {@link STREAM_FACTS_AFTER_MS}. Does nothing on a page that does
 * not ask for it.
 */
export function connectStreamFactsProbe(
    controller: () => PlayerController,
    isMain: () => boolean = () => true
): void {
    const page = inject(PLAYBACK_SOURCE_SEARCH, { optional: true });
    if (!page?.onStreamFacts) return;
    const playing = computed(() => controller().state().status === 'playing');
    effect((onCleanup) => {
        const player = controller();
        if (!playing() || !isMain()) return;
        const prime = setTimeout(
            () => readStreamFacts(player),
            STREAM_FACTS_AFTER_MS - PRIME_BEFORE_MS
        );
        const read = setTimeout(() => {
            const facts = untracked(() => readStreamFacts(player));
            if (facts) page.onStreamFacts?.(facts);
        }, STREAM_FACTS_AFTER_MS);
        onCleanup(() => {
            clearTimeout(prime);
            clearTimeout(read);
        });
    });
}
