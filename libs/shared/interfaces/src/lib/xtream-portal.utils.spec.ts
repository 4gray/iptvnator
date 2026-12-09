import {
    buildXtreamLiveUrls,
    extractXtreamCredentialsFromUrl,
    normalizeXtreamServerUrl,
    resolveXtreamPortalExpiration,
    resolveXtreamPortalStatus,
} from './xtream-portal.utils';

describe('xtream portal utilities', () => {
    describe('normalizeXtreamServerUrl', () => {
        it.each([
            [' https://example.com/ ', 'https://example.com'],
            ['https://example.com/base/', 'https://example.com/base'],
            [
                'https://example.com/get.php?username=user&password=pass&type=m3u_plus',
                'https://example.com',
            ],
            [
                'https://example.com/base/player_api.php?username=user&password=pass',
                'https://example.com/base',
            ],
        ])('normalizes %s to %s', (input, expected) => {
            expect(normalizeXtreamServerUrl(input)).toBe(expected);
        });

        it('rejects non-http portal URLs', () => {
            expect(() =>
                normalizeXtreamServerUrl('file://example.com/portal')
            ).toThrow('Only http and https Xtream URLs are supported');
        });
    });

    describe('extractXtreamCredentialsFromUrl', () => {
        it('extracts and trims credentials from a full Xtream playlist URL', () => {
            expect(
                extractXtreamCredentialsFromUrl(
                    'https://example.com/get.php?username=%20user%20&password=%20pass%20&type=m3u_plus'
                )
            ).toEqual({
                username: 'user',
                password: 'pass',
            });
        });

        it('returns null when the URL has no usable credentials', () => {
            expect(
                extractXtreamCredentialsFromUrl('https://example.com/get.php')
            ).toBeNull();
        });
    });

    describe('resolveXtreamPortalStatus', () => {
        const now = new Date('2026-06-14T00:00:00.000Z');

        it('accepts active status case-insensitively and treats exp_date 0 as unlimited', () => {
            expect(
                resolveXtreamPortalStatus(
                    {
                        user_info: {
                            auth: 1,
                            status: 'active',
                            exp_date: '0',
                        },
                    },
                    now
                )
            ).toBe('active');
        });

        it('uses auth=1 as active when status is missing', () => {
            expect(
                resolveXtreamPortalStatus(
                    {
                        user_info: {
                            auth: '1',
                            exp_date: String(now.getTime() / 1000 + 3600),
                        },
                    },
                    now
                )
            ).toBe('active');
        });

        it('marks explicit auth failure as inactive', () => {
            expect(
                resolveXtreamPortalStatus({
                    user_info: {
                        auth: 0,
                    },
                })
            ).toBe('inactive');
        });

        it('marks active accounts with past expiration as expired', () => {
            expect(
                resolveXtreamPortalStatus(
                    {
                        user_info: {
                            auth: 1,
                            status: 'Active',
                            exp_date: String(now.getTime() / 1000 - 3600),
                        },
                    },
                    now
                )
            ).toBe('expired');
        });
    });

    describe('resolveXtreamPortalExpiration', () => {
        it('parses numeric-string exp_date into unix seconds', () => {
            expect(
                resolveXtreamPortalExpiration({
                    user_info: { exp_date: '1790000000' },
                })
            ).toBe(1_790_000_000);
        });

        it('treats unlimited and absent expirations as null', () => {
            expect(
                resolveXtreamPortalExpiration({
                    user_info: { exp_date: '0' },
                })
            ).toBeNull();
            expect(
                resolveXtreamPortalExpiration({
                    user_info: { exp_date: '' },
                })
            ).toBeNull();
            expect(
                resolveXtreamPortalExpiration({ user_info: {} })
            ).toBeNull();
            expect(resolveXtreamPortalExpiration(null)).toBeNull();
        });

        it('rejects non-numeric exp_date values', () => {
            expect(
                resolveXtreamPortalExpiration({
                    user_info: { exp_date: 'never' },
                })
            ).toBeNull();
        });
    });

    describe('buildXtreamLiveUrls', () => {
        it('builds a ts stream url without fallback when streamFormat is ts', () => {
            expect(
                buildXtreamLiveUrls({
                    serverUrl: 'https://demo.example/base/player_api.php',
                    username: 'demo',
                    password: 'secret',
                    xtreamId: 101,
                    streamFormat: 'ts',
                })
            ).toEqual({
                streamUrl: 'https://demo.example/base/live/demo/secret/101.ts',
            });
        });

        it('builds an m3u8 stream url without fallback when streamFormat is m3u8', () => {
            expect(
                buildXtreamLiveUrls({
                    serverUrl: 'http://demo.example/',
                    username: 'demo',
                    password: 'secret',
                    xtreamId: 202,
                    streamFormat: 'm3u8',
                })
            ).toEqual({
                streamUrl: 'http://demo.example/live/demo/secret/202.m3u8',
            });
        });

        it('returns primary m3u8 and fallback ts urls when streamFormat is auto', () => {
            expect(
                buildXtreamLiveUrls({
                    serverUrl: 'https://demo.example/panel',
                    username: ' a/b ',
                    password: ' x?y#z ',
                    xtreamId: 303,
                    streamFormat: 'auto',
                })
            ).toEqual({
                streamUrl:
                    'https://demo.example/panel/live/a%2Fb/x%3Fy%23z/303.m3u8',
                fallbackStreamUrl:
                    'https://demo.example/panel/live/a%2Fb/x%3Fy%23z/303.ts',
            });
        });

        it('rejects missing credentials or invalid stream ids', () => {
            expect(() =>
                buildXtreamLiveUrls({
                    serverUrl: 'https://demo.example',
                    username: '   ',
                    password: 'secret',
                    xtreamId: 101,
                    streamFormat: 'ts',
                })
            ).toThrow('Xtream username and password are required');

            expect(() =>
                buildXtreamLiveUrls({
                    serverUrl: 'https://demo.example',
                    username: 'demo',
                    password: 'secret',
                    xtreamId: 0,
                    streamFormat: 'auto',
                })
            ).toThrow('Valid Xtream stream id is required');
        });
    });
});
