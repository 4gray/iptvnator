/** Run against a debug APK on a disposable Android emulator with ffmpeg. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, expect } from '@playwright/test';

const serial = process.argv[2];
assert.ok(
    serial?.startsWith('emulator-') && process.env.ANDROID_HOME,
    'Set ANDROID_HOME and pass a dedicated emulator serial.'
);
const app = 'org.tvshell.iptvnator';
const adb = (...args) =>
    execFileSync(
        join(process.env.ANDROID_HOME, 'platform-tools/adb'),
        ['-s', serial, ...args],
        { encoding: 'utf8', timeout: 20000 }
    );
const topActivity = () =>
    adb('shell', 'dumpsys', 'activity', 'activities')
        .split('\n')
        .find((line) => /(?:topResumedActivity|mResumedActivity)/.test(line));
const temp = mkdtempSync(join(tmpdir(), 'iptvnator-stalker-media3-'));
const channel = {
    id: '101',
    name: `Synthetic ITV ${randomUUID().slice(0, 8)}`,
    number: '1',
    tv_genre_id: '10',
    cmd: 'ffrt4://ch/101',
    use_http_tmp_link: '1',
    use_load_balancing: '0',
};

function readRecentTimestamp({ playlistId, channelId }) {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open('iptvnator');
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
            const db = request.result;
            const playlist = db
                .transaction('playlists')
                .objectStore('playlists')
                .get(playlistId);
            db.close();
            playlist.onerror = () => reject(playlist.error);
            playlist.onsuccess = () => {
                const recent = playlist.result?.recentlyViewed?.find(
                    (item) => item.id === channelId
                );
                resolve(new Date(recent?.added_at ?? 0).getTime());
            };
        };
    });
}

let lease = 0;
let nextLinkPlays = false;
let media;
const requestedLeases = new Map();
const server = createServer((request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    if (url.pathname === '/stream.mp4') {
        const mediaLease = Number(url.searchParams.get('lease'));
        requestedLeases.set(
            mediaLease,
            (requestedLeases.get(mediaLease) ?? 0) + 1
        );
        response
            .writeHead(200, {
                'Content-Type': 'video/mp4',
                'Content-Length': media.length,
                'Access-Control-Allow-Origin': '*',
            })
            .end(media);
        return;
    }
    if (!url.pathname.endsWith('.php')) {
        response.writeHead(404).end();
        return;
    }
    const action = url.searchParams.get('action');
    const type = url.searchParams.get('type');
    let js = [];
    switch (action) {
        case 'get_genres_itv':
        case 'get_genres':
        case 'get_categories':
            js = [
                { id: '10', title: 'Synthetic category', alias: 'synthetic' },
            ];
            break;
        case 'get_all_channels':
        case 'get_ordered_list':
            js = {
                data: type === 'itv' ? [channel] : [],
                total_items: 1,
                max_page_items: 1,
            };
            break;
        case 'create_link': {
            lease += 1;
            const file = nextLinkPlays ? 'stream.mp4' : 'expired.mp4';
            nextLinkPlays = false;
            js = {
                cmd: `ffmpeg http://127.0.0.1:${server.address().port}/${file}?lease=${lease}`,
            };
            break;
        }
    }
    response
        .writeHead(200, { 'Content-Type': 'application/json' })
        .end(JSON.stringify({ js }));
});

let port;
let debugPort;
let browser;
try {
    const mp4 = join(temp, 'live.mp4');
    execFileSync('ffmpeg', [
        '-nostdin',
        '-loglevel',
        'error',
        '-f',
        'lavfi',
        '-i',
        'testsrc2=size=320x180:rate=25',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:sample_rate=48000',
        '-t',
        '12',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-movflags',
        '+faststart',
        mp4,
    ]);
    media = readFileSync(mp4);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = server.address().port;
    adb('reverse', `tcp:${port}`, `tcp:${port}`);
    adb('shell', 'am', 'start', '-W', '-n', `${app}/.ui.MainActivity`);
    let devtoolsSocket;
    await expect
        .poll(() => {
            const pid = adb('shell', `pidof ${app} || true`).trim();
            if (!pid) return false;
            devtoolsSocket = `webview_devtools_remote_${pid}`;
            return adb('shell', 'cat', '/proc/net/unix').includes(
                `@${devtoolsSocket}`
            );
        })
        .toBe(true);
    debugPort = adb(
        'forward',
        'tcp:0',
        `localabstract:${devtoolsSocket}`
    ).trim();
    browser = await chromium.connectOverCDP(
        `ws://127.0.0.1:${debugPort}/devtools/browser`,
        { noDefaults: true, isWebView: true }
    );
    const [page] = browser.contexts()[0].pages();
    assert.ok(page, 'The Android WebView page is unavailable.');
    page.setDefaultTimeout(20000);
    await page.waitForFunction(
        () =>
            window.__tvShell &&
            window.iptvnatorAndroidPlaybackEnabled !== undefined
    );
    if (!(await page.evaluate(() => window.iptvnatorAndroidPlaybackEnabled))) {
        await page.evaluate(() =>
            window.TvShell.postMessage('["openSettings"]')
        );
        let checkbox;
        await expect
            .poll(() => {
                checkbox = adb(
                    'exec-out',
                    'uiautomator',
                    'dump',
                    '--compressed',
                    '/dev/tty'
                ).match(
                    /<node [^>]*resource-id="org\.tvshell\.iptvnator:id\/native_playback"[^>]*>/
                )?.[0];
                return checkbox;
            })
            .toBeDefined();
        const [left, top, right, bottom] = Array.from(
            checkbox.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/).slice(1),
            Number
        );
        adb(
            'shell',
            'input',
            'tap',
            String((left + right) / 2),
            String((top + bottom) / 2)
        );
        adb('shell', 'input', 'keyevent', 'KEYCODE_BACK');
        await page.waitForFunction(
            () => window.iptvnatorAndroidPlaybackEnabled === true
        );
    }

    await page.goto(new URL('/', page.url()).href);
    await page.getByRole('button', { name: 'Add playlist' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('radio', { name: /Stalker portal/i }).click();
    await dialog.locator('input#title').fill('Synthetic Media3 portal');
    await dialog
        .locator('input#portalUrl')
        .fill(`http://127.0.0.1:${port}/portal.php`);
    await dialog.locator('input#macAddress').fill('02:00:00:00:00:01');
    const add = dialog.getByRole('button', {
        name: 'Add playlist',
        exact: true,
    });
    await expect(add).toBeEnabled();
    await add.press('Enter');
    await page.waitForURL(/stalker.*vod/);
    const playlistId = new URL(page.url()).pathname.match(
        /\/stalker\/([^/]+)\//
    )?.[1];
    assert.ok(playlistId, 'The fixture should be in its Stalker playlist.');
    await page.getByRole('link', { name: /live|itv/i }).click();
    await page
        .locator('.category-item')
        .filter({ hasText: 'Synthetic category' })
        .click();
    const row = page
        .locator('[data-test-id="channel-item"]')
        .filter({ hasText: channel.name });
    await row.locator('.favorite-button').click();
    await expect(row.locator('.favorite-button mat-icon')).toHaveText(
        'favorite'
    );
    await expect(page.locator('mat-snack-bar-container')).toContainText(
        'Added to favorites'
    );

    const recover = async (label, rotate = false) => {
        const action = page.locator(
            'app-playback-diagnostic-panel [data-tv-native-playback]'
        );
        await expect(action).toBeVisible();
        const webLease = lease;
        nextLinkPlays = true;
        await page.evaluate(() => {
            window.__stalkerNativeResult = null;
            window.addEventListener(
                'iptvnator:android-playback-result',
                ({ detail }) => {
                    window.__stalkerNativeResult = detail.result;
                },
                { once: true }
            );
        });
        await action.click();
        await expect.poll(topActivity).toContain('.ui.NativePlayerActivity');
        await expect.poll(() => requestedLeases.has(webLease + 1)).toBe(true);
        assert.equal(
            lease,
            webLease + 1,
            'Media3 requires exactly one new portal link.'
        );
        if (rotate) {
            const pid = adb('shell', 'pidof', app).trim();
            await expect
                .poll(() => adb('shell', 'dumpsys', 'audio'))
                .toContain(`/${pid} state:started`);
            const lastCreate = () =>
                adb(
                    'logcat',
                    '-b',
                    'events',
                    '-d',
                    '-v',
                    'epoch',
                    '-s',
                    'wm_on_create_called'
                )
                    .split('\n')
                    .findLast((line) =>
                        line.includes(`${app}.ui.NativePlayerActivity`)
                    );
            const previousCreate = lastCreate();
            assert.ok(
                previousCreate,
                'The initial Media3 Activity creation was recorded.'
            );
            const requestsBeforeRotation = requestedLeases.get(webLease + 1);
            const rotation = adb(
                'shell',
                'settings',
                'get',
                'system',
                'user_rotation'
            ).trim();
            const autoRotation = adb(
                'shell',
                'settings',
                'get',
                'system',
                'accelerometer_rotation'
            ).trim();
            try {
                adb(
                    'shell',
                    'settings',
                    'put',
                    'system',
                    'accelerometer_rotation',
                    '0'
                );
                adb(
                    'shell',
                    'settings',
                    'put',
                    'system',
                    'user_rotation',
                    rotation === '0' ? '1' : '0'
                );
                await expect.poll(lastCreate).not.toBe(previousCreate);
                await page.waitForFunction(
                    () => window.__stalkerNativeResult?.started === true
                );
                assert.equal(
                    requestedLeases.get(webLease + 1),
                    requestsBeforeRotation,
                    'Recreating Media3 must return to the web player without replaying the old portal link.'
                );
            } finally {
                adb(
                    'shell',
                    'settings',
                    'put',
                    'system',
                    'user_rotation',
                    rotation
                );
                adb(
                    'shell',
                    'settings',
                    'put',
                    'system',
                    'accelerometer_rotation',
                    autoRotation
                );
            }
        } else {
            await page.waitForFunction(
                () => window.__stalkerNativeResult?.started === true
            );
        }
        console.log(
            `PASS ${label}: WebView error → new Stalker link → Media3 played`
        );
    };

    await row.click();
    await recover('Live TV', true);
    const nativeLease = lease;
    nextLinkPlays = true;
    await page.locator('[data-tv-recovery-action="return"]').click();
    await expect.poll(() => requestedLeases.has(nativeLease + 1)).toBe(true);
    assert.equal(
        lease,
        nativeLease + 1,
        'Returning to WebView requires another portal link.'
    );

    for (const [route, label] of [
        ['global-favorites', 'Favorites'],
        ['global-recent', 'Recently Viewed'],
    ]) {
        await page.goto(new URL(`/workspace/${route}`, page.url()).href);
        const allPlaylists = page
            .locator('.scope-toggle')
            .getByRole('radio', { name: 'All playlists' });
        if (await allPlaylists.count()) await allPlaylists.click();
        const tuningStartedAt = await page.evaluate(() => Date.now());
        await page
            .locator('app-global-favorites-list [data-test-id="channel-item"]')
            .filter({ hasText: channel.name })
            .click();
        await recover(label);
        if (route === 'global-favorites') {
            // Media3's result arrives before the asynchronous history write.
            await expect
                .poll(() =>
                    page.evaluate(readRecentTimestamp, {
                        playlistId,
                        channelId: channel.id,
                    })
                )
                .toBeGreaterThanOrEqual(tuningStartedAt);
        }
    }
} finally {
    try {
        await browser?.close();
        if (topActivity()?.includes('.ui.NativePlayerActivity')) {
            adb('shell', 'input', 'keyevent', 'KEYCODE_BACK');
        }
        if (debugPort) adb('forward', '--remove', `tcp:${debugPort}`);
        if (port) adb('reverse', '--remove', `tcp:${port}`);
    } finally {
        server.closeAllConnections();
        server.close();
        rmSync(temp, { recursive: true, force: true });
    }
}
