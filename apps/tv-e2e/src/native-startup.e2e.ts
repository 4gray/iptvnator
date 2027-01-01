import { expect, type Page, test } from '@playwright/test';
import { addSource, backFromPlayback, backend, nav, start } from './helpers';
import { prepareLiveMedia } from './live-media';

async function movie(page: Page, reason: string, holdReadiness = false) {
    await start(page);
    await addSource(page, 'xtream');
    await nav(page, 'Movies');
    await page.locator('.poster-card').first().click();
    const video = page.locator('video');
    await video.evaluate(
        (v: HTMLVideoElement, settings) => {
            const original = v.play.bind(v);
            const originalLoad = v.load.bind(v);
            let attempts = 0,
                loads = 0;
            v.load = () => {
                v.setAttribute('data-test-loads', String(++loads));
                originalLoad();
            };
            if (settings.holdReadiness)
                Object.defineProperty(v, 'readyState', { get: () => 0 });
            v.play = () => {
                v.setAttribute('data-test-play-attempts', String(++attempts));
                if (attempts === 1)
                    return Promise.reject(
                        new DOMException(
                            'Synthetic native interruption',
                            settings.reason
                        )
                    );
                return original();
            };
        },
        { reason, holdReadiness }
    );
    await page.locator('[data-focus="detail-play"]').click();
    return video;
}

test('TV retries an interrupted native start once on the same loaded movie', async ({
    page,
}) => {
    const video = await movie(page, 'AbortError');
    await expect(video).toHaveAttribute('data-test-play-attempts', '2', {
        timeout: 10000,
    });
    await expect
        .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime))
        .toBeGreaterThan(0.1);
    await expect(video).toHaveAttribute('data-test-loads', '2');
    await expect(
        page.getByRole('button', { name: 'Retry playback' })
    ).toHaveCount(0);
});

test('leaving the player cancels a native retry waiting for readiness', async ({
    page,
}) => {
    const video = await movie(page, 'AbortError', true);
    await expect(video).toHaveAttribute('data-test-play-attempts', '1');
    await backFromPlayback(page);
    await expect(page.locator('.detail-hero')).toBeVisible();
    // Give the cancelled readiness timer a chance to run.
    await page.waitForTimeout(350);
    await expect(video).toHaveAttribute('data-test-play-attempts', '1');
    await expect(
        page.getByRole('button', { name: 'Retry playback' })
    ).toHaveCount(0);
});

test('a non-transient play rejection waits for manual Play and clears the recovered warning', async ({
    page,
}) => {
    const video = await movie(page, 'NotAllowedError');
    await expect(
        page.getByRole('button', { name: 'Retry playback' })
    ).toBeVisible();
    await expect(video).toHaveAttribute('data-test-play-attempts', '1');
    await page.locator('[data-focus="player-toggle"]').click();
    await expect
        .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime))
        .toBeGreaterThan(0.1);
    await expect(video).toHaveAttribute('data-test-play-attempts', '2');
    await expect(video).toHaveAttribute('data-test-loads', '2');
    await expect(
        page.getByRole('button', { name: 'Retry playback' })
    ).toHaveCount(0);
});

for (const outcome of ['held', 'failed'] as const) {
    test(`selecting a new live channel retires the previous native retry: ${outcome}`, async ({
        page,
    }) => {
        await start(page);
        await addSource(page, 'stalker');
        const video = await prepareLiveMedia(page);
        await video.evaluate((v: HTMLVideoElement) => {
            const original = v.play.bind(v);
            Object.defineProperty(v, 'readyState', {
                configurable: true,
                get: () => 0,
            });
            let attempts = 0;
            let firstSource = '';
            const source = () =>
                v.getAttribute('src') ??
                v.querySelector('source')?.getAttribute('src');
            v.play = () => {
                v.setAttribute('data-test-play-attempts', String(++attempts));
                if (attempts === 1) {
                    firstSource = source() ?? '';
                    return Promise.reject(
                        new DOMException('Synthetic interruption', 'AbortError')
                    );
                }
                if (source() === firstSource)
                    return Promise.reject(
                        new DOMException(
                            'Synthetic old failure',
                            'NotSupportedError'
                        )
                    );
                return original();
            };
        });
        await page.locator('.channel').first().click();
        await expect(video).toHaveAttribute('data-test-play-attempts', '1');
        const original = await page
            .locator('video[src], video source')
            .getAttribute('src');
        await expect
            .poll(async () => Number(await video.getAttribute('data-loads')))
            .toBeGreaterThan(0);
        const loads = await video.getAttribute('data-loads');
        if (!original || loads === null)
            throw new Error('Missing synthetic media state');
        let release: () => void = () => undefined;
        const held = new Promise<void>((resolve) => {
            release = resolve;
        });
        let received = false;
        let shouldFail = outcome === 'failed';
        await page.route(`${backend}/stalker?**`, async (route) => {
            if (
                new URL(route.request().url()).searchParams.get('action') !==
                'create_link'
            )
                return route.fallback();
            if (!received) {
                received = true;
                await held;
            }
            if (shouldFail)
                return route.fulfill({ status: 503, body: 'Unavailable' });
            return route.fallback();
        });
        try {
            await page.locator('.channel').nth(1).click();
            await expect.poll(() => received).toBe(true);
            const warning = page.getByRole('alert');
            if (shouldFail) {
                release();
                await expect(warning).toContainText('could not be resolved');
            }

            // The obsolete native attempt is now eligible to retry. In the
            // failing version it runs even though the viewer selected B.
            await video.evaluate((v) =>
                Object.defineProperty(v, 'readyState', {
                    configurable: true,
                    get: () => 2,
                })
            );
            await page.waitForTimeout(400);
            expect(await video.getAttribute('data-test-play-attempts')).toBe(
                '1'
            );
            await video.evaluate((v) =>
                Reflect.deleteProperty(v, 'readyState')
            );
            await expect(video).toHaveAttribute('data-loads', loads);
            await expect(
                page.locator('video[src], video source')
            ).toHaveAttribute('src', original);

            if (shouldFail) {
                await expect(warning).toContainText('could not be resolved');
                shouldFail = false;
                await page
                    .getByRole('button', { name: 'Retry playback' })
                    .click();
            } else {
                release();
            }
            await expect(
                page.locator('video[src], video source')
            ).not.toHaveAttribute('src', original);
            await expect
                .poll(() =>
                    video.evaluate((v: HTMLVideoElement) => v.currentTime)
                )
                .toBeGreaterThan(0.1);
            await expect(video).toHaveAttribute('data-test-play-attempts', '2');
            await expect(
                page.getByRole('button', { name: 'Retry playback' })
            ).toHaveCount(0);
        } finally {
            release();
        }
    });
}
