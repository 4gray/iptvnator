import { HistorySyncClient } from '@iptvnator/shared/sync/history';
import type {
    HistoryStore,
    HistoryScope,
} from '@iptvnator/shared/interfaces/history-sync';
import { historyScopeKey } from '@iptvnator/shared/interfaces/history-sync';
import {
    seriesForEpisode,
    type Media,
    type Source,
    type Progress,
    type UserData,
    type HistoryReadConsent,
} from '@iptvnator/tv/util';
import {
    mediaFavoriteReference,
    mediaFavoriteSnapshot,
} from './favorites-refs';
import { tvHistoryStore } from './tv-history-store';
import { TvHistoryTransport } from './tv-history-transport';
import {
    historyWriteEnabled,
    sameHistoryView,
    type HistorySnapshot,
} from './history-projection';
import type { PlayerSaveScope } from './player-save-scope';

type HistoryStatus = 'ready' | 'pending' | 'offline' | 'local-only';
type Options = {
    started: UserData;
    current(): UserData;
    owns(): boolean;
    signal: AbortSignal;
    changed(): void;
    status(value: HistoryStatus): void;
    remember(
        contexts: NonNullable<HistoryReadConsent['contexts']>
    ): Promise<void>;
};
export class TvHistoryWriter {
    private abort = new AbortController();
    private client: HistorySyncClient;
    private transport: TvHistoryTransport;
    private store: HistoryStore;
    private refreshing?: Promise<HistorySnapshot['sources']>;
    private readonly verifiedSources = new Map<string, string>();
    private cancel = () => this.abort.abort();
    constructor(
        private options: Options,
        store?: HistoryStore
    ) {
        const { started } = options,
            consent = started.historyReadConsent!;
        this.store = store ?? tvHistoryStore(consent);
        this.transport = new TvHistoryTransport(
            started,
            options.current,
            this.owns,
            this.abort.signal
        );
        this.client = new HistorySyncClient(this.store, {
            instanceId: consent.instanceId,
            deviceId: started.historyDeviceId!,
            scope: this.transport.scope,
            consent: () => (this.owns() ? consent.generation : null),
            active: (scope?: HistoryScope) =>
                this.owns() &&
                (!scope ||
                    this.transport
                        .contexts()
                        .some(
                            (context) =>
                                historyScopeKey(context) ===
                                historyScopeKey(scope)
                        )),
            request: (request) => this.transport.request(request),
            changed: () => {
                if (this.owns()) options.changed();
            },
            contexts: this.transport.contexts(),
            remember: () => {
                // receive() durably remembers verified context before any command.
            },
        });
        options.signal.addEventListener('abort', this.cancel);
        if (options.signal.aborted) this.cancel();
    }
    private owns = () =>
        !this.abort.signal.aborted &&
        this.options.owns() &&
        historyWriteEnabled(this.options.current()) &&
        sameHistoryView(this.options.current(), this.options.started);
    private sources() {
        return this.options
            .current()
            .sources.filter(
                (source) => source.libraryId && source.provider === 'xtream'
            );
    }
    private source(item: Media) {
        return this.sources().find((source) => source.id === item.sourceId);
    }
    private ready(source: Source) {
        return (
            this.owns() &&
            this.transport.hasContext(source) &&
            (!this.store.requiresVerifiedSnapshot ||
                this.verifiedSources.get(source.libraryId!) ===
                    this.client.contexts.get(source.libraryId!)
                        ?.sourceIncarnation) &&
            !!this.client.contexts.get(source.libraryId!) &&
            !!this.options
                .current()
                .historyReadConsent?.contexts?.some(
                    (binding) =>
                        binding.localId === source.id &&
                        binding.sourceId === source.libraryId &&
                        binding.sourceIncarnation ===
                            this.client.contexts.get(source.libraryId!)
                                ?.sourceIncarnation
                )
        );
    }
    playback(item: Media, local: PlayerSaveScope): PlayerSaveScope {
        const source = this.source(item);
        if (!source || !this.owns()) return local;
        let touched = false;
        let pending: Promise<void> | undefined;
        return {
            owns: local.owns,
            save: (progress, afterLocal) =>
                local.save(progress, async () => {
                    if (!touched) {
                        pending ??= this.touch(source, progress)
                            .then((committed) => {
                                touched = committed === true;
                            })
                            .finally(() => {
                                pending = undefined;
                            });
                        await pending;
                    }
                    await afterLocal?.();
                }),
        };
    }
    private async touch(source: Source, progress: Progress) {
        if (!this.owns()) return;
        if (!this.ready(source)) {
            this.options.status('local-only');
            return;
        }
        const item =
            progress.item.kind === 'episode'
                ? seriesForEpisode(progress.item)
                : progress.item;
        if (!item) return;
        const reference = await mediaFavoriteReference(item, source);
        if (!reference || !this.ready(source)) return;
        try {
            await this.client.command(source.libraryId!, {
                kind: 'touch',
                reference,
                snapshot: mediaFavoriteSnapshot(item, reference),
                viewedAt: progress.updated,
            });
        } catch (error) {
            if (
                this.owns() &&
                error instanceof DOMException &&
                error.name === 'QuotaExceededError'
            )
                this.options.status('local-only');
            throw error;
        }
        if (this.owns()) this.options.status('pending');
        return true;
    }
    async remove(item: Media) {
        const source = this.source(item);
        if (!source || !this.ready(source))
            throw new Error('History source unavailable.');
        const reference = await mediaFavoriteReference(item, source);
        if (!reference || !this.ready(source))
            throw new Error('History item unavailable.');
        await this.client.command(source.libraryId!, {
            kind: 'remove',
            reference,
        });
        this.options.status('pending');
    }
    async clear(sourceId: string) {
        const source = this.sources().find((s) => s.id === sourceId);
        if (!source || !this.ready(source))
            throw new Error('History source unavailable.');
        await this.client.command(source.libraryId!, { kind: 'clear' });
        this.options.status('pending');
    }
    refresh(): Promise<HistorySnapshot['sources']> {
        return (this.refreshing ??= this.receive().finally(() => {
            this.refreshing = undefined;
        }));
    }
    private async receive() {
        const results: HistorySnapshot['sources'] = [];
        for (const source of this.sources()) {
            if (!this.owns()) return [];
            try {
                const scope = await this.client.refresh(source.libraryId!);
                if (!this.transport.hasContext(source)) continue;
                await this.options.remember(this.transport.contextBindings());
                this.verifiedSources.set(
                    source.libraryId!,
                    scope.sourceIncarnation
                );
                if (!this.ready(source)) continue;
                try {
                    await this.client.flush(source.libraryId!);
                } catch {
                    this.options.status('offline');
                }
                if (!this.ready(source)) continue;
                const record = await this.store.read(scope);
                if (record && this.ready(source))
                    results.push({ source, state: record.base });
            } catch {
                if (this.owns()) this.options.status('offline');
            }
        }
        if (this.owns() && results.length === this.sources().length) {
            this.options.status((await this.pending()) ? 'pending' : 'ready');
        }
        return results;
    }
    async pending() {
        let count = 0;
        for (const context of this.client.contexts.values()) {
            if (this.owns())
                count += (await this.store.read(context))?.pending.length ?? 0;
        }
        return count;
    }
    dispose() {
        this.cancel();
        this.options.signal.removeEventListener('abort', this.cancel);
    }
}
