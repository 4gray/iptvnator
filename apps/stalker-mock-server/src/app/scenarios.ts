export interface ScenarioConfig {
    tvLazySeriesFixture?: true;
    /** First VOD row carries scalar series=1 instead of is_series. */
    inlineSeriesFixture?: true;
    name: string;
    description: string;
    seed: number;
    categoryCount: {
        itv: number;
        radio: number;
        vod: number;
        series: number;
    };
    itemsPerCategory: number;
    seasonsPerSeries: number;
    episodesPerSeason: number;
    /** Fraction of VOD items that have is_series=1 (Ministra mode) */
    isSeriesFraction: number;
    /** Fraction of VOD items that have embedded series[] array */
    embeddedSeriesFraction: number;
    /**
     * Whether the portal implements the ITV `get_all_channels` action.
     * Defaults to true; set false to force clients onto paginated
     * `get_ordered_list` crawling (legacy portals).
     */
    supportsGetAllChannels?: boolean;
    /** Share the curated, screenshot-safe catalog across all content types. */
    marketingFixture?: true;
    /** Opt-in diagnostic catalog with incomplete metadata and local media faults. */
    edgeFixture?: true;
    /** Answer `get_profile` with `status: 2` until `auth_second_step=1`. */
    requiresLogin?: true;
    /**
     * `create_link` returns this server's own `/stream/gated/video.mp4`,
     * which answers 403 unless the request carries the portal mac cookie AND
     * the MAC's Bearer token — proves a player's media requests really carry
     * the portal credentials (the "only VLC works" cluster).
     */
    gatedStream?: true;
    /**
     * Generate ITV channels that need NO temporary link: a directly playable
     * `cmd` with `use_http_tmp_link`/`use_load_balancing` both `'0'`. A client
     * honouring the flags must play those without calling `create_link`.
     */
    staticChannelCmd?: true;
    /**
     * Reseller panel seen in the wild: `/portal.php` enforces the Bearer
     * token but answers a token-less request with HTTP 200 and an EMPTY body
     * instead of "Authorization failed.".
     */
    emptyAuthFailure?: true;
    /**
     * `create_link` returns this server's own `/stream/mag-ua/video.mp4`,
     * which answers 401 to the browser-style MAG User-Agent (`QtEmbedded`)
     * and serves any other — proves the player's short-UA retry.
     */
    rejectsQtEmbeddedStreamUa?: true;
}

/**
 * Predefined scenarios keyed by MAC address (lowercase, colon-separated).
 * Any unknown MAC uses its bytes as the seed for deterministic-but-unique data.
 */
export const SCENARIOS: Record<string, ScenarioConfig> = {
    '00:1a:79:00:00:0b': {
        name: 'tv-lazy-series',
        description: 'Paged lazy Ministra seasons and files',
        seed: 11011,
        categoryCount: { itv: 1, radio: 0, vod: 1, series: 0 },
        itemsPerCategory: 4,
        seasonsPerSeries: 3,
        episodesPerSeason: 3,
        isSeriesFraction: 1,
        embeddedSeriesFraction: 0,
        tvLazySeriesFixture: true,
    },
    '00:1a:79:00:00:01': {
        name: 'default',
        description: 'Balanced portal — 8 categories, 40 items each',
        seed: 1001,
        categoryCount: { itv: 8, radio: 8, vod: 8, series: 8 },
        itemsPerCategory: 40,
        seasonsPerSeries: 3,
        episodesPerSeason: 8,
        isSeriesFraction: 0,
        embeddedSeriesFraction: 0,
    },
    '00:1a:79:ff:ff:ff': {
        name: 'large',
        description: 'Large catalog — 20 categories, 200 items each',
        seed: 9999,
        categoryCount: { itv: 20, radio: 20, vod: 20, series: 20 },
        itemsPerCategory: 200,
        seasonsPerSeries: 5,
        episodesPerSeason: 12,
        isSeriesFraction: 0,
        embeddedSeriesFraction: 0,
    },
    '00:1a:79:00:00:02': {
        name: 'series-heavy',
        description: 'Series-heavy portal — many series with deep seasons',
        seed: 2002,
        categoryCount: { itv: 3, radio: 3, vod: 5, series: 15 },
        itemsPerCategory: 30,
        seasonsPerSeries: 6,
        episodesPerSeason: 10,
        isSeriesFraction: 0,
        embeddedSeriesFraction: 0,
    },
    '00:1a:79:00:00:03': {
        name: 'minimal',
        description:
            'Minimal portal — 2 categories, 5 items (edge case testing)',
        seed: 3003,
        categoryCount: { itv: 2, radio: 2, vod: 2, series: 2 },
        itemsPerCategory: 5,
        seasonsPerSeries: 1,
        episodesPerSeason: 3,
        isSeriesFraction: 0,
        embeddedSeriesFraction: 0,
    },
    '00:1a:79:00:00:04': {
        name: 'is-series',
        description: 'VOD with is_series=1 flag (Ministra plugin flow testing)',
        seed: 4004,
        categoryCount: { itv: 4, radio: 4, vod: 6, series: 4 },
        itemsPerCategory: 20,
        seasonsPerSeries: 3,
        episodesPerSeason: 6,
        isSeriesFraction: 0.6, // 60% of VOD items are is_series=1
        embeddedSeriesFraction: 0,
    },
    '00:1a:79:00:00:05': {
        name: 'embedded-series',
        description: 'VOD with embedded series[] arrays',
        seed: 5005,
        categoryCount: { itv: 4, radio: 4, vod: 6, series: 4 },
        itemsPerCategory: 20,
        seasonsPerSeries: 2,
        episodesPerSeason: 5,
        isSeriesFraction: 0,
        embeddedSeriesFraction: 0.5, // 50% of VOD items have embedded series[]
    },
    '00:1a:79:00:00:06': {
        name: 'legacy-pagination',
        description:
            'Portal without get_all_channels — clients must crawl get_ordered_list pages',
        seed: 6006,
        categoryCount: { itv: 6, radio: 4, vod: 4, series: 4 },
        itemsPerCategory: 40,
        seasonsPerSeries: 2,
        episodesPerSeason: 5,
        isSeriesFraction: 0,
        embeddedSeriesFraction: 0,
        supportsGetAllChannels: false,
    },
    '00:1a:79:00:00:08': {
        name: 'login-required',
        description:
            'Portal answering get_profile with status 2 until do_auth completes',
        seed: 8008,
        categoryCount: { itv: 4, radio: 4, vod: 4, series: 4 },
        itemsPerCategory: 10,
        seasonsPerSeries: 2,
        episodesPerSeason: 4,
        isSeriesFraction: 0,
        embeddedSeriesFraction: 0,
        requiresLogin: true,
    },
    '00:1a:79:00:00:17': {
        name: 'edge',
        description: 'Local logo, guide, media and metadata diagnostics',
        seed: 53_000,
        categoryCount: { itv: 4, radio: 0, vod: 1, series: 0 },
        itemsPerCategory: 4,
        seasonsPerSeries: 0,
        episodesPerSeason: 0,
        isSeriesFraction: 0,
        embeddedSeriesFraction: 0,
        edgeFixture: true,
    },
    '00:1a:79:00:00:07': {
        name: 'marketing-demo',
        description: 'Shared local movies, series, live channels, guide and radio',
        seed: 7007,
        categoryCount: { itv: 8, radio: 4, vod: 4, series: 2 },
        itemsPerCategory: 8,
        seasonsPerSeries: 3,
        episodesPerSeason: 6,
        isSeriesFraction: 0,
        embeddedSeriesFraction: 0,
        marketingFixture: true,
    },
    '00:1a:79:00:00:09': {
        name: 'gated-stream',
        description:
            'Streams gated on portal credentials — create_link returns a ' +
            'local URL that 403s without the mac cookie + Bearer token',
        seed: 9009,
        categoryCount: { itv: 2, radio: 1, vod: 1, series: 1 },
        itemsPerCategory: 5,
        seasonsPerSeries: 1,
        episodesPerSeason: 3,
        isSeriesFraction: 0,
        embeddedSeriesFraction: 0,
        gatedStream: true,
    },
    '00:1a:79:00:00:0a': {
        name: 'static-channel-cmd',
        description:
            'ITV rows that need no temporary link — playable cmd with ' +
            'use_http_tmp_link/use_load_balancing both 0',
        seed: 1010,
        categoryCount: { itv: 2, radio: 1, vod: 1, series: 1 },
        itemsPerCategory: 5,
        seasonsPerSeries: 1,
        episodesPerSeason: 3,
        isSeriesFraction: 0,
        embeddedSeriesFraction: 0,
        staticChannelCmd: true,
    },
    '00:1a:79:00:00:0d': {
        name: 'inline-series-flag',
        description: 'VOD row marked by scalar series=1 rather than is_series',
        seed: 1313,
        categoryCount: { itv: 1, radio: 0, vod: 1, series: 0 },
        itemsPerCategory: 2,
        seasonsPerSeries: 3,
        episodesPerSeason: 3,
        isSeriesFraction: 0,
        embeddedSeriesFraction: 0,
        inlineSeriesFixture: true,
    },
    '00:1a:79:00:00:0c': {
        name: 'reseller-panel',
        description:
            'Empty body for token-less requests; streams 401 the ' +
            'QtEmbedded MAG User-Agent',
        seed: 1212,
        categoryCount: { itv: 2, radio: 0, vod: 1, series: 1 },
        itemsPerCategory: 5,
        seasonsPerSeries: 1,
        episodesPerSeason: 3,
        isSeriesFraction: 0,
        embeddedSeriesFraction: 0,
        emptyAuthFailure: true,
        rejectsQtEmbeddedStreamUa: true,
    },
};

/** Worker-scoped aliases used by parallel auth E2E runs. */
const WORKER_LOGIN_REQUIRED_MAC = /^00:1a:79:ae:[0-9a-f]{2}:02$/;

/**
 * Convert a MAC address string to a numeric seed for unknown MACs.
 * e.g. "AA:BB:CC:DD:EE:FF" -> sum of byte values
 */
function macToSeed(mac: string): number {
    return mac
        .toLowerCase()
        .split(':')
        .reduce((acc, byte) => acc + parseInt(byte, 16), 0);
}

/** Return the scenario config for a given MAC, falling back to a seeded default. */
export function getScenario(mac: string): ScenarioConfig {
    const normalizedMac = mac.toLowerCase();
    if (SCENARIOS[normalizedMac]) {
        return SCENARIOS[normalizedMac];
    }
    if (WORKER_LOGIN_REQUIRED_MAC.test(normalizedMac)) {
        return SCENARIOS['00:1a:79:00:00:08'];
    }
    // Unknown MAC: use MAC bytes as seed, default shape
    return {
        name: 'auto',
        description: `Auto-generated from MAC ${mac}`,
        seed: macToSeed(mac),
        categoryCount: { itv: 6, radio: 6, vod: 6, series: 6 },
        itemsPerCategory: 30,
        seasonsPerSeries: 3,
        episodesPerSeason: 8,
        isSeriesFraction: 0,
        embeddedSeriesFraction: 0,
    };
}
