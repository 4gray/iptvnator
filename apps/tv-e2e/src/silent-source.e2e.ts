import { expect, test } from '@playwright/test';
import { addSource, backend, start } from './helpers';

test('healthy delayed source startup and browse keep navigation free of global connection text', async ({
    page,
}) => {
    await start(page);
    await addSource(page, 'xtream');
    let release!: () => void;
    const gate = new Promise<void>((done) => {
        release = done;
    });
    let requests = 0;
    await page.route(backend + '/provider-targets', async (route) => {
        requests++;
        await gate;
        await route.continue().catch(() => undefined);
    });
    try {
        await page.reload();
        await expect.poll(() => requests).toBeGreaterThan(0);
        await expect(page.locator('main')).toBeVisible();
        await expect(page.getByText(/Connecting to your source/i)).toHaveCount(
            0
        );
        const initialRequests = requests;
        for (const screen of ['Movies', 'Settings', 'Home']) {
            const button = page
                .getByRole('navigation')
                .getByRole('button', { name: screen, exact: true });
            await button.click();
            await expect(button).toHaveAttribute('aria-current', 'page');
            await expect(
                page.getByText(/Connecting to your source/i)
            ).toHaveCount(0);
            await expect(page.locator('main')).toHaveAttribute(
                'aria-busy',
                'true'
            );
        }
        expect(requests).toBe(initialRequests);
        release();
        await expect(page.locator('.poster-card').first()).toBeVisible();
        await expect(page.getByRole('alert')).toHaveCount(0);
    } finally {
        release();
    }
});
