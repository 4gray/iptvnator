import {
    buildMarketingPortalFixture,
    buildMarketingVodDetails,
} from './generators/marketing.generator';
import { createXtreamMockApp } from './server';
import { startLoopbackServer } from './testing/http-server.fixture';

jest.mock('@faker-js/faker', () => ({ faker: {} }));

describe('fictional TMDB fixture', () => {
    let server: Awaited<ReturnType<typeof startLoopbackServer>>;
    const catalog = buildMarketingPortalFixture();
    const movie = catalog.vodStreams[0];

    beforeEach(async () => {
        server = await startLoopbackServer(
            createXtreamMockApp({ host: '127.0.0.1', port: 0 })
        );
    });
    afterEach(async () => server.close());

    async function json(path: string) {
        const response = await fetch(`${server.origin}/tmdb/3${path}`);
        expect(response.status).toBe(200);
        return response.json();
    }

    it('serves matching movie metadata and refuses unknown titles and IDs', async () => {
        const details = await json(`/movie/${movie.stream_id}`);
        const provider = buildMarketingVodDetails(movie).info;
        if (Array.isArray(provider)) throw new Error('Missing marketing movie');
        expect(details.title).toBe(movie.name);
        expect(details.genres[0].name).toBe(provider.genre);
        expect(details.runtime).toBe(Number(provider.duration_secs) / 60);
        expect(details.vote_average).toBe(provider.rating);
        expect(details.production_countries[0].name).toBe('Meridian Union');
        expect(
            details.credits.cast.map((person: { name: string }) => person.name)
        ).toEqual(String(provider.actors).split(', '));
        expect(details.credits.crew[0].name).toBe(provider.director);
        const query = await json(
            `/search/movie?query=${encodeURIComponent(movie.name)}`
        );
        expect(query.results[0].id).toBe(movie.stream_id);
        for (const spelling of ['Salt%20%26%20Cedar', 'salt%20cedar']) {
            const result = await json(`/search/movie?query=${spelling}`);
            expect(result.results).toMatchObject([{ title: 'Salt & Cedar' }]);
        }
        expect(
            (await json('/search/movie?query=Unknown%20fixture')).results
        ).toEqual([]);
        expect(
            (await fetch(`${server.origin}/tmdb/3/movie/999999999`)).status
        ).toBe(404);
    });

    it('serves series metadata and individual season episodes', async () => {
        const search = await json('/search/tv?query=Skyline%20Sentinels');
        const series = await json(`/tv/${search.results[0].id}`);
        expect(series.name).toBe('Skyline Sentinels');
        expect(series.episode_run_time).toEqual([44]);
        expect(series.created_by[0].name).toBeTruthy();
        expect(series.credits.crew).toEqual([]);
        expect(series.aggregate_credits.cast[0].roles[0].character).toBe(
            series.credits.cast[0].character
        );
        expect(series.seasons).toHaveLength(3);
        const creator = await json(`/person/${series.created_by[0].id}`);
        expect(creator.combined_credits.crew).toContainEqual(
            expect.objectContaining({ id: series.id, job: 'Creator' })
        );
        const season = await json(`/tv/${series.id}/season/1`);
        expect(season).toMatchObject(series.seasons[0]);
        expect(season.episodes).toHaveLength(6);
        expect(season.episodes[0].name).toBe('The Dawn Shift');
        expect(season.episodes[0].still_path).toContain('episode/');
        expect(season.episodes[0]).toMatchObject({
            season_number: 1,
            episode_number: 1,
            runtime: 44,
            vote_average: expect.any(Number),
            air_date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
        });
        expect(
            (await fetch(`${server.origin}/tmdb/3/tv/${series.id}/season/99`))
                .status
        ).toBe(404);
        expect(
            (
                await fetch(
                    `${server.origin}/tmdb/3/tv/${series.id}/season/toString`
                )
            ).status
        ).toBe(404);
    });

    it.each(['movie', 'tv'])(
        'ranks weekly %s titles and recommends other playable titles',
        async (kind) => {
            const titles =
                kind === 'movie'
                    ? catalog.vodStreams.map(
                          (item) => [item.stream_id, item.name] as const
                      )
                    : catalog.seriesItems.map(
                          (item) => [item.series_id, item.name] as const
                      );
            const library = new Map(titles);
            const feed = await json(`/trending/${kind}/week`);
            expect(feed.total_results).toBe(library.size);
            expect(feed.results.length).toBeGreaterThanOrEqual(10);
            expect(feed).toEqual(await json(`/trending/${kind}/week`));
            let previous = Infinity;
            for (const result of feed.results) {
                expect(result.media_type).toBe(kind);
                expect(result.title).toBe(library.get(result.id));
                expect(result.popularity).toBeLessThanOrEqual(previous);
                previous = result.popularity;
            }
            const watched = new Set(titles.slice(0, 20).map(([id]) => id));
            const remaining = new Set<number>();
            for (const [seed] of titles.slice(0, 3)) {
                const details = await json(
                    `/${kind}/${seed}?append_to_response=credits,recommendations`
                );
                const { results } = details.recommendations;
                expect(results).toHaveLength(Math.min(20, library.size - 1));
                expect(results[0].genre_ids).toContain(details.genre_ids[1]);
                const seen = new Set<number>([seed]);
                for (const item of results) {
                    expect(seen.has(item.id)).toBe(false);
                    seen.add(item.id);
                    expect(item.media_type).toBe(kind);
                    expect(item.title).toBe(library.get(item.id));
                    expect(item.poster_path).toMatch(/^\/poster\//);
                    expect(item).not.toHaveProperty('recommendations');
                    if (!watched.has(item.id)) remaining.add(item.id);
                }
            }
            if (kind === 'movie')
                expect(remaining.size).toBeGreaterThanOrEqual(12);
        }
    );

    it('matches Explore text across titles and people and preserves search year filters', async () => {
        const details = await json(`/movie/${movie.stream_id}`);
        const person = details.credits.cast[0];
        const matches = await json(
            `/search/multi?query=${encodeURIComponent(person.name.toUpperCase())}`
        );
        expect(matches.results).toContainEqual(
            expect.objectContaining({
                media_type: 'person',
                id: person.id,
                profile_path: person.profile_path,
            })
        );
        const movies = await json(
            `/search/multi?query=${encodeURIComponent(movie.name.slice(0, -2))}`
        );
        expect(movies.results).toContainEqual(
            expect.objectContaining({
                media_type: 'movie',
                id: movie.stream_id,
            })
        );
        const series = await json('/search/multi?query=skyline');
        expect(series.results).toContainEqual(
            expect.objectContaining({
                media_type: 'tv',
                id: catalog.seriesItems[0].series_id,
            })
        );
        expect((await json('/search/multi?query=')).results).toEqual([]);
        expect(
            (
                await json(
                    `/search/movie?query=${encodeURIComponent(movie.name)}&year=1900`
                )
            ).results
        ).toEqual([]);
        expect(
            (
                await json(
                    '/search/tv?query=Skyline%20Sentinels&first_air_date_year=1900'
                )
            ).results
        ).toEqual([]);
    });

    it('pages catalog discovery and combines genre, country and media-specific year filters', async () => {
        const first = await json('/discover/movie?page=1');
        const second = await json('/discover/movie?page=2');
        expect(first.total_pages).toBe(
            Math.ceil(catalog.vodStreams.length / 20)
        );
        expect(first.results).toHaveLength(20);
        expect(second.page).toBe(2);
        expect(
            new Set(
                [...first.results, ...second.results].map((item) => item.id)
            ).size
        ).toBe(40);
        for (const [kind, id, key] of [
            ['movie', movie.stream_id, 'primary_release_year'],
            ['tv', catalog.seriesItems[0].series_id, 'first_air_date_year'],
        ] as const) {
            const detail = await json(`/${kind}/${id}`);
            const year = detail.release_date.slice(0, 4);
            const related = await json(
                `/discover/${kind}?with_genres=${detail.genre_ids[1]}`
            );
            expect(related.total_results).toBeGreaterThanOrEqual(6);
            const genre = detail.genres[0].id;
            const filter = `/discover/${kind}?with_genres=${genre}&${key}=${year}&with_origin_country=`;
            const page = await json(filter + detail.origin_country[0]);
            expect(page.results).toContainEqual(
                expect.objectContaining({ id })
            );
            for (const item of page.results) {
                expect(item.genre_ids).toContain(genre);
                expect(item.release_date.slice(0, 4)).toBe(year);
                expect(item.media_type).toBe(kind);
            }
            expect((await json(filter + 'ZZ')).results).toEqual([]);
            expect(
                (await json(`/discover/${kind}?${key}=1900`)).results
            ).toEqual([]);
        }
    });

    it('serves fictional filmographies and local portrait/poster/backdrop images', async () => {
        const movieDetails = await json(`/movie/${movie.stream_id}`);
        const actor = movieDetails.credits.cast[0];
        const person = await json(`/person/${actor.id}`);
        expect(person.name).toBe(actor.name);
        expect(person.combined_credits.cast).toEqual(
            expect.arrayContaining([
                expect.objectContaining({ id: movie.stream_id }),
            ])
        );
        for (const path of [
            actor.profile_path,
            movieDetails.poster_path,
            movieDetails.backdrop_path,
        ]) {
            const response = await fetch(
                `${server.origin}/tmdb/t/p/w500${path}`
            );
            expect(response.status).toBe(200);
            expect(new URL(response.url).origin).toBe(server.origin);
            expect(response.headers.get('content-type')).toMatch(
                path === actor.profile_path
                    ? /^image\/svg\+xml/
                    : /^image\/webp/
            );
            expect((await response.arrayBuffer()).byteLength).toBeGreaterThan(
                100
            );
        }
    });

    it('does not enable the demo API in performance control mode', async () => {
        const performance = await startLoopbackServer(
            createXtreamMockApp({
                host: '127.0.0.1',
                port: 0,
                control: { enabled: true, token: 'synthetic-control-token' },
            })
        );
        try {
            expect(
                (await fetch(`${performance.origin}/tmdb/3/configuration`))
                    .status
            ).toBe(404);
        } finally {
            await performance.close();
        }
    });
});
