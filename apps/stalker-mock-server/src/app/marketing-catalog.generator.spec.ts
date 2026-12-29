import {
    MARKETING_LIVE_CHANNELS,
    MARKETING_MOVIES,
    MARKETING_SERIES,
    marketingSeasonOverview,
} from '@iptvnator/shared/marketing-fixtures';
import type { Request, Response } from 'express';
import { generatePortalData } from './data-generator';
import { handleCreateLink } from './handlers/create-link.handler';
import { getScenario } from './scenarios';

jest.mock('@faker-js/faker', () => ({ faker: {} }));

const MAC = '00:1a:79:00:00:07';
const data = generatePortalData(getScenario(MAC));

describe('marketing Stalker portal', () => {
    it('serves every shared title and a complete set of dated seasons with local artwork', () => {
        for (const [items, titles, start] of [
            [data.vodOrder, MARKETING_MOVIES, 29_000],
            [data.seriesOrder, MARKETING_SERIES, 30_000],
        ] as const) {
            expect(items?.map((row) => row.name)).toEqual(
                titles.map((title) => title.name)
            );
            for (const [index, title] of titles.entries()) {
                const item = items?.[index];
                expect(item?.id).toBe(String(start + index));
                expect(item?.cover).toBe(
                    `/assets/marketing/poster/${title.slug}.webp`
                );
                expect(item?.screenshot_uri).toBe(item?.cover);
                expect(item?.backdrop_path).toEqual([
                    `/assets/marketing/backdrop/${title.slug}.webp`,
                ]);
                expect(item?.added).toBeUndefined();
            }
        }
        expect(data.seasons.size).toBe(MARKETING_SERIES.length);
        for (const series of data.seriesOrder ?? []) {
            const seasons = data.seasons.get(series.id) ?? [];
            expect(seasons).toHaveLength(3);
            seasons.forEach((season, index) => {
                expect(season.description).toBe(
                    marketingSeasonOverview(series.name, index + 1)
                );
                expect(season.screenshot_uri).toBe(series.cover);
                expect(season.series).toEqual(['1', '2', '3', '4', '5', '6']);
            });
        }
    });

    it('fills all declared groups, keeping live listings and radio separate', () => {
        for (const [categories, items, count] of [
            [data.itvCategories, data.channels, MARKETING_LIVE_CHANNELS.length],
            [data.vodCategories, data.vod, MARKETING_MOVIES.length],
            [data.seriesCategories, data.series, MARKETING_SERIES.length],
            [data.radioCategories, data.radio, 32],
        ] as const) {
            const ids = new Set<string>();
            for (const { id } of categories) {
                const rows = items.get(id) ?? [];
                expect(rows.length).toBeGreaterThanOrEqual(6);
                for (const row of rows) {
                    expect(row.category_id).toBe(id);
                    ids.add(row.id);
                }
            }
            expect(ids.size).toBe(count);
        }
        expect(data.epg.size).toBe(MARKETING_LIVE_CHANNELS.length);
        for (const station of [...data.radio.values()].flat()) {
            expect(station.logo).toMatch(/^\/assets\/marketing\/logo\//);
            expect(data.epg.has(station.id)).toBe(false);
        }
    });

    it.each([
        ['itv', '/demo/live/52000.m3u8'],
        ['vod', '/stream/tv-video.webm'],
        ['series', '/stream/tv-video.webm'],
        ['radio', '/stream/audio.mp4'],
    ])('plays %s using only local media', (type, path) => {
        const json = jest.fn();
        const cmd = data.channels.get('1101')?.[0].cmd;
        handleCreateLink(
            {
                query: { type, ...(type === 'itv' && { cmd }) },
                headers: { cookie: `mac=${MAC}`, host: 'localhost:3210' },
            } as unknown as Request,
            { json } as unknown as Response
        );
        expect(json.mock.calls[0][0].js.cmd).toBe(
            `http://localhost:3210${path}`
        );
    });

    it.each([
        ['itv', 'channel/53008/index.mpd', 'live/53008.mpd'],
        ['itv', 'channel/53009/index.mkv', 'live/53009.mkv'],
        ['itv', 'channel/53012/index.m3u8', 'live/53012.m3u8'],
        ['vod', 'vod/63000/index.m3u8', 'movie/63000.mp4'],
    ])(
        'resolves %s diagnostic command %s on the supplied host',
        (type, cmd, path) => {
            const json = jest.fn();
            handleCreateLink(
                {
                    query: { type, cmd: `ffrt4://${cmd}` },
                    headers: {
                        cookie: 'mac=00:1a:79:00:00:17',
                        host: '127.0.0.1:3910',
                    },
                } as unknown as Request,
                { json } as unknown as Response
            );
            expect(json.mock.calls[0][0].js.cmd).toBe(
                `http://127.0.0.1:3910/demo/${path}`
            );
        }
    );
});
