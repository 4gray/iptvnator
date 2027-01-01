import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import {
    interceptXtreamRequests,
    MOCK_SERVER,
    playFirstSeriesEpisode,
    routeEpisodeClip,
    selectWebPlayer,
} from './xtream-series-playback.fixture';

/**
 * "Skip intro" from an online lookup (TheIntroDB) on a web engine: the
 * player asks before anything is sent, and after the viewer allows it the
 * button appears from the looked-up times. The service is stubbed; no
 * request leaves the test machine.
 *
 * Tag: @xtream
 */

const SERIES_TMDB_ID = 9001;
const INTRO_END_SECONDS = 12;

/** The mock's series carry no TMDB id and .mkv episodes; give them both. */
async function rewriteSeriesInfo(page: Page): Promise<void> {
    await page.route('**/localhost:3000/xtream**', async (route) => {
        const original = new URL(route.request().url());
        if (original.searchParams.get('action') !== 'get_series_info') {
            await route.fallback();
            return;
        }
        const mockUrl = new URL(`${MOCK_SERVER}/xtream`);
        original.searchParams.forEach((value, key) => {
            if (key !== 'targetId') {
                mockUrl.searchParams.set(key, value);
            }
        });
        const response = await route.fetch({ url: mockUrl.toString() });
        const body = (await response.json()) as {
            payload: {
                info?: Record<string, unknown>;
                episodes?: Record<
                    string,
                    Array<{ container_extension: string }>
                >;
            };
        };
        body.payload.info = {
            ...body.payload.info,
            tmdb_id: SERIES_TMDB_ID,
        };
        for (const episodes of Object.values(body.payload.episodes ?? {})) {
            for (const episode of episodes) {
                episode.container_extension = 'mp4';
            }
        }
        await route.fulfill({ response, json: body });
    });
}

test.beforeEach(async ({ page, request }) => {
    await request.post(`${MOCK_SERVER}/reset?username=user1&password=pass1`);
    await page.goto('/');
    await interceptXtreamRequests(page);
});

test.describe('@xtream skip intro from an online lookup', () => {
    test.skip(
        ({ browserName }) => browserName !== 'chromium',
        'The fixture clip is VP8, played by Chromium'
    );

    test('asks first, then offers the button from the looked-up times', async ({
        page,
        request,
    }) => {
        const lookups: URL[] = [];
        await page.route('https://api.theintrodb.org/**', async (route) => {
            lookups.push(new URL(route.request().url()));
            await route.fulfill({
                status: 200,
                headers: { 'access-control-allow-origin': '*' },
                json: {
                    tvdb_id: 1,
                    type: 'tv',
                    season: 1,
                    episode: 1,
                    intro: [
                        { start_ms: null, end_ms: INTRO_END_SECONDS * 1000 },
                    ],
                },
            });
        });
        await routeEpisodeClip(page);
        await rewriteSeriesInfo(page);
        await selectWebPlayer(page, 'HTML5 video player');
        const { video } = await playFirstSeriesEpisode(page, request);

        const consent = page.locator(
            '[data-test-id="player-controls-skip-consent"]'
        );
        await expect(consent).toBeVisible({ timeout: 15_000 });
        await expect(consent).toContainText('TheIntroDB');
        expect(lookups).toHaveLength(0);

        await page
            .locator('[data-test-id="player-controls-skip-consent-allow"]')
            .click();

        const skip = page.locator(
            '[data-test-id="player-controls-skip-segment"]'
        );
        await expect(skip).toBeVisible();
        await expect(consent).toBeHidden();
        expect(lookups).toHaveLength(1);
        expect(Object.fromEntries(lookups[0].searchParams)).toMatchObject({
            tmdb_id: String(SERIES_TMDB_ID),
            season: '1',
            episode: '1',
        });

        await skip.click();
        await expect
            .poll(() =>
                video.evaluate((el) => (el as HTMLVideoElement).currentTime)
            )
            .toBeGreaterThanOrEqual(INTRO_END_SECONDS);
        await expect(
            page.locator('[data-test-id="player-controls-skip-undo"]')
        ).toBeVisible();

        // The answer is saved: Settings shows the lookup as on.
        await page.goto('/workspace/settings/playback');
        await expect(
            page.locator(
                '[data-test-id="player-skip-intro-online-toggle"] [role="switch"]'
            )
        ).toHaveAttribute('aria-checked', 'true');
    });
});
