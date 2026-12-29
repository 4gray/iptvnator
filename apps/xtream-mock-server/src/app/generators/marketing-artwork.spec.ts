import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    buildMarketingPortalFixture,
    buildMarketingSeriesInfo,
    buildMarketingVodDetails,
    listMarketingArtworkFixtures,
} from './marketing.generator';

jest.mock('@faker-js/faker', () => ({ faker: {} }));

describe('marketing artwork coverage', () => {
    it('matches the manifest to provider URLs for every movie, series, season and episode', () => {
        const { assets } = JSON.parse(
            readFileSync(
                join(
                    process.cwd(),
                    'apps/xtream-mock-server/public/marketing/manifest.json'
                ),
                'utf8'
            )
        ) as {
            assets: Array<{ file: string; title: string; contentType: string }>;
        };
        const { vodStreams, seriesItems } = buildMarketingPortalFixture();
        const jobs = listMarketingArtworkFixtures();
        expect(jobs.map((job) => job.name)).toEqual([
            ...vodStreams.map((item) => item.name),
            ...seriesItems.map((item) => item.name),
        ]);
        const files = new Map(assets.map((item) => [item.file, item]));
        const used = new Set<string>();
        function verify(
            url: string,
            title: string,
            contentType: 'movie' | 'series'
        ) {
            const file = new URL(url).pathname
                .replace(/^\/assets\/marketing\//, '')
                .replace(/\.svg$/, '.webp');
            expect(files.get(file)).toMatchObject({ title, contentType });
            used.add(file);
        }
        for (const stream of vodStreams) {
            const { info } = buildMarketingVodDetails(stream);
            if (Array.isArray(info)) throw new Error('Missing fixture details');
            verify(stream.stream_icon, stream.name, 'movie');
            verify(info.backdrop_path[0], stream.name, 'movie');
        }
        for (const series of seriesItems) {
            const { seasons, episodes, info } = buildMarketingSeriesInfo(
                series,
                3,
                6
            );
            verify(series.cover, series.name, 'series');
            verify(info.backdrop_path[0], series.name, 'series');
            for (const season of seasons)
                verify(season.cover, series.name, 'series');
            for (const episode of Object.values(episodes).flat()) {
                verify(episode.info.movie_image, series.name, 'series');
            }
        }
        expect(used.size).toBe(assets.length);
    });
});
