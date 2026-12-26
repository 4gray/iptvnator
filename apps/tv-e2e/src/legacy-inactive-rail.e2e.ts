import { expect, test } from '@playwright/test';
import { addSource, nav, start } from './helpers';

test('legacy rail tracks remote focus when the host suppresses focus events', async ({
    page,
}, testInfo) => {
    await page.addInitScript(() => {
        const query = Document.prototype.querySelector;
        Document.prototype.querySelector = function (selector: string) {
            if (selector.includes(':focus-within'))
                throw new DOMException('Unsupported selector', 'SyntaxError');
            return query.call(this, selector);
        };
    });
    await start(page);
    await addSource(page, 'xtream');
    await nav(page, 'Movies');
    const poster = page.locator('.poster-card').first();
    await expect(poster).toBeVisible();
    await poster.focus();
    await page.keyboard.press('ArrowRight');
    await poster.focus();
    // An inactive host may retain activeElement but omit focusin/out. Model
    // the observed inactive document plus missing events as a hypothesis.
    await page.evaluate(() => {
        Object.defineProperty(document, 'hasFocus', { value: () => false });
        for (const name of ['focusin', 'focusout'])
            document.addEventListener(
                name,
                (event) => event.stopImmediatePropagation(),
                true
            );
        // Chrome 53 discards the entire rule with an unsupported selector.
        for (const sheet of document.styleSheets)
            for (let i = sheet.cssRules.length - 1; i >= 0; i--) {
                const rule = sheet.cssRules[i] as CSSStyleRule;
                if (rule.selectorText?.includes(':focus-within'))
                    sheet.deleteRule(i);
            }
    });
    const remote = (key: string) =>
        page.evaluate((key) => {
            document.activeElement?.dispatchEvent(
                new KeyboardEvent('keydown', {
                    key,
                    bubbles: true,
                    cancelable: true,
                })
            );
        }, key);
    const rail = page.locator('aside');
    await remote('ArrowLeft');
    await expect(rail.locator('nav button:focus')).toHaveCount(1);
    await expect(page.locator('aside')).toHaveClass(/tv-focus-within/);
    await expect(rail.locator('[data-focus="nav:home"] .nav-label')).toHaveCSS(
        'opacity',
        '1'
    );
    await page.screenshot({
        path: testInfo.outputPath('legacy-background-rail-expanded.png'),
    });
    await remote('ArrowRight');
    await expect(page.locator('aside')).not.toHaveClass(/tv-focus-within/);
    await expect(rail.locator('[data-focus="nav:home"] .nav-label')).toHaveCSS(
        'opacity',
        '0'
    );
    await page.screenshot({
        path: testInfo.outputPath('legacy-background-rail-collapsed.png'),
    });
});
