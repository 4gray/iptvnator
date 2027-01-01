import {
    indexAiringRows,
    indexAiringStreams,
    matchAiringRows,
    normalizeAiringsRequest,
    toAirings,
    type EpgAiringRow,
} from './epg-airings';

const HOUR = 60 * 60 * 1000;
const NOW = Date.parse('2026-12-07T18:00:00Z');

function row(
    title: string,
    startHours: number,
    channel = 'kino.one',
    lengthHours = 2
): EpgAiringRow {
    return {
        channel_id: channel,
        start: new Date(NOW + startHours * HOUR).toISOString(),
        stop: new Date(NOW + (startHours + lengthHours) * HOUR).toISOString(),
        title,
        channel_name: 'Kino One',
        channel_icon: null,
    };
}

const request = (titles: string[], key = 'movie:1') =>
    normalizeAiringsRequest({
        queries: [{ key, titles }],
        fromMs: NOW,
        toMs: NOW + 48 * HOUR,
    })!;

describe('Explore airings matcher', () => {
    it('matches programme titles through the shared title normalisation', () => {
        const index = indexAiringRows([
            row('Northern Static (2024)', 3),
            row('NORTHERN STATIC', 30, 'drama.hd'),
            row('Northern Statics', 5),
        ]);
        const matched = matchAiringRows(index, request(['Northern Static']));
        expect(matched['movie:1'].map((item) => item.channel_id)).toEqual([
            'kino.one',
            'drama.hd',
        ]);
    });

    it('keeps what is on air now, drops what ended or starts after the window', () => {
        const index = indexAiringRows([
            row('Glass Harbour', -1),
            row('Glass Harbour', -5),
            row('Glass Harbour', 50),
        ]);
        const matched = matchAiringRows(index, request(['Glass Harbour']));
        expect(matched['movie:1']).toHaveLength(1);
        expect(Date.parse(matched['movie:1'][0].start)).toBe(NOW - HOUR);
    });

    it('tries every alias and collapses repeats of one slot', () => {
        const index = indexAiringRows([
            row('Paper Lanterns', 2),
            row('Бумажные фонари', 2),
            row('Бумажные фонари', 6, 'cinema.ru'),
        ]);
        const matched = matchAiringRows(
            index,
            request(['Бумажные фонари', 'Paper Lanterns'])
        );
        expect(matched['movie:1']).toHaveLength(2);
    });

    it('takes a one-word title only when the listing names its year', () => {
        const index = indexAiringRows([
            row('Detour', 2),
            { ...row('Detour', 4, 'film.hd'), description: 'Thriller, 2031.' },
            { ...row('Detour', 6, 'kino.two'), category: 'Film 2031' },
            row('Detour Nights', 8),
        ]);
        const ask = (year?: number) =>
            matchAiringRows(
                index,
                normalizeAiringsRequest({
                    queries: [{ key: 'movie:1', titles: ['Detour'], year }],
                    fromMs: NOW,
                    toMs: NOW + 48 * HOUR,
                })!
            )['movie:1'];
        expect(ask()).toBeUndefined();
        expect(ask(2029)).toBeUndefined();
        expect(ask(2031)?.map((item) => item.channel_id)).toEqual([
            'film.hd',
            'kino.two',
        ]);
        // Several words are specific enough on their own.
        expect(
            matchAiringRows(index, request(['Detour Nights']))['movie:1']
        ).toHaveLength(1);
    });

    it('ignores keys too short to trust and malformed requests', () => {
        const index = indexAiringRows([row('Up', 1)]);
        expect(matchAiringRows(index, request(['Up']))).toEqual({});
        expect(
            normalizeAiringsRequest({ queries: [], fromMs: 1, toMs: 2 })
        ).toBe(null);
        expect(
            normalizeAiringsRequest({
                queries: [{ key: 'a', titles: ['x'] }],
                fromMs: 5,
                toMs: 1,
            })
        ).toBe(null);
    });

    it('attaches the first visible Xtream stream for the channel', () => {
        const index = indexAiringRows([row('Signal Fire', 1, 'Kino.One')]);
        const streams = indexAiringStreams([
            {
                epg_channel_id: 'kino.one',
                xtream_id: 77,
                title: 'Kino One HD',
                logo: '',
                playlist_id: 'p1',
            },
            {
                epg_channel_id: 'KINO.ONE',
                xtream_id: 78,
                title: 'Kino One SD',
                logo: null,
                playlist_id: 'p2',
            },
        ]);
        const [airing] = toAirings(
            matchAiringRows(index, request(['Signal Fire'])),
            streams
        )['movie:1'];
        expect(airing.stream).toEqual({
            playlistId: 'p1',
            xtreamId: 77,
            title: 'Kino One HD',
            logo: null,
        });
        expect(airing.channelName).toBe('Kino One');
    });
});
