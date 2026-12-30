import { expect, type Page } from '@playwright/test';

export const frontendUrl = `http://localhost:${process.env['SOURCE_SYNC_WEB_PORT'] ?? '4307'}`;

export async function browserClient(page: Page, apiUrl: string, token = '') {
    await page.route('**/assets/app-config.js', (route) =>
        route.fulfill({
            contentType: 'application/javascript',
            body: `window.__IPTVNATOR_CONFIG__ = ${JSON.stringify({ BACKEND_URL: apiUrl })};`,
        })
    );
    if (token) {
        const { instanceId } = await (
            await fetch(`${apiUrl}/v1/instance`)
        ).json();
        await page.addInitScript(
            ({ apiUrl, instanceId, token }) =>
                sessionStorage.setItem(
                    `iptvnator:server-token:${JSON.stringify([apiUrl, instanceId])}`,
                    token
                ),
            { apiUrl, instanceId, token }
        );
    }
    await page.goto(`${frontendUrl}/workspace/sources`);
    await expect(
        page.locator('[data-test-id="header-add-source"]')
    ).toBeVisible();
}

export async function addTextSource(page: Page, title: string) {
    await page.locator('[data-test-id="header-add-source"]').click();
    const dialog = page.locator('mat-dialog-container');
    await dialog.locator('[data-test-id="add-source-file"]').click();
    await dialog.locator('input[type="file"]').setInputFiles({
        name: `${title}.m3u`,
        mimeType: 'audio/x-mpegurl',
        buffer: Buffer.from(
            `#EXTM3U\n#EXTINF:-1,${title}\nhttps://streams.example.test/shared.ts`
        ),
    });
    await dialog
        .getByRole('button', { name: 'Add source', exact: true })
        .click();
    await expect(dialog).toBeHidden();
}
