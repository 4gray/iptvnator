/** Focused manual-player-menu check on a debug APK; no system Overview required.
 * ANDROID_HOME=/path/to/sdk node tv-shell/tests/android-player-menu-native.mjs emulator-5554
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _android, expect } from '@playwright/test';

const serial = process.argv[2];
assert.ok(serial?.startsWith('emulator-') && process.env.ANDROID_HOME);
const adb = (...args) => execFileSync(join(process.env.ANDROID_HOME, 'platform-tools/adb'),
    ['-s', serial, ...args], { encoding: 'utf8', timeout: 20000 });
const app = 'com.fourgray.iptvnator';
const activity = () => adb('shell', 'dumpsys', 'activity', 'activities')
    .split('\n').find(line => line.includes('topResumedActivity')) || '';
const directory = mkdtempSync(join(tmpdir(), 'iptvnator-player-menu-'));
let device;
let page;
let initiallyEnabled;
let port;
const checkbox = () => adb('exec-out', 'uiautomator', 'dump', '--compressed', '/dev/tty')
    .match(/<node [^>]*resource-id="com\.fourgray\.iptvnator:id\/native_playback"[^>]*>/)?.[0];
function tapCheckbox() {
    const [left, top, right, bottom] = checkbox().match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/).slice(1).map(Number);
    adb('shell', 'input', 'tap', String((left + right) / 2), String((top + bottom) / 2));
}
async function setEnabled(enabled) {
    await page.evaluate(() => window.TvShell.postMessage('["openSettings","playback"]'));
    await expect.poll(activity).toContain('.ui.SettingsActivity');
    await expect.poll(checkbox).toBeDefined();
    if (checkbox().includes('checked="true"') !== enabled) tapCheckbox();
    await expect.poll(() => checkbox()?.includes('checked="true"')).toBe(enabled);
    adb('shell', 'input', 'keyevent', '4');
    await expect.poll(activity).toContain('.ui.MainActivity');
    await expect.poll(() => page.evaluate(() => window.iptvnatorAndroidPlaybackEnabled)).toBe(enabled);
}
const server = createServer();
try {
    const file = join(directory, 'synthetic.mp4');
    execFileSync('ffmpeg', ['-nostdin', '-loglevel', 'error', '-f', 'lavfi', '-i',
        'testsrc2=size=320x180:rate=25', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
        '-t', '45', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', 'faststart', file]);
    const data = readFileSync(file);
    server.on('request', (req, res) => {
        const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '');
        const start = Number(range?.[1] || 0);
        const end = range?.[2] ? Math.min(Number(range[2]), data.length - 1) : data.length - 1;
        res.writeHead(range ? 206 : 200, {
            'Content-Type': 'video/mp4', 'Access-Control-Allow-Origin': '*',
            'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1,
            ...(range ? { 'Content-Range': `bytes ${start}-${end}/${data.length}` } : {}),
        });
        res.end(data.subarray(start, end + 1));
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    port = server.address().port;
    adb('reverse', `tcp:${port}`, `tcp:${port}`);
    adb('shell', 'am', 'start', '-n', `${app}/org.tvshell.iptvnator.ui.MainActivity`);
    device = (await _android.devices({ omitDriverInstall: true })).find(d => d.serial() === serial);
    assert.ok(device);
    page = await (await device.webView({ pkg: app })).page();
    page.setDefaultTimeout(20000);
    initiallyEnabled = await page.evaluate(() => window.iptvnatorAndroidPlaybackEnabled === true);
    await setEnabled(false);
    await page.goto(new URL('/', page.url()).href);
    await page.getByRole('button', { name: 'Add source', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('radio', { name: /Raw m3u text/i }).click();
    await dialog.getByLabel('Insert m3u(8) playlist as text').fill(
        `#EXTM3U\n#EXTINF:-1,Synthetic menu video\nhttp://127.0.0.1:${port}/synthetic.mp4`
    );
    await dialog.getByRole('button', { name: 'Add source', exact: true }).click();
    await page.locator('[data-test-id="channel-item"]').filter({ hasText: 'Synthetic menu video' }).click();
    const stage = page.locator('app-web-player-view');
    await expect.poll(() => stage.locator('video').evaluate(video => video.currentTime)).toBeGreaterThan(0.5);
    await expect(stage.locator('app-playback-diagnostic-panel')).toHaveCount(0);
    const trigger = stage.locator('[data-tv-player-menu]');
    await trigger.click();
    await page.locator('[data-test-id="android-enable-built-in"]').click();
    await expect.poll(activity).toContain('.ui.SettingsActivity');
    await expect.poll(checkbox).toContain('focused="true"');
    assert.ok(checkbox().includes('checked="false"'));
    tapCheckbox();
    await expect.poll(checkbox).toContain('checked="true"');
    adb('shell', 'input', 'keyevent', '4');
    await expect.poll(activity).toContain('.ui.MainActivity');
    await trigger.click();
    await page.locator('[data-tv-native-playback]').click();
    await expect.poll(activity).toContain('.ui.NativePlayerActivity');
    await expect(stage.locator('video')).toHaveCount(0);
    await page.evaluate(() => window.addEventListener('iptvnator:android-playback-result', e => {
        window.__menuNativeResult = e.detail.result;
    }, { once: true }));
    const pid = adb('shell', 'pidof', app).trim();
    await expect.poll(() => adb('shell', 'dumpsys', 'audio').split('\n').some(line =>
        line.includes('type:android.media.AudioTrack') && line.includes(`/${pid} state:started`)
    ), { timeout: 10000 }).toBe(true);
    adb('shell', 'input', 'keyevent', '4');
    await expect.poll(activity).toContain('.ui.MainActivity');
    await expect(trigger).toBeFocused();
    await expect.poll(() => page.evaluate(() => window.__menuNativeResult?.positionMs)).toBeGreaterThan(0);
    await stage.getByRole('button', { name: 'Return to web player', exact: true }).click();
    await expect(stage.locator('video')).toBeAttached();
    console.log('PASS Android menu: successful video, settings focus, explicit Media3 start, audio, Back, position and web return');
} catch (error) {
    console.error(error);
    throw error;
} finally {
    if (page && initiallyEnabled !== undefined) await setEnabled(initiallyEnabled);
    await device?.close();
    if (port) adb('reverse', '--remove', `tcp:${port}`);
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    rmSync(directory, { recursive: true, force: true });
}
