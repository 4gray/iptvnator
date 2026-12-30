import type { Request, Response } from 'express';
import { EDGE_CHANNELS } from '@iptvnator/shared/marketing-fixtures';
import { getPortalData } from './data-store';
import { handleGetShortEpg } from './handlers/get-short-epg.handler';
import { resolveMarketingPosterUrls } from './marketing-poster-url';

jest.mock('@faker-js/faker', () => ({ faker: {} }));

const MAC = '00:1A:79:00:00:17';

describe('Stalker diagnostics', () => {
    it('uses the same ordered channels, guide IDs and local artwork as the playlist', () => {
        const data = getPortalData(MAC);
        const channels = [...data.channels.values()].flat();
        expect(data.itvCategories).toHaveLength(4);
        expect(channels.map((channel) => channel.name)).toEqual(
            EDGE_CHANNELS.map((channel) => channel.name)
        );
        const origin = 'http://127.0.0.1:3210';
        for (const [index, channel] of channels.entries()) {
            const entry = EDGE_CHANNELS[index];
            expect(channel).toMatchObject({
                id: String(entry.id),
                xmltv_id: entry.epgId,
                use_http_tmp_link: '1',
                category_id: entry.group.id,
            });
            expect(channel.cmd).toContain(`/channel/${entry.id}/`);
            expect(resolveMarketingPosterUrls(channel.logo, origin)).toBe(
                entry.logoPath ? origin + entry.logoPath : ''
            );
        }
        expect(data.epg.get('53009')?.[0]).toMatchObject({
            descr: '',
            category: '',
        });
        expect(data.epg.get('53011')?.[0].start_timestamp).toBeGreaterThan(
            Date.now() / 1000
        );
    });

    it('does not refill an intentionally empty guide through the short EPG handler', () => {
        const json = jest.fn();
        handleGetShortEpg(
            {
                query: { ch_id: '53010' },
                headers: { cookie: `mac=${MAC}` },
            } as unknown as Request,
            { json } as unknown as Response
        );
        expect(json).toHaveBeenCalledWith({ js: { data: [] } });
    });

    it('leaves a playable VOD command when metadata and artwork are blank', () => {
        const movies = [...getPortalData(MAC).vod.values()].flat();
        expect(movies).toHaveLength(1);
        expect(movies[0]).toMatchObject({
            id: '63000',
            has_files: 1,
            is_series: 0,
            cover: '',
            screenshot_uri: '',
            description: '',
            year: '',
            actors: '',
            director: '',
        });
        expect(movies[0].cmd).toContain('/vod/63000/');
    });
});
