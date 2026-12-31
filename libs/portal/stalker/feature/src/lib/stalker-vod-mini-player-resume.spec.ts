import { createStalkerInfo } from '@iptvnator/portal/stalker/data-access';
import {
    createStalkerVodItem,
    type ResolvedPortalPlayback,
    type VodDetailsItem,
} from '@iptvnator/shared/interfaces';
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

function movie(id: string, playlistId = 'p1'): VodDetailsItem {
    return createStalkerVodItem(
        { id, cmd: 'cmd-1', info: createStalkerInfo({ name: 'Movie' }) },
        playlistId
    );
}

const playing = {
    streamUrl: 'https://media.test/movie.mp4',
    title: 'Movie',
    startTime: 12,
    contentInfo: {
        playlistId: 'p1',
        contentType: 'vod',
        contentXtreamId: 7,
    },
} satisfies ResolvedPortalPlayback;

function registered() {
    const [ready, start] = resumeFromMiniPlayer.mock.calls.at(-1) as [
        (playing: ResolvedPortalPlayback) => boolean,
        (playing: ResolvedPortalPlayback, positionSeconds: number) => void,
    ];
    return { ready, start };
}

describe('Stalker movie resume from the mini player', () => {
    beforeEach(() => jest.clearAllMocks());

    it('waits for the matching movie and uses the second reached in the mini player', () => {
        let item: VodDetailsItem | null = null;
        const play = jest.fn();
        resumeStalkerVodFromMiniPlayer({ item: () => item, play });
        const { ready, start } = registered();

        expect(ready(playing)).toBe(false);
        item = movie('8');
        expect(ready(playing)).toBe(false);
        item = movie('7', 'p2');
        expect(ready(playing)).toBe(false);
        item = movie('7');
        expect(ready(playing)).toBe(true);
        start(playing, 310);
        expect(play).toHaveBeenCalledWith(item, 310);
    });

    it('does not claim an episode with the same numeric id', () => {
        resumeStalkerVodFromMiniPlayer({
            item: () => movie('7'),
            play: jest.fn(),
        });
        expect(
            registered().ready({
                ...playing,
                contentInfo: { ...playing.contentInfo, contentType: 'episode' },
            })
        ).toBe(false);
    });

    it('matches an opaque movie id and playlist without a numeric position row', () => {
        const item = movie('film-a');
        const catalogIdentity = {
            playlistId: 'p1',
            type: 'vod',
            id: 'film-a',
        } as const;
        const opaque = {
            ...playing,
            contentInfo: { ...playing.contentInfo, contentXtreamId: 0 },
            catalogIdentity,
        };
        const play = jest.fn();
        resumeStalkerVodFromMiniPlayer({ item: () => item, play });
        const { ready, start } = registered();

        expect(
            ready({
                ...opaque,
                catalogIdentity: { ...catalogIdentity, id: 'film-b' },
            })
        ).toBe(false);
        expect(
            ready({
                ...opaque,
                catalogIdentity: { ...catalogIdentity, playlistId: 'p2' },
            })
        ).toBe(false);
        expect(ready(opaque)).toBe(true);
        start(opaque, 44);
        expect(play).toHaveBeenCalledWith(item, 44);
    });

    it('distinguishes a blank movie id from a valid zero id', () => {
        let item = movie('  ');
        const zero = {
            ...playing,
            contentInfo: { ...playing.contentInfo, contentXtreamId: 0 },
        };
        resumeStalkerVodFromMiniPlayer({ item: () => item, play: jest.fn() });
        const { ready } = registered();

        expect(ready(zero)).toBe(false);
        expect(
            ready({
                ...zero,
                catalogIdentity: { playlistId: 'p1', type: 'vod', id: '' },
            })
        ).toBe(false);
        item = movie('0');
        expect(ready(zero)).toBe(true);
    });

    it('uses Continue or Play in a collection according to the mini player position', () => {
        const item = movie('7');
        const host = {
            vodDetailsItem: () => item,
            onVodPlay: jest.fn(),
            onVodResume: jest.fn(),
        };
        resumeStalkerCollectionVodFromMiniPlayer(host);
        const { ready, start } = registered();
        expect(ready(playing)).toBe(true);

        start(playing, 95);
        expect(host.onVodResume).toHaveBeenCalledWith({
            item,
            positionSeconds: 95,
        });
        expect(host.onVodPlay).not.toHaveBeenCalled();

        start(playing, 0);
        expect(host.onVodPlay).toHaveBeenCalledWith(item);
        expect(host.onVodResume).toHaveBeenCalledTimes(1);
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
