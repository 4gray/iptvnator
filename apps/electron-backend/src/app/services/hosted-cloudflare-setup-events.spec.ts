import { app, ipcMain, shell, type IpcMainInvokeEvent } from 'electron';
import { registerHostedCloudflareSetup } from './hosted-cloudflare-setup-events';
import { HostedCloudflareSetupBroker } from './hosted-cloudflare-setup-broker';
import {
    createCloudflareSetupCli,
    resolveCloudflareCliBundle,
} from './cloudflare-setup-cli';
import { join } from 'node:path';

jest.mock('electron', () => ({
    app: { once: jest.fn(), quit: jest.fn() },
    ipcMain: { handle: jest.fn() },
    shell: { openExternal: jest.fn() },
}));
jest.mock('./hosted-server-files', () => ({
    hostedDataDir: () => 'test-root',
}));
jest.mock('./cloudflare-setup-diagnostic', () => ({
    createCloudflareSetupDiagnosticStore: () => ({
        write: jest.fn(),
        read: jest.fn(),
    }),
}));
jest.mock('./hosted-cloudflare-setup-broker');
jest.mock('./cloudflare-setup-cli');

describe('Cloudflare setup IPC admission', () => {
    const command = jest.fn();
    const blockedHost = jest.fn();
    const cancel = jest.fn(async () => undefined);
    const sender = jest.fn();
    let stopped = true;
    let active = false;
    const event = {} as IpcMainInvokeEvent;

    beforeEach(() => {
        jest.clearAllMocks();
        stopped = true;
        active = false;
        jest.mocked(HostedCloudflareSetupBroker).mockImplementation(
            () =>
                ({
                    command,
                    blockedHost,
                    cancel,
                    get hasActiveSetup() {
                        return active;
                    },
                }) as unknown as HostedCloudflareSetupBroker
        );
        registerHostedCloudflareSetup(sender, () => stopped, jest.fn());
    });

    function invoke(value: unknown) {
        const handle = jest.mocked(ipcMain.handle).mock.calls[0][1];
        return handle(event, value);
    }

    it('checks sender and admits only bounded command shapes', () => {
        invoke({ action: 'status' });
        invoke({ action: 'cancel' });
        expect(sender).toHaveBeenCalledWith(event);
        expect(command.mock.calls).toEqual([
            [{ action: 'status' }],
            [{ action: 'cancel' }],
        ]);
        for (const invalid of [
            null,
            1,
            {},
            { action: 'other' },
            { action: 'account', id: 1 },
            { action: 'tunnel', id: 'x'.repeat(37) },
            { action: 'connect', origin: 'x'.repeat(513) },
        ]) {
            expect(() => invoke(invalid)).toThrow(
                'Invalid Cloudflare setup command'
            );
        }
        stopped = false;
        invoke({ action: 'begin' });
        expect(blockedHost).toHaveBeenCalledTimes(1);
        stopped = true;
        invoke({ action: 'begin' });
        invoke({ action: 'account', id: 'account' });
        invoke({ action: 'tunnel', id: 'tunnel' });
        invoke({
            action: 'connect',
            origin: 'https://example.test',
            certificatePath: '/cert',
            keyPath: '/key',
        });
        invoke({
            action: 'connect',
            origin: 'https://example.test',
            certificatePath: 1,
            keyPath: 'x'.repeat(4097),
        });
        invoke({ action: 'connect', origin: 'https://example.test' });
        expect(command.mock.calls.slice(2)).toEqual([
            [{ action: 'begin' }],
            [{ action: 'account', id: 'account' }],
            [{ action: 'tunnel', id: 'tunnel' }],
            [
                {
                    action: 'connect',
                    origin: 'https://example.test',
                    certificatePath: '/cert',
                    keyPath: '/key',
                },
            ],
            [
                {
                    action: 'connect',
                    origin: 'https://example.test',
                    certificatePath: undefined,
                    keyPath: undefined,
                },
            ],
            [
                {
                    action: 'connect',
                    origin: 'https://example.test',
                    certificatePath: undefined,
                    keyPath: undefined,
                },
            ],
        ]);
    });

    it('requires the pinned bundle and uses only owner-managed paths', () => {
        const [available, create, , tls] = jest.mocked(
            HostedCloudflareSetupBroker
        ).mock.calls[0];
        expect(available()).toBe(false);
        expect(() => create()).toThrow('Cloudflare setup bundle unavailable');
        const pinned = { node: 'pinned-node', entry: 'pinned-cli' };
        jest.mocked(resolveCloudflareCliBundle).mockReturnValue(pinned);
        expect(available()).toBe(true);
        create();
        expect(createCloudflareSetupCli).toHaveBeenCalledWith(
            pinned,
            join('test-root', 'cloudflare-authorization'),
            expect.any(Function)
        );
        const open = jest.mocked(createCloudflareSetupCli).mock.calls[0][2];
        void open('https://example.test/authorize');
        expect(shell.openExternal).toHaveBeenCalledWith(
            'https://example.test/authorize'
        );
        expect(tls()).toEqual({
            certificatePath: join(
                'test-root',
                'tunnel-origin-tls',
                'origin-cert.pem'
            ),
            keyPath: join('test-root', 'tunnel-origin-tls', 'origin-key.pem'),
        });
    });
    it('prevents quitting while an active setup is being cancelled', async () => {
        const listener = jest.mocked(app.once).mock.calls[0][1] as (event: {
            preventDefault: () => void;
        }) => void;
        const preventDefault = jest.fn();
        listener({ preventDefault });
        expect(cancel).not.toHaveBeenCalled();
        active = true;
        listener({ preventDefault });
        expect(preventDefault).toHaveBeenCalledTimes(1);
        expect(cancel).toHaveBeenCalledTimes(1);
        await Promise.resolve();
        await Promise.resolve();
        expect(app.quit).toHaveBeenCalledTimes(1);
    });
});
