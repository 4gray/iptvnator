import { Playlist } from '@iptvnator/shared/interfaces';
import { PlaylistActions } from '../actions';
import { playlistReducer } from '../reducers';
import { initialState } from '../state';

describe('updateDate of a published playlist refresh', () => {
    const now = 2_000;
    const playlist = {
        _id: 'playlist',
        title: 'Playlist',
        updateDate: 1_000,
        playlist: { items: [] },
    } as unknown as Playlist;

    const dateAfter = (
        action: Parameters<typeof playlistReducer>[1]
    ): number | undefined => {
        const loaded = playlistReducer(
            initialState,
            PlaylistActions.loadPlaylistsSuccess({
                playlists: [{ ...playlist, updateDate: 1 }],
            })
        );
        return playlistReducer(loaded, action).playlists.entities['playlist']
            ?.updateDate;
    };

    beforeEach(() => jest.spyOn(Date, 'now').mockReturnValue(now));
    afterEach(() => jest.restoreAllMocks());

    it('is the stored date once the refresh is saved', () => {
        const payload = { playlist, playlistId: 'playlist' };
        expect(
            dateAfter(
                PlaylistActions.updatePlaylist({ ...payload, persist: false })
            )
        ).toBe(1_000);
        expect(
            dateAfter(
                PlaylistActions.hydrateSharedPlaylist({
                    ...payload,
                    catalogOnly: true,
                })
            )
        ).toBe(1_000);
    });

    it('differs from the stored date while the refresh is unsaved', () => {
        const payload = { playlist, playlistId: 'playlist' };
        expect(dateAfter(PlaylistActions.updatePlaylist(payload))).toBe(now);
        expect(dateAfter(PlaylistActions.hydrateSharedPlaylist(payload))).toBe(
            now
        );
    });
});
