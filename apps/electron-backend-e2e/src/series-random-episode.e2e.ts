import { createServer, request as httpRequest } from 'node:http';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import {
    addStalkerPortal,
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    stalkerMockServer,
    xtreamMockServer,
    test,
    waitForXtreamWorkspaceReady,
    workspaceRoot,
} from './electron-test-fixtures';

const artifacts = process.env['IPTVNATOR_SHUFFLE_ARTIFACTS'];

test('@stalker @electron shuffle loads an unvisited season before playing it', async ({
    dataDir,
}, testInfo) => {
    let releaseSeason!: () => void;
    const seasonGate = new Promise<void>((resolve) => {
        releaseSeason = resolve;
    });
    const requests: string[] = [];
    const upstreamOrigin = new URL(stalkerMockServer);
    const proxy = createServer(async (req, res) => {
        const url = new URL(req.url ?? '/', stalkerMockServer);
        const season = url.searchParams.get('season_id');
        const episode = url.searchParams.get('episode_id');
        if (season && !episode) requests.push(`season:${season}`);
        if (url.searchParams.get('action') === 'create_link')
            requests.push('create_link');
        if (season === '320' && !episode) await seasonGate;
        const upstream = httpRequest(
            {
                hostname: upstreamOrigin.hostname,
                port: upstreamOrigin.port,
                path: url.pathname + url.search,
                headers: req.headers,
            },
            (response) => {
                res.writeHead(response.statusCode ?? 500, response.headers);
                response.pipe(res);
            }
        );
        upstream.on('error', () => {
            res.writeHead(502);
            res.end();
        });
        req.pipe(upstream);
    });
    await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve));
    const address = proxy.address();
    if (!address || typeof address === 'string')
        throw new Error('Missing fixture address');
    const origin = `http://127.0.0.1:${address.port}`;
    const app = await launchElectronApp(dataDir);
    try {
        // Absolute-form paths must never change the proxy's fixed upstream.
        const probe = await new Promise<{ status: number; body: string }>(
            (resolve, reject) => {
                const request = httpRequest(
                    {
                        hostname: '127.0.0.1',
                        port: address.port,
                        path: `${xtreamMockServer}/portal.php?action=get_categories&type=vod`,
                        headers: { Cookie: 'mac=00:1A:79:18:44:02' },
                    },
                    (response) => {
                        let body = '';
                        response.setEncoding('utf8');
                        response.on('data', (chunk) => (body += chunk));
                        response.on('end', () =>
                            resolve({ status: response.statusCode ?? 0, body })
                        );
                    }
                );
                request.on('error', reject);
                request.end();
            }
        );
        expect(probe.status).toBe(200);
        expect(probe.body).toContain('Fixture shows');
        const page = app.mainWindow;
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.setViewportSize({ width: 1440, height: 1050 });
        await addStalkerPortal(page, {
            macAddress: '00:1A:79:18:44:02',
            name: 'Shuffle Stalker fixture',
            portalUrl: `${origin}/portal.php`,
        });
        await page
            .getByRole('button', { name: 'Fixture Paginated', exact: true })
            .click();
        await expect(page.locator('.episode-item')).toHaveCount(58);
        expect(requests).toContain('season:301');
        expect(requests).not.toContain('season:320');
        const shuffle = page.getByRole('button', {
            name: 'Play random episode',
            exact: true,
        });
        await expect(shuffle).toBeVisible();
        expect((await shuffle.boundingBox())?.height).toBe(32);
        await shuffle.hover();
        await expect(page.locator('.mat-mdc-tooltip-surface')).toHaveText(
            'Play random episode'
        );
        if (artifacts) {
            mkdirSync(artifacts, { recursive: true });
            await page.screenshot({
                path: join(artifacts, 'stalker-shuffle.png'),
            });
        }
        // All 20 fixture seasons have 58 episodes: the final bucket is season 20.
        // Set RNG only for this UI action; production code stays untouched.
        await page.evaluate(() => {
            Math.random = () => 0.999;
        });
        await shuffle.click();
        await expect.poll(() => requests.includes('season:320')).toBe(true);
        expect(requests).not.toContain('create_link');
        await expect(page.locator('video')).toHaveCount(0);
        releaseSeason();
        await expect
            .poll(() =>
                page.locator('video').evaluateAll((videos) =>
                    videos.map((video) => ({
                        src: (video as HTMLVideoElement).currentSrc,
                        ready: (video as HTMLVideoElement).readyState,
                    }))
                )
            )
            .toContainEqual({
                src: `${origin}/stream/issue1844/30-320/58.mp4`,
                ready: 4,
            });
        expect(requests).toContain('create_link');
        await testInfo.attach('unloaded-season-playback', {
            body: JSON.stringify({
                requestedSeason: '320',
                episode: 58,
                waitedForResponse: true,
                requests,
            }),
            contentType: 'application/json',
        });
    } finally {
        releaseSeason();
        await closeElectronApp(app);
        proxy.closeAllConnections();
        await new Promise<void>((resolve) => proxy.close(() => resolve()));
    }
});

test('@xtream @electron shared shuffle plays across loaded seasons', async ({
    dataDir,
    request,
}) => {
    const app = await launchElectronApp(dataDir);
    try {
        const page = app.mainWindow;
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.setViewportSize({ width: 1440, height: 1050 });
        await page.route(/https?:\/\/(?!localhost|127\.0\.0\.1)/, (route) =>
            route.abort()
        );
        // The catalog mock's MKV addresses have no media handler. Supply the
        // existing synthetic MP4 while retaining the episode-specific URL.
        await page.route('**/series/user1/pass1/*', (route) =>
            route.fulfill({
                path: join(
                    workspaceRoot,
                    'apps/web-e2e/src/fixtures/dash/clear-video.mp4'
                ),
                contentType: 'video/mp4',
            })
        );
        await addXtreamPortal(page);
        await waitForXtreamWorkspaceReady(page);
        await page.getByRole('link', { name: 'Series', exact: true }).click();
        await page.locator('app-grid-list mat-card').first().click();
        const shuffle = page.getByRole('button', {
            name: 'Play random episode',
            exact: true,
        });
        await expect(shuffle).toBeVisible();
        for (const width of [900, 1440]) {
            await page.setViewportSize({ width, height: 1050 });
            if (width === 900) {
                // A small window folds the categories rail; with it shown
                // the header has the narrow layout this pass measures.
                await page.getByTestId('catalog-rail-restore').click();
                await expect(
                    page.locator('aside.context-panel--route')
                ).not.toHaveClass(/context-panel--collapsed/);
            }
            // The content frame slides as the rail folds or unfolds.
            await expect
                .poll(async () => {
                    const before = await shuffle.boundingBox();
                    await page.waitForTimeout(150);
                    return before?.x === (await shuffle.boundingBox())?.x;
                })
                .toBe(true);
            for (const theme of ['dark', 'light']) {
                await page.evaluate((theme) => {
                    document.body.dataset['appTheme'] = theme;
                    document.body.classList.toggle(
                        'dark-theme',
                        theme === 'dark'
                    );
                    document.body.classList.toggle(
                        'light-theme',
                        theme === 'light'
                    );
                }, theme);
                const button = await shuffle.boundingBox();
                const toggle = await page
                    .locator('.view-toggle mat-button-toggle-group')
                    .boundingBox();
                expect(button).not.toBeNull();
                expect(toggle).not.toBeNull();
                expect(button!.height).toBe(32);
                expect(button!.width).toBe(32);
                expect(
                    Math.abs(
                        button!.y +
                            button!.height / 2 -
                            toggle!.y -
                            toggle!.height / 2
                    )
                ).toBeLessThan(1);
                expect(toggle!.x - button!.x - button!.width).toBe(8);
                const heading = await page
                    .getByTestId('episodes-heading')
                    .boundingBox();
                expect(heading).not.toBeNull();
                if (width === 900) {
                    expect(button!.x).toBe(heading!.x);
                    expect(button!.y).toBeGreaterThan(
                        heading!.y + heading!.height
                    );
                } else {
                    expect(button!.x).toBeGreaterThan(
                        heading!.x + heading!.width
                    );
                    expect(
                        Math.abs(
                            button!.y +
                                button!.height / 2 -
                                heading!.y -
                                heading!.height / 2
                        )
                    ).toBeLessThan(1);
                }
                expect(
                    await shuffle.evaluate(
                        (element) => getComputedStyle(element).borderRadius
                    )
                ).toBe('8px');
                await shuffle.focus();
                await expect(shuffle).toBeFocused();
                if (artifacts)
                    await page.screenshot({
                        path: join(
                            artifacts,
                            `xtream-shuffle-${theme}-${width}.png`
                        ),
                    });
            }
        }
        await shuffle.hover();
        await expect(page.locator('.mat-mdc-tooltip-surface')).toHaveText(
            'Play random episode'
        );
        await page.locator('app-content-hero').evaluate(async (element) => {
            await Promise.all(
                element
                    .getAnimations({ subtree: true })
                    .filter((animation) =>
                        Number.isFinite(
                            animation.effect?.getComputedTiming().iterations
                        )
                    )
                    .map((animation) =>
                        animation.finished.catch(() => undefined)
                    )
            );
        });
        const seriesId = new URL(page.url()).pathname.split('/').pop();
        const response = await request.get(
            `${xtreamMockServer}/player_api.php?username=user1&password=pass1&action=get_series_info&series_id=${seriesId}`
        );
        const info = await response.json();
        expect(Object.keys(info.episodes)).toHaveLength(3);
        if (artifacts)
            await page.screenshot({
                path: join(artifacts, 'xtream-shuffle.png'),
            });
        for (const [random, season] of [
            [0, 1],
            [0.999, 3],
        ]) {
            await page.evaluate((value) => {
                Math.random = () => value;
            }, random);
            await shuffle.click();
            const episodes = info.episodes[String(season)];
            const episode =
                random === 0 ? episodes[0] : episodes[episodes.length - 1];
            const src = `${xtreamMockServer}/series/user1/pass1/${episode.id}.${episode.container_extension}`;
            await expect
                .poll(() =>
                    page.locator('video').evaluateAll((videos) =>
                        videos.map((video) => ({
                            src: (video as HTMLVideoElement).currentSrc,
                            ready: (video as HTMLVideoElement).readyState,
                        }))
                    )
                )
                .toContainEqual({ src, ready: 4 });
        }
    } finally {
        await closeElectronApp(app);
    }
});
