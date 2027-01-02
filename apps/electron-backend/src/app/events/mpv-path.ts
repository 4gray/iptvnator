import { MPV_PLAYER_PATH, store } from '../services/store.service';
import {
    getDefaultMpvPath,
    normalizeCustomPlayerPath,
    type PlayerPathOptions,
} from './external-player-launch-context';

/** The configured MPV player path, else the platform default. */
export function getMpvPath(options: PlayerPathOptions = {}): string {
    return (
        normalizeCustomPlayerPath(store.get(MPV_PLAYER_PATH)) ??
        getDefaultMpvPath(options)
    );
}
