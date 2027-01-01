import { providerQueryParams, providerQueryValue } from './provider-query';

describe('providerQueryValue', () => {
    it('returns the trimmed string value', () => {
        expect(providerQueryValue({ action: '  get_live  ' }, 'action')).toBe(
            'get_live'
        );
    });

    it('uses the first element of a repeated key', () => {
        expect(
            providerQueryValue({ action: [' first ', 'second'] }, 'action')
        ).toBe('first');
        expect(providerQueryValue({ action: ['', 'second'] }, 'action')).toBe(
            undefined
        );
    });

    it.each([
        ['missing', {}],
        ['empty', { action: '' }],
        ['whitespace', { action: '   ' }],
        ['a number', { action: 7 }],
        ['an object', { action: { nested: 'value' } }],
        ['an empty array', { action: [] }],
        ['an array of non-strings', { action: [{ nested: 'value' }] }],
    ])('returns undefined for a %s value', (_label, query) => {
        expect(providerQueryValue(query, 'action')).toBeUndefined();
    });
});

describe('providerQueryParams', () => {
    it('keeps non-excluded, non-empty values in query order', () => {
        const params = providerQueryParams(
            {
                targetId: 'target-1',
                username: ' demo ',
                empty: '',
                blank: '  ',
                action: ['get_vod_streams', 'ignored'],
                category_id: ['', '7'],
                page: 2,
                password: 'secret',
            },
            ['targetId']
        );

        expect(params).toEqual({
            username: 'demo',
            action: 'get_vod_streams',
            password: 'secret',
        });
        expect(Object.keys(params)).toEqual(['username', 'action', 'password']);
    });

    it('drops every excluded key', () => {
        expect(
            providerQueryParams(
                { targetId: 'target-1', userAgent: 'UA', action: 'a' },
                ['targetId', 'userAgent']
            )
        ).toEqual({ action: 'a' });
    });

    it('reads null-prototype query objects', () => {
        const query = Object.assign(Object.create(null) as object, {
            action: 'get_series',
        });

        expect(providerQueryParams(query, [])).toEqual({
            action: 'get_series',
        });
    });
});
