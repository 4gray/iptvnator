import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import {
    parseXmltvDate,
    StreamingEpgParser,
    type ParsedChannel,
    type ParsedProgram,
} from './epg-streaming-parser';

describe('parseXmltvDate', () => {
    it('normalizes XMLTV timestamps with timezone offsets', () => {
        expect(parseXmltvDate('20260415053700 +0000')).toBe(
            '2026-04-15T05:37:00.000Z'
        );
    });

    it('converts positive offsets to UTC', () => {
        expect(parseXmltvDate('20260415053700 +0200')).toBe(
            '2026-04-15T03:37:00.000Z'
        );
    });

    it('converts negative offsets to UTC', () => {
        expect(parseXmltvDate('20260415053700 -0530')).toBe(
            '2026-04-15T11:07:00.000Z'
        );
    });

    it('keeps the minutes component of zero-hour offsets', () => {
        expect(parseXmltvDate('20260415053700 +0030')).toBe(
            '2026-04-15T05:07:00.000Z'
        );
        expect(parseXmltvDate('20260415053700 -0030')).toBe(
            '2026-04-15T06:07:00.000Z'
        );
    });

    it('handles half-hour and 45-minute offsets', () => {
        expect(parseXmltvDate('20260415053700 +0545')).toBe(
            '2026-04-14T23:52:00.000Z'
        );
    });

    it('treats offset-less timestamps as UTC', () => {
        expect(parseXmltvDate('20260415053700')).toBe(
            '2026-04-15T05:37:00.000Z'
        );
    });

    it.each([
        ['2026-04-15T05:37:00', '2026-04-15T05:37:00.000Z'],
        ['2026-04-15 05:37:00.125', '2026-04-15T05:37:00.125Z'],
        ['2026-04-15T05:37', '2026-04-15T05:37:00.000Z'],
        ['2026-04-15T05:37:00+02:00', '2026-04-15T03:37:00.000Z'],
        ['2026-04-15 05:37:00 +02:00', '2026-04-15T03:37:00.000Z'],
        ['2026-04-15   05:37:00 +02:00', '2026-04-15T03:37:00.000Z'],
        ['2026-04-15', '2026-04-15T00:00:00.000Z'],
        ['2026-04-15T05:37:00+0100', '2026-04-15T04:37:00.000Z'],
        ['2026-04-15T05:37:00z', '2026-04-15T05:37:00.000Z'],
        ['2026-04-15t05:37:00z', '2026-04-15T05:37:00.000Z'],
        ['202604150537 +0000', '2026-04-15T05:37:00.000Z'],
        ['20260415053700 UTC', '2026-04-15T05:37:00.000Z'],
        ['202604150537 BST', '2026-04-15T04:37:00.000Z'],
        ['2026-04-15T05:37 GMT', '2026-04-15T05:37:00.000Z'],
        ['2026-04-15\t05:37:00.0019Z', '2026-04-15T05:37:00.001Z'],
        ['2026-04-15T05:37:00.0019+0100', '2026-04-15T04:37:00.001Z'],
        ['2026-02-31T05:37:00Z', ''],
        ['20260415053700 +9960', ''],
        ['2026-04-15T05:37:00 GMT+0100', '2026-04-15T04:37:00.000Z'],
        ['2026-04-15 05:37:00 +02', '2026-04-15T03:37:00.000Z'],
        ['2026-04-15 05:37:00 EST', '2026-04-15T10:37:00.000Z'],
        ['202604150537 pdt', '2026-04-15T12:37:00.000Z'],
        ['2026-04-15 05:37:00 UNKNOWN', ''],
    ])(
        'keeps ISO timestamps consistent with SQLite for %s',
        (input, expected) => {
            expect(parseXmltvDate(input)).toBe(expected);
        }
    );
});

describe('StreamingEpgParser', () => {
    it('releases large XML chunks while their timestamp keys are still cached', () => {
        // Measure live objects in a fresh isolate, independent of Jest's heap.
        const script = `
            const { StreamingEpgParser } = require(${JSON.stringify(resolve(__dirname, 'epg-streaming-parser.ts'))});
            const assert = require('node:assert/strict');
            let seen = 0;
            const parser = new StreamingEpgParser(
                () => {}, rows => { seen += rows.length; }, () => {}, 100, 100
            );
            parser.write('<tv>');
            global.gc();
            const start = process.memoryUsage().heapUsed;
            for (let i = 0; i < 1000; i++) {
                const stamp = new Date(Date.UTC(2099, 0, 1, 0, i)).toISOString();
                parser.write('<programme channel="t" start="' + stamp + '"><title>' +
                    'x'.repeat(32768) + '</title></programme>');
            }
            global.gc();
            const retained = process.memoryUsage().heapUsed - start;
            parser.write('</tv>');
            parser.finish();
            assert.equal(seen, 1000);
            process.stdout.write(String(retained));
        `;
        const retained = execFileSync(
            process.execPath,
            ['--expose-gc', '--import', 'tsx', '--eval', script],
            {
                encoding: 'utf8',
                env: {
                    ...process.env,
                    IPTVNATOR_DISABLE_EPG_FAST_IMPORT: '0',
                    TSX_TSCONFIG_PATH: resolve('tsconfig.base.json'),
                },
            }
        );
        // The input exceeds 31 MiB. Allow ample room for keys and parser state.
        expect(Number(retained)).toBeLessThan(8 * 1024 * 1024);
    });

    it('flushes pending channels before the first programme batch', () => {
        const callbackOrder: string[] = [];
        const channelIdsByBatch: string[][] = [];
        const programmeChannelsByBatch: string[][] = [];

        const parser = new StreamingEpgParser(
            (channels: ParsedChannel[]) => {
                callbackOrder.push('channels');
                channelIdsByBatch.push(channels.map((channel) => channel.id));
            },
            (programs: ParsedProgram[]) => {
                callbackOrder.push('programs');
                programmeChannelsByBatch.push(
                    programs.map((program) => program.channel)
                );
            },
            () => undefined
        );

        const xml = [
            '<?xml version="1.0" encoding="UTF-8"?>',
            '<tv>',
            ...Array.from({ length: 101 }, (_, index) => {
                const id = `channel-${index + 1}`;
                return `<channel id="${id}"><display-name>${id}</display-name></channel>`;
            }),
            '<programme start="20260415053700 +0000" stop="20260415062100 +0000" channel="channel-101"><title>Late channel</title></programme>',
            '</tv>',
        ].join('');

        parser.write(xml);
        parser.finish();

        expect(callbackOrder).toEqual(['channels', 'channels', 'programs']);
        expect(channelIdsByBatch).toEqual([
            Array.from({ length: 100 }, (_, index) => `channel-${index + 1}`),
            ['channel-101'],
        ]);
        expect(programmeChannelsByBatch).toEqual([['channel-101']]);
    });
});
