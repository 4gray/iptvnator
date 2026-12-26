import type { PlaylistMeta } from '@iptvnator/shared/interfaces';
import { openPlaylistInfoDialog } from './playlist-info-dialog';

describe('openPlaylistInfoDialog', () => {
    const playlist = { _id: 'pl-1', title: 'One' } as PlaylistMeta;

    it('opens one editor for clicks made while the dialog loads', async () => {
        const dialog = { open: jest.fn() };

        await Promise.all([
            openPlaylistInfoDialog(dialog, playlist),
            openPlaylistInfoDialog(dialog, playlist),
        ]);

        expect(dialog.open).toHaveBeenCalledTimes(1);
        expect(dialog.open.mock.calls[0][1]).toEqual(
            expect.objectContaining({ data: playlist })
        );
    });

    it('opens again once the previous load has finished', async () => {
        const dialog = { open: jest.fn() };

        await openPlaylistInfoDialog(dialog, playlist);
        await openPlaylistInfoDialog(dialog, playlist);

        expect(dialog.open).toHaveBeenCalledTimes(2);
    });
});
