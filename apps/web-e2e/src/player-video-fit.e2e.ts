import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from './fixtures';
import sharp from 'sharp';
import {
    importPlaylist,
    selectPlayer,
    serveClip,
    startClip,
} from './player-settings-panel.fixture';

test.use({ serviceWorkers: 'block' });

for (const player of ['HTML5 video player', 'Video.js player', 'ArtPlayer']) {
    test(`${player} remembers image fit across channels and reloads`, async ({
        page,
    }) => {
        await serveClip(page);
        await selectPlayer(page, player);
        await importPlaylist(page, true);
        const { view, video } = await startClip(page);
        const settings = view.locator(
            '[data-test-id="player-controls-settings-button"]'
        );
        const close = view.locator('[data-test-id="player-settings-close"]');
        await settings.click();
        await view.locator('[data-video-fit="stretch"]').click();
        await close.click();
        await page
            .locator('[data-test-id="channel-item"]')
            .filter({ hasText: 'Second Clip' })
            .click();
        await expect
            .poll(() => video.evaluate((el: HTMLVideoElement) => el.currentSrc))
            .toContain('/second.mp4');
        await expect(video).toHaveCSS('object-fit', 'fill');
        await page.reload();
        await startClip(page);
        await expect(video).toHaveCSS('object-fit', 'fill');
        await settings.click();
        await expect(
            view.locator('[data-video-fit="stretch"]')
        ).toHaveAttribute('aria-checked', 'true');
        await view.locator('[data-video-fit="original"]').click();
        await close.click();
        await page.reload();
        await startClip(page);
        await settings.click();
        await expect(
            view.locator('[data-video-fit="original"]')
        ).toHaveAttribute('aria-checked', 'true');
    });

    test(`${player}: fit modes follow viewport and survive fullscreen`, async ({
        page,
    }) => {
        await serveClip(page);
        await selectPlayer(page, player);
        await importPlaylist(page);
        const { view, video } = await startClip(page);
        const settings = view.locator(
            '[data-test-id="player-controls-settings-button"]'
        );
        const closeSettings = view.locator(
            '[data-test-id="player-settings-close"]'
        );
        await settings.click();
        await expect(
            view.locator('[data-video-fit="original"]')
        ).toHaveAttribute('aria-checked', 'true');
        await closeSettings.click();
        // HTML5 video has a transparent baseline; use black behind synthetic pillarboxes.
        await video.evaluate((el: HTMLVideoElement) => {
            el.style.backgroundColor = 'black';
        });
        const initial = await video.evaluate(
            (el: HTMLVideoElement) => el.style.cssText
        );
        // Replace only this test's media with a 16:9 synthetic chart.
        await video.evaluate(async (el: HTMLVideoElement) => {
            const canvas = document.createElement('canvas');
            canvas.width = 1600;
            canvas.height = 900;
            const ctx = canvas.getContext('2d')!;
            ctx.fillStyle = '#00ff00';
            ctx.fillRect(0, 0, 1600, 900);
            ctx.fillStyle = '#ff0000';
            ctx.fillRect(0, 0, 1600, 80);
            ctx.fillRect(0, 820, 1600, 80);
            ctx.fillStyle = '#0000ff';
            ctx.fillRect(0, 80, 80, 740);
            ctx.fillRect(1520, 80, 80, 740);
            el.srcObject = canvas.captureStream(1);
            el.muted = true;
            const presented = new Promise<void>((resolve) =>
                el.requestVideoFrameCallback(() => resolve())
            );
            await el.play();
            ctx.fillRect(1520, 80, 80, 740);
            await presented;
            el.pause();
        });
        for (const width of [2560, 3840, 1280]) {
            await page.setViewportSize({ width, height: 1080 });
            await view.evaluate((el, w) => {
                Object.assign((el as HTMLElement).style, {
                    position: 'fixed',
                    inset: '0',
                    width: `${w}px`,
                    height: '1080px',
                    zIndex: '999',
                });
            }, width);
            for (const [name, value] of [
                ['Fill (crop)', 'cover'],
                ['Stretch', 'fill'],
            ] as const) {
                await settings.click();
                await page.getByRole('radio', { name, exact: true }).click();
                await expect(video).toHaveCSS('object-fit', value);
                await expect(
                    page.getByRole('radio', { name, exact: true })
                ).toHaveAttribute('aria-checked', 'true');
                await closeSettings.click();
                const geometry = await video.evaluate(
                    (el: HTMLVideoElement) => ({
                        width: el.clientWidth,
                        height: el.clientHeight,
                        sourceWidth: el.videoWidth,
                        sourceHeight: el.videoHeight,
                    })
                );
                expect(geometry.width).toBeGreaterThan(0);
                expect(geometry.height).toBeGreaterThan(0);
                expect(geometry.sourceWidth).toBe(1600);
                expect(geometry.width / geometry.height).toBeCloseTo(
                    width / 1080,
                    1
                );
                // Hide chrome only while sampling actual rasterized video pixels.
                await page
                    .addStyleTag({
                        content:
                            'app-player-controls { visibility: hidden !important; }',
                    })
                    .then(async (style) => {
                        const { data, info } = await sharp(
                            await video.screenshot()
                        )
                            .removeAlpha()
                            .raw()
                            .toBuffer({ resolveWithObject: true });
                        const at = (x: number, y: number) => [
                            ...data.subarray(
                                (y * info.width + x) * info.channels,
                                (y * info.width + x) * info.channels + 3
                            ),
                        ];
                        const top = at(
                            Math.floor(info.width / 2),
                            Math.floor(info.height * 0.02)
                        );
                        if (name === 'Fill (crop)' && width > 2000) {
                            expect(top[1]).toBeGreaterThan(200); // top red border cropped away
                            expect(top[0]).toBeLessThan(30);
                        } else if (name === 'Stretch') {
                            expect(top[0]).toBeGreaterThan(200); // source edge retained, distorted to viewport
                            expect(top[1]).toBeLessThan(30);
                        }
                        await style.evaluate((el) => el.remove());
                    });
                await view.hover();
                await view
                    .getByRole('button', {
                        name: 'Enter fullscreen',
                        exact: true,
                    })
                    .click();
                await expect
                    .poll(() =>
                        page.evaluate(() => !!document.fullscreenElement)
                    )
                    .toBe(true);
                await expect(video).toHaveCSS('object-fit', value);
                await view.hover();
                await view
                    .getByRole('button', {
                        name: 'Exit fullscreen',
                        exact: true,
                    })
                    .click();
                await expect
                    .poll(() =>
                        page.evaluate(() => !!document.fullscreenElement)
                    )
                    .toBe(false);
                await expect(video).toHaveCSS('object-fit', value);
            }
        }
        await settings.focus();
        await page.keyboard.press('Enter');
        await page.getByRole('radio', { name: 'Fit', exact: true }).click();
        await expect(
            page.getByRole('radio', { name: 'Fit', exact: true })
        ).toHaveAttribute('aria-checked', 'true');
        await closeSettings.click();
        expect(
            await video.evaluate((el: HTMLVideoElement) => el.style.cssText)
        ).toBe(initial);
        // Original keeps every source edge, with black pillarboxing on this viewport.
        await page.setViewportSize({ width: 2560, height: 1080 });
        await view.evaluate((el) =>
            Object.assign((el as HTMLElement).style, {
                width: '2560px',
                height: '1080px',
            })
        );
        const style = await page.addStyleTag({
            content: 'app-player-controls { visibility: hidden !important; }',
        });
        const { data, info } = await sharp(await video.screenshot())
            .removeAlpha()
            .raw()
            .toBuffer({ resolveWithObject: true });
        const pixel = (x: number, y: number) => [
            ...data.subarray(
                (y * info.width + x) * info.channels,
                (y * info.width + x) * info.channels + 3
            ),
        ];
        expect(Math.max(...pixel(5, Math.floor(info.height / 2)))).toBeLessThan(
            30
        );
        expect(pixel(Math.floor(info.width / 2), 5)[0]).toBeGreaterThan(200);
        await style.evaluate((el) => el.remove());
        if (
            process.env['IPTVNATOR_CAPTURE_VIDEO_FIT'] === '1' &&
            player === 'HTML5 video player'
        ) {
            const folder = resolve(
                __dirname,
                '../../../dist/screenshots/video-fit'
            );
            mkdirSync(folder, { recursive: true });
            await video.evaluate(async (el: HTMLVideoElement) => {
                const canvas = document.createElement('canvas');
                canvas.width = 1600;
                canvas.height = 900;
                const ctx = canvas.getContext('2d')!;
                const gradient = ctx.createLinearGradient(0, 0, 1600, 900);
                gradient.addColorStop(0, '#102f45');
                gradient.addColorStop(1, '#367e87');
                ctx.fillStyle = gradient;
                ctx.fillRect(0, 0, 1600, 900);
                ctx.strokeStyle = '#ffffff22';
                ctx.lineWidth = 1;
                for (let x = 0; x <= 1600; x += 100) {
                    ctx.beginPath();
                    ctx.moveTo(x, 0);
                    ctx.lineTo(x, 900);
                    ctx.stroke();
                }
                for (let y = 0; y <= 900; y += 100) {
                    ctx.beginPath();
                    ctx.moveTo(0, y);
                    ctx.lineTo(1600, y);
                    ctx.stroke();
                }
                ctx.fillStyle = '#f1ca86';
                ctx.beginPath();
                ctx.arc(680, 420, 180, 0, Math.PI * 2);
                ctx.fill();
                ctx.strokeStyle = '#ffffffcc';
                ctx.lineWidth = 6;
                ctx.strokeRect(24, 24, 1552, 852);
                ctx.fillStyle = '#ffffff';
                ctx.font = '32px sans-serif';
                ctx.fillText('IPTVnator · Image framing', 80, 110);
                ctx.font = '22px sans-serif';
                ctx.fillText('Synthetic 16:9 test image', 80, 810);
                el.srcObject = canvas.captureStream(1);
                el.muted = true;
                const presented = new Promise<void>((resolve) =>
                    el.requestVideoFrameCallback(() => resolve())
                );
                await el.play();
                ctx.fillRect(80, 835, 120, 4);
                await presented;
                el.pause();
            });
            await page.setViewportSize({ width: 1440, height: 900 });
            await view.evaluate((el) =>
                Object.assign((el as HTMLElement).style, {
                    width: '1440px',
                    height: '900px',
                })
            );
            for (const [mode, label] of [
                ['original', 'Fit'],
                ['crop', 'Fill (crop)'],
                ['stretch', 'Stretch'],
            ] as const) {
                await settings.click();
                await page
                    .getByRole('radio', { name: label, exact: true })
                    .click();
                await expect(
                    view.locator(`[data-video-fit="${mode}"]`)
                ).toHaveAttribute('aria-checked', 'true');
                await view
                    .locator('app-player-settings-panel')
                    .evaluate(async (el) => {
                        await Promise.all(
                            el
                                .getAnimations({ subtree: true })
                                .map((animation) => animation.finished)
                        );
                    });
                await page.screenshot({ path: `${folder}/${mode}-dark.png` });
                await closeSettings.click();
            }
            await page.evaluate(() => {
                document.body.classList.remove('dark-theme');
                document.body.classList.add('light-theme');
            });
            await settings.click();
            await expect(
                view.locator('app-player-settings-panel')
            ).toBeVisible();
            await view
                .locator('app-player-settings-panel')
                .evaluate(async (el) => {
                    await Promise.all(
                        el
                            .getAnimations({ subtree: true })
                            .map((animation) => animation.finished)
                    );
                });
            await page.screenshot({ path: `${folder}/stretch-light.png` });
            await closeSettings.click();
            await page.setViewportSize({ width: 540, height: 900 });
            await view.evaluate((el) =>
                Object.assign((el as HTMLElement).style, {
                    width: '540px',
                    height: '900px',
                })
            );
            await settings.click();
            await expect(
                view.locator('app-player-settings-panel')
            ).toBeVisible();
            await expect(view.locator('app-player-settings-panel')).toHaveClass(
                /player-settings--sheet/
            );
            await view
                .locator('app-player-settings-panel')
                .evaluate(async (el) => {
                    await Promise.all(
                        el
                            .getAnimations({ subtree: true })
                            .map((animation) => animation.finished)
                    );
                });
            await page.screenshot({ path: `${folder}/compact-light.png` });
            await closeSettings.click();
        }
    });
}

for (const [player, mode, toggle, fullscreenSelector] of [
    ['ArtPlayer', 'web', '.art-control-fullscreenWeb', '.art-fullscreen-web'],
    [
        'ArtPlayer',
        'native',
        '.art-control-fullscreen',
        '.art-video-player:fullscreen',
    ],
    [
        'Video.js player',
        'native',
        '.vjs-fullscreen-control',
        '.video-js:fullscreen',
    ],
] as const) {
    test(`${player} vendor ${mode} fullscreen keeps selected image fit`, async ({
        page,
    }) => {
        await serveClip(page);
        await selectPlayer(page, player);
        const sharedControls = page.getByRole('switch', {
            name: /Unified controls for web players/,
        });
        await expect(sharedControls).toBeChecked();
        await sharedControls.click();
        await expect(sharedControls).not.toBeChecked();
        const save = page.getByRole('button', {
            name: 'Save changes',
            exact: true,
        });
        await save.click();
        await expect(save).toBeHidden();
        await importPlaylist(page);
        await page
            .locator('[data-test-id="channel-item"]')
            .filter({ hasText: 'Settings Clip' })
            .click();
        const view = page.locator('app-web-player-view');
        await expect(view.locator('video')).toBeAttached();
        const baseline = await view
            .locator('video')
            .evaluate((video) => getComputedStyle(video).objectFit);
        for (const [label, expected] of [
            ['Fill (crop)', 'cover'],
            ['Stretch', 'fill'],
        ] as const) {
            await view
                .locator('[data-test-id="player-controls-video-fit"]')
                .click();
            await page
                .getByRole('menuitemradio', { name: label, exact: true })
                .click();
            await expect(view.locator('video')).toHaveCSS(
                'object-fit',
                expected
            );
            await view.hover();
            await page.locator(toggle).click();
            await expect(
                page.locator(fullscreenSelector).locator('video')
            ).toHaveCSS('object-fit', expected);
            if (mode === 'web')
                expect(
                    await page
                        .locator(fullscreenSelector)
                        .evaluate(
                            (player) => player.parentElement === document.body
                        )
                ).toBe(true);
            const fullscreen = page.locator(fullscreenSelector);
            const fit = fullscreen.locator(
                '[data-test-id="player-controls-video-fit"]'
            );
            await expect(fit).toHaveCSS('color', 'rgb(181, 153, 255)');
            await fit.click();
            await page
                .getByRole('menuitemradio', { name: 'Fit', exact: true })
                .click();
            await expect(fullscreen.locator('video')).toHaveCSS(
                'object-fit',
                baseline
            );
            await fit.click();
            await page
                .getByRole('menuitemradio', { name: label, exact: true })
                .click();
            await expect(fullscreen.locator('video')).toHaveCSS(
                'object-fit',
                expected
            );
            await fullscreen.hover();
            await page.locator(toggle).click();
            await expect(page.locator(fullscreenSelector)).toHaveCount(0);
            await expect(view.locator('video')).toHaveCSS(
                'object-fit',
                expected
            );
        }
    });
}
