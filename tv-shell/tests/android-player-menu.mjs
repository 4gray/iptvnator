/** Browser coverage of Android Shell's manual player menu using a synthetic bridge.
 * Run the TV shell dev server, then: node tv-shell/tests/android-player-menu.mjs
 */
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { chromium, expect } from '@playwright/test';

const url = process.env.TVSHELL_URL || 'http://127.0.0.1:43330';
const shots = process.env.TVSHELL_SHOTS || '/tmp/iptvnator-android-player-menu';
mkdirSync(shots, { recursive: true });
const browser = await chromium.launch();
try {
    for (const [layout, width] of [['tv', 1280], ['touch', 390]]) {
        const context = await browser.newContext({ viewport: { width, height: 800 }, hasTouch: layout === 'touch', colorScheme: layout === 'tv' ? 'dark' : 'light' });
        const page = await context.newPage();
        page.setDefaultTimeout(15000);
        await page.addInitScript((touch) => {
            window.__tvShellTouchLayout = touch;
            window.iptvnatorAndroidPlaybackEnabled = false;
            window.__playerMenuCommands = [];
            window.TvShell = {
                postMessage(message) {
                    const command = JSON.parse(message);
                    window.__playerMenuCommands.push(command);
                    if (command[0] === 'checkExternalPlayback') {
                        queueMicrotask(() => window.dispatchEvent(new CustomEvent('iptvnator:android-external-playback', {
                            detail: { id: command[1], available: true },
                        })));
                    }
                },
            };
        }, layout === 'touch');
        await page.goto(url + '/workspace/sources');
        await page.getByRole('button', { name: 'Add M3U', exact: true }).click();
        const dialog = page.getByRole('dialog');
        await dialog.getByRole('radio', { name: /Raw m3u text/i }).click();
        await dialog.getByLabel('Insert m3u(8) playlist as text').fill(
            '#EXTM3U\n#EXTINF:-1,Synthetic video\nhttp://127.0.0.1:43331/movie/user/pass/clip.webm'
        );
        await dialog.getByRole('button', { name: 'Add source', exact: true }).click();
        await page.locator('[data-test-id="channel-item"]').filter({ hasText: 'Synthetic video' }).click();
        const stage = page.locator('app-web-player-view');
        const video = stage.locator('video');
        await expect(video).toBeVisible();
        await video.evaluate(element => { element.loop = true; element.playbackRate = 0.1; return element.play(); });
        await expect.poll(() => video.evaluate(element => element.currentTime)).toBeGreaterThan(0.1);
        await expect(stage.locator('app-playback-diagnostic-panel')).toHaveCount(0);
        const trigger = stage.locator('[data-tv-player-menu]');
        if (layout === 'touch') await trigger.tap();
        else await trigger.click();
        const backdrop = page.locator('.cdk-overlay-backdrop');
        if (layout === 'touch') await backdrop.tap({ position: { x: 8, y: 200 } });
        else await backdrop.click({ position: { x: 8, y: 200 } });
        await page.mouse.move(0, 0);
        await expect(trigger).toBeHidden({ timeout: 8000 });
        await video.evaluate(element => element.parentElement.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse' })));
        await trigger.click();
        await expect(page.locator('[data-test-id="android-enable-built-in"]')).toBeVisible();
        const external = page.locator('[data-test-id="android-choose-player"]');
        await expect(external).toBeEnabled();
        await expect(page.getByRole('menu')).toBeVisible();
        await page.getByRole('menu').screenshot({ animations: 'disabled', path: `${shots}/${layout}-menu-panel.png` });
        await page.screenshot({ animations: 'disabled', path: `${shots}/${layout}-menu.png` });
        await external.click();
        assert.ok(await page.evaluate(() => window.__playerMenuCommands.some(c => c[0] === 'chooseExternalPlayback')));
        await trigger.click();
        await page.locator('[data-test-id="android-enable-built-in"]').click();
        assert.ok(await page.evaluate(() => window.__playerMenuCommands.some(c => c[0] === 'openSettings' && c[1] === 'playback')));
        await page.evaluate(() => {
            window.iptvnatorAndroidPlaybackEnabled = true;
            window.dispatchEvent(new Event('iptvnator:android-playback-availability'));
        });
        assert.equal(await page.evaluate(() => window.__playerMenuCommands.some(c => c[0] === 'playNative')), false);
        await trigger.click();
        await expect(page.locator('[data-tv-native-playback]')).toBeEnabled();
        await page.keyboard.press('Escape');
        if (layout === 'tv') {
            await video.focus();
            await page.keyboard.press('f');
            await expect.poll(() => stage.evaluate(element => document.fullscreenElement === element)).toBe(true);
            await video.focus();
            await page.mouse.move(0, 0);
            await expect(trigger).toBeHidden({ timeout: 8000 });
            await page.evaluate(() => window.__tvShell.menu());
            await expect(page.locator('[data-tv-native-playback]')).toBeFocused();
            await page.screenshot({ path: `${shots}/tv-fullscreen-menu.png` });
            await page.keyboard.press('Escape');
            await expect(trigger).toBeFocused();
            assert.equal(await page.evaluate(() => !!document.fullscreenElement), true);
        } else {
            await stage.getByRole('button', { name: 'Enter fullscreen', exact: true }).click();
            await expect.poll(() => stage.evaluate(element => document.fullscreenElement === element)).toBe(true);
            await expect(trigger.locator('.android-player-menu__label')).toBeHidden();
            const title = await stage.locator('.player-controls__title-primary').boundingBox();
            const button = await trigger.boundingBox();
            assert.ok(title && button && title.x + title.width <= button.x,
                'The fullscreen title must leave space for the compact player menu.');
        }
        await trigger.click();
        await page.locator('[data-tv-native-playback]').click();
        await expect.poll(() => page.evaluate(() => window.__playerMenuCommands.some(c => c[0] === 'playNative'))).toBe(true);
        await expect(video).toHaveCount(0);
        const nativeId = await page.evaluate(() => window.__playerMenuCommands.findLast(c => c[0] === 'playNative')[1]);
        await page.evaluate(id => window.dispatchEvent(new CustomEvent('iptvnator:android-playback-result', {
            detail: { id, result: { positionMs: 2000, durationMs: 10000 } },
        })), nativeId);
        await expect(trigger).toBeFocused();
        await context.close();
        console.log(`PASS ${layout}: successful playback, chooser, settings, Media3 handoff and focus`);
    }
} finally {
    await browser.close();
}
