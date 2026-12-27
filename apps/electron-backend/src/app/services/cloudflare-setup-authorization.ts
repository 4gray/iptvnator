import { CloudflareCliFailure } from './cloudflare-setup-cli-errors';

export const CLOUDFLARE_CLI_SCOPES = [
    'account:read',
    'teams-connector-cloudflared.write',
    'access-app.read',
    'access-org.read',
] as const;
export const BROWSER_LINE_LIMIT = 8192;
const BROWSER_PREFIX = 'Visit this link to authenticate: ';
const OAUTH_CLIENT_ID = 'cbca97e7-c331-4cdd-8fd8-e25a451b98bf';
const OAUTH_CALLBACK = 'http://localhost:8877/oauth/callback';
const OAUTH_ENDPOINT = 'https://dash.cloudflare.com/oauth2/auth';
export type OpenAuthorizationBrowser = (url: string) => Promise<void>;

function assertAuthorizationParams(params: URLSearchParams): void {
    const expectedKeys = [
        'response_type',
        'client_id',
        'redirect_uri',
        'scope',
        'state',
        'code_challenge',
        'code_challenge_method',
    ];
    const scopes = params.get('scope')?.split(' ') ?? [];
    if (
        [...params.keys()].length !== expectedKeys.length ||
        expectedKeys.some((key) => params.getAll(key).length !== 1) ||
        params.get('response_type') !== 'code' ||
        params.get('client_id') !== OAUTH_CLIENT_ID ||
        params.get('redirect_uri') !== OAUTH_CALLBACK ||
        params.get('code_challenge_method') !== 'S256' ||
        !/^[A-Za-z0-9._~-]{32}$/.test(params.get('state') ?? '') ||
        !/^[A-Za-z0-9_-]{43}$/.test(params.get('code_challenge') ?? '') ||
        scopes.length !== CLOUDFLARE_CLI_SCOPES.length + 1 ||
        ![...CLOUDFLARE_CLI_SCOPES, 'offline_access'].every((scope) =>
            scopes.includes(scope)
        )
    )
        throw new CloudflareCliFailure('command-failed');
}

function hasUnsafeAuthorizationCharacters(raw: string): boolean {
    return (
        /\s/.test(raw) ||
        [...raw].some((character) => {
            const value = character.charCodeAt(0);
            return value <= 31 || value === 127;
        })
    );
}
/** Strictly match the pinned cf 1.0.0 localhost PKCE browser handoff. Never log the URL. */
export function browserAuthorizationUrl(line: string): string | undefined {
    if (!line.startsWith(BROWSER_PREFIX)) return;
    const raw = line.slice(BROWSER_PREFIX.length);
    if (
        raw.length > BROWSER_LINE_LIMIT ||
        !raw.startsWith(OAUTH_ENDPOINT + '?') ||
        hasUnsafeAuthorizationCharacters(raw)
    )
        throw new CloudflareCliFailure('command-failed');
    let url: URL;
    try {
        url = new URL(raw);
    } catch {
        throw new CloudflareCliFailure('command-failed');
    }
    if (
        url.origin + url.pathname !== OAUTH_ENDPOINT ||
        url.username ||
        url.password ||
        url.hash
    )
        throw new CloudflareCliFailure('command-failed');
    assertAuthorizationParams(url.searchParams);
    return raw;
}
