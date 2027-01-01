import { Injectable } from '@angular/core';
import type { EmbeddedMpvSession } from '@iptvnator/shared/interfaces';

/** How long a session without an owner keeps playing before it is ended. */
export const EMBEDDED_MPV_PARK_MS = 4000;

interface ParkedSession {
    readonly streamUrl: string;
    readonly snapshot: EmbeddedMpvSession;
    readonly timer: ReturnType<typeof setTimeout>;
}

interface HeldSession {
    readonly streamUrl: string;
    readonly snapshot: () => EmbeddedMpvSession | null;
    /** Makes the owner let go at once, without ending the session. */
    readonly letGo: () => void;
    /** The owner's teardown should park it for the page that follows. */
    keep: boolean;
}

/**
 * Lets a frame-copy Embedded MPV session outlive the player that started it,
 * so the mini player and the page can pass one running stream to each other
 * instead of opening it again (docs/architecture/mini-player.md).
 *
 * A session lives in the main process and its picture is attached to a
 * canvas by id, so a player can give it up without ending it:
 *
 * - `park` keeps it playing with no picture for a few seconds;
 * - `hold` registers the mini player's own session, which a page may take
 *   while the window is still on screen;
 * - `claim` hands either one to the player that starts the same stream.
 *
 * Nothing here knows about routes: `MiniPlayerService` says when a takeover
 * is expected and when it is off.
 */
@Injectable({ providedIn: 'root' })
export class EmbeddedMpvSessionHandover {
    /** A page is being left and the mini player may take its stream. */
    private expected = false;
    private readonly parked = new Map<string, ParkedSession>();
    private readonly held = new Map<string, HeldSession>();

    /** Set while a navigation that may open the mini player is in flight. */
    expectTakeover(expected: boolean): void {
        this.expected = expected;
    }

    get takeoverExpected(): boolean {
        return this.expected;
    }

    /** Only frame-copy controllers park sessions. A recording is never parked. */
    hasPlayingSession(streamUrl: string): boolean {
        for (const entry of this.parked.values()) {
            if (
                entry.streamUrl === streamUrl &&
                entry.snapshot.status === 'playing'
            )
                return true;
        }
        return false;
    }

    /** Keeps a session without an owner alive for the next player. */
    park(streamUrl: string, snapshot: EmbeddedMpvSession): void {
        const id = snapshot.id;
        const timer = setTimeout(() => this.end(id), EMBEDDED_MPV_PARK_MS);
        this.parked.set(id, { streamUrl, snapshot, timer });
    }

    /**
     * Registers the mini player's running session. The returned function is
     * the owner's part of teardown: it unregisters, and answers whether the
     * session should be parked instead of ended.
     */
    hold(
        id: string,
        session: Omit<HeldSession, 'keep'>
    ): () => { keep: boolean } {
        const entry: HeldSession = { ...session, keep: false };
        this.held.set(id, entry);
        return () => {
            if (this.held.get(id) === entry) this.held.delete(id);
            return { keep: entry.keep };
        };
    }

    /** A page opened `streamUrl`: the mini player's session is for it. */
    keepHeldFor(streamUrl: string): void {
        for (const entry of this.held.values())
            if (entry.streamUrl === streamUrl) entry.keep = true;
    }

    /**
     * The running session for `streamUrl`, now owned by the caller, or null.
     * Every other parked session ends: only one stream moves at a time.
     */
    claim(streamUrl: string): EmbeddedMpvSession | null {
        let claimed: EmbeddedMpvSession | null = null;
        for (const [id, entry] of [...this.parked]) {
            if (claimed || entry.streamUrl !== streamUrl) continue;
            clearTimeout(entry.timer);
            this.parked.delete(id);
            claimed = entry.snapshot;
        }
        this.endParked();
        if (claimed) return claimed;
        for (const [id, entry] of [...this.held]) {
            if (entry.streamUrl !== streamUrl) continue;
            const snapshot = entry.snapshot();
            if (!snapshot || snapshot.id !== id) continue;
            this.held.delete(id);
            entry.letGo();
            return snapshot;
        }
        return null;
    }

    /** Ends every parked session: nobody is coming for them. */
    endParked(): void {
        for (const id of [...this.parked.keys()]) this.end(id);
    }

    private end(id: string): void {
        const entry = this.parked.get(id);
        if (!entry) return;
        clearTimeout(entry.timer);
        this.parked.delete(id);
        void window.electron
            ?.disposeEmbeddedMpvSession(id)
            ?.catch(() => undefined);
    }
}
