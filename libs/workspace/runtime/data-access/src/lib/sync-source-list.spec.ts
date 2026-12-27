import { of } from 'rxjs';
import type { Playlist } from '@iptvnator/shared/interfaces';
import {
    readPolledSources,
    SYNC_SOURCE_LIST_KILL_SWITCH_KEY,
} from './sync-source-list';

const rows = [
    { _id: 'xtream', title: 'Portal', serverUrl: 'https://portal.test' },
    { _id: 'stalker', title: '', portalUrl: 'https://portal.test/c' },
    { _id: 'mac', title: 'Box', macAddress: '00:1A:79:00:00:01' },
    { _id: 'file', title: '', filename: 'list.m3u' },
] as Playlist[];
const stored = [
    { id: 'xtream', title: 'Portal', portal: true },
    { id: 'stalker', title: 'stalker', portal: true },
    { id: 'mac', title: 'Box', portal: true },
    { id: 'file', title: 'list.m3u', portal: false },
];
const listed = [{ id: 'listed', title: 'Listed', portal: true }];

describe('sources of a sync poll', () => {
    const getAllPlaylists = jest.fn(() => of(rows));
    const read = (inventory: typeof listed | null) =>
        readPolledSources({ inventory }, { getAllPlaylists });
    beforeEach(() => getAllPlaylists.mockClear());
    afterEach(() => {
        jest.restoreAllMocks();
        localStorage.clear();
    });

    it('answers from the inventory without reading stored playlists', async () => {
        await expect(read(listed)).resolves.toEqual(listed);
        await expect(read([])).resolves.toEqual([]);
        expect(getAllPlaylists).not.toHaveBeenCalled();
    });

    it('reads the stored playlists while there is no usable inventory', async () => {
        await expect(read(null)).resolves.toEqual(stored);
    });

    it('reads the stored playlists on every poll with the kill switch', async () => {
        localStorage.setItem(SYNC_SOURCE_LIST_KILL_SWITCH_KEY, 'off');
        await expect(read(listed)).resolves.toEqual(stored);
    });

    it('answers from the inventory when browser storage is denied', async () => {
        jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
            throw new Error('Synthetic denied storage');
        });
        await expect(read(listed)).resolves.toEqual(listed);
    });
});
