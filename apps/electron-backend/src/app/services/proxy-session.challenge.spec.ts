import { proxyChallengeMatches } from './proxy-session.service';

describe('proxyChallengeMatches', () => {
    it('answers a challenge from the configured proxy host and port', () => {
        expect(
            proxyChallengeMatches('http://proxy.example:8080', {
                host: 'proxy.example',
                port: 8080,
            })
        ).toBe(true);
    });

    it('rejects a challenge from a different host (a since-switched proxy)', () => {
        expect(
            proxyChallengeMatches('http://proxy.example:8080', {
                host: 'old-proxy.example',
                port: 8080,
            })
        ).toBe(false);
    });

    it('rejects a challenge from the same host on a different port', () => {
        expect(
            proxyChallengeMatches('http://proxy.example:8080', {
                host: 'proxy.example',
                port: 3128,
            })
        ).toBe(false);
    });

    it('matches an IPv6 proxy host without its URL brackets', () => {
        expect(
            proxyChallengeMatches('http://[2001:db8::1]:8080', {
                host: '2001:db8::1',
                port: 8080,
            })
        ).toBe(true);
    });

    it('matches on host alone when the URL carries no explicit port', () => {
        expect(
            proxyChallengeMatches('http://proxy.example', {
                host: 'proxy.example',
                port: 80,
            })
        ).toBe(true);
    });

    it('does not answer when the configured URL does not parse', () => {
        expect(
            proxyChallengeMatches('not a url', {
                host: 'proxy.example',
                port: 8080,
            })
        ).toBe(false);
    });
});
