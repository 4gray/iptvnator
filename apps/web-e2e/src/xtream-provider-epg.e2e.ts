import { expect, test } from './fixtures';
import { applyUiTheme } from './ui-consistency.fixture';
import {
    addXtreamPortal,
    interceptXtreamRequests,
    MOCK_SERVER,
} from './xtream-series-playback.fixture';

/**
 * Provider EPG in the browser PWA (#1683). Xtream `get_short_epg` (row
 * previews) and `get_simple_data_table` (player panel) reach the portal
 * through the backend `/xtream` proxy. The mock's `epg:epg` scenario pins
 * the guide: "Timezone News" in "EPG Focus" airs "Global Headlines" now.
 */
const EPG_PORTAL = { name: 'EPG Portal', username: 'epg', password: 'epg' };

test.beforeEach(async ({ page, request }) => {
    await request.post(`${MOCK_SERVER}/reset?username=epg&password=epg`);
    await page.goto('/');
    await interceptXtreamRequests(page);
});

for (const viewport of [
    { width: 1440, height: 900 },
    { width: 390, height: 844 },
])
    test(`@xtream @epg PWA opens the guide before any channel plays at ${viewport.width}px`, async ({
        page,
    }) => {
        await page.route('**/live/**', (route) => route.abort());
        await addXtreamPortal(page, EPG_PORTAL);
        await page.getByRole('link', { name: 'Live TV', exact: true }).click();
        // The overview picks grid or list once, when it opens; wait for it so
        // a phone width set too early does not turn it into the list.
        const layout = page.locator('app-live-stream-layout');
        await expect(layout.locator('app-grid-list')).toBeVisible();
        await page.setViewportSize(viewport);

        const shortcut = page.locator('[data-test-id="xtream-epg-guide"]');
        const guide = page.locator('app-epg-guide');
        const strip = page.locator('app-epg-guide-now-playing');
        await expect(layout.locator('app-grid-list')).toBeVisible();
        // On a phone the button may sit in the overflow menu; G covers both.
        if (await shortcut.isVisible()) await shortcut.click();
        else await page.keyboard.press('g');
        await expect(strip).toContainText('Select a channel');
        await expect(layout.locator('app-web-player-view')).toHaveCount(0);
        await strip.getByRole('button', { name: /^Close guide/ }).click();
        await expect(guide).toHaveCount(0);
        await expect(layout.locator('app-grid-list')).toBeVisible();

        await page.keyboard.press('g');
        const row = guide.getByRole('button', {
            name: 'Timezone News',
            exact: true,
        });
        await expect(
            guide.locator('.epg-guide-row__card', {
                hasText: 'Global Headlines',
            })
        ).toBeVisible();
        // The strip keeps its height when the player joins it, so the second
        // click of a double-click still lands on the same row.
        const before = await row.boundingBox();
        await row.click();
        await expect(row).toHaveAttribute('aria-pressed', 'true');
        await expect(strip).toContainText('Timezone News');
        await expect(layout.locator('app-web-player-view')).toBeVisible();
        await expect(strip.locator('.now-playing__progress')).toBeAttached();
        expect((await row.boundingBox())?.y).toBe(before?.y);
    });

test('@xtream @epg PWA opens the multi-channel programme guide in both themes', async ({
    page,
}) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    let refreshed = false;
    let countSwitchReads = false;
    const switchReads: (string | null)[] = [];
    await page.route('**/localhost:3000/xtream**', async (route) => {
        const params = new URL(route.request().url()).searchParams;
        if (
            countSwitchReads &&
            params.get('action') === 'get_simple_data_table'
        )
            switchReads.push(params.get('stream_id'));
        if (
            !refreshed ||
            params.get('action') !== 'get_simple_data_table' ||
            params.get('stream_id') !== '10000'
        ) {
            await route.fallback();
            return;
        }
        const now = Math.floor(Date.now() / 1000);
        await route.fulfill({
            json: {
                payload: {
                    epg_listings: [
                        {
                            id: 'synthetic-refreshed',
                            title: Buffer.from(
                                'Synthetic Refreshed Programme'
                            ).toString('base64'),
                            channel_id: 'synthetic',
                            start_timestamp: String(now - 1200),
                            stop_timestamp: String(now + 3600),
                        },
                    ],
                },
            },
        });
    });
    await page.route('**/live/**', (route) => route.abort());
    await addXtreamPortal(page, EPG_PORTAL);
    await page.getByRole('link', { name: 'Live TV', exact: true }).click();
    await page
        .locator('.context-panel .category-item')
        .filter({ hasText: 'EPG Focus' })
        .click();
    await page
        .locator('app-live-stream-layout [data-test-id="channel-item"]')
        .filter({ hasText: 'Timezone News' })
        .click();

    const guide = page.locator('app-epg-guide');
    const shortcut = page.locator('[data-test-id="xtream-epg-guide"]');
    await shortcut.click();
    await expect(guide).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(
        guide.locator('[data-epg-guide-grid][tabindex="0"]')
    ).toBeFocused();
    for (const dark of [false, true]) {
        await applyUiTheme(page, dark);
        await expect(
            guide.getByRole('grid', { name: 'Programme guide' })
        ).toBeVisible();
        await expect(
            guide.locator('.epg-guide-row__card', {
                hasText: 'Global Headlines',
            })
        ).toBeVisible();
        await expect(
            guide.getByRole('button', { name: 'Night Sports', exact: true })
        ).toBeVisible();
    }
    for (const row of await guide.locator('app-epg-guide-row').all()) {
        await expect(
            row.locator('.epg-guide-row__block, .epg-guide-row__empty').first()
        ).toBeAttached();
    }
    const channelRows = guide.locator('.epg-guide-row__channel');
    countSwitchReads = true;
    for (const index of [1, 0]) {
        await channelRows.nth(index).click();
        await expect(channelRows.nth(index)).toHaveAttribute(
            'aria-pressed',
            'true'
        );
    }
    expect(switchReads).toEqual([]);
    countSwitchReads = false;

    const isRetryChannel = (url: string) =>
        /^\/live\/.+\/10001\.(m3u8|ts)$/.test(new URL(url).pathname);
    const failedPlayback = page.waitForEvent('requestfailed', (request) =>
        isRetryChannel(request.url())
    );
    await channelRows.nth(1).dblclick();
    await failedPlayback;
    await expect(channelRows.nth(1)).toHaveAttribute('aria-pressed', 'true');
    await expect(guide).toBeVisible();
    await expect(page.locator('app-playback-diagnostic-panel')).toBeVisible();
    const retried = page.waitForEvent('requestfailed', (request) =>
        isRetryChannel(request.url())
    );
    await channelRows.nth(1).press('Enter');
    await retried;
    await expect(guide).toBeVisible();
    await channelRows.nth(0).click();

    const search = guide.getByPlaceholder('Search programmes…');
    await search.fill('Global Headlines');
    const results = guide.getByRole('listbox');
    const match = results
        .getByRole('option')
        .filter({ hasText: 'Global Headlines' })
        .first();
    await expect(match).toBeVisible();
    await expect
        .poll(async () =>
            Math.abs(
                ((await results.boundingBox())?.width ?? 0) -
                    ((await match.boundingBox())?.width ?? 0)
            )
        )
        .toBeLessThan(1);
    await search.fill('');
    await search.blur();

    const nowPlayingBody = page.locator(
        'app-epg-guide-now-playing .now-playing__body'
    );
    await expect(nowPlayingBody).toContainText('Global Headlines');
    refreshed = true;
    await page.clock.setFixedTime(new Date(Date.now() + 360_000));
    await guide.getByRole('button', { name: 'Next day' }).click();
    await guide.getByRole('button', { name: 'Now', exact: true }).click();
    await expect(
        guide.locator('.epg-guide-row__card', {
            hasText: 'Synthetic Refreshed Programme',
        })
    ).toBeVisible();
    await expect(nowPlayingBody).toContainText('Synthetic Refreshed Programme');

    await page.setViewportSize({ width: 320, height: 700 });
    await expect
        .poll(async () => (await nowPlayingBody.boundingBox())?.width ?? 0)
        .toBeGreaterThan(80);
    for (const [width, height] of [
        [320, 568],
        [568, 320],
    ]) {
        await page.setViewportSize({ width, height });
        await expect
            .poll(
                async () =>
                    (await guide.locator('.epg-guide__viewport').boundingBox())
                        ?.height ?? 0
            )
            .toBeGreaterThanOrEqual(52);
    }
    await page
        .locator('app-epg-guide-now-playing')
        .getByRole('button', { name: /^Close guide/ })
        .press('Escape');
    await expect(guide).toHaveCount(0);
    await expect(
        page.locator('app-live-stream-layout app-epg-timeline')
    ).toContainText('Synthetic Refreshed Programme');
});

test('@xtream @epg PWA fits a long channel name and programme in the compact dock', async ({
    page,
}) => {
    const title =
        'Synthetic Regional International Documentary Network Test Channel';
    await page.route('**/localhost:3000/xtream**', async (route) => {
        const action = new URL(route.request().url()).searchParams.get(
            'action'
        );
        if (action !== 'get_live_streams') return route.fallback();
        await route.fulfill({
            json: {
                payload: [
                    {
                        name: title,
                        stream_id: 10000,
                        category_id: '100',
                        stream_type: 'live',
                    },
                ],
            },
        });
    });
    await page.route('**/live/**', (route) => route.abort());
    await addXtreamPortal(page, EPG_PORTAL);
    await page.getByRole('link', { name: 'Live TV', exact: true }).click();
    await page
        .locator('app-live-stream-layout')
        .getByText(title, { exact: true })
        .first()
        .click();
    await page.locator('[data-test-id="xtream-epg-guide"]').click();
    await page.setViewportSize({ width: 320, height: 568 });

    const dock = page.locator('app-epg-guide-now-playing');
    await expect(dock.locator('.now-playing__on')).toBeVisible();
    await expect(
        dock.getByRole('button', { name: /^Close guide/ })
    ).toBeInViewport();
    const bounds = await dock.evaluate((element) => {
        const dockBounds = element
            .closest('.video-player')!
            .getBoundingClientRect();
        const channel = element
            .querySelector('.now-playing__eyebrow > span')!
            .getBoundingClientRect();
        const programme = element
            .querySelector('.now-playing__title')!
            .getBoundingClientRect();
        return {
            overhang: Math.max(
                0,
                dockBounds.top - channel.top,
                channel.bottom - dockBounds.bottom
            ),
            channelWidth: channel.width,
            programmeWidth: programme.width,
        };
    });
    expect(bounds.overhang).toBe(0);
    expect(bounds.channelWidth).toBeGreaterThan(0);
    expect(bounds.programmeWidth).toBeGreaterThan(0);
});

test('@xtream @epg PWA keeps CJK narrow titles upright without rotating other scripts differently', async ({
    page,
}) => {
    await page.setViewportSize({ width: 1800, height: 1000 });
    // CI's WenQuanYi Zen Hei has zero vertical advances for Han glyphs.
    // Noto CJK is installed by the web E2E workflow; other hosts use fallback.
    await page.addStyleTag({
        content: `[data-upright] { font-family: 'Noto Sans CJK SC', sans-serif; }`,
    });
    const titles = [
        { title: '测试甲乙', upright: true },
        { title: '測試甲乙', upright: true },
        { title: 'てすと', upright: true },
        { title: 'テスト', upright: true },
        { title: '테스트', upright: true },
        { title: 'Test 12（测试）', upright: true },
        { title: '测试甲乙'.repeat(12), upright: true },
        { title: 'Test programme', upright: false },
        { title: 'Тестовая передача', upright: false },
        { title: 'Δοκιμαστική εκπομπή', upright: false },
        { title: 'برنامج تجريبي', upright: false },
    ];
    const start = Math.floor(Date.now() / 1000) - 15 * 60;
    await page.route('**/localhost:3000/xtream**', async (route) => {
        const action = new URL(route.request().url()).searchParams.get(
            'action'
        );
        if (action !== 'get_simple_data_table') {
            await route.fallback();
            return;
        }
        await route.fulfill({
            json: {
                action,
                payload: {
                    epg_listings: titles.map(({ title }, index) => ({
                        id: String(index + 1),
                        title: Buffer.from(title).toString('base64'),
                        description: '',
                        start_timestamp: String(start + index * 30 * 60),
                        stop_timestamp: String(start + (index + 1) * 30 * 60),
                    })),
                },
            },
        });
    });
    // Keep playback local; this test only needs the guide.
    await page.route('**/live/**', (route) => route.abort());
    await addXtreamPortal(page, EPG_PORTAL);
    await page.getByRole('link', { name: 'Live TV', exact: true }).click();
    await page
        .locator('.context-panel .category-item')
        .filter({ hasText: 'EPG Focus' })
        .click();
    await page
        .locator('app-live-stream-layout [data-test-id="channel-item"]')
        .filter({ hasText: 'Timezone News' })
        .click();

    const timeline = page.locator('app-live-stream-layout app-epg-timeline');
    const ribbon = timeline.locator('.epg-timeline__ribbon');
    // A narrow block shows its title only, so that is its button's whole name.
    const blockTitled = (title: string) =>
        timeline.locator('.epg-timeline__block', {
            has: page.getByRole('button', { name: title, exact: true }),
        });
    const firstLeft = await blockTitled(titles[0].title).evaluate(
        (element) => (element as HTMLElement).offsetLeft
    );
    for (const dark of [false, true]) {
        await applyUiTheme(page, dark);
        for (const [index, { title, upright }] of titles.entries()) {
            // Scroll before looking up the node: the track windows its blocks.
            await ribbon.evaluate(
                (element, left) => {
                    element.scrollLeft = left;
                },
                firstLeft + index * 30 * 1.75 - 40
            );
            const block = blockTitled(title);
            await expect(block).toHaveAttribute('data-tier', 'narrow');
            const label = block.locator('.epg-timeline__block-title');
            await expect(label).toHaveCSS('writing-mode', 'vertical-rl');
            await expect(label).toHaveCSS('text-orientation', 'mixed');
            await expect(label).toHaveCSS(
                'transform',
                upright ? 'none' : 'matrix(-1, 0, 0, -1, 0, 0)'
            );
        }
        await ribbon.evaluate((element, left) => {
            element.scrollLeft = left;
        }, firstLeft - 40);
        for (const { title } of titles.filter((entry) => entry.upright)) {
            const label = blockTitled(title).locator(
                '.epg-timeline__block-title'
            );
            const direction = await label.evaluate((element) => {
                const text = element.firstChild;
                if (!text)
                    throw new Error('Expected a programme title text node');
                const characters = Array.from(
                    (text.textContent ?? '').matchAll(
                        /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu
                    )
                );
                const [first, second] = characters;
                if (!first || !second)
                    throw new Error('Expected two native vertical characters');
                const range = document.createRange();
                range.setStart(text, first.index);
                range.setEnd(text, first.index + first[0].length);
                const firstTop = range.getBoundingClientRect().top;
                range.setStart(text, second.index);
                range.setEnd(text, second.index + second[0].length);
                return range.getBoundingClientRect().top - firstTop;
            });
            expect(
                direction,
                `Vertical character order in ${title}`
            ).toBeGreaterThan(0);
        }
        const longLabel = blockTitled(titles[6].title).locator(
            '.epg-timeline__block-title'
        );
        expect(
            await longLabel.evaluate(
                (element) => element.scrollHeight > element.clientHeight
            )
        ).toBe(true);
        await expect(longLabel).toHaveCSS('text-overflow', 'ellipsis');
        await expect(longLabel).toHaveCSS('overflow', 'hidden');
        await page.screenshot({
            path: test
                .info()
                .outputPath(`epg-title-scripts-${dark ? 'dark' : 'light'}.png`),
        });
    }

    await timeline.locator('.epg-timeline__zoom').click();
    await timeline.locator('.epg-timeline__jump').click();
    const medium = timeline.locator('.epg-timeline__block', {
        has: page.getByText(titles[0].title, { exact: true }),
    });
    await expect(medium).toHaveAttribute('data-tier', 'med');
    await expect(medium.locator('.epg-timeline__block-title')).toHaveCSS(
        'writing-mode',
        'horizontal-tb'
    );
    await expect(medium.locator('.epg-timeline__block-title')).toHaveCSS(
        'transform',
        'none'
    );
});

test('@xtream @epg PWA shows the provider guide in the channel list and beside the player', async ({
    page,
}) => {
    const proxiedActions: string[] = [];
    page.on('request', (request) => {
        const url = new URL(request.url());
        const action = url.searchParams.get('action');
        if (url.pathname.endsWith('/xtream') && action) {
            proxiedActions.push(action);
        }
    });

    await addXtreamPortal(page, EPG_PORTAL);
    await page.getByRole('link', { name: 'Live TV', exact: true }).click();
    await page
        .locator('.context-panel .category-item')
        .filter({ hasText: 'EPG Focus' })
        .click();

    const channel = page
        .locator('app-live-stream-layout [data-test-id="channel-item"]')
        .filter({ hasText: 'Timezone News' });
    await expect(channel.locator('.epg-title')).toHaveText('Global Headlines', {
        timeout: 20_000,
    });
    expect(proxiedActions).toContain('get_short_epg');

    await channel.click();
    await expect(page.locator('app-web-player-view')).toBeVisible({
        timeout: 20_000,
    });
    await expect(
        page
            .locator(
                'app-live-stream-layout app-epg-timeline .epg-timeline__block'
            )
            .filter({ hasText: 'Global Headlines' })
            .first()
    ).toBeVisible({ timeout: 20_000 });
    expect(proxiedActions).toContain('get_simple_data_table');
});

test('@xtream @epg @collections PWA starts favorite playback while the provider guide is pending', async ({
    page,
}) => {
    await addXtreamPortal(page, EPG_PORTAL);
    await page.getByRole('link', { name: 'Live TV', exact: true }).click();
    await page
        .locator('.context-panel .category-item')
        .filter({ hasText: 'EPG Focus' })
        .click();
    const channel = page
        .locator('app-live-stream-layout [data-test-id="channel-item"]')
        .filter({ hasText: 'Timezone News' });
    await expect(channel).toBeVisible();
    await channel.locator('.favorite-button').click();
    await expect(channel.locator('.favorite-button mat-icon')).toHaveText(
        'favorite'
    );
    await page.goto('/workspace/global-favorites');
    const row = page
        .locator('app-global-favorites-list [data-test-id="channel-item"]')
        .filter({ hasText: 'Timezone News' });
    await expect(row).toBeVisible();

    let releaseGuide!: () => void;
    const pendingGuide = new Promise<void>((resolve) => {
        releaseGuide = resolve;
    });
    let guideStarted!: () => void;
    const guideRequest = new Promise<void>((resolve) => {
        guideStarted = resolve;
    });
    await page.route('**/localhost:3000/xtream**', async (route) => {
        const action = new URL(route.request().url()).searchParams.get(
            'action'
        );
        if (
            action === 'get_simple_data_table' ||
            action === 'get_simple_date_table'
        ) {
            guideStarted();
            await pendingGuide;
        }
        await route.fallback();
    });
    try {
        await row.click();
        await guideRequest;
        // The previous implementation waited up to 10 seconds for this request.
        await expect(
            page.locator('app-unified-live-tab app-web-player-view')
        ).toBeVisible({ timeout: 3000 });
        releaseGuide();
        await expect(
            page
                .locator(
                    'app-unified-live-tab app-epg-timeline .epg-timeline__block'
                )
                .filter({ hasText: 'Global Headlines' })
                .first()
        ).toBeVisible();
    } finally {
        releaseGuide();
    }
});
