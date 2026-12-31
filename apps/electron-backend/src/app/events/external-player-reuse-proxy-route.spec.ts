jest.mock('electron', () => ({ ipcMain: { handle: jest.fn() } }));
jest.mock('child_process', () => ({ spawn: jest.fn() }));
jest.mock('net', () => ({
    createConnection: jest.fn(),
    createServer: jest.fn(),
}));
jest.mock('../app', () => ({
    __esModule: true,
    default: { mainWindow: null },
}));
jest.mock('../services/store.service', () => ({
    VLC_PLAYER_ARGUMENTS: 'VLC_PLAYER_ARGUMENTS',
    VLC_PLAYER_PATH: 'VLC_PLAYER_PATH',
    VLC_REUSE_INSTANCE: 'VLC_REUSE_INSTANCE',
    MPV_PLAYER_ARGUMENTS: 'MPV_PLAYER_ARGUMENTS',
    MPV_PLAYER_PATH: 'MPV_PLAYER_PATH',
    MPV_REUSE_INSTANCE: 'MPV_REUSE_INSTANCE',
    store: { get: jest.fn(), set: jest.fn() },
}));

jest.mock('../services/proxy-bridge.service', () => ({
    getPlayerProxyUrl: jest.fn(),
}));

import { spawn, type ChildProcess } from 'child_process';
import { EventEmitter } from 'events';
import { createConnection, createServer } from 'net';
import { getPlayerProxyUrl } from '../services/proxy-bridge.service';
import { store } from '../services/store.service';
import { openMpvPlayer, shutdownMpvSession } from './mpv-session.service';
import { openVlcPlayer, shutdownVlcSession } from './vlc-session.service';

const spawnMock = spawn as unknown as jest.Mock;
const route = getPlayerProxyUrl as jest.Mock;

function createMockChildProcess(): ChildProcess {
    return Object.assign(new EventEmitter(), {
        exitCode: null,
        killed: false,
        kill: jest.fn(() => true),
        signalCode: null,
        stderr: null,
        stdout: null,
        unref: jest.fn(),
    }) as unknown as ChildProcess;
}

/** Let the launch run until it waits for the player. */
async function settle(): Promise<void> {
    for (let turn = 0; turn < 10; turn += 1) {
        await new Promise<void>((resolve) => setImmediate(resolve));
    }
}

// A retained player keeps the proxy it launched with. A new route must replace
// it, and the replacement may start only after the old process has exited.
describe.each([
    { player: 'MPV', open: openMpvPlayer, shutdown: shutdownMpvSession },
    { player: 'VLC', open: openVlcPlayer, shutdown: shutdownVlcSession },
])('$player retained across a proxy change', ({ open, shutdown }) => {
    beforeEach(() => {
        jest.clearAllMocks();
        jest.spyOn(console, 'error').mockImplementation();
        route.mockReturnValue('http://127.0.0.1:43210');
        (store.get as jest.Mock).mockImplementation(
            (key: string, fallback?: unknown) =>
                key.endsWith('REUSE_INSTANCE')
                    ? true
                    : key.endsWith('PATH')
                      ? '/usr/bin/player'
                      : fallback
        );
        (createServer as unknown as jest.Mock).mockImplementation(() => ({
            unref: jest.fn(),
            on: jest.fn(),
            listen: (_port: number, _host: string, cb: () => void) => cb(),
            address: () => ({ port: 43210 }),
            close: (cb?: () => void) => cb?.(),
        }));
        (createConnection as unknown as jest.Mock).mockImplementation(() => {
            const socket = Object.assign(new EventEmitter(), {
                write: jest.fn(),
                end: jest.fn(),
                destroy: jest.fn(),
            });
            setImmediate(() => socket.emit('error', new Error('no socket')));
            return socket;
        });
    });
    afterEach(() => {
        shutdown();
        jest.restoreAllMocks();
    });

    it('opens the next stream in a new process once the old one is gone', async () => {
        const retained = createMockChildProcess();
        spawnMock.mockReturnValueOnce(retained);
        const first = open({ title: 'First', url: 'https://example.com/1.ts' });
        await settle();
        retained.emit('spawn');
        await first;

        route.mockReturnValue(null);
        const fresh = createMockChildProcess();
        spawnMock.mockReturnValueOnce(fresh);
        const second = open({
            title: 'Second',
            url: 'https://example.com/2.ts',
        });
        await settle();
        expect(retained.kill).toHaveBeenCalledTimes(1);
        expect(spawnMock).toHaveBeenCalledTimes(1);

        Object.defineProperty(retained, 'exitCode', { value: 0 });
        retained.emit('exit', 0);
        await settle();
        expect(spawnMock).toHaveBeenCalledTimes(2);
        fresh.emit('spawn');
        await expect(second).resolves.toMatchObject({ title: 'Second' });
    });
});
