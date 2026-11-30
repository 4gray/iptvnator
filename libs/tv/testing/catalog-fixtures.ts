import {
    CATALOG_REFRESH_MS,
    catalogFingerprint,
    createProvider,
    ProviderTransport,
    ResidentLists,
    type CatalogEntry,
    type CatalogStore,
} from '@iptvnator/tv/data-access';
import type { Source } from '@iptvnator/tv/util';

export const NOW = Date.UTC(2026, 0, 10, 20);
/** Saved long enough ago that opening the list refreshes it. */
export const OLD = NOW - CATALOG_REFRESH_MS - 1;
export const source: Source = {
    id: 'stored',
    provider: 'xtream',
    name: 'Stored',
    url: 'https://provider.invalid',
    username: 'user',
    password: 'password',
};
export const movie = (name: string, id: number) => ({
    stream_id: id,
    name,
    category_id: '1',
    added: String(1700000000 + id),
});
export const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

export class MemoryStore implements CatalogStore {
    entries = new Map<string, { fingerprint: string; entry: CatalogEntry }>();
    reads = 0;
    writes: CatalogEntry[] = [];
    pruned?: Map<string, string>;
    /** Every write reports that the list did not fit. */
    full = false;
    /** The last write's check whether the TV left its source. */
    abandoned?: () => boolean;
    private waiting: (() => void)[] = [];
    save(part: string, entry: CatalogEntry, saved = source) {
        this.entries.set(`${saved.id}/${part}`, {
            fingerprint: catalogFingerprint(saved),
            entry,
        });
    }
    written() {
        return new Promise<void>((resolve) => this.waiting.push(resolve));
    }
    async read(sourceId: string, part: string, fingerprint: string) {
        this.reads++;
        const saved = this.entries.get(`${sourceId}/${part}`);
        return saved?.fingerprint === fingerprint ? saved.entry : undefined;
    }
    async write(
        sourceId: string,
        part: string,
        fingerprint: string,
        entry: CatalogEntry,
        abandoned?: () => boolean
    ) {
        this.abandoned = abandoned;
        if (!this.full) {
            this.entries.set(`${sourceId}/${part}`, { fingerprint, entry });
            this.writes.push(entry);
        }
        this.waiting.splice(0).forEach((resolve) => resolve());
        return !this.full;
    }
    async prune(keep: Map<string, string>) {
        this.pruned = keep;
    }
}

/** Serves `list()` for whole-list actions and `categories()` for category actions. */
export function provider(
    store: MemoryStore,
    list: (signal: AbortSignal) => Promise<unknown>,
    resident = new ResidentLists(),
    saved = source,
    now = () => NOW,
    categories: () => Promise<unknown> = async () => []
) {
    const calls: string[] = [];
    class Transport extends ProviderTransport {
        async request(
            _source: Source,
            route: 'xtream' | 'stalker' | 'parse',
            params: Record<string, string | number>,
            signal?: AbortSignal
        ) {
            const action = route === 'parse' ? 'parse' : String(params.action);
            calls.push(action);
            if (action.endsWith('_categories')) return categories();
            return list(signal ?? new AbortController().signal);
        }
    }
    const client = createProvider(
        saved,
        new Transport('https://backend.invalid'),
        async () => undefined,
        { store, resident, now }
    );
    return { client, calls, resident };
}
export const lists = (calls: string[]) =>
    calls.filter((call) => call === 'get_vod_streams' || call === 'parse');
export const first = async (
    client: ReturnType<typeof provider>['client'],
    page = 0
) => client.catalog('movie', '', page, '', new AbortController().signal);
/** A list download that waits until the test releases it. */
export const held = () => {
    let release!: (rows: unknown) => void;
    const list = () =>
        new Promise<unknown>((resolve) => {
            release = resolve;
        });
    return { list, release: (rows: unknown) => release(rows) };
};
