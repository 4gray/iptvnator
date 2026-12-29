import {
    MARKETING_LIVE_CATEGORIES,
    MARKETING_LIVE_CHANNELS,
    MARKETING_MOVIES,
    MARKETING_SERIES,
    marketingEpisodeStory,
    marketingSeasonOverview,
    marketingProgramme,
    marketingSlug,
    renderMarketingM3u,
} from '../index';

describe('shared marketing catalog', () => {
    it('resolves programme synopses and posters only for matching catalog titles', () => {
        const catalog = [...MARKETING_MOVIES, ...MARKETING_SERIES];
        const featured = new Set<string>();
        for (const { name, epgProgrammes } of MARKETING_LIVE_CHANNELS) {
            for (const { title } of epgProgrammes) {
                const expected = catalog.find((item) => item.name === title);
                const { description, poster } = marketingProgramme(title, name);
                if (expected) {
                    expect(description).toBe(expected.description);
                    expect(poster).toBe(
                        `/assets/marketing/poster/${expected.slug}.webp`
                    );
                    featured.add(title);
                } else {
                    expect(poster).toBeUndefined();
                    expect(description).toContain(name);
                }
            }
        }
        expect(featured.size).toBe(24);
    });

    it('gives every catalog card one stable name and artwork slug', () => {
        expect(MARKETING_MOVIES).toHaveLength(53);
        expect(MARKETING_SERIES).toHaveLength(12);
        const titles = [...MARKETING_MOVIES, ...MARKETING_SERIES];
        expect(new Set(titles.map(({ slug }) => slug)).size).toBe(
            titles.length
        );
        for (const title of titles) {
            expect(title.slug).toBe(marketingSlug(title.name));
            expect(title.genre).toBeTruthy();
        }
    });

    it('has a full row of choices for each movie and series category', () => {
        for (const items of [MARKETING_MOVIES, MARKETING_SERIES]) {
            const keys = new Set(items.map((item) => item.categoryKey));
            expect(keys.size).toBeGreaterThan(1);
            for (const key of keys) {
                expect(
                    items.filter((item) => item.categoryKey === key).length
                ).toBeGreaterThanOrEqual(6);
            }
        }
    });

    it('gives every season and episode its own story', () => {
        const overviews = new Set<string>();
        const plots = new Set<string>();
        for (const { name } of MARKETING_SERIES) {
            const titles = new Set<string>();
            for (let season = 1; season <= 3; season++) {
                const overview = marketingSeasonOverview(name, season);
                expect(overview).toBeTruthy();
                overviews.add(overview);
                for (let episode = 1; episode <= 6; episode++) {
                    const story = marketingEpisodeStory(name, season, episode);
                    expect(story.title).not.toContain(` S${season}E${episode}`);
                    expect(story.plot).toBeTruthy();
                    titles.add(story.title);
                    plots.add(story.plot);
                }
            }
            expect(titles.size).toBe(18);
        }
        expect(overviews.size).toBe(36);
        expect(plots.size).toBe(216);
    });
});

describe('marketing M3U', () => {
    const origin = 'http://127.0.0.1:3211';

    it.each(['manual', 'guided'] as const)(
        'builds a full %s playlist with local media and unique IDs',
        (mode) => {
            const m3u = renderMarketingM3u(origin, mode);
            const ids = [...m3u.matchAll(/tvg-id="([^"]+)"/g)].map(
                ([, id]) => id
            );
            const urls = m3u
                .split('\n')
                .filter((line) => line.startsWith('http'));
            expect(ids).toHaveLength(72);
            expect(new Set(ids).size).toBe(MARKETING_LIVE_CHANNELS.length);
            expect(new Set(urls).size).toBe(72);
            for (const group of MARKETING_LIVE_CATEGORIES) {
                expect(
                    m3u.split(`group-title="${group.name}"`).length - 1
                ).toBe(
                    MARKETING_LIVE_CHANNELS.filter(
                        (c) => c.categoryKey === group.key
                    ).length
                );
            }
            expect(m3u).not.toMatch(/https?:\/\/(?!127\.0\.0\.1:3211\/)/);
            if (mode === 'guided') {
                expect(
                    m3u.startsWith(
                        `#EXTM3U x-tvg-url="${origin}/demo/guide.xml"\n`
                    )
                ).toBe(true);
                expect(ids).toEqual(
                    MARKETING_LIVE_CHANNELS.map(
                        ({ name }) => `${marketingSlug(name)}.fictional`
                    )
                );
            } else {
                expect(m3u.startsWith('#EXTM3U\n')).toBe(true);
                expect(ids.every((id) => id.startsWith('demo-'))).toBe(true);
                expect(m3u).toContain('Aurora Local');
                expect(urls[0]).toBe(
                    `${origin}/live/marketing/marketing/52000.m3u8`
                );
            }
        }
    );
});
