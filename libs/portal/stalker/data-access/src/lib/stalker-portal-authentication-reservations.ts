import type { PlaylistMeta } from '@iptvnator/shared/interfaces';
import { stalkerPortalKey } from './stalker-token-cache';

interface PendingPortalAuthenticationReservation {
    count: number;
    readonly settled: Promise<void>;
    readonly resolve: () => void;
}

/**
 * Reference-counted authentication reservations keyed by normalized portal
 * endpoint and MAC. A wait ends only after every overlapping owner released.
 */
export class StalkerPortalAuthReservations {
    private readonly pending = new Map<
        string,
        PendingPortalAuthenticationReservation
    >();

    waitIfPending(playlist: PlaylistMeta): Promise<void> | undefined {
        return this.pending.get(stalkerPortalKey(playlist))?.settled;
    }

    /** Reserves every distinct portal key until the returned release runs. */
    reserve(...configurations: PlaylistMeta[]): () => void {
        const reservations = new Map<
            string,
            PendingPortalAuthenticationReservation
        >();
        for (const configuration of configurations) {
            const portalKey = stalkerPortalKey(configuration);
            if (reservations.has(portalKey)) {
                continue;
            }
            let reservation = this.pending.get(portalKey);
            if (!reservation) {
                let resolve: () => void = () => undefined;
                const settled = new Promise<void>((complete) => {
                    resolve = complete;
                });
                reservation = { count: 0, settled, resolve };
                this.pending.set(portalKey, reservation);
            }
            reservation.count += 1;
            reservations.set(portalKey, reservation);
        }

        let released = false;
        return () => {
            if (released) {
                return;
            }
            released = true;
            for (const [portalKey, reservation] of reservations) {
                reservation.count -= 1;
                if (reservation.count !== 0) {
                    continue;
                }
                if (this.pending.get(portalKey) === reservation) {
                    this.pending.delete(portalKey);
                }
                reservation.resolve();
            }
        };
    }
}
