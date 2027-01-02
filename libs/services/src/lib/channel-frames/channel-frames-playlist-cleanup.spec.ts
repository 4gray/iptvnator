import { TestBed } from '@angular/core/testing';
import { PLAYLIST_DELETE_CLEANUP } from '../playlist-delete-cleanup.token';
import { ChannelFramesService } from './channel-frames.service';
import { provideChannelFramesPlaylistCleanup } from './channel-frames-playlist-cleanup';

jest.mock('./channel-frames.service', () => ({
    ChannelFramesService: class {},
}));

describe('provideChannelFramesPlaylistCleanup', () => {
    const removePlaylist = jest.fn();

    const cleanup = () => {
        TestBed.configureTestingModule({
            providers: [
                { provide: ChannelFramesService, useValue: { removePlaylist } },
                provideChannelFramesPlaylistCleanup(),
            ],
        });
        const [run] = TestBed.inject(PLAYLIST_DELETE_CLEANUP) as unknown as [
            (id: string) => Promise<void>,
        ];
        return run;
    };

    beforeEach(() => {
        TestBed.resetTestingModule();
        removePlaylist.mockReset();
    });

    it('removes the frames of a deleted source', async () => {
        removePlaylist.mockResolvedValue(undefined);
        await cleanup()('pl-1');
        expect(removePlaylist).toHaveBeenCalledWith('pl-1');
    });

    it('never blocks the delete when the frames cannot be removed', async () => {
        removePlaylist.mockRejectedValue(new Error('blocked'));
        await expect(cleanup()('pl-1')).resolves.toBeUndefined();
    });
});
