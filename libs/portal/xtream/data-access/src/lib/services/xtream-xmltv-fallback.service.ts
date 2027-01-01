import { inject, Injectable } from '@angular/core';
import {
    type EpgRuntimeBackend,
    EpgItem,
    epgProviderClockMs,
} from '@iptvnator/shared/interfaces';
import { createLogger } from '@iptvnator/portal/shared/util/logger';
import {
    EPG_RUNTIME_BACKEND,
    EpgPreferencesService,
    EpgSourceSettingsService,
    SettingsStore,
} from '@iptvnator/services';
import { normalizeEpgName } from './epg-name-normalization';
import { EpgRuntimeBridgeService } from '@iptvnator/epg/data-access';
import {
    type ChannelNameIndex,
    createChannelNameIndex,
    findChannelNameCandidates,
    getChannelNameCandidateIdsForProgramCheck,
    selectChannelNameCandidates,
} from './epg-channel-name-index';

@Injectable({ providedIn: 'root' })
export class XtreamXmltvFallbackService {
    private readonly logger = createLogger('XtreamXmltvFallback');
    private readonly settingsStore = inject(SettingsStore);
    private readonly sources = inject(EpgSourceSettingsService);
    private readonly preferences = inject(EpgPreferencesService);
    private readonly backend = inject(EPG_RUNTIME_BACKEND);
    private readonly epgBridge = inject(EpgRuntimeBridgeService);
    private nameIndexBackend?: EpgRuntimeBackend;
    private channelNameIndexRevision = -1;
    private channelNameIndex: ChannelNameIndex | null = null;
    private pendingChannelNameIndex:
        | { revision: number; promise: Promise<ChannelNameIndex> }
        | null = null;
    private nameIndexGeneration = 0;

    constructor() {
        this.epgBridge.onProgress((progress) => {
            if (progress.status === 'complete') this.invalidateChannelNameIndex();
        });
        this.sources.changed$.subscribe(() => this.invalidateChannelNameIndex());
    }

    private invalidateChannelNameIndex(): void {
        this.nameIndexGeneration++;
        this.channelNameIndex = null;
        this.channelNameIndexRevision = -1;
        this.pendingChannelNameIndex = null;
    }

    /**
     * Returns the full schedule for a channel from local XMLTV, mapped into
     * the `EpgItem` shape the Xtream UI consumes. Returns `[]` when nothing
     * is found or the bridge function is unavailable.
     */
    async getProgramsForChannel(
        epgChannelId: string | null | undefined,
        archiveDays?: number
    ): Promise<EpgItem[]> {
        if (!this.preferences.enabled()) return [];
        const revision = this.sources.revision();
        const id = (epgChannelId ?? '').trim();
        if (!id) return [];

        const backend = this.backend();
        const fn = backend?.getChannelPrograms;
        if (typeof fn !== 'function') return [];

        const programs = await fn.call(backend, id, {
            ...this.clock,
            archiveDays,
            rejectOnError: true,
        });
        const { mapEpgProgramToEpgItem } =
            await import('./xtream-xmltv-program.util');
        if (revision !== this.sources.revision()) return [];
        return programs.map((p) => mapEpgProgramToEpgItem(p, id));
    }

    /** Query options for the provider's EPG clock. */
    private get clock(): { nowMs: number } {
        return {
            nowMs: epgProviderClockMs(
                Date.now(),
                this.settingsStore.resolvedEpgOffsetMinutes()
            ),
        };
    }

    async getCurrentProgramsBatch(
        epgChannelIds: ReadonlyArray<string | null | undefined>
    ): Promise<Record<string, EpgItem>> {
        if (!this.preferences.enabled()) return {};
        const revision = this.sources.revision();
        const backend = this.backend();
        const fn = backend?.getCurrentProgramsBatch;
        if (typeof fn !== 'function') return {};

        const ids = [
            ...new Set(
                epgChannelIds.map((id) => (id ?? '').trim()).filter(Boolean)
            ),
        ];
        if (ids.length === 0) return {};

        try {
            const rows = await fn.call(backend, ids, this.clock);
            const { mapEpgProgramToEpgItem } =
                await import('./xtream-xmltv-program.util');
            if (revision !== this.sources.revision()) return {};
            const out: Record<string, EpgItem> = {};
            for (const id of ids) {
                const row = rows?.[id];
                if (row) {
                    out[id] = mapEpgProgramToEpgItem(row, id);
                }
            }
            return out;
        } catch (error) {
            this.logger.error(
                'Failed to load XMLTV current-programs batch',
                error
            );
            return {};
        }
    }

    /** Resolve candidate XMLTV IDs using the existing channel metadata index. */
    async findChannelIdsByName(
        names: ReadonlyArray<string | null | undefined>,
        options: { scheduleWindow?: boolean; archiveDays?: number } = {}
    ): Promise<Record<string, string | null>> {
        if (!this.preferences.enabled()) return {};
        const revision = this.sources.revision();
        const backend = this.backend();
        if (backend !== this.nameIndexBackend) {
            this.invalidateChannelNameIndex();
            this.nameIndexBackend = backend;
        }
        const indexGeneration = this.nameIndexGeneration;
        const fn = backend?.getEpgChannels;
        if (typeof fn !== 'function') return {};
        const rawNames = [...new Set(names.map((name) => (name ?? '').trim()).filter(Boolean))];
        const namesByKey = new Map<string, string[]>();
        for (const name of rawNames) {
            const key = normalizeEpgName(name);
            if (!key) continue;
            const group = namesByKey.get(key) ?? [];
            group.push(name);
            namesByKey.set(key, group);
        }
        if (!namesByKey.size) return {};
        try {
            const index = await this.getChannelNameIndex(revision, fn.bind(backend));
            if (
                revision !== this.sources.revision() ||
                indexGeneration !== this.nameIndexGeneration ||
                backend !== this.backend()
            ) return {};
            const candidateGroups = findChannelNameCandidates(
                namesByKey,
                index
            );
            const ambiguousIds =
                getChannelNameCandidateIdsForProgramCheck(candidateGroups);
            let idsWithPrograms: Set<string> | null = null;
            if (ambiguousIds.length) {
                const programs = options.scheduleWindow
                    ? await Promise.all(
                          ambiguousIds.map(async (id) =>
                              (await this.getProgramsForChannel(id, options.archiveDays)).length
                                  ? id
                                  : null
                          )
                      )
                    : Object.keys(await this.getCurrentProgramsBatch(ambiguousIds));
                if (
                    revision !== this.sources.revision() ||
                    indexGeneration !== this.nameIndexGeneration ||
                    backend !== this.backend()
                ) return {};
                idsWithPrograms = new Set(programs.filter((id): id is string => !!id));
            }
            return selectChannelNameCandidates(
                namesByKey.keys(),
                candidateGroups,
                idsWithPrograms
            );
        } catch (error) {
            this.logger.error('Failed to resolve XMLTV channel names', error);
            return {};
        }
    }

    private getChannelNameIndex(
        revision: number,
        fn: NonNullable<EpgRuntimeBackend['getEpgChannels']>
    ): Promise<ChannelNameIndex> {
        if (
            this.channelNameIndexRevision === revision &&
            this.channelNameIndex
        ) {
            return Promise.resolve(this.channelNameIndex);
        }
        if (this.pendingChannelNameIndex?.revision === revision) {
            return this.pendingChannelNameIndex.promise;
        }

        const generation = this.nameIndexGeneration;
        const pending = fn().then((rows) => {
            const index = createChannelNameIndex(rows?.channels ?? []);
            if (
                generation === this.nameIndexGeneration &&
                revision === this.sources.revision()
            ) {
                this.channelNameIndex = index;
                this.channelNameIndexRevision = revision;
            }
            return index;
        });
        this.pendingChannelNameIndex = { revision, promise: pending };
        const clearPending = () => {
            if (this.pendingChannelNameIndex?.promise === pending) {
                this.pendingChannelNameIndex = null;
            }
        };
        void pending.then(clearPending, clearPending);
        return pending;
    }

    /**
     * Resolve EPG for a single channel under the user's source-priority
     * setting. The Xtream provider's call is supplied by the caller via
     * `fetchProvider` so this service stays unaware of credentials. When
     * `preferUploaded` is true and XMLTV has data, the provider is not
     * called at all.
     */
    async resolveCurrentEpg(args: {
        epgChannelId: string | null | undefined;
        channelName?: string | null;
        /** Explicit user mappings are authoritative, even when empty. */
        manualEpgMapping?: boolean;
        preferUploaded: boolean;
        archiveDays?: number;
        fetchProvider: () => Promise<EpgItem[]>;
        signal?: AbortSignal;
    }): Promise<EpgItem[]> {
        args.signal?.throwIfAborted();
        const id = normalizeEpgChannelId(args.epgChannelId);
        let programs: EpgItem[] = [];
        let initialError: unknown;
        let hasInitialError = false;
        const readByName = () =>
            args.manualEpgMapping || !args.channelName?.trim()
                ? Promise.resolve(null)
                : this.getProgramsByName(
                      args.channelName,
                      id,
                      args.archiveDays,
                      args.signal
                  );

        // Keep the source preference intact when an exact provider ID is
        // stale: an uploaded guide found by display name still precedes the
        // provider schedule when XMLTV is preferred.
        if (args.preferUploaded && !args.manualEpgMapping) {
            try {
                if (id) programs = await this.getProgramsForChannel(id, args.archiveDays);
                if (!programs.length) programs = (await readByName()) ?? [];
                if (programs.length) return programs;
            } catch (error) {
                if (error instanceof Error && error.name === 'AbortError') throw error;
                initialError = error;
                hasInitialError = true;
            }
            args.signal?.throwIfAborted();
            try {
                const providerPrograms = await args.fetchProvider();
                if (providerPrograms.length || !hasInitialError) {
                    return providerPrograms;
                }
            } catch (error) {
                if (error instanceof Error && error.name === 'AbortError') throw error;
                if (hasInitialError) throw initialError;
                throw error;
            }
            if (hasInitialError) throw initialError;
            return [];
        }
        try {
            if (!id) {
                programs = await args.fetchProvider();
            } else {
                const readXmltv = () => {
                    args.signal?.throwIfAborted();
                    return this.getProgramsForChannel(id, args.archiveDays);
                };
                const primary = args.preferUploaded
                    ? readXmltv
                    : args.fetchProvider;
                const fallback = args.preferUploaded
                    ? args.fetchProvider
                    : readXmltv;
                try {
                    programs = await primary();
                } catch (error) {
                    if (error instanceof Error && error.name === 'AbortError')
                        throw error;
                    programs = await fallback();
                    if (!programs.length) throw error;
                }
                if (!programs.length) programs = await fallback();
            }
            args.signal?.throwIfAborted();
        } catch (error) {
            if (error instanceof Error && error.name === 'AbortError')
                throw error;
            initialError = error;
            hasInitialError = true;
        }

        if (programs.length || args.manualEpgMapping || !args.channelName?.trim()) {
            if (hasInitialError) throw initialError;
            return programs;
        }

        const namePrograms = await readByName();
        if (namePrograms?.length) return namePrograms;
        if (hasInitialError) throw initialError;
        return programs;
    }

    private async getProgramsByName(
        channelName: string,
        currentId: string,
        archiveDays?: number,
        signal?: AbortSignal
    ): Promise<EpgItem[] | null> {
        signal?.throwIfAborted();
        const name = channelName.trim();
        if (!name) return null;
        const idsByName = await this.findChannelIdsByName([name], {
            scheduleWindow: true,
            archiveDays,
        });
        signal?.throwIfAborted();
        const id = idsByName[normalizeEpgName(name)]?.trim();
        if (!id || id === currentId) return null;
        const programs = await this.getProgramsForChannel(id, archiveDays);
        signal?.throwIfAborted();
        return programs;
    }
}

function normalizeEpgChannelId(value: string | null | undefined): string {
    const id = (value ?? '').trim();
    return id.toUpperCase() === 'NULL' ? '' : id;
}
