import { expect, test } from './fixtures';
import {
    interceptXtreamRequests,
    MOCK_SERVER,
    playFirstSeriesEpisode,
    rewriteSeriesEpisodesToMp4,
    routeEpisodeClip,
    selectWebPlayer,
} from './xtream-series-playback.fixture';

/**
 * The shared controls publish the playing episode to the system's media
 * session (media keys, the "now playing" card) and answer its actions.
 * Real hardware keys cannot be pressed from a test, so the page is asked
 * what it published and the registered handlers are observed through
 * `setActionHandler`.
 *
 * Tag: @xtream
 */

test.beforeEach(async ({ page, request }) => {
    await request.post(`${MOCK_SERVER}/reset?username=user1&password=pass1`);
    await page.addInitScript(() => {
        const handlers: Record<string, unknown> = {};
        (window as unknown as { __mediaHandlers: unknown }).__mediaHandlers =
            handlers;
        const original = navigator.mediaSession.setActionHandler.bind(
            navigator.mediaSession
        );
        navigator.mediaSession.setActionHandler = (action, handler) => {
            handlers[action] = handler;
            original(action, handler);
        };
    });
    await page.goto('/');
    await interceptXtreamRequests(page);
});

test.describe('@xtream media session', () => {
    test.skip(
        ({ browserName }) => browserName !== 'chromium',
        'The fixture clip and the episode flow target Chromium'
    );

    test('publishes the episode and pauses on the pause action', async ({
        page,
        request,
    }) => {
        await routeEpisodeClip(page);
        await rewriteSeriesEpisodesToMp4(page);
        await selectWebPlayer(page, 'HTML5 video player');
        const { video } = await playFirstSeriesEpisode(page, request);

        await expect
            .poll(() =>
                page.evaluate(() => ({
                    title: navigator.mediaSession.metadata?.title ?? '',
                    state: navigator.mediaSession.playbackState,
                }))
            )
            .toMatchObject({ state: 'playing' });
        const published = await page.evaluate(() => ({
            title: navigator.mediaSession.metadata?.title ?? '',
            artist: navigator.mediaSession.metadata?.artist ?? '',
            actions: Object.entries(
                (
                    window as unknown as {
                        __mediaHandlers: Record<string, unknown>;
                    }
                ).__mediaHandlers
            )
                .filter(([, handler]) => typeof handler === 'function')
                .map(([action]) => action)
                .sort(),
        }));
        expect(published.title.length).toBeGreaterThan(0);
        expect(published.artist).toMatch(/S\d+\s*E\d+/i);
        expect(published.actions).toEqual(
            expect.arrayContaining([
                'nexttrack',
                'pause',
                'play',
                'seekbackward',
                'seekforward',
                'seekto',
            ])
        );

        await page.evaluate(() => {
            const handlers = (
                window as unknown as {
                    __mediaHandlers: Record<
                        string,
                        (details: { action: string }) => void
                    >;
                }
            ).__mediaHandlers;
            handlers['pause']({ action: 'pause' });
        });

        await expect
            .poll(() => video.evaluate((el: HTMLVideoElement) => el.paused))
            .toBe(true);
        await expect
            .poll(() =>
                page.evaluate(() => navigator.mediaSession.playbackState)
            )
            .toBe('paused');
    });
});
