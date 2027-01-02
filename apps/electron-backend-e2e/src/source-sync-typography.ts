import {
    expect,
    type Locator,
    type Page,
    type TestInfo,
} from '@playwright/test';
import { applyTheme, expectTextContrast } from './theme-contrast';

/** Both the first connection failure and cached-library notice use body type. */
export async function expectSourceNoticeTypography(
    page: Page,
    notice: Locator,
    testInfo: TestInfo,
    state: 'uncached' | 'cached'
) {
    const viewport = page.viewportSize();
    const message = notice.locator('.server-status__message');
    for (const theme of ['light', 'dark'] as const) {
        await applyTheme(page, theme);
        for (const width of [1280, 390]) {
            await page.setViewportSize({ width, height: 800 });
            // The drawer's close control is visually hidden until focused.
            const openDrawer = page.locator(
                'app-workspace-shell-context-sidebar.drawer-open'
            );
            if (await openDrawer.count()) await page.keyboard.press('Escape');
            await expect(message).toHaveCSS('font-size', '13px');
            await expect(message).toHaveCSS('font-weight', '400');
            await expect(message).toHaveCSS('line-height', '20px');
            await expect(message).toHaveCSS('letter-spacing', 'normal');
            await expect(message).toHaveCSS('font-family', /Inter Variable/);
            await expectTextContrast(message);
            await expect(
                notice.getByRole('button', { name: 'Retry connection' })
            ).toHaveCSS('font-size', '13px');
            expect(
                await notice.evaluate(
                    (element) => element.scrollWidth <= element.clientWidth
                )
            ).toBe(true);
            const position = await notice.evaluate((element) => ({
                bottom: element.getBoundingClientRect().bottom,
                viewport: window.innerHeight,
            }));
            expect(position.bottom).toBe(position.viewport);
            await expect(
                notice.getByRole('button', {
                    name: 'Hide server notice until next launch',
                })
            ).toHaveCount(state === 'cached' ? 1 : 0);
            await page.screenshot({
                path: testInfo.outputPath(`${state}-${theme}-${width}.png`),
                animations: 'disabled',
            });
        }
    }
    if (viewport) await page.setViewportSize(viewport);
}
