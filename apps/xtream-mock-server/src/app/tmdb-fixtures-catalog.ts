import {
    marketingHash,
    marketingSlug,
} from '@iptvnator/shared/marketing-fixtures';
import {
    buildMarketingSeriesInfo,
    buildMarketingVodDetails,
    type MarketingPortalFixture,
} from './generators/marketing.generator.js';

interface DemoTitle {
    id: number;
    kind: 'movie' | 'tv';
    name: string;
    date: string;
    overview: string;
    genre: string;
    categoryId: number;
    duration: number;
    rating: number;
    actors: string;
    director: string;
}

export function person(name: string) {
    const id = marketingHash(`demo-person:${name}`) + 1;
    return { id, name, profile_path: `/person/${id}.svg` };
}

export function demoCatalog(catalog: MarketingPortalFixture) {
    const titles: DemoTitle[] = [
        ...catalog.vodStreams.map((stream): DemoTitle => {
            const info = buildMarketingVodDetails(stream).info;
            if (Array.isArray(info)) throw new Error('Missing marketing movie');
            return {
                id: stream.stream_id,
                kind: 'movie',
                name: stream.name,
                date: info.releasedate,
                overview: info.plot,
                genre: info.genre,
                categoryId: Number(stream.category_id),
                duration: info.duration_secs / 60,
                rating: info.rating,
                actors: info.actors,
                director: info.director,
            };
        }),
        ...catalog.seriesItems.map((series): DemoTitle => ({
            id: series.series_id,
            kind: 'tv',
            name: series.name,
            date: series.releaseDate,
            overview: series.plot,
            genre: series.genre,
            categoryId: series.category_id,
            duration: Number(series.episode_run_time),
            rating: Number(series.rating),
            actors: series.cast,
            director: series.director,
        })),
    ];
    return titles.map((title) => {
        const genre = {
            id: marketingHash(`genre:${title.genre}`) + 1,
            name: title.genre,
        };
        // Only lightweight rows travel in lists, including nested recommendations.
        const summary = {
            id: title.id,
            media_type: title.kind,
            title: title.name,
            name: title.name,
            release_date: title.date,
            first_air_date: title.date,
            overview: title.overview,
            original_language: 'en',
            origin_country: ['XY'],
            poster_path: `/poster/${marketingSlug(title.name)}.svg`,
            backdrop_path: `/backdrop/${marketingSlug(title.name)}.svg`,
            // Group related titles for discovery. The TV displays the provider
            // category separately, so only label the editorial genre in details.
            genre_ids: [genre.id, title.categoryId],
            popularity:
                1 + (marketingHash(`popular:${title.name}`) % 10_000) / 10,
            vote_average: title.rating,
            vote_count: 250,
        };
        const author = person(title.director);
        const cast = title.actors.split(', ').map((name, index) => ({
            ...person(name),
            character: ['Inspector', 'Dispatcher', 'Archivist', 'Pilot'][
                index % 4
            ],
            order: index,
        }));
        const crew =
            title.kind === 'movie'
                ? [{ ...author, job: 'Director', department: 'Directing' }]
                : [];
        return {
            summary,
            genres: [genre],
            runtime: title.duration,
            credits: { cast, crew },
            created_by: title.kind === 'tv' ? [author] : [],
        };
    });
}

type Entry = ReturnType<typeof demoCatalog>[number];
type Summary = Entry['summary'];

export function resultPage<T>(items: T[], requestedPage: unknown = 1) {
    const page = Number(requestedPage);
    const current = Number.isSafeInteger(page) && page > 0 ? page : 1;
    const size = 20;
    return {
        page: current,
        total_pages: Math.ceil(items.length / size),
        total_results: items.length,
        results: items.slice((current - 1) * size, current * size),
    };
}

/** Keep genre neighbours first, then mix in titles from across the library.
 * A prefix of provider order would mostly recommend the user's recent history. */
function recommendations(seed: Summary, summaries: Summary[]) {
    const ranked = summaries
        .filter(
            (item) => item.media_type === seed.media_type && item.id !== seed.id
        )
        .map((item) => ({
            item,
            sameCategory: item.genre_ids[1] === seed.genre_ids[1],
            rank: marketingHash(`${seed.id}:${item.title}`),
        }))
        .sort(
            (a, b) =>
                Number(b.sameCategory) - Number(a.sameCategory) ||
                a.rank - b.rank
        );
    return resultPage(ranked.map(({ item }) => item));
}

export function demoDetails(entry: Entry, summaries: Summary[]) {
    const { summary, ...details } = entry;
    return {
        ...summary,
        ...details,
        production_countries: [{ iso_3166_1: 'XY', name: 'Meridian Union' }],
        recommendations: recommendations(summary, summaries),
        videos: { results: [] },
        ...(summary.media_type === 'movie'
            ? {
                  release_dates: {
                      results: [
                          {
                              iso_3166_1: 'US',
                              release_dates: [
                                  { type: 3, certification: 'PG-13' },
                              ],
                          },
                      ],
                  },
              }
            : {
                  episode_run_time: [entry.runtime],
                  aggregate_credits: {
                      cast: entry.credits.cast.map(
                          ({ character, ...actor }) => ({
                              ...actor,
                              roles: [{ character }],
                          })
                      ),
                  },
                  content_ratings: {
                      results: [{ iso_3166_1: 'US', rating: 'TV-PG' }],
                  },
              }),
    };
}

export function demoSeasons(catalog: MarketingPortalFixture) {
    return new Map(
        catalog.seriesItems.map((series) => {
            const { seasons, episodes } = buildMarketingSeriesInfo(
                series,
                3,
                6
            );
            const summaries = seasons.map(
                ({ cover, cover_big, ...season }) => ({
                    ...season,
                    poster_path: artworkPath(cover_big || cover),
                })
            );
            return [series.series_id, { summaries, episodes }];
        })
    );
}

export function artworkPath(url: string) {
    return new URL(url).pathname.replace('/assets/marketing', '');
}
