import { faker } from '@faker-js/faker';
import { buildSyntheticStalkerEpg } from './synthetic-epg.js';
import { generateMarketingData } from './marketing-catalog.generator.js';
import { generateEdgeData } from './edge-catalog.generator.js';
import { ScenarioConfig } from './scenarios.js';

import type {
    RawCategory,
    RawChannel,
    RawRadioStation,
    RawVodItem,
    RawSeriesItem,
    RawSeason,
    RawEpgProgram,
    GeneratedPortalData,
} from './portal-types.js';
export type * from './portal-types.js';

// ---------------------------------------------------------------------------
// Public test HLS streams used for create_link responses
// ---------------------------------------------------------------------------
const TEST_HLS_STREAMS = [
    'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8',
    'https://devstreaming-cdn.apple.com/videos/streaming/examples/bipbop_4x3/bipbop_4x3_variant.m3u8',
    'https://playertest.longtailvideo.com/adaptive/oceans/oceans.m3u8',
    'https://playertest.longtailvideo.com/adaptive/bbbfull/bbbfull.m3u8',
];

function pickStream(index: number): string {
    return TEST_HLS_STREAMS[index % TEST_HLS_STREAMS.length];
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function coverUrl(seed: string, width = 300, height = 200): string {
    return `https://picsum.photos/seed/${seed}/${width}/${height}`;
}

function logoUrl(seed: string): string {
    return `https://picsum.photos/seed/logo-${seed}/100/100`;
}

export function generatePortalData(config: ScenarioConfig): GeneratedPortalData {
    if (config.marketingFixture) return generateMarketingData(config);
    if (config.edgeFixture) return generateEdgeData();
    faker.seed(config.seed);

    const data: GeneratedPortalData = {
        itvCategories: [],
        vodCategories: [],
        seriesCategories: [],
        radioCategories: [],
        channels: new Map(),
        radio: new Map(),
        vod: new Map(),
        series: new Map(),
        seasons: new Map(),
        epg: new Map(),
    };

    // ------ ITV categories + channels ------
    data.itvCategories = generateCategories(
        'itv',
        config.categoryCount.itv
    );
    // Real Ministra portals mark adult genres as censored and EXCLUDE
    // their channels from get_all_channels / the "*" listing; the
    // channels are only served by paging the specific genre. Mirror that
    // with one extra censored category so clients can exercise the
    // fallback path.
    data.itvCategories.push({
        id: '1099',
        title: 'For adults',
        alias: 'for_adults',
        censored: '1',
    });
    let channelIndex = 0;
    for (const cat of data.itvCategories) {
        const channels = generateChannels(
            cat.id,
            config.itemsPerCategory,
            channelIndex,
            config.staticChannelCmd === true
        );
        data.channels.set(cat.id, channels);
        for (const ch of channels) {
            data.epg.set(ch.id, generateEpg(ch.name));
        }
        channelIndex += config.itemsPerCategory;
    }

    // ------ Radio categories + stations ------
    data.radioCategories = generateCategories(
        'radio',
        config.categoryCount.radio
    );
    let radioIndex = 0;
    for (const cat of data.radioCategories) {
        const stations = generateRadioStations(
            cat.id,
            config.itemsPerCategory,
            radioIndex
        );
        data.radio.set(cat.id, stations);
        radioIndex += config.itemsPerCategory;
    }

    // ------ VOD categories + items ------
    data.vodCategories = generateCategories(
        'vod',
        config.categoryCount.vod
    );
    let vodIndex = 0;
    for (const cat of data.vodCategories) {
        const items = generateVodItems(
            cat.id,
            config.itemsPerCategory,
            vodIndex,
            config.isSeriesFraction,
            config.embeddedSeriesFraction,
            config.seasonsPerSeries,
            config.episodesPerSeason
        );
        data.vod.set(cat.id, items);
        vodIndex += config.itemsPerCategory;
    }

    if (config.inlineSeriesFixture) {
        const firstCategory = data.vodCategories[0]?.id;
        const first = firstCategory
            ? data.vod.get(firstCategory)?.[0]
            : undefined;
        if (first) {
            first.name = 'Scalar Marker Series';
            first.o_name = first.name;
            first.title = first.name;
            first.series = 1;
            first.has_files = 0;
        }
    }

    // ------ Series categories + items ------
    data.seriesCategories = generateCategories('series', config.categoryCount.series);
    let seriesIndex = 0;
    for (const cat of data.seriesCategories) {
        const items = generateSeriesItems(cat.id, config.itemsPerCategory, seriesIndex);
        data.series.set(cat.id, items);
        for (const item of items) {
            data.seasons.set(item.id, generateSeasons(item, config.seasonsPerSeries, config.episodesPerSeason));
        }
        seriesIndex += config.itemsPerCategory;
    }

    return data;
}

// ---------------------------------------------------------------------------
// Category generators
// ---------------------------------------------------------------------------

const ITV_GENRE_NAMES = [
    'News', 'Sports', 'Movies', 'Entertainment', 'Kids',
    'Documentary', 'Music', 'Comedy', 'Drama', 'Reality TV',
    'Lifestyle', 'Travel', 'Food', 'Tech', 'Science',
    'History', 'Nature', 'Animation', 'Gaming', 'Shopping',
];

const VOD_GENRE_NAMES = [
    'Action', 'Comedy', 'Drama', 'Horror', 'Thriller',
    'Romance', 'Sci-Fi', 'Fantasy', 'Animation', 'Documentary',
    'Biography', 'Crime', 'Mystery', 'Adventure', 'Family',
    'War', 'Western', 'Musical', 'Sport', 'History',
];

const SERIES_GENRE_NAMES = [
    'Drama Series', 'Comedy Series', 'Crime Series', 'Sci-Fi Series',
    'Reality Shows', 'Anime', 'Soap Opera', 'Mini Series',
    'Documentary Series', 'Kids Shows', 'Action Series', 'Fantasy Series',
    'Medical', 'Legal', 'Political', 'Romance Series', 'Historical',
    'Thriller Series', 'Horror Series', 'Western Series',
];

const RADIO_GENRE_NAMES = [
    'News Radio', 'Talk Radio', 'Jazz', 'Classical', 'Rock',
    'Pop Hits', 'Electronic', 'World Music', 'Sports Radio', 'Public Radio',
    'Local Stations', 'Latin', 'Hip Hop', 'Ambient', 'Oldies',
    'Country', 'Reggae', 'Soul', 'Dance', 'Weather',
];

function getGenreNames(type: 'itv' | 'vod' | 'series' | 'radio'): string[] {
    if (type === 'itv') return ITV_GENRE_NAMES;
    if (type === 'vod') return VOD_GENRE_NAMES;
    if (type === 'radio') return RADIO_GENRE_NAMES;
    return SERIES_GENRE_NAMES;
}

function generateCategories(
    type: 'itv' | 'vod' | 'series' | 'radio',
    count: number
): RawCategory[] {
    const names = getGenreNames(type);
    return Array.from({ length: count }, (_, i) => {
        const idBase =
            type === 'itv'
                ? 1000
                : type === 'vod'
                  ? 2000
                  : type === 'series'
                    ? 3000
                    : 4000;
        const id = String(idBase + i + 1);
        const title = names[i % names.length];
        return { id, title, alias: title.toLowerCase().replace(/\s+/g, '_') };
    });
}

// ---------------------------------------------------------------------------
// Channel generators
// ---------------------------------------------------------------------------

function generateChannels(
    categoryId: string,
    count: number,
    startIndex: number,
    staticCmd: boolean
): RawChannel[] {
    return Array.from({ length: count }, (_, i) => {
        const globalIndex = startIndex + i;
        const id = String(10000 + globalIndex);
        const name = `${faker.company.name()} TV`;
        return {
            id,
            name,
            o_name: name,
            // A static row carries a playable address with the usual
            // `<solution> <url>` prefix; the default `ffrt4://` command is a
            // portal-internal pseudo-URL that only `create_link` can resolve,
            // which is exactly what `use_http_tmp_link` announces.
            cmd: staticCmd
                ? `ffrt3 ${pickStream(globalIndex)}`
                : `ffrt4://ch/live/${id}/index.m3u8`,
            logo: logoUrl(`ch-${id}`),
            category_id: categoryId,
            tv_genre_id: categoryId,
            xmltv_id: `channel-${id}.example`,
            use_http_tmp_link: staticCmd ? '0' : '1',
            use_load_balancing: '0',
        };
    });
}

function generateRadioStations(
    categoryId: string,
    count: number,
    startIndex: number
): RawRadioStation[] {
    return Array.from({ length: count }, (_, i) => {
        const globalIndex = startIndex + i;
        const id = String(40000 + globalIndex);
        const name = `${faker.music.genre()} ${faker.word.noun()} Radio`;
        return {
            id,
            name,
            o_name: name,
            cmd: `ffrt4://radio/${id}/index.mp3`,
            logo: logoUrl(`radio-${id}`),
            category_id: categoryId,
            tv_genre_id: categoryId,
            number: String(globalIndex + 1),
            radio: true,
            use_http_tmp_link: '1',
            use_load_balancing: '0',
        };
    });
}

// ---------------------------------------------------------------------------
// VOD generators
// ---------------------------------------------------------------------------

function generateVodItems(
    categoryId: string,
    count: number,
    startIndex: number,
    isSeriesFraction: number,
    embeddedSeriesFraction: number,
    seasonsPerSeries: number,
    episodesPerSeason: number
): RawVodItem[] {
    return Array.from({ length: count }, (_, i) => {
        const globalIndex = startIndex + i;
        const id = String(20000 + globalIndex);
        const title = faker.music.songName() + ': ' + faker.lorem.words(2);
        const isSeries = i / count < isSeriesFraction;
        const hasEmbeddedSeries = !isSeries && (i / count < isSeriesFraction + embeddedSeriesFraction);

        const item: RawVodItem = {
            id,
            name: title,
            o_name: title,
            title,
            cmd: `ffrt4://vod/${id}/index.m3u8`,
            screenshot_uri: coverUrl(`vod-${id}`),
            cover: coverUrl(`vod-cover-${id}`, 300, 450),
            description: faker.lorem.paragraph(),
            actors: Array.from({ length: 4 }, () => faker.person.fullName()).join(', '),
            director: faker.person.fullName(),
            year: String(faker.date.past({ years: 20 }).getFullYear()),
            genre: faker.music.genre(),
            genres_str: [faker.music.genre(), faker.music.genre()].join(', '),
            rating_imdb: (Math.random() * 4 + 5).toFixed(1),
            rating_kinopoisk: (Math.random() * 4 + 5).toFixed(1),
            category_id: categoryId,
            is_series: isSeries ? '1' : 0,
            has_files: isSeries ? 0 : 1,
        };

        if (hasEmbeddedSeries) {
            // Real vclub portals expose embedded episodes as an array of
            // episode numbers; playback appends the number to the item cmd.
            item.series = generateEmbeddedEpisodes(
                seasonsPerSeries * episodesPerSeason
            );
        }

        return item;
    });
}

function generateEmbeddedEpisodes(count: number): string[] {
    return Array.from({ length: count }, (_, i) => String(i + 1));
}

// ---------------------------------------------------------------------------
// Series generators
// ---------------------------------------------------------------------------

function generateSeriesItems(categoryId: string, count: number, startIndex: number): RawSeriesItem[] {
    return Array.from({ length: count }, (_, i) => {
        const globalIndex = startIndex + i;
        const id = String(30000 + globalIndex);
        const title = faker.company.catchPhrase();
        return {
            id,
            name: title,
            o_name: title,
            title,
            cmd: `ffrt4://series/${id}`,
            screenshot_uri: coverUrl(`series-${id}`),
            cover: coverUrl(`series-cover-${id}`, 300, 450),
            description: faker.lorem.paragraph(),
            actors: Array.from({ length: 4 }, () => faker.person.fullName()).join(', '),
            director: faker.person.fullName(),
            year: String(faker.date.past({ years: 10 }).getFullYear()),
            genres_str: [faker.music.genre(), faker.music.genre()].join(', '),
            rating_imdb: (Math.random() * 4 + 5).toFixed(1),
            rating_kinopoisk: (Math.random() * 4 + 5).toFixed(1),
            category_id: categoryId,
            is_series: 0,
            has_files: 0,
        };
    });
}

export function generateSeasons(
    series: RawSeriesItem,
    seasonCount: number,
    episodesPerSeason: number
): RawSeason[] {
    return Array.from({ length: seasonCount }, (_, s) => {
        const seasonId = `${series.id}-s${s + 1}`;
        const episodes = Array.from({ length: episodesPerSeason }, (_, e) =>
            String(e + 1)
        );
        return {
            id: seasonId,
            name: `Season ${s + 1}`,
            cmd: `ffrt4://series/${series.id}/season/${s + 1}`,
            description: faker.lorem.sentence(),
            director: series.director,
            actors: series.actors,
            year: series.year,
            genres_str: series.genres_str,
            age: '16',
            rating_imdb: series.rating_imdb,
            rating_kinopoisk: series.rating_kinopoisk,
            screenshot_uri: coverUrl(`${seasonId}`),
            added: new Date(Date.now() - Math.random() * 1e10).toISOString(),
            series: episodes,
        };
    });
}

// ---------------------------------------------------------------------------
// EPG generator
// ---------------------------------------------------------------------------

export function generateEpg(channelName: string): RawEpgProgram[] {
    return buildSyntheticStalkerEpg(channelName);
}

// ---------------------------------------------------------------------------
// create_link helper
// ---------------------------------------------------------------------------

export function resolveStreamUrl(cmd: string, itemIndex: number): string {
    if (cmd.startsWith('ffrt4://')) {
        return pickStream(itemIndex);
    }
    return pickStream(0);
}
