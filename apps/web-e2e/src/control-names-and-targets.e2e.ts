import type { Locator, Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { expect, test } from './pwa-mock.fixture';
import {
    addXtreamPortal,
    interceptPwaProviderRequests,
} from './sources-pwa.helpers';

/**
 * Two WCAG checks on the header, a catalog page and a title's details:
 * - 2.5.3 Label in Name: axe's `label-content-name-mismatch` (experimental,
 *   so it has to be asked for) finds no control whose accessible name lacks
 *   its visible text;
 * - 2.5.8 Target Size: a press 24px wide and high around the centre of a
 *   small control still reaches it. This is a hit test, because the target
 *   is larger than the drawn box.
 */

const AXE_SOURCE = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');

/**
 * The rule audits only controls with an `aria-label`/`aria-labelledby`;
 * `minimum` is how many of them the scope must hold.
 */
async function expectLabelsInNames(
    page: Page,
    selector: string,
    minimum: number
) {
    await page.evaluate(AXE_SOURCE);
    const audit = await page.evaluate(async (scope) => {
        const axe = (window as unknown as { axe: typeof import('axe-core') })
            .axe;
        const results = await axe.run(scope, {
            runOnly: { type: 'rule', values: ['label-content-name-mismatch'] },
            resultTypes: ['violations', 'passes'],
        });
        const nodes = (kind: 'violations' | 'passes') =>
            results[kind].flatMap((rule) => rule.nodes);
        return {
            violations: nodes('violations').map((node) => node.html),
            passes: nodes('passes').length,
        };
    }, selector);
    expect(audit.violations).toEqual([]);
    expect(audit.passes).toBeGreaterThanOrEqual(minimum);
}

/** Points of a centred 24px square that do not reach the control. */
function missedTargetPoints(control: Locator): Promise<string[]> {
    return control.evaluate((element) => {
        element.scrollIntoView({ block: 'center' });
        const box = element.getBoundingClientRect();
        const x = box.left + box.width / 2;
        const y = box.top + box.height / 2;
        const reach = 11.5;
        return [
            [0, 0],
            [0, -reach],
            [0, reach],
            [-reach, 0],
            [reach, 0],
        ]
            .filter(([dx, dy]) => {
                const hit = document.elementFromPoint(x + dx, y + dy);
                return !hit || !element.contains(hit);
            })
            .map(([dx, dy]) => `${dx},${dy}`);
    });
}

test('@a11y @xtream header, catalog cards and detail links carry their label and a 24px target', async ({
    page,
    pwaMocks,
}) => {
    await interceptPwaProviderRequests(page);
    await page.goto('/');
    await addXtreamPortal(page, 'Synthetic Control Names', pwaMocks);

    const trigger = page.locator('.command-trigger');
    await expect(trigger).toHaveAccessibleName(
        /^Open command palette, (⌘K|Ctrl\+K)$/
    );
    await expectLabelsInNames(page, 'app-workspace-shell-header', 1);
    // Polled: the closing dialog's backdrop covers the page for a moment.
    await expect.poll(() => missedTargetPoints(trigger)).toEqual([]);

    // The portal opens on its own grid first; wait until the category's grid
    // has replaced it.
    const category = page.locator('.category-item').nth(1);
    const name = category.locator('.nav-item-label');
    await category.click();
    await expect(page.locator('.category-title')).toHaveText(
        (await name.innerText()).trim()
    );
    const cards = page.locator('mat-card[data-catalog-focus-key]');
    // A rating is the visible text a title-only name would leave out.
    const rated = cards.filter({ has: page.locator('.rating') }).first();
    await expect(rated).toBeVisible();
    await expectLabelsInNames(page, 'app-grid-list', 0);
    const visibleText = (selector: string) =>
        rated.locator(selector).evaluate((element) =>
            Array.from(element.childNodes)
                .filter((node) => node.nodeType === Node.TEXT_NODE)
                .map((node) => node.textContent ?? '')
                .join('')
                .trim()
        );
    // The mock portal may state a year between the two.
    const [title, rating] = [
        await visibleText('.title'),
        await visibleText('.rating'),
    ];
    await expect(rated).toHaveAccessibleName(
        new RegExp(
            `^${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} (\\d{4} )?${rating}$`
        )
    );

    await rated.click();
    const detail = page.locator('app-portal-detail-shell');
    await expect(detail.locator('h1')).toBeVisible();
    const links = detail.locator(
        '.meta-chip__facet:visible, .credits__more:visible'
    );
    await expect(links.first()).toBeVisible();
    await expect(detail.locator('.credits__more')).toBeVisible();
    for (const link of await links.all()) {
        await expect
            .poll(() => missedTargetPoints(link), {
                message: await link.evaluate((element) => element.outerHTML),
            })
            .toEqual([]);
    }
});
