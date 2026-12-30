/** Real navigation and activity for the opt-in cinematic screenshot preset. */
import type { Page } from '@playwright/test';
import { CINEMATIC_MOVIE_TITLE } from './capture-fixtures';
import {
    type CaptureAction,
    openXtreamSection,
} from './capture-navigation-helpers';
import {
    assertCinematicLiveFrame,
    setCinematicLiveActivity,
    waitForCinematicLiveEpg,
} from './capture-cinematic-live';

export async function openCinematicDashboard(page: Page): Promise<void> {
    await setCinematicLiveActivity(page, false);
    await showCinematicDashboard(page);
}

export async function openCinematicLiveDashboard(page: Page): Promise<void> {
    await setCinematicLiveActivity(page, true);
    await showCinematicDashboard(page);
    await waitForCinematicLiveEpg(page);
}

async function openCinematicDiscovery(page: Page): Promise<void> {
    await openCinematicDashboard(page);
    await page
        .locator('[data-test-id="dashboard-tmdb-recommendations-rail"]')
        .waitFor();
    const trending = page.locator(
        '[data-test-id="dashboard-tmdb-trending-rail"]'
    );
    await trending.waitFor();
    // At the end of the page, retain the dashboard's own bottom gutter.
    await trending.evaluate((rail) =>
        rail.scrollIntoView({ block: 'start', behavior: 'instant' })
    );
}

async function showCinematicDashboard(page: Page): Promise<void> {
    await page
        .locator('app-workspace-shell-rail a[href$="/workspace/dashboard"]')
        .click();
    const hero = page.locator('[data-test-id="dashboard-hero"]');
    await hero.waitFor({ state: 'visible', timeout: 30_000 });
    await hero.hover();
    const pause = hero.locator('[data-test-id="dashboard-hero-pause"]');
    if (
        (await pause.count()) &&
        (await pause.getAttribute('aria-pressed')) !== 'true'
    )
        await pause.click();
    await hero
        .locator(
            `[data-test-id="dashboard-hero-dot"][aria-label="Show ${CINEMATIC_MOVIE_TITLE}"]`
        )
        .click();
    await page.waitForFunction(
        (title) => {
            const slide = document.querySelector(
                '[data-test-id="dashboard-hero-slide"]'
            );
            return (
                slide?.querySelector('.hero__title')?.textContent?.trim() ===
                    title &&
                (slide.querySelector('.hero__description')?.textContent
                    ?.length ?? 0) > 100
            );
        },
        CINEMATIC_MOVIE_TITLE,
        { timeout: 20_000 }
    );
    await page
        .locator('[data-test-id="dashboard-continue-watching-rail"]')
        .waitFor();
    await page.mouse.move(0, 0);
}

export async function openCinematicMovie(page: Page): Promise<void> {
    await openCinematicDashboard(page);
    await page
        .locator('[data-test-id="dashboard-favorite-vod-rail"] .rail__card')
        .filter({ hasText: CINEMATIC_MOVIE_TITLE })
        .locator('a.rail__card-link')
        .click();
    await page.waitForURL(/\/workspace\/global-favorites/, { timeout: 30_000 });
    await page
        .locator('app-content-hero')
        .filter({ hasText: CINEMATIC_MOVIE_TITLE })
        .waitFor();
    await expandSynopsis(page);
    // A cold catalog can render the hero before recommendations are matched.
    await page
        .locator('[data-test-id="tmdb-similar"] img.similar-card__poster')
        .nth(7)
        .waitFor({ state: 'visible', timeout: 20_000 });
}

export async function openCinematicSeries(page: Page): Promise<void> {
    await openXtreamSection(page, 'series', 'Urban Drama', 'Skyline Sentinels');
    await page.locator('app-season-container').waitFor();
    await page
        .locator('.episode-list-item, .episode-card')
        .filter({ hasText: 'The Dawn Shift' })
        .waitFor();
    await expandSynopsis(page);
}

async function expandSynopsis(page: Page): Promise<void> {
    const toggle = page.locator(
        'app-content-hero .details__description-toggle[aria-expanded="false"]'
    );
    if (await toggle.count()) await toggle.click();
}

/** Final frame checks wait for text transitions, font metrics and image decode. */
export async function settleCinematicFrame(
    page: Page,
    slug: string
): Promise<void> {
    await page.mouse.move(0, 0);
    await page.evaluate(() =>
        (document.activeElement as HTMLElement | null)?.blur()
    );
    await page.evaluate(async () => {
        await document.fonts.ready;
        const images = [
            ...document.querySelectorAll<HTMLImageElement>('img'),
        ].filter((image) => {
            const rect = image.getBoundingClientRect();
            return (
                rect.width > 0 &&
                rect.height > 0 &&
                rect.bottom > 0 &&
                rect.right > 0 &&
                rect.left < innerWidth &&
                rect.top < innerHeight
            );
        });
        await Promise.all(images.map((image) => image.decode()));
    });
    await page.waitForTimeout(600);
    if (slug === 'dashboard' || slug === 'dashboard-live-channels') {
        const title = await page
            .locator('[data-test-id="dashboard-hero-slide"] .hero__title')
            .textContent();
        if (title?.trim() !== CINEMATIC_MOVIE_TITLE)
            throw new Error('Cinematic hero changed before capture');
    }
    if (
        (slug === 'dashboard' || slug === 'dashboard-discovery') &&
        (await page
            .locator(
                '[data-test-id="dashboard-live-favorites-rail"], [data-test-id="dashboard-recent-live-rail"]'
            )
            .count())
    )
        throw new Error(
            'Live fixtures leaked into the original dashboard variant'
        );
    if (slug === 'dashboard-live-channels')
        await assertCinematicLiveFrame(page);
}

export const CINEMATIC_ACTIONS: Readonly<Record<string, CaptureAction>> = {
    'open-cinematic-dashboard': openCinematicDashboard,
    'open-cinematic-live-dashboard': openCinematicLiveDashboard,
    'open-cinematic-discovery': openCinematicDiscovery,
    'open-cinematic-movie': openCinematicMovie,
    'open-cinematic-series': openCinematicSeries,
};
