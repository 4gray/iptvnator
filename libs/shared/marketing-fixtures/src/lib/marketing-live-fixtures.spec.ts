import {
    MARKETING_LIVE_CATEGORIES,
    MARKETING_LIVE_CHANNELS,
    marketingSlug,
    marketingTitleFromSlug,
    renderMarketingLogoSvg,
} from './marketing-live-fixtures';

describe('marketing live fixtures', () => {
    it('places every channel in a declared category with a schedule', () => {
        const keys = new Set(MARKETING_LIVE_CATEGORIES.map((c) => c.key));
        expect(MARKETING_LIVE_CHANNELS).toHaveLength(72);
        expect(
            [...keys].map(
                (key) =>
                    MARKETING_LIVE_CHANNELS.filter((c) => c.categoryKey === key)
                        .length
            )
        ).toEqual([10, 10, 10, 10, 8, 8, 8, 8]);

        for (const channel of MARKETING_LIVE_CHANNELS) {
            expect(keys.has(channel.categoryKey)).toBe(true);
            expect(
                new Set(channel.epgProgrammes.map((p) => p.title)).size
            ).toBeGreaterThanOrEqual(10);
        }
        expect(new Set(MARKETING_LIVE_CHANNELS.map((c) => c.name)).size).toBe(
            MARKETING_LIVE_CHANNELS.length
        );
    });

    it('keeps the original channel order used by saved provider IDs', () => {
        expect(
            MARKETING_LIVE_CHANNELS.slice(0, 40).map((channel) => channel.name)
        ).toEqual([
            'Aurora News',
            'Civic One',
            'Fieldside Sports',
            'Motion Arena',
            'Horizon Kids',
            'Kitchen Lab',
            'Atlas Docs',
            'Night Music',
            'Market Finch',
            'Harbor Wire',
            'Signal Borough',
            'Alpine Window',
            'Ferryline News',
            'Metro Kite',
            'Delta Bulletin',
            'Vista Weather',
            'Summit Pace',
            'Courtside Owl',
            'Sprint House',
            'Paddle Ridge',
            'Velvet Pitch',
            'Rink Valley',
            'Wheel Grove',
            'Boxwood Court',
            'Acorn Workshop',
            'Meadow Pals',
            'Kite Nest',
            'Plum Pocket',
            'Marble Mouse',
            'Lantern Patch',
            'Home Sprout',
            'Poppy Table',
            'Reef Journal',
            'Gallery Loft',
            'Planet Crane',
            'Copper Atlas',
            'Timber Vault',
            'Frame Foundry',
            'Vinyl Garden',
            'Stage Lantern',
        ]);
    });

    it('round-trips a channel name through the slug used in asset URLs', () => {
        expect(marketingSlug('Aurora News')).toBe('aurora-news');
        expect(marketingTitleFromSlug('aurora-news.svg')).toBe('Aurora News');
    });

    it.each([
        ['...Aurora / News!!!', 'aurora-news'],
        ['---Aurora___News---', 'aurora-news'],
        ['A1 + B2', 'a1-b2'],
        ['', ''],
        [' !?---___ ', ''],
        ['-'.repeat(100_000), ''],
        [`${'!'.repeat(100_000)}Aurora${'?'.repeat(100_000)}`, 'aurora'],
    ])(
        'normalizes punctuation and separators in slug case %#',
        (value, slug) => {
            expect(marketingSlug(value)).toBe(slug);
        }
    );

    it('renders a scalable station mark and falls back to safe initials for unknown slugs', () => {
        const svg = renderMarketingLogoSvg('aurora-news.svg', '128x128');

        expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(
            true
        );
        expect(svg).toContain('width="128"');
        expect(svg).toContain('viewBox="0 0 100 100"');
        expect(svg).toContain('<path');
        expect(svg).toBe(renderMarketingLogoSvg('aurora-news', '128x128'));
        expect(
            renderMarketingLogoSvg('fixture-extra.svg', undefined)
        ).toContain('>FE</text>');
        expect(svg).not.toContain('http://localhost');
    });

    it('escapes markup that leaks into a slug', () => {
        expect(renderMarketingLogoSvg('<b>x', undefined)).not.toContain('<b>');
    });
});
