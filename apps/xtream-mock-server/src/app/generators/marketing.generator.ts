import {
    generateSyntheticEpg,
    SyntheticEpgTemplate,
    MARKETING_LIVE_CATEGORIES,
    MARKETING_LIVE_CHANNELS,
    MarketingLiveCategoryKey,
    MarketingLiveChannelFixture,
    MarketingMovieCategoryKey,
    MarketingMovieFixture,
    MarketingSeriesFixture,
    MARKETING_LIVE_STREAM_ID_BASE,
    MARKETING_MOVIES as MOVIES,
    MARKETING_SERIES as SERIES,
    marketingProgramme,
    marketingSlug,
    marketingEpisodeStory,
    marketingSeasonOverview,
} from '@iptvnator/shared/marketing-fixtures';
import { resolveXtreamMockPortString } from '../mock-port.js';
import { RawCategory } from './categories.generator.js';
import {
    buildEpgListing,
    RawEpgListing,
    RawLiveStream,
} from './live.generator.js';
import { RawSeriesInfo, RawSeriesItem } from './series.generator.js';
import { RawVodDetails, RawVodStream } from './vod.generator.js';

import type { MarketingAssetKind } from './marketing-artwork.js';
export { renderMarketingAssetSvg } from './marketing-artwork.js';

export type MarketingArtworkFixture = {
    contentType: 'movie' | 'series';
    description: string;
    genre: string;
    name: string;
    slug: string;
    tagline: string;
    year: number;
};

export type MarketingPortalFixture = {
    liveCategories: RawCategory[];
    liveStreams: RawLiveStream[];
    vodCategories: RawCategory[];
    vodStreams: RawVodStream[];
    seriesCategories: RawCategory[];
    seriesItems: RawSeriesItem[];
    epgListingsByStreamId: Map<number, RawEpgListing[]>;
};

const MARKETING_VOD_STREAM_ID_BASE = 62_000;
const MARKETING_SERIES_ID_BASE = 72_000;
const MARKETING_EPISODE_ID_BASE = 82_000;
const ADDED_BASE = 1_777_000_000;

const XTREAM_LIVE_CATEGORY_IDS: Record<MarketingLiveCategoryKey, string> = {
    newsroom: '5101',
    sports: '5102',
    family: '5103',
    culture: '5104',
    cinema: '5105',
    music: '5106',
    travel: '5107',
    lifestyle: '5108',
};

const LIVE_CATEGORIES: RawCategory[] = MARKETING_LIVE_CATEGORIES.map(
    (category) => ({
        category_id: XTREAM_LIVE_CATEGORY_IDS[category.key],
        category_name: category.name,
        parent_id: 0,
    })
);

const VOD_CATEGORIES: RawCategory[] = [
    { category_id: '5201', category_name: 'Action & Mystery', parent_id: 0 },
    {
        category_id: '5202',
        category_name: 'Cosmic & Future Worlds',
        parent_id: 0,
    },
    { category_id: '5203', category_name: 'Family & Comedy', parent_id: 0 },
    { category_id: '5204', category_name: 'Documentary & Drama', parent_id: 0 },
];

const XTREAM_VOD_CATEGORY_IDS: Record<MarketingMovieCategoryKey, string> = {
    'action-mystery': '5201',
    'future-fantasy': '5202',
    'family-comedy': '5203',
    'drama-documentary': '5204',
};

const SERIES_CATEGORIES: RawCategory[] = [
    { category_id: '5301', category_name: 'Urban Drama', parent_id: 0 },
    { category_id: '5302', category_name: 'Family & Adventure', parent_id: 0 },
];

export function buildMarketingPortalFixture(): MarketingPortalFixture {
    const liveStreams = MARKETING_LIVE_CHANNELS.map((channel, index) =>
        buildMarketingLiveStream(channel, index)
    );
    const vodStreams = MOVIES.map((movie, index) =>
        buildMarketingVodStream(movie, index)
    );
    const seriesItems = SERIES.map((series, index) =>
        buildMarketingSeriesItem(series, index)
    );
    const epgListingsByStreamId = new Map<number, RawEpgListing[]>();

    liveStreams.forEach((stream, index) => {
        epgListingsByStreamId.set(
            stream.stream_id,
            buildMarketingEpgListings(
                stream,
                MARKETING_LIVE_CHANNELS[index].epgProgrammes
            )
        );
    });

    return {
        liveCategories: LIVE_CATEGORIES,
        liveStreams,
        vodCategories: VOD_CATEGORIES,
        vodStreams,
        seriesCategories: SERIES_CATEGORIES,
        seriesItems,
        epgListingsByStreamId,
    };
}

export function listMarketingArtworkFixtures(): MarketingArtworkFixture[] {
    return [
        ...MOVIES.map((movie) => ({
            contentType: 'movie' as const,
            description: movie.description,
            genre: movie.genre,
            name: movie.name,
            slug: movie.slug,
            tagline: movie.tagline,
            year: movie.year,
        })),
        ...SERIES.map((series) => ({
            contentType: 'series' as const,
            description: series.description,
            genre: series.genre,
            name: series.name,
            slug: series.slug,
            tagline: series.tagline,
            year: series.year,
        })),
    ];
}

export function buildMarketingVodDetails(stream: RawVodStream): RawVodDetails {
    const movie = MOVIES.find((item) => item.name === stream.name) ?? MOVIES[0];
    const durationSecs = 6_840 + (stream.stream_id % 5) * 600;
    const hours = Math.floor(durationSecs / 3600);
    const minutes = Math.floor((durationSecs % 3600) / 60);

    return {
        info: {
            kinopoisk_url: '',
            tmdb_id: stream.stream_id,
            name: movie.name,
            o_name: movie.name,
            cover_big: marketingAssetUrl('poster', movie.name, '500x750'),
            movie_image: marketingAssetUrl('poster', movie.name, '300x450'),
            releasedate: `${movie.year}-04-18`,
            episode_run_time: durationSecs,
            youtube_trailer: '',
            director: movie.director,
            actors: movie.actors,
            cast: movie.actors,
            description: `${movie.tagline} ${movie.description}`,
            plot: `${movie.tagline} ${movie.description}`,
            age: '12',
            mpaa_rating: 'PG-13',
            rating_count_kinopoisk: 12_400 + stream.stream_id,
            country: 'Meridian Union',
            genre: movie.genre,
            backdrop_path: [
                marketingAssetUrl('backdrop', movie.name, '1280x720'),
            ],
            duration_secs: durationSecs,
            duration: `${hours}h ${minutes}min`,
            video: ['H.264'],
            audio: ['AAC'],
            bitrate: 4_200 + (stream.stream_id % 6) * 400,
            rating: movie.rating,
            rating_kinopoisk: movie.rating.toFixed(1),
            rating_imdb: movie.rating.toFixed(1),
        },
        movie_data: {
            stream_id: stream.stream_id,
            name: movie.name,
            added: stream.added,
            category_id: stream.category_id,
            container_extension: stream.container_extension,
            custom_sid: '',
            direct_source: '',
        },
    };
}

export function buildMarketingSeriesInfo(
    series: RawSeriesItem,
    seasonCount: number,
    episodesPerSeason: number
): RawSeriesInfo {
    const seriesFixture =
        SERIES.find((item) => item.name === series.name) ?? SERIES[0];
    const seasons = Array.from({ length: seasonCount }, (_, seasonIndex) => {
        const seasonNumber = seasonIndex + 1;
        return {
            air_date: `${seriesFixture.year + seasonIndex}-09-01`,
            episode_count: episodesPerSeason,
            id: series.series_id * 100 + seasonNumber,
            name: `Season ${seasonNumber}`,
            overview: marketingSeasonOverview(seriesFixture.name, seasonNumber),
            season_number: seasonNumber,
            cover: marketingAssetUrl('poster', seriesFixture.name, '300x450'),
            cover_big: marketingAssetUrl(
                'poster',
                seriesFixture.name,
                '500x750'
            ),
        };
    });
    const episodes: RawSeriesInfo['episodes'] = {};

    seasons.forEach((season) => {
        episodes[String(season.season_number)] = Array.from(
            { length: episodesPerSeason },
            (_, episodeIndex) => {
                const episodeNumber = episodeIndex + 1;
                const story = marketingEpisodeStory(
                    seriesFixture.name,
                    season.season_number,
                    episodeNumber
                );
                const episodeId =
                    MARKETING_EPISODE_ID_BASE +
                    (series.series_id - MARKETING_SERIES_ID_BASE) * 100 +
                    season.season_number * 10 +
                    episodeNumber;
                return {
                    id: String(episodeId),
                    episode_num: episodeNumber,
                    title: story.title,
                    container_extension: 'mkv',
                    info: {
                        tmdb_id: episodeId,
                        releasedate: `${seriesFixture.year + season.season_number - 1}-10-${String(
                            episodeNumber
                        ).padStart(2, '0')}`,
                        plot: story.plot,
                        duration_secs: 2_640,
                        duration: '44min',
                        movie_image: marketingAssetUrl(
                            seriesFixture.name === 'Skyline Sentinels' &&
                                season.season_number === 1 &&
                                episodeNumber <= 2
                                ? 'episode'
                                : 'backdrop',
                            story.artworkTitle,
                            '600x338'
                        ),
                        bitrate: 4_400,
                        rating: Number(
                            Math.min(
                                9.2,
                                seriesFixture.rating + episodeNumber / 20
                            ).toFixed(1)
                        ),
                    },
                    custom_sid: '',
                    added: String(ADDED_BASE - episodeId),
                    season: season.season_number,
                    direct_source: '',
                };
            }
        );
    });

    return {
        seasons,
        episodes,
        info: {
            name: seriesFixture.name,
            cover: series.cover,
            plot: `${seriesFixture.tagline} ${seriesFixture.description}`,
            cast: seriesFixture.actors,
            director: seriesFixture.director,
            genre: seriesFixture.genre,
            releaseDate: `${seriesFixture.year}-09-01`,
            last_modified: '2026-04-20',
            rating: seriesFixture.rating.toFixed(1),
            rating_5based: Number((seriesFixture.rating / 2).toFixed(1)),
            backdrop_path: [
                marketingAssetUrl('backdrop', seriesFixture.name, '1280x720'),
            ],
            youtube_trailer: '',
            episode_run_time: '44',
            category_id: String(series.category_id),
        },
    };
}

export function marketingAssetUrl(
    kind: MarketingAssetKind,
    title: string,
    size: string
): string {
    return `${marketingAssetOrigin()}/assets/marketing/${kind}/${marketingSlug(
        title
    )}.svg?size=${encodeURIComponent(size)}`;
}

function buildMarketingLiveStream(
    channel: MarketingLiveChannelFixture,
    index: number
): RawLiveStream {
    const streamId = MARKETING_LIVE_STREAM_ID_BASE + index;
    return {
        num: index + 1,
        name: channel.name,
        stream_type: 'live',
        stream_id: streamId,
        stream_icon: marketingAssetUrl('logo', channel.name, '256x256'),
        epg_channel_id: `marketing-channel-${streamId}`,
        added: String(ADDED_BASE - index * 4_000),
        category_id: XTREAM_LIVE_CATEGORY_IDS[channel.categoryKey],
        custom_sid: '',
        direct_source: '',
        tv_archive: 1,
        tv_archive_duration: 3,
        rating_imdb: (7.2 + (index % 20) / 10).toFixed(1),
    };
}

function buildMarketingVodStream(
    movie: MarketingMovieFixture,
    index: number
): RawVodStream {
    const streamId = MARKETING_VOD_STREAM_ID_BASE + index;
    return {
        num: index + 1,
        name: movie.name,
        stream_type: 'movie',
        stream_id: streamId,
        stream_icon: marketingAssetUrl('poster', movie.name, '300x450'),
        added: String(ADDED_BASE - index * 8_000),
        category_id: XTREAM_VOD_CATEGORY_IDS[movie.categoryKey],
        genre: movie.genre,
        custom_sid: '',
        direct_source: '',
        rating: movie.rating,
        rating_5based: Number((movie.rating / 2).toFixed(1)),
        rating_imdb: movie.rating.toFixed(1),
        container_extension: 'mkv',
        type: 'movie',
    };
}

function buildMarketingSeriesItem(
    series: MarketingSeriesFixture,
    index: number
): RawSeriesItem {
    const seriesId = MARKETING_SERIES_ID_BASE + index;
    return {
        num: index + 1,
        name: series.name,
        series_id: seriesId,
        cover: marketingAssetUrl('poster', series.name, '300x450'),
        plot: `${series.tagline} ${series.description}`,
        cast: series.actors,
        director: series.director,
        genre: series.genre,
        releaseDate: `${series.year}-09-01`,
        last_modified: '2026-04-20',
        rating: series.rating.toFixed(1),
        rating_5based: Number((series.rating / 2).toFixed(1)),
        backdrop_path: [marketingAssetUrl('backdrop', series.name, '1280x720')],
        youtube_trailer: '',
        episode_run_time: '44',
        category_id: series.categoryKey === 'urban-drama' ? 5301 : 5302,
        added: String(ADDED_BASE - index * 8_000),
    };
}

function buildMarketingEpgListings(
    stream: RawLiveStream,
    templates: readonly SyntheticEpgTemplate[]
): RawEpgListing[] {
    const now = Math.floor(Date.now() / 1000);
    const channelId = stream.epg_channel_id;
    return generateSyntheticEpg(
        stream.name,
        now - 2 * 86_400,
        now + 7 * 86_400,
        templates
    ).map((programme) =>
        buildEpgListing({
            id: programme.id,
            epgId: channelId,
            title: programme.title,
            description: marketingProgramme(programme.title, stream.name)
                .description,
            startTimestamp: programme.start,
            stopTimestamp: programme.stop,
            channelId,
        })
    );
}

function marketingAssetOrigin(): string {
    // Same resolution as the listener, so a run relocated through
    // `XTREAM_MOCK_PORT` alone still mints asset URLs on the bound port.
    return `http://localhost:${resolveXtreamMockPortString(process.env)}`;
}
