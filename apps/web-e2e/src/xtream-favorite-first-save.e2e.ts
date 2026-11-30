import { expect, test } from './fixtures';
import {
    addXtreamPortal,
    DEFAULT_PASSWORD,
    DEFAULT_USERNAME,
    interceptXtreamRequests,
    MOCK_SERVER,
} from './xtream-series-playback.fixture';

test.beforeEach(async ({ page, request }) => {
    await request.post(`${MOCK_SERVER}/reset?username=user1&password=pass1`);
    await page.goto('/');
    await interceptXtreamRequests(page);
});

test('@xtream @collections a first PWA favorite treats a catalog release date as a hint', async ({
    page,
    request,
}) => {
    const response = await request.get(`${MOCK_SERVER}/player_api.php`, {
        params: {
            username: DEFAULT_USERNAME,
            password: DEFAULT_PASSWORD,
            action: 'get_vod_streams',
        },
    });
    expect(response.ok()).toBeTruthy();
    const [movie] = await response.json();
    const title = 'Synthetic selected film';
    await page.route('**/localhost:3000/xtream**', async (route) => {
        const url = new URL(route.request().url());
        const action = url.searchParams.get('action');
        if (action === 'get_vod_streams') {
            const row = {
                stream_id: movie.stream_id,
                name: title,
                category_id: movie.category_id,
                tmdb_id: 17,
                release_year: '2020-01-01',
            };
            await route.fulfill({
                json: {
                    payload: [
                        row,
                        {
                            ...row,
                            name: 'Synthetic competing film',
                            tmdb_id: 18,
                        },
                    ],
                },
            });
            return;
        }
        if (action === 'get_vod_info') {
            await route.fulfill({
                json: {
                    payload: {
                        info: {
                            name: title,
                            tmdb_id: 17,
                            releasedate: '2021-01-01',
                        },
                        movie_data: {
                            stream_id: movie.stream_id,
                            category_id: movie.category_id,
                            container_extension: 'mp4',
                        },
                    },
                },
            });
            return;
        }
        await route.fallback();
    });
    await addXtreamPortal(page, { name: 'Synthetic duplicate catalog' });
    const rawId = new URL(page.url()).pathname
        .replace(/\/vod.*$/, '')
        .split('/')
        .pop();
    if (!rawId) throw new Error('Missing playlist ID');
    await page
        .locator(`[data-category-id="${movie.category_id}"]`)
        .first()
        .click();
    await page.getByText(title, { exact: true }).first().click();
    await page
        .getByRole('button', { name: 'Add to favorites', exact: true })
        .first()
        .click();
    await expect(
        page
            .getByRole('button', { name: 'Remove from favorites', exact: true })
            .first()
    ).toBeVisible();
    await expect
        .poll(() =>
            page.evaluate(
                ({ playlistId, key }) =>
                    JSON.parse(
                        localStorage.getItem('xtream-collection-items') ?? '{}'
                    )[playlistId]?.[key],
                {
                    playlistId: decodeURIComponent(rawId),
                    key: `movie:${movie.stream_id}`,
                }
            )
        )
        .toMatchObject({ title, tmdb_id: 17, release_year: 2021 });

    await page.reload();
    await expect(
        page.getByRole('heading', { name: title, exact: true })
    ).toBeVisible();
    await page.goto('/workspace/global-favorites');
    const saved = page.getByRole('button', { name: title, exact: true });
    await expect(saved).toBeEnabled();
    await saved.click();
    await expect(
        page.getByRole('heading', { name: title, exact: true })
    ).toBeVisible();
});
