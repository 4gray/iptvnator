import { expect, type Page } from '@playwright/test';
import {
    createProvider,
    DirectProviderTransport,
} from '@iptvnator/tv/data-access';
import type { Media, Progress, UserData } from '@iptvnator/tv/util';
import { xtream } from './helpers';

type Activity = Pick<UserData, 'favorites' | 'history'>;

/** Read the generated source ID, then update only this disposable TV profile. */
async function marketingState(page: Page, activity?: Activity) {
    return page.evaluate(
        ({ activity, origin }) =>
            new Promise<string>((resolve, reject) => {
                const open = indexedDB.open('iptvnator-tv-user-data', 1);
                open.onerror = () => reject(open.error);
                open.onsuccess = () => {
                    const db = open.result;
                    const tx = db.transaction(
                        'state',
                        activity ? 'readwrite' : 'readonly'
                    );
                    const store = tx.objectStore('state');
                    const read = store.get('user');
                    read.onsuccess = () => {
                        const { data } = read.result as { data: UserData };
                        const [source] = data.sources;
                        if (
                            data.sources.length !== 1 ||
                            source.id !== data.activeId ||
                            source.provider !== 'xtream' ||
                            source.username !== 'marketing' ||
                            new URL(source.url).origin !== origin ||
                            (activity &&
                                activity.history[0].item.sourceId !== source.id)
                        ) {
                            tx.abort();
                            return;
                        }
                        if (activity) {
                            data.favorites = activity.favorites;
                            data.history = activity.history;
                            data.positions = Object.fromEntries(
                                data.history.map((p) => [p.item.id, p])
                            );
                            store.put(read.result, 'user');
                        }
                    };
                    tx.oncomplete = () => resolve(read.result.data.activeId);
                    tx.onabort = () =>
                        reject(
                            Error('Expected the disposable marketing profile')
                        );
                    db.close();
                };
            }),
        { activity, origin: xtream }
    );
}

/** Use the TV provider's own IDs, episode context, artwork and film durations. */
export async function seedMarketingActivity(page: Page) {
    const id = await marketingState(page);
    const client = createProvider(
        {
            id,
            provider: 'xtream',
            name: 'Demo',
            url: xtream,
            username: 'marketing',
            password: 'marketing',
        },
        new DirectProviderTransport(),
        async () => undefined
    );
    const signal = AbortSignal.timeout(10_000);
    try {
        const [movies, shows, live] = await Promise.all(
            (['movie', 'series', 'live'] as const).map(
                async (kind) =>
                    (await client.catalog(kind, '', 0, '', signal)).items
            )
        );
        const movie = (index: number) => client.details(movies[index], signal);
        const episode = async (index: number) =>
            (await client.episodes(shows[index], signal))[1];
        const viewing = await Promise.all([
            movie(2),
            movie(15),
            episode(0),
            movie(4),
            movie(17),
            movie(10),
            episode(2),
            movie(6),
        ]);
        const time = Date.now();
        const history = [...viewing, ...live.slice(12, 24)].map(
            (item: Media, index): Progress => {
                const raw = item.kind === 'movie' ? item.raw.details : item.raw;
                const duration =
                    item.kind === 'live'
                        ? 0
                        : Number(
                              (raw as { info: { duration_secs: number } }).info
                                  .duration_secs
                          );
                const fraction =
                    [0.29, 0.63, 0.17, 0.76, 0.42, 0.56, 0.25, 0.84][index] ??
                    0;
                return {
                    item,
                    duration,
                    seconds: Math.round(duration * fraction),
                    updated: time - index * 3_600_000,
                };
            }
        );
        await marketingState(page, {
            favorites: [
                ...movies.slice(20, 32),
                ...shows.slice(3, 11),
                ...live.slice(24, 32),
            ],
            history,
        });
    } finally {
        client.dispose();
    }
    await page.reload();
}

export async function expectMarketingHome(page: Page, personalized = false) {
    // Let the icon rail collapse before it can obscure the feature or first card.
    await page.mouse.move(1100, 130, { steps: 2 });
    await page.locator('.hero button').first().focus();
    await expect(page.locator('[data-focus="nav:home"] .nav-label')).toHaveCSS(
        'opacity',
        '0'
    );
    await expect(page.locator('.page-backdrop.has-art img')).toHaveAttribute(
        'src',
        /\/backdrop\//
    );
    const rows = page.locator('.home-rows section');
    for (const [label, count] of [
        ['Films ·', 12],
        ['Series ·', 12],
        ['On television ·', 12],
        ...(personalized
            ? ([
                  ['Continue watching', 8],
                  ['Recent channels', 12],
                  ['Favorite channels', 8],
                  ['Saved films', 12],
                  ['Saved series', 8],
              ] as const)
            : []),
    ] as const) {
        const images = rows
            .filter({ has: page.getByRole('heading', { name: label }) })
            .locator('.rail img');
        await expect(images).toHaveCount(count);
        // Off-screen cards use lazy loading. Only the visible artwork is needed for capture.
        await expect
            .poll(() =>
                images.evaluateAll((elements) => {
                    const sources = new Set<string>();
                    for (const element of elements as HTMLImageElement[]) {
                        const box = element.getBoundingClientRect();
                        if (sources.has(element.src)) return false;
                        sources.add(element.src);
                        if (
                            box.left < innerWidth &&
                            box.top < innerHeight &&
                            (!element.complete || element.naturalWidth === 0)
                        )
                            return false;
                    }
                    return true;
                })
            )
            .toBe(true);
    }
    if (personalized)
        await expect(page.locator('.resume-progress')).toHaveCount(8);
}
