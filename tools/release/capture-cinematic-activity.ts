/** The standard capture and the offline metadata preset start with the same library. */
import type { Page } from '@playwright/test';
import type { MarketingTitle } from './capture-cinematic-cache';
import { CINEMATIC_MOVIE_TITLE } from './capture-fixtures';
import { requirePlaylistId } from './capture-navigation-helpers';

// Curate the first viewport by title, not provider array index. Each tuple
// gives percent watched, then the actual episode to resume for a series.
const history: [string, number, number?, number?][] = [
    [CINEMATIC_MOVIE_TITLE, 28],
    ['The Paper Astronaut', 61],
    ['Summer Static', 17],
    ['Skyline Sentinels', 53, 1, 1],
    ['Open Late', 72],
    ['Field Notes', 39],
    ['Starfall Academy', 24, 2, 3],
    ['House of Tides', 83],
    ['Parallel Kitchens', 48],
    ['The Aegis Club', 66, 1, 4],
    ['A Thousand Steps', 32],
    ['Willow Engine', 15],
    ['The Small Hours', 57],
    ['Bubble Street Workshop', 43, 2, 2],
    ['Copper Rain', 21],
    ['White Room Six', 76],
    ['Quiet Thunder', 100],
    ['Unpaid Overtime', 100],
];

const favorites = [
    'Cloud Hotel',
    'First String',
    'Tomorrow Bureau',
    'Deep Green',
    'Flatland Detectives',
    'The Last Orange',
    'The Long Museum',
    'November Radio',
    'Blue Current',
    'Color Orchard',
    'Last Detour',
    'Checkout at Noon',
    'Skyline Sentinels',
    'The Paper Astronaut',
    'Open Late',
    CINEMATIC_MOVIE_TITLE, // The movie detail shot opens this card from Favorites.
];

export function dashboardActivity(catalog: readonly MarketingTitle[]) {
    const byName = new Map(
        catalog.map((item) => [item.details.info.name, item])
    );
    function lookup(name: string) {
        const item = byName.get(name);
        const backdrop = item?.details.info.backdrop_path?.[0];
        if (!item || !backdrop)
            throw new Error(`Marketing title or backdrop missing: ${name}`);
        const type = item.mediaType === 'tv' ? 'series' : 'movie';
        const card = { id: item.id, name, type, backdrop } as const;
        return { card, details: item.details };
    }

    return {
        favorites: favorites.map((name) => lookup(name).card),
        history: history.map(([name, percent, seasonNumber, episodeNumber]) => {
            const { card: item, details } = lookup(name);
            const episode = details.episodes?.[String(seasonNumber)]?.find(
                (entry) => entry.episode_num === episodeNumber
            );
            const durationSeconds =
                episode?.info.duration_secs ?? details.info.duration_secs;
            if (!durationSeconds || (item.type === 'series' && !episode))
                throw new Error(
                    `Marketing duration or episode missing: ${name}`
                );
            return {
                ...item,
                playback: {
                    contentXtreamId: episode ? Number(episode.id) : item.id,
                    contentType: episode
                        ? ('episode' as const)
                        : ('vod' as const),
                    ...(episode && {
                        seriesXtreamId: item.id,
                        seasonNumber,
                        episodeNumber,
                    }),
                    positionSeconds: Math.round(
                        (durationSeconds * percent) / 100
                    ),
                    durationSeconds,
                },
            };
        }),
    };
}

export async function seedDashboardActivity(
    page: Page,
    catalog: readonly MarketingTitle[]
): Promise<void> {
    await page.evaluate(
        async ({ playlistId, favorites, history }) => {
            const bridge = window.electron;
            if (!bridge?.dbGetContentByXtreamId)
                throw new Error('Activity bridge unavailable');
            const now = Date.now();
            for (const [index, item] of history.entries()) {
                const content = await bridge.dbGetContentByXtreamId(
                    item.id,
                    playlistId,
                    item.type
                );
                if (!content)
                    throw new Error(`History item missing: ${item.id}`);
                // Avoid second-resolution ties that reshuffle the hero and recommendations.
                const viewedAt = new Date(
                    now - index * 10_800_000
                ).toISOString();
                const recent = await bridge.dbAddRecentItem(
                    content.id,
                    playlistId,
                    item.backdrop,
                    viewedAt
                );
                const progress = await bridge.dbSavePlaybackPosition(
                    playlistId,
                    item.playback
                );
                if (!recent.success || !progress.success)
                    throw new Error(`Could not seed progress: ${item.id}`);
            }
            // The dashboard orders favorites by date even after reordering.
            // Explicit timestamps keep the first row stable across captures.
            const result = await bridge.dbRestoreXtreamFavorites(
                playlistId,
                favorites.map((item, index) => ({
                    xtreamId: item.id,
                    contentType: item.type,
                    snapshot: { title: item.name, backdropUrl: item.backdrop },
                    addedAt: new Date(now - index * 86_400_000).toISOString(),
                }))
            );
            if (!result.success) throw new Error('Could not seed favorites');
        },
        {
            playlistId: requirePlaylistId('xtreams'),
            ...dashboardActivity(catalog),
        }
    );
}

/** Counts come from rendered cards after the application's filtering and matching. */
export async function assertDashboardRails(
    page: Page,
    slug: string,
    cinematic: boolean
): Promise<void> {
    const rails = [
        'continue-watching',
        'favorite-vod',
        'xtream-recently-added',
    ];
    if (cinematic) rails.push('tmdb-recommendations', 'tmdb-trending');
    if (slug === 'dashboard-live-channels')
        rails.push('live-favorites', 'recent-live');
    for (const name of rails) {
        const rail = page.locator(`[data-test-id="dashboard-${name}-rail"]`);
        const cards = rail.locator('[role="listitem"]');
        await cards.nth(11).waitFor({ state: 'attached', timeout: 20_000 });
        const count = await cards.evaluateAll(
            (items) =>
                new Set(
                    items
                        .map((card) => card.getAttribute('title'))
                        .filter(Boolean)
                ).size
        );
        if (count < 12)
            throw new Error(
                `Sparse dashboard rail: ${name} (${count} distinct titles)`
            );
        if (
            name === 'continue-watching' &&
            (await rail.locator('.rail__art-progress').count()) < 12
        )
            throw new Error('Continue watching is missing playback progress');
        if (
            slug === 'dashboard-discovery' &&
            (name.startsWith('tmdb-') || name === 'xtream-recently-added')
        ) {
            const box = await rail.boundingBox();
            if (
                !box ||
                box.y < 0 ||
                box.y + box.height > (page.viewportSize()?.height ?? 0) + 1
            )
                throw new Error(`Discovery rail outside the frame: ${name}`);
        }
        if (!name.includes('live')) {
            await cards.evaluateAll(async (items) => {
                for (const card of items) {
                    const box = card.getBoundingClientRect();
                    if (
                        box.left >= innerWidth ||
                        box.right <= 0 ||
                        box.top >= innerHeight ||
                        box.bottom <= 0
                    )
                        continue;
                    const image = card.querySelector('img');
                    if (!image) throw new Error('Dashboard poster missing');
                    await image.decode();
                    // The generated pack has full-size posters. The mock's
                    // low-resolution SVG fallback also decodes successfully.
                    if (image.naturalWidth < 1000)
                        throw new Error(
                            'Dashboard poster is a fallback or thumbnail'
                        );
                }
            });
        }
    }
}
