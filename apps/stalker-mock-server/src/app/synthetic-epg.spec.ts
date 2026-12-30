import {
    generateSyntheticEpg,
    MARKETING_LIVE_CHANNELS,
    MARKETING_MOVIES,
    MARKETING_SERIES,
} from '@iptvnator/shared/marketing-fixtures';
import { generateEpg } from './data-generator';
import { generateMarketingEpg } from './marketing-live.generator';

jest.mock('@faker-js/faker', () => ({ faker: {} }));

const NOW = new Date('2026-12-10T21:22:00Z');

describe('Stalker synthetic EPG', () => {
    beforeEach(() => jest.useFakeTimers().setSystemTime(NOW));
    afterEach(() => jest.useRealTimers());

    it('replaces uniform two-hour slots with stable, continuous varied programmes', () => {
        const programmes = generateEpg('Synthetic channel');
        expect(generateEpg('Synthetic channel')).toEqual(programmes);
        expect(
            new Set(programmes.map((p) => p.stop_timestamp - p.start_timestamp))
                .size
        ).toBeGreaterThan(5);
        programmes.forEach((p, index) => {
            expect(p.start).toBe(
                new Date(p.start_timestamp * 1000).toISOString()
            );
            expect(p.stop).toBe(
                new Date(p.stop_timestamp * 1000).toISOString()
            );
            if (index)
                expect(p.start_timestamp).toBe(
                    programmes[index - 1].stop_timestamp
                );
        });
    });

    it('shares all marketing programmes and timestamps with the provider-neutral fixture', () => {
        const now = NOW.getTime() / 1000;
        const descriptions = new Map(
            [...MARKETING_MOVIES, ...MARKETING_SERIES].map((item) => [
                item.name,
                item.description,
            ])
        );
        for (const channel of MARKETING_LIVE_CHANNELS) {
            const expected = generateSyntheticEpg(
                channel.name,
                now - 2 * 86_400,
                now + 7 * 86_400,
                channel.epgProgrammes
            );
            expect(
                generateMarketingEpg(channel.name, channel.epgProgrammes)
            ).toEqual(
                expected.map((p) => ({
                    id: p.id,
                    name: p.title,
                    start: new Date(p.start * 1000).toISOString(),
                    stop: new Date(p.stop * 1000).toISOString(),
                    start_timestamp: p.start,
                    stop_timestamp: p.stop,
                    descr:
                        descriptions.get(p.title) ??
                        `${p.title} on ${channel.name}, part of the fictional IPTVnator demo schedule.`,
                    category: p.category,
                }))
            );
        }
    });
});
