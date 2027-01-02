import { hasLunaBus, lunaCall, type LunaReply } from './luna';
export const FRESH_STATE_KEY = 'iptvnator.tv.serverclient-state.v1';
export const FRESH_STATE_LIMIT = 256 * 1024;
// Stable main-shard ID: base64(first 8 SHA-256 bytes of owner/slot).
// DB8 IDs are globally unique; never retry creation with a random ID.
const firstIds = {
    'com.iptvnator.tv.serverclient': 'casVr3wxnbg',
    'com.iptvnator.tv.nightly.serverclient': 'gCAiRfuN7gE',
} as const;
export type ServerClientOwner = keyof typeof firstIds;
export function isServerClientOwner(value: string): value is ServerClientOwner {
    return Object.prototype.hasOwnProperty.call(firstIds, value);
}
const spec = {
    key: FRESH_STATE_KEY,
    slot: 'serverclient-state-v1',
    suffix: '.serverclient-state:1',
    limit: FRESH_STATE_LIMIT,
};
type Db8Call = (
    method: string,
    params: Record<string, unknown>
) => Promise<LunaReply | undefined>;

const invalid = () =>
    new Error('Native server-client storage could not be verified.');
type Row = {
    _id: string;
    _rev: number;
    _kind: string;
    slot: string;
    payload: string;
};
const keys = new Set(['_id', '_rev', '_kind', 'slot', 'payload']);

export interface ServerStateStore {
    getItem(key: string): string | null | Promise<string | null>;
    setItem(key: string, value: string): void | Promise<void>;
}

function validRow(row: unknown, kind: string): row is Row {
    const value = row as Partial<Row> | undefined;
    return (
        !!value &&
        Object.keys(value).every((key) => keys.has(key)) &&
        value._kind === kind &&
        value.slot === spec.slot &&
        typeof value._id === 'string' &&
        !!value._id &&
        value._id.length <= 128 &&
        Number.isSafeInteger(value._rev) &&
        typeof value.payload === 'string' &&
        value.payload.length <= spec.limit &&
        new Blob([value.payload]).size <= spec.limit
    );
}
const matches = (a?: Row, b?: Row) =>
    a?._id === b?._id && a?._rev === b?._rev && a?.payload === b?.payload;

/** DB8 stores only one bounded server-client state snapshot in the owning app's
 * private, non-synced namespace. The browser file origin is not a vault. */
class Db8ServerStateStore implements ServerStateStore {
    private readonly kind: string;

    private ready?: Promise<void>;
    private observed?: Row;
    constructor(
        private owner: ServerClientOwner,
        private call: Db8Call
    ) {
        this.kind = owner + spec.suffix;
    }
    private async request(method: string, params: Record<string, unknown>) {
        const reply = await this.call(method, params);
        if (reply?.returnValue !== true) throw invalid();
        return reply;
    }
    private prepare() {
        return (this.ready ??= this.request('putKind', {
            id: this.kind,
            owner: this.owner,
            private: true,
            sync: false,
            indexes: [{ name: 'slot', props: [{ name: 'slot' }] }],
        })
            .then(() => undefined)
            .catch(() => {
                this.ready = undefined;
                throw invalid();
            }));
    }
    private async read() {
        await this.prepare();
        const reply = await this.request('find', {
            query: {
                from: this.kind,
                where: [{ prop: 'slot', op: '=', val: spec.slot }],
                limit: 2,
            },
        });
        if (
            !Array.isArray(reply.results) ||
            reply.results.length > 1 ||
            reply.next
        )
            throw invalid();
        const row: unknown = reply.results[0];
        if (row !== undefined && !validRow(row, this.kind)) throw invalid();
        return row;
    }
    async getItem(key: string): Promise<string | null> {
        if (key !== spec.key) throw invalid();
        this.observed = await this.read();
        return this.observed?.payload ?? null;
    }
    async setItem(key: string, value: string) {
        if (
            key !== spec.key ||
            typeof value !== 'string' ||
            value.length > spec.limit ||
            new Blob([value]).size > spec.limit
        )
            throw invalid();
        const current = await this.read();
        if (!matches(current, this.observed)) throw invalid();
        await this.request('put', {
            objects: [
                {
                    _kind: this.kind,
                    slot: spec.slot,
                    payload: value,
                    ...(current
                        ? { _id: current._id, _rev: current._rev }
                        : // DB8 assigns a positive revision to a new object.
                          // Competing first puts use the same ID and stale rev 0.
                          { _id: firstIds[this.owner], _rev: 0 }),
                },
            ],
        });
        const saved = await this.read();
        if (
            !saved ||
            saved._id !== (current?._id ?? firstIds[this.owner]) ||
            saved.payload !== value
        )
            throw invalid();
        this.observed = saved;
    }
}

/** Only a separately packaged, explicitly selected server-client cache may
 * use the native state namespace. Never reinterpret an unreadable stable app. */
export function nativeFreshStateStore(expectedOwner: string) {
    if (
        !hasLunaBus() ||
        typeof window === 'undefined' ||
        !isServerClientOwner(expectedOwner)
    )
        return undefined;
    const runtime = window as unknown as {
        webOSSystem?: { identifier?: string };
        PalmSystem?: { identifier?: string };
    };
    const owner = (
        runtime.webOSSystem?.identifier ||
        runtime.PalmSystem?.identifier ||
        ''
    ).split(' ')[0];
    if (owner !== expectedOwner || window.location.origin !== 'file://' + owner)
        return undefined;
    return new Db8ServerStateStore(expectedOwner, (method, params) =>
        lunaCall(
            'luna://com.palm.db/' + method,
            params,
            new AbortController().signal
        )
    );
}
