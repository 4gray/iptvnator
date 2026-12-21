import type { VodDetailsItem } from '@iptvnator/shared/interfaces';
import {
    reopenStalkerItemFromMiniPlayer,
    resumeStalkerCollectionVodFromMiniPlayer,
    resumeStalkerVodFromMiniPlayer,
} from './stalker-vod-mini-player-resume';

const resumeFromMiniPlayer = jest.fn();
const returnStateForMiniPlayer = jest.fn();
jest.mock('@iptvnator/ui/playback/mini-player', () => ({
    resumeFromMiniPlayer: (...args: unknown[]) => resumeFromMiniPlayer(...args),
    returnStateForMiniPlayer: (...args: unknown[]) =>
        returnStateForMiniPlayer(...args),
}));

const movie = { type: 'stalker', cmd: 'cmd-1' } as unknown as VodDetailsItem;

function registered(): { ready: () => boolean; start: () => void } {
    const [ready, start] = resumeFromMiniPlayer.mock.calls.at(-1) as [
        () => boolean,
        () => void,
    ];
    return { ready, start };
}

describe('Stalker movie resume from the mini player', () => {
    beforeEach(() => jest.clearAllMocks());

    it('waits for the movie and its stored position, then plays from it', () => {
        let item: VodDetailsItem | null = null;
        let loaded = false;
        const play = jest.fn();
        resumeStalkerVodFromMiniPlayer({
            item: () => item,
            positionLoaded: () => loaded,
            positionSeconds: () => 310,
            play,
        });
        const { ready, start } = registered();

        expect(ready()).toBe(false);
        start();
        expect(play).not.toHaveBeenCalled();

        item = movie;
        expect(ready()).toBe(false);
        loaded = true;
        expect(ready()).toBe(true);
        start();
        expect(play).toHaveBeenCalledWith(movie, 310);
    });

    it('plays from the start when nothing is stored', () => {
        const play = jest.fn();
        resumeStalkerVodFromMiniPlayer({
            item: () => movie,
            positionLoaded: () => true,
            positionSeconds: () => null,
            play,
        });
        registered().start();
        expect(play).toHaveBeenCalledWith(movie, undefined);
    });

    it('uses the collection detail own Continue or Play', () => {
        let position: number | null = 95;
        const host = {
            vodDetailsItem: () => movie,
            selectedVodPlaybackPosition: () => position,
            playback: { positionLoaded: () => true },
            onVodPlay: jest.fn(),
            onVodResume: jest.fn(),
        };
        resumeStalkerCollectionVodFromMiniPlayer(host);
        const { ready, start } = registered();
        expect(ready()).toBe(true);

        start();
        expect(host.onVodResume).toHaveBeenCalledWith({
            item: movie,
            positionSeconds: 95,
        });

        position = null;
        start();
        expect(host.onVodPlay).toHaveBeenCalledWith(movie);
    });

    it('offers the open item as the state the catalog reopens it from', () => {
        let selected: object | null = null;
        reopenStalkerItemFromMiniPlayer(() => selected);
        const [state] = returnStateForMiniPlayer.mock.calls[0] as [
            () => Record<string, unknown> | null,
        ];

        expect(state()).toBeNull();
        selected = { id: '7' };
        expect(state()).toEqual({ openStalkerItem: { id: '7' } });
    });
});
