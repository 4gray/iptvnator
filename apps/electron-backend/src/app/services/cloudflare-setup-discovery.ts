import type { CloudflareSetupCli } from './cloudflare-setup-cli';
import type {
    CloudflareSetupChoice,
    CloudflareSetupRoute,
} from '@iptvnator/shared/interfaces';

const ACCOUNT = /^[a-f0-9]{32}$/i;
const TUNNEL = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const AUD = /^[a-f0-9]{64}$/;
const HOST = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9-]{2,63}$/i;
const PAIRING_PATHS = new Set([
    '^/api/v1/device-pairing/tv-oauth/start$',
    '^/api/v1/device-pairing/tv-oauth/claim$',
]);
const CALLBACK = 'org.tvshell.iptvnator://oauth/callback';

type RecordValue = Record<string, unknown>;
const record = (value: unknown): RecordValue =>
    value && typeof value === 'object' && !Array.isArray(value)
        ? (value as RecordValue)
        : {};
const rows = (value: unknown): RecordValue[] =>
    Array.isArray(value) ? value.map(record) : [];

export function parseCloudflareChoices(
    value: unknown,
    kind: 'accounts' | 'tunnels'
): CloudflareSetupChoice[] {
    if (!Array.isArray(value)) throw new Error('Invalid Cloudflare list');
    const matcher = kind === 'accounts' ? ACCOUNT : TUNNEL;
    return rows(value)
        .filter(
            (x) =>
                typeof x.id === 'string' &&
                matcher.test(x.id) &&
                typeof x.name === 'string' &&
                x.name.length <= 160 &&
                (kind === 'accounts' || isRemoteTunnel(x))
        )
        .map((x) => ({ id: String(x.id), name: String(x.name) }));
}
function isRemoteTunnel(value: RecordValue): boolean {
    return (
        !value.deleted_at &&
        (!value.tun_type || value.tun_type === 'cfd_tunnel') &&
        (value.remote_config === true || value.config_src === 'cloudflare')
    );
}
function routeHostname(row: RecordValue): string | undefined {
    const name = row.hostname;
    if (typeof name !== 'string' || !HOST.test(name) || row.path) return;
    if (
        row.service !== 'http://127.0.0.1:4335' &&
        row.service !== 'http://localhost:4335' &&
        row.service !== 'https://127.0.0.1:4335' &&
        row.service !== 'https://localhost:4335'
    )
        return;
    const hostOverride = record(row.originRequest).httpHostHeader;
    return !hostOverride || hostOverride === name ? name : undefined;
}
function accessMatches(row: RecordValue, hostname: string): boolean {
    if (
        row.type !== 'self_hosted' ||
        row.domain !== hostname ||
        typeof row.aud !== 'string' ||
        !AUD.test(row.aud)
    )
        return false;
    const oauth = record(row.oauth_configuration),
        dcr = record(oauth.dynamic_client_registration);
    if (
        oauth.enabled !== true ||
        dcr.enabled !== true ||
        !Array.isArray(dcr.allowed_uris) ||
        !dcr.allowed_uris.includes(CALLBACK)
    )
        return false;
    // A public path override is not a fully protected application.
    return !rows(row.destinations).some((d) =>
        rows(d.overrides).some((o) => o.behavior === 'public')
    );
}
/** Read only exact existing local-host routes with a matching protected Access app. */
export function findCloudflareSetupRoutes(
    config: unknown,
    apps: unknown,
    organization: unknown
): CloudflareSetupRoute[] {
    const authDomain = record(organization).auth_domain;
    const team =
        typeof authDomain === 'string'
            ? /^(?:https:\/\/)?([a-z0-9-]{1,63})\.cloudflareaccess\.com\/?$/.exec(
                  authDomain
              )?.[1]
            : undefined;
    if (!team) return [];
    const tunnelConfig = record(record(config).config);
    const ingresses = rows(tunnelConfig.ingress);
    const results: CloudflareSetupRoute[] = [];
    for (const [index, ingress] of ingresses.entries()) {
        const hostname = routeHostname(ingress);
        if (
            !hostname ||
            results.some((r) => r.origin === `https://${hostname}`)
        )
            continue;
        if (
            !uniqueRoute(
                ingresses,
                index,
                hostname,
                record(tunnelConfig.originRequest).httpHostHeader
            )
        )
            continue;
        const matching = rows(apps).filter((a) => accessMatches(a, hostname));
        const tls = httpsOrigin(ingress, team, matching[0]?.aud);
        if (
            matching.length === 1 &&
            tls !== false &&
            compatibleAccessPaths(rows(apps), hostname)
        )
            results.push({
                origin: `https://${hostname}`,
                team,
                audience: String(matching[0].aud),
                ...(tls
                    ? {
                          tlsHostname: tls,
                          tlsCaPath: String(
                              record(ingress.originRequest).caPool ?? ''
                          ),
                      }
                    : {}),
            });
    }
    return results;
}

function uniqueRoute(
    ingresses: RecordValue[],
    index: number,
    host: string,
    globalHost: unknown
): boolean {
    if (globalHost && globalHost !== host) return false;
    return !ingresses.some(
        (r, i) =>
            i !== index &&
            ((r.hostname === host &&
                !samePairingRoute(r, ingresses[index], host)) ||
                (i < index &&
                    (typeof r.hostname !== 'string' ||
                        r.hostname.includes('*'))))
    );
}

function compatibleAccessPaths(apps: RecordValue[], hostname: string): boolean {
    // Other host-specific applications may override the root app; only two
    // explicitly supported bootstrap paths are eligible.
    const allowed = new Set(
        [...PAIRING_PATHS].map((path) => hostname + path.slice(1, -1))
    );
    return apps.every((app) => {
        if (typeof app.domain !== 'string') return true;
        return (
            !app.domain.startsWith(hostname + '/') || allowed.has(app.domain)
        );
    });
}

function samePairingRoute(
    row: RecordValue,
    core: RecordValue,
    host: string
): boolean {
    if (
        !String(core.service).startsWith('https:') ||
        typeof row.path !== 'string' ||
        !PAIRING_PATHS.has(row.path) ||
        row.service !== core.service
    )
        return false;
    const a = record(row.originRequest);
    const b = record(core.originRequest);
    return (
        a.httpHostHeader === host &&
        a.noTLSVerify === false &&
        a.originServerName === b.originServerName &&
        a.caPool === b.caPool &&
        !a.access
    );
}

/** HTTPS origin must use its configured certificate; no insecure TLS fallback. */
function httpsOrigin(
    row: RecordValue,
    team: string,
    aud: unknown
): string | false | undefined {
    if (!String(row.service).startsWith('https:')) return undefined;
    const o = record(row.originRequest);
    const a = record(o.access);
    if (
        o.noTLSVerify !== false ||
        typeof o.originServerName !== 'string' ||
        !HOST.test(o.originServerName) ||
        a.required !== true ||
        a.teamName !== team ||
        !Array.isArray(a.audTag) ||
        a.audTag.length !== 1 ||
        a.audTag[0] !== aud
    )
        return false;
    return o.originServerName;
}

export function requireTunnelToken(raw: unknown): string {
    if (typeof raw !== 'string' || !/^[A-Za-z0-9_+/=-]{16,8192}$/.test(raw))
        throw new Error('Invalid tunnel credential');
    return raw;
}

type DiscoverySession = {
    cli: CloudflareSetupCli;
    abort: AbortController;
    account?: string;
    tunnel?: string;
};

const PAGE_SIZE = 20;
const MAX_RESULTS = 1000;

async function listAll(
    { cli, abort }: DiscoverySession,
    args: string[],
    account?: string
): Promise<unknown[]> {
    // cf 1.0.0 writes only the raw array to stdout. Only a short page proves
    // completion, so an exact multiple needs one more request, even at the cap.
    const results: unknown[] = [];
    for (let page = 1; ; page++) {
        abort.signal.throwIfAborted();
        const batch = await cli.request(
            [...args, '--page', String(page), '--per-page', String(PAGE_SIZE)],
            abort.signal,
            account
        );
        abort.signal.throwIfAborted();
        if (!Array.isArray(batch) || batch.length > PAGE_SIZE)
            throw new Error('Invalid Cloudflare list');
        if (results.length + batch.length > MAX_RESULTS)
            throw new Error('Cloudflare list too large');
        results.push(...batch);
        if (batch.length < PAGE_SIZE) return results;
    }
}

export async function discoverCloudflareChoices(
    active: DiscoverySession,
    kind: 'accounts' | 'tunnels'
): Promise<CloudflareSetupChoice[]> {
    if (kind === 'accounts')
        return parseCloudflareChoices(
            await listAll(active, ['accounts', 'list']),
            kind
        );
    if (!active.account) throw new Error('Unselected account');
    const list = async (filters: string[]) =>
        parseCloudflareChoices(
            await listAll(
                active,
                ['tunnels', 'list', ...filters, '--is-deleted', 'false'],
                active.account
            ),
            kind
        );
    const tunnels = await list(['--tun-types', 'cfd_tunnel']);
    return tunnels.length ? tunnels : list([]);
}

export async function discoverCloudflareSetupRoutes(
    active: DiscoverySession
): Promise<CloudflareSetupRoute[]> {
    if (!active.account || !active.tunnel) throw new Error('Unselected tunnel');
    const get = (args: string[]) =>
        active.cli.request(args, active.abort.signal, active.account);
    // Do not run requests concurrently: the CLI may refresh its scoped session.
    const config = await get(['tunnels', 'config', 'get', active.tunnel]);
    const apps = await listAll(
        active,
        ['zero-trust', 'access', 'applications', 'list'],
        active.account
    );
    const organization = await get(['zero-trust', 'organization', 'get']);
    return findCloudflareSetupRoutes(config, apps, organization);
}
