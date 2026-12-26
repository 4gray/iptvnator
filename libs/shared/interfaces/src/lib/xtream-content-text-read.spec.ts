import {
    XTREAM_CONTENT_TEXT_READ,
    readXtreamContent,
    rowsOfXtreamContentTextRead,
    type XtreamContentRead,
    type XtreamContentReadBridge,
    type XtreamContentTextRead,
} from './xtream-content-text-read';

interface Row {
    id: number;
    title: string;
    poster_url: string | null;
    rating: string | null;
}

const rows: Row[] = [
    {
        id: 1,
        title: 'Aurora "Rising" \\ 北極光 🎬',
        poster_url: 'https://images.example.test/aurora.png',
        rating: '7.5',
    },
    { id: 2, title: 'Borealis', poster_url: null, rating: null },
];

function asText(list: unknown = rows, count = rows.length) {
    return { rowsText: JSON.stringify(list), count } as XtreamContentTextRead;
}

function bridge(
    answers: unknown[],
    xtreamContentTextReadEnabled?: boolean
): XtreamContentReadBridge<Row> & { dbGetContent: ReturnType<typeof vi.fn> } {
    const dbGetContent = vi.fn();
    for (const answer of answers) dbGetContent.mockResolvedValueOnce(answer);
    return { xtreamContentTextReadEnabled, dbGetContent };
}

describe('Xtream list read as text', () => {
    it('gives the rows the database read, field for field', () => {
        expect(rowsOfXtreamContentTextRead<Row>(asText())).toEqual(rows);
    });

    it('keeps an answer that already is a list of rows', () => {
        expect(rowsOfXtreamContentTextRead<Row>(rows)).toBe(rows);
    });

    it.each([
        ['no answer', undefined],
        ['null', null],
        ['an object without the text', { count: 2 }],
        ['text that is not JSON', { rowsText: '[{"id":1},', count: 2 }],
        ['text that is not a list', { rowsText: '{"id":1}', count: 1 }],
        ['fewer rows than counted', asText(rows.slice(0, 1), 2)],
        ['more rows than counted', asText(rows, 1)],
        ['no count', { rowsText: JSON.stringify(rows) }],
    ])('refuses %s', (_name, answer) => {
        expect(rowsOfXtreamContentTextRead<Row>(answer)).toBeNull();
    });

    it('accepts an empty list', () => {
        expect(rowsOfXtreamContentTextRead<Row>(asText([], 0))).toEqual([]);
    });

    it.each([undefined, false])(
        'reads the rows as objects while the bridge does not offer text (%s)',
        async (enabled) => {
            const api = bridge([rows], enabled);

            await expect(readXtreamContent(api, 'list', 'movie')).resolves.toBe(
                rows
            );
            expect(api.dbGetContent.mock.calls).toEqual([['list', 'movie']]);
        }
    );

    it('asks for text once and parses it', async () => {
        const api = bridge([asText()], true);

        await expect(readXtreamContent(api, 'list', 'series')).resolves.toEqual(
            rows
        );
        expect(api.dbGetContent.mock.calls).toEqual([
            ['list', 'series', XTREAM_CONTENT_TEXT_READ],
        ]);
    });

    it('takes the rows of a handler that ignored the request for text', async () => {
        const api = bridge([rows], true);

        await expect(readXtreamContent(api, 'list', 'live')).resolves.toBe(
            rows
        );
        expect(api.dbGetContent).toHaveBeenCalledTimes(1);
    });

    it('reads the rows as objects when the text does not fit its count', async () => {
        const api = bridge([asText(rows, 3), rows], true);

        await expect(readXtreamContent(api, 'list', 'movie')).resolves.toBe(
            rows
        );
        expect(api.dbGetContent.mock.calls).toEqual([
            ['list', 'movie', XTREAM_CONTENT_TEXT_READ],
            ['list', 'movie'],
        ]);
    });

    it('types a read that asks for text as text or rows, a plain one as rows', async () => {
        const read: XtreamContentRead<Row> = bridge([
            asText(),
            rows,
        ]).dbGetContent;

        const answer = await read('list', 'movie', XTREAM_CONTENT_TEXT_READ);
        // @ts-expect-error The answer to a text read is not a list of rows yet.
        const unparsed: Row[] = answer;
        const list: Row[] = await read('list', 'movie');

        expect(unparsed).toEqual(asText());
        expect(list).toBe(rows);
    });

    it('passes a failed read on', async () => {
        const api = bridge([], true);
        api.dbGetContent.mockRejectedValueOnce(new Error('database closed'));

        await expect(readXtreamContent(api, 'list', 'movie')).rejects.toThrow(
            'database closed'
        );
        expect(api.dbGetContent).toHaveBeenCalledTimes(1);
    });
});
