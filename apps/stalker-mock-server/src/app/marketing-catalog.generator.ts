import {
    MARKETING_MOVIES,
    MARKETING_SERIES,
    marketingSeasonOverview,
    type MarketingMovieCategoryKey,
    type MarketingMovieFixture,
    type MarketingSeriesFixture,
} from '@iptvnator/shared/marketing-fixtures';
import type {
    GeneratedPortalData,
    RawCategory,
    RawRadioStation,
    RawSeason,
    RawSeriesItem,
    RawVodItem,
} from './data-generator.js';
import {
    generateMarketingChannels,
    generateMarketingEpg,
    generateMarketingItvCategories,
    marketingEpgProgrammesFor,
    marketingLogoPath,
} from './marketing-live.generator.js';
import type { ScenarioConfig } from './scenarios.js';

const MOVIE_CATEGORIES: Record<MarketingMovieCategoryKey, RawCategory> = {
    'action-mystery': {
        id: '2901',
        title: 'Action & Mystery',
        alias: 'action_mystery',
    },
    'future-fantasy': {
        id: '2902',
        title: 'Cosmic & Future Worlds',
        alias: 'future_worlds',
    },
    'family-comedy': {
        id: '2903',
        title: 'Family & Comedy',
        alias: 'family_comedy',
    },
    'drama-documentary': {
        id: '2904',
        title: 'Documentary & Drama',
        alias: 'documentary_drama',
    },
};
const SERIES_CATEGORIES: Record<
    MarketingSeriesFixture['categoryKey'],
    RawCategory
> = {
    'urban-drama': { id: '3001', title: 'Urban Drama', alias: 'urban_drama' },
    'family-adventure': {
        id: '3002',
        title: 'Family & Adventure',
        alias: 'family_adventure',
    },
};

const RADIO = [
    {
        id: '4001',
        title: 'News Radio',
        alias: 'news_radio',
        names: [
            'Signal Press',
            'Burrow Bulletin',
            'Twelve Minutes',
            'East Quay',
            'Metro Window',
            'Island Telegraph',
            'Wellside Report',
            'Foxtail News',
        ],
    },
    {
        id: '4002',
        title: 'Talk Radio',
        alias: 'talk_radio',
        names: [
            'Sidewalk Voices',
            'Curious Ear',
            'Coffee Lines',
            'City Compass',
            'Public Bench',
            'Kitchen Debates',
            'Local Lantern',
            'Workshop Diaries',
        ],
    },
    {
        id: '4003',
        title: 'Jazz',
        alias: 'jazz',
        names: [
            'Copper Keys',
            'Vinyl Harbor',
            'Linen Jazz',
            'Clarinet Club',
            'Tiny Stage',
            'Midnight Cobble',
            'Swing Terrace',
            'Jazz Orchard',
        ],
    },
    {
        id: '4004',
        title: 'Classical',
        alias: 'classical',
        names: [
            'Maple Hall',
            'Crystal Suite',
            'Reed Chamber',
            'Studio Cello',
            'Walnut Piano',
            'Viola Valley',
            'Flute Forest',
            'Brass Balcony',
        ],
    },
];

function station(
    name: string,
    categoryId: string,
    index: number
): RawRadioStation {
    const id = String(40_000 + index);
    return {
        id,
        name,
        o_name: name,
        cmd: `ffrt4://radio/${id}/index.mp3`,
        logo: marketingLogoPath(name),
        category_id: categoryId,
        tv_genre_id: categoryId,
        number: String(index + 1),
        radio: true,
        use_http_tmp_link: '1',
        use_load_balancing: '0',
    };
}

// Keep dates off catalog rows to exercise the portal-ordered Newest view.
function metadata(title: MarketingMovieFixture | MarketingSeriesFixture) {
    // The Stalker grid uses screenshot_uri as its portrait cover.
    const poster = `/assets/marketing/poster/${title.slug}.webp`;
    return {
        name: title.name,
        o_name: title.name,
        title: title.name,
        screenshot_uri: poster,
        cover: poster,
        backdrop_path: [`/assets/marketing/backdrop/${title.slug}.webp`],
        description: `${title.tagline} ${title.description}`,
        actors: title.actors,
        director: title.director,
        year: String(title.year),
        genre: title.genre,
        genres_str: title.genre,
        rating_imdb: title.rating.toFixed(1),
        rating_kinopoisk: title.rating.toFixed(1),
        is_series: 0 as const,
    };
}

function seasons(item: RawSeriesItem, config: ScenarioConfig): RawSeason[] {
    return Array.from({ length: config.seasonsPerSeries }, (_, index) => {
        const number = index + 1;
        const year = String(Number(item.year) + index);
        return {
            id: `${item.id}-s${number}`,
            name: `Season ${number}`,
            cmd: `ffrt4://series/${item.id}/season/${number}`,
            description: marketingSeasonOverview(item.name, number),
            director: item.director,
            actors: item.actors,
            year,
            genres_str: item.genres_str,
            age: '12',
            rating_imdb: item.rating_imdb,
            rating_kinopoisk: item.rating_kinopoisk,
            screenshot_uri: item.cover,
            added: `${year}-09-01T00:00:00.000Z`,
            series: Array.from(
                { length: config.episodesPerSeason },
                (_, episode) => String(episode + 1)
            ),
        };
    });
}

function byCategory<T extends { category_id: string }>(
    categories: RawCategory[],
    rows: T[]
): Map<string, T[]> {
    return new Map(
        categories.map(({ id }) => [
            id,
            rows.filter((item) => item.category_id === id),
        ])
    );
}

export function generateMarketingData(
    config: ScenarioConfig
): GeneratedPortalData {
    const itvCategories = generateMarketingItvCategories();
    const channels = generateMarketingChannels();
    const vodCategories = Object.values(MOVIE_CATEGORIES);
    const vodOrder = MARKETING_MOVIES.map((movie, index): RawVodItem => {
        const id = String(29_000 + index);
        return {
            ...metadata(movie),
            id,
            cmd: `ffrt4://vod/${id}/index.m3u8`,
            category_id: MOVIE_CATEGORIES[movie.categoryKey].id,
            has_files: 1,
        };
    });
    const seriesCategories = Object.values(SERIES_CATEGORIES);
    const seriesOrder = MARKETING_SERIES.map((show, index): RawSeriesItem => {
        const id = String(30_000 + index);
        return {
            ...metadata(show),
            id,
            cmd: `ffrt4://series/${id}`,
            category_id: SERIES_CATEGORIES[show.categoryKey].id,
            has_files: 0,
        };
    });
    let radioIndex = 0;
    return {
        itvCategories,
        channels: byCategory(itvCategories, channels),
        epg: new Map(
            channels.map(({ id, name }) => [
                id,
                generateMarketingEpg(name, marketingEpgProgrammesFor(name)),
            ])
        ),
        radioCategories: RADIO.map(({ id, title, alias }) => ({
            id,
            title,
            alias,
        })),
        radio: new Map(
            RADIO.map(({ id, names }) => [
                id,
                names.map((name) => station(name, id, radioIndex++)),
            ])
        ),
        vodCategories,
        vodOrder,
        vod: byCategory(vodCategories, vodOrder),
        seriesCategories,
        seriesOrder,
        series: byCategory(seriesCategories, seriesOrder),
        seasons: new Map(
            seriesOrder.map((item) => [item.id, seasons(item, config)])
        ),
    };
}
