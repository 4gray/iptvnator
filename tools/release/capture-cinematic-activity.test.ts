import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import sharp from 'sharp';
import { blankPoster } from './capture-cinematic-posters';
import {
    cinematicCacheRows,
    discoveryPage,
    type MarketingTitle,
} from './capture-cinematic-cache';
import { dashboardActivity } from './capture-cinematic-activity';

it('detects an unpainted poster even on a partially visible row', async () => {
    const frame = await sharp({
        create: { width: 200, height: 100, channels: 3, background: '#1e2330' },
    })
        .composite([
            {
                input: Buffer.from(
                    '<svg width="100" height="100"><circle cx="50" cy="50" r="20" fill="white"/></svg>'
                ),
                left: 0,
                top: 0,
            },
        ])
        .png()
        .toBuffer();
    const painted = { left: 0, top: 0, right: 100, bottom: 150 };
    const blank = { ...painted, left: 100, right: 200 };
    const hidden = { ...painted, top: 100 };
    assert.equal(await blankPoster(frame, [painted, hidden]), undefined);
    assert.equal(await blankPoster(frame, [painted, blank]), blank);
});

describe('shared dashboard fixtures', () => {
    // Deliberately use a different order and identities than the portal.
    const {
        assets,
    }: {
        assets: Array<{
            kind: string;
            slug: string;
            title: string;
            contentType: string;
        }>;
    } = JSON.parse(
        readFileSync(
            'apps/xtream-mock-server/public/marketing/manifest.json',
            'utf8'
        )
    );
    const catalog: MarketingTitle[] = assets
        .filter(({ kind }) => kind === 'poster')
        .reverse()
        .map(({ title: name, slug, contentType }, index) => {
            const series = contentType === 'series';
            return {
                id: index + 10,
                mediaType: series ? 'tv' : 'movie',
                details: {
                    info: {
                        name,
                        genre: 'Adventure',
                        rating: 7.5,
                        plot: 'A fictional adventure.',
                        backdrop_path: [`/backdrop/${slug}.svg`],
                        duration_secs: series ? undefined : 7200,
                    },
                    episodes: series
                        ? Object.fromEntries(
                              [1, 2, 3].map((season) => [
                                  String(season),
                                  Array.from({ length: 6 }, (_, i) => ({
                                      id: String(
                                          10000 +
                                              index * 100 +
                                              season * 10 +
                                              i +
                                              1
                                      ),
                                      episode_num: i + 1,
                                      title: 'Synthetic episode',
                                      info: {
                                          plot: 'A fictional episode.',
                                          duration_secs: 1800,
                                          releasedate: '2025-01-01',
                                      },
                                  })),
                              ])
                          )
                        : undefined,
                },
            };
        });

    it('fills resume and favorite rails with distinct titles, real episode ids and matching backdrops', () => {
        const { favorites, history } = dashboardActivity(catalog);
        const resume = history.filter(
            ({ playback }) =>
                playback.positionSeconds < playback.durationSeconds * 0.9
        );
        assert.equal(new Set(resume.map((item) => item.id)).size, 16);
        assert.equal(new Set(favorites.map((item) => item.id)).size, 16);
        assert.equal(history.length - resume.length, 2);
        assert.equal(resume[0].name, 'The Bellora Job');
        assert.equal(resume[0].backdrop, '/backdrop/the-bellora-job.svg');
        assert.ok(favorites.some((item) => item.id === resume[0].id));
        const episodes = resume.filter((item) => item.type === 'series');
        assert.equal(episodes.length, 4);
        for (const { id, playback } of episodes) {
            assert.equal(playback.seriesXtreamId, id);
            assert.equal(playback.contentType, 'episode');
            assert.equal(playback.durationSeconds, 1800);
            assert.ok(playback.seasonNumber && playback.episodeNumber);
            assert.equal(
                playback.contentXtreamId,
                10000 +
                    (id - 10) * 100 +
                    playback.seasonNumber * 10 +
                    playback.episodeNumber
            );
        }
        assert.throws(() => dashboardActivity([]), /missing/);
    });

    it('uses fixture-only posters for recommendations and rejects external or unrelated results', () => {
        const item = catalog.find(
            ({ details }) => details.info.name === 'Skyline Sentinels'
        );
        assert.ok(item);
        const entry = {
            id: item.id,
            title: item.details.info.name,
            poster_path: '/poster/skyline-sentinels.svg',
        };
        const list = discoveryPage({ results: [entry] }, catalog);
        const [row] = cinematicCacheRows('tv', 42, catalog[1].details, list);
        const cached = JSON.parse(row.payload ?? '{}');
        assert.equal(
            cached.recommendations.results[0].poster_path,
            '/iptvnator-fixture/poster/skyline-sentinels.svg'
        );
        assert.equal(cached.poster_path, null);
        for (const invalid of [
            { ...entry, id: -1 },
            { ...entry, title: 'Synthetic unrelated title' },
            { ...entry, poster_path: 'https://external.example/cover.svg' },
            { ...entry, poster_path: '/poster/../cover.svg' },
            { ...entry, poster_path: '/poster/cover.svg?token=placeholder' },
        ]) {
            assert.throws(
                () => discoveryPage({ results: [invalid] }, catalog),
                /Unrecognized/
            );
        }
    });
});
