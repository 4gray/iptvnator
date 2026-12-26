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
const app = 'com.fourgray.iptvnator';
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
let nextStreamPath;
let media;
let tailMetadataMp4;
let manifest;
let segment;
let mediaPort;
let mp4EntryHasPortalCookie = false;
const mp4Requests = [];
const directMp4Offsets = [];
const requestedLeases = new Map();
const redirectedMasters = new Map();
const redirectBackLeases = new Set();
function serveTailMetadataMp4(request, response) {
    const range = request.headers.range?.match(/^bytes=(\d+)-$/);
    const offset = range ? Number(range[1]) : 0;
    const bytes = tailMetadataMp4.subarray(offset);
    response.writeHead(range ? 206 : 200, {
        'Content-Type': 'video/mp4',
        'Accept-Ranges': 'bytes',
        'Content-Length': bytes.length,
        ...(range && {
            'Content-Range': `bytes ${offset}-${tailMetadataMp4.length - 1}/${tailMetadataMp4.length}`,
        }),
    });
    response.end(bytes);
    return offset;
}
const mediaServer = createServer((request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    if (url.pathname === '/redirect-back.mp4') {
        const lease = Number(url.searchParams.get('lease'));
        if (request.headers.range) {
            redirectBackLeases.add(lease);
            response
                .writeHead(302, {
                    Location: `http://127.0.0.1:${server.address().port}/redirect-back-entry?lease=${lease}`,
                })
                .end();
        } else {
            serveTailMetadataMp4(request, response);
        }
        return;
    }
    if (url.pathname !== '/tail-metadata.mp4') {
        response.writeHead(404).end();
        return;
    }
    mp4Requests.push({
        offset: serveTailMetadataMp4(request, response),
        hasProviderHeaders: [
            'cookie',
            'authorization',
            'x-user-agent',
            'referer',
            'origin',
        ].some((header) => request.headers[header] !== undefined),
    });
});
const server = createServer((request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    if (
        [
            '/stream.mp4',
            '/hls-entry',
            '/direct-hls-entry',
            '/hls-redirect-back-entry',
            '/http-retry-entry',
            '/disconnect-entry',
            '/mp4-entry',
            '/redirect-back-entry',
            '/direct-tail.mp4',
            '/interrupted.mp4',
        ].includes(url.pathname)
    ) {
        const mediaLease = Number(url.searchParams.get('lease'));
        const requests = (requestedLeases.get(mediaLease) ?? 0) + 1;
        requestedLeases.set(mediaLease, requests);
        if (url.pathname === '/hls-redirect-back-entry') {
            if (requests === 1) {
                response
                    .writeHead(200, {
                        'Content-Type': 'application/vnd.apple.mpegurl',
                    })
                    .end(
                        `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=400000\n/redirected/hls-return?lease=${mediaLease}\n`
                    );
            } else {
                response.writeHead(410).end();
            }
            return;
        }
        if (url.pathname === '/redirect-back-entry') {
            if (requests === 1) {
                response
                    .writeHead(302, {
                        Location: `http://127.0.0.1:${mediaPort}/redirect-back.mp4?lease=${mediaLease}`,
                    })
                    .end();
            } else {
                response.writeHead(410).end();
            }
            return;
        }
        if (url.pathname === '/direct-tail.mp4') {
            directMp4Offsets.push(serveTailMetadataMp4(request, response));
            return;
        }
        if (url.pathname === '/disconnect-entry') {
            request.socket.destroy();
            return;
        }
        if (
            url.pathname === '/direct-hls-entry' ||
            url.pathname === '/http-retry-entry'
        ) {
            if (requests > 1) {
                response.writeHead(410).end();
            } else if (url.pathname === '/direct-hls-entry') {
                response
                    .writeHead(200, {
                        'Content-Type': 'application/vnd.apple.mpegurl',
                    })
                    .end(
                        '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=400000\n/live.m3u8\n'
                    );
            } else {
                response.writeHead(503, { 'Retry-After': '0' }).end();
            }
            return;
        }
        if (url.pathname === '/hls-entry' || url.pathname === '/mp4-entry') {
            if (requests === 1) {
                if (url.pathname === '/hls-entry') {
                    response
                        .writeHead(302, {
                            Location: `/redirected/master?lease=${mediaLease}`,
                        })
                        .end();
                } else {
                    mp4EntryHasPortalCookie =
                        request.headers.cookie?.includes('mac=') === true;
                    response
                        .writeHead(302, {
                            Location: `http://127.0.0.1:${mediaPort}/tail-metadata.mp4`,
                        })
                        .end();
                }
            } else {
                response.writeHead(410).end();
            }
            return;
        }
        const interrupted = url.pathname === '/interrupted.mp4';
        if (interrupted && requests > 1) {
            response.writeHead(410).end();
            return;
        }
        response.writeHead(200, {
            'Content-Type': 'video/mp4',
            'Content-Length': media.length,
            'Access-Control-Allow-Origin': '*',
        });
        if (interrupted) {
            response.write(media.subarray(0, Math.floor(media.length * 0.75)));
            setTimeout(() => response.destroy(), 4500).unref();
        } else {
            response.end(media);
        }
        return;
    }
    if (url.pathname === '/redirected/hls-return') {
        const lease = Number(url.searchParams.get('lease'));
        redirectBackLeases.add(lease);
        response
            .writeHead(302, {
                Location: `/hls-redirect-back-entry?lease=${lease}`,
            })
            .end();
        return;
    }
    if (url.pathname === '/redirected/master') {
        const mediaLease = Number(url.searchParams.get('lease'));
        const requests = (redirectedMasters.get(mediaLease) ?? 0) + 1;
        redirectedMasters.set(mediaLease, requests);
        if (requests === 1) {
            response
                .writeHead(200, {
                    'Content-Type': 'application/vnd.apple.mpegurl',
                })
                .end(
                    '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=400000\nmedia.m3u8\n'
                );
        } else {
            response.writeHead(410).end();
        }
        return;
    }
    if (['/live.m3u8', '/redirected/media.m3u8'].includes(url.pathname)) {
        response
            .writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' })
            .end(manifest);
        return;
    }
    if (['/live0.ts', '/redirected/live0.ts'].includes(url.pathname)) {
        response.writeHead(200, { 'Content-Type': 'video/mp2t' }).end(segment);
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
            const file = nextStreamPath ?? 'expired.mp4';
            nextStreamPath = undefined;
            const fragment =
                file === 'redirect-back-entry' ? '#synthetic-media' : '';
            js = {
                cmd: `ffmpeg http://127.0.0.1:${server.address().port}/${file}?lease=${lease}${fragment}`,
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
    const tailMetadataFile = join(temp, 'tail-metadata.mp4');
    execFileSync('ffmpeg', [
        '-nostdin',
        '-loglevel',
        'error',
        '-stream_loop',
        '2',
        '-i',
        mp4,
        '-c',
        'copy',
        tailMetadataFile,
    ]);
    tailMetadataMp4 = readFileSync(tailMetadataFile);
    execFileSync(
        'ffmpeg',
        [
            '-nostdin',
            '-loglevel',
            'error',
            '-i',
            mp4,
            '-c',
            'copy',
            '-hls_time',
            '12',
            '-f',
            'hls',
            'live.m3u8',
        ],
        { cwd: temp }
    );
    manifest = readFileSync(join(temp, 'live.m3u8'));
    segment = readFileSync(join(temp, 'live0.ts'));
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    await new Promise((resolve) => mediaServer.listen(0, '127.0.0.1', resolve));
    port = server.address().port;
    mediaPort = mediaServer.address().port;
    adb('reverse', `tcp:${port}`, `tcp:${port}`);
    adb('reverse', `tcp:${mediaPort}`, `tcp:${mediaPort}`);
    adb('shell', 'am', 'start', '-W', '-n', `${app}/org.tvshell.iptvnator.ui.MainActivity`);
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
        const handheld = await page.evaluate(() => {
            if (window.__tvShell.openSettingsSection('playback')) return true;
            window.TvShell.postMessage('["openSettings"]');
            return false;
        });
        await expect.poll(topActivity).toContain('.ui.SettingsActivity');
        let checkbox;
        await expect
            .poll(
                () => {
                    checkbox = adb(
                        'exec-out',
                        'uiautomator',
                        'dump',
                        '--compressed',
                        '/dev/tty'
                    ).match(
                        /<node [^>]*resource-id="com\.fourgray\.iptvnator:id\/native_playback"[^>]*>/
                    )?.[0];
                    // TV settings initially focus Done at the bottom of the scroll view.
                    if (!checkbox && !handheld)
                        adb('shell', 'input', 'keyevent', 'KEYCODE_DPAD_UP');
                    return checkbox;
                },
                { timeout: 20000 }
            )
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

    const recover = async (
        label,
        { rotate = false, streamPath = 'stream.mp4' } = {}
    ) => {
        const action = page.locator(
            'app-playback-diagnostic-panel [data-tv-native-playback]'
        );
        await expect(action).toBeVisible();
        const webLease = lease;
        nextStreamPath = streamPath;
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
        const expectEarlyFailure = [
            'http-retry-entry',
            'disconnect-entry',
            'redirect-back-entry',
            'hls-redirect-back-entry',
        ].includes(streamPath);
        const mp4Range = ['mp4-entry', 'direct-tail.mp4'].includes(streamPath);
        if (!mp4Range && !expectEarlyFailure) {
            await expect
                .poll(topActivity)
                .toContain('.ui.NativePlayerActivity');
        }
        await expect.poll(() => requestedLeases.has(webLease + 1)).toBe(true);
        assert.equal(
            lease,
            webLease + 1,
            'Media3 requires exactly one new portal link.'
        );
        if (expectEarlyFailure) {
            await page.waitForFunction(
                () => window.__stalkerNativeResult?.failed === true
            );
            if (streamPath.endsWith('redirect-back-entry')) {
                assert.ok(
                    redirectBackLeases.has(webLease + 1),
                    'The media origin must attempt to send playback back to the portal entry.'
                );
            }
        } else if (mp4Range) {
            if (streamPath === 'mp4-entry') {
                await expect
                    .poll(() => mp4Requests.some(({ offset }) => offset > 0))
                    .toBe(true);
                assert.ok(
                    mp4EntryHasPortalCookie,
                    'The entry requires portal headers.'
                );
                assert.ok(
                    mp4Requests.every((request) => !request.hasProviderHeaders),
                    'The final media origin must never receive portal headers.'
                );
            } else {
                await expect
                    .poll(() => directMp4Offsets.some((offset) => offset > 0))
                    .toBe(true);
            }
            await expect
                .poll(topActivity)
                .toContain('.ui.NativePlayerActivity');
            const pid = adb('shell', 'pidof', app).trim();
            await expect
                .poll(() => adb('shell', 'dumpsys', 'audio'))
                .toContain(`/${pid} state:started`);
            adb('shell', 'input', 'keyevent', 'KEYCODE_BACK');
            await page.waitForFunction(
                () =>
                    window.__stalkerNativeResult?.started === true &&
                    !window.__stalkerNativeResult.failed
            );
        } else if (rotate) {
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
                        line.includes(`org.tvshell.iptvnator.ui.NativePlayerActivity`)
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
        if (['hls-entry', 'direct-hls-entry'].includes(streamPath)) {
            expect(
                await page.evaluate(() => window.__stalkerNativeResult)
            ).toMatchObject({ started: true, ended: true, failed: false });
        }
        if (streamPath === 'interrupted.mp4') {
            assert.equal(
                await page.evaluate(() => window.__stalkerNativeResult.failed),
                true,
                'Media3 must return to the WebView after the interrupted stream.'
            );
        }
        if (!['stream.mp4', 'direct-tail.mp4'].includes(streamPath)) {
            assert.equal(
                requestedLeases.get(webLease + 1),
                1,
                'Media3 must not reopen a one-use entry.'
            );
        }
        if (streamPath === 'hls-entry') {
            assert.equal(
                redirectedMasters.get(webLease + 1),
                1,
                'The HLS parser must reuse the fetched master with its final URL.'
            );
        }
        const outcome = expectEarlyFailure
            ? 'Media3 returned to recovery'
            : 'Media3 played';
        console.log(
            `PASS ${label}: WebView error → new Stalker link → ${outcome}`
        );
    };

    const returnToWeb = async () => {
        const nativeLease = lease;
        nextStreamPath = 'stream.mp4';
        await page.locator('[data-tv-recovery-action="return"]').click();
        await expect
            .poll(() => requestedLeases.has(nativeLease + 1))
            .toBe(true);
        assert.equal(
            lease,
            nativeLease + 1,
            'Returning to WebView requires another portal link.'
        );
    };

    await row.click();
    await recover('Live TV', { rotate: true });
    await returnToWeb();

    for (const [route, label, streamPath] of [
        ['global-favorites', 'Favorites', 'hls-entry'],
        ['global-recent', 'Recently Viewed', 'interrupted.mp4'],
        ['global-recent', 'Recently Viewed (MP4 range)', 'mp4-entry'],
        [
            'global-recent',
            'Recently Viewed (redirect back)',
            'redirect-back-entry',
        ],
        [
            'global-recent',
            'Recently Viewed (direct MP4 range)',
            'direct-tail.mp4',
        ],
        ['global-recent', 'Recently Viewed (direct HLS)', 'direct-hls-entry'],
        [
            'global-recent',
            'Recently Viewed (HLS redirect back)',
            'hls-redirect-back-entry',
        ],
        ['global-recent', 'Recently Viewed (HTTP retry)', 'http-retry-entry'],
        [
            'global-recent',
            'Recently Viewed (early disconnect)',
            'disconnect-entry',
        ],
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
        await recover(label, { streamPath });
        if (
            streamPath === 'interrupted.mp4' ||
            streamPath === 'http-retry-entry' ||
            streamPath === 'redirect-back-entry' ||
            streamPath === 'hls-redirect-back-entry' ||
            streamPath === 'disconnect-entry'
        )
            await returnToWeb();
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
        if (mediaPort) adb('reverse', '--remove', `tcp:${mediaPort}`);
    } finally {
        server.closeAllConnections();
        server.close();
        mediaServer.closeAllConnections();
        mediaServer.close();
        rmSync(temp, { recursive: true, force: true });
    }
}
