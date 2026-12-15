import { buildM3uPayloadSearchSql } from './m3u-global-search';

describe('M3U document prefilter', () => {
    const patterns = (term: string, broad: boolean) =>
        buildM3uPayloadSearchSql(term, 'doc', broad);

    it('searches the whole document by default', () => {
        const { params, text } = patterns('news', true);
        expect(params).toContain('%news%');
        expect(params.some((pattern) => /"name"|"title"/.test(pattern))).toBe(
            false
        );
        expect(text.split('?').length - 1).toBe(params.length);
        expect(text).toContain("doc LIKE ? ESCAPE '\\'");
    });

    it('searches name and title fields only with the broad filter off', () => {
        const { params } = patterns('news', false);
        expect(params.length).toBeGreaterThan(0);
        expect(params).not.toContain('%news%');
        expect(params.every((pattern) => /"name"|"title"/.test(pattern))).toBe(
            true
        );
    });

    it('adds compound contains patterns (issue #1161)', () => {
        const { params, text } = patterns('A&E', false);
        expect(params).toEqual(
            expect.arrayContaining([
                expect.stringContaining('"name":"%a&e%"'),
                expect.stringContaining('"title":"%a&e%"'),
            ])
        );
        expect(text).toContain(' OR ');
    });

    it('keeps accented and plain variants', () => {
        const { params } = patterns('Café', false);
        expect(params).toEqual(
            expect.arrayContaining([
                expect.stringContaining('café'),
                expect.stringContaining('cafe'),
            ])
        );
    });

    it('ANDs the words of a term and accepts a term without words', () => {
        expect(patterns('aurora hd', true).text).toContain(') AND (');
        expect(patterns('%%', true)).toEqual({ text: '1', params: [] });
    });
});
