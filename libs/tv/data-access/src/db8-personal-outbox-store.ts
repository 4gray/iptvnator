import type { ServerStateStore } from './db8-server-state-store';
import { hasLunaBus, lunaCall, type LunaReply } from './luna';

export const PERSONAL_OUTBOX_KEY = 'iptvnator.tv.personal-outbox.v1';
export const PERSONAL_OUTBOX_LIMIT = 256 * 1024;
const slot = 'personal-outbox-v1';
const suffix = '.personal-outbox:1';
// Main-shard ID = base64(first 8 SHA-256 bytes of owner/slot), without padding.
// A deterministic first ID fences concurrent creation across process instances.
const firstIds = {
    'com.iptvnator.tv.serverclient': 'C5vhf2FvdCI',
    'com.iptvnator.tv.nightly.serverclient': '03+Egi8KJGM',
} as const;
type Owner = keyof typeof firstIds;
interface NativePersonalOutboxStore extends ServerStateStore {
    getItem(key: string): Promise<string | null>;
    setItem(key: string, value: string): Promise<void>;
}
type Db8Call = (
    method: string,
    params: Record<string, unknown>
) => Promise<LunaReply | undefined>;
type Row = {
    _id: string;
    _rev: number;
    _kind: string;
    slot: string;
    payload: string;
};
const keys = new Set(['_id', '_rev', '_kind', 'slot', 'payload']);
const invalid = () =>
    new Error('Native personal outbox storage could not be verified.');
const quota = () =>
    new DOMException(
        'Native personal outbox budget exceeded.',
        'QuotaExceededError'
    );

function ownerAllowed(value: string): value is Owner {
    return Object.prototype.hasOwnProperty.call(firstIds, value);
}
function payloadSize(value: string) {
    return new Blob([value]).size;
}
function validPayload(value: unknown): value is string {
    return (
        typeof value === 'string' &&
        !!value &&
        value.length <= PERSONAL_OUTBOX_LIMIT &&
        payloadSize(value) <= PERSONAL_OUTBOX_LIMIT
    );
}
function validRow(row: unknown, owner: Owner): row is Row {
    const value = row as Partial<Row> | undefined;
    return (
        !!value &&
        Object.keys(value).length === keys.size &&
        Object.keys(value).every((key) => keys.has(key)) &&
        value._kind === owner + suffix &&
        value.slot === slot &&
        value._id === firstIds[owner] &&
        Number.isSafeInteger(value._rev) &&
        (value._rev ?? 0) > 0 &&
        validPayload(value.payload)
    );
}
const matches = (a?: Row, b?: Row) =>
    a?._id === b?._id && a?._rev === b?._rev && a?.payload === b?.payload;

/** Separate owner-private, non-synced bounded row for personal sync intents.
 * The adapter serializes updates and stores only pending/local operations;
 * never put server catalog or complete received snapshots into this store. */
class Db8PersonalOutboxStore implements ServerStateStore {
    private readonly kind: string;
    private ready?: Promise<void>;
    private observed?: Row;
    private observedOnce = false;
    constructor(
        private owner: Owner,
        private call: Db8Call
    ) {
        this.kind = owner + suffix;
    }
    private async request(method: string, params: Record<string, unknown>) {
        const reply = await this.call(method, params);
        if (reply?.returnValue !== true) {
            // Surface a fixed local error, never native diagnostic text which
            // might contain caller-controlled fields or credentials.
            if (
                typeof reply?.errorText === 'string' &&
                /quota|disk full|no space/i.test(reply.errorText)
            )
                throw quota();
            throw invalid();
        }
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
            .catch((error) => {
                this.ready = undefined;
                throw error;
            }));
    }
    private async read() {
        await this.prepare();
        const reply = await this.request('find', {
            query: {
                from: this.kind,
                where: [{ prop: 'slot', op: '=', val: slot }],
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
        if (row !== undefined && !validRow(row, this.owner)) throw invalid();
        return row;
    }
    async getItem(key: string): Promise<string | null> {
        if (key !== PERSONAL_OUTBOX_KEY) throw invalid();
        this.observedOnce = false;
        this.observed = await this.read();
        this.observedOnce = true;
        return this.observed?.payload ?? null;
    }
    async setItem(key: string, value: string) {
        if (key !== PERSONAL_OUTBOX_KEY || !this.observedOnce) throw invalid();
        if (typeof value !== 'string' || !value) throw invalid();
        if (!validPayload(value)) throw quota();
        const current = await this.read();
        if (!matches(current, this.observed)) throw invalid();
        // The application adapter uses one serialized queue. DB8 revision
        // comparison still fences another process or unexpected concurrent use.
        this.observedOnce = false;
        await this.request('put', {
            objects: [
                {
                    _kind: this.kind,
                    slot,
                    payload: value,
                    _id: firstIds[this.owner],
                    _rev: current?._rev ?? 0,
                },
            ],
        });
        const saved = await this.read();
        if (
            !saved ||
            saved.payload !== value ||
            saved._rev <= (current?._rev ?? 0)
        )
            throw invalid();
        this.observed = saved;
        this.observedOnce = true;
    }
}

function activeOwner(): string | undefined {
    if (!hasLunaBus() || typeof window === 'undefined') return undefined;
    const runtime = window as unknown as {
        webOSSystem?: { identifier?: string };
        PalmSystem?: { identifier?: string };
    };
    const owner = (
        runtime.webOSSystem?.identifier ||
        runtime.PalmSystem?.identifier ||
        ''
    ).split(' ')[0];
    return window.location.origin === 'file://' + owner ? owner : undefined;
}

/** Native storage is available only to the explicitly packaged owner and exact
 * file origin. Do not fall back to shared browser IndexedDB after a DB8 failure. */
export function nativePersonalOutboxStore(
    expectedOwner: string
): NativePersonalOutboxStore | undefined {
    if (!ownerAllowed(expectedOwner) || activeOwner() !== expectedOwner)
        return undefined;
    return new Db8PersonalOutboxStore(expectedOwner, (method, params) => {
        if (activeOwner() !== expectedOwner) return Promise.resolve(undefined);
        return lunaCall(
            'luna://com.palm.db/' + method,
            params,
            new AbortController().signal
        );
    });
}
