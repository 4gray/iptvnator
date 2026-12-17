jest.mock('electron', () => ({ app: { getPath: () => '/tmp' } }));

import type { OnlineSubtitleResult } from '@iptvnator/shared/interfaces';
import {
    OnlineSubtitlesService,
    decodeSubtitle,
    fetchLimitedBody,
    normalizeLanguage,
    normalizeQuery,
    rankResults,
    subtitleFileStem,
} from './online-subtitles.service';

function result(
    overrides: Partial<OnlineSubtitleResult>
): OnlineSubtitleResult {
    return {
        id: '1',
        movieName: 'Big Buck Bunny',
        movieYear: 2008,
        kind: 'movie',
        releaseName: 'Big.Buck.Bunny.2008.1080p',
        language: 'eng',
        fps: 24,
        downloads: 10,
        format: 'srt',
        hearingImpaired: false,
        ...overrides,
    };
}

describe('online subtitles service helpers', () => {
    it('normalizes queries to lowercase words', () => {
        expect(normalizeQuery('  Big*Buck: Bunny! ')).toBe('big buck bunny');
        expect(normalizeQuery(42)).toBe('');
    });

    it('accepts only three-letter language codes', () => {
        expect(normalizeLanguage('TUR')).toBe('tur');
        expect(normalizeLanguage('en')).toBe('eng');
        expect(normalizeLanguage('../x')).toBe('eng');
    });

    it('ranks year, then frame rate, then downloads', () => {
        const ranked = rankResults(
            [
                result({ id: 'other-year', movieYear: 1999, downloads: 900 }),
                result({ id: 'wrong-fps', fps: 23.976, downloads: 500 }),
                result({ id: 'match', fps: 24, downloads: 5 }),
            ],
            { year: 2008, fps: 24 }
        );
        expect(ranked.map((r) => r.id)).toEqual([
            'match',
            'wrong-fps',
            'other-year',
        ]);
    });

    it('puts the searched title ahead of loose word matches', () => {
        const ranked = rankResults(
            [
                result({
                    id: 'loose',
                    movieName: 'Big Day Out',
                    downloads: 900,
                }),
                result({
                    id: 'other',
                    movieName: 'Bunny Big Buck Show',
                    downloads: 50,
                }),
                result({
                    id: 'exact',
                    movieName: 'Big Buck Bunny',
                    downloads: 1,
                }),
            ],
            { query: 'Big Buck Bunny', year: null, fps: null }
        );
        expect(ranked.map((r) => r.id)).toEqual(['exact', 'other', 'loose']);
    });

    it('decodes legacy code pages to text', () => {
        // "ğ" in windows-1254
        expect(decodeSubtitle(Buffer.from([0xf0]), 'CP1254')).toBe('ğ');
        expect(decodeSubtitle(Buffer.from('﻿hi', 'utf8'), 'UTF-8')).toBe('hi');
        expect(decodeSubtitle(Buffer.from('hi'), 'no-such-encoding')).toBe(
            'hi'
        );
    });

    it('builds a safe file name stem', () => {
        expect(subtitleFileStem('Big.Buck.Bunny.srt', '7')).toBe(
            'Big.Buck.Bunny-7'
        );
        expect(subtitleFileStem('../evil/name', '7')).toBe('evil_name-7');
        expect(subtitleFileStem('', '7')).toBe('7');
    });
});

describe('OnlineSubtitlesService', () => {
    const fetchMock = jest.fn();

    beforeEach(() => {
        fetchMock.mockReset();
        global.fetch = fetchMock as unknown as typeof fetch;
    });

    it('drops hits whose download link is not on the OpenSubtitles host', async () => {
        fetchMock.mockResolvedValue({
            ok: true,
            json: async () => [
                {
                    IDSubtitleFile: '11',
                    SubDownloadLink: 'https://dl.opensubtitles.org/x/11.gz',
                    MovieName: 'Big Buck Bunny',
                    MovieYear: '2008',
                    SubDownloadsCnt: '3',
                },
                {
                    IDSubtitleFile: '12',
                    SubDownloadLink: 'https://example.invalid/12.gz',
                },
            ],
        });
        const service = new OnlineSubtitlesService();
        const results = await service.search({
            query: 'Big Buck Bunny',
            language: 'eng',
        });
        expect(fetchMock.mock.calls[0][0]).toBe(
            'https://rest.opensubtitles.org/search/query-big%20buck%20bunny/sublanguageid-eng'
        );
        expect(results.map((r) => r.id)).toEqual(['11']);
    });

    it('refuses to download an id it never returned', async () => {
        await expect(
            new OnlineSubtitlesService().download('999')
        ).rejects.toThrow('Unknown subtitle');
        expect(fetchMock).not.toHaveBeenCalled();
    });
});

describe('fetchLimitedBody', () => {
    const URL = 'https://dl.opensubtitles.org/x/11.gz';
    const fetchMock = jest.fn();

    beforeEach(() => {
        fetchMock.mockReset();
        global.fetch = fetchMock as unknown as typeof fetch;
    });

    function respondWith(body: ReadableStream<Uint8Array>): void {
        fetchMock.mockResolvedValue(new Response(body));
    }

    it('returns the whole body when it fits', async () => {
        respondWith(new Response('hello').body as ReadableStream<Uint8Array>);
        await expect(fetchLimitedBody(URL, 10)).resolves.toEqual(
            Buffer.from('hello')
        );
    });

    it('stops reading as soon as the body passes the limit', async () => {
        let pulls = 0;
        respondWith(
            new ReadableStream<Uint8Array>({
                pull(controller) {
                    pulls += 1;
                    controller.enqueue(new Uint8Array(4));
                },
            })
        );
        await expect(fetchLimitedBody(URL, 10)).rejects.toThrow('too large');
        expect(pulls).toBeLessThan(10);
    });

    it('times out a body that stalls after the headers', async () => {
        respondWith(
            new ReadableStream<Uint8Array>({
                start(controller) {
                    // One chunk, then nothing: the stream never closes.
                    controller.enqueue(new Uint8Array(1));
                },
            })
        );
        await expect(fetchLimitedBody(URL, 10, 50)).rejects.toThrow(
            'timed out'
        );
    });
});
