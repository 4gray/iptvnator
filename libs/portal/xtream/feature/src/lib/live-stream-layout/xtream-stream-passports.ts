import { Injectable, signal } from '@angular/core';
import type {
    StreamPassport,
    StreamPassportFacts,
    StreamPassportKey,
    StreamPassportUpdate,
} from '@iptvnator/shared/interfaces';

const mapKey = (key: StreamPassportKey) =>
    `${key.playlistId}:${key.contentType}:${key.itemId}`;

/** A live channel of an Xtream source as a passport key. */
export function livePassportKey(
    playlistId: string,
    xtreamId: number
): StreamPassportKey {
    return { playlistId, contentType: 'live', itemId: String(xtreamId) };
}

/**
 * Stream passport, write side: follows the stream the live player is on,
 * records how each start went and what the stream delivered, and keeps the
 * stored passports of the channel and its copies at hand.
 */
@Injectable()
export class XtreamStreamPassports {
    private readonly stored = signal<ReadonlyMap<string, StreamPassport>>(
        new Map()
    );
    private current: {
        key: StreamPassportKey;
        since: number;
        phase: 'starting' | 'playing' | 'failed';
    } | null = null;

    private get bridge() {
        const bridge = window.electron;
        return typeof bridge?.dbSaveStreamPassport === 'function' &&
            typeof bridge.dbGetStreamPassports === 'function'
            ? bridge
            : null;
    }

    /** The stored passport; a signal read, so views follow new records. */
    of(key: StreamPassportKey): StreamPassport | undefined {
        return this.stored().get(mapKey(key));
    }

    async load(keys: StreamPassportKey[]): Promise<void> {
        const bridge = this.bridge;
        if (!bridge || keys.length === 0) return;
        const found = await bridge.dbGetStreamPassports(keys).catch(() => []);
        if (!Array.isArray(found) || found.length === 0) return;
        this.stored.update((stored) => {
            const next = new Map(stored);
            for (const passport of found) next.set(mapKey(passport), passport);
            return next;
        });
    }

    /** The player turned to this stream; null when nothing is recorded. */
    begin(key: StreamPassportKey | null): void {
        this.current = key
            ? { key, since: Date.now(), phase: 'starting' }
            : null;
    }

    started(): void {
        const current = this.current;
        if (!current || current.phase === 'playing') return;
        const now = Date.now();
        // After a failure the stream came back by a retry: its wait is not
        // a start time.
        const startMs =
            current.phase === 'starting' ? now - current.since : null;
        current.phase = 'playing';
        this.save({ ...current.key, start: { at: now, ok: true, startMs } });
    }

    failed(): void {
        const current = this.current;
        if (!current || current.phase === 'failed') return;
        const update: StreamPassportUpdate =
            current.phase === 'playing'
                ? { ...current.key, dropped: true }
                : {
                      ...current.key,
                      start: { at: Date.now(), ok: false, startMs: null },
                  };
        current.phase = 'failed';
        this.save(update);
    }

    /** The stream broke off; the engine may still bring it back. */
    dropped(): void {
        const current = this.current;
        if (current?.phase === 'playing') {
            this.save({ ...current.key, dropped: true });
        }
    }

    facts(facts: StreamPassportFacts): void {
        const current = this.current;
        if (current?.phase === 'playing') this.save({ ...current.key, facts });
    }

    private save(update: StreamPassportUpdate): void {
        const bridge = this.bridge;
        if (!bridge) return;
        const key: StreamPassportKey = {
            playlistId: update.playlistId,
            contentType: update.contentType,
            itemId: update.itemId,
        };
        void bridge
            .dbSaveStreamPassport(update)
            .then(() => this.load([key]))
            .catch(() => undefined);
    }
}
