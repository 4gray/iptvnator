import {
    browserAuthorizationUrl,
    CLOUDFLARE_CLI_SCOPES,
} from './cloudflare-setup-authorization';
import { CloudflareCliFailure } from './cloudflare-setup-cli-errors';

const prefix = 'Visit this link to authenticate: ';
function fixture(): URL {
    const url = new URL('https://dash.cloudflare.com/oauth2/auth');
    url.search = new URLSearchParams({
        response_type: 'code',
        client_id: 'cbca97e7-c331-4cdd-8fd8-e25a451b98bf',
        redirect_uri: 'http://localhost:8877/oauth/callback',
        scope: [...CLOUDFLARE_CLI_SCOPES, 'offline_access'].join(' '),
        state: 's'.repeat(32),
        code_challenge: 'c'.repeat(43),
        code_challenge_method: 'S256',
    }).toString();
    return url;
}

describe('pinned Cloudflare browser handoff', () => {
    it('accepts only the exact synthetic PKCE authorization URL', () => {
        const url = fixture().href;
        expect(browserAuthorizationUrl(prefix + url)).toBe(url);
        expect(browserAuthorizationUrl('ordinary diagnostic')).toBeUndefined();
    });

    it('rejects literal control characters and whitespace before URL parsing', () => {
        const disallowed = [
            ...Array.from({ length: 32 }, (_, value) =>
                String.fromCharCode(value)
            ),
            String.fromCharCode(127),
            ' ',
            '\u00a0',
            '\u2003',
            '\u2028',
            '\u2029',
            '\ufeff',
        ];
        for (const character of disallowed) {
            expect(() =>
                browserAuthorizationUrl(prefix + fixture().href + character)
            ).toThrow(CloudflareCliFailure);
        }
    });

    it('refuses foreign endpoint, repeated keys, changed callback, scope or state', () => {
        const mutations = [
            (url: URL) => {
                url.hostname = 'attacker.example';
            },
            (url: URL) => {
                url.searchParams.append('state', 's'.repeat(32));
            },
            (url: URL) => {
                url.searchParams.set(
                    'redirect_uri',
                    'https://attacker.example'
                );
            },
            (url: URL) => {
                url.searchParams.set('scope', 'account:read');
            },
            (url: URL) => {
                url.searchParams.set('state', 'wrong');
            },
        ];
        for (const mutate of mutations) {
            const url = fixture();
            mutate(url);
            expect(() => browserAuthorizationUrl(prefix + url.href)).toThrow(
                CloudflareCliFailure
            );
        }
    });
});
