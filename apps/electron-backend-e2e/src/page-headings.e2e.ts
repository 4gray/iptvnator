import type { Page } from '@playwright/test';
import {
    addStalkerPortal,
    addXtreamPortal,
    clickFirstGridListCard,
    closeElectronApp,
    expect,
    goToDashboard,
    importM3uPlaylistFromNativeDialog,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    openSources,
    resetMockServers,
    saveSettings,
    setSwitch,
    test,
    waitForM3uCatalog,
    waitForStalkerCatalog,
    waitForXtreamWorkspaceReady,
    writeTemporaryM3uFile,
} from './electron-test-fixtures';
import { expectPageStructure } from './page-headings.support';
import { navigateWithinWorkspace } from './workspace-route.e2e-support';

/**
 * Every screen names itself with exactly one h1, skips no heading level and
 * gives each landmark its own name (UI-45).
 */

const XTREAM = { username: 'marketing', password: 'marketing' };

function portalPath(page: Page): string {
    const match = new URL(page.url()).pathname.match(
        /\/workspace\/(?:xtreams|stalker|playlists)\/[^/]+/
    );
    if (!match) throw new Error(`Not on a source route: ${page.url()}`);
    return match[0];
}

const channels = (page: Page) => page.getByTestId('channel-item');

/** Favorites and recent share a page, so wait for the destination's title. */
const COLLECTION_HEADINGS: Record<string, RegExp> = {
    favorites: /favorit/i,
    recent: /recent/i,
};

/** The host of each source view, so a check never audits the previous one. */
const VIEW_HOSTS: Record<string, string> = {
    'recently-added': 'app-recently-added',
    search: 'app-search-layout',
    discover: 'app-discover-view',
};

async function checkView(page: Page, source: string, view: string) {
    await navigateWithinWorkspace(page, `${portalPath(page)}/${view}`);
    if (view === 'radio') {
        await expectPageStructure(page, `${source} radio`, /radio/i);
        return;
    }
    await expect(page.locator(VIEW_HOSTS[view])).toBeVisible();
    await expectPageStructure(page, `${source} ${view}`);
}

async function checkGridAndDetail(page: Page, screen: string): Promise<void> {
    await expect(
        page.locator('.category-content-layout mat-card').first()
    ).toBeVisible({ timeout: 20_000 });
    await expectPageStructure(page, `${screen} grid`);
    const title = await clickFirstGridListCard(page);
    await expect(
        page.locator('app-portal-detail-shell .details__title')
    ).toBeVisible({ timeout: 20_000 });
    // The detail replaces the list: the h1 is the item, not the category.
    await expectPageStructure(page, `${screen} detail`, title);
}

async function checkGuide(page: Page, source: string): Promise<void> {
    await page.keyboard.press('g');
    await expect(page.locator('app-epg-guide')).toBeVisible();
    await expectPageStructure(
        page,
        `${source} programme guide`,
        'Programme guide'
    );
    await page.keyboard.press('g');
    await expect(page.locator('app-epg-guide')).toHaveCount(0);
}

async function checkCollections(page: Page, source: string): Promise<void> {
    for (const path of ['/global-favorites', '/global-recent']) {
        await navigateWithinWorkspace(page, `/workspace${path}`);
        await expectPageStructure(
            page,
            `${source} ${path}`,
            COLLECTION_HEADINGS[path.replace('/global-', '')]
        );
    }
}

test('@electron @a11y M3U screens, Sources and the dashboard have one main heading', async ({
    dataDir,
}) => {
    test.setTimeout(180_000);
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    try {
        await navigateWithinWorkspace(page, '/workspace/sources');
        await expect(
            page.locator('app-recent-playlists app-state-view, app-empty-state')
        ).not.toHaveCount(0);
        await expectPageStructure(page, 'Sources without a source');

        await importM3uPlaylistFromNativeDialog(
            app,
            writeTemporaryM3uFile(dataDir, 'synthetic-headings.m3u', [
                {
                    name: 'Synthetic One',
                    groupTitle: 'Synthetic Group',
                    url: 'http://127.0.0.1:9/one.m3u8',
                },
                {
                    name: 'Synthetic Two',
                    groupTitle: 'Synthetic Other',
                    url: 'http://127.0.0.1:9/two.m3u8',
                },
            ])
        );
        await waitForM3uCatalog(page);
        const source = portalPath(page);
        await expectPageStructure(page, 'M3U all channels');

        await channels(page).first().locator('.channel-content').click();
        await expect(page.locator('app-web-player-view')).toBeVisible();
        await expectPageStructure(page, 'M3U playback');
        await checkGuide(page, 'M3U');
        await page
            .locator('app-workspace-shell-header .header-sidebar-toggle')
            .click();
        await expect(page.locator('.sidebar').first()).toHaveClass(
            /sidebar-collapsed/
        );
        await expectPageStructure(page, 'M3U playback, channels hidden');
        await page
            .locator('app-workspace-shell-header .header-sidebar-toggle')
            .click();

        await navigateWithinWorkspace(page, `${source}/groups`);
        await expect(page.locator('.group-nav-item').first()).toBeVisible();
        await expectPageStructure(page, 'M3U groups');

        for (const view of ['favorites', 'recent']) {
            await navigateWithinWorkspace(page, `${source}/${view}`);
            await expectPageStructure(
                page,
                `M3U ${view}`,
                COLLECTION_HEADINGS[view]
            );
        }
        await checkCollections(page, 'M3U');

        await openSources(page);
        await expect(page.locator('app-source-row').first()).toBeVisible();
        await expectPageStructure(page, 'Sources', /sources/i);
        await goToDashboard(page);
        await expectPageStructure(page, 'Dashboard', 'Dashboard');
        await navigateWithinWorkspace(page, '/workspace/downloads');
        await expectPageStructure(page, 'Downloads', 'Downloads');
        await navigateWithinWorkspace(page, '/workspace/search');
        await expect(page.locator('app-search-layout')).toBeVisible();
        await expectPageStructure(page, 'Global search');
    } finally {
        await closeElectronApp(app);
    }
});

test('@electron @a11y an M3U movie names the page instead of its channel list', async ({
    dataDir,
}) => {
    test.setTimeout(120_000);
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    try {
        await page.route('https://api.themoviedb.org/**', (route) =>
            route.fulfill({ json: { results: [] } })
        );
        await openSettings(page);
        await openSettingsSection(page, 'tmdb');
        await setSwitch(
            page.getByTestId('tmdb-enabled').getByRole('switch'),
            true
        );
        await page.getByTestId('tmdb-api-key').fill('fictional-e2e-key');
        await saveSettings(page);
        await goToDashboard(page);
        await importM3uPlaylistFromNativeDialog(
            app,
            writeTemporaryM3uFile(dataDir, 'synthetic-movie.m3u', [
                {
                    name: 'Synthetic Movie (2021)',
                    groupTitle: 'Synthetic Movies',
                    url: 'http://127.0.0.1:9/movie.mp4',
                },
            ])
        );
        await waitForM3uCatalog(page);
        await channels(page).first().locator('.channel-content').click();
        // The movie starts playing: the player's title stands in for the hero.
        await expect(page.locator('app-portal-inline-player')).toBeVisible();
        await expectPageStructure(page, 'M3U movie playing', /Synthetic Movie/);
        await page
            .locator('app-portal-inline-player')
            .getByRole('button', { name: 'Close player' })
            .click();
        await expect(
            page.locator('[data-testid="m3u-vod-play"]')
        ).toBeVisible();
        await expectPageStructure(page, 'M3U movie detail', /Synthetic Movie/);
    } finally {
        await closeElectronApp(app);
    }
});

test('@electron @a11y @xtream Xtream screens have one main heading', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(240_000);
    await resetMockServers(request, ['xtream']);
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    try {
        await addXtreamPortal(page, XTREAM);
        await waitForXtreamWorkspaceReady(page);
        const source = portalPath(page);

        for (const type of ['vod', 'series']) {
            await navigateWithinWorkspace(page, `${source}/${type}`);
            await checkGridAndDetail(page, `Xtream ${type}`);
        }

        await navigateWithinWorkspace(page, `${source}/live`);
        await expect(
            page.locator('.live-all-items-grid mat-card').first()
        ).toBeVisible({ timeout: 20_000 });
        await expectPageStructure(page, 'Xtream live, all items');
        await page
            .locator('app-workspace-context-panel .category-item')
            .first()
            .click();
        await expect(channels(page).first()).toBeVisible({ timeout: 20_000 });
        await expectPageStructure(page, 'Xtream live category');
        await channels(page).first().locator('.channel-content').click();
        await expect(page.locator('app-web-player-view')).toBeVisible();
        await expectPageStructure(page, 'Xtream live playback');
        await checkGuide(page, 'Xtream');
        await page.getByTestId('context-hide-categories').click();
        await expect(page.getByTestId('live-category-dropdown')).toBeVisible();
        await expectPageStructure(page, 'Xtream live, categories folded');
        await page
            .locator('app-workspace-shell-header .header-sidebar-toggle')
            .click();
        await expectPageStructure(page, 'Xtream live, panels hidden');

        for (const view of ['recently-added', 'search', 'discover']) {
            await checkView(page, 'Xtream', view);
        }
        for (const view of ['favorites', 'recent']) {
            await navigateWithinWorkspace(page, `${source}/${view}`);
            await expectPageStructure(
                page,
                `Xtream ${view}`,
                COLLECTION_HEADINGS[view]
            );
        }
        await checkCollections(page, 'Xtream');
    } finally {
        await closeElectronApp(app);
    }
});

test('@electron @a11y @stalker Stalker screens have one main heading', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(240_000);
    await resetMockServers(request, ['stalker']);
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    try {
        await addStalkerPortal(page);
        await waitForStalkerCatalog(page);
        const source = portalPath(page);
        await checkGridAndDetail(page, 'Stalker vod');

        await navigateWithinWorkspace(page, `${source}/series`);
        await page
            .locator('app-workspace-context-panel .category-item')
            .first()
            .click();
        await checkGridAndDetail(page, 'Stalker series');

        await navigateWithinWorkspace(page, `${source}/itv`);
        await expect(page.locator('app-stalker-itv-all-items')).toBeVisible({
            timeout: 20_000,
        });
        await expectPageStructure(page, 'Stalker live, all channels');
        await page
            .locator('app-workspace-context-panel .category-item')
            .nth(1)
            .click();
        await expect(channels(page).first()).toBeVisible({ timeout: 20_000 });
        await expectPageStructure(page, 'Stalker live category');
        await channels(page).first().locator('.channel-content').click();
        await expect(page.locator('app-web-player-view')).toBeVisible();
        await expectPageStructure(page, 'Stalker live playback');
        await page.getByTestId('context-hide-categories').click();
        await expect(page.getByTestId('live-category-dropdown')).toBeVisible();
        await expectPageStructure(page, 'Stalker live, categories folded');
        await page
            .locator('app-workspace-shell-header .header-sidebar-toggle')
            .click();
        await expectPageStructure(page, 'Stalker live, panels hidden');

        for (const view of ['radio', 'search', 'discover']) {
            await checkView(page, 'Stalker', view);
        }
        for (const view of ['favorites', 'recent']) {
            await navigateWithinWorkspace(page, `${source}/${view}`);
            await expectPageStructure(
                page,
                `Stalker ${view}`,
                COLLECTION_HEADINGS[view]
            );
        }
        await checkCollections(page, 'Stalker');
    } finally {
        await closeElectronApp(app);
    }
});

test('@electron @a11y every Settings section has one main heading', async ({
    dataDir,
}) => {
    test.setTimeout(180_000);
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    try {
        await openSettings(page);
        const links = page.locator('.settings-section-item');
        await expect(links.first()).toBeVisible();
        const sections = await links.evaluateAll((items) =>
            items.map((item) =>
                (item.getAttribute('data-test-id') ?? '').replace(
                    'settings-section-',
                    ''
                )
            )
        );
        expect(sections.length).toBeGreaterThanOrEqual(12);
        for (const section of sections) {
            const link = page.getByTestId(`settings-section-${section}`);
            const isOpen =
                (await link.getAttribute('aria-current')) !== null ||
                (await link.evaluate((item) =>
                    item.classList.contains('active')
                ));
            const previous = await page
                .locator('.settings-group__header h1')
                .first()
                .textContent();
            await openSettingsSection(page, section);
            await expect(page.locator('.settings-group__header')).toBeVisible();
            // A new section must replace the previous one's title.
            await expectPageStructure(
                page,
                `Settings ${section}`,
                isOpen ? undefined : (heading) => heading !== previous?.trim()
            );
        }
        await navigateWithinWorkspace(
            page,
            '/workspace/settings/general',
            '?q=theme'
        );
        await expect(page.locator('app-settings-search-results')).toBeVisible();
        await expectPageStructure(page, 'Settings search');
    } finally {
        await closeElectronApp(app);
    }
});
