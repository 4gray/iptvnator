import { expect, test } from '@playwright/test';
import { addSource, backend, nav, start, xtream } from './helpers';

test('Xtream plays an explicit direct movie address without a detail extension', async ({
    page,
}) => {
    await start(page);
    const directUrl = `${xtream}/movie/direct/source/fixture.mp4?token=1778`;
    await page.route(`${backend}/xtream?**`, async (route) => {
        if (
            new URL(route.request().url()).searchParams.get('action') !==
            'get_vod_info'
        ) {
            await route.fallback();
            return;
        }
        const response = await route.fetch();
        const body = await response.json();
        body.payload.movie_data.container_extension = null;
        body.payload.movie_data.direct_source = directUrl;
        await route.fulfill({ response, json: body });
    });
    await addSource(page, 'xtream');
    await nav(page, 'Movies');
    await page.locator('.poster-grid .poster-card').first().click();
    await page.getByRole('button', { name: 'Watch now' }).click();
    await expect(page.locator('video')).toHaveAttribute('src', directUrl);
    await expect
        .poll(() =>
            page
                .locator('video')
                .evaluate((video: HTMLVideoElement) => video.currentTime)
        )
        .toBeGreaterThan(0.3);
});

for (const shape of [
    'nested stream',
    'top-level stream',
    'TMDB in info only',
    'catalog format only',
    'both dates in info',
    'catalog format without TMDB ID',
    'date in catalog release_year',
] as const) {
    test(`Xtream plays and reopens a favorite with alternate provider dates (${shape})`, async ({
        page,
    }) => {
        const sameObject = shape === 'both dates in info';
        const noCatalogTmdb = shape === 'catalog format without TMDB ID';
        const dateInCatalogYear = shape === 'date in catalog release_year';
        const catalogFormat =
            shape === 'catalog format only' || sameObject || noCatalogTmdb;
        const tmdbInInfo =
            shape === 'TMDB in info only' || catalogFormat || dateInCatalogYear;
        await start(page);
        await page.route(`${backend}/xtream?**`, async (route) => {
            const action = new URL(route.request().url()).searchParams.get(
                'action'
            );
            if (action === 'get_vod_streams') {
                await route.fulfill({
                    json: {
                        payload: [
                            {
                                stream_id: 62000,
                                name: 'Synthetic movie',
                                ...(tmdbInInfo &&
                                    !dateInCatalogYear && {
                                        tmdb_id: noCatalogTmdb ? undefined : 17,
                                        release_year: 2020,
                                    }),
                                ...(dateInCatalogYear && {
                                    release_year: '2020-01-01',
                                    year: 2019,
                                }),
                                ...(catalogFormat && {
                                    container_extension: 'mp4',
                                }),
                            },
                        ],
                    },
                });
                return;
            }
            if (action === 'get_vod_info') {
                const stream = {
                    stream_id: 62000,
                    ...(!catalogFormat && { container_extension: 'mp4' }),
                };
                await route.fulfill({
                    json: {
                        payload: {
                            ...(shape === 'top-level stream' && stream),
                            info: sameObject
                                ? {
                                      tmdb_id: 17,
                                      year: 2021,
                                      releasedate: '2020-01-01',
                                  }
                                : { tmdb_id: 17, releaseDate: '2021-01-01' },
                            movie_data: {
                                ...(shape !== 'top-level stream' && stream),
                                ...(!tmdbInInfo && {
                                    tmdb_id: 17,
                                }),
                                ...(!sameObject &&
                                    !dateInCatalogYear && {
                                        release_year: 2020,
                                    }),
                            },
                        },
                    },
                });
                return;
            }
            await route.fallback();
        });
        await addSource(page, 'xtream');
        await nav(page, 'Movies');
        await page.locator('.poster-grid .poster-card').first().click();
        await page.getByRole('button', { name: 'Watch now' }).click();
        const video = page.locator('video');
        await expect(video).toHaveAttribute('src', /\/62000\.mp4$/);
        await expect
            .poll(() =>
                video.evaluate(
                    (element: HTMLVideoElement) => element.currentTime
                )
            )
            .toBeGreaterThan(0.3);
        await page.keyboard.press('Escape');
        await page
            .getByRole('button', { name: '♡ Add to favorites', exact: true })
            .click();
        await expect(
            page.getByRole('button', { name: '♥ Saved', exact: true })
        ).toBeVisible();
        await page.reload();
        await nav(page, 'Favorites');
        await page.locator('.poster-card').first().click();
        await page.locator('[data-focus="detail-play"]').click();
        await expect(video).toHaveAttribute('src', /\/62000\.mp4$/);
        await expect
            .poll(() =>
                video.evaluate(
                    (element: HTMLVideoElement) => element.currentTime
                )
            )
            .toBeGreaterThan(0.3);
    });
}

for (const tmdbId of [17, undefined])
    test(`Xtream keeps the same favorite when details arrive after saving (${tmdbId ?? 'year only'})`, async ({
        page,
    }) => {
        await start(page);
        let releaseDetails!: () => void;
        const detailsReady = new Promise<void>((resolve) => {
            releaseDetails = resolve;
        });
        try {
            await page.route(`${backend}/xtream?**`, async (route) => {
                const action = new URL(route.request().url()).searchParams.get(
                    'action'
                );
                if (action === 'get_vod_streams') {
                    await route.fulfill({
                        json: {
                            payload: [
                                {
                                    stream_id: 62000,
                                    tmdb_id: tmdbId,
                                    year: 2020,
                                    name: 'Synthetic catalog title',
                                },
                            ],
                        },
                    });
                    return;
                }
                if (action === 'get_vod_info') {
                    await detailsReady;
                    await route.fulfill({
                        json: {
                            payload: {
                                info: {
                                    name: 'Synthetic detail title',
                                    tmdb_id: 17,
                                    releaseDate: '2021-01-01',
                                },
                                movie_data: {
                                    stream_id: 62000,
                                    release_year: 2020,
                                    container_extension: 'mp4',
                                },
                            },
                        },
                    });
                    return;
                }
                await route.fallback();
            });
            await addSource(page, 'xtream');
            await nav(page, 'Movies');
            await page.locator('.poster-grid .poster-card').first().click();
            const favorite = page.locator('[data-focus="favorite"]');
            await expect(
                page.getByRole('heading', { name: 'Synthetic catalog title' })
            ).toBeVisible();
            await favorite.click();
            await expect(favorite).toHaveAttribute('aria-pressed', 'true');
            releaseDetails();
            await expect(
                page.getByRole('heading', { name: 'Synthetic detail title' })
            ).toBeVisible();
            await expect(favorite).toHaveAttribute('aria-pressed', 'true');
            await page.reload();
            await nav(page, 'Favorites');
            await page.locator('.poster-card').first().click();
            await page.locator('[data-focus="detail-play"]').click();
            await expect(page.locator('video')).toHaveAttribute(
                'src',
                /\/62000\.mp4$/
            );
            await page.keyboard.press('Escape');
            await favorite.click();
            await expect(favorite).toHaveAttribute('aria-pressed', 'false');
            await page.reload();
            await nav(page, 'Favorites');
            await expect(page.locator('.poster-card')).toHaveCount(0);
        } finally {
            releaseDetails();
        }
    });
