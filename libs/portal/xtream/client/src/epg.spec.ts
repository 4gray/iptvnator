import { XtreamClient } from './index';
import { loadEpgNormalizer } from './epg';

describe('Xtream EPG', () => {
    it('uses the same listing rules for TV and the lazy Angular adapter', async () => {
        const response = {
            epg_listings: {
                second: { id: '2', start_timestamp: '120', stop_timestamp: '180' },
                first: { id: '1', start_timestamp: '60', stop_timestamp: '120' },
            },
        };
        const signal = new AbortController().signal;
        const client = new XtreamClient(
            { url: 'https://provider.example.test' },
            async () => response
        );
        const listings = await client.epg('42', signal);
        expect(listings.map((item) => item.id)).toEqual(['1', '2']);
        const normalizer = await loadEpgNormalizer(signal);
        expect(normalizer.normalizeShortEpgItems(response)).toEqual(listings);
    });

    it('normalizes full listings in the server timezone and rejects a malformed schedule', async () => {
        const normalizer = await loadEpgNormalizer();
        const listing = {
            channel_id: '42',
            title: btoa('Synthetic listing'),
            start: '2026-01-01 09:00:00',
            end: '2026-01-01 09:30:00',
        };
        expect(
            normalizer.normalizeFullEpgItems(
                { epg_listings: [listing] },
                'Europe/Berlin'
            )
        ).toMatchObject([
            {
                epg_id: '42',
                title: 'Synthetic listing',
                start: '2026-01-01T08:00:00.000Z',
                stop: '2026-01-01T08:30:00.000Z',
            },
        ]);
        expect(normalizer.normalizeFullEpgItems({ epg_listings: null })).toEqual(
            []
        );
        expect(() =>
            normalizer.normalizeFullEpgItems({
                epg_listings: [{ start: 'invalid' }],
            })
        ).toThrow('Invalid full EPG listing');
    });

    it('honors cancellation while loading the normalizer', async () => {
        const request = new AbortController();
        const pending = loadEpgNormalizer(request.signal);
        request.abort();
        await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    });
});
