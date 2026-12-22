import { expect, type Page, test } from '@playwright/test';
import { addSource, backFromPlayback, nav, start } from './helpers';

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
