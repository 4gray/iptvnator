import { expect, test } from '@playwright/test';
import { addSource, nav, start, xtream } from './helpers';

const options = {
    m3u: { url: `${xtream}/demo/edge.m3u8` },
    xtream: { username: 'edge', password: 'edge' },
    stalker: { mac: '00:1A:79:00:00:17' },
};

for (const provider of ['m3u', 'xtream', 'stalker'] as const) {
    test(`diagnostic ${provider} handles absent, missing and corrupt logos alongside healthy artwork`, async ({
        page,
    }) => {
        await start(page);
        const responses = new Map<string, number>();
        page.on('response', (r) => {
            const path = new URL(r.url()).pathname;
            if (path.includes('/assets/edge/logo/'))
                responses.set(path, r.status());
        });
        await addSource(page, provider, options[provider]);
        await nav(page, 'TV');
        const channels = page.locator('.channel');
        const mark = (name: string) =>
            channels.filter({ hasText: name }).locator('.channel-logo');
        const healthy = mark('Plover Desk').locator('img');
        await expect(healthy).toBeVisible();
        await expect
            .poll(() =>
                healthy.evaluate((el: HTMLImageElement) => el.naturalWidth)
            )
            .toBeGreaterThan(0);
        for (const name of ['Maple Turn', 'Frosted Lane', 'Studio Acorn']) {
            await expect(mark(name).locator('svg')).toBeVisible();
            await expect(mark(name).locator('img')).toBeHidden();
        }
        expect(responses.get('/assets/edge/logo/53002.svg')).toBe(404);
        expect(responses.get('/assets/edge/logo/53003.svg')).toBe(200);
        await page
            .locator('.live-category')
            .filter({ hasText: 'Logo shapes' })
            .click();
        for (const [name, shape] of [
            ['Mallow Horizon', 'wide'],
            ['North Spire', 'tall'],
        ] as const) {
            const logo = mark(name).locator('img');
            await expect(logo).toBeVisible();
            await expect
                .poll(() =>
                    logo.evaluate((el: HTMLImageElement) =>
                        Math.sign(el.naturalWidth - el.naturalHeight)
                    )
                )
                .toBe(shape === 'wide' ? 1 : -1);
        }
    });
}

for (const provider of ['xtream', 'stalker'] as const) {
    test(`diagnostic ${provider} movie without metadata or images keeps its title and Play action`, async ({
        page,
    }) => {
        await start(page);
        await addSource(page, provider, options[provider]);
        await nav(page, 'Movies');
        const card = page
            .locator('.poster-card')
            .filter({ hasText: 'Inkbox Rehearsal' });
        await expect(card.locator('.poster-fallback')).toBeVisible();
        await expect(card.locator('img')).toHaveCount(0);
        await card.click();
        await expect(page.locator('.detail-hero h1')).toHaveText(
            'Inkbox Rehearsal'
        );
        await expect(page.locator('.detail-hero')).toContainText(
            'not supplied a description'
        );
        await expect(page.locator('.detail-hero img')).toHaveCount(0);
        await expect(page.locator('[data-focus="detail-play"]')).toBeEnabled();
    });
}
