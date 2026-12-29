import { catalogueQuery } from './catalogue-query';

describe('catalogue query control characters', () => {
    it.each([...Array.from({ length: 32 }, (_, code) => code), 127])(
        'rejects control code %i in text, category and decoded exact IDs',
        (code) => {
            const control = String.fromCharCode(code);
            expect(() => catalogueQuery({ q: 'a' + control })).toThrow(
                'Invalid catalogue query.'
            );
            expect(() => catalogueQuery({ category: control })).toThrow(
                'Invalid catalogue query.'
            );
            expect(() =>
                catalogueQuery({ ids: JSON.stringify(['a' + control]) })
            ).toThrow('Invalid catalogue query.');
        }
    );

    it.each([
        { cacheOnly: '1' },
        { cacheOnly: '1', ids: '["1"]', refresh: '1' },
        { cacheOnly: '1', ids: '["1"]', q: 'q' },
        { cacheOnly: '1', ids: '["1"]', category: '1' },
        { cacheOnly: '1', ids: '["1"]', page: '1' },
        { cacheOnly: '1', ids: '["1","2"]', limit: '1' },
        { cacheOnly: 'x', ids: '["1"]' },
    ])('rejects unbounded or contradictory warm lookup %o', (query) => {
        expect(() => catalogueQuery(query)).toThrow('Invalid catalogue query.');
    });

    it('retains regular and non-ASCII query strings and IDs', () => {
        const q = 'Café 🍿';
        const ids = ['1', 'é', '🍿'];
        expect(catalogueQuery({ q, ids: JSON.stringify(ids) })).toMatchObject({
            q,
            ids,
        });
    });
});
