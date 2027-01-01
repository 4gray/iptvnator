import { Channel } from '@iptvnator/shared/interfaces';
import { initialPlaylistMetaState, PlaylistMetaState } from './playlists.state';

import { EpgProgram } from '@iptvnator/shared/interfaces';

export interface PlaylistState {
    /** Source IDs verified by hydration or inventory after a profile reset; undefined keeps ordinary Default startup ready. */
    favoritesReady?: string[];
    active: Channel | undefined;
    activePlaybackUrl: string | null;
    activeEpgProgram: EpgProgram | undefined;
    currentEpgProgram: EpgProgram | undefined;
    epgAvailable: boolean;
    channelsLoading: boolean;
    channels: Channel[]; // TODO: use entity store
    playlists: PlaylistMetaState;
}

export const initialState: PlaylistState = {
    active: undefined,
    activePlaybackUrl: null,
    activeEpgProgram: undefined,
    currentEpgProgram: undefined,
    epgAvailable: false,
    channelsLoading: false,
    channels: [],
    playlists: initialPlaylistMetaState,
};
