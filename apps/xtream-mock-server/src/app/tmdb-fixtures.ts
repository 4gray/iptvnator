import type { Express } from 'express';
import {
    marketingPalette,
    marketingSlug,
} from '@iptvnator/shared/marketing-fixtures';
import { buildMarketingPortalFixture } from './generators/marketing.generator.js';
import {
    artworkPath,
    demoCatalog,
    demoDetails,
    demoSeasons,
    person,
    resultPage,
} from './tmdb-fixtures-catalog.js';

/** Fictional TMDB-shaped API; installed only on the normal local fixture server. */
export function installTmdbFixtures(app: Express): void {
    const catalog = buildMarketingPortalFixture();
    const entries = demoCatalog(catalog);
    const seasons = demoSeasons(catalog);
    const summaries = entries
        .map((entry) => entry.summary)
        .sort((a, b) => b.popularity - a.popularity);
    const people = new Map(
        entries
            .flatMap((entry) => [
                ...entry.credits.cast,
                ...entry.credits.crew,
                ...entry.created_by,
            ])
            .map((member) => [member.id, person(member.name)])
    );
    app.get('/tmdb/3/configuration', (_request, response) => {
        response.json({ images: { secure_base_url: '/tmdb/t/p/' } });
    });
    app.get('/tmdb/3/trending/:kind/week', (request, response) => {
        response.json(
            resultPage(
                summaries.filter(
                    (item) => item.media_type === request.params['kind']
                ),
                request.query['page']
            )
        );
    });
    app.get('/tmdb/3/discover/:kind', (request, response) => {
        const kind = request.params['kind'];
        const year =
            request.query[
                kind === 'movie'
                    ? 'primary_release_year'
                    : 'first_air_date_year'
            ];
        const genre = request.query['with_genres'];
        const origin = request.query['with_origin_country'];
        const matches = summaries.filter(
            (item) =>
                item.media_type === kind &&
                (!year || item.release_date.slice(0, 4) === year) &&
                (!genre || item.genre_ids.includes(Number(genre))) &&
                (!origin || item.origin_country.includes(String(origin)))
        );
        response.json(resultPage(matches, request.query['page']));
    });
    app.get('/tmdb/3/search/:kind', (request, response) => {
        // The metadata client removes punctuation such as "&" from its query.
        // Compare both spellings through the same key used by this catalog's art.
        const query = marketingSlug(String(request.query['query'] ?? ''));
        const kind = request.params['kind'];
        if (!query) {
            response.json(resultPage([]));
            return;
        }
        if (kind === 'multi') {
            const matches = [
                ...summaries,
                ...Array.from(people.values(), (member) => ({
                    ...member,
                    media_type: 'person',
                })),
            ].filter((item) => marketingSlug(item.name).includes(query));
            response.json(resultPage(matches, request.query['page']));
            return;
        }
        const year =
            request.query[kind === 'movie' ? 'year' : 'first_air_date_year'];
        const matches = summaries.filter(
            (item) =>
                item.media_type === kind &&
                marketingSlug(item.title) === query &&
                (!year || item.release_date.slice(0, 4) === year)
        );
        response.json(resultPage(matches));
    });
    installSeasonRoute(app, seasons);
    app.get('/tmdb/3/person/:id', (request, response) => {
        const member = people.get(Number(request.params['id']));
        if (!member) {
            response.status(404).json({ status_code: 34 });
            return;
        }
        response.json({
            ...member,
            biography: `${member.name} is a fictional performer in the IPTVnator demo catalog. All titles, roles and artwork in this profile are synthetic.`,
            combined_credits: {
                cast: entries
                    .filter((entry) =>
                        entry.credits.cast.some(
                            (actor) => actor.id === member.id
                        )
                    )
                    .map((entry) => ({
                        ...entry.summary,
                        character: entry.credits.cast.find(
                            (actor) => actor.id === member.id
                        )?.character,
                    })),
                crew: entries
                    .filter((entry) =>
                        [...entry.credits.crew, ...entry.created_by].some(
                            (author) => author.id === member.id
                        )
                    )
                    .map((entry) => ({
                        ...entry.summary,
                        job:
                            entry.summary.media_type === 'tv'
                                ? 'Creator'
                                : 'Director',
                    })),
            },
        });
    });
    app.get('/tmdb/3/:kind/:id', (request, response) => {
        const entry = entries.find(
            (item) =>
                item.summary.media_type === request.params['kind'] &&
                item.summary.id === Number(request.params['id'])
        );
        if (!entry) {
            response.status(404).json({ status_code: 34 });
            return;
        }
        response.json({
            ...demoDetails(entry, summaries),
            seasons: seasons.get(entry.summary.id)?.summaries,
        });
    });
    app.get('/tmdb/t/p/:size/:kind/:slug', (request, response) => {
        const { kind, slug } = request.params;
        if (kind === 'person') {
            const member = people.get(
                Number(String(slug).replace(/\.svg$/, ''))
            );
            if (member) {
                response.type('image/svg+xml').send(portrait(member.id));
                return;
            }
        } else if (['poster', 'backdrop', 'episode'].includes(String(kind))) {
            response.redirect(
                `/assets/marketing/${kind}/${encodeURIComponent(String(slug))}`
            );
            return;
        }
        response.sendStatus(404);
    });
}

function installSeasonRoute(
    app: Express,
    seasons: ReturnType<typeof demoSeasons>
): void {
    app.get('/tmdb/3/tv/:id/season/:season', (request, response) => {
        const series = seasons.get(Number(request.params['id']));
        const key = request.params['season'];
        const season = series?.summaries.find(
            (item) => String(item.season_number) === key
        );
        if (!series || !season) {
            response.status(404).json({ status_code: 34 });
            return;
        }
        response.json({
            ...season,
            episodes: series.episodes[String(key)].map((episode) => ({
                episode_number: episode.episode_num,
                season_number: episode.season,
                name: episode.title,
                overview: episode.info.plot,
                still_path: artworkPath(episode.info.movie_image),
                air_date: episode.info.releasedate,
                runtime: episode.info.duration_secs / 60,
                vote_average: episode.info.rating,
                vote_count: 100,
            })),
        });
    });
}

function portrait(id: number): string {
    const [background, shirt, accent] = marketingPalette(String(id));
    const skin = ['#c89979', '#a77153', '#dfb59a', '#94654c'][id % 4];
    return `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="450" viewBox="0 0 300 450">
        <rect width="300" height="450" fill="${background}"/>
        <circle cx="230" cy="120" r="170" fill="${accent}" opacity=".12"/>
        <ellipse cx="150" cy="465" rx="130" ry="180" fill="${shirt}"/>
        <path d="M120 250h60v80q-30 30-60 0" fill="${skin}"/>
        <ellipse cx="150" cy="195" rx="72" ry="95" fill="${skin}"/>
        <path d="M78 190q-25-125 77-115q88 5 67 123l-22-73q-53 25-100 3z" fill="#242526"/>
        <path d="M105 190h27m35 0h27" stroke="#37312e" stroke-width="7" stroke-linecap="round"/>
        <path d="M135 240q15 8 30 0" fill="none" stroke="#724b42" stroke-width="5" stroke-linecap="round"/>
    </svg>`;
}
