import type { Page } from '@playwright/test';
import {
    addStalkerPortal,
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    openWorkspaceSection,
    restartElectronApp,
    test,
} from './electron-test-fixtures';

const byTestId = (page: Page, id: string) =>
    page.locator(`[data-test-id="${id}"]`);
const channels = (page: Page) => byTestId(page, 'channel-item');

/** Opens the first live category and names its first channel. */
async function openLiveCategory(page: Page): Promise<string> {
    await openWorkspaceSection(page, 'Live TV');
    await page.locator('.nav-item.category-item').nth(1).click();
    await expect(channels(page).first()).toBeVisible();
    return (
        await channels(page).first().locator('.channel-name').innerText()
    ).replace(/^\d+\.\s*/, '');
}

async function verifyEditor(page: Page): Promise<string> {
    const name = await openLiveCategory(page);
    const listed = channels(page).filter({ hasText: name });
    const before = await listed.count();

    await listed.first().click({ button: 'right' });
    await page.locator('[data-testid="channel-hide"]').click();
    await expect(listed).toHaveCount(before - 1);

    // The category dialog leads to the editor, which shows it as hidden.
    await page.getByRole('button', { name: 'Manage categories' }).click();
    await byTestId(page, 'category-edit-channels').click();
    await expect(byTestId(page, 'channel-editor-total')).toBeVisible();
    await byTestId(page, 'channel-editor-filter-hidden').click();
    const row = byTestId(page, 'channel-editor-row');
    await expect(row).toHaveCount(1);
    await expect(row).toContainText(name);
    return name;
}

for (const provider of ['xtream', 'stalker'] as const) {
    test(`@${provider} @electron @persistence hides one live channel and shows it again in the editor`, async ({
        dataDir,
    }) => {
        let app = await launchElectronApp(dataDir);
        try {
            if (provider === 'xtream') await addXtreamPortal(app.mainWindow);
            else await addStalkerPortal(app.mainWindow);
            const name = await verifyEditor(app.mainWindow);

            app = await restartElectronApp(app, dataDir);
            const page = app.mainWindow;
            await page
                .getByRole('link', { name: 'Sources', exact: true })
                .click();
            await page
                .locator('app-source-row .source-row__more')
                .first()
                .click();
            await byTestId(page, 'source-edit-channels').click();
            await byTestId(page, 'channel-editor-filter-hidden').click();
            const row = byTestId(page, 'channel-editor-row');
            await expect(row).toHaveCount(1);
            await expect(row).toContainText(name);
            await row.click();
            await page.keyboard.press('h');
            await expect(row).toHaveCount(0);
            await expect(
                byTestId(page, 'channel-editor-filter-hidden')
            ).toContainText('0');
        } finally {
            await closeElectronApp(app);
        }
    });
}
