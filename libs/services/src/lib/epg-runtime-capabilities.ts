import type { EpgRuntimeBackendMethod } from '@iptvnator/shared/interfaces';
import type { EpgRuntimeBackendResolver } from './epg-runtime-backend.token';

/** Provider guides and other desktop capabilities have separate contracts. */
export class EpgRuntimeCapabilities {
    constructor(private readonly resolve: EpgRuntimeBackendResolver) {}

    private has(method: EpgRuntimeBackendMethod): boolean {
        return typeof this.resolve()?.[method] === 'function';
    }

    get supportsEpg(): boolean {
        return (
            this.supportsEpgImport &&
            this.supportsEpgProgramLookup &&
            this.supportsEpgSourceFreshness &&
            this.supportsEpgDataManagement &&
            this.supportsEpgGuide &&
            this.supportsEpgProgramSearch
        );
    }

    get supportsEpgImport(): boolean {
        return this.has('fetchEpg');
    }

    /** Native file picker for local XMLTV sources (Settings → EPG, playlist dialog). */
    get supportsEpgFilePicker(): boolean {
        return this.has('openEpgFileDialog');
    }

    get supportsEpgProgress(): boolean {
        return this.has('onEpgProgress');
    }

    get supportsEpgCancel(): boolean {
        return this.has('cancelEpgFetch');
    }

    get supportsEpgProgramLookup(): boolean {
        return this.has('getChannelPrograms');
    }

    get supportsEpgCurrentProgramBatch(): boolean {
        return this.has('getCurrentProgramsBatch');
    }

    get supportsEpgChannelMetadata(): boolean {
        return this.has('getEpgChannelMetadata');
    }

    get supportsEpgSourceFreshness(): boolean {
        return this.has('checkEpgFreshness');
    }

    get supportsEpgDataManagement(): boolean {
        return (
            this.has('forceFetchEpg') &&
            this.has('clearEpgData') &&
            this.has('clearEpgDataForSource')
        );
    }

    /** Both guide reads exist: programmes for a channel batch and coverage. */
    get supportsEpgGuide(): boolean {
        return (
            this.has('getEpgProgramsForChannels') &&
            this.has('getEpgProgramCoverage')
        );
    }

    get supportsEpgProgramSearch(): boolean {
        return this.has('searchEpgPrograms');
    }

    get supportsEpgMapping(): boolean {
        return (
            this.has('getEpgMapping') &&
            this.has('setEpgMapping') &&
            this.has('deleteEpgMapping') &&
            this.has('searchEpgChannels')
        );
    }
}
