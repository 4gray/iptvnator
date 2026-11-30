import { text } from '@iptvnator/tv/util';
import { unwrap } from './stalker-series';
import { StalkerSession, type StalkerRequests } from './stalker-session';

type Bulk = Record<string, unknown>;
type Subscriber = (error?: unknown, value?: Bulk) => void;
interface Flight {
    generation: number;
    controller: AbortController;
    subscribers: Set<Subscriber>;
}

const abortError = () => new DOMException('Aborted', 'AbortError');
const lifetimeMs = 5 * 60 * 1000;

/** Per-source bulk guide shared by preview and visible grid rows. */
export class StalkerEpgBulk {
    private cached?: { value: Bulk; expires: number; generation: number };
    private pending?: Flight;
    private disposed = false;

    constructor(private readonly session: StalkerSession) {}

    get(
        signal: AbortSignal,
        requests: StalkerRequests
    ): Promise<Bulk | undefined> {
        if (signal.aborted || this.disposed)
            return Promise.reject(abortError());
        const generation = this.session.generation;
        if (
            this.cached?.generation === generation &&
            this.cached.expires > Date.now()
        )
            return Promise.resolve(this.cached.value);
        const stale = this.pending;
        if (stale && stale.generation !== generation) {
            this.finish(stale);
            stale.controller.abort();
        }
        const flight = this.pending ?? {
            generation,
            controller: new AbortController(),
            subscribers: new Set<Subscriber>(),
        };
        if (!this.pending) {
            this.pending = flight;
            // Subscribe before starting, including for immediately resolved mocks.
            void Promise.resolve().then(() => this.load(flight, requests));
        }
        return new Promise((resolve, reject) => {
            const complete: Subscriber = (error, value) => {
                signal.removeEventListener('abort', cancel);
                flight.subscribers.delete(complete);
                if (error) reject(error);
                else resolve(value);
            };
            const cancel = () => {
                complete(abortError());
                if (!flight.subscribers.size && this.pending === flight) {
                    this.pending = undefined;
                    flight.controller.abort();
                }
            };
            flight.subscribers.add(complete);
            signal.addEventListener('abort', cancel, { once: true });
        });
    }

    private async load(flight: Flight, requests: StalkerRequests) {
        if (flight.controller.signal.aborted || this.disposed) return;
        try {
            const response = unwrap(
                await requests.request(
                    { type: 'itv', action: 'get_epg_info', period: 168 },
                    flight.controller.signal,
                    async () => undefined
                )
            );
            if (this.pending !== flight || this.disposed) return;
            if (flight.generation !== this.session.generation) {
                this.finish(flight);
                return;
            }
            const value =
                response &&
                typeof response === 'object' &&
                !Array.isArray(response)
                    ? (response as Bulk)
                    : {};
            this.cached = {
                value,
                expires: Date.now() + lifetimeMs,
                generation: flight.generation,
            };
            this.finish(flight, undefined, value);
        } catch (error) {
            if (this.pending === flight) this.finish(flight, error);
        }
    }

    private finish(flight: Flight, error?: unknown, value?: Bulk) {
        this.pending = undefined;
        for (const complete of flight.subscribers) complete(error, value);
    }

    dispose() {
        this.disposed = true;
        this.cached = undefined;
        if (this.pending) {
            const flight = this.pending;
            flight.controller.abort();
            this.finish(flight, abortError());
        }
    }
}

/** Normalize before deciding whether the bulk guide answers now. */
export function normalizePrograms(data: Record<string, unknown>[]) {
    return data
        .map((p) => ({
            title: text(p.name ?? p.title),
            description: text(p.descr),
            start:
                Number(p.start_timestamp) * 1000 ||
                Date.parse(text(p.time).replace(' ', 'T')),
            end:
                Number(p.stop_timestamp) * 1000 ||
                Date.parse(text(p.time_to).replace(' ', 'T')),
        }))
        .filter(
            (p) =>
                Number.isFinite(p.start) &&
                Number.isFinite(p.end) &&
                p.end > p.start
        );
}
