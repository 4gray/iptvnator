import * as environment from './cloudflare-setup-environment';
import {
    mkdtempSync,
    mkdirSync,
    readdirSync,
    readFileSync,
    realpathSync,
    writeFileSync,
    rmSync,
} from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
    createCloudflareSetupCli,
    resolveCloudflareCliBundle,
} from './cloudflare-setup-cli';

jest.mock('node:fs', () => {
    const actual = jest.requireActual<typeof import('node:fs')>('node:fs');
    return {
        ...actual,
        realpathSync: jest.fn(actual.realpathSync),
    };
});
describe('Cloudflare CLI failure boundaries', () => {
    let root: string;
    beforeEach(() => {
        root = mkdtempSync(join(tmpdir(), 'iptvnator-cli-fences-'));
    });
    afterEach(() => {
        jest.restoreAllMocks();
        rmSync(root, { recursive: true, force: true });
    });

    it('resolves only the expected bundled CLI and exact dependency versions', () => {
        expect(resolveCloudflareCliBundle(root)).toBeUndefined();
        const base = join(root, 'cloudflare-cli');
        const pkg = join(base, 'node_modules', 'cf');
        const entry = join(pkg, 'bin', 'cf');
        const node = join(
            base,
            process.platform === 'win32' ? 'node.exe' : 'node'
        );
        mkdirSync(join(pkg, 'bin'), { recursive: true });
        writeFileSync(node, 'fixture');
        writeFileSync(entry, 'fixture');
        expect(resolveCloudflareCliBundle(root)).toBeUndefined();
        writeFileSync(
            join(pkg, 'package.json'),
            JSON.stringify({ version: 'wrong' })
        );
        expect(resolveCloudflareCliBundle(root)).toBeUndefined();
        writeFileSync(
            join(pkg, 'package.json'),
            JSON.stringify({ version: '1.0.0' })
        );
        let nativeKeyring: string | undefined;
        if (process.platform === 'win32') {
            nativeKeyring = join(base, 'node_modules', '@napi-rs');
            mkdirSync(join(nativeKeyring, 'keyring'), { recursive: true });
            const manifest = join(nativeKeyring, 'keyring', 'package.json');
            writeFileSync(manifest, JSON.stringify({ version: 'wrong' }));
            expect(resolveCloudflareCliBundle(root)).toBeUndefined();
            writeFileSync(manifest, JSON.stringify({ version: '1.3.0' }));
        }
        const helper = jest
            .spyOn(environment, 'hasCloudflareKeyringHelper')
            .mockReturnValue(false);
        expect(resolveCloudflareCliBundle(root)).toBeUndefined();
        helper.mockReturnValue(true);
        expect(resolveCloudflareCliBundle(root)).toEqual({
            node,
            entry,
            nativeKeyring,
        });
    });

    it('never invokes an already-aborted request and bounds long subprocess output', async () => {
        const entry = join(root, 'synthetic.cjs');
        writeFileSync(
            entry,
            "if(process.argv.includes('overflow'))process.stdout.write('x'.repeat(3*1024*1024));else if(process.argv.includes('failure')){console.error('synthetic');process.exitCode=1;}else console.log(JSON.stringify(process.env.CLOUDFLARE_ACCOUNT_ID));"
        );
        const cli = createCloudflareSetupCli(
            { node: process.execPath, entry },
            root,
            jest.fn()
        );
        const abort = new AbortController();
        abort.abort();
        await expect(
            cli.request(['unused'], abort.signal)
        ).rejects.toMatchObject({ reason: 'cancelled' });
        const signal = new AbortController().signal;
        await expect(cli.request(['overflow'], signal)).rejects.toMatchObject({
            reason: 'command-failed',
        });
        await expect(cli.request(['failure'], signal)).rejects.toMatchObject({
            reason: 'command-failed',
        });
        await expect(
            cli.request(['account'], signal, 'synthetic-account')
        ).resolves.toBe('synthetic-account');
        await cli.dispose();
        await cli.dispose();
        expect(readdirSync(root)).toEqual(['synthetic.cjs']);
    });

    it('fails closed if the authorization command never prints a valid browser URL', async () => {
        const entry = join(root, 'synthetic.cjs');
        writeFileSync(
            entry,
            "if(process.argv[3]==='create')console.error('No authorization URL');"
        );
        const open = jest.fn();
        const cli = createCloudflareSetupCli(
            { node: process.execPath, entry },
            root,
            open
        );
        await expect(
            cli.authorize(new AbortController().signal)
        ).rejects.toMatchObject({ reason: 'command-failed' });
        expect(open).not.toHaveBeenCalled();
        await cli.dispose();
        expect(readdirSync(root)).toEqual(['synthetic.cjs']);
    });

    it('copies only the bundled native keyring into the disposable profile and preserves the bundle', async () => {
        const keyring = join(root, 'native-keyring');
        mkdirSync(join(keyring, 'keyring'), { recursive: true });
        const fixture = join(keyring, 'keyring', 'package.json');
        writeFileSync(fixture, '{"version":"1.3.0"}');
        const cli = createCloudflareSetupCli(
            {
                node: 'unused-node',
                entry: 'unused-entry',
                nativeKeyring: keyring,
            },
            root,
            jest.fn()
        );
        const profile = readdirSync(root).find((name) =>
            name.startsWith('cloudflare-setup-')
        );
        expect(profile).toBeDefined();
        expect(
            readFileSync(
                join(
                    root,
                    profile!,
                    'config',
                    'cloudflare',
                    'native',
                    'keyring',
                    'node_modules',
                    '@napi-rs',
                    'keyring',
                    'package.json'
                ),
                'utf8'
            )
        ).toBe('{"version":"1.3.0"}');
        await cli.dispose();
        expect(readdirSync(root)).toEqual(['native-keyring']);
        expect(readFileSync(fixture, 'utf8')).toBe('{"version":"1.3.0"}');
    });

    it('rejects a changed canonical profile path before deleting unrelated files and can retry safely', async () => {
        const cli = createCloudflareSetupCli(
            { node: 'unused-node', entry: 'unused-entry' },
            root,
            jest.fn()
        );
        const profile = readdirSync(root).find((name) =>
            name.startsWith('cloudflare-setup-')
        );
        expect(profile).toBeDefined();
        const unrelated = join(root, 'unrelated');
        mkdirSync(unrelated);
        const sentinel = join(unrelated, 'keep.txt');
        writeFileSync(sentinel, 'must not delete');
        const canonicalRoot = realpathSync(root);
        const canonicalUnrelated = realpathSync(unrelated);
        // Emulate the canonical resolution of a swapped directory link
        // without requiring junction/symlink privileges on Windows CI.
        jest.mocked(realpathSync)
            .mockReturnValueOnce(canonicalRoot)
            .mockReturnValueOnce(canonicalUnrelated);
        await expect(cli.dispose()).rejects.toMatchObject({
            reason: 'local-files',
        });
        expect(readdirSync(root)).toContain(profile);
        expect(readFileSync(sentinel, 'utf8')).toBe('must not delete');
        await cli.dispose();
        expect(readdirSync(root)).toEqual(['unrelated']);
        expect(readFileSync(sentinel, 'utf8')).toBe('must not delete');
    });
    it('reports missing executable without leaking a path', async () => {
        const cli = createCloudflareSetupCli(
            {
                node: join(root, 'missing-node'),
                entry: join(root, 'missing.js'),
            },
            root,
            jest.fn()
        );
        await expect(
            cli.request(['status'], new AbortController().signal)
        ).rejects.toMatchObject({
            reason: 'command-failed',
            message: 'Cloudflare CLI: command-failed',
        });
        await cli.dispose();
        expect(readdirSync(root)).toEqual([]);
    });
});
