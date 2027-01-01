import { devices, type Locator, type Page } from '@playwright/test';
import { expect, test } from './pwa-mock.fixture';
import {
    addXtreamPortal,
    interceptPwaProviderRequests,
} from './sources-pwa.helpers';

/**
 * Mobile Layout Smoke Tests
 *
 * PR #1326 made the workspace usable on phone-sized screens (issue #1100);
 * the follow-up drawer PR turned the phone context panel into an off-canvas
 * drawer. These tests pin the invariants that regressed before:
 *
 *   1. No horizontal overflow — document.documentElement.scrollWidth stays
 *      within the viewport on dashboard, Xtream VOD/live, and settings.
 *   2. The workspace rail links render inside the 52px top bar instead of
 *      stacking downwards over the header.
 *   3. On a portal route the context panel is an off-canvas drawer: hidden
 *      by default so the content keeps the full viewport width, opened from
 *      the header toggle (winning over the persisted desktop inline width),
 *      and closed again by picking a category or tapping the backdrop.
 *   4. Settings keeps its drawer toggle beside the header Back (the drawer
 *      holds the sections), and the section list scrolls inside the drawer.
 *      On a portal list, the header's history Back yields to the toggle.
 *   5. On a 640x360 landscape phone the live route keeps the channel
 *      sidebar at least 72px tall and the player container inside the
 *      viewport. On a portrait phone the player sits above the channel
 *      list at exactly 16:9, and the guide panel starts as its one-line
 *      strip.
 *   6. The phone dashboard hero: the slide covers the lower part of the
 *      art, the art fades on under it into the first rail, the banner keeps
 *      one height across slides, and the slide's action stays reachable on
 *      portrait iPhones, a short landscape phone and an installed PWA.
 *
 * Conventions: docs/architecture/iptvnator-ui-guidelines.md, "Phone Layout"
 * (640px breakpoint, resizable rails stack full-width via `!important`).
 *
 * Tag: @mobile — run only this spec with:
 *   pnpm nx run web-e2e:e2e-ci--src/mobile-layout.e2e.ts
 */

const PHONE = { width: 375, height: 812 };
const PORTRAIT_PHONE = { width: 390, height: 844 };
const LANDSCAPE_PHONE = { width: 640, height: 360 };
const HERO_VIEWPORTS = [
    { width: 390, height: 844 },
    { width: 430, height: 932 },
    LANDSCAPE_PHONE,
];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function expectNoHorizontalOverflow(
    page: Page,
    viewportWidth: number
): Promise<void> {
    await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
        .toBeLessThanOrEqual(viewportWidth);
}

async function boxOf(
    locator: Locator
): Promise<{ x: number; y: number; width: number; height: number }> {
    const box = await locator.boundingBox();
    expect(box, 'expected element to have a bounding box').not.toBeNull();
    return box as NonNullable<typeof box>;
}

/**
 * Before #1326 the nested `.rail-links` list kept `flex-direction: column`
 * inside the horizontal phone bar, so links 2..n were laid out below the
 * 52px row and overlapped the header. Horizontal overflow inside the bar
 * is fine — the bar scrolls sideways by design — so only y is asserted.
 */
async function expectRailLinksInsideTopBar(page: Page): Promise<void> {
    const rail = page.locator('.app-rail');
    await expect(rail).toBeVisible();

    const railBox = await boxOf(rail);
    // The shell grid gives the rail row 52px on phones.
    expect(railBox.height).toBeLessThanOrEqual(60);

    await expect(page.locator('.rail-links').first()).toHaveCSS(
        'flex-direction',
        'row'
    );

    const links = page.locator('.app-rail a:visible');
    const count = await links.count();
    expect(count).toBeGreaterThan(0);

    for (let i = 0; i < count; i++) {
        const linkBox = await boxOf(links.nth(i));
        expect(linkBox.y).toBeGreaterThanOrEqual(railBox.y - 1);
        expect(linkBox.y + linkBox.height).toBeLessThanOrEqual(
            railBox.y + railBox.height + 1
        );
    }
}

/**
 * The phone hero's geometry, relative to the hero box: the slides start 60%
 * down an art area as tall as the hero is wide (at most 52% of the
 * viewport), the art spans the whole hero, and the first rail's heading
 * starts inside the hero's bottom fade.
 */
async function phoneHeroGeometry(page: Page) {
    return page.evaluate(async () => {
        const hero = document.querySelector('[data-test-id="dashboard-hero"]');
        // The slide rises 12px into place (fadeInUp): measure once the
        // running entry animations settle, not mid-entry. The paused
        // rotation progress never finishes, so only running ones count.
        const settled = Promise.all(
            (hero?.getAnimations({ subtree: true }) ?? [])
                .filter(
                    (animation) =>
                        animation.playState === 'running' &&
                        animation.effect?.getComputedTiming().endTime !==
                            Infinity
                )
                .map((animation) => animation.finished.catch(() => null))
        );
        await Promise.race([
            settled,
            new Promise((resolve) => setTimeout(resolve, 2_000)),
        ]);
        const stage = hero?.querySelector('.hero__stage');
        // Every slide shares one grid cell, aligned to its bottom: the
        // tallest one starts where the overlap begins.
        const slides = [...(hero?.querySelectorAll('.hero__content') ?? [])];
        const rail = document.querySelector('lib-dashboard-rail h2');
        if (!hero || !stage || !slides.length || !rail) return null;
        const box = hero.getBoundingClientRect();
        const art = Math.min(box.width, innerHeight * 0.52);
        return {
            slideOffset: Math.abs(
                Math.min(
                    ...slides.map((slide) => slide.getBoundingClientRect().top)
                ) -
                    box.top -
                    art * 0.6
            ),
            stageGap: Math.max(
                Math.abs(stage.getBoundingClientRect().top - box.top),
                Math.abs(stage.getBoundingClientRect().bottom - box.bottom)
            ),
            railInFade: rail.getBoundingClientRect().top - box.bottom,
            heroHeight: box.height,
        };
    });
}

async function favoriteFirstMovies(page: Page, count: number): Promise<void> {
    const catalog = page.url();
    for (let index = 0; index < count; index++) {
        await page.goto(catalog);
        await page.locator('app-grid-list mat-card').nth(index).click();
        await page
            .getByRole('button', { name: 'Add to favorites', exact: true })
            .click();
        await expect(
            page.getByRole('button', {
                name: 'Remove from favorites',
                exact: true,
            })
        ).toBeVisible();
    }
}

// ---------------------------------------------------------------------------
// Portrait phone — no imported sources needed, app boots at phone size
// ---------------------------------------------------------------------------

test.describe('portrait phone 375x812', () => {
    test.use({ viewport: PHONE });

    test('@mobile dashboard fits the viewport and keeps rail links in the top bar', async ({
        page,
    }) => {
        await page.goto('/workspace/dashboard');
        await expect(page.locator('.app-rail')).toBeVisible();

        await expectNoHorizontalOverflow(page, PHONE.width);
        await expectRailLinksInsideTopBar(page);
    });

    test('@mobile settings keeps the drawer toggle beside the header Back and the section list inside the drawer', async ({
        page,
    }) => {
        await page.goto('/workspace/settings');

        // Back is the header's leading button. The drawer holds the section
        // list, so its toggle stays beside Back instead of giving way.
        const back = page.locator('[data-test-id="workspace-header-back"]');
        const toggle = page.locator('[data-test-id="context-drawer-toggle"]');
        await expect(back).toBeVisible();
        await expect(toggle).toBeVisible();
        expect((await boxOf(back)).x).toBeLessThan((await boxOf(toggle)).x);

        // The phone context panel is an off-canvas drawer: hidden until the
        // header toggle opens it, so the settings content owns the pane.
        const panel = page.locator('.context-panel--settings');
        await expect(panel).toBeHidden();

        await toggle.click();
        await expect(panel).toBeVisible();

        // Narrower than the viewport so the backdrop stays tappable, and
        // wider than the persisted desktop inline width would leave it.
        const panelBox = await boxOf(panel);
        expect(panelBox.width).toBeGreaterThanOrEqual(300);
        expect(panelBox.width).toBeLessThanOrEqual(PHONE.width - 20);

        // No footer Back any more; the list scrolls and ends inside the
        // panel instead of painting past it (#1326).
        await expect(panel.locator('button:has-text("Back")')).toHaveCount(0);
        const listBox = await boxOf(panel.locator('.settings-nav'));
        expect(listBox.y + listBox.height).toBeLessThanOrEqual(
            panelBox.y + panelBox.height + 1
        );

        // Tapping the backdrop (right of the drawer) closes it.
        await page
            .locator('[data-test-id="context-drawer-backdrop"]')
            .click({ position: { x: PHONE.width - 10, y: 400 } });
        await expect(panel).toBeHidden();

        await expectNoHorizontalOverflow(page, PHONE.width);
    });
});

test.describe('touch-only phone', () => {
    test.use({
        viewport: PHONE,
        hasTouch: true,
        userAgent: devices['iPhone 13'].userAgent,
        serviceWorkers: 'block',
    });

    test('@mobile @pwa @xtream @settings applies cover titles after repeated saves', async ({
        page,
        pwaMocks,
    }) => {
        await interceptPwaProviderRequests(page);
        await page.goto('/');
        expect(
            await page.evaluate(() => matchMedia('(any-hover: hover)').matches)
        ).toBe(false);
        await addXtreamPortal(page, 'Touch Layout Portal', pwaMocks);
        const catalogUrl = page.url();
        const card = page.locator('app-grid-list mat-card').first();
        const title = card.locator('.title');
        await expect(title).toBeVisible();

        for (const showTitles of [false, true, false]) {
            await page.goto('/workspace/settings/appearance');
            const toggle = page
                .locator('[data-test-id="cover-titles-toggle"]')
                .getByRole('switch');
            await expect(toggle).toBeChecked({ checked: !showTitles });
            await toggle.tap();
            const save = page.locator('[data-test-id="save-settings"]');
            await save.tap();
            await expect(save).toBeHidden();

            await page.goto(catalogUrl);
            await expect(card).toBeVisible();
            await expect(title).toHaveCount(Number(showTitles));
            await expect(card).toHaveAccessibleName(/\S/);
        }
    });

    // MatTooltip pins `touch-action: none` inline on every link on a touch
    // platform, so a swipe that started on an icon never moved the bar and
    // only the gaps between icons scrolled it.
    test('@mobile @pwa @xtream top bar scrolls from a swipe that starts on an icon', async ({
        browserName,
        page,
        pwaMocks,
    }) => {
        test.skip(
            browserName !== 'chromium',
            'The swipe is sent as CDP touch events, which only Chromium has.'
        );
        await interceptPwaProviderRequests(page);
        await page.goto('/');
        await addXtreamPortal(page, 'Touch Rail Portal', pwaMocks);
        await page.goto(page.url().replace(/\/vod.*$/, '/live'));

        const rail = page.locator('.app-rail');
        const link = rail.locator('a').nth(1);
        await expect(link).toBeVisible();
        await expect
            .poll(() => rail.evaluate((el) => el.scrollWidth - el.clientWidth))
            .toBeGreaterThan(0);

        const box = await boxOf(link);
        const x = box.x + box.width / 2;
        const y = box.y + box.height / 2;
        const cdp = await page.context().newCDPSession(page);
        await cdp.send('Input.dispatchTouchEvent', {
            type: 'touchStart',
            touchPoints: [{ x, y }],
        });
        for (let step = 1; step <= 8; step++) {
            await cdp.send('Input.dispatchTouchEvent', {
                type: 'touchMove',
                touchPoints: [{ x: x - step * 15, y }],
            });
        }
        await cdp.send('Input.dispatchTouchEvent', {
            type: 'touchEnd',
            touchPoints: [],
        });

        await expect
            .poll(() => rail.evaluate((el) => el.scrollLeft))
            .toBeGreaterThan(0);
        // Every rail control, footer buttons included, lets the bar pan.
        expect(
            await rail.evaluate(
                (el) =>
                    [...el.querySelectorAll('a, button')].filter(
                        (control) =>
                            getComputedStyle(control).touchAction === 'none'
                    ).length
            )
        ).toBe(0);
    });
});

// ---------------------------------------------------------------------------
// Xtream portal routes — the portal is imported at the default desktop
// viewport (which persists desktop rail widths, the exact regression
// scenario from #1100), then the window shrinks to phone size.
// ---------------------------------------------------------------------------

test.describe('xtream portal routes on a phone', () => {
    test.beforeEach(async ({ page, pwaMocks }) => {
        await interceptPwaProviderRequests(page);
        await page.goto('/');
        await addXtreamPortal(page, 'Mobile Layout Portal', pwaMocks);
    });

    test('@mobile @xtream vod route keeps the context panel in a drawer behind the header toggle', async ({
        page,
    }) => {
        // The import navigated here from the dashboard, so the header offers
        // the history Back on wide screens...
        const back = page.locator('[data-test-id="workspace-header-back"]');
        await expect(back).toBeVisible();

        await page.setViewportSize(PHONE);
        // ...and on a phone it yields to the drawer toggle, the list's only
        // way into its categories.
        await expect(back).toBeHidden();
        await expect(
            page.locator('[data-test-id="context-drawer-toggle"]')
        ).toBeVisible();

        // Hidden by default — the content owns the full pane. This is the
        // successor to the #1326 stacked layout, which left the content
        // only the leftover under a 30vh panel.
        const panel = page.locator('.context-panel');
        await expect(panel).toBeHidden();

        const content = page.locator('main.workspace-content');
        const contentWidth = await content.evaluate((el) => el.clientWidth);
        expect(contentWidth).toBeGreaterThanOrEqual(PHONE.width - 20);

        // The header toggle slides the drawer in. The persisted desktop
        // width is written as an inline style; the drawer rule must win
        // with `width: 100% !important` of its ~320px surface, otherwise
        // the panel keeps its desktop width fraction.
        await page.locator('[data-test-id="context-drawer-toggle"]').click();
        await expect(panel).toBeVisible();
        await expect
            .poll(async () => (await panel.boundingBox())?.width ?? 0)
            .toBeGreaterThanOrEqual(300);

        // Picking a category both filters the route and closes the drawer.
        const firstCategory = page
            .locator('.context-panel .category-item')
            .first();
        await expect(firstCategory).toBeVisible();
        await firstCategory.click();
        await expect(panel).toBeHidden();

        await expectNoHorizontalOverflow(page, PHONE.width);
        await expectRailLinksInsideTopBar(page);

        const header = page.locator('.category-content-header');
        const meta = await boxOf(header.locator('.category-meta'));
        const refine = header.getByRole('button', { name: 'Refine' });
        const trigger = await boxOf(refine);
        expect(
            Math.abs(meta.y + meta.height / 2 - trigger.y - trigger.height / 2)
        ).toBeLessThanOrEqual(1);
        await refine.click();
        const watchStatus = page.getByRole('menuitem', {
            name: /Watch status/,
        });
        await expect(watchStatus).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(watchStatus).toBeHidden();
        await expect(page.locator('.cdk-overlay-backdrop')).toHaveCount(0);

        // The sort chip is a plain element and a removable filter chip is
        // a Material button: they share one row, so one height.
        await refine.click();
        await watchStatus.click();
        await page.getByRole('menuitemradio', { name: 'In progress' }).click();
        await page.keyboard.press('Escape');
        const chips = header.locator('.refinement-chip');
        await expect(chips).toHaveCount(2);
        const chipHeights = await chips.evaluateAll((elements) =>
            elements.map((el) => el.getBoundingClientRect().height)
        );
        expect(chipHeights).toEqual([32, 32]);
        await chips.last().click();
        await expect(chips).toHaveCount(1);
        await expect(page.locator('.cdk-overlay-backdrop')).toHaveCount(0);

        const rail = page.locator('.app-rail');
        const { x, y, height } = await boxOf(rail);
        for (const offset of [2, height - 3]) {
            await rail.evaluate((element) => (element.scrollLeft = 0));
            expect(
                await rail.evaluate(
                    (element, start) =>
                        element.contains(
                            document.elementFromPoint(start.x, start.y)
                        ),
                    { x: x + 100, y: y + offset }
                )
            ).toBe(true);
            await page.mouse.move(x + 100, y + offset);
            await page.mouse.wheel(170, 0);
            await expect
                .poll(() => rail.evaluate((element) => element.scrollLeft))
                .toBeGreaterThan(0);
            await expect(
                rail.getByRole('link', { name: 'Open settings' })
            ).toBeInViewport();
        }
        await expectNoHorizontalOverflow(page, PHONE.width);
    });

    test('@mobile @xtream dashboard hero slide overlaps its art and fades into the first rail', async ({
        page,
    }) => {
        test.setTimeout(90_000);
        await favoriteFirstMovies(page, 2);

        const hero = page.locator('[data-test-id="dashboard-hero"]');
        const pause = page.locator('[data-test-id="dashboard-hero-pause"]');
        const dots = page.locator('[data-test-id="dashboard-hero-dot"]');
        const primary = hero.locator(
            '[data-test-id="dashboard-hero-primary-action"]'
        );
        for (const viewport of HERO_VIEWPORTS) {
            await page.setViewportSize(viewport);
            await page.goto('/workspace/dashboard');
            await expect(hero).toBeVisible({ timeout: 20_000 });
            await expect(dots).toHaveCount(2);
            await pause.click();

            const geometry = await phoneHeroGeometry(page);
            expect(geometry).not.toBeNull();
            const { slideOffset, stageGap, railInFade, heroHeight } =
                geometry as NonNullable<typeof geometry>;
            expect(slideOffset).toBeLessThan(1);
            expect(stageGap).toBeLessThan(1);
            // The rail's heading sits in the hero's last 64px (its tail).
            expect(railInFade).toBeLessThan(0);
            expect(railInFade).toBeGreaterThan(-64);

            // Another slide keeps the banner's height: the rails stay put.
            await dots.nth(1).click();
            await expect
                .poll(async () => (await boxOf(hero)).height)
                .toBeCloseTo(heroHeight, 0);

            await primary.scrollIntoViewIfNeeded();
            await expect(primary).toBeInViewport({ ratio: 1 });
            await expectNoHorizontalOverflow(page, viewport.width);
        }

        // An installed PWA pads the top bar below the status bar
        // (`display-mode: standalone`, which Playwright cannot emulate):
        // with an iPhone's 47px inset applied, the hero still starts right
        // under the header and keeps its geometry.
        await page.setViewportSize(HERO_VIEWPORTS[0]);
        await page.goto('/workspace/dashboard');
        await expect(hero).toBeVisible({ timeout: 20_000 });
        const content = page.locator('main.workspace-content');
        const offset = async () =>
            (await boxOf(hero)).y - (await boxOf(content)).y;
        const before = { hero: (await boxOf(hero)).y, offset: await offset() };
        await page
            .locator('app-workspace-shell-rail')
            .evaluate((rail: HTMLElement) => (rail.style.paddingTop = '47px'));
        await expect
            .poll(async () => (await boxOf(hero)).y)
            .toBe(before.hero + 47);
        expect(await offset()).toBeCloseTo(before.offset, 0);
        const inset = await phoneHeroGeometry(page);
        expect(inset?.slideOffset).toBeLessThan(1);
        expect(inset?.railInFade).toBeLessThan(0);
        await expectNoHorizontalOverflow(page, HERO_VIEWPORTS[0].width);
    });

    test('@mobile @xtream portrait live route puts a 16:9 player above the channel list', async ({
        page,
    }) => {
        await page.setViewportSize(PORTRAIT_PHONE);
        await page.goto(page.url().replace(/\/vod.*$/, '/live'));
        // The overview is a grid or a list, whichever the phone opens in.
        await page
            .locator('app-live-stream-layout')
            .locator('mat-card, app-channel-list-item')
            .first()
            .click();

        const player = page.locator('app-live-stream-layout .video-player');
        const sidebar = page.locator('app-live-stream-layout .sidebar');
        await expect(player).toBeVisible();
        await expect(sidebar).toBeVisible();

        // Full width and exactly 16:9, so no height goes to black bars.
        const playerBox = await boxOf(player);
        expect(playerBox.width).toBeGreaterThanOrEqual(
            PORTRAIT_PHONE.width - 1
        );
        expect(
            Math.abs(playerBox.height - (playerBox.width * 9) / 16)
        ).toBeLessThanOrEqual(1);

        // The guide panel is its one-line strip until the viewer opens it,
        // and the channel list starts under it and keeps the rest.
        const guidePanel = page.locator('app-live-stream-layout .epg');
        await expect(guidePanel).toHaveClass(/epg-collapsed/);
        const sidebarBox = await boxOf(sidebar);
        expect(sidebarBox.y).toBeGreaterThanOrEqual(
            playerBox.y + playerBox.height
        );
        expect(sidebarBox.height).toBeGreaterThan(PORTRAIT_PHONE.height * 0.4);
        expect(sidebarBox.y + sidebarBox.height).toBeLessThanOrEqual(
            PORTRAIT_PHONE.height + 1
        );

        await expectNoHorizontalOverflow(page, PORTRAIT_PHONE.width);
    });

    test('@mobile @xtream live overview opens as a list on a phone and keeps a saved choice', async ({
        page,
    }) => {
        await page.setViewportSize(PHONE);
        await page.goto(page.url().replace(/\/vod.*$/, '/live'));
        const modes = page
            .locator('.live-all-items-content')
            .getByRole('radio');
        await expect(modes).toHaveCount(2);
        await expect(modes.first()).toHaveAccessibleName('List view');
        await expect(modes.first()).toBeChecked();
        await expect(
            page.locator('.live-all-items-content app-grid-list')
        ).toHaveCount(0);

        await modes.last().click();
        await expect(
            page.locator('.live-all-items-content app-grid-list')
        ).toBeVisible();
        await page.reload();
        await expect(modes.last()).toBeChecked();
        await expectNoHorizontalOverflow(page, PHONE.width);
    });

    test('@mobile @xtream @playback a playback error fits the phone inline player under its title', async ({
        page,
    }) => {
        await page.setViewportSize(PORTRAIT_PHONE);
        // The movie must fail the same way wherever the suite runs: where
        // the mock's sample stream is reachable it would simply play.
        await page.route('**/movie/**', (route) =>
            route.fulfill({ status: 404, body: '' })
        );
        await page.locator('app-grid-list mat-card').first().click();
        await page.getByRole('button', { name: /^Play/ }).first().click();

        // The inline player (16:9, about 220px tall here) shows the
        // diagnostic panel.
        const panel = page.locator(
            '[data-test-id="playback-diagnostic-banner"]'
        );
        await expect(panel).toBeVisible({ timeout: 20_000 });
        const retry = panel.locator('[data-test-id="playback-retry"]');
        await expect(retry).toBeVisible();

        // Everything is on screen without scrolling inside the player.
        await expect
            .poll(() =>
                panel.evaluate((el) => el.scrollHeight - el.clientHeight)
            )
            .toBeLessThanOrEqual(1);
        const panelBox = await boxOf(panel);
        const retryBox = await boxOf(retry);
        expect(retryBox.y + retryBox.height).toBeLessThanOrEqual(
            panelBox.y + panelBox.height
        );

        // The message starts under the title laid over the player, not
        // behind it, and Close stays reachable above the panel.
        const titleBox = await boxOf(page.locator('.player-shell__title'));
        expect(panelBox.y).toBeGreaterThanOrEqual(
            titleBox.y + titleBox.height - 1
        );
        await expect(page.locator('.player-shell__close')).toBeVisible();
    });

    test('@mobile @xtream landscape live route keeps the channel list and the player inside the viewport', async ({
        page,
    }) => {
        // Select a category at desktop width so the channel sidebar renders
        // (`showLiveChannelSidebar` requires a selected category). On the
        // live root the click updates store state without navigating, so the
        // sidebar appearing is the completion signal — not a URL change.
        await page.goto(page.url().replace(/\/vod.*$/, '/live'));
        const firstCategory = page
            .locator('.context-panel .category-item')
            .first();
        await expect(firstCategory).toBeVisible();
        await firstCategory.click();

        const sidebar = page.locator('app-live-stream-layout .sidebar');
        await expect(sidebar).toBeVisible();

        // The workspace header carries the live rail toggle at desktop
        // width only; on the phone the rail is a bottom drawer with its own
        // toggle and the header has no room for another permanent icon.
        const headerRailToggle = page.locator(
            'app-workspace-shell-header .header-sidebar-toggle'
        );
        await expect(headerRailToggle).toBeVisible();

        await page.setViewportSize(LANDSCAPE_PHONE);
        await expect(headerRailToggle).toBeHidden();

        // The sidebar stacks at full width under the player.
        await expect
            .poll(async () => (await sidebar.boundingBox())?.width ?? 0)
            .toBeGreaterThanOrEqual(LANDSCAPE_PHONE.width - 2);

        // Before the follow-up fix in #1326 the player's 240px floor drove
        // the still-expanded sidebar to zero height on a 640x360 screen,
        // leaving no way to pick another channel.
        const sidebarBox = await boxOf(sidebar);
        expect(sidebarBox.height).toBeGreaterThanOrEqual(71);

        // ...and pushed the layout past the viewport. The player container
        // has to end inside it.
        const contentBox = await boxOf(
            page.locator('app-live-stream-layout .content-container')
        );
        expect(contentBox.y + contentBox.height).toBeLessThanOrEqual(
            LANDSCAPE_PHONE.height + 1
        );
        expect(contentBox.width).toBeLessThanOrEqual(LANDSCAPE_PHONE.width);

        await expectNoHorizontalOverflow(page, LANDSCAPE_PHONE.width);
    });
});
