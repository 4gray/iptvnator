import { reconcileEpgSources } from './epg-source-settings.service';
import { dialog, ipcMain } from 'electron';
import { store, TRUSTED_LOCAL_EPG_SOURCES } from '../services/store.service';
import {
    PersistedEpgLocalSourceAuthorizer,
    promptForLocalEpgSource,
} from './epg-local-source-authorizer';
import {
    ElectronBridgeCurrentProgramsOptions,
    ElectronBridgeEpgChannelListResult,
    ElectronBridgeEpgGuideWindow,
    ElectronBridgeEpgLookupOptions,
    ElectronBridgeTrustOptions,
    EpgChannelMetadata,
    EpgProgram,
} from '@iptvnator/shared/interfaces';
import { readCurrentProgramsBatch } from './epg-current-programs-read';
import { epgQueryService, readGuide } from './epg-query.main';
import { epgLogger } from '../util/epg-logger';
import { epgGuideQueryService } from './epg-guide-query.service';
import { epgWorkerService } from './epg-worker.service';
import { checkEpgFreshness, handleFetchEpg } from './epg-fetch.service';
import type { EpgFetchResult, EpgFreshnessResult } from './epg-fetch.service';
import {
    handleDeleteEpgMapping,
    handleGetEpgMapping,
    handleGetEpgMappingsBatch,
    handleSearchEpgChannels,
    handleSetEpgMapping,
    queryByResolvedChannelIds,
    resolveChannelIds,
    resolveChannelIdsStrict,
} from './epg-mapping.service';
import { handleBridgeInvoke } from './bridge-invoke-handler';

interface EpgFreshnessIpcArgs {
    urls: string[];
    maxAgeHours?: number;
    includeOldestProgrammeStart?: boolean;
}

/**
 * EPG Events Handler
 * Manages EPG IPC registration and delegates worker/query behavior.
 * Freshness and fetch orchestration live in `epg-fetch.service.ts`; manual
 * channel-mapping resolution and CRUD live in `epg-mapping.service.ts`.
 */
export default class EpgEvents {
    /**
     * Bootstrap EPG events
     */
    static bootstrapEpgEvents(): Electron.IpcMain {
        handleBridgeInvoke(ipcMain, 'setEpgEnabled', (_event, enabled) =>
            epgWorkerService.setEnabled(enabled !== false)
        );
        ipcMain.handle(
            'EPG_RECONCILE_SOURCES',
            async (_event, args: { urls: string[]; epgEnabled?: boolean }) => {
                if (typeof args.epgEnabled === 'boolean')
                    await epgWorkerService.setEnabled(args.epgEnabled);
                await reconcileEpgSources(args.urls);
                return { success: true };
            }
        );

        ipcMain.handle(
            'FETCH_EPG',
            async (
                _event,
                args: { url: string[]; options?: ElectronBridgeTrustOptions }
            ) => {
                return await this.handleFetchEpg(args.url, args.options);
            }
        );

        ipcMain.handle(
            'GET_CHANNEL_PROGRAMS',
            async (
                _event,
                args: {
                    channelId: string;
                    options?: ElectronBridgeEpgLookupOptions;
                }
            ) => {
                return this.handleGetChannelPrograms(
                    args.channelId,
                    args.options
                );
            }
        );

        ipcMain.handle(
            'GET_CURRENT_PROGRAMS_BATCH',
            async (
                _event,
                args: {
                    channelIds: string[];
                    options?: ElectronBridgeCurrentProgramsOptions;
                }
            ) => {
                return this.handleGetCurrentProgramsBatch(
                    args.channelIds,
                    args.options
                );
            }
        );

        handleBridgeInvoke(ipcMain, 'getEpgChannels', async () => {
            return this.handleGetAllChannels();
        });

        ipcMain.handle(
            'EPG_GET_CHANNEL_METADATA',
            async (
                _event,
                args: {
                    channelIds: string[];
                    options?: { sourceUrls?: string[] };
                }
            ) => {
                return this.handleGetChannelMetadata(
                    args.channelIds,
                    args.options
                );
            }
        );

        handleBridgeInvoke(
            ipcMain,
            'getEpgProgramsForChannels',
            (_event, args) => this.handleGetGuidePrograms(args)
        );

        handleBridgeInvoke(ipcMain, 'getEpgProgramCoverage', (_event, args) =>
            this.handleGetGuideCoverage(args)
        );

        ipcMain.handle(
            'EPG_FORCE_FETCH',
            async (
                _event,
                args:
                    | string
                    | { url: string; options?: ElectronBridgeTrustOptions }
            ) => {
                const url = typeof args === 'string' ? args : args.url;
                const options =
                    typeof args === 'string' ? undefined : args.options;
                return await handleFetchEpg([url], options, true);
            }
        );

        ipcMain.handle(
            'EPG_CANCEL_FETCH',
            async (
                _event,
                args: string | { url?: string; importId?: number }
            ) => {
                const url = typeof args === 'string' ? args : (args?.url ?? '');
                const importId =
                    typeof args === 'string' ? undefined : args?.importId;
                if (importId === undefined) {
                    await epgWorkerService.cancelFetch(url);
                } else {
                    await epgWorkerService.cancelFetch(url, importId);
                }
                return { success: true };
            }
        );

        epgWorkerService.localSourceAuthorizer =
            new PersistedEpgLocalSourceAuthorizer(
                {
                    load: () => store.get(TRUSTED_LOCAL_EPG_SOURCES) ?? [],
                    save: (filePaths) =>
                        store.set(TRUSTED_LOCAL_EPG_SOURCES, filePaths),
                },
                promptForLocalEpgSource
            );

        handleBridgeInvoke(ipcMain, 'openEpgFileDialog', async () => {
            const filePath = await this.pickEpgSourceFile();
            if (filePath) {
                epgWorkerService.localSourceAuthorizer.authorize(filePath);
            }
            return filePath;
        });

        handleBridgeInvoke(ipcMain, 'clearEpgData', async () => {
            await this.clearEpgData();
            return { success: true };
        });

        ipcMain.handle(
            'EPG_CLEAR_SOURCE',
            async (_event, args: { sourceUrl: string }) => {
                await this.clearEpgDataForSource(args.sourceUrl);
                return { success: true };
            }
        );

        ipcMain.handle(
            'EPG_CHECK_FRESHNESS',
            async (_event, args: EpgFreshnessIpcArgs) => {
                return this.checkEpgFreshness(
                    args.urls,
                    args.maxAgeHours ?? 12,
                    args.includeOldestProgrammeStart === true
                );
            }
        );

        // EPG channel mapping CRUD — handled entirely by epg-mapping.service.
        ipcMain.handle(
            'EPG_MAPPING_GET',
            async (_event, args: { channelKey: string }) => {
                return handleGetEpgMapping(args.channelKey);
            }
        );

        ipcMain.handle(
            'EPG_MAPPING_SET',
            async (
                _event,
                args: {
                    channelKey: string;
                    epgChannelId: string;
                    playlistId?: string;
                }
            ) => {
                return handleSetEpgMapping(
                    args.channelKey,
                    args.epgChannelId,
                    args.playlistId
                );
            }
        );

        ipcMain.handle(
            'EPG_MAPPING_GET_BATCH',
            async (_event, args: { channelKeys: string[] }) => {
                return handleGetEpgMappingsBatch(args.channelKeys);
            }
        );

        ipcMain.handle(
            'EPG_MAPPING_DELETE',
            async (_event, args: { channelKey: string }) => {
                return handleDeleteEpgMapping(args.channelKey);
            }
        );

        ipcMain.handle(
            'EPG_CHANNEL_SEARCH',
            async (_event, args: { searchTerm: string; limit?: number }) => {
                return handleSearchEpgChannels(args.searchTerm, args.limit);
            }
        );

        return ipcMain;
    }

    /**
     * Native picker for a local XMLTV file. Resolves the absolute path the
     * user chose, or null on cancel; the renderer stores it as the source
     * value and the worker reads it through `openEpgSourceStream`.
     */
    private static async pickEpgSourceFile(): Promise<string | null> {
        const { canceled, filePaths } = await dialog.showOpenDialog({
            properties: ['openFile'],
            filters: [
                { name: 'XMLTV', extensions: ['xml', 'gz', 'xz', 'xmltv'] },
                { name: 'All Files', extensions: ['*'] },
            ],
        });
        return canceled || filePaths.length === 0 ? null : filePaths[0];
    }

    private static async checkEpgFreshness(
        urls: string[],
        maxAgeHours: number,
        includeOldestProgrammeStart: boolean
    ): Promise<EpgFreshnessResult> {
        return checkEpgFreshness(
            urls,
            maxAgeHours,
            includeOldestProgrammeStart
        );
    }

    private static async handleFetchEpg(
        urls: string[],
        options: ElectronBridgeTrustOptions = {}
    ): Promise<EpgFetchResult> {
        return handleFetchEpg(urls, options);
    }

    private static async fetchEpgFromUrl(
        url: string,
        options: ElectronBridgeTrustOptions = {}
    ): Promise<void> {
        return epgWorkerService.fetchEpgFromUrl(url, options);
    }

    private static async handleGetChannelPrograms(
        channelId: string,
        options?: ElectronBridgeEpgLookupOptions
    ): Promise<EpgProgram[]> {
        return readGuide(
            () => epgQueryService.getChannelPrograms(channelId, options),
            options?.rejectOnError
        );
    }

    private static async handleGetCurrentProgramsBatch(
        channelIds: string[],
        options?: ElectronBridgeCurrentProgramsOptions
    ): Promise<Record<string, EpgProgram | null>> {
        return queryByResolvedChannelIds(channelIds, (resolvedIds) =>
            readGuide(() => readCurrentProgramsBatch(resolvedIds, options))
        );
    }

    private static async handleGetAllChannels(): Promise<ElectronBridgeEpgChannelListResult> {
        return readGuide(() => epgQueryService.getAllChannels());
    }

    private static async handleGetChannelMetadata(
        channelIds: string[],
        options?: { sourceUrls?: string[] }
    ): Promise<Record<string, EpgChannelMetadata | null>> {
        // A failed read answers `{}`, never a record of nulls: the remap
        // below would turn `{}` into "no match" for every id, and renderer
        // caches could not tell it from a guide without those channels.
        try {
            return await queryByResolvedChannelIds(channelIds, (resolvedIds) =>
                readGuide(() => epgQueryService.resolveChannelMetadata(resolvedIds, options))
            );
        } catch (error) {
            epgLogger.error(
                'EpgEvents',
                'Error getting channel metadata:',
                error
            );
            return {};
        }
    }

    /**
     * The guide query service keys its answer by the TRIMMED, deduplicated,
     * cap-respecting form of the channel ids it was given
     * (`normalizeGuideWindow`). Handlers must resolve the same trimmed key
     * to look up that answer, or a padded request id (`" CNN "`) would never
     * find its entry even though the service queried it successfully.
     */
    private static resolvedGuideKey(
        mapping: Map<string, string>,
        id: unknown
    ): string {
        return typeof id === 'string' ? (mapping.get(id) ?? id).trim() : '';
    }

    /**
     * Guide reads take playlist channel keys. Manual mappings are applied
     * here, before the query, and the answer is keyed back by the requested
     * key so the renderer never sees a mapped id. A key the service did not
     * answer for (cut by its per-request cap) stays absent from the result
     * rather than being filled with `[]`, so callers can tell "queried,
     * nothing found" apart from "not queried at all".
     */
    private static async handleGetGuidePrograms(
        args: ElectronBridgeEpgGuideWindow
    ): Promise<Record<string, EpgProgram[]>> {
        const requested = Array.isArray(args?.channelIds)
            ? args.channelIds
            : [];
        const mapping = await resolveChannelIds(requested);
        const resolvedIds = requested.map((id) => mapping.get(id) ?? id);
        const programs = await readGuide(() => epgGuideQueryService.getProgramsForChannels({
            ...args,
            channelIds: resolvedIds,
        }));
        const answer: Record<string, EpgProgram[]> = Object.create(null);
        for (const id of requested) {
            const key = this.resolvedGuideKey(mapping, id);
            if (Object.prototype.hasOwnProperty.call(programs, key)) {
                // Copy so two requested ids resolving to one target never
                // share an array reference.
                answer[String(id)] = [...programs[key]];
            }
        }
        return answer;
    }

    /** A thrown error rejects the renderer's `invoke`, which is the intended fail-open path for coverage. */
    private static async handleGetGuideCoverage(
        args: ElectronBridgeEpgGuideWindow
    ): Promise<string[]> {
        const requested = Array.isArray(args?.channelIds)
            ? args.channelIds
            : [];
        // Strict on purpose: a mapping lookup failure must reject (coverage
        // unknown), not report mapped channels as unmapped and uncovered.
        const mapping = await resolveChannelIdsStrict(requested);
        const resolvedIds = requested.map((id) => mapping.get(id) ?? id);
        const covered = new Set(
            await readGuide(
                () => epgGuideQueryService.getProgramCoverage({
                    ...args,
                    channelIds: resolvedIds,
                }),
                true
            )
        );
        const seen = new Set<string>();
        const answer: string[] = [];
        for (const id of requested) {
            if (seen.has(id)) {
                continue;
            }
            seen.add(id);
            if (covered.has(this.resolvedGuideKey(mapping, id))) {
                answer.push(id);
            }
        }
        return answer;
    }

    static async clearEpgData(): Promise<void> {
        return epgWorkerService.clearEpgData();
    }

    static async clearEpgDataForSource(sourceUrl: string): Promise<void> {
        return epgWorkerService.clearEpgDataForSource(sourceUrl);
    }
}
