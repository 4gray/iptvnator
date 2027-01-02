import { expect, test } from '@playwright/test';
import { addSource, backend, nav, start } from './helpers';

test('a late Stalker bulk guide fills the first grid row while its short guide is stalled', async ({
    page,
}) => {
    await start(page);
    await addSource(page, 'stalker');
    // Stay on the category rail so a channel preview cannot prime the guide.
    await nav(page, 'TV', false);
    let started!: (id: string) => void;
    const firstFallback = new Promise<string>((resolve) => (started = resolve));
    let release!: () => void;
    const stalled = new Promise<void>((resolve) => (release = resolve));
    await page.route(`${backend}/stalker?**`, async (route) => {
        const params = new URL(route.request().url()).searchParams;
        if (params.get('action') === 'get_short_epg') {
            started(params.get('ch_id')!);
            await stalled;
            return route.abort();
        }
        if (params.get('action') !== 'get_epg_info') return route.fallback();
        const id = await firstFallback;
        const now = Math.floor(Date.now() / 1000);
        const programme = {
            name: 'Synthetic bulk programme',
            start_timestamp: String(now - 600),
            stop_timestamp: String(now + 1800),
        };
        return route.fulfill({
            json: { payload: { js: { data: { [id]: [programme] } } } },
        });
    });

    try {
        await page.locator('[data-focus="live-grid-guide"]').click();
        const current = page.locator('.grid-program.on-air[data-grid-row="0"]');
        await firstFallback;
        await expect(current).toContainText('Synthetic bulk programme');
        await expect(current).toBeVisible();
    } finally {
        release();
    }
});
