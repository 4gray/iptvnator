import { EventEmitter } from 'node:events';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { app, ipcMain, safeStorage } from 'electron';
import { getIptvnatorDataRoot } from '@iptvnator/shared/database/path-utils';
import { HOSTED_CLOUDFLARE_CONTROL } from '@iptvnator/shared/interfaces';
import {
    registerHostedCloudflareEvents,
    shutdownHostedCloudflare,
    stopHostedCloudflare,
} from './hosted-cloudflare.service';

jest.mock('electron', () => ({
    app: { isPackaged: true },
    ipcMain: { handle: jest.fn() },
    safeStorage: {
        isEncryptionAvailable: jest.fn(() => true),
        getSelectedStorageBackend: jest.fn(() => 'kwallet'),
        encryptString: jest.fn((s: string) => Buffer.from(`encrypted:${s}`)),
        decryptString: jest.fn((b: Buffer) =>
            b.toString().replace('encrypted:', '')
        ),
    },
}));
jest.mock('node:child_process', () => ({ spawn: jest.fn() }));
jest.mock('@iptvnator/shared/database/path-utils', () => ({
    getIptvnatorDataRoot: jest.fn(),
}));
// The executable availability check is independent of the credential file.
jest.mock('node:fs', () => ({
    ...jest.requireActual('node:fs'),
    existsSync: jest.fn((p: string) =>
        p.includes('cloudflared')
            ? true
            : jest.requireActual('node:fs').existsSync(p)
    ),
}));

describe('hosted Cloudflare connector', () => {
    let dir: string;
    let ingress: boolean;
    const frame = {};
    const sender = { mainFrame: frame };
    const event = { sender, senderFrame: frame };
    const token = 'synthetic_test_token_123456';
    const invoke = (command: unknown, context = event) => {
        const handler = jest
            .mocked(ipcMain.handle)
            .mock.calls.find(
                ([channel]) => channel === HOSTED_CLOUDFLARE_CONTROL
            )![1];
        return handler(context as never, command);
    };
    beforeEach(() => {
        Object.defineProperty(process, 'resourcesPath', {
            value: tmpdir(),
            configurable: true,
        });
        dir = mkdtempSync(join(tmpdir(), 'iptv-connector-'));
        jest.mocked(getIptvnatorDataRoot).mockReturnValue(dir);
        jest.mocked(ipcMain.handle).mockClear();
        jest.mocked(spawn).mockReset();
        jest.mocked(safeStorage.isEncryptionAvailable).mockReturnValue(true);
        ingress = true;
        registerHostedCloudflareEvents(
            () => ({ webContents: sender }) as never,
            () => ingress,
            (operation) => Promise.resolve().then(operation)
        );
    });
    afterEach(() => {
        stopHostedCloudflare();
        rmSync(dir, { recursive: true, force: true });
    });
    it('rejects untrusted frames and missing ingress', async () => {
        expect(() => invoke('status', { sender, senderFrame: {} })).toThrow();
        ingress = false;
        await expect(invoke({ start: true, token })).rejects.toThrow('ingress');
        expect(spawn).not.toHaveBeenCalled();
    });
    it('encrypts the token, keeps it out of arguments, and stops on request', async () => {
        const processChild = Object.assign(new EventEmitter(), {
            kill: jest.fn(),
        });
        jest.mocked(spawn).mockImplementationOnce(() => {
            queueMicrotask(() => processChild.emit('spawn'));
            return processChild as never;
        });
        process.env.TUNNEL_LOGFILE = 'synthetic-log';
        process.env.TUNNEL_LOGLEVEL = 'debug';
        process.env.TUNNEL_TOKEN_FILE = 'synthetic-token-file';
        const result = await invoke({ start: true, token });
        delete process.env.TUNNEL_LOGFILE;
        delete process.env.TUNNEL_LOGLEVEL;
        delete process.env.TUNNEL_TOKEN_FILE;
        expect(result).toMatchObject({ state: 'running', savedToken: true });
        const [, args, options] = jest.mocked(spawn).mock.calls.at(-1)!;
        expect(args).toEqual([
            'tunnel',
            '--config',
            join(dir, 'hosted-server', 'cloudflare-config.yml'),
            '--no-autoupdate',
            '--metrics',
            '127.0.0.1:0',
            '--loglevel',
            'info',
            'run',
        ]);
        expect(
            readFileSync(
                join(dir, 'hosted-server', 'cloudflare-config.yml'),
                'utf8'
            )
        ).toBe('{}\n');
        expect(options?.env).not.toHaveProperty('TUNNEL_LOGFILE');
        expect(options?.env).not.toHaveProperty('TUNNEL_LOGLEVEL');
        expect(options?.env).not.toHaveProperty('TUNNEL_TOKEN_FILE');
        expect(options).toMatchObject({
            env: { TUNNEL_TOKEN: token },
            stdio: ['ignore', 'ignore', 'pipe'],
            windowsHide: true,
        });
        expect(
            readFileSync(
                join(dir, 'hosted-server', 'cloudflare-token.enc'),
                'utf8'
            )
        ).toBe(`encrypted:${token}`);
        expect(await invoke('stop')).toMatchObject({ state: 'stopping' });
        processChild.emit('exit', 0);
        expect(await invoke('status')).toMatchObject({ state: 'stopped' });
        expect(await invoke('forget')).toMatchObject({ savedToken: false });
    });
    it('only reports edge readiness after a live child announces its loopback metrics port and /ready returns 200', async () => {
        const stderr = new EventEmitter();
        const processChild = Object.assign(new EventEmitter(), {
            kill: jest.fn(),
            stderr,
        });
        jest.mocked(spawn).mockImplementationOnce(() => {
            queueMicrotask(() => processChild.emit('spawn'));
            return processChild as never;
        });
        const probe = jest.spyOn(globalThis, 'fetch');
        try {
            expect(await invoke({ start: true, token })).toMatchObject({
                state: 'running',
                ready: null,
            });
            stderr.emit(
                'data',
                'Starting metrics server on 0.0.0.0:1234/metrics\n'
            );
            expect(await invoke('status')).toMatchObject({ ready: null });
            expect(probe).not.toHaveBeenCalled();
            stderr.emit('data', 'Starting metrics server on 127.0.0.');
            stderr.emit('data', '1:20242/metrics\n' + 'x'.repeat(6000));
            probe.mockResolvedValueOnce(new Response(null, { status: 503 }));
            expect(await invoke('status')).toMatchObject({ ready: false });
            probe.mockResolvedValueOnce(new Response(null, { status: 200 }));
            expect(await invoke('status')).toMatchObject({ ready: true });
            expect(probe).toHaveBeenLastCalledWith(
                'http://127.0.0.1:20242/ready',
                expect.objectContaining({ redirect: 'error' })
            );
            probe.mockResolvedValueOnce(new Response(null, { status: 503 }));
            expect(await invoke('status')).toMatchObject({ ready: false });
            processChild.emit('exit', 1);
            expect(await invoke('status')).toMatchObject({
                state: 'error',
                ready: false,
            });
        } finally {
            probe.mockRestore();
            processChild.emit('exit', 0);
        }
    });

    it.each(['text', 'json'])(
        'probes the exact owned %s announcement over real loopback HTTP',
        async (format) => {
            let responseStatus = 200;
            let requests = 0;
            const server = createServer((request, response) => {
                expect(request.url).toBe('/ready');
                requests++;
                response.writeHead(responseStatus).end();
            });
            await new Promise<void>((resolve) =>
                server.listen(0, '127.0.0.1', resolve)
            );
            const port = (server.address() as { port: number }).port;
            const stderr = new EventEmitter();
            const processChild = Object.assign(new EventEmitter(), {
                kill: jest.fn(),
                stderr,
            });
            jest.mocked(spawn).mockImplementationOnce(() => {
                queueMicrotask(() => processChild.emit('spawn'));
                return processChild as never;
            });
            try {
                await invoke({ start: true, token });
                stderr.emit(
                    'data',
                    'Starting metrics server on 127.0.0.1:65536/metrics\n'
                );
                stderr.emit(
                    'data',
                    'Starting metrics server on 127.0.0.1:0/metrics\n'
                );
                stderr.emit(
                    'data',
                    'Starting metrics server on 127.0.0.1:1234/metrics/other\n'
                );
                stderr.emit(
                    'data',
                    'Starting metrics server on 0.0.0.0:1234/metrics\n'
                );
                stderr.emit(
                    'data',
                    JSON.stringify({
                        other: `Starting metrics server on 127.0.0.1:${port}/metrics`,
                    }) + '\n'
                );
                expect(await invoke('status')).toMatchObject({ ready: null });
                expect(requests).toBe(0);
                const message = `Starting metrics server on 127.0.0.1:${port}/metrics`;
                // Neither a broken JSON record nor the plausible tail of an
                // oversized record split across chunks may activate a probe.
                stderr.emit('data', '{"message": ' + message + '\n');
                stderr.emit('data', 'x'.repeat(4097));
                stderr.emit('data', ' ');
                stderr.emit('data', message + '\n');
                expect(await invoke('status')).toMatchObject({ ready: null });
                expect(requests).toBe(0);
                const line =
                    format === 'json'
                        ? JSON.stringify({ level: 'info', message })
                        : '2026-12-24T22:00:00Z INF ' + message;
                stderr.emit(
                    'data',
                    'x'.repeat(6000) + '\n' + line.slice(0, 20)
                );
                stderr.emit('data', line.slice(20) + '\n' + 'y'.repeat(6000));
                expect(await invoke('status')).toMatchObject({ ready: true });
                responseStatus = 503;
                expect(await invoke('status')).toMatchObject({ ready: false });
                expect(requests).toBe(2);
                processChild.emit('exit', 1);
                stderr.emit('data', line + '\n');
                expect(await invoke('status')).toMatchObject({
                    state: 'error',
                    ready: false,
                });
                expect(requests).toBe(2);
            } finally {
                processChild.emit('exit', 0);
                await new Promise<void>((resolve) =>
                    server.close(() => resolve())
                );
            }
        }
    );
    it('retries an exited connector with the saved token without stopping the server', async () => {
        const first = Object.assign(new EventEmitter(), { kill: jest.fn() });
        const second = Object.assign(new EventEmitter(), { kill: jest.fn() });
        for (const proc of [first, second]) {
            jest.mocked(spawn).mockImplementationOnce(() => {
                queueMicrotask(() => proc.emit('spawn'));
                return proc as never;
            });
        }
        await invoke({ start: true, token });
        first.emit('exit', 1);
        expect(await invoke('status')).toMatchObject({
            state: 'error',
            savedToken: true,
        });
        expect(await invoke({ start: true })).toMatchObject({
            state: 'running',
            savedToken: true,
            ready: null,
        });
        expect(jest.mocked(spawn).mock.calls[1][2]?.env).toMatchObject({
            TUNNEL_TOKEN: token,
        });
        expect(first.kill).not.toHaveBeenCalled();
        expect(second.kill).not.toHaveBeenCalled();
        second.emit('exit', 0);
    });

    it('reads the status without touching the keychain off Linux', async () => {
        const platform = process.platform;
        try {
            for (const name of ['darwin', 'win32']) {
                Object.defineProperty(process, 'platform', { value: name });
                jest.mocked(safeStorage.isEncryptionAvailable).mockClear();
                expect(await invoke('status')).toMatchObject({
                    secureStorage: true,
                });
                expect(
                    safeStorage.isEncryptionAvailable
                ).not.toHaveBeenCalled();
            }
            Object.defineProperty(process, 'platform', { value: 'linux' });
            jest.mocked(safeStorage.isEncryptionAvailable).mockReturnValue(
                false
            );
            expect(await invoke('status')).toMatchObject({
                secureStorage: false,
            });
        } finally {
            Object.defineProperty(process, 'platform', { value: platform });
        }
    });
    it('refuses credential storage when encryption is unavailable', async () => {
        jest.mocked(safeStorage.isEncryptionAvailable).mockReturnValue(false);
        await expect(invoke({ start: true, token })).rejects.toThrow(
            'Secure credential'
        );
    });
    it('clears an old process error when stopped', async () => {
        const processChild = Object.assign(new EventEmitter(), {
            kill: jest.fn(),
        });
        jest.mocked(spawn).mockImplementationOnce(() => {
            queueMicrotask(() =>
                processChild.emit('error', new Error('synthetic failure'))
            );
            return processChild as never;
        });
        expect(await invoke({ start: true, token })).toMatchObject({
            state: 'error',
        });
        expect(await invoke('stop')).toMatchObject({ state: 'stopped' });
    });
    it('reports a missing bundled executable', async () => {
        const packaging = jest.replaceProperty(app, 'isPackaged', false);
        try {
            expect(await invoke('status')).toMatchObject({
                state: 'unavailable',
            });
            await expect(invoke({ start: true, token })).rejects.toThrow(
                'unavailable'
            );
        } finally {
            packaging.restore();
        }
    });

    it('reuses encrypted credentials and waits for the connector to close on shutdown', async () => {
        const child = Object.assign(new EventEmitter(), { kill: jest.fn() });
        jest.mocked(spawn).mockImplementation(() => {
            queueMicrotask(() => child.emit('spawn'));
            return child as never;
        });
        await expect(invoke({ start: true })).rejects.toThrow(
            'Saved tunnel token'
        );
        await expect(invoke({ start: true, token: 123 })).rejects.toThrow(
            'Invalid tunnel token'
        );
        await expect(invoke({ start: true, token: 'short' })).rejects.toThrow(
            'Invalid tunnel token'
        );
        await expect(invoke('unknown')).rejects.toThrow(
            'Invalid connector command'
        );
        await invoke({ start: true, token });
        await expect(invoke('forget')).rejects.toThrow(
            'Stop the connector first'
        );
        await expect(invoke({ start: true })).rejects.toThrow(
            'already running'
        );
        const shutdown = shutdownHostedCloudflare();
        expect(child.kill).toHaveBeenCalledTimes(1);
        child.emit('exit', 0);
        child.emit('close', 0);
        await expect(shutdown).resolves.toBeUndefined();

        await invoke({ start: true });
        expect(safeStorage.decryptString).toHaveBeenCalledWith(
            Buffer.from(`encrypted:${token}`)
        );
        expect(jest.mocked(spawn).mock.lastCall?.[2]).toMatchObject({
            env: { TUNNEL_TOKEN: token },
        });
        child.emit('exit', 1);
        expect(await invoke('status')).toMatchObject({ state: 'error' });
        await expect(shutdownHostedCloudflare()).resolves.toBeUndefined();
    });

    it('reports a synchronous spawn failure without leaving an active connector', async () => {
        jest.mocked(spawn).mockImplementationOnce(() => {
            throw new Error('synthetic spawn failure');
        });
        await expect(invoke({ start: true, token })).resolves.toMatchObject({
            state: 'error',
        });
        await expect(invoke('forget')).resolves.toMatchObject({
            savedToken: false,
        });
    });
});
