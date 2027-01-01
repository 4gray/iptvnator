import { randomBytes } from 'node:crypto';

const TICKET_TTL_MS = 30 * 60_000;
const MAX_TICKETS = 64;

export interface AudioTicket {
    readonly url: URL;
    /** Marks one conversion of this ticket as ended. */
    release(): void;
}

/**
 * Tickets of the audio relay: a random id that stands for a provider target
 * the access guard already let through. A ticket lives while a conversion of
 * it runs and for 30 minutes after the last one ended, so a player's own
 * reconnects keep working and an unused ticket goes away.
 */
export class AudioConversionTickets {
    private readonly tickets = new Map<
        string,
        { readonly url: URL; expires: number; active: number }
    >();

    constructor(private readonly now: () => number) {}

    issue(url: URL): string {
        for (const [id, entry] of this.tickets) {
            if (
                this.expired(entry) ||
                (entry.active === 0 && this.tickets.size >= MAX_TICKETS)
            )
                this.tickets.delete(id);
        }
        const ticket = randomBytes(32).toString('base64url');
        this.tickets.set(ticket, {
            url,
            expires: this.now() + TICKET_TTL_MS,
            active: 0,
        });
        return ticket;
    }

    /** The ticket's target, or null for an unknown or expired ticket. */
    url(ticket: string): URL | null {
        const entry = this.tickets.get(ticket);
        if (entry && !this.expired(entry)) return entry.url;
        this.tickets.delete(ticket);
        return null;
    }

    /** Starts one conversion of a ticket `url` just returned. */
    begin(ticket: string): () => void {
        const entry = this.tickets.get(ticket);
        if (!entry) return () => undefined;
        entry.active++;
        return () => {
            entry.active--;
            entry.expires = this.now() + TICKET_TTL_MS;
        };
    }

    private expired(entry: { expires: number; active: number }): boolean {
        return entry.active === 0 && entry.expires <= this.now();
    }
}
