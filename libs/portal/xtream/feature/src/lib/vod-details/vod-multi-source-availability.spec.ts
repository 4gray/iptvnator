import { TestBed } from '@angular/core/testing';
import {
    ALT_THREE,
    ALT_TWO,
    CURRENT_A_ID,
    setupVodMultiSourceHost,
} from './vod-multi-source-host.fixtures';

describe('VodMultiSourceHostService: playlists that do not answer', () => {
    const harness = setupVodMultiSourceHost();
    beforeEach(() => void harness.reset());

    const listed = () => harness.service.sources().map((source) => source.id);

    it('lists the copy in use, then playlists by how they answer', async () => {
        harness.playlistStatuses.set({
            'playlist-1': { reachability: 'ok' },
            'playlist-2': { reachability: 'bad', reason: 'timeout' },
            'playlist-3': { reachability: 'unknown' },
        });
        await harness.loadMovie([ALT_TWO, ALT_THREE]);
        expect(listed()).toEqual([CURRENT_A_ID, ALT_THREE.id, ALT_TWO.id]);
        expect(harness.service.alternatives().map(({ id }) => id)).toEqual([
            ALT_THREE.id,
            ALT_TWO.id,
        ]);

        harness.playlistStatuses.set({
            'playlist-2': { reachability: 'ok' },
            'playlist-3': { reachability: 'unknown' },
        });
        expect(listed()).toEqual([CURRENT_A_ID, ALT_TWO.id, ALT_THREE.id]);
    });

    it('checks the playlists it compares, and none for a single one', async () => {
        harness.playlistStatuses.set({
            'playlist-1': { reachability: 'unknown' },
            'playlist-2': { reachability: 'unknown' },
            unrelated: { reachability: 'unknown' },
        });
        await harness.loadMovie([]);
        TestBed.tick();
        expect(harness.status.ensureChecked).not.toHaveBeenCalled();

        await harness.loadMovie([ALT_TWO]);
        TestBed.tick();
        TestBed.tick();
        expect(
            harness.status.ensureChecked.mock.calls.map(([{ _id }]) => _id)
        ).toEqual(['playlist-1', 'playlist-2']);
    });
});
