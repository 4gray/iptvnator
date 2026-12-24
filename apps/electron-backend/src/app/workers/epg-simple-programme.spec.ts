import { readSimpleProgrammes } from './epg-simple-programme';
import { parseXmltvDate, type ParsedProgram } from './epg-streaming-parser';

describe('readSimpleProgrammes', () => {
    const start = 'start="20300101120000 +0000"';
    const stop = 'stop="20300101130000 +0000"';
    const channel = 'channel="example"';
    const record = (attributes: string, fields = '') =>
        `<programme ${attributes}><title>Example</title>${fields}</programme>`;

    it('keeps absent fields distinct from empty elements and missing end times', () => {
        const xml =
            record(`${start} ${stop} ${channel}`) +
            record(`${channel} ${start}`, '<desc/><category />') +
            record(`${start} ${channel}`, '<desc>Text</desc><category/>');
        const rows: ParsedProgram[] = [];
        const end = readSimpleProgrammes(xml, 0, parseXmltvDate, (row) =>
            rows.push(row)
        );

        expect(end).toBe(xml.length);
        const empty = [{ lang: '', value: '' }];
        expect(
            rows.map(({ stop, desc, category }) => [stop, desc, category])
        ).toEqual([
            ['2030-01-01T13:00:00.000Z', [], []],
            ['', empty, empty],
            ['', [{ lang: '', value: 'Text' }], empty],
        ]);
    });

    it.each([
        record(`${channel} ${start} stop="20300230130000 +0000"`),
        record(`${channel} ${start} stop="bad"`),
        record(`${channel} ${start} ${channel}`),
        record(start),
        record(`${channel} ${start}`, '<category/ >'),
        record(`${channel} ${start}`, '<desc/><desc/>'),
    ])(
        'leaves invalid or unsupported records at the cursor for SAX (case %#)',
        (xml) => {
            const accept = jest.fn();
            expect(readSimpleProgrammes(xml, 0, parseXmltvDate, accept)).toBe(
                0
            );
            expect(accept).not.toHaveBeenCalled();
        }
    );
});
