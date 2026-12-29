import { isolatedCloudflareEnvironment } from './cloudflare-setup-environment';
import { mkdtempSync, readdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
    createCloudflareSetupCli,
    CLOUDFLARE_CLI_SCOPES,
} from './cloudflare-setup-cli';

const oauthUrl = new URL('https://dash.cloudflare.com/oauth2/auth');
for (const [key, value] of Object.entries({
    response_type: 'code',
    client_id: 'cbca97e7-c331-4cdd-8fd8-e25a451b98bf',
    redirect_uri: 'http://localhost:8877/oauth/callback',
    scope: [...CLOUDFLARE_CLI_SCOPES, 'offline_access'].join(' '),
    state: 'a'.repeat(32),
    code_challenge: 'b'.repeat(43),
    code_challenge_method: 'S256',
}))
    oauthUrl.searchParams.set(key, value);
const authorizationLine = 'Visit this link to authenticate: ' + oauthUrl.href;
const syntheticAuthorize = `if(process.argv[3]==='create'){if(!process.argv.includes('--no-browser')||process.argv.includes('--browser'))process.exit(1);console.error(${JSON.stringify(authorizationLine)});setTimeout(()=>{},50);}`;

describe('Cloudflare CLI subprocess boundary', () => {
    it('keeps only local Linux session bus settings for the secret service', () => {
        const desktop = {
            DBUS_SESSION_BUS_ADDRESS: 'unix:path=/run/user/1034/bus',
            XDG_RUNTIME_DIR: '/run/user/1034',
            CLOUDFLARE_API_TOKEN: 'synthetic',
            NODE_OPTIONS: '--inspect',
            PATH: '/synthetic',
            HOME: '/synthetic',
        };
        const env = isolatedCloudflareEnvironment('fixture', 'linux', desktop);
        expect(env.DBUS_SESSION_BUS_ADDRESS).toBe(
            desktop.DBUS_SESSION_BUS_ADDRESS
        );
        expect(env.XDG_RUNTIME_DIR).toBe(desktop.XDG_RUNTIME_DIR);
        expect(env.CLOUDFLARE_API_TOKEN).toBeUndefined();
        expect(env.NODE_OPTIONS).toBeUndefined();
        expect(env.PATH).not.toBe(desktop.PATH);
        expect(env.HOME).toBe('fixture');
        expect(
            isolatedCloudflareEnvironment('fixture', 'darwin', desktop)
                .DBUS_SESSION_BUS_ADDRESS
        ).toBeUndefined();
        expect(
            isolatedCloudflareEnvironment('fixture', 'linux', {
                DBUS_SESSION_BUS_ADDRESS:
                    'tcp:host=invalid.example.test,port=1234',
            }).DBUS_SESSION_BUS_ADDRESS
        ).toBeUndefined();
    });

    it.each([true, false])(
        'only tolerates the uncreated profile when cancelling (matches %s)',
        async (matches) => {
            const root = mkdtempSync(join(tmpdir(), 'iptvnator-cli-test-'));
            try {
                const entry = join(root, 'synthetic-cli.cjs');
                writeFileSync(
                    entry,
                    `${syntheticAuthorize}
                if (process.argv[3] === 'delete') {
                    const profile = ${matches} ? process.argv[4] : 'unrelated';
                    console.error('┌ Error\\r\\n│ Profile "' + profile + '" does not exist.\\r\\n└');
                    process.exitCode = 1;
                }`
                );
                const abort = new AbortController();
                const cli = createCloudflareSetupCli(
                    { node: process.execPath, entry },
                    root,
                    async () => abort.abort()
                );
                await expect(cli.authorize(abort.signal)).rejects.toMatchObject(
                    { reason: 'cancelled' }
                );
                if (matches)
                    await expect(cli.dispose()).resolves.toBeUndefined();
                else
                    await expect(cli.dispose()).rejects.toMatchObject({
                        reason: 'profile-delete',
                    });
                expect(readdirSync(root)).toEqual(['synthetic-cli.cjs']);
            } finally {
                rmSync(root, { recursive: true, force: true });
            }
        }
    );

    it('parses realistic JSON string token and removes only owned temporary session', async () => {
        const root = mkdtempSync(join(tmpdir(), 'iptvnator-cli-test-'));
        try {
            const entry = join(root, 'synthetic-cli.cjs');
            const token = 'eyJhIjoiU1lOVEhFVElDLU9OTFkifQ==';
            writeFileSync(
                entry,
                `${syntheticAuthorize}const args=process.argv.slice(2);if(args[0]==='auth'){console.log('synthetic');}else if(args.includes('deny')){console.error('Status code: 403; sensitive fake token never report');process.exitCode=1;}else if(args.includes('malformed')){console.log('not-json');}else{console.log(JSON.stringify(${JSON.stringify(token)}));}`
            );
            const cli = createCloudflareSetupCli(
                { node: process.execPath, entry },
                root,
                async (url) => {
                    expect(url).toBe(oauthUrl.href);
                }
            );
            const signal = new AbortController().signal;
            await cli.authorize(signal);
            expect(
                await cli.request(
                    ['tunnels', 'token', 'get', 'synthetic'],
                    signal
                )
            ).toBe(token);
            await expect(cli.request(['deny'], signal)).rejects.toMatchObject({
                reason: 'permission-denied',
                message: 'Cloudflare CLI: permission-denied',
            });
            await expect(
                cli.request(['malformed'], signal)
            ).rejects.toMatchObject({
                reason: 'invalid-response',
            });
            await cli.dispose();
            expect(readdirSync(root)).toEqual(['synthetic-cli.cjs']);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it('locally removes owned session even if official profile-delete command rejects', async () => {
        const root = mkdtempSync(join(tmpdir(), 'iptvnator-cli-test-'));
        try {
            const entry = join(root, 'synthetic-cli.cjs');
            writeFileSync(
                entry,
                `${syntheticAuthorize}if(process.argv[3]==='delete'){console.error('synthetic cleanup failure');process.exitCode=1;}`
            );
            const cli = createCloudflareSetupCli(
                { node: process.execPath, entry },
                root,
                async (url) => {
                    expect(url).toBe(oauthUrl.href);
                }
            );
            await cli.authorize(new AbortController().signal);
            await expect(cli.dispose()).rejects.toMatchObject({
                reason: 'profile-delete',
            });
            expect(readdirSync(root)).toEqual(['synthetic-cli.cjs']);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });
});
