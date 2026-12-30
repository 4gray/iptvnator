import type { Request, Response } from 'express';
import { renderMarketingLogoSvg } from '@iptvnator/shared/marketing-fixtures';
import {
    generatePortalData,
    type RawChannel,
    type RawEpgProgram,
} from './data-generator';
import { getPortalData, resetAll, resetMac } from './data-store';
import { handleFavorites } from './handlers/favorites.handler';
import { handleGetAllChannels } from './handlers/get-all-channels.handler';
import { handleGetEpgInfo } from './handlers/get-epg-info.handler';
import { handleGetShortEpg } from './handlers/get-short-epg.handler';
import { getScenario } from './scenarios';

// Keep the data generator real, with small predictable inputs from the ESM-only text library.
jest.mock('@faker-js/faker', () => ({
    faker: {
        seed: jest.fn(),
        company: {
            name: () => 'Elm Fixture',
            catchPhrase: () => 'Fixture serial',
        },
        music: { genre: () => 'Folk', songName: () => 'Fixture movie' },
        word: { noun: () => 'Acorn' },
        lorem: {
            paragraph: () => 'A story.',
            words: () => 'Volume one',
            sentence: () => 'Episode one.',
        },
        person: { fullName: () => 'Fixture Person' },
        date: { past: () => new Date('2020-05-01') },
    },
}));

const minimal = '00:1a:79:00:00:03';
const diagnostic = '00:1a:79:00:00:17';
const now = Date.parse('2026-03-20T23:48:00Z') / 1000;

function request<T = RawChannel[]>(
    handler: (req: Request, res: Response) => void,
    mac: string,
    query: Record<string, string> = {}
) {
    const json = jest.fn();
    handler(
        { query, headers: { cookie: `mac=${mac}` } } as unknown as Request,
        { json } as unknown as Response
    );
    expect(json).toHaveBeenCalledTimes(1);
    return json.mock.calls[0][0].js as {
        data: T;
        total_items: number;
        error?: string;
    };
}

describe('Stalker portal generators and live handlers', () => {
    beforeEach(() => {
        jest.useFakeTimers().setSystemTime(now * 1000);
        jest.spyOn(console, 'log').mockImplementation(() => undefined);
    });
    afterEach(() => {
        resetAll();
        jest.restoreAllMocks();
        jest.useRealTimers();
    });

    it('keeps hidden channels out of the full list and respects legacy portals', () => {
        const data = getPortalData(minimal);
        const channels = request(handleGetAllChannels, minimal);
        expect(channels.total_items).toBe(10);
        expect(new Set(channels.data.map((c) => c.id)).size).toBe(10);
        const hidden = data.itvCategories.find((c) => c.censored === '1');
        if (!hidden) throw new Error('Expected one hidden genre');
        expect(data.channels.get(hidden.id)).toHaveLength(5);
        for (const channel of channels.data) {
            expect(channel.category_id).not.toBe(hidden.id);
            expect(channel.use_http_tmp_link).toBe('1');
            expect(channel.cmd).toBe(
                `ffrt4://ch/live/${channel.id}/index.m3u8`
            );
            expect(data.epg.has(channel.id)).toBe(true);
        }
        expect(
            request(handleGetAllChannels, minimal, { type: 'radio' }).error
        ).toMatch(/Unknown action/);
        expect(
            request(handleGetAllChannels, '00:1a:79:00:00:06').error
        ).toMatch(/Unknown action/);
    });

    it('distinguishes permanent commands from temporary links and keeps radio out of the guide', () => {
        const data = getPortalData('00:1a:79:00:00:0a');
        for (const channel of [...data.channels.values()].flat()) {
            expect(channel.use_http_tmp_link).toBe('0');
            expect(channel.use_load_balancing).toBe('0');
            expect(channel.cmd).toMatch(/^ffrt3 https:\/\//);
        }
        const stations = [...data.radio.values()].flat();
        expect(stations.map((s) => s.number)).toEqual([
            '1',
            '2',
            '3',
            '4',
            '5',
        ]);
        for (const station of stations) {
            expect(station.radio).toBe(true);
            expect(data.epg.has(station.id)).toBe(false);
        }
    });

    it('keeps all 104 published station marks distinct, including the actual radio slugs', () => {
        const data = getPortalData('00:1a:79:00:00:07');
        const stations = [
            ...[...data.channels.values()].flat(),
            ...[...data.radio.values()].flat(),
        ];
        const marks = stations.map(({ logo }) => {
            const slug = logo.slice(logo.lastIndexOf('/') + 1).split('?')[0];
            const svg = renderMarketingLogoSvg(slug, '64x64');
            expect(svg).toContain('viewBox="0 0 100 100"');
            expect(svg).not.toMatch(/<image|href=|<script/);
            return svg;
        });
        expect(stations).toHaveLength(104);
        expect(new Set(marks).size).toBe(stations.length);
    });

    it('keeps bulk and short guides aligned across midnight, including the deliberate gaps', () => {
        const bulk = request<Record<string, RawEpgProgram[]>>(
            handleGetEpgInfo,
            diagnostic,
            { period: '2' }
        ).data;
        const preview = (id: string) =>
            request<RawEpgProgram[]>(handleGetShortEpg, diagnostic, {
                ch_id: id,
                size: '2',
            }).data;
        expect(Object.keys(bulk)).toHaveLength(16);
        expect(bulk['53010']).toEqual([]);
        expect(preview('53010')).toEqual([]);
        expect(preview('53011')[0].start_timestamp).toBeGreaterThan(now);
        const regular = preview('53000');
        expect(regular).toHaveLength(2);
        expect(regular[0].start_timestamp).toBeLessThanOrEqual(now);
        expect(regular[0].stop_timestamp).toBeGreaterThan(now);
        expect(regular[1].start_timestamp).toEqual(regular[0].stop_timestamp);
        expect(
            bulk['53000'].filter((p) => p.stop_timestamp > now).slice(0, 2)
        ).toEqual(regular);
        expect(bulk['53000'].at(-1)?.start_timestamp).toBeLessThanOrEqual(
            now + 7200
        );
    });

    it('round-trips favorites for every type without crossing portal sessions', () => {
        const data = getPortalData(minimal);
        const ids = [data.channels, data.radio, data.vod, data.series].map(
            (rows) => [...rows.values()][0][0].id
        );
        for (const id of ids)
            request(handleFavorites, minimal, {
                fav_action: 'add',
                item_id: id,
            });
        request(handleFavorites, minimal, {
            fav_action: 'set',
            item_id: ids[1],
        });
        expect(request(handleFavorites, minimal).data.map((i) => i.id)).toEqual(
            ids
        );
        expect(request(handleFavorites, diagnostic).total_items).toBe(0);
        request(handleFavorites, minimal, {
            fav_action: 'unset',
            item_id: ids[2],
        });
        expect(request(handleFavorites, minimal).data.map((i) => i.id)).toEqual(
            [ids[0], ids[1], ids[3]]
        );
        resetMac(diagnostic);
        expect(request(handleFavorites, minimal).total_items).toBe(3);
        resetMac(minimal);
        expect(request(handleFavorites, minimal).total_items).toBe(0);
    });

    it('preserves the separate lazy, embedded, scalar and regular series shapes', () => {
        const data = generatePortalData({
            ...getScenario(minimal),
            itemsPerCategory: 4,
            isSeriesFraction: 0.25,
            embeddedSeriesFraction: 0.25,
        });
        const [lazy, embedded, movie] = data.vod.get('2001') ?? [];
        expect(lazy).toMatchObject({ is_series: '1', has_files: 0 });
        expect(lazy.series).toBeUndefined();
        expect(embedded).toMatchObject({
            is_series: 0,
            series: ['1', '2', '3'],
        });
        expect(movie.series).toBeUndefined();
        expect(movie.has_files).toBe(1);
        const scalar = getPortalData('00:1a:79:00:00:0d').vod.get('2001')?.[0];
        expect(scalar).toMatchObject({ series: 1, has_files: 0 });
        const show = [...data.series.values()][0][0];
        expect(data.seasons.get(show.id)).toMatchObject([
            { id: show.id + '-s1', series: ['1', '2', '3'] },
        ]);
    });
});
