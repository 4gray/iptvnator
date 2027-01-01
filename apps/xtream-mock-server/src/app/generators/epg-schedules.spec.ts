import {
    MARKETING_LIVE_CHANNELS,
    generateSyntheticEpg,
    marketingSlug,
} from '@iptvnator/shared/marketing-fixtures';
import { renderDemoXmltv } from '../demo-xmltv';
import { generateEpgListings } from './live.generator';
import { buildMarketingPortalFixture } from './marketing.generator';

jest.mock('@faker-js/faker', () => ({
    faker: {
        company: { catchPhrase: () => 'Fixture show' },
        lorem: { sentence: () => 'Fixture description' },
    },
}));

const NOW = new Date('2026-12-10T21:22:00Z');

describe('mock EPG schedules', () => {
    beforeEach(() => jest.useFakeTimers().setSystemTime(NOW));
    afterEach(() => jest.useRealTimers());

    it('generates stable, staggered full schedules independently of request order', () => {
        const first = generateEpgListings(10_000);
        const second = generateEpgListings(10_001);
        expect(generateEpgListings(10_000)).toEqual(first);
        expect(
            new Set(
                first.map(
                    (p) => Number(p.stop_timestamp) - Number(p.start_timestamp)
                )
            ).size
        ).toBeGreaterThan(5);
        expect(first.map((p) => p.start_timestamp)).not.toEqual(
            second.map((p) => p.start_timestamp)
        );
        first.forEach((p, index) => {
            expect(p.start).toBe(
                new Date(Number(p.start_timestamp) * 1000)
                    .toISOString()
                    .replace('T', ' ')
                    .replace('.000Z', '')
            );
            if (index)
                expect(p.start_timestamp).toBe(first[index - 1].stop_timestamp);
        });
    });

    it('uses the same whole programmes in marketing Xtream and XMLTV', () => {
        const fixture = buildMarketingPortalFixture();
        const xml = renderDemoXmltv('http://localhost:3211', NOW);
        // Index once. Each channel contributes nine days of whole programmes.
        const xmlProgrammes = new Set(
            xml.match(/<programme [^>]+>\n {4}<title>[^<]+<\/title>/g) ?? []
        );
        const now = NOW.getTime() / 1000;
        for (const [index, channel] of MARKETING_LIVE_CHANNELS.entries()) {
            const expected = generateSyntheticEpg(
                channel.name,
                now - 2 * 86_400,
                now + 7 * 86_400,
                channel.epgProgrammes
            );
            const stream = fixture.liveStreams[index];
            const listings =
                fixture.epgListingsByStreamId.get(stream.stream_id) ?? [];
            expect(
                listings.map((p) => ({
                    id: p.id,
                    title: Buffer.from(p.title, 'base64').toString(),
                    start: Number(p.start_timestamp),
                    stop: Number(p.stop_timestamp),
                }))
            ).toEqual(
                expected.map((p) => ({
                    id: p.id,
                    title: p.title,
                    start: p.start,
                    stop: p.stop,
                }))
            );
            for (const p of expected) {
                expect(
                    xmlProgrammes.has(
                        `<programme start="${xmltvDate(p.start)}" stop="${xmltvDate(p.stop)}" channel="${marketingSlug(channel.name)}.fictional">\n    <title>${p.title}</title>`
                    )
                ).toBe(true);
            }
        }
        expect((xml.match(/<programme /g) ?? []).length).toBe(
            [...fixture.epgListingsByStreamId.values()].flat().length
        );
    });
});

function xmltvDate(seconds: number): string {
    return (
        new Date(seconds * 1000)
            .toISOString()
            .replace(/[-:TZ]/g, '')
            .replace('.000', '') + ' +0000'
    );
}
