import { expect, test } from '@playwright/test';
import { addSource, nav, start } from './helpers';

test('movie description is asynchronous, retained on reopen and never blocks Watch now', async ({
    page,
}) => {
    let hold = false,
        calls = 0,
        release!: () => void;
    let gate = Promise.resolve();
    await start(page);
    await page.route('**/xtream?**', async (route) => {
        const url = new URL(route.request().url());
        const action = url.searchParams.get('action');
        const id = url.searchParams.get('vod_id');
        const rows = [
            {
                stream_id: 41,
                name: 'First fixture',
                year: '2020',
                category_id: 'fixture',
                container_extension: 'mkv',
            },
            {
                stream_id: 42,
                name: 'Second fixture',
                year: '2020',
                category_id: 'fixture',
                container_extension: 'mkv',
            },
        ];
        if (action === 'get_vod_streams')
            return route.fulfill({ json: { payload: rows } });
        if (action === 'get_vod_categories')
            return route.fulfill({
                json: {
                    payload: [
                        { category_id: 'fixture', category_name: 'Fixture' },
                    ],
                },
            });
        if (action === 'get_vod_info') {
            if (id === '42') {
                calls++;
                if (hold) await gate;
            }
            return route
                .fulfill({
                    json: {
                        payload: {
                            info: {
                                plot: 'Exact provider description ' + id,
                                releasedate: '2020-01-01',
                            },
                            movie_data: {
                                stream_id: Number(id),
                                container_extension: 'mkv',
                            },
                        },
                    },
                })
                .catch(() => undefined);
        }
        return route.fallback();
    });
    await addSource(page, 'xtream', {
        name: 'Fixture source',
        username: 'marketing',
        password: 'marketing',
    });
    await nav(page, 'Movies');
    const second = page
        .locator('.poster-card')
        .filter({ hasText: 'Second fixture' });
    const first = page
        .locator('.poster-card')
        .filter({ hasText: 'First fixture' });
    const desc = page.locator('.detail-hero .tv-description-preview');
    const beginning = calls;
    hold = true;
    gate = new Promise<void>((resolve) => {
        release = resolve;
    });
    try {
        const start = Date.now();
        await second.click();
        await expect(
            page.getByRole('button', { name: 'Watch now' })
        ).toBeEnabled();
        await expect(desc).toContainText('Loading description');
        await expect.poll(() => calls).toBeGreaterThan(beginning);
        console.log(
            'movie Watch Now visible before held metadata',
            Date.now() - start
        );
    } finally {
        hold = false;
        release();
    }
    await expect(desc).toHaveText('Exact provider description 42');
    await page.keyboard.press('Escape');
    await expect(second).toBeVisible();
    const beforeReopen = calls;
    hold = true;
    gate = new Promise<void>((resolve) => {
        release = resolve;
    });
    try {
        const start = Date.now();
        await second.click();
        await expect(desc).toHaveText('Exact provider description 42', {
            timeout: 1500,
        });
        await expect(
            page.getByRole('button', { name: 'Watch now' })
        ).toBeEnabled();
        await expect.poll(() => calls).toBeGreaterThan(beforeReopen);
        console.log(
            'movie retained description before second held metadata',
            Date.now() - start
        );
        await page.keyboard.press('Escape');
        await first.click();
        await expect(desc).toHaveText('Exact provider description 41');
    } finally {
        hold = false;
        release();
    }
    await expect(desc).toHaveText('Exact provider description 41');
});
