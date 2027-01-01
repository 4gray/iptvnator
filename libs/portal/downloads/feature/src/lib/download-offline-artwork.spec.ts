import {
    EMPTY_OFFLINE_ARTWORK,
    offlineArtworkLookup,
    offlineArtworkUrl,
} from './download-offline-artwork';

const remote = 'https://images.example.test/poster.jpg';
const local = `iptvnator-artwork://image/${'e'.repeat(64)}`;

describe('offline artwork lookup', () => {
    it('merges cached artwork across rows', () => {
        const lookup = offlineArtworkLookup([
            {},
            { offlineArtwork: { [remote]: local } },
        ]);
        expect(offlineArtworkUrl(` ${remote} `, lookup)).toBe(local);
    });

    it('keeps the remote URL when nothing is cached', () => {
        expect(offlineArtworkUrl(remote, EMPTY_OFFLINE_ARTWORK)).toBe(remote);
        expect(offlineArtworkUrl('  ', EMPTY_OFFLINE_ARTWORK)).toBeUndefined();
        expect(offlineArtworkUrl(null, EMPTY_OFFLINE_ARTWORK)).toBeUndefined();
    });

    it('ignores anything that is not an app artwork URL', () => {
        const lookup = offlineArtworkLookup([
            {
                offlineArtwork: {
                    [remote]: 'file:///etc/passwd',
                    other: 'iptvnator-artwork://image/../../secret',
                },
            },
        ]);
        expect(lookup.size).toBe(0);
    });
});
