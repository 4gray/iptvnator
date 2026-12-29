import {
    EDGE_CHANNELS,
    EDGE_GROUPS,
    edgeLogoResponse,
    edgeMediaExtension,
    edgeProgrammes,
} from './edge-fixtures';

describe('edge fixtures', () => {
    it('keeps stable group and playback order across provider adapters', () => {
        expect(EDGE_CHANNELS).toHaveLength(16);
        expect(
            new Set(EDGE_CHANNELS.map((channel) => channel.epgId)).size
        ).toBe(16);
        expect(EDGE_CHANNELS.map((channel) => channel.id)).toEqual(
            Array.from({ length: 16 }, (_, index) => 53_000 + index)
        );
        expect(EDGE_CHANNELS.map((channel) => channel.group.id)).toEqual(
            EDGE_GROUPS.flatMap((group) => Array(4).fill(group.id))
        );
        expect(
            EDGE_CHANNELS.slice(8).map((channel) =>
                edgeMediaExtension(channel.id)
            )
        ).toEqual(['mpd', 'mkv', 'm3u8', 'ts', 'm3u8', 'm3u8', 'm3u8', 'm3u8']);
    });

    it('separates missing URLs, HTTP failures, decoding failures and unusual aspect ratios', () => {
        const logos = EDGE_CHANNELS.map(({ id }) =>
            edgeLogoResponse(`${id}.svg`)
        );
        expect(EDGE_CHANNELS[1]).toMatchObject({
            logoPath: '',
            guideLogoPath: '',
        });
        expect(logos[2].status).toBe(404);
        expect(logos[3]).toMatchObject({ status: 200, type: 'image/svg+xml' });
        expect(logos[3].body).not.toContain('</svg>');
        expect(logos[4].body).toContain('width="480" height="80"');
        expect(logos[5].body).toContain('width="80" height="480"');
        expect(logos[6].body).toContain('fill="white"');
        expect(logos[7].body).toContain('fill="black"');
        for (const index of [6, 7])
            expect(logos[index].body).not.toContain('<rect');
        expect(EDGE_CHANNELS[9].logoPath).toBe('');
        expect(EDGE_CHANNELS[9].guideLogoPath).toContain('/53009.svg');
        expect(logos[9].status).toBe(200);
        expect(edgeLogoResponse('unknown.svg').status).toBe(404);
    });

    it('covers the current time on all but the empty and future-only schedules', () => {
        const now = 1_800_000_000;
        const schedules = EDGE_CHANNELS.map((channel) =>
            edgeProgrammes(channel, now)
        );
        expect(
            schedules.map(
                (entries) =>
                    entries.filter(
                        (entry) => entry.start <= now && entry.stop > now
                    ).length
            )
        ).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 1, 1, 1, 1]);
        expect(schedules[8][0].title.length).toBeGreaterThan(100);
        expect(schedules[9][0]).toMatchObject({
            description: '',
            category: '',
        });
        expect(schedules[10]).toEqual([]);
        expect(schedules[11][0].start).toBeGreaterThan(now);
        expect(edgeProgrammes(EDGE_CHANNELS[8], now)).toEqual(schedules[8]);
    });
});
