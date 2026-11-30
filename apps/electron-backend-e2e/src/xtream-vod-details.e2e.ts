import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { navigationPortalResponse } from '@iptvnator/shared/testing';
import {
    addXtreamPortal,
    clickCategoryByNameExact,
    clickGridListCardByTitle,
    closeElectronApp,
    expect,
    launchElectronApp,
    openGlobalFavorites,
    openGlobalRecent,
    openSettings,
    openSettingsSection,
    openSources,
    sourceRowByTitle,
    refreshSource,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
    waitForSourceRowIdle,
    xtreamMockServer,
} from './electron-test-fixtures';
import { pressScrollKey } from './keyboard-scroll';
import {
    fetchXtreamVodFixture,
    getXtreamTitle,
    pickDistinctTitles,
} from './portal-mock-fixtures';

import {
    routePlayableStreams,
    startAndConfirmPlayback,
} from './playable-stream-fixture';
import { startSourceSyncServer } from './source-sync-test-server';

const emptyMetadataCredentials = {
    password: 'emptyvod',
    username: 'emptyvod',
};

test.describe('Xtream VOD Details', () => {
    for (const variant of [
        'reopening',
        'sparse duplicate',
        'TMDB in movie_data',
        'shared',
        'existing favorite year',
        'existing favorite with explicit catalog year',
        'recent history',
        'picker history',
        'pinned history',
    ] as const)
        test(`uses the corroborated Electron movie for saving and reopening (${variant})`, async ({
            dataDir,
        }) => {
            const movie = {
                stream_id: 42,
                name: 'Synthetic alternate date film',
                category_id: '201',
                release_year: 2020,
                tmdb_id: 17,
                container_extension: 'mp4',
            };
            const portalName = 'Synthetic alternate date source';
            const priorFavorite = variant.startsWith('existing favorite');
            const alternatePlayback =
                variant === 'picker history' || variant === 'pinned history';
            const alternateName = 'Synthetic other source';
            const favoritesServer =
                variant === 'shared'
                    ? await startSourceSyncServer()
                    : undefined;
            const responses = {
                get_vod_categories: [
                    { category_id: '201', category_name: 'Synthetic Films' },
                    {
                        category_id: '202',
                        category_name: 'Synthetic Other Films',
                    },
                ],
                get_vod_streams:
                    variant === 'sparse duplicate'
                        ? [
                              movie,
                              {
                                  ...movie,
                                  name: 'Synthetic sparse duplicate',
                                  category_id: '202',
                                  tmdb_id: undefined,
                                  release_year: undefined,
                              },
                          ]
                        : [movie],
                get_vod_info: {
                    movie_data: movie,
                    info: {
                        name: movie.name,
                        tmdb_id:
                            variant === 'TMDB in movie_data'
                                ? undefined
                                : movie.tmdb_id,
                        releasedate: '2021-01-01',
                        plot: 'Synthetic film description.',
                    },
                },
            };
            let refreshedCatalog = false;
            const server = createServer((request, response) => {
                const { searchParams } = new URL(
                    request.url ?? '/',
                    'http://localhost'
                );
                const action = searchParams.get(
                    'action'
                ) as keyof typeof responses;
                response.setHeader('content-type', 'application/json');
                response.end(
                    JSON.stringify(
                        priorFavorite && action === 'get_vod_streams'
                            ? [
                                  {
                                      ...movie,
                                      release_year:
                                          refreshedCatalog &&
                                          variant ===
                                              'existing favorite with explicit catalog year'
                                              ? 2020
                                              : undefined,
                                      ...(refreshedCatalog &&
                                      variant === 'existing favorite year'
                                          ? { year: 2020 }
                                          : {}),
                                  },
                              ]
                            : (responses[action] ??
                                  navigationPortalResponse(searchParams))
                    )
                );
            });
            await new Promise<void>((resolve) =>
                server.listen(0, '127.0.0.1', resolve)
            );
            try {
                if (favoritesServer) {
                    const { instanceId } = await (
                        await fetch(`${favoritesServer.apiUrl}/v1/instance`)
                    ).json();
                    await writeFile(
                        join(dataDir, 'source-server.json'),
                        JSON.stringify({
                            apiUrl: favoritesServer.apiUrl,
                            instanceId,
                        })
                    );
                }
                const address = server.address();
                if (!address || typeof address === 'string')
                    throw new Error('Fixture port missing');
                const app = await launchElectronApp(dataDir);
                try {
                    const page = app.mainWindow;
                    if (alternatePlayback) {
                        await addXtreamPortal(page, {
                            name: alternateName,
                            serverUrl: `http://127.0.0.1:${address.port}`,
                            username: 'synthetic-alternate',
                            password: 'synthetic-password',
                        });
                        await waitForXtreamWorkspaceReady(page);
                    }
                    await addXtreamPortal(page, {
                        name: portalName,
                        serverUrl: `http://127.0.0.1:${address.port}`,
                    });
                    await waitForXtreamWorkspaceReady(page);
                    if (favoritesServer) {
                        await openSettings(page);
                        await openSettingsSection(page, 'server');
                        await page
                            .getByTestId('favorites-sync-enabled')
                            .getByRole('checkbox')
                            .check();
                        await expect(
                            page.getByTestId('favorites-sync-state')
                        ).toContainText('Favorites synchronized');
                        await openSources(page);
                        await sourceRowByTitle(page, portalName)
                            .getByText(portalName, { exact: true })
                            .click();
                        await waitForXtreamWorkspaceReady(page);
                    }
                    await page
                        .getByRole('link', { name: 'Movies', exact: true })
                        .click();
                    await clickCategoryByNameExact(page, 'Synthetic Films');
                    await clickGridListCardByTitle(page, movie.name);
                    await expect(
                        page.locator('app-content-hero')
                    ).toContainText('2021');
                    const heart = page
                        .locator('[data-testid="vod-favorite-toggle"]')
                        .first();
                    await heart.click();
                    await expect(heart).toHaveAccessibleName(
                        'Remove from favorites'
                    );
                    if (variant === 'recent history' || alternatePlayback) {
                        await routePlayableStreams(page, [
                            `http://127.0.0.1:${address.port}`,
                        ]);
                        const play = page.locator(
                            '[data-testid="vod-primary-action"]'
                        );
                        if (alternatePlayback) {
                            await page
                                .locator('[data-testid="vod-more-menu"]')
                                .click();
                            await page
                                .locator('[data-test-id="vod-menu-sources"]')
                                .click();
                            const alternate = page
                                .locator('app-vod-source-row')
                                .filter({ hasText: alternateName });
                            const alternateStream = page.waitForRequest(
                                (request) =>
                                    new URL(request.url()).pathname.startsWith(
                                        '/movie/synthetic-alternate/'
                                    )
                            );
                            if (variant === 'pinned history') {
                                await alternate
                                    .getByRole('button', {
                                        name: 'Make this the main source',
                                    })
                                    .click();
                                await expect(alternate).toBeHidden();
                                await startAndConfirmPlayback(page, () =>
                                    play.click()
                                );
                            } else {
                                await startAndConfirmPlayback(page, () =>
                                    alternate
                                        .getByRole('button', {
                                            name: 'Play from this source',
                                        })
                                        .click()
                                );
                            }
                            await alternateStream;
                        } else {
                            await startAndConfirmPlayback(page, () =>
                                play.click()
                            );
                        }
                        await openGlobalRecent(page);
                        await expect(
                            page.getByRole('button', {
                                name: movie.name,
                                exact: true,
                            })
                        ).toBeEnabled();
                        return;
                    }
                    if (priorFavorite) {
                        await openSources(page);
                        refreshedCatalog = true;
                        await refreshSource(page, portalName, {
                            confirm: true,
                        });
                        await waitForSourceRowIdle(page, portalName);
                    }
                    if (
                        variant ===
                        'existing favorite with explicit catalog year'
                    ) {
                        await openSources(page);
                        await sourceRowByTitle(page, portalName)
                            .getByText(portalName, { exact: true })
                            .click();
                        await waitForXtreamWorkspaceReady(page);
                        await page
                            .getByRole('link', { name: 'Movies', exact: true })
                            .click();
                        await clickCategoryByNameExact(page, 'Synthetic Films');
                        await clickGridListCardByTitle(page, movie.name);
                        await expect(heart).toHaveAccessibleName(
                            'Remove from favorites'
                        );
                    }
                    await openGlobalFavorites(page);
                    const saved = page.getByRole('button', {
                        name: movie.name,
                        exact: true,
                    });
                    await expect(saved).toBeEnabled();
                    await saved.click();
                    await expect(
                        page.locator('app-content-hero')
                    ).toContainText('2021');
                    await expect(heart).toHaveAccessibleName(
                        'Remove from favorites'
                    );
                } finally {
                    await closeElectronApp(app);
                }
            } finally {
                server.closeAllConnections();
                await new Promise<void>((resolve) =>
                    server.close(() => resolve())
                );
                await favoritesServer?.close();
            }
        });

    test('keeps a sparse VOD playable inside the curated fallback', async ({
        dataDir,
        request,
    }) => {
        await resetMockServers(request, ['xtream']);
        const vodFixture = await fetchXtreamVodFixture(
            request,
            emptyMetadataCredentials
        );
        const [movieTitle] = pickDistinctTitles(
            vodFixture.items,
            getXtreamTitle
        );
        const movieItem = vodFixture.items.find(
            (item) => getXtreamTitle(item) === movieTitle
        );
        const streamId = Number(movieItem?.stream_id);
        const containerExtension = movieItem?.container_extension?.trim();
        if (
            !Number.isInteger(streamId) ||
            streamId <= 0 ||
            !containerExtension
        ) {
            throw new Error(
                'Xtream VOD fixture returned an invalid playback source.'
            );
        }
        const expectedMovieUrl =
            `${xtreamMockServer}/movie/` +
            `${emptyMetadataCredentials.username}/` +
            `${emptyMetadataCredentials.password}/` +
            `${streamId}.${containerExtension}`;
        const app = await launchElectronApp(dataDir);

        try {
            await app.mainWindow.clock.install();
            await addXtreamPortal(app.mainWindow, {
                ...emptyMetadataCredentials,
                name: 'Xtream Empty Metadata',
            });
            await waitForXtreamWorkspaceReady(app.mainWindow);

            await app.mainWindow
                .getByRole('link', { name: 'Movies', exact: true })
                .click();
            await clickCategoryByNameExact(
                app.mainWindow,
                vodFixture.categoryName
            );
            await clickGridListCardByTitle(app.mainWindow, movieTitle);

            await app.mainWindow.waitForURL(
                /\/workspace\/xtreams\/[^/]+\/vod\/[^/]+\/[^/]+$/
            );
            await expect(
                app.mainWindow.locator('app-content-hero')
            ).toContainText(movieTitle);
            await expect(
                app.mainWindow.locator(
                    '[data-testid="xtream-vod-fallback-status"]'
                )
            ).toContainText('Portal metadata unavailable');
            await expect(
                app.mainWindow.locator('[data-testid="xtream-vod-fallback"]')
            ).toContainText(
                'Extended metadata was not provided by this portal.'
            );

            const playButton = app.mainWindow
                .locator('button.play-btn')
                .first();
            await expect(playButton).toBeVisible();
            // Both secondaries are icon-only on the movie detail now.
            await expect(
                app.mainWindow
                    .locator('[data-testid="vod-favorite-toggle"]')
                    .first()
            ).toBeVisible();
            await expect(
                app.mainWindow
                    .locator('[data-testid="vod-download-start"]')
                    .first()
            ).toBeVisible();

            const movieResponsePromise = app.mainWindow.waitForResponse(
                (response) =>
                    response.url() === expectedMovieUrl &&
                    response.request().method() === 'GET',
                { timeout: 20_000 }
            );
            await playButton.click();

            const movieResponse = await movieResponsePromise;
            expect(movieResponse.status()).toBe(302);
            await expect(
                app.mainWindow.locator('app-portal-detail-shell')
            ).toHaveClass(/shell-host--watch/);
            await expect(
                app.mainWindow
                    .locator('app-portal-inline-player app-web-player-view')
                    .first()
            ).toBeVisible({ timeout: 20_000 });
            await expect(
                app.mainWindow.locator(
                    'app-portal-inline-player .player-shell__title'
                )
            ).toContainText(movieTitle);

            const page = app.mainWindow;
            const player = page.locator('app-portal-inline-player');
            const header = player.locator('.player-shell__header');
            const copy = player.getByRole('button', {
                name: 'Copy Stream URL',
            });
            const close = player.getByRole('button', { name: 'Close player' });
            // Exercise the real button without overwriting the host clipboard.
            await page.evaluate(() => {
                document.execCommand = () => true;
            });
            await player
                .locator('.player-shell')
                .hover({ position: { x: 8, y: 8 } });
            await copy.click();
            await expect(copy).toBeFocused();
            await page.clock.fastForward(3500);
            await expect(header).toHaveCSS('pointer-events', 'auto');
            await expect(header).toHaveCSS('opacity', '1');

            await page.keyboard.press('Tab');
            await expect(close).toBeFocused();
            await expect(header).toHaveCSS('opacity', '1');
        } finally {
            await closeElectronApp(app);
        }
    });
});

for (const theme of ['light', 'dark']) {
    test(`detail action tooltips preserve one-press Escape (${theme})`, async ({
        dataDir,
        request,
    }) => {
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        try {
            const page = app.mainWindow;
            await addXtreamPortal(page);
            await waitForXtreamWorkspaceReady(page);
            await page
                .getByRole('link', { name: 'Movies', exact: true })
                .click();
            await page.evaluate(
                (dark) => document.body.classList.toggle('dark-theme', dark),
                theme === 'dark'
            );
            for (const action of [
                'vod-favorite-toggle',
                'vod-download-start',
            ]) {
                await page.locator('app-grid-list mat-card').first().click();
                const shell = page.locator('app-portal-detail-shell');
                await expect(
                    shell.getByRole('heading', { level: 1 })
                ).toBeVisible();
                const button = shell.locator(`[data-testid="${action}"]`);
                await button.focus();
                await button.hover();
                await expect(
                    page.locator('.mat-mdc-tooltip-show')
                ).toBeVisible();
                await page.keyboard.press('Escape');
                await expect(shell).toHaveCount(0);
            }
        } finally {
            await closeElectronApp(app);
        }
    });

    test(`supports keyboard and mouse scrolling in portal details (${theme})`, async ({
        dataDir,
        request,
    }) => {
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        try {
            const page = app.mainWindow;
            await page.setViewportSize({ width: 1200, height: 540 });
            await addXtreamPortal(page);
            await waitForXtreamWorkspaceReady(page);
            for (const section of ['Movies', 'Series']) {
                await page
                    .getByRole('link', { name: section, exact: true })
                    .click();
                await page.locator('app-grid-list mat-card').first().click();
                const shell = page.locator('app-portal-detail-shell');
                await expect(shell).toBeFocused();
                await page.evaluate(
                    (dark) =>
                        document.body.classList.toggle('dark-theme', dark),
                    theme === 'dark'
                );
                await expect
                    .poll(() =>
                        shell.evaluate(
                            (el) => el.scrollHeight - el.clientHeight
                        )
                    )
                    .toBeGreaterThan(0);
                expect(
                    await shell.evaluate(
                        (el) => getComputedStyle(el).scrollbarWidth
                    )
                ).not.toBe('none');
                await pressScrollKey(page, shell, 'PageDown');
                expect(
                    await shell.evaluate((el) => el.scrollTop)
                ).toBeGreaterThan(0);
                await pressScrollKey(page, shell, 'Home');
                expect(await shell.evaluate((el) => el.scrollTop)).toBe(0);
                const box = (await shell.boundingBox())!;
                await page.mouse.move(
                    box.x + box.width / 2,
                    box.y + box.height / 2
                );
                await page.mouse.wheel(0, 300);
                await expect
                    .poll(() => shell.evaluate((el) => el.scrollTop))
                    .toBeGreaterThan(0);
                // Back lives in the header, which never scrolls away.
                const back = page.getByTestId('workspace-header-back');
                await expect(back).toBeInViewport();
                await back.focus();
                await page.keyboard.press('Enter');
                await expect(shell).toHaveCount(0);
            }
        } finally {
            await closeElectronApp(app);
        }
    });
}
