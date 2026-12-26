import { Injectable, signal } from '@angular/core';

/**
 * Shorter media is not taken for a film: panels answer an unavailable
 * channel with a short "offline" or "account expired" clip.
 */
const MIN_FINITE_STREAM_SECONDS = 120;

/** Bounds the session memory; the oldest entry is dropped first. */
const MAX_FINITE_STREAMS = 500;

/**
 * Streams the players found to have a fixed length although their owner could
 * only guess "live" from the URL (`ResolvedPortalPlayback.isLiveAssumed`),
 * such as a film delivered as an HLS playlist.
 *
 * Kept for the app session only. Stream URLs carry credentials, so the list
 * is neither stored nor logged.
 */
@Injectable({ providedIn: 'root' })
export class FiniteStreamsService {
    private readonly durations = signal<ReadonlyMap<string, number>>(new Map());

    /** Remembers a stream with its length; too short media is ignored. */
    report(streamUrl: string, durationSeconds: number): void {
        if (
            !streamUrl ||
            !Number.isFinite(durationSeconds) ||
            durationSeconds < MIN_FINITE_STREAM_SECONDS ||
            this.durations().has(streamUrl)
        ) {
            return;
        }
        this.durations.update((known) => {
            const next = new Map(known).set(streamUrl, durationSeconds);
            if (next.size > MAX_FINITE_STREAMS) {
                next.delete(next.keys().next().value as string);
            }
            return next;
        });
    }

    /** Length of a stream known to be finite, otherwise `null`. */
    durationOf(streamUrl: string | null | undefined): number | null {
        return streamUrl ? (this.durations().get(streamUrl) ?? null) : null;
    }
}
