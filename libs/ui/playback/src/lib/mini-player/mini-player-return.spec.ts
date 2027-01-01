import type { ResolvedPortalPlayback } from '@iptvnator/shared/interfaces';
import { miniPlayerReturnTarget, pagePath } from './mini-player-return';

function playback(
    patch: Partial<ResolvedPortalPlayback> = {}
): ResolvedPortalPlayback {
    return {
        streamUrl: 'http://provider.test/live/1.m3u8',
        title: 'News 24',
        ...patch,
    } as ResolvedPortalPlayback;
}

describe('miniPlayerReturnTarget', () => {
    it('compares pages without query, fragment or trailing slash', () => {
        expect(pagePath('/workspace/dashboard/?q=1#top')).toBe(
            '/workspace/dashboard'
        );
    });

    it('opens an Xtream channel through the live auto-open state', () => {
        const target = miniPlayerReturnTarget({
            playback: playback({
                catalogIdentity: { id: 42 },
            } as Partial<ResolvedPortalPlayback>),
            isLive: true,
            returnUrl: '/workspace/xtreams/p1/live/7',
            returnState: null,
        });

        expect(target.url).toMatch(/^\/workspace\/xtreams\/p1\/live/);
        expect(target.state).toEqual(
            expect.objectContaining({ openXtreamLiveItemId: 42 })
        );
        expect(target.resume).toBe(false);
    });

    it('opens a Stalker channel through its auto-open state', () => {
        const target = miniPlayerReturnTarget({
            playback: playback({
                catalogIdentity: { id: '9' },
            } as Partial<ResolvedPortalPlayback>),
            isLive: true,
            returnUrl: '/workspace/stalker/p2/itv',
            returnState: null,
        });

        expect(target.url).toMatch(/^\/workspace\/stalker\/p2\/itv/);
        expect(target.state).toEqual(
            expect.objectContaining({ openStalkerLiveItemId: '9' })
        );
    });

    it.each([true, false])(
        'returns to the exact M3U row by id (live: %s)',
        (isLive) => {
            const target = miniPlayerReturnTarget({
                playback: playback({
                    catalogIdentity: {
                        playlistId: 'p3',
                        type: 'live',
                        id: 'row-2',
                    },
                }),
                isLive,
                returnUrl: '/workspace/playlists/p3/groups',
                returnState: null,
            });
            expect(target).toEqual({
                url: '/workspace/playlists/p3/all',
                state: { openM3uChannelId: 'row-2' },
                resume: false,
            });
        }
    );

    it('sends only the channel id of an M3U archive to the router', () => {
        const target = miniPlayerReturnTarget({
            playback: playback({
                streamUrl: 'https://media.example.test/replay.ts',
            }),
            isLive: false,
            returnUrl: '/workspace/playlists/p3/all',
            returnState: { openM3uChannelId: 'row-3', archive: {} },
        });
        expect(target.state).toEqual({ openM3uChannelId: 'row-3' });
    });

    it('falls back to the URL of an M3U entry without an id', () => {
        const target = miniPlayerReturnTarget({
            playback: playback({ streamUrl: 'http://files.test/film.mp4' }),
            isLive: false,
            returnUrl: '/workspace/playlists/p3/groups?x=1',
            returnState: null,
        });

        expect(target).toEqual({
            url: '/workspace/playlists/p3/all',
            state: { openM3uChannelUrl: 'http://files.test/film.mp4' },
            resume: false,
        });
    });

    it('sends a portal title back to its page with that page state', () => {
        const target = miniPlayerReturnTarget({
            playback: playback(),
            isLive: false,
            returnUrl: '/workspace/xtreams/p1/vod/3/55',
            returnState: { navigationId: 12, from: 'search' },
        });

        expect(target).toEqual({
            url: '/workspace/xtreams/p1/vod/3/55',
            state: { from: 'search' },
            resume: true,
        });
    });

    it('falls back to the left page for a channel it cannot address', () => {
        const target = miniPlayerReturnTarget({
            playback: playback(),
            isLive: true,
            returnUrl: '/workspace/global-favorites',
            returnState: { navigationId: 3 },
        });

        expect(target).toEqual({
            url: '/workspace/global-favorites',
            state: undefined,
            resume: false,
        });
    });
});
