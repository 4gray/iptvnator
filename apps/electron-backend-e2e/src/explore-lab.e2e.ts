import type { Page, Route } from '@playwright/test';
import {
    closeElectronApp,
    expect,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    saveSettings,
    setSwitch,
    test,
} from './electron-test-fixtures';

// Synthetic TMDB ids, titles and people only.
const MOVIE = { id: 900101, title: 'Glass Harbour', date: '2031-04-02' };
const PERSON = { id: 900201, name: 'Mara Velde' };

/** Answers the TMDB requests Explore makes, by path. */
function fulfillTmdb(route: Route) {
    const path = new URL(route.request().url()).pathname;
    if (path.includes('/trending/movie/'))
        return route.fulfill({
            json: {
                results: [
                    {
                        id: MOVIE.id,
                        media_type: 'movie',
                        title: MOVIE.title,
                        release_date: MOVIE.date,
                    },
                ],
            },
        });
    if (path.endsWith(`/movie/${MOVIE.id}`))
        return route.fulfill({
            json: {
                id: MOVIE.id,
                title: MOVIE.title,
                release_date: MOVIE.date,
                overview: 'A ferry pilot follows a light across the bay.',
                credits: {
                    cast: [
                        {
                            id: PERSON.id,
                            name: PERSON.name,
                            character: 'Pilot',
                            order: 0,
                        },
                    ],
                    crew: [{ id: 900202, name: 'Ilan Dorr', job: 'Director' }],
                },
                recommendations: {
                    results: [
                        {
                            id: 900102,
                            title: 'Paper Lanterns',
                            release_date: '2030-02-02',
                        },
                    ],
                },
            },
        });
    if (path.endsWith(`/person/${PERSON.id}`))
        return route.fulfill({
            json: {
                id: PERSON.id,
                name: PERSON.name,
                biography: 'A fictional actor.',
                combined_credits: {
                    cast: [
                        {
                            id: MOVIE.id,
                            media_type: 'movie',
                            title: MOVIE.title,
                            release_date: MOVIE.date,
                            character: 'Pilot',
                            vote_count: 50,
                        },
                        {
                            id: 900103,
                            media_type: 'movie',
                            title: 'Northern Static',
                            release_date: '2029-09-09',
                            character: 'Radio Operator',
                            vote_count: 20,
                        },
                        // A talk-show guest spot stays off the map.
                        {
                            id: 900104,
                            media_type: 'tv',
                            name: 'Late Couch',
                            genre_ids: [10767],
                            character: 'Self - Guest',
                            vote_count: 900,
                        },
                    ],
                    crew: [],
                },
            },
        });
    return route.fulfill({ json: { results: [] } });
}

async function enableExplore(page: Page) {
    await openSettings(page);
    await openSettingsSection(page, 'tmdb');
    await setSwitch(page.getByTestId('tmdb-enabled').getByRole('switch'), true);
    await page.getByTestId('tmdb-api-key').fill('fictional-e2e-key');
    await saveSettings(page);
    await openSettingsSection(page, 'labs');
    await setSwitch(
        page.getByTestId('labs-explore-toggle').getByRole('switch'),
        true
    );
}

/**
 * Settings → Labs → Explore: off by default, switched on in Labs, it opens
 * a map from a trending title and follows a person to their filmography.
 */
test('@explore @electron @tmdb the Explore lab maps a title and a person', async ({
    dataDir,
}) => {
    test.setTimeout(120_000);
    const app = await launchElectronApp(dataDir);
    try {
        const page = app.mainWindow;
        await page.route('https://api.themoviedb.org/**', fulfillTmdb);
        await openSettings(page);
        await openSettingsSection(page, 'labs');
        await expect(
            page.getByTestId('labs-explore-toggle').getByRole('switch')
        ).toHaveAttribute('aria-checked', 'false');
        await enableExplore(page);

        await page.getByTestId('labs-explore-open').click();
        await page.waitForURL(/\/workspace\/explore/);
        await page.getByTestId(`explore-seed-movie:${MOVIE.id}`).click();

        const person = page.getByTestId(`explore-node-person:${PERSON.id}`);
        await expect(person).toBeVisible();
        await expect(page.getByTestId('explore-panel')).toContainText(
            MOVIE.title
        );
        await expect(page.getByTestId('explore-legend')).toBeVisible();

        await person.click();
        await expect(page.getByTestId('explore-panel')).toContainText(
            PERSON.name
        );
        await expect(
            page.getByTestId('explore-node-movie:900103')
        ).toBeVisible();
        await expect(page.getByTestId('explore-node-tv:900104')).toHaveCount(0);

        // Back walks the trail, then the start screen, then leaves Explore
        // for the page it was opened from, without cycling.
        const back = page.getByTestId('workspace-header-back');
        await back.click();
        await expect(page.getByTestId('explore-panel')).toContainText(
            MOVIE.title
        );
        await back.click();
        await expect(page.getByTestId('explore-start')).toBeVisible();
        await back.click();
        await page.waitForURL(/\/workspace\/settings\/labs/);
    } finally {
        await closeElectronApp(app);
    }
});
