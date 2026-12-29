/** Offline metadata for the explicit cinematic preset. Never contacts TMDB. */
import type { Page } from '@playwright/test';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
    XTREAM_FIXTURE_CREDENTIALS,
    XTREAM_MOCK_ORIGIN,
} from './capture-fixtures';
import {
    clickHrefSuffix,
    goHome,
    requirePlaylistId,
} from './capture-navigation-helpers';

export const SYNTHETIC_METADATA_KEY = 'iptvnator-synthetic-offline-fixture';

// This tool owns wire fixtures, not application-library imports. The full
// Electron capture verifies these versioned keys against the real resolver.
type TmdbCacheEntry = Parameters<
    NonNullable<Window['electron']>['dbSetTmdbMetadata']
>[0];
const buildDetailsLookupKey = (id: number) => `id:${id}|v2`;
const buildSearchLookupKey = (title: string, year: number | null) =>
    `title:${title.toLowerCase()}|year:${year ?? ''}|v5`;

interface CatalogItem {
    name: string;
    stream_id?: number;
    series_id?: number;
}
interface ProviderInfo {
    name: string;
    plot: string;
    genre: string;
    rating: number | string;
    releasedate?: string;
    releaseDate?: string;
    duration_secs?: number;
    backdrop_path?: string[];
}
export interface MarketingTitle {
    mediaType: 'movie' | 'tv';
    id: number;
    details: ProviderDetails;
}

interface DiscoveryPage {
    results: Array<{ id: number; title: string; poster_path: string }>;
}

interface ProviderDetails {
    info: ProviderInfo;
    seasons?: Array<{
        season_number: number;
        overview: string;
        air_date: string;
    }>;
    episodes?: Record<
        string,
        Array<{
            id: string;
            episode_num: number;
            title: string;
            info: { plot: string; duration_secs: number; releasedate: string };
        }>
    >;
}

async function localJson<T>(url: URL): Promise<T> {
    const response = await fetch(url, {
        signal: AbortSignal.timeout(10_000),
        redirect: 'error',
    });
    if (!response.ok)
        throw new Error(`Synthetic catalog request failed: ${url.pathname}`);
    return response.json() as Promise<T>;
}

async function providerJson<T>(
    action: string,
    params: Record<string, string> = {}
): Promise<T> {
    const url = new URL('/player_api.php', XTREAM_MOCK_ORIGIN);
    url.search = new URLSearchParams({
        ...XTREAM_FIXTURE_CREDENTIALS,
        action,
        ...params,
    }).toString();
    return localJson<T>(url);
}

/** Detail images stay null. Only the two discovery lists need metadata posters. */
export function cinematicCacheRows(
    mediaType: 'movie' | 'tv',
    id: number,
    details: ProviderDetails,
    recommendations: DiscoveryPage = { results: [] }
): TmdbCacheEntry[] {
    const info = details.info;
    const date = info.releasedate ?? info.releaseDate ?? '';
    const year = Number(date.slice(0, 4));
    // The title matcher sends "A & B" to search as "A B".
    const query = info.name.replace(/\s*&\s*/g, ' ').trim();
    const payload = {
        id,
        title: info.name,
        original_title: info.name,
        name: info.name,
        original_name: info.name,
        original_language: 'en',
        overview: info.plot,
        release_date: date,
        first_air_date: date,
        vote_average: Number(info.rating),
        vote_count: 240,
        genres: info.genre
            .split(/,| & /)
            .map((name, index) => ({ id: index + 1, name: name.trim() })),
        runtime: Math.round((info.duration_secs ?? 2640) / 60),
        poster_path: null,
        backdrop_path: null,
        credits: { cast: [], crew: [] },
        videos: { results: [] },
        recommendations,
        ...(mediaType === 'movie'
            ? { release_dates: { results: [] } }
            : { content_ratings: { results: [] } }),
        seasons: (details.seasons ?? []).map((season) => ({
            ...season,
            poster_path: null,
        })),
    };
    const row = (lookupKey: string, body: unknown): TmdbCacheEntry => ({
        mediaType,
        lookupKey,
        language: 'en-US',
        tmdbId: id,
        payload: body === null ? null : JSON.stringify(body),
    });
    return [
        row(buildDetailsLookupKey(id), payload),
        ...[null, year].map((value) =>
            row(buildSearchLookupKey(query, value), null)
        ),
        ...(details.seasons ?? []).map((season) =>
            row(`id:${id}|season:${season.season_number}`, {
                ...season,
                name: `Season ${season.season_number}`,
                poster_path: null,
                episodes: (
                    details.episodes?.[String(season.season_number)] ?? []
                ).map((episode) => ({
                    id: Number(episode.id),
                    episode_number: episode.episode_num,
                    season_number: season.season_number,
                    name: episode.title,
                    overview: episode.info.plot,
                    air_date: episode.info.releasedate,
                    runtime: Math.round(episode.info.duration_secs / 60),
                    still_path: null,
                })),
            })
        ),
    ];
}

export async function loadMarketingCatalog(): Promise<MarketingTitle[]> {
    const titles: MarketingTitle[] = [];
    for (const type of ['movie', 'tv'] as const) {
        const catalog = await providerJson<CatalogItem[]>(
            type === 'movie' ? 'get_vod_streams' : 'get_series'
        );
        for (const item of catalog) {
            const id = item.stream_id ?? item.series_id;
            if (!id) throw new Error('Synthetic catalog identity missing');
            const details = await providerJson<ProviderDetails>(
                type === 'movie' ? 'get_vod_info' : 'get_series_info',
                type === 'movie'
                    ? { vod_id: String(id) }
                    : { series_id: String(id) }
            );
            titles.push({ mediaType: type, id, details });
        }
    }
    return titles;
}

/** Match only catalog posters. Unknown names, foreign URLs and query strings fail closed. */
export function discoveryPage(
    page: DiscoveryPage,
    catalog: readonly MarketingTitle[]
): DiscoveryPage {
    const results = page.results.map((entry) => {
        if (
            !catalog.some(
                ({ id, details }) =>
                    id === entry.id && details.info.name === entry.title
            ) ||
            !/^\/poster\/[a-z0-9-]+\.svg$/.test(entry.poster_path)
        )
            throw new Error('Unrecognized synthetic discovery poster');
        return {
            ...entry,
            poster_path: `/iptvnator-fixture${entry.poster_path}`,
        };
    });
    return { results };
}

export async function seedCinematicMetadata(
    page: Page,
    catalog: readonly MarketingTitle[]
): Promise<void> {
    const rows: TmdbCacheEntry[] = [];
    for (const { id, mediaType, details } of catalog) {
        const metadata = await localJson<{ recommendations: DiscoveryPage }>(
            new URL(`/tmdb/3/${mediaType}/${id}`, XTREAM_MOCK_ORIGIN)
        );
        rows.push(
            ...cinematicCacheRows(
                mediaType,
                id,
                details,
                discoveryPage(metadata.recommendations, catalog)
            )
        );
    }
    for (const mediaType of ['movie', 'tv'] as const) {
        const trending = await localJson<DiscoveryPage>(
            new URL(`/tmdb/3/trending/${mediaType}/week`, XTREAM_MOCK_ORIGIN)
        );
        rows.push({
            mediaType,
            lookupKey: 'trending:week',
            language: 'en-US',
            tmdbId: null,
            payload: JSON.stringify(discoveryPage(trending, catalog).results),
        });
    }
    // The real rail builds absolute CDN URLs. Substitute only fixture-marked
    // poster bindings before Chromium sees a URL. G3 and G4 remain unchanged:
    // every actual request and every image in the DOM must still be local.
    await page.addInitScript((origin) => {
        const prototype = HTMLImageElement.prototype;
        const descriptor = Object.getOwnPropertyDescriptor(prototype, 'src');
        const assign = descriptor?.set;
        if (!assign) throw new Error('Image source setter unavailable');
        Object.defineProperty(prototype, 'src', {
            ...descriptor,
            set(value: string) {
                const match =
                    /^https:\/\/image\.tmdb\.org\/t\/p\/w500\/iptvnator-fixture(\/poster\/[a-z0-9-]+\.svg)$/.exec(
                        value
                    );
                assign.call(
                    this,
                    match ? origin + '/assets/marketing' + match[1] : value
                );
            },
        });
    }, XTREAM_MOCK_ORIGIN);
    await page.evaluate(async (entries) => {
        if (!window.electron?.dbSetTmdbMetadata)
            throw new Error('Metadata cache bridge unavailable');
        for (const entry of entries)
            await window.electron.dbSetTmdbMetadata(entry);
    }, rows);

    // Settings are written only in the newly created capture profile; reload
    // makes the real settings store and normal enrichment path consume them.
    await page.evaluate(async (key) => {
        await new Promise<void>((resolve, reject) => {
            const request = indexedDB.open('ngStorage');
            request.onerror = () =>
                reject(new Error('Cannot open demo settings'));
            request.onsuccess = () => {
                const db = request.result;
                const transaction = db.transaction('localStorage', 'readwrite');
                const store = transaction.objectStore('localStorage');
                const get = store.get('settings');
                get.onsuccess = () =>
                    store.put(
                        {
                            ...get.result,
                            language: 'en',
                            tmdb: { enabled: true, apiKey: key },
                            dashboardRails: {
                                ...get.result?.dashboardRails,
                                tmdbTrending: true,
                                tmdbRecommendations: true,
                            },
                        },
                        'settings'
                    );
                transaction.oncomplete = () => {
                    db.close();
                    resolve();
                };
                transaction.onerror = () => {
                    db.close();
                    reject(new Error('Cannot save demo settings'));
                };
            };
        });
    }, SYNTHETIC_METADATA_KEY);
    await page.goto(
        pathToFileURL(path.resolve('dist/apps/web/index.html')).href
    );
    await page.waitForSelector('app-workspace-shell-rail', { timeout: 30_000 });

    // The last imported source is M3U. Activate the catalog once so even the
    // first visit to global Favorites can match similar titles in this source.
    await goHome(page);
    await clickHrefSuffix(
        page,
        `/workspace/xtreams/${requirePlaylistId('xtreams')}/vod`
    );
    await page
        .locator('app-workspace-context-panel .category-item')
        .filter({ hasText: 'Action & Mystery' })
        .first()
        .click();
    await page.locator('.category-content-layout mat-card').first().waitFor();
}
