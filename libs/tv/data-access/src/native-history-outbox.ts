import {
    assertHistoryRecord,
    historyScopeKey,
    parseHistoryScope,
    type HistoryRecord,
    type HistoryScope,
    type HistoryState,
    type HistoryStore,
} from '@iptvnator/shared/interfaces/history-sync';
import { DEFAULT_PERSONAL_SCOPE } from '@iptvnator/shared/interfaces/profiles';
import type { HistoryReadConsent } from '@iptvnator/tv/util';
import {
    type NativePersonalOutbox,
    outboxClone,
    outboxKey,
    readLegacyOutbox,
} from './native-personal-outbox';

const invalid = () =>
    new Error('History outbox belongs to another profile or consent.');
/** Keep the server's revision/clear checkpoint and all local actions, not its bulk item mirror. */
const compact = (record: HistoryRecord): HistoryRecord => ({
    ...record,
    base: { ...record.base, items: [] },
});
const dirty = (record: HistoryRecord) =>
    record.pending.length > 0 ||
    record.local.length > 0 ||
    !!record.archive?.length ||
    record.hideArchive !== undefined;

// The TV already saves local history with its playback checkpoint. Limit
// additional archive copies in this shared DB8 slot. Never trim a migrated
// archive, a clear barrier, a rejected local action or the delivery queue.
function limitDuplicateArchive(next: HistoryRecord, previous?: HistoryRecord) {
    const queued = next.pending[next.pending.length - 1]?.operation;
    const archive = next.archive;
    if (
        queued &&
        queued.kind === 'touch' &&
        archive?.length &&
        archive[archive.length - 1].operationId === queued.operationId &&
        !previous?.pending.some(
            (entry) => entry.operation.operationId === queued.operationId
        ) &&
        new Blob([JSON.stringify(archive)]).size > 16 * 1024
    )
        return { ...next, archive: previous?.archive ?? [] };
    return next;
}

export class NativeHistoryOutbox implements HistoryStore {
    private readonly namespace: string;
    private readonly legacyName: string;
    private readonly mirror = new Map<string, HistoryState>();
    private readonly imported = new Map<string, Promise<void>>();
    readonly requiresVerifiedSnapshot = true;
    constructor(
        private readonly outbox: NativePersonalOutbox,
        private readonly consent: HistoryReadConsent,
        private readonly legacyRead = readLegacyOutbox<HistoryRecord>
    ) {
        this.namespace = JSON.stringify([
            consent.instanceId,
            consent.url,
            consent.scope,
            consent.generation,
        ]);
        this.legacyName =
            'iptvnator-history-v1:' +
            consent.instanceId +
            ':tv:' +
            JSON.stringify([consent.url, consent.scope, consent.generation]);
    }
    private scope(scope: HistoryScope) {
        const parsed = parseHistoryScope(scope);
        if (
            parsed.instanceId !== this.consent.instanceId ||
            (parsed.personalScope ?? DEFAULT_PERSONAL_SCOPE) !==
                this.consent.scope ||
            parsed.provider !== 'xtream'
        )
            throw invalid();
        return parsed;
    }
    private key(scope: HistoryScope) {
        return outboxKey(
            'history',
            this.namespace,
            historyScopeKey(this.scope(scope))
        );
    }
    private check(scope: HistoryScope, record: HistoryRecord) {
        assertHistoryRecord(this.scope(scope), record);
        if (record.pending.some((p) => p.consent !== this.consent.generation))
            throw invalid();
        return record;
    }
    private init(scope: HistoryScope): Promise<void> {
        const key = this.key(scope);
        let task = this.imported.get(key);
        if (!task) {
            task = this.importLegacy(scope).catch((error) => {
                this.imported.delete(key);
                throw error;
            });
            this.imported.set(key, task);
        }
        return task;
    }
    private async importLegacy(scope: HistoryScope) {
        const key = this.key(scope);
        const legacyKey = historyScopeKey(this.scope(scope));
        const marker = outboxKey(
            'migration',
            this.namespace,
            'history:' + legacyKey
        );
        if (await this.outbox.read((r) => r[marker] === true)) return;
        const rows = await this.legacyRead(this.legacyName, (entry, value) => {
            if (entry !== legacyKey) return;
            const record = this.check(scope, value as HistoryRecord);
            return dirty(record) ? compact(record) : undefined;
        });
        if (rows.length > 1) throw invalid();
        await this.outbox.mutate((records) => {
            if (records[marker] === true) return;
            if (records[marker] !== undefined || records[key] !== undefined)
                throw invalid();
            if (rows.length) records[key] = outboxClone(rows[0]);
            records[marker] = true;
        });
    }
    private current(scope: HistoryScope, value: unknown): HistoryRecord | null {
        const durable =
            value === undefined
                ? null
                : this.check(scope, value as HistoryRecord);
        const mirror = this.mirror.get(this.key(scope));
        if (!mirror || (durable && mirror.revision < durable.base.revision))
            return durable ? outboxClone(durable) : null;
        return outboxClone({
            ...(durable ?? { pending: [], local: [] }),
            base: mirror,
        });
    }
    async read(scope: HistoryScope) {
        const key = this.key(scope);
        await this.init(scope);
        return this.outbox.read((records) => this.current(scope, records[key]));
    }
    async receive(
        scope: HistoryScope,
        update: (current: HistoryRecord | null) => HistoryRecord
    ) {
        const key = this.key(scope);
        await this.init(scope);
        return this.outbox.read((records) => {
            const current = this.current(scope, records[key]);
            const next = this.check(scope, update(current));
            // A server read cannot mutate local actions or consent queues.
            const local = (record: HistoryRecord | null) => ({
                pending: record?.pending ?? [],
                local: record?.local ?? [],
                archive: record?.archive,
                hideArchive: record?.hideArchive,
            });
            if (JSON.stringify(local(current)) !== JSON.stringify(local(next)))
                throw invalid();
            const base = next.base;
            this.mirror.set(key, outboxClone(base));
            return outboxClone(next);
        });
    }
    async mutate(
        scope: HistoryScope,
        update: (current: HistoryRecord | null) => HistoryRecord
    ) {
        const key = this.key(scope);
        await this.init(scope);
        const next = await this.outbox.mutate((records) => {
            const value = limitDuplicateArchive(
                this.check(scope, update(this.current(scope, records[key]))),
                records[key] as HistoryRecord | undefined
            );
            records[key] = outboxClone(compact(value));
            return outboxClone(value);
        });
        // Server receipt is now durable before the volatile view advances.
        this.mirror.set(key, outboxClone(next.base));
        return next;
    }
}
