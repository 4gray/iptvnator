import {
    ActivitySyncClient,
    ActivitySupersededError,
} from '@iptvnator/shared/sync/activity';
import {
    createRandomId,
    type SourceServerRequest,
    type SourceServerResponse,
} from '@iptvnator/shared/interfaces';
import { parsePersonalScope } from '@iptvnator/shared/interfaces/profiles';
import type {
    ActivityAddress,
    ActivityLocalStore,
} from '@iptvnator/shared/interfaces/activity-sync';
import type {
    ActivityReadConsent,
    Media,
    Progress,
    Source,
    UserData,
    WatchAction,
} from '@iptvnator/tv/util';
import type { PlayerSaveScope } from './player-save-scope';
import {
    activityWriteEnabled,
    sameActivityView,
    sameActivitySource,
    type ActivitySnapshot,
} from './activity-projection';
import { tvActivityStore } from './tv-activity-store';
import { TvActivityTransport } from './tv-activity-transport';
import { tvActivityPosition } from './tv-activity-position';

type ContextBinding = NonNullable<ActivityReadConsent['contexts']>[number];
export type ActivityWriteStatus =
    | 'ready'
    | 'offline'
    | 'conflict'
    | 'pending'
    | 'incompatible'
    | 'local-only';
export interface ActivityConflict {
    address: ActivityAddress;
    title?: string;
}
export interface ActivityWriterOptions {
    started: UserData;
    current(): UserData;
    owns(): boolean;
    signal: AbortSignal;
    status(value: ActivityWriteStatus): void;
    changed(): void;
    remember(contexts: ContextBinding[]): void;
}
type Transport = Pick<
    TvActivityTransport,
    'request' | 'hasContext' | 'contexts' | 'contextBindings' | 'completeLists'
>;

/** Owns one fixed view, verified library and consent. Delivery never creates
 * an activity session for unconfirmed playback or moves work across profiles. */
export class TvActivityWriter {
    readonly client: ActivitySyncClient;
    readonly store: ActivityLocalStore;
    private readonly transport: Transport;
    private readonly abort = new AbortController();
    private readonly cancel = () => this.abort.abort();
    private refreshing?: Promise<ActivitySnapshot['sources']>;
    private readonly verifiedSources = new Map<string, string>();
    constructor(
        private readonly options: ActivityWriterOptions,
        store?: ActivityLocalStore,
        transport?: Transport
    ) {
        if (!activityWriteEnabled(options.started))
            throw new Error('Activity writes are not enabled.');
        const { started } = options;
        const consent = started.activityReadConsent!;
        this.store = store ?? tvActivityStore(consent);
        this.transport =
            transport ??
            new TvActivityTransport(
                started,
                options.current,
                this.owns,
                this.abort.signal
            );
        this.client = new ActivitySyncClient(this.store, {
            instanceId: consent.instanceId,
            scope: parsePersonalScope(consent.scope),
            deviceId: started.activityDeviceId!,
            consent: () => (this.owns() ? consent.generation : null),
            profileActive: this.owns,
            request: (request) => this.request(request),
            changed: () => {
                if (this.owns()) options.changed();
            },
            status: (status) => {
                if (this.owns()) options.status(status);
            },
            contexts: this.transport.contexts(),
            remember: () => {
                if (this.owns())
                    options.remember(this.transport.contextBindings());
            },
        });
        options.signal.addEventListener('abort', this.cancel);
        if (options.signal.aborted) this.cancel();
    }
    private owns = () =>
        !this.abort.signal.aborted &&
        this.options.owns() &&
        activityWriteEnabled(this.options.current()) &&
        sameActivityView(this.options.current(), this.options.started);
    private request(
        request: SourceServerRequest
    ): Promise<SourceServerResponse> {
        if (!this.owns())
            return Promise.reject(new Error('Activity owner changed.'));
        return this.transport.request(request);
    }
    private source(item: Media) {
        if (!this.owns()) return;
        return this.options
            .current()
            .sources.find(
                (source) =>
                    source.id === item.sourceId &&
                    source.libraryId &&
                    source.provider === 'xtream'
            );
    }
    private ready(source: Source) {
        return (
            this.owns() &&
            sameActivitySource(this.options.current(), source) &&
            this.transport.hasContext(source) &&
            (!this.store.requiresVerifiedSnapshot ||
                this.verifiedSources.get(source.libraryId!) ===
                    this.client.contexts.get(source.libraryId!)
                        ?.sourceIncarnation) &&
            !!this.client.contexts.get(source.libraryId!)
        );
    }
    /** A native session earns a begin only on its first confirmed local checkpoint. */
    playback(item: Media, local: PlayerSaveScope): PlayerSaveScope {
        const source = this.source(item);
        if (!source || !tvActivityPosition(source, item)) return local;
        const sessionId = createRandomId();
        return {
            owns: local.owns,
            save: (progress) =>
                local.save(progress, () =>
                    this.checkpoint(source, progress, sessionId)
                ),
        };
    }
    private async checkpoint(
        source: Source,
        progress: Progress,
        sessionId: string
    ) {
        if (!this.owns()) return;
        if (!this.ready(source)) {
            this.options.status('local-only');
            return;
        }
        const position = tvActivityPosition(source, progress.item, progress);
        if (!position) return;
        position.activitySessionId = sessionId;
        position.nativeCheckpointAt = new Date(progress.updated).toISOString();
        try {
            await this.client.begin(source.libraryId!, position);
            if (!this.owns()) return;
            const result = await this.client.save(source.libraryId!, position);
            if (result === 'local-only') this.options.status('local-only');
        } catch (error) {
            if (error instanceof ActivitySupersededError || !this.owns())
                return;
            if (
                error instanceof DOMException &&
                error.name === 'QuotaExceededError'
            )
                this.options.status('local-only');
            throw error;
        }
    }
    async command(item: Media, action: WatchAction) {
        const source = this.source(item);
        if (!source) return;
        if (action === 'unwatched' || !this.ready(source)) {
            this.options.status('local-only');
            return;
        }
        const position = tvActivityPosition(
            source,
            item,
            this.options.current().positions[item.id]
        );
        if (!position) return;
        if (action === 'reset')
            await this.client.reset(source.libraryId!, position);
        else
            await this.client.save(source.libraryId!, {
                ...position,
                activityAction: 'mark-watched',
            });
    }
    refresh(): Promise<ActivitySnapshot['sources']> {
        return (this.refreshing ??= this.receive().finally(() => {
            this.refreshing = undefined;
        }));
    }
    private async receive(): Promise<ActivitySnapshot['sources']> {
        const results: ActivitySnapshot['sources'] = [];
        for (const source of this.options
            .current()
            .sources.filter((s) => s.libraryId && s.provider === 'xtream')) {
            if (!this.owns()) return [];
            await this.client.refresh(source.libraryId!);
            if (
                this.client.completeRefreshes.has(source.libraryId!) &&
                this.transport.completeLists.has(source.libraryId!)
            )
                this.verifiedSources.set(
                    source.libraryId!,
                    this.client.contexts.get(source.libraryId!)!
                        .sourceIncarnation
                );
            if (
                !this.client.completeRefreshes.has(source.libraryId!) ||
                !this.owns() ||
                !this.ready(source) ||
                !this.transport.completeLists.has(source.libraryId!)
            )
                continue;
            const context = this.client.contexts.get(source.libraryId!)!;
            const entries = (await this.store.entries(source.libraryId!))
                .filter(
                    (row) =>
                        row.address.sourceIncarnation ===
                            context.sourceIncarnation &&
                        row.address.scope === this.client.scope
                )
                .map((row) => ({
                    address: row.address,
                    state: row.record.state,
                }));
            results.push({ source, entries });
        }
        return results;
    }
    async summary() {
        const conflicts: ActivityConflict[] = [];
        let pending = 0;
        for (const context of this.client.contexts.values()) {
            for (const row of await this.store.entries(context.sourceId)) {
                if (
                    row.address.scope !== this.client.scope ||
                    row.address.sourceIncarnation !== context.sourceIncarnation
                )
                    continue;
                pending += row.record.pending.length;
                if (row.record.conflict)
                    conflicts.push({
                        address: row.address,
                        title:
                            row.record.position?.activityTitle ??
                            row.record.state.positionMetadata?.title,
                    });
            }
        }
        return { pending, conflicts };
    }
    async resolve(address: ActivityAddress, local: boolean) {
        if (!this.owns()) return;
        await this.client.resolve(address, local, true);
    }
    dispose() {
        this.abort.abort();
        this.options.signal.removeEventListener('abort', this.cancel);
        void this.client.stopDelivery().catch(() => undefined);
    }
}
