import { signal } from '@angular/core';
import type { VodSourceDescriptor } from '@iptvnator/shared/interfaces';
import { createVodSourceAlternatives } from './vod-multi-source-alternatives';

function source(
    id: string,
    playlistId: string,
    isActive = false
): VodSourceDescriptor {
    return {
        id,
        playlistId,
        playlistName: playlistId,
        portalType: 'xtream',
        contentId: 1,
        rawTitle: 'Example',
        matchConfidence: 'exact',
        year: null,
        isActive,
        isPinned: false,
        isTried: false,
        probe: { status: 'idle' },
    } as VodSourceDescriptor;
}

describe('createVodSourceAlternatives', () => {
    it('lists versions of the playlist in use after the other playlists', () => {
        const alternatives = createVodSourceAlternatives(
            signal([
                source('hd', 'playlist-1', true),
                source('4k', 'playlist-1'),
                source('b', 'playlist-2'),
            ])
        );

        expect(alternatives().map(({ id }) => id)).toEqual(['b', '4k']);
    });

    it('has nothing to offer for a single source', () => {
        const alternatives = createVodSourceAlternatives(
            signal([source('a', 'playlist-1', true)])
        );

        expect(alternatives()).toEqual([]);
    });
});
