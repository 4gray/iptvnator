import { spawn } from 'node:child_process';
import {
    existsSync,
    mkdtempSync,
    mkdirSync,
    readFileSync,
    rmSync,
    cpSync,
    realpathSync,
} from 'node:fs';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';

export const CLOUDFLARE_CLI_SCOPES = [
    'account:read',
    'teams-connector-cloudflared.write',
    'access-app.read',
    'access-org.read',
] as const;
const CLI_VERSION = '1.0.0';
const OUTPUT_LIMIT = 2 * 1024 * 1024;
const BROWSER_LINE_LIMIT = 8192;
const BROWSER_PREFIX = 'Visit this link to authenticate: ';
const OAUTH_CLIENT_ID = 'cbca97e7-c331-4cdd-8fd8-e25a451b98bf';
const OAUTH_CALLBACK = 'http://localhost:8877/oauth/callback';
const OAUTH_ENDPOINT = 'https://dash.cloudflare.com/oauth2/auth';
type OpenAuthorizationBrowser = (url: string) => Promise<void>;

/** Strictly match the pinned cf 1.0.0 localhost PKCE browser handoff. Never log the URL. */
function browserAuthorizationUrl(line: string): string | undefined {
    if (!line.startsWith(BROWSER_PREFIX)) return;
    const raw = line.slice(BROWSER_PREFIX.length);
    if (
        raw.length > BROWSER_LINE_LIMIT ||
        !raw.startsWith(OAUTH_ENDPOINT + '?') ||
        /[\s\x00-\x1f\x7f]/.test(raw)
    )
        throw new CloudflareCliFailure('command-failed');
    let url: URL;
    try {
        url = new URL(raw);
    } catch {
        throw new CloudflareCliFailure('command-failed');
    }
    const params = url.searchParams;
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
        url.origin + url.pathname !== OAUTH_ENDPOINT ||
        url.username ||
        url.password ||
        url.hash ||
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
    return raw;
}

export type CliBundle = { node: string; entry: string; nativeKeyring?: string };
export type CloudflareCliFailureReason =
    | 'permission-denied'
    | 'timeout'
    | 'cancelled'
    | 'command-failed'
    | 'invalid-response';
export class CloudflareCliFailure extends Error {
    constructor(readonly reason: CloudflareCliFailureReason) {
        super(`Cloudflare CLI: ${reason}`);
    }
}
export class CloudflareCleanupFailure extends Error {
    constructor(readonly reason: 'profile-delete' | 'local-files') {
        super(`Cloudflare temporary authorization cleanup: ${reason}`);
    }
}
export interface CloudflareSetupCli {
    authorize(signal: AbortSignal): Promise<void>;
    request(
        args: readonly string[],
        signal: AbortSignal,
        account?: string
    ): Promise<unknown>;
    dispose(): Promise<void>;
}

/** Only installer-owned, pinned files. Never execute a PATH binary or user script. */
export function resolveCloudflareCliBundle(
    resources: string
): CliBundle | undefined {
    const root = join(resources, 'cloudflare-cli');
    const node = join(root, process.platform === 'win32' ? 'node.exe' : 'node');
    const pkg = join(root, 'node_modules', 'cf');
    const entry = join(pkg, 'bin', 'cf');
    try {
        if (!existsSync(node) || !existsSync(entry)) return;
        if (
            JSON.parse(readFileSync(join(pkg, 'package.json'), 'utf8'))
                .version !== CLI_VERSION
        )
            return;
        const nativeKeyring =
            process.platform === 'win32'
                ? join(root, 'node_modules', '@napi-rs')
                : undefined;
        if (
            nativeKeyring &&
            JSON.parse(
                readFileSync(
                    join(nativeKeyring, 'keyring', 'package.json'),
                    'utf8'
                )
            ).version !== '1.3.0'
        )
            return;
        return { node, entry, nativeKeyring };
    } catch {
        return;
    }
}

/** Do not inherit secrets, API overrides, proxy credentials, debug flags, or PATH. */
export function isolatedCloudflareEnvironment(
    directory: string
): NodeJS.ProcessEnv {
    const systemRoot = process.env.SystemRoot ?? process.env.WINDIR;
    const systemPath =
        process.platform === 'win32' && systemRoot
            ? `${join(systemRoot, 'System32')};${systemRoot}`
            : '/usr/bin:/bin:/usr/sbin:/sbin';
    return {
        ...(systemRoot ? { SystemRoot: systemRoot, WINDIR: systemRoot } : {}),
        PATH: systemPath,
        USERPROFILE: directory,
        HOME: directory,
        APPDATA: directory,
        LOCALAPPDATA: directory,
        XDG_CONFIG_HOME: join(directory, 'config'),
        XDG_CACHE_HOME: join(directory, 'cache'),
        TEMP: directory,
        TMP: directory,
        TMPDIR: directory,
        NO_COLOR: '1',
        CF_QUIET: '1',
        CF_SEND_TELEMETRY: 'false',
        DO_NOT_TRACK: '1',
        // Fail rather than falling back to plaintext credentials.
        CLOUDFLARE_AUTH_USE_KEYRING: 'true',
    };
}

function runCli(
    bundle: CliBundle,
    args: readonly string[],
    directory: string,
    env: NodeJS.ProcessEnv,
    signal: AbortSignal,
    timeout: number,
    openAuthorizationBrowser?: OpenAuthorizationBrowser
): Promise<string> {
    return new Promise((resolve, reject) => {
        if (signal.aborted)
            return reject(new CloudflareCliFailure('cancelled'));
        const child = spawn(bundle.node, [bundle.entry, ...args], {
            cwd: directory,
            env,
            shell: false,
            windowsHide: true,
            stdio: ['ignore', 'pipe', 'pipe'],
        });
        const output: Buffer[] = [];
        const errors: Buffer[] = [];
        let errorLength = 0;
        let length = 0;
        let aborted = false;
        let timedOut = false;
        let browserPending = '';
        let browserLineOverflow = false;
        let browserPromise: Promise<void> | undefined;
        let browserFailed = false;
        let closed = false;
        const failBrowser = () => {
            browserFailed = true;
            stop();
        };
        const browserLine = (line: string) => {
            try {
                const url = browserAuthorizationUrl(line.replace(/\r$/, ''));
                if (!url) return;
                if (browserPromise || aborted || signal.aborted || closed)
                    return failBrowser();
                browserPromise = new Promise<void>((resolve) => {
                    const browserTimer = setTimeout(() => {
                        failBrowser();
                        resolve();
                    }, 10_000);
                    void Promise.resolve()
                        .then(async () => {
                            if (
                                aborted ||
                                signal.aborted ||
                                closed ||
                                !openAuthorizationBrowser
                            )
                                throw new CloudflareCliFailure(
                                    'command-failed'
                                );
                            await openAuthorizationBrowser(url);
                        })
                        .then(
                            () => {
                                clearTimeout(browserTimer);
                                resolve();
                            },
                            () => {
                                clearTimeout(browserTimer);
                                failBrowser();
                                resolve();
                            }
                        );
                });
            } catch {
                failBrowser();
            }
        };
        const readBrowserLines = (chunk: Buffer) => {
            if (!openAuthorizationBrowser || aborted) return;
            const lines = chunk.toString('utf8').split('\n');
            for (let i = 0; i < lines.length; i++) {
                const part = lines[i];
                if (
                    !browserLineOverflow &&
                    browserPending.length + part.length <= BROWSER_LINE_LIMIT
                )
                    browserPending += part;
                else {
                    browserLineOverflow = true;
                    browserPending = '';
                }
                if (i < lines.length - 1) {
                    if (!browserLineOverflow) browserLine(browserPending);
                    browserPending = '';
                    browserLineOverflow = false;
                }
            }
        };
        const stop = () => {
            aborted = true;
            child.kill();
        };
        const timer = setTimeout(() => {
            timedOut = true;
            stop();
        }, timeout);
        signal.addEventListener('abort', stop, { once: true });
        child.stdout?.on('data', (chunk: Buffer) => {
            length += chunk.length;
            if (length > OUTPUT_LIMIT) stop();
            else if (!aborted) output.push(chunk);
        });
        // Retain only a bounded transient diagnostic; never return or log CLI stderr.
        // It may contain sensitive response bodies or authorization material.
        child.stderr?.on('data', (chunk: Buffer) => {
            readBrowserLines(chunk);
            if (errorLength < 8192) {
                const copy = Buffer.from(chunk.subarray(0, 8192 - errorLength));
                errorLength += copy.length;
                errors.push(copy);
            }
            chunk.fill(0);
        });
        child.once('error', () => {
            clearTimeout(timer);
            signal.removeEventListener('abort', stop);
            reject(new CloudflareCliFailure('command-failed'));
        });
        child.once('close', async (code) => {
            closed = true;
            browserPending = '';
            await browserPromise;
            if (openAuthorizationBrowser && (!browserPromise || browserFailed))
                aborted = true;
            clearTimeout(timer);
            signal.removeEventListener('abort', stop);
            if (code !== 0 || aborted || signal.aborted) {
                const diagnostic = Buffer.concat(errors);
                const permission =
                    /(?:status code:\s*|http\s+)(?:401|403)\b|\bforbidden\b|\binsufficient (?:permissions|scope)\b/i.test(
                        diagnostic.toString('utf8')
                    );
                diagnostic.fill(0);
                reject(
                    new CloudflareCliFailure(
                        signal.aborted
                            ? 'cancelled'
                            : timedOut
                              ? 'timeout'
                              : permission
                                ? 'permission-denied'
                                : 'command-failed'
                    )
                );
            } else resolve(Buffer.concat(output).toString('utf8'));
            for (const buffer of output) buffer.fill(0);
            for (const buffer of errors) buffer.fill(0);
        });
    });
}

export function createCloudflareSetupCli(
    bundle: CliBundle,
    dataRoot: string,
    openAuthorizationBrowser: OpenAuthorizationBrowser
): CloudflareSetupCli {
    mkdirSync(dataRoot, { recursive: true, mode: 0o700 });
    // Keep the CLI process working directory outside the disposable
    // profile; only the parent process launches the browser, never this isolated CLI.
    const workingDirectory = realpathSync(resolve(dataRoot));
    const directory = mkdtempSync(join(dataRoot, 'cloudflare-setup-'));
    const profile = `iptvnator-${randomUUID()}`;
    const env = isolatedCloudflareEnvironment(directory);
    if (bundle.nativeKeyring) {
        const target = join(
            directory,
            'config',
            'cloudflare',
            'native',
            'keyring',
            'node_modules',
            '@napi-rs'
        );
        mkdirSync(target, { recursive: true });
        cpSync(bundle.nativeKeyring, target, { recursive: true });
    }
    let authorizationAttempted = false;
    let profileDeleteAttempted = false;
    let profileDeleteFailed = false;
    let directoryRemoved = false;
    return {
        async authorize(signal) {
            authorizationAttempted = true;
            await runCli(
                bundle,
                [
                    'auth',
                    'create',
                    profile,
                    '--scopes',
                    ...CLOUDFLARE_CLI_SCOPES,
                    '--no-browser',
                    '--no-device',
                ],
                workingDirectory,
                env,
                signal,
                300_000,
                openAuthorizationBrowser
            );
        },
        async request(args, signal, account) {
            const result = await runCli(
                bundle,
                [...args, '--profile', profile],
                workingDirectory,
                {
                    ...env,
                    CI: 'true',
                    ...(account ? { CLOUDFLARE_ACCOUNT_ID: account } : {}),
                },
                signal,
                30_000
            );
            try {
                return JSON.parse(result) as unknown;
            } catch {
                throw new CloudflareCliFailure('invalid-response');
            }
        },
        async dispose() {
            if (authorizationAttempted && !profileDeleteAttempted) {
                profileDeleteAttempted = true;
                try {
                    await runCli(
                        bundle,
                        ['auth', 'delete', profile],
                        workingDirectory,
                        { ...env, CI: 'true' },
                        new AbortController().signal,
                        15_000
                    );
                } catch {
                    profileDeleteFailed = true;
                }
            }
            if (!directoryRemoved)
                try {
                    // The directory came from mkdtemp and is not supplied by the renderer.
                    const relativeDir = relative(
                        realpathSync(resolve(dataRoot)),
                        realpathSync(directory)
                    );
                    if (
                        !relativeDir.startsWith('cloudflare-setup-') ||
                        isAbsolute(relativeDir) ||
                        relativeDir.includes('/') ||
                        relativeDir.includes('\\')
                    )
                        throw new Error('Invalid setup directory');
                    // Windows may briefly lock native modules after the child exits.
                    rmSync(directory, {
                        recursive: true,
                        force: true,
                        maxRetries: 6,
                        retryDelay: 150,
                    });
                    directoryRemoved = true;
                } catch {
                    throw new CloudflareCleanupFailure('local-files');
                }
            if (profileDeleteFailed)
                throw new CloudflareCleanupFailure('profile-delete');
        },
    };
}
