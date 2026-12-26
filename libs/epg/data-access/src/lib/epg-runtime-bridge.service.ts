import { inject, Injectable, signal } from '@angular/core';
import {
    ElectronBridgeCurrentProgramsOptions,
    ElectronBridgeEpgFetchResult,
    ElectronBridgeEpgMapping,
    ElectronBridgeEpgProgress,
    ElectronBridgeEpgSearchProgram,
    ElectronBridgeEpgSearchResult,
    ElectronBridgeEpgGuideWindow,
    ElectronBridgeEpgFreshnessResult,
    ElectronBridgeEpgLookupOptions,
    ElectronBridgeResult,
    ElectronBridgeTrustOptions,
    EpgChannelMetadata,
    EpgProgram,
} from '@iptvnator/shared/interfaces';
import {
    EPG_RUNTIME_BACKEND,
    EpgPreferencesService,
    RuntimeCapabilitiesService,
} from '@iptvnator/services';

export type EpgImportProgress = ElectronBridgeEpgProgress;
export type EpgFetchResult = ElectronBridgeEpgFetchResult;
export type EpgFreshnessResult = ElectronBridgeEpgFreshnessResult;
export type EpgClearResult = ElectronBridgeResult;
export interface EpgLookupOptions extends ElectronBridgeEpgLookupOptions {
    /**
     * Retry the keys the scoped lookup (playlist scope, then Settings-managed
     * global sources) left without a programme against every imported XMLTV
     * source. Off by default: the scopes exist so a playlist's own guide wins
     * over a same-named channel in another playlist's guide. Surfaces with no
     * playlist context — the dashboard live rails — opt in, matching the
     * collection resolver and the timeline, which never scope by source.
     * Renderer-only: it is not forwarded to the desktop bridge.
     */
    anySourceFallback?: boolean;
}
export type EpgCurrentProgramsOptions = ElectronBridgeCurrentProgramsOptions;

@Injectable({ providedIn: 'root' })
export class EpgRuntimeBridgeService {
    private readonly backend = inject(EPG_RUNTIME_BACKEND);
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly preferences = inject(EpgPreferencesService);
    private readonly clearRevisionState = signal(0);

    /** Changes when renderer-initiated EPG data deletion succeeds. */
    readonly clearRevision = this.clearRevisionState.asReadonly();

    get supportsImport(): boolean {
        return this.runtime.supportsEpgImport;
    }

    get supportsProgress(): boolean {
        return this.runtime.supportsEpgProgress;
    }

    get supportsCancel(): boolean {
        return this.runtime.supportsEpgCancel;
    }

    get supportsFilePicker(): boolean {
        return this.runtime.supportsEpgFilePicker;
    }

    get supportsProgramLookup(): boolean {
        return this.runtime.supportsEpgProgramLookup;
    }

    get supportsCurrentProgramBatch(): boolean {
        return this.runtime.supportsEpgCurrentProgramBatch;
    }

    get supportsChannelMetadata(): boolean {
        return this.runtime.supportsEpgChannelMetadata;
    }

    get supportsSourceFreshness(): boolean {
        return this.runtime.supportsEpgSourceFreshness;
    }

    get supportsDataManagement(): boolean {
        return this.runtime.supportsEpgDataManagement;
    }

    get supportsGuide(): boolean {
        return this.runtime.supportsEpgGuide;
    }

    get supportsProgramSearch(): boolean {
        return this.runtime.supportsEpgProgramSearch;
    }

    get supportsEpgMapping(): boolean {
        return this.runtime.supportsEpgMapping;
    }

    fetchEpg(
        urls: string[],
        options?: ElectronBridgeTrustOptions
    ): Promise<EpgFetchResult | null> {
        if (!this.supportsImport) {
            return Promise.resolve(null);
        }

        return this.preferences.run(
            () =>
                this.backend()?.fetchEpg?.(urls, options) ?? Promise.resolve(null),
            null
        );
    }

    forceFetchEpg(
        url: string,
        options?: ElectronBridgeTrustOptions
    ): Promise<EpgFetchResult | null> {
        if (!this.supportsDataManagement) {
            return Promise.resolve(null);
        }

        return this.preferences.run(
            () =>
                this.backend()?.forceFetchEpg?.(url, options) ??
                Promise.resolve(null),
            null
        );
    }

    cancelFetch(
        url: string,
        importId?: number
    ): Promise<EpgClearResult | null> {
        if (!this.supportsCancel) return Promise.resolve(null);
        const normalizedUrl = url.trim();
        if (!normalizedUrl) return Promise.resolve(null);
        const backend = this.backend();
        const cancel = backend?.cancelEpgFetch;
        if (!cancel) return Promise.resolve(null);
        return importId === undefined
            ? cancel.call(backend, normalizedUrl)
            : cancel.call(backend, normalizedUrl, importId);
    }

    /** Native picker for a local XMLTV file; null when unsupported or cancelled. */
    pickEpgFile(): Promise<string | null> {
        if (!this.supportsFilePicker) {
            return Promise.resolve(null);
        }

        return this.backend()?.openEpgFileDialog?.() ?? Promise.resolve(null);
    }

    private recordSuccessfulClear(
        result: EpgClearResult | null
    ): EpgClearResult | null {
        if (result?.success) {
            this.clearRevisionState.update((revision) => revision + 1);
        }
        return result;
    }

    clearEpgData(): Promise<EpgClearResult | null> {
        if (!this.supportsDataManagement) {
            return Promise.resolve(null);
        }

        return (this.backend()?.clearEpgData?.() ?? Promise.resolve(null)).then(
            (result) => this.recordSuccessfulClear(result)
        );
    }

    clearEpgDataForSource(sourceUrl: string): Promise<EpgClearResult | null> {
        if (!this.supportsDataManagement) {
            return Promise.resolve(null);
        }

        const normalizedSourceUrl = sourceUrl.trim();
        if (!normalizedSourceUrl) {
            return Promise.resolve(null);
        }

        return (
            this.backend()?.clearEpgDataForSource?.(normalizedSourceUrl) ??
            Promise.resolve(null)
        ).then((result) => this.recordSuccessfulClear(result));
    }

    getChannelPrograms(
        channelId: string,
        options?: EpgLookupOptions
    ): Promise<EpgProgram[] | null> {
        if (!this.supportsProgramLookup) {
            return Promise.resolve(null);
        }

        const bridge = this.backend();
        const lookup = bridge?.getChannelPrograms;
        if (!lookup) {
            return Promise.resolve(null);
        }

        return this.preferences.run(
            () =>
                options
                    ? lookup.call(bridge, channelId, options)
                    : lookup.call(bridge, channelId),
            null
        );
    }

    getCurrentProgramsBatch(
        channelIds: string[],
        options?: EpgCurrentProgramsOptions
    ): Promise<Record<string, EpgProgram | null> | null> {
        if (!this.supportsCurrentProgramBatch) {
            return Promise.resolve(null);
        }

        const bridge = this.backend();
        const lookup = bridge?.getCurrentProgramsBatch;
        if (!lookup) {
            return Promise.resolve(null);
        }

        return this.preferences.run(
            () =>
                options
                    ? lookup.call(bridge, channelIds, options)
                    : lookup.call(bridge, channelIds),
            null
        );
    }

    getChannelMetadata(
        channelIds: string[],
        options?: EpgLookupOptions
    ): Promise<Record<string, EpgChannelMetadata | null> | null> {
        if (!this.supportsChannelMetadata) {
            return Promise.resolve(null);
        }

        const bridge = this.backend();
        const lookup = bridge?.getEpgChannelMetadata;
        if (!lookup) {
            return Promise.resolve(null);
        }

        return this.preferences.run(
            () =>
                options
                    ? lookup.call(bridge, channelIds, options)
                    : lookup.call(bridge, channelIds),
            null
        );
    }

    checkFreshness(
        urls: string[],
        maxAgeHours?: number,
        includeOldestProgrammeStart = false
    ): Promise<EpgFreshnessResult | null> {
        if (!this.supportsSourceFreshness) {
            return Promise.resolve(null);
        }

        return this.preferences.run(
            () =>
                this.backend()?.checkEpgFreshness?.(
                    urls,
                    maxAgeHours,
                    includeOldestProgrammeStart
                ) ?? Promise.resolve(null),
            null
        );
    }

    getProgramsForChannels(
        guideWindow: ElectronBridgeEpgGuideWindow
    ): Promise<Record<string, EpgProgram[]> | null> {
        if (!this.supportsGuide || guideWindow.channelIds.length === 0) {
            return Promise.resolve(null);
        }
        return this.preferences.run(
            () =>
                this.backend()?.getEpgProgramsForChannels?.(guideWindow) ??
                Promise.resolve(null),
            null
        );
    }

    getProgramCoverage(
        guideWindow: ElectronBridgeEpgGuideWindow
    ): Promise<string[] | null> {
        if (!this.supportsGuide || guideWindow.channelIds.length === 0) {
            return Promise.resolve(null);
        }
        return this.preferences.run(
            () =>
                this.backend()?.getEpgProgramCoverage?.(guideWindow) ??
                Promise.resolve(null),
            null
        );
    }

    searchPrograms(
        searchTerm: string,
        limit?: number
    ): Promise<ElectronBridgeEpgSearchProgram[] | null> {
        if (!this.supportsProgramSearch) {
            return Promise.resolve(null);
        }

        return this.preferences.run(
            () =>
                this.backend()?.searchEpgPrograms?.(searchTerm, limit) ??
                Promise.resolve(null),
            null
        );
    }

    getEpgMapping(
        channelKey: string
    ): Promise<ElectronBridgeEpgMapping | null> {
        if (!this.supportsEpgMapping) {
            return Promise.resolve(null);
        }

        return this.preferences.run(
            () =>
                this.backend()?.getEpgMapping?.(channelKey) ??
                Promise.resolve(null),
            null
        );
    }

    getEpgMappingsBatch(
        channelKeys: string[]
    ): Promise<Record<string, string> | null> {
        if (!this.supportsEpgMapping || channelKeys.length === 0) {
            return Promise.resolve(null);
        }

        return this.preferences.run(
            () =>
                this.backend()?.getEpgMappingsBatch?.(channelKeys) ??
                Promise.resolve(null),
            null
        );
    }

    setEpgMapping(
        channelKey: string,
        epgChannelId: string,
        playlistId?: string
    ): Promise<ElectronBridgeResult | null> {
        if (!this.supportsEpgMapping) {
            return Promise.resolve(null);
        }

        return (
            this.backend()?.setEpgMapping?.(
                channelKey,
                epgChannelId,
                playlistId
            ) ?? Promise.resolve(null)
        );
    }

    deleteEpgMapping(channelKey: string): Promise<ElectronBridgeResult | null> {
        if (!this.supportsEpgMapping) {
            return Promise.resolve(null);
        }

        return (
            this.backend()?.deleteEpgMapping?.(channelKey) ?? Promise.resolve(null)
        );
    }

    searchEpgChannels(
        searchTerm: string,
        limit?: number
    ): Promise<ElectronBridgeEpgSearchResult[] | null> {
        if (!this.supportsEpgMapping) {
            return Promise.resolve(null);
        }

        return this.preferences.run(
            () =>
                this.backend()?.searchEpgChannels?.(searchTerm, limit) ??
                Promise.resolve(null),
            null
        );
    }

    onProgress(callback: (data: EpgImportProgress) => void): void {
        if (!this.supportsProgress) {
            return;
        }

        this.backend()?.onEpgProgress?.(callback);
    }
}
