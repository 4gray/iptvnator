import { sha256 } from '@noble/hashes/sha2.js';
import { tvStorageKey, type Source } from '@iptvnator/tv/util';
import {
    catalogueArtworkEnabled,
    safeCataloguePoster,
} from './catalogue-artwork';

const SLOTS = 48;
const FALLBACK_SLOTS = 32;
const MAX_REFS = 12;
const RECORD_BYTES = 10 * 1024;
const INDEX_CHARS = 8192;
const hex = /^[0-9a-f]{64}$/;
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
type Ref = [string, string];
type IndexRow = [string, number] | null;
type Record = [1, string, Ref[]];
const key = (i: number | 'index') =>
    tvStorageKey('iptvnator:resume-art-ref:v1:' + i);
function hash(value: string) {
    return Array.from(sha256(new TextEncoder().encode(value)), (byte) =>
        byte.toString(16).padStart(2, '0')
    ).join('');
}
function index(store: Store): IndexRow[] {
    const raw = store.getItem(key('index'));
    if (raw && raw.length <= INDEX_CHARS) {
        try {
            const rows = JSON.parse(raw);
            if (
                Array.isArray(rows) &&
                rows.length === SLOTS &&
                rows.every(
                    (row) =>
                        row === null ||
                        (Array.isArray(row) &&
                            row.length === 2 &&
                            typeof row[0] === 'string' &&
                            hex.test(row[0]) &&
                            Number.isSafeInteger(row[1]) &&
                            row[1] >= 0)
                )
            )
                return rows;
        } catch {
            /* disposable invalid index */
        }
    }
    return Array(SLOTS).fill(null);
}
function oldest(rows: IndexRow[], except = -1) {
    let found = -1;
    for (let i = 0; i < rows.length; i++)
        if (
            i !== except &&
            rows[i] &&
            (found < 0 || rows[i]![1] < rows[found]![1])
        )
            found = i;
    return found;
}
function slot(
    rows: IndexRow[],
    binding: string,
    create: boolean,
    limit = SLOTS
) {
    const existing = rows.findIndex((row) => row?.[0] === binding);
    if (existing >= 0 || !create) return existing;
    const count = rows.filter(Boolean).length;
    return count >= limit ? oldest(rows) : rows.indexOf(null);
}
function retire(store: Store, rows: IndexRow[], i: number) {
    if (i < 0) return;
    store.removeItem(key(i));
    rows[i] = null;
}
function fit(store: Store, rows: IndexRow[], i: number, limit: number) {
    while (rows.filter(Boolean).length + (rows[i] ? 0 : 1) > limit)
        retire(store, rows, oldest(rows, i));
}
function write(
    store: Store,
    rows: IndexRow[],
    i: number,
    binding: string,
    raw: string
) {
    try {
        store.setItem(key(i), raw);
        touch(store, rows, i, binding);
    } catch (error) {
        const other = oldest(rows, i);
        if (
            other < 0 ||
            !(error instanceof Error) ||
            error.name !== 'QuotaExceededError'
        )
            throw error;
        retire(store, rows, other);
        store.setItem(key(i), raw);
        touch(store, rows, i, binding);
    }
}
// Only static posters on the public image service have a predictable,
// non-personal path. Other origins can embed account tokens in the path.
function posterPath(url: string, source: Source, origin: string) {
    const path = url.slice(origin.length);
    if (
        !url.startsWith(origin) ||
        !/^\/t\/p\/(?:w[1-9][0-9]{1,3}|original)\/[a-zA-Z0-9_-]{1,80}\.(?:jpg|jpeg|png|webp)$/.test(
            path
        ) ||
        safeCataloguePoster(url, source) !== url ||
        [source.username, source.password, source.token].some(
            (value) => !!value && path.includes(value)
        )
    )
        return undefined;
    return path;
}
function canCache(source: Source) {
    return (
        source.provider === 'xtream' &&
        !!source.libraryId &&
        source.searchBrowsing === 'server' &&
        catalogueArtworkEnabled()
    );
}
function decode(
    raw: string | null,
    binding: string,
    source: Source,
    origin: string
): Map<string, string> {
    if (!raw || raw.length * 2 > RECORD_BYTES) return new Map();
    const row = JSON.parse(raw) as Record;
    if (
        !Array.isArray(row) ||
        row.length !== 3 ||
        row[0] !== 1 ||
        row[1] !== binding ||
        !Array.isArray(row[2]) ||
        row[2].length > MAX_REFS ||
        !row[2].every(
            (ref) =>
                Array.isArray(ref) &&
                ref.length === 2 &&
                typeof ref[0] === 'string' &&
                hex.test(ref[0]) &&
                typeof ref[1] === 'string' &&
                posterPath(origin + ref[1], source, origin) === ref[1]
        ) ||
        new Set(row[2].map((ref) => ref[0])).size !== row[2].length
    )
        return new Map();
    return new Map(row[2]);
}
function touch(store: Store, rows: IndexRow[], i: number, binding: string) {
    rows[i] = [binding, Date.now()];
    store.setItem(key('index'), JSON.stringify(rows));
}
function canonicalHashes(canonical: readonly string[]) {
    return canonical.length > MAX_REFS
        ? []
        : canonical.map((id) => [id, hash(id)] as const);
}

/** Persistent artwork refs only. The caller must have already obtained an
 * authorized current first-page response and owns() must still be true.
 * Never exposes a stored ID, title, position or provider metadata. */
export class ResumeArtworkReferenceCache {
    private limit = FALLBACK_SLOTS;
    private probed = false;
    constructor(
        private readonly store?: Store,
        private readonly estimate = typeof navigator === 'undefined'
            ? undefined
            : navigator.storage?.estimate?.bind(navigator.storage),
        private readonly origin = 'https://image.tmdb.org'
    ) {}
    private probe() {
        if (this.probed) return;
        this.probed = true;
        // Probe once for the live cache, never on unused render-time instances.
        // Browser quota is indicative, not a guaranteed localStorage limit.
        try {
            void this.estimate?.()
                .then(({ quota, usage }) => {
                    if (
                        typeof quota === 'number' &&
                        typeof usage === 'number' &&
                        Number.isFinite(quota) &&
                        Number.isFinite(usage)
                    )
                        this.limit = Math.max(
                            0,
                            Math.min(
                                SLOTS,
                                Math.floor(
                                    (quota - usage - 16 * 1024) / RECORD_BYTES
                                )
                            )
                        );
                })
                .catch(() => undefined);
        } catch {
            /* conservative legacy fallback */
        }
    }
    clear() {
        try {
            const store = this.storage();
            store?.removeItem(key('index'));
            for (let i = 0; i < SLOTS; i++) store?.removeItem(key(i));
        } catch {
            /* optional cache */
        }
    }
    read(
        contextKey: string,
        canonical: readonly string[],
        source: Source,
        owns: () => boolean
    ) {
        const result = new Map<string, string>();
        if (
            !owns() ||
            !canonical.length ||
            canonical.length > MAX_REFS ||
            !canCache(source)
        )
            return result;
        this.probe();
        try {
            const store = this.storage();
            if (!store) return result;
            const binding = hash(contextKey),
                rows = index(store),
                i = slot(rows, binding, false);
            if (i < 0 || !owns()) return result;
            const refs = decode(
                store.getItem(key(i)),
                binding,
                source,
                this.origin
            );
            if (!owns()) return result;
            for (const [id, digest] of canonicalHashes(canonical)) {
                const path = refs.get(digest);
                if (path) result.set(id, this.origin + path);
            }
            if (result.size) touch(store, rows, i, binding);
        } catch {
            return new Map<string, string>();
        }
        return result;
    }
    remember(
        contextKey: string,
        canonical: readonly string[],
        source: Source,
        posters: ReadonlyMap<string, string>,
        owns: () => boolean
    ) {
        if (
            !owns() ||
            !canCache(source) ||
            !this.limit ||
            !canonical.length ||
            canonical.length > MAX_REFS
        )
            return;
        this.probe();
        try {
            const store = this.storage();
            if (!store) return;
            const binding = hash(contextKey),
                rows = index(store),
                i = slot(rows, binding, true, this.limit);
            const refs: Ref[] = [];
            for (const [id, digest] of canonicalHashes(canonical)) {
                const url = posters.get(id);
                const path = url && posterPath(url, source, this.origin);
                if (!path) continue;
                const next: Ref = [digest, path];
                if (
                    JSON.stringify([1, binding, [...refs, next]]).length * 2 <=
                    RECORD_BYTES
                )
                    refs.push(next);
            }
            if (!refs.length || !owns()) return;
            if (i < 0 || !this.limit) return;
            fit(store, rows, i, this.limit);
            write(
                store,
                rows,
                i,
                binding,
                JSON.stringify([1, binding, refs] satisfies Record)
            );
        } catch {
            /* quota/corruption is never playback failure */
        }
    }
    private storage() {
        return (
            this.store ??
            (typeof window === 'undefined' ? undefined : window.localStorage)
        );
    }
}
