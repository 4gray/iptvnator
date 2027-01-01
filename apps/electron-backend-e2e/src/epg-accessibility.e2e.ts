import type { Locator, Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import {
    addXtreamPortal,
    channelItemByTitle,
    clickCategoryByNameExact,
    closeElectronApp,
    expect,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    openWorkspaceSection,
    resetMockServers,
    saveSettings,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import { fetchXtreamEpgFixture } from './portal-mock-fixtures';
import { applyTheme } from './theme-contrast';

// ---------------------------------------------------------------------------
// A programme in the EPG is a container with sibling controls: one real button
// for its main action, then Watch and Details. A control nested in another one
// is invisible to assistive technology, and a name that leaves out the text on
// screen cannot be spoken to voice control. axe checks both while live TV plays.
// ---------------------------------------------------------------------------

const AXE_SOURCE = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const CHANNEL = 'Timezone News';
const PAST_PROGRAM = 'Earlier Bulletin';
const CREDENTIALS = { username: 'epg', password: 'epg' };
const STREAM = 'https://test-streams.mux.dev/**';
const NESTING = 'nested-interactive';
const NAMING = 'label-content-name-mismatch';

/** Violations of `rules` inside `scope`, one line per element. */
async function axeViolations(
    scope: Locator,
    rules: string[]
): Promise<string[]> {
    // Through CDP: the app's own CSP refuses an injected script element.
    await scope.page().evaluate(AXE_SOURCE);
    return scope.evaluate(async (element, values) => {
        const axe = (window as unknown as { axe: typeof import('axe-core') })
            .axe;
        const results = await axe.run(element, {
            runOnly: { type: 'rule', values },
            // `label-content-name-mismatch` is off by default.
            rules: Object.fromEntries(
                values.map((id) => [id, { enabled: true }])
            ),
        });
        return results.violations.flatMap((rule) =>
            rule.nodes.map((node) => `${rule.id}: ${node.html.slice(0, 160)}`)
        );
    }, rules);
}

async function openLiveChannel(page: Page, categoryName: string) {
    await openWorkspaceSection(page, 'Live TV');
    await clickCategoryByNameExact(page, categoryName);
    const row = channelItemByTitle(page, CHANNEL).first();
    await expect(row).toBeVisible({ timeout: 20_000 });
    await row.click();
}

/** Presses Tab until `target` has the focus. */
async function tabTo(page: Page, target: Locator, limit = 40): Promise<void> {
    const focused = () =>
        target.evaluate((element) => element === document.activeElement);
    for (let press = 0; press < limit && !(await focused()); press++) {
        await page.keyboard.press('Tab');
    }
    await expect(target).toBeFocused();
}

test('@a11y @epg @xtream @electron timeline programmes expose every action', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(180_000);
    await resetMockServers(request, ['xtream']);
    const fixture = await fetchXtreamEpgFixture(request, CREDENTIALS);
    const app = await launchElectronApp(dataDir, { env: { TZ: 'UTC' } });
    const page = app.mainWindow;

    try {
        await app.electronApp.evaluate(({ BrowserWindow }) => {
            BrowserWindow.getAllWindows()[0].setSize(1800, 1000);
        });
        // Keep the external demo request pending; guide data is local.
        await page.route(STREAM, () => undefined);
        await addXtreamPortal(page, {
            name: 'EPG Accessibility',
            ...CREDENTIALS,
        });
        await waitForXtreamWorkspaceReady(page);
        await openLiveChannel(page, fixture.categoryName);

        const timeline = page.locator('app-epg-timeline');
        const block = (state: string) =>
            timeline.locator(`.epg-timeline__block.is-${state}`);
        await expect(block('now')).toBeVisible({ timeout: 20_000 });

        // Past, current and future programmes in the wide and med tiers: the
        // three zoom presets, then one closer, where "now" is wide too.
        const zoom = timeline.locator('.epg-timeline__zoom');
        const seen = new Set<string>();
        const ribbon = timeline.locator('.epg-timeline__ribbon');
        for (const level of ['hours', 'detail', 'day', 'closest']) {
            if (level === 'closest') {
                await ribbon.hover({ position: { x: 200, y: 40 } });
                await page.keyboard.down('Control');
                await page.mouse.wheel(0, -2000);
                await page.keyboard.up('Control');
                await page.mouse.move(0, 0);
                await timeline.locator('.epg-timeline__jump').click();
                await expect(block('now')).toHaveAttribute('data-tier', 'wide');
                await expect(block('now')).toBeInViewport();
            } else {
                await expect(zoom).toHaveAttribute('data-zoom-level', level);
            }
            for (const state of ['past', 'now', 'future']) {
                await expect(block(state).first()).toBeAttached();
                for (const tier of await block(state).evaluateAll((blocks) =>
                    blocks.map((el) => el.getAttribute('data-tier'))
                )) {
                    seen.add(`${state} ${tier}`);
                }
            }
            for (const theme of ['light', 'dark'] as const) {
                await applyTheme(page, theme);
                await timeline.screenshot({
                    path: test.info().outputPath(`${level}-${theme}.png`),
                });
            }
            expect
                .soft(
                    await axeViolations(timeline, [NESTING, NAMING]),
                    `timeline at ${level}`
                )
                .toEqual([]);
            if (level !== 'closest') await zoom.click();
        }
        expect([...seen]).toEqual(
            expect.arrayContaining(
                ['past', 'now', 'future'].flatMap((state) => [
                    `${state} wide`,
                    `${state} med`,
                ])
            )
        );

        // The collapse toggle names the channel it shows and what it does.
        const collapse = timeline.locator('.epg-timeline__collapse');
        await expect(collapse).toHaveAccessibleName(
            new RegExp(`^Collapse EPG panel ${CHANNEL}`)
        );

        // Keyboard: Tab reaches the main action, then Watch, then Details.
        const past = block('past').filter({ hasText: PAST_PROGRAM }).first();
        const main = past.locator('.epg-timeline__block-main');
        const watch = past.locator('.epg-timeline__watch');
        const details = past.locator('.epg-timeline__info');
        const live = timeline.locator('.epg-timeline__livebtn');
        const tabToPast = async () => {
            await collapse.focus();
            await tabTo(page, main);
        };

        await expect(watch).toHaveCSS('opacity', '0');
        await tabToPast();
        await expect(past).toHaveCSS('outline-style', 'solid');
        await expect(watch).toHaveCSS('opacity', '1');
        await page.keyboard.press('Tab');
        await expect(watch).toBeFocused();
        await page.keyboard.press('Tab');
        await expect(details).toBeFocused();
        // Still above a neighbour that overlaps it.
        await expect(past).toHaveCSS('z-index', '5');

        // Details opens the dialog and nothing else.
        await page.keyboard.press('Enter');
        const dialog = page.getByRole('dialog');
        await expect(dialog.locator('.app-dialog__title')).toHaveText(
            PAST_PROGRAM
        );
        await page.keyboard.press('Escape');
        await expect(dialog).toHaveCount(0);
        await expect(live).toHaveCount(0);

        // Watch, and Enter and Space on the main action, start catch-up.
        for (const [target, key] of [
            [watch, 'Enter'],
            [main, 'Enter'],
            [main, 'Space'],
        ] as const) {
            await tabToPast();
            await tabTo(page, target);
            await page.keyboard.press(key);
            await expect(live, `${key} starts catch-up`).toBeVisible();
            await expect(past).toHaveClass(/is-playing/);
            // Watch is gone by now; its focus went to the main action.
            await expect(main).toBeFocused();
            await live.click();
            await expect(live).toHaveCount(0);
        }

        // At the default zoom a half-hour programme has no room for Details.
        // Assistive tech and the keyboard still get it; the pointer does not.
        await expect(async () => {
            if ((await zoom.getAttribute('data-zoom-level')) !== 'hours') {
                await zoom.click();
            }
            await expect(zoom).toHaveAttribute('data-zoom-level', 'hours', {
                timeout: 500,
            });
        }).toPass({ timeout: 15_000 });
        // The narrowest medium card: Watch drops its label, not its name, so
        // the button and its focus ring stay inside the card.
        await expect(past).toHaveAttribute('data-tier', 'med');
        await past.evaluate((element) => {
            (element as HTMLElement).style.width = '70px';
        });
        await collapse.focus();
        await tabTo(page, main, 80);
        await page.keyboard.press('Tab');
        await expect(watch).toBeFocused();
        await expect(watch).toHaveAccessibleName(/Watch$/);
        const [card, button] = await Promise.all(
            [past, watch].map(async (target) => target.boundingBox())
        );
        if (!card || !button) throw new Error('Watch is not rendered');
        const ring = 4;
        expect(button.x - ring).toBeGreaterThanOrEqual(card.x);
        expect(button.x + button.width + ring).toBeLessThanOrEqual(
            card.x + card.width
        );
        await past.screenshot({
            path: test.info().outputPath('medium-watch.png'),
        });

        const narrow = timeline
            .locator('.epg-timeline__block[data-tier="narrow"]')
            .first();
        const narrowDetails = narrow.locator('.epg-timeline__info');
        await narrow
            .locator('.epg-timeline__block-main')
            .scrollIntoViewIfNeeded();
        await narrow.hover();
        await expect(narrowDetails).toHaveCSS('opacity', '0');
        await page.mouse.move(0, 0);
        await collapse.focus();
        await tabTo(page, narrow.locator('.epg-timeline__block-main'), 80);
        // Focus on the main action leaves the card's pointer action alone.
        await expect(narrowDetails).toHaveCSS('pointer-events', 'none');
        await page.keyboard.press('Tab');
        await expect(narrowDetails).toBeFocused();
        await expect(narrowDetails).toHaveCSS('opacity', '1');
        await narrow.screenshot({
            path: test.info().outputPath('narrow-details.png'),
        });
        await page.keyboard.press('Enter');
        await expect(dialog).toBeVisible();
        await expect(live).toHaveCount(0);
    } finally {
        await closeElectronApp(app);
    }
});

test('@a11y @epg @xtream @electron list rows and guide cards nest no controls', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(180_000);
    await resetMockServers(request, ['xtream']);
    const fixture = await fetchXtreamEpgFixture(request, CREDENTIALS);
    const app = await launchElectronApp(dataDir, { env: { TZ: 'UTC' } });
    const page = app.mainWindow;

    try {
        await app.electronApp.evaluate(({ BrowserWindow }) => {
            BrowserWindow.getAllWindows()[0].setSize(1800, 1000);
        });
        await page.route(STREAM, () => undefined);
        await addXtreamPortal(page, {
            name: 'EPG Accessibility',
            ...CREDENTIALS,
        });
        await waitForXtreamWorkspaceReady(page);
        await openSettings(page);
        await openSettingsSection(page, 'epg');
        await page.getByTestId('epg-view-mode-list').click();
        await saveSettings(page);
        await openLiveChannel(page, fixture.categoryName);

        const list = page.locator('app-epg-list-view');
        await expect(list.locator('[data-when="now"]').first()).toBeVisible({
            timeout: 20_000,
        });
        const shoot = async (target: Locator, name: string) => {
            for (const theme of ['light', 'dark'] as const) {
                await applyTheme(page, theme);
                await target.screenshot({
                    path: test.info().outputPath(`${name}-${theme}.png`),
                });
            }
        };
        await shoot(list, 'list');
        expect
            .soft(await axeViolations(list, [NESTING, NAMING]), 'list view')
            .toEqual([]);

        await list.locator('.g-guide').click();
        const guide = page.locator('app-epg-guide');
        await expect(
            guide.locator('.epg-guide-row__block.is-now').first()
        ).toBeVisible({ timeout: 20_000 });
        // The finished programme is the card with a nested catch-up button.
        // Before 00:30 UTC it belongs to the previous day.
        const watch = guide.locator('.epg-guide-row__watch');
        if ((await watch.count()) === 0) {
            await guide.getByRole('button', { name: 'Previous day' }).click();
        }
        await expect(watch.first()).toBeAttached();
        await shoot(guide, 'guide');
        expect
            .soft(await axeViolations(guide, [NESTING]), 'guide grid')
            .toEqual([]);

        // Space on a card tunes the channel like Enter, without a click of its
        // own, which would open the finished programme's dialog. The guide
        // stays: it closes once the stream plays, and this one never answers.
        const card = guide
            .locator('.epg-guide-row__block.is-past .epg-guide-row__card')
            .first();
        const channel = guide.getByRole('button', {
            name: CHANNEL,
            exact: true,
        });
        const other = guide.locator('.epg-guide-row__channel').nth(1);
        for (const key of ['Enter', 'Space', 'Shift+Space']) {
            await other.click();
            await expect(channel).toHaveAttribute('aria-pressed', 'false');
            await card.focus();
            await page.keyboard.press(key);
            await expect(channel, `${key} tunes the channel`).toHaveAttribute(
                'aria-pressed',
                'true'
            );
            await expect(page.getByRole('dialog')).toHaveCount(0);
        }
    } finally {
        await closeElectronApp(app);
    }
});
