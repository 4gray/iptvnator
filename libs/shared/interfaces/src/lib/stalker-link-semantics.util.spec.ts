import {
    hasStalkerHttpScheme,
    hasStalkerLinkFlagEvidence,
    isPlayableStalkerHttpUrl,
    isStalkerPortalFlagEnabled,
    normalizeStalkerPlaybackCommand,
    requiresStalkerTemporaryLink,
    resolveStalkerStaticPlaybackUrl,
} from './stalker-link-semantics.util';

describe('stalker-link-semantics.util', () => {
    describe('normalizeStalkerPlaybackCommand', () => {
        it('strips leading solution prefixes such as ffmpeg or ffrt3', () => {
            expect(
                normalizeStalkerPlaybackCommand(
                    'ffmpeg http://cdn.example/live/42.ts'
                )
            ).toBe('http://cdn.example/live/42.ts');
            expect(
                normalizeStalkerPlaybackCommand(
                    'ffrt3   https://cdn.example/live/42.m3u8'
                )
            ).toBe('https://cdn.example/live/42.m3u8');
            expect(
                normalizeStalkerPlaybackCommand('ffmpeg /media/file_10.mpg')
            ).toBe('/media/file_10.mpg');
            expect(normalizeStalkerPlaybackCommand('ffmpeg ?token=abc')).toBe(
                '?token=abc'
            );
        });

        it('keeps bare URLs and trims whitespace', () => {
            expect(
                normalizeStalkerPlaybackCommand(
                    '  http://cdn.example/live/42.ts  '
                )
            ).toBe('http://cdn.example/live/42.ts');
            expect(normalizeStalkerPlaybackCommand('   ')).toBe('');
        });

        it('reports http schemes and authority-bearing URLs accurately', () => {
            expect(hasStalkerHttpScheme('HTTP://cdn.example/a')).toBe(true);
            expect(hasStalkerHttpScheme('rtmp://cdn.example/a')).toBe(false);
            expect(isPlayableStalkerHttpUrl('https://cdn.example/a')).toBe(
                true
            );
            expect(isPlayableStalkerHttpUrl('http:///ch/1')).toBe(false);
        });
    });

    describe('isStalkerPortalFlagEnabled', () => {
        it.each([
            ['1', true],
            [1, true],
            [true, true],
            ['true', true],
            ['0', false],
            [0, false],
            [false, false],
            ['false', false],
            ['', false],
            ['   ', false],
            [null, false],
            [undefined, false],
            [Number.NaN, false],
        ])('reads %p as %p', (value, expected) => {
            expect(isStalkerPortalFlagEnabled(value)).toBe(expected);
        });
    });

    describe('hasStalkerLinkFlagEvidence', () => {
        it('requires at least one non-nullish link flag', () => {
            expect(hasStalkerLinkFlagEvidence(undefined)).toBe(false);
            expect(hasStalkerLinkFlagEvidence(null)).toBe(false);
            expect(hasStalkerLinkFlagEvidence({})).toBe(false);
            expect(
                hasStalkerLinkFlagEvidence({ use_http_tmp_link: '0' })
            ).toBe(true);
            expect(
                hasStalkerLinkFlagEvidence({ use_load_balancing: 0 })
            ).toBe(true);
        });
    });

    describe('requiresStalkerTemporaryLink', () => {
        it('is false when neither flag is enabled', () => {
            expect(
                requiresStalkerTemporaryLink({
                    use_http_tmp_link: '0',
                    use_load_balancing: '0',
                })
            ).toBe(false);
            expect(requiresStalkerTemporaryLink({})).toBe(false);
            expect(requiresStalkerTemporaryLink(undefined)).toBe(false);
        });

        it.each(['use_http_tmp_link', 'use_load_balancing'] as const)(
            'is true when %s is enabled',
            (flag) => {
                expect(requiresStalkerTemporaryLink({ [flag]: '1' })).toBe(
                    true
                );
            }
        );
    });

    describe('resolveStalkerStaticPlaybackUrl', () => {
        it('plays an unflagged absolute command and strips the prefix', () => {
            expect(
                resolveStalkerStaticPlaybackUrl(
                    { use_http_tmp_link: '0', use_load_balancing: '0' },
                    'ffrt3 http://cdn.example/live/42.m3u8'
                )
            ).toBe('http://cdn.example/live/42.m3u8');
            expect(
                resolveStalkerStaticPlaybackUrl(
                    { use_http_tmp_link: '0' },
                    'ffmpeg https://cdn.example/live/42.ts'
                )
            ).toBe('https://cdn.example/live/42.ts');
        });

        it.each(['use_http_tmp_link', 'use_load_balancing'] as const)(
            'defers to create_link when %s is set',
            (flag) => {
                expect(
                    resolveStalkerStaticPlaybackUrl(
                        { [flag]: '1' },
                        'ffrt3 http://cdn.example/live/42.m3u8'
                    )
                ).toBeNull();
            }
        );

        it.each([
            '/media/file_42.mpg',
            '?token=abc',
            'ffrt4://ch/live/10001/index.m3u8',
            'rtmp://cdn.example/live/42',
            'http:///ch/1234_',
            '',
            '   ',
        ])('defers to create_link for unresolvable command %p', (cmd) => {
            expect(
                resolveStalkerStaticPlaybackUrl({ use_http_tmp_link: '0' }, cmd)
            ).toBeNull();
        });

        it.each([
            'ffrt3 http://localhost/ch/1234_',
            'ffrt3 http://localhost./ch/1234_',
            'http://stream.localhost/ch/1234_',
            'http://localhost.localdomain/ch/1234_',
            'http://127.0.0.1:8080/ch/1234_',
            'http://127.1.2.3/ch/1234_',
            'http://0.0.0.0/ch/1234_',
            'http://[::]/ch/1234_',
            'http://[::1]/ch/1234_',
            'http://[::ffff:127.0.0.1]/ch/1234_',
            'http://[::ffff:7f00:1]/ch/1234_',
            'http://[::ffff:0.0.0.0]/ch/1234_',
        ])('defers to create_link for portal-local address %p', (cmd) => {
            expect(
                resolveStalkerStaticPlaybackUrl({ use_http_tmp_link: '0' }, cmd)
            ).toBeNull();
        });

        it('gives no verdict when row or flag evidence is absent', () => {
            expect(
                resolveStalkerStaticPlaybackUrl(
                    undefined,
                    'ffrt3 http://cdn.example/live/42.m3u8'
                )
            ).toBeNull();
            expect(
                resolveStalkerStaticPlaybackUrl(
                    {},
                    'ffrt3 http://cdn.example/live/42.m3u8'
                )
            ).toBeNull();
        });

        it('keeps routable IPv6, non-local IPv4-mapped, and lookalike hostnames', () => {
            expect(
                resolveStalkerStaticPlaybackUrl(
                    { use_http_tmp_link: '0' },
                    'http://[2001:db8::1]/live/42.m3u8'
                )
            ).toBe('http://[2001:db8::1]/live/42.m3u8');
            expect(
                resolveStalkerStaticPlaybackUrl(
                    { use_http_tmp_link: '0' },
                    'http://[::ffff:203.0.113.7]/live/42.m3u8'
                )
            ).not.toBeNull();
            expect(
                resolveStalkerStaticPlaybackUrl(
                    { use_http_tmp_link: '0' },
                    'http://localhost.cdn.example/live/42.m3u8'
                )
            ).toBe('http://localhost.cdn.example/live/42.m3u8');
            expect(
                resolveStalkerStaticPlaybackUrl(
                    { use_http_tmp_link: '0' },
                    'http://127.0.0.1.cdn.example/live/42.m3u8'
                )
            ).toBe('http://127.0.0.1.cdn.example/live/42.m3u8');
        });
    });
});
