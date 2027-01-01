import {
    assertFavoriteLocalRecord,
    favoriteAddressKey,
    parseFavoriteAddress,
} from '@iptvnator/shared/interfaces/favorites-sync';
import type { SharedFavoriteEntry, UserData } from '@iptvnator/tv/util';
import { clearFavoriteIntents, sameFavoriteScope } from './favorites-scope';
import { resolveFavoriteMedia } from './favorites-refs';
import {
    retainUserDataScope,
    userDataOwner,
    userDataScope,
} from './profile-runtime-owner';
import {
    nativeOutbox,
    outboxClone,
    outboxKey,
    type NativePersonalOutbox,
} from './native-personal-outbox';

type FavoriteView = Pick<
    UserData,
    'sharedFavorites' | 'sharedFavoriteContexts'
>;
type Records = Record<string, unknown>;
const invalid = () =>
    new Error('Native favorite intent could not be verified.');
function namespace(data: UserData) {
    if (
        !data.library ||
        !data.favoritesConsent ||
        data.favoritesMode !== 'shared'
    )
        throw invalid();
    return JSON.stringify([
        data.library.instanceId,
        data.library.url,
        userDataScope(data),
        data.favoritesConsent,
    ]);
}
function scopedEntry(data: UserData, key: string, raw: unknown) {
    const entry = raw as SharedFavoriteEntry;
    const address = parseFavoriteAddress(entry?.address);
    if (
        address.instanceId !== data.library?.instanceId ||
        address.scope !== userDataScope(data) ||
        favoriteAddressKey(address) !== key ||
        !entry.record?.pending?.length ||
        entry.record.pending.some(
            (intent) => intent.consentGeneration !== data.favoritesConsent
        )
    )
        throw invalid();
    assertFavoriteLocalRecord(address, entry.record);
    if (
        entry.media &&
        (address.content.provider !== 'm3u' ||
            typeof entry.media.id !== 'string')
    )
        throw invalid();
    return entry;
}

/** A native outbox needs only the pending intent, not the remote mirror or a
 * full provider row. Reconstruct Xtream/Stalker media using the existing
 * verified favorite reference and snapshot. M3U raw URLs are not reversible
 * from a hash; retain its supplied media rather than discard playback data. */
function compactEntry(entry: SharedFavoriteEntry): SharedFavoriteEntry {
    const { address, record, media, importOnly } = entry;
    return {
        address,
        record,
        ...(address.content.provider === 'm3u' && media ? { media } : {}),
        ...(importOnly ? { importOnly } : {}),
    };
}
function restoredEntry(data: UserData, entry: SharedFavoriteEntry) {
    const source = data.sources.find(
        (s) =>
            s.libraryId === entry.address.sourceId &&
            s.provider === entry.address.content.provider
    );
    if (!source) return entry;
    const media =
        resolveFavoriteMedia(
            source,
            entry.address,
            entry.record.state.snapshot ?? entry.record.base.snapshot
        ) ?? entry.media;
    return {
        ...entry,
        media: media?.sourceId === source.id ? media : entry.media,
    };
}
function pendingRows(data: UserData) {
    const records: Record<string, SharedFavoriteEntry> = Object.create(null);
    for (const [key, entry] of Object.entries(data.sharedFavorites)) {
        if (!entry.record.pending.length) continue;
        if (
            entry.address.instanceId !== data.library?.instanceId ||
            entry.address.scope !== userDataScope(data)
        )
            continue;
        const live = entry.record.pending.filter(
            (intent) => intent.consentGeneration === data.favoritesConsent
        );
        if (!live.length) continue;
        records[key] = scopedEntry(
            data,
            key,
            compactEntry({
                ...entry,
                record: { ...entry.record, pending: live },
            })
        );
    }
    return records;
}
function keysFor(records: Readonly<Records>, binding: string) {
    return Object.keys(records).filter((key) => {
        const parts = JSON.parse(key) as string[];
        return parts[0] === 'favorite' && parts[1] === binding;
    });
}

/** View-owned native favorite state. Only current pending operations and
 * conflict receipts are durable. The server mirror stays in memory and is
 * replaced only by the existing scoped verification/merge flow. */
export class NativeFavoriteView {
    private overlay?: FavoriteView;
    private queue = Promise.resolve();
    private readonly binding: string;
    constructor(
        private readonly outbox: NativePersonalOutbox,
        private readonly start: UserData,
        private readonly current: () => UserData,
        private readonly owns: () => boolean,
        private readonly changed: () => void
    ) {
        this.binding = namespace(start);
    }
    private active(data = this.current()) {
        return this.owns() && sameFavoriteScope(data, this.start);
    }
    view(data: UserData): UserData {
        return this.overlay && this.active(data)
            ? retainUserDataScope(data, { ...data, ...this.overlay })
            : data;
    }
    private async initialize() {
        if (this.overlay) return;
        const base = this.current();
        if (!this.active(base)) throw invalid();
        // Legacy rows stay untouched. Import each existing exact operation ID
        // once, atomically with the marker, so a delivered old receipt cannot
        // be recreated from an old user snapshot after a reload.
        const entries = await this.outbox.mutate((records) => {
            if (!this.active()) throw invalid();
            const marker = outboxKey('migration', this.binding, 'favorites-v1');
            if (records[marker] !== true) {
                if (records[marker] !== undefined) throw invalid();
                for (const [key, entry] of Object.entries(pendingRows(base))) {
                    const id = outboxKey('favorite', this.binding, key);
                    if (records[id] === undefined) records[id] = entry;
                    else scopedEntry(base, key, records[id]);
                }
                records[marker] = true;
            }
            const next = clearFavoriteIntents(base);
            for (const id of keysFor(records, this.binding)) {
                const key = (JSON.parse(id) as string[])[2];
                const entry = scopedEntry(base, key, records[id]);
                next[key] = restoredEntry(base, outboxClone(entry));
            }
            return next;
        });
        if (!this.active()) throw invalid();
        this.overlay = {
            sharedFavorites: entries,
            sharedFavoriteContexts: base.sharedFavoriteContexts,
        };
        this.changed();
    }
    private serial<T>(task: () => Promise<T>) {
        const next = this.queue.then(task);
        this.queue = next.then(
            () => undefined,
            () => undefined
        );
        return next;
    }
    ensure() {
        return this.serial(() => this.initialize());
    }
    update(change: (data: UserData) => UserData): Promise<void> {
        return this.serial(async () => {
            await this.initialize();
            const before = this.view(this.current());
            if (!this.active(before)) throw invalid();
            const after = retainUserDataScope(before, change(before));
            if (after === before) return;
            if (!this.active(after) || after.favorites !== before.favorites)
                throw invalid();
            await this.persistPending(before, after);
            if (!this.active()) return;
            this.overlay = {
                sharedFavorites: after.sharedFavorites,
                sharedFavoriteContexts: after.sharedFavoriteContexts,
            };
            this.changed();
        });
    }
    private async persistPending(before: UserData, after: UserData) {
        const previous = pendingRows(before),
            next = pendingRows(after);
        const keys = new Set([...Object.keys(previous), ...Object.keys(next)]);
        const changed = Array.from(keys).filter(
            (key) => JSON.stringify(previous[key]) !== JSON.stringify(next[key])
        );
        if (!changed.length) return;
        await this.outbox.mutate((records) => {
            if (!this.active()) throw invalid();
            for (const key of changed) {
                const id = outboxKey('favorite', this.binding, key);
                if (
                    JSON.stringify(records[id]) !==
                    JSON.stringify(previous[key])
                )
                    throw invalid();
                if (next[key]) records[id] = next[key];
                else delete records[id];
            }
        });
    }
    /** Called only after an explicit consent change has committed in the
     * repository. Old consent can never deliver under a replacement scope. */
    revoke() {
        return this.serial(async () => {
            const current = this.current();
            if (
                !this.owns() ||
                userDataOwner(current) !== userDataOwner(this.start) ||
                userDataScope(current) !== userDataScope(this.start) ||
                current.library?.instanceId !==
                    this.start.library?.instanceId ||
                current.library?.url !== this.start.library?.url ||
                current.favoritesConsent === this.start.favoritesConsent
            )
                return;
            await this.outbox.mutate((records) => {
                for (const key of keysFor(records, this.binding))
                    delete records[key];
                delete records[
                    outboxKey('migration', this.binding, 'favorites-v1')
                ];
            });
        });
    }
}

export function createNativeFavoriteView(
    start: UserData,
    current: () => UserData,
    owns: () => boolean,
    changed: () => void
) {
    if (
        start.favoritesMode !== 'shared' ||
        !start.library ||
        !start.favoritesConsent
    )
        return undefined;
    const outbox = nativeOutbox();
    return outbox
        ? new NativeFavoriteView(outbox, start, current, owns, changed)
        : undefined;
}
