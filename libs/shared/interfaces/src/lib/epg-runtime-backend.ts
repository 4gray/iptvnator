import type { ElectronBridgeApi } from './electron-api.interface';

/**
 * Bridge methods the renderer's EPG layer calls. A capability is "the method
 * is present on the selected backend".
 */
export const EPG_RUNTIME_BACKEND_METHODS = [
    'fetchEpg',
    'forceFetchEpg',
    'cancelEpgFetch',
    'openEpgFileDialog',
    'clearEpgData',
    'clearEpgDataForSource',
    'reconcileEpgSources',
    'getChannelPrograms',
    'getCurrentProgramsBatch',
    'getEpgChannelMetadata',
    'getEpgChannels',
    'checkEpgFreshness',
    'getEpgProgramsForChannels',
    'getEpgProgramCoverage',
    'searchEpgPrograms',
    'findEpgAirings',
    'onEpgProgress',
    'getEpgMapping',
    'getEpgMappingsBatch',
    'setEpgMapping',
    'deleteEpgMapping',
    'searchEpgChannels',
] as const;

export type EpgRuntimeBackendMethod =
    (typeof EPG_RUNTIME_BACKEND_METHODS)[number];

export type EpgRuntimeBackend = Partial<
    Pick<ElectronBridgeApi, EpgRuntimeBackendMethod>
>;
