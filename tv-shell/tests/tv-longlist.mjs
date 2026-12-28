/**
 * Virtual-scroll channel list: Down must keep moving through 180 channels,
 * and the player controls must be reachable from the picture.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const { chromium, expect } = require('@playwright/test');
const args = process.argv.slice(2);
const opt = (name, def) => {
    const i = args.indexOf(name);
    return i === -1 ? def : args[i + 1];
};
const SHOTS = opt('--shots', join(dirname(fileURLToPath(import.meta.url)), 'shots'));

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, hasTouch: true });
page.on('console', (m) => { if (m.text().startsWith('[tvshell] bridge')) console.log('  ' + m.text()); });
let failures = 0;
const check = (c, m) => { if (!c) failures++; console.log((c ? '  ✓ ' : '  ✗ ') + m); };

await page.goto('http://127.0.0.1:43330/workspace/sources', { waitUntil: 'networkidle' });
await page.waitForTimeout(800);
await page.getByRole('button', { name: /Add M3U/i }).click();
await page.waitForTimeout(600);
const dialog = page.locator('mat-dialog-container');
await dialog.locator('input').nth(0).fill('http://127.0.0.1:43331/sample.m3u');
await dialog.getByRole('button', { name: /Add source/i }).click();
await page.waitForTimeout(2500);

const focused = () => page.evaluate(() => window.__tvShell.state().active);
async function key(k, n = 1, delay = 130) { for (let i = 0; i < n; i++) { await page.keyboard.press(k); await page.waitForTimeout(delay); } return focused(); }

console.log('1. walk down the channel list');
// Get onto a channel row (explore the focus graph with the D-pad).
async function reach(re, keys = ['ArrowLeft', 'ArrowDown', 'ArrowRight', 'ArrowUp'], max = 60) {
    const tried = new Map();
    for (let i = 0; i < max; i++) {
        const f = await focused();
        if (f && re.test(f)) return f;
        const done = tried.get(f) || new Set();
        const next = keys.find((k) => !done.has(k)) || keys[i % keys.length];
        done.add(next);
        tried.set(f, done);
        await key(next);
    }
    return null;
}
let f = await focused();
console.log('  initial focus:', f);
f = await reach(/button\.channel-content/);
check(/channel-content/.test(f || ''), 'on a channel row: ' + f);
const numbers = [];
for (let i = 0; i < 70; i++) {
    f = await key('ArrowDown', 1, 140);
    const number = await page.evaluate(() => document.activeElement
        ?.querySelector('.channel-name')?.textContent?.trim().match(/^(\d+)\./)?.[1] ?? null);
    numbers.push(number === null ? null : Number(number));
}
const last = numbers.filter((n) => n !== null).pop();
console.log('  channel numbers visited:', numbers.filter((n, i) => i % 7 === 0).join(', '), '… last =', last);
check(last >= 60, 'Down scrolled through the virtual list past channel 60 (reached ' + last + ')');
const distinct = new Set(numbers.filter((n) => n !== null));
check(distinct.size >= 55, `${distinct.size} distinct channels reached in 70 presses`);
await page.screenshot({ path: join(SHOTS, 'longlist-down.png') });

console.log('2. walk back up');
for (let i = 0; i < 30; i++) f = await key('ArrowUp', 1, 120);
console.log('  after 30 Up:', f);
check(/channel-content/.test(f || ''), 'still on a channel row after Up');

console.log('3. play a channel, reach the player and its controls');
await key('Enter');
await page.waitForTimeout(2000);
const path = [];
for (let i = 0; i < 4; i++) path.push(((await key('ArrowRight')) || '∅').slice(0, 70));
console.log('  Right ×4:\n    ' + path.join('\n    '));
f = await focused();
const onVideo = /^video/.test(f || '');
check(onVideo, 'picture reachable with Right: ' + f);
if (onVideo) {
    // Left returns to the playing channel. On this touch-capable shell the
    // row's Favorite action is in More Actions, not a second inline button.
    const back = await key('ArrowLeft', 1, 300);
    const onPlaying = await page.evaluate(() => !!document.activeElement?.closest('.channel-list-item.active'));
    check(/channel-content/.test(back || '') && onPlaying, 'Left from the live picture returns to the playing channel: ' + back);
    const row = page.locator('.channel-list-item.active');
    const toggle = row.locator('.favorite-button[aria-pressed]');
    const menuButton = row.locator('.context-menu-button[aria-haspopup="menu"]');
    const menuFavorite = page.getByTestId('channel-toggle-favorite');
    const focusedMenuFavorite = () => menuFavorite.evaluate((el) => el === document.activeElement);
    await key('ArrowRight', 1, 300);
    await expect(menuButton).toBeFocused();
    const originalFavorite = await toggle.getAttribute('aria-pressed');
    check(originalFavorite === 'false' || originalFavorite === 'true', 'the playing channel exposes its Favorite state');
    async function toggleFavoriteWithRemote() {
        await key('Enter', 1, 300);
        await expect(menuFavorite).toBeVisible();
        for (let i = 0; i < 8 && !(await focusedMenuFavorite()); i++) await key('ArrowDown');
        await expect(menuFavorite).toBeFocused();
        await key('Enter', 1, 300);
        await expect(menuFavorite).not.toBeVisible();
        await expect(menuButton).toBeFocused();
    }
    await toggleFavoriteWithRemote();
    await expect(toggle).toHaveAttribute('aria-pressed', originalFavorite === 'true' ? 'false' : 'true');
    await toggleFavoriteWithRemote();
    await expect(toggle).toHaveAttribute('aria-pressed', originalFavorite);
    check(await toggle.getAttribute('aria-pressed') === originalFavorite &&
        await menuButton.evaluate((el) => el === document.activeElement),
        'Right and OK reach the Favorite action in the menu, toggle it, and restore both state and row focus');
    await key('Enter');
    await expect(menuFavorite).toBeVisible();
    for (let i = 0; i < 8 && !(await focusedMenuFavorite()); i++) await key('ArrowDown');
    await expect(menuFavorite).toBeFocused();
    await expect(menuFavorite).toBeEnabled();
    await key('Escape');
    // Closing the menu also restores D-pad focus without toggling Favorite.
    await expect(menuFavorite).toHaveCount(0);
    await expect(menuButton).toBeFocused();
    const again = await key('ArrowRight', 1, 300);
    check(/^video/.test(again || ''), 'Right from the row actions reaches the picture: ' + again);
}
if (onVideo) {
    const down = [];
    for (let i = 0; i < 3; i++) down.push(((await key('ArrowDown', 1, 300)) || '∅').slice(0, 80));
    console.log('  Down ×3 from the picture:\n    ' + down.join('\n    '));
    check(down.some((d) => /button/.test(d)), 'buttons reachable below the picture');
    await reach(/^video/, ['ArrowRight', 'ArrowUp']);
    const up = [];
    for (let i = 0; i < 3; i++) up.push(((await key('ArrowUp', 1, 300)) || '∅').slice(0, 80));
    console.log('  Up ×3 from the picture:\n    ' + up.join('\n    '));
    check(up.some((d) => /Copy stream URL|Copy diagnostics|Technical details/i.test(d)), 'the player error overlay actions are reachable');
    await reach(/Copy stream URL/i, ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']);
    await key('Enter');
    await page.waitForTimeout(500);
    await page.screenshot({ path: join(SHOTS, 'longlist-controls.png') });
}
console.log('4. external player prompt after the unsupported .ts source');
console.log('  state:', await page.evaluate(() => window.__tvShell.state()));

console.log('5. a playable source: OK on the picture fullscreens the player surface, not the bare video.js root');
// Back on a channel row, then straight up the list: the clip is its first entry.
f = await reach(/button\.channel-content/);
for (let i = 0; f && !/Playable clip/i.test(f) && i < 200; i++) {
    const before = f;
    f = await key('ArrowUp', 1, 120);
    if (f === before) {
        f = await key('ArrowUp', 1, 400); // virtual list: scroll, then look again
        if (f === before) break;
    }
}
check(!!f && /Playable clip/i.test(f), 'the playable mock channel is reachable: ' + f);
const clip = readFileSync(new URL('../../apps/web-e2e/src/fixtures/playback/episode.webm', import.meta.url));
await page.route('**/clip.webm', (route) => route.fulfill({ contentType: 'video/webm', body: clip }));
await key('Enter');
await page.waitForTimeout(2500);
f = await reach(/^video/, ['ArrowRight', 'ArrowUp'], 8);
const playable = !!f && (await page.evaluate(() => {
    const v = document.activeElement;
    return v.tagName === 'VIDEO' && !v.error && !(v.closest('.video-js') || v).classList.contains('vjs-error');
}));
check(playable, 'the playable mock channel is not in error: ' + f);
if (playable) {
    // video.js updates its hidden seek bar every 30 ms while a stream plays. Under shared controls the
    // app creates no control bar at all; with that off (kill switch) the TV layer drops the seek bar
    // and keeps the rest of the hidden bar and its plugins.
    const vjs = await page.evaluate(() => {
        const p = document.querySelector('.video-js') && document.querySelector('.video-js').player;
        const bar = p && p.getChild('ControlBar');
        return p ? {
            controls: p.controls(), bar: !!bar, children: bar ? bar.children().length : 0,
            progress: !!(bar && bar.getChild('ProgressControl')), progressEl: !!document.querySelector('.vjs-progress-control'),
        } : null;
    });
    check(!!vjs && !vjs.controls && (!vjs.bar || vjs.children > 0) && !vjs.progress && !vjs.progressEl,
        'the hidden video.js seek bar is gone, any remaining bar keeps its other controls: ' + JSON.stringify(vjs));
    await key('Enter', 1, 600);
    const fs = await page.evaluate(() => {
        const el = document.fullscreenElement;
        return el ? { tag: el.tagName.toLowerCase(), cls: String(el.className).slice(0, 60), hasDock: !!el.querySelector('app-player-controls'), hasVideo: !!el.querySelector('video'), isVjsRoot: el.classList.contains('video-js') } : null;
    });
    check(!!fs && fs.hasVideo && !fs.isVjsRoot, 'OK on the picture fullscreens the player surface: ' + JSON.stringify(fs));
    await page.evaluate(() => window.__tvShell.back());
    await page.waitForTimeout(400);
    check(await page.evaluate(() => !document.fullscreenElement), 'Back leaves fullscreen');
    // Back with the focus parked on the picture (not fullscreen) must leave the
    // video: it used to re-select the same video, so Back never reached the page.
    f = await reach(/^video/, ['ArrowRight', 'ArrowUp'], 8);
    if (/^video/.test(f || '')) {
        await page.evaluate(() => window.__tvShell.back());
        await page.waitForTimeout(300);
        const after = await focused();
        check(!!after && !/^video/.test(after), 'Back on the focused picture moves the focus off the video: ' + after);
    }
    const video = page.locator('app-vjs-player video');
    const dock = page.locator('.player-controls__bar');
    const visible = /player-controls__bar--visible/;
    await page.mouse.move(0, 0);
    await video.focus();
    await expect.poll(() => video.evaluate((media) => media.paused)).toBe(false);
    await expect(dock).not.toHaveClass(visible);
    const { x, y, width, height } = await video.boundingBox();
    await page.touchscreen.tap(x + width / 2, y + height / 2);
    await expect(dock).toHaveClass(visible);
    check(await video.evaluate((media) => !media.paused), 'touch reveals the hidden dock without pausing');
    await expect(dock).not.toHaveClass(visible);
    await video.focus();
    await key('ArrowDown');
    await expect(dock).toHaveClass(visible);
    check(await dock.evaluate((bar) => bar.contains(document.activeElement)),
        'Down from the picture enters the revealed dock');

    // Player#reset() (the raw MPEG-TS path) reads the bar's progress control: it must still work.
    const reset = await page.evaluate(() => {
        const p = document.querySelector('.video-js') && document.querySelector('.video-js').player;
        try {
            if (!p) return 'no player';
            // Player#reset() runs at once only on a paused player; playing, it waits for play()
            // and swallows any error.
            p.pause();
            const paused = p.paused();
            p.reset();
            return paused ? 'ok' : 'not paused';
        } catch (e) {
            return String(e);
        }
    });
    check(reset === 'ok', 'video.js still resets without its seek bar: ' + reset);
}
console.log(failures ? `${failures} check(s) failed` : 'all checks passed');
process.exitCode = failures ? 1 : 0;
await browser.close();
