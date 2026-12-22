import {
    recordProgress,
    type Progress,
    type UserData,
} from '@iptvnator/tv/util';
import type { NativePlayer } from './player';
import type { PlayerSaveScope } from './player-save-scope';
import type { UserDataRepository } from './user-data-repository';

/**
 * First-stage runtime wiring, intentionally not a picker. The feature layer
 * supplies its route, browse, retry and selection retirement as one callback
 * before a verified choice commits. Playback always stops first, capturing its
 * last checkpoint under the old owner.
 */
export class ProfileRuntime {
    constructor(
        private repository: UserDataRepository,
        private player: Pick<NativePlayer, 'stop' | 'clearDiagnostic'>,
        private retireView: () => void
    ) {}

    /** Use this for callbacks/timers created by the current profile view. */
    capture() {
        const owner = this.repository.owner;
        const owns = () => this.repository.owns(owner);
        const update = (change: (data: UserData) => UserData) =>
            this.repository.update(change, owner);
        const playback: PlayerSaveScope = {
            owns,
            save: (progress: Progress) =>
                update((data) =>
                    data.sources.some(
                        (source) => source.id === progress.item.sourceId
                    )
                        ? recordProgress(data, progress)
                        : data
                ),
        };
        return { owns, update, playback };
    }

    private retire = () => {
        this.player.stop();
        this.player.clearDiagnostic();
        this.retireView();
    };

    activate(id: string, pin: string, signal: AbortSignal) {
        return this.repository.activateProfile(id, pin, signal, this.retire);
    }
    returnToDefault() {
        return this.repository.returnToDefault(this.retire);
    }
}
