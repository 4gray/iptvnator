import {
    activityAddressKey,
    assertActivityLocalRecord,
    parseActivityAddress,
    type ActivityAddress,
    type ActivityLocalRecord,
    type ActivityLocalStore,
} from '@iptvnator/shared/interfaces/activity-sync';
import type { ActivityReadConsent } from '@iptvnator/tv/util';
import { validateActivityState } from './server-activity';
import {
    type NativePersonalOutbox,
    outboxClone,
    outboxKey,
    readLegacyOutbox,
} from './native-personal-outbox';

type Row = { address: ActivityAddress; record: ActivityLocalRecord };
type ReceiptEvidence = {
    candidates: Set<string>;
    verified: Map<string, Row>;
    staged: Map<string, Row>;
};
/** JSON data only, property order and omitted optional fields do not change equality. */
const canonical = (value: unknown) =>
    JSON.stringify(value, (_key, item) => {
        if (!item || typeof item !== 'object' || Array.isArray(item))
            return item;
        return Object.keys(item)
            .sort()
            .reduce<Record<string, unknown>>((out, key) => {
                out[key] = item[key];
                return out;
            }, Object.create(null));
    });
function localOnlyCheckpoint(record: ActivityLocalRecord) {
    const position = record.position;
    return !!(
        position?.activitySessionId ||
        position?.nativeCheckpointAt ||
        (position?.activityPlayedAt &&
            position.activityPlayedAt !==
                record.state.positionMetadata?.playedAt)
    );
}
function settledReceipt(
    local: ActivityLocalRecord,
    remote: ActivityLocalRecord
) {
    if (local.pending.length || local.conflict || localOnlyCheckpoint(local))
        return false;
    if (remote.state.revision > local.state.revision) return true;
    return (
        remote.state.revision === local.state.revision &&
        canonical(local.state) === canonical(remote.state) &&
        (!local.position ||
            canonical(local.position) === canonical(remote.position))
    );
}

const invalid = () =>
    new Error('Activity outbox belongs to another profile or consent.');

/** Native server reads are volatile; local intents, leases, conflicts and receipts are
 * durable. Existing legacy browser records are never cleared or rewritten. */
export class NativeActivityOutbox implements ActivityLocalStore {
    private readonly namespace: string;
    private readonly legacyName: string;
    private readonly mirror = new Map<string, Row>();
    private readonly receiptEvidence = new Map<string, ReceiptEvidence>();
    private initialized?: Promise<void>;
    readonly requiresVerifiedSnapshot = true;
    constructor(
        private readonly outbox: NativePersonalOutbox,
        private readonly consent: ActivityReadConsent,
        private readonly legacyRead = readLegacyOutbox<Row>
    ) {
        this.namespace = JSON.stringify([
            consent.instanceId,
            consent.url,
            consent.scope,
            consent.generation,
        ]);
        this.legacyName =
            'iptvnator-activity-v1-namespaced:tv:' +
            JSON.stringify([consent.url, consent.scope, consent.generation]) +
            ':' +
            consent.instanceId;
    }
    private verify(address: ActivityAddress) {
        const parsed = parseActivityAddress(address);
        if (
            parsed.instanceId !== this.consent.instanceId ||
            parsed.scope !== this.consent.scope
        )
            throw invalid();
        return parsed;
    }
    private check(row: Row): Row {
        const address = this.verify(row.address);
        assertActivityLocalRecord(address, row.record);
        validateActivityState(row.record.state);
        if (row.record.conflict) validateActivityState(row.record.conflict);
        if (
            row.record.pending.some(
                (p) => p.consentGeneration !== this.consent.generation
            )
        )
            throw invalid();
        return { address, record: row.record };
    }
    private key(address: ActivityAddress) {
        return outboxKey(
            'activity',
            this.namespace,
            activityAddressKey(this.verify(address))
        );
    }
    private from(key: string, value: unknown): Row {
        const row = this.check(value as Row);
        if (this.key(row.address) !== key) throw invalid();
        return row;
    }
    private init(): Promise<void> {
        return (this.initialized ??= this.importLegacy().catch((error) => {
            this.initialized = undefined;
            throw error;
        }));
    }
    private async importLegacy() {
        const marker = outboxKey('migration', this.namespace, 'activity');
        if (await this.outbox.read((r) => r[marker] === true)) return;
        const rows = await this.legacyRead(this.legacyName, (key, value) => {
            const row = this.check(value as Row);
            if (key !== activityAddressKey(row.address)) throw invalid();
            return row.record.pending.length ||
                row.record.conflict ||
                (row.record.position?.activityPlayedAt &&
                    row.record.position.activityPlayedAt !==
                        row.record.state.positionMetadata?.playedAt)
                ? row
                : undefined;
        });
        await this.outbox.mutate((records) => {
            if (records[marker] === true) return;
            if (records[marker] !== undefined) throw invalid();
            for (const row of rows) {
                const key = this.key(row.address);
                if (records[key] !== undefined) throw invalid();
                records[key] = outboxClone(row);
            }
            records[marker] = true;
        });
    }
    private current(key: string, durable: unknown): Row | undefined {
        const local =
            durable === undefined ? undefined : this.from(key, durable);
        const remote = this.mirror.get(key);
        return local &&
            (local.record.pending.length ||
                local.record.conflict ||
                !remote ||
                local.record.state.revision >= remote.record.state.revision)
            ? local
            : remote;
    }
    async read(address: ActivityAddress) {
        const key = this.key(address);
        await this.init();
        return this.outbox.read((records) => {
            const row = this.current(key, records[key]);
            return row ? outboxClone(row.record) : null;
        });
    }
    async entries(sourceId: string) {
        await this.init();
        return this.outbox.read((records) => {
            const set = new Map(this.mirror);
            for (const [key, value] of Object.entries(records)) {
                const parts = JSON.parse(key) as string[];
                if (parts[0] === 'activity' && parts[1] === this.namespace)
                    set.set(key, this.current(key, value)!);
            }
            return [...set.values()]
                .filter((row) => row.address.sourceId === sourceId)
                .map(outboxClone);
        });
    }
    async pending() {
        await this.init();
        return this.outbox.read((records) =>
            Object.entries(records).reduce<ActivityLocalRecord['pending']>(
                (all, [key, value]) => {
                    const parts = JSON.parse(key) as string[];
                    return parts[0] === 'activity' &&
                        parts[1] === this.namespace
                        ? all.concat(
                              outboxClone(this.from(key, value).record.pending)
                          )
                        : all;
                },
                []
            )
        );
    }
    async receive(
        address: ActivityAddress,
        update: (current: ActivityLocalRecord | null) => ActivityLocalRecord
    ) {
        const key = this.key(address);
        await this.init();
        return this.outbox.read((records) => {
            const row = this.current(key, records[key]);
            const current = row ? outboxClone(row.record) : null;
            const next = this.check({ address, record: update(current) });
            if (next.record.pending.length || next.record.conflict) {
                if (JSON.stringify(next.record) !== JSON.stringify(current))
                    throw invalid();
            } else {
                const pull = this.receiptEvidence.get(address.sourceId);
                (pull?.staged ?? this.mirror).set(key, outboxClone(next));
            }
            return outboxClone(next.record);
        });
    }
    async beginReceive(sourceId: string) {
        await this.init();
        const candidates = await this.outbox.read(
            (records) =>
                new Set(
                    Object.entries(records)
                        .filter(([key, value]) => {
                            const parts = JSON.parse(key) as string[];
                            return (
                                parts[0] === 'activity' &&
                                parts[1] === this.namespace &&
                                this.from(key, value).address.sourceId ===
                                    sourceId
                            );
                        })
                        .map(([key]) => key)
                )
        );
        this.receiptEvidence.set(sourceId, {
            candidates,
            verified: new Map(),
            staged: new Map(),
        });
    }
    observeReceive(address: ActivityAddress, record: ActivityLocalRecord) {
        const key = this.key(address);
        const evidence = this.receiptEvidence.get(address.sourceId);
        if (!evidence) return;
        if (
            record.pending.length ||
            record.conflict ||
            evidence.staged.has(key) ||
            evidence.verified.has(key)
        )
            throw invalid();
        // The shared client skips receive() for unchanged revisions. Reuse
        // the prior row only when this listing actually returned its key.
        const previous = this.mirror.get(key);
        if (previous) evidence.staged.set(key, previous);
        if (!evidence.candidates.has(key)) return;
        evidence.verified.set(
            key,
            outboxClone(this.check({ address, record }))
        );
    }
    async finishReceive(sourceId: string) {
        // Evidence belongs to this complete listing only. Equal authoritative receipts
        // are compactable without losing local capture, owner or conflict information.
        const evidence = this.receiptEvidence.get(sourceId);
        this.receiptEvidence.delete(sourceId);
        if (!evidence) return;
        // Replace only this source after every page and the final authority
        // check succeeded. An interrupted pull never modifies the live view.
        for (const [key, row] of this.mirror)
            if (row.address.sourceId === sourceId) this.mirror.delete(key);
        for (const [key, row] of evidence.staged) this.mirror.set(key, row);
        if (!evidence.verified.size) return;
        const removable = (key: string, value: unknown) => {
            const remote = evidence.verified.get(key);
            return (
                !!remote &&
                settledReceipt(this.from(key, value).record, remote.record)
            );
        };
        if (
            !(await this.outbox.read((records) =>
                Object.entries(records).some(([key, value]) =>
                    removable(key, value)
                )
            ))
        )
            return;
        await this.outbox.mutate((records) => {
            for (const [key, value] of Object.entries(records)) {
                if (!removable(key, value)) continue;
                // The owner/revision/tombstone is still projected from the exact server
                // receipt even if the disk CAS fails; no local intent is acknowledged here.
                this.mirror.set(key, evidence.verified.get(key)!);
                delete records[key];
            }
        });
    }
    async mutate(
        address: ActivityAddress,
        update: (current: ActivityLocalRecord | null) => ActivityLocalRecord
    ) {
        const key = this.key(address);
        await this.init();
        return this.outbox.mutate((records) => {
            const row = this.current(key, records[key]);
            const next = this.check({
                address,
                record: update(row ? outboxClone(row.record) : null),
            });
            records[key] = outboxClone(next);
            return outboxClone(next.record);
        });
    }
}
