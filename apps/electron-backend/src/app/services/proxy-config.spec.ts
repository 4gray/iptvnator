import { mkdtempSync, rmSync, writeFileSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { safeStorage } from 'electron';
import { getIptvnatorDataRoot } from '@iptvnator/shared/database/path-utils';
import {
    proxyPasswordIsSet,
    readProxyConfig,
    readProxyConfigError,
    readProxyMode,
    readResolvedProxy,
    resolveProxyConfig,
    writeProxyConfig,
} from './proxy-config';

jest.mock('electron', () => ({
    safeStorage: {
        isEncryptionAvailable: jest.fn(() => true),
        encryptString: jest.fn((value: string) =>
            Buffer.from(`protected:${value}`)
        ),
        decryptString: jest.fn((value: Buffer) =>
            value.toString().slice('protected:'.length)
        ),
    },
}));
jest.mock('@iptvnator/shared/database/path-utils', () => ({
    getIptvnatorDataRoot: jest.fn(),
}));

describe('proxy-config store', () => {
    let directory: string;

    beforeEach(() => {
        directory = mkdtempSync(join(tmpdir(), 'iptvnator-proxy-config-'));
        (getIptvnatorDataRoot as jest.Mock).mockReturnValue(directory);
        (safeStorage.isEncryptionAvailable as jest.Mock).mockReturnValue(true);
    });

    afterEach(() => {
        rmSync(directory, { recursive: true, force: true });
        jest.clearAllMocks();
    });

    it('returns null when nothing is stored', () => {
        expect(readProxyConfig()).toBeNull();
        expect(readResolvedProxy()).toBeNull();
        expect(proxyPasswordIsSet()).toBe(false);
    });

    it('persists a manual proxy and never reads the password back', () => {
        writeProxyConfig({
            mode: 'manual',
            url: 'http://proxy.test:8080',
            username: 'alice',
            password: 'secret',
            bypass: ['localhost'],
        });

        const config = readProxyConfig();
        expect(config).toMatchObject({
            mode: 'manual',
            url: 'http://proxy.test:8080',
            username: 'alice',
            bypass: ['localhost'],
        });
        expect(
            (config as unknown as Record<string, unknown>).password
        ).toBeUndefined();
        expect(proxyPasswordIsSet()).toBe(true);

        const resolved = readResolvedProxy();
        expect(resolved).toEqual({
            url: 'http://proxy.test:8080/',
            username: 'alice',
            password: 'secret',
            bypass: ['localhost'],
        });
    });

    it('normalizes socks and socks5 to socks5h for remote DNS', () => {
        writeProxyConfig({ mode: 'manual', url: 'socks5://127.0.0.1:1080' });
        expect(readResolvedProxy()?.url).toBe('socks5h://127.0.0.1:1080');
    });

    it('keeps the stored password when a later write omits it', () => {
        writeProxyConfig({
            mode: 'manual',
            url: 'http://proxy.test:8080',
            password: 'secret',
        });
        writeProxyConfig({
            mode: 'manual',
            url: 'http://proxy.test:8080',
            username: 'bob',
        });
        expect(readResolvedProxy()?.password).toBe('secret');
        expect(readResolvedProxy()?.username).toBe('bob');
    });

    it('clears the password when a write passes an empty string', () => {
        writeProxyConfig({
            mode: 'manual',
            url: 'http://proxy.test:8080',
            password: 'secret',
        });
        writeProxyConfig({
            mode: 'manual',
            url: 'http://proxy.test:8080',
            password: '',
        });
        expect(proxyPasswordIsSet()).toBe(false);
    });

    it('resolves off and system to no proxy', () => {
        writeProxyConfig({ mode: 'off' });
        expect(readResolvedProxy()).toBeNull();
        writeProxyConfig({ mode: 'system' });
        expect(readResolvedProxy()).toBeNull();
    });

    it('rejects an unsupported scheme and credentials in the URL', () => {
        expect(() =>
            writeProxyConfig({ mode: 'manual', url: 'ftp://proxy.test:21' })
        ).toThrow('PROXY.INVALID_SCHEME');
        expect(() =>
            writeProxyConfig({
                mode: 'manual',
                url: 'http://user:pass@proxy.test:8080',
            })
        ).toThrow('PROXY.CREDENTIALS_IN_URL');
    });

    it('refuses to store a password when encryption is unavailable', () => {
        (safeStorage.isEncryptionAvailable as jest.Mock).mockReturnValue(false);
        expect(() =>
            writeProxyConfig({
                mode: 'manual',
                url: 'http://proxy.test:8080',
                password: 'secret',
            })
        ).toThrow('PROXY.ENCRYPTION_UNAVAILABLE');
    });

    it('resolveProxyConfig takes the stored password for the same URL', () => {
        writeProxyConfig({
            mode: 'manual',
            url: 'socks5://127.0.0.1:1080',
            password: 'secret',
        });
        const resolved = resolveProxyConfig({
            mode: 'manual',
            url: 'socks5://127.0.0.1:1080',
            username: 'carol',
        });
        expect(resolved).toEqual({
            url: 'socks5h://127.0.0.1:1080',
            username: 'carol',
            password: 'secret',
            bypass: [],
        });
    });

    it('re-reads after an external edit changes the file', () => {
        writeProxyConfig({ mode: 'off' });
        expect(readProxyConfig()?.mode).toBe('off');
        // Simulate another process writing a different mode. Force a distinct
        // mtime so the test does not depend on sub-millisecond write timing.
        const file = join(directory, 'proxy.json');
        writeFileSync(file, JSON.stringify({ mode: 'system' }));
        const future = new Date(Date.now() + 5000);
        utimesSync(file, future, future);
        expect(readProxyConfig()?.mode).toBe('system');
    });

    // A damaged proxy.json must not brick startup: the resolve paths return
    // null (never throw, never a silent switch to direct) and the reason is
    // surfaced so the Proxy section can show it and save over the file
    // (issue #153, point 2).
    it('reports a corrupt proxy.json without throwing and resolves to no proxy', () => {
        writeFileSync(
            join(directory, 'proxy.json'),
            '{ this is not valid json'
        );

        expect(() => readProxyConfig()).not.toThrow();
        expect(readProxyConfig()).toBeNull();
        expect(readResolvedProxy()).toBeNull();
        // The user may have chosen a manual proxy, so nothing may go around it.
        expect(readProxyMode()).toBe('blocked');
        expect(readProxyConfigError()).toBe('PROXY.INCOMPATIBLE');
    });

    it('reports an incompatible file (valid JSON, unknown mode) as an error', () => {
        writeFileSync(
            join(directory, 'proxy.json'),
            JSON.stringify({ mode: 'bogus' })
        );

        expect(readProxyConfig()).toBeNull();
        expect(readProxyConfigError()).toBe('PROXY.INCOMPATIBLE');
    });

    it.each([[[null]], ['localhost'], [{}]])(
        'blocks requests when the saved bypass list is %j',
        (bypass) => {
            writeFileSync(
                join(directory, 'proxy.json'),
                JSON.stringify({
                    mode: 'manual',
                    url: 'http://proxy.example:8080',
                    bypass,
                })
            );

            expect(readProxyConfigError()).toBe('PROXY.INCOMPATIBLE');
            expect(readProxyMode()).toBe('blocked');
        }
    );

    it('saves over a damaged proxy.json to repair it', () => {
        writeFileSync(join(directory, 'proxy.json'), 'not json at all');
        expect(readProxyConfigError()).toBe('PROXY.INCOMPATIBLE');

        expect(() => writeProxyConfig({ mode: 'off' })).not.toThrow();
        expect(readProxyConfig()?.mode).toBe('off');
        expect(readProxyConfigError()).toBeNull();
        expect(readProxyMode()).toBe('off');
    });

    it('does not block requests when no proxy.json exists', () => {
        expect(readProxyConfigError()).toBeNull();
        expect(readProxyMode()).toBe('system');
    });
});
