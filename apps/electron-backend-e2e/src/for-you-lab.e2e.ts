import type { Page } from '@playwright/test';
import {
    addXtreamPortal,
    clickCategoryByNameExact,
    clickGridListCardByTitle,
    closeElectronApp,
    expect,
    goToDashboard,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    resetMockServers,
    saveSettings,
    setSwitch,
    test,
    waitForXtreamWorkspaceReady,
    xtreamMockServer,
} from './electron-test-fixtures';
import { fetchXtreamVodFixture, getXtreamTitle } from './portal-mock-fixtures';

const TMDB_ID_BASE = 910000;

async function enableForYou(page: Page) {
    await openSettings(page);
    await openSettingsSection(page, 'tmdb');
    await setSwitch(page.getByTestId('tmdb-enabled').getByRole('switch'), true);
    await page.getByTestId('tmdb-api-key').fill('fictional-e2e-key');
    await saveSettings(page);
    await openSettingsSection(page, 'labs');
    await setSwitch(
        page.getByTestId('labs-forYou-toggle').getByRole('switch'),
        true
    );
}

async function favoriteMovie(page: Page, category: string, title: string) {
    await page.getByRole('link', { name: 'Movies', exact: true }).click();
    await clickCategoryByNameExact(page, category);
    await clickGridListCardByTitle(page, title);
    // A previous title's hero can remain mounted during navigation. Its
    // Remove button is not proof that the newly selected title was favorited.
    const detail = page.locator('app-portal-detail-shell').filter({
        has: page.getByRole('heading', { name: title, exact: true, level: 1 }),
    });
    const add = detail.getByRole('button', {
        name: 'Add to favorites',
        exact: true,
    });
    const remove = detail.getByRole('button', {
        name: 'Remove from favorites',
        exact: true,
    });
    let clicked = false;
    // The hero can also re-render when the TMDB answer arrives, so retry a
    // lost click, but never accept Remove until we actually clicked Add.
    await expect(async () => {
        await expect(detail).toBeVisible({ timeout: 2_000 });
        if (!clicked || (await add.isVisible())) {
            await expect(add).toBeVisible({ timeout: 2_000 });
            await add.click();
            clicked = true;
        }
        await expect(remove).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 20_000 });
}

/**
 * Settings → Labs → For you: two favorited movies become the titles the
 * page starts from. The mix ranks all suggestions together and narrows to a
 * genre; by title, what both recommend leads, the rest sits under its own
 * title, a title can be switched off and a suggestion hidden. A list of
 * the viewer's own, filled from the TMDB search, takes the history's place.
 */
test('@for-you @electron @tmdb the For you lab groups suggestions by the title behind them', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(180_000);
    await resetMockServers(request, ['xtream']);
    // A fictional catalog with generated local artwork.
    const credentials = { username: 'marketing', password: 'marketing' };
    const fixture = await fetchXtreamVodFixture(request, credentials);
    const titles = fixture.items.slice(0, 7).map(getXtreamTitle);
    expect(titles).toHaveLength(7);
    const [first, second] = titles;
    const idOf = (title: string) => TMDB_ID_BASE + titles.indexOf(title);
    // The detail view asks TMDB by the id the provider states for a movie.
    const titleByProviderId = new Map<number, string>();
    for (const [index, title] of [first, second].entries()) {
        const response = await request.get(
            `${xtreamMockServer}/player_api.php`,
            {
                params: {
                    ...credentials,
                    action: 'get_vod_info',
                    vod_id: String(fixture.items[index].stream_id),
                },
            }
        );
        titleByProviderId.set(
            Number((await response.json()).info.tmdb_id),
            title
        );
    }
    const result = (title: string) => ({
        id: idOf(title),
        title,
        original_title: title,
        media_type: 'movie',
        // Drama and comedy by turns, for the genre chips.
        genre_ids: [titles.indexOf(title) % 2 === 0 ? 18 : 35],
    });
    // Titles 3 to 5 are recommended by both seeds, 2 and 6 by one each.
    const recommended: Record<string, string[]> = {
        [first]: titles.slice(2, 6),
        [second]: titles.slice(3, 7),
    };

    const app = await launchElectronApp(dataDir);
    try {
        const page = app.mainWindow;
        await page.route('https://api.themoviedb.org/**', (route) => {
            const url = new URL(route.request().url());
            if (url.pathname.includes('/search/')) {
                const query = url.searchParams.get('query') ?? '';
                const hit = titles.find((title) => title === query);
                return route.fulfill({
                    json: { results: hit ? [result(hit)] : [] },
                });
            }
            const id = Number(url.pathname.split('/').pop());
            const title =
                titleByProviderId.get(id) ?? titles[id - TMDB_ID_BASE];
            return route.fulfill({
                json: title
                    ? {
                          ...result(title),
                          id,
                          credits: { cast: [], crew: [] },
                          recommendations: {
                              results: (recommended[title] ?? []).map(result),
                          },
                      }
                    : { results: [] },
            });
        });
        await enableForYou(page);
        await goToDashboard(page);
        await addXtreamPortal(page, credentials);
        await waitForXtreamWorkspaceReady(page);
        await favoriteMovie(page, fixture.categoryName, first);
        await favoriteMovie(page, fixture.categoryName, second);

        await openSettings(page);
        await openSettingsSection(page, 'labs');
        await page.getByTestId('labs-forYou-open').click();
        await page.waitForURL(/\/workspace\/for-you$/);

        const rails = page.getByTestId('for-you-rail');
        // The page opens on the mix: one ranked rail of everything.
        await expect(rails.first()).toContainText('Best matches', {
            timeout: 30_000,
        });
        for (const title of titles.slice(2, 7)) {
            await expect(rails.first()).toContainText(title);
        }
        await page
            .getByTestId('for-you-genre')
            .filter({ hasText: 'Comedy' })
            .click();
        await expect(rails.first()).toContainText(titles[3]);
        await expect(page.getByTestId('for-you-page')).not.toContainText(
            titles[2]
        );
        await page.getByRole('button', { name: 'All', exact: true }).click();
        await expect(rails.first()).toContainText(titles[2]);

        await page.getByTestId('for-you-layout-titles').click();
        await expect(rails).toHaveCount(3, { timeout: 30_000 });
        await expect(rails.nth(0)).toContainText(
            'Suggested by several of your titles'
        );
        for (const title of titles.slice(3, 6)) {
            await expect(rails.nth(0)).toContainText(title);
        }
        const seeds = page.getByTestId('for-you-seed');
        await expect(seeds).toHaveCount(2);

        // Switching the first title off leaves the second one's suggestions.
        await seeds.filter({ hasText: first }).getByRole('switch').click();
        await expect(rails).toHaveCount(1);
        for (const title of titles.slice(3, 7)) {
            await expect(rails.first()).toContainText(title);
        }
        await expect(page.getByTestId('for-you-page')).not.toContainText(
            titles[2]
        );
        await expect(seeds.filter({ hasText: first })).toContainText(
            'Not counted'
        );
        await seeds.filter({ hasText: first }).getByRole('switch').click();
        await expect(rails).toHaveCount(3);

        // "Not interested" hides one card until it is shown again.
        const card = rails.nth(0).getByRole('link', { name: titles[3] });
        await card.click({ button: 'right' });
        await page.getByRole('menuitem', { name: 'Not interested' }).click();
        await expect(rails.nth(0)).not.toContainText(titles[3]);
        const hidden = page.getByTestId('for-you-hidden');
        await expect(hidden).toContainText('Hidden suggestions: 1');
        await hidden.getByRole('button', { name: 'Show again' }).click();
        await expect(page.getByTestId('for-you-page')).toContainText(titles[3]);

        // A list of the viewer's own: one title found on TMDB replaces the
        // history as what the page starts from.
        await page.getByTestId('for-you-list-new').click();
        await expect(page.getByTestId('for-you-page')).toContainText(
            'Add a few titles'
        );
        // The name is asked for once; saved, its field goes away.
        await page.getByTestId('for-you-list-name').fill('Friday evening');
        await page.getByTestId('for-you-list-save').click();
        await expect(page.getByTestId('for-you-list-name')).toHaveCount(0);
        await expect(page.getByTestId('for-you-list')).toHaveText(
            'Friday evening'
        );
        await page.getByTestId('for-you-search').fill(first);
        await page.getByTestId('for-you-search-result').first().click();
        await expect(seeds).toHaveCount(1);
        await expect(seeds.first()).toContainText('Added by you');
        await expect(rails).toHaveCount(1, { timeout: 30_000 });
        await expect(rails.first()).toContainText(`Similar to ${first}`);
        for (const title of titles.slice(2, 6)) {
            await expect(rails.first()).toContainText(title);
        }
        // A title of the list is switched off like a watched one.
        await seeds.first().getByRole('switch').click();
        await expect(seeds.first()).toContainText('Not counted');
        await expect(rails).toHaveCount(0);
        await seeds.first().getByRole('switch').click();
        await expect(rails).toHaveCount(1, { timeout: 30_000 });
        await page.getByTestId('for-you-list-mine').click();
        await expect(rails).toHaveCount(3, { timeout: 30_000 });
        await expect(page.getByTestId('for-you-list')).toHaveCount(1);
    } finally {
        await closeElectronApp(app);
    }
});
