import type { Locator } from '@playwright/test';
import { expect, test } from './pwa-mock.fixture';
import {
    addXtreamPortal,
    interceptPwaProviderRequests,
} from './sources-pwa.helpers';

/**
 * On a touch screen the small controls of the desktop layout keep their look
 * and get a 44px target where the layout leaves room for one. A tablet is the hard case: it has the desktop rail,
 * panels and rows, and a finger instead of a mouse. This is a hit test,
 * because the target is larger than the drawn box.
 */

// Firefox has no mobile emulation.
test.skip(({ browserName }) => browserName !== 'chromium');
test.use({
    viewport: { width: 820, height: 1180 },
    hasTouch: true,
    isMobile: true,
});

type Side = 'up' | 'down' | 'left' | 'right';
const ALL_SIDES: Side[] = ['up', 'down', 'left', 'right'];

/**
 * Sides on which a press 22px from the centre misses the control. A row is
 * tested across its height; an icon button on the sides where no neighbour
 * and no clipping edge is nearer than that.
 */
function missedSides(control: Locator, sides: Side[]): Promise<Side[]> {
    return control.evaluate((element, wanted) => {
        element.scrollIntoView({ block: 'center' });
        const box = element.getBoundingClientRect();
        const x = box.left + box.width / 2;
        const y = box.top + box.height / 2;
        const reach = 21.5;
        const offsets = {
            up: [0, -reach],
            down: [0, reach],
            left: [-reach, 0],
            right: [reach, 0],
        };
        return wanted.filter((side) => {
            const [dx, dy] = offsets[side];
            const hit = document.elementFromPoint(x + dx, y + dy);
            return !hit || !element.contains(hit);
        });
    }, sides);
}

async function expectTouchTarget(
    control: Locator,
    name: string,
    sides: Side[] = ALL_SIDES
) {
    await expect(control, name).toBeVisible();
    await expect
        .poll(() => missedSides(control, sides), { message: name })
        .toEqual([]);
}

test('@a11y @mobile @xtream small controls have a 44px target on a touch tablet', async ({
    page,
    pwaMocks,
}) => {
    await interceptPwaProviderRequests(page);
    await page.goto('/');
    await addXtreamPortal(page, 'Synthetic Touch Targets', pwaMocks);
    const xtream = page.url().replace(/\/vod.*$/, '');

    // Catalog: a category row. On a touch tablet the categories fold into
    // the dropdown behind the catalog title.
    await page.locator('[data-test-id="catalog-category-dropdown"]').tap();
    const categories = page.locator('app-workspace-live-categories-popover');
    await expectTouchTarget(
        categories.locator('.category-item').nth(1),
        'category row',
        ['up', 'down']
    );
    await page.keyboard.press('Escape');
    await expect(categories).toBeHidden();

    // Live TV: the row menu of a channel and the guide strip's day stepper.
    await page.goto(`${xtream}/live`);
    const layout = page.locator('app-live-stream-layout');
    await layout.locator('mat-card, app-channel-list-item').first().click();
    await expectTouchTarget(
        layout.locator('.context-menu-button').nth(1),
        'channel row menu',
        ['down', 'left', 'right']
    );
    await expectTouchTarget(
        layout.locator('.epg-timeline__nav').first(),
        'guide day stepper',
        ['left', 'right']
    );
    // A programme's details button is hidden until the card is hovered or
    // focused, and a hidden button gets no larger target: it would take
    // taps meant for the programme.
    const restingInfo = layout
        .locator(
            '.epg-timeline__block:not(:hover):not(:focus-within) .epg-timeline__info'
        )
        .first();
    await expect(restingInfo).toHaveCSS('opacity', '0');
    expect(
        await restingInfo.evaluate(
            (element) => getComputedStyle(element, '::after').content
        )
    ).toBe('none');

    // Sources: the actions of a source row.
    await page.goto('/workspace/sources');
    await expectTouchTarget(
        page.locator('.source-row__more').first(),
        'source row menu'
    );

    // Settings: a section of the settings list.
    await page.goto('/workspace/settings');
    await expectTouchTarget(
        page.locator('.settings-section-item').nth(1),
        'settings section',
        ['up', 'down']
    );
});
