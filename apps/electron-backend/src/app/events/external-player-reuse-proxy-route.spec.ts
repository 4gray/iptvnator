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

import { EventEmitter } from 'events';
import { type ChildProcess } from 'child_process';
import { VlcReusableProcess } from './vlc-reusable-process';
import { MpvReusableProcess } from './mpv-reusable-process';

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

// A reused player keeps the --http-proxy it launched with, so the session
// service must replace it when the active player proxy route changes.
describe('reusable player proxy-route tracking', () => {
    it('VLC: a changed route is reported only while a process is retained', () => {
        const reusable = new VlcReusableProcess();
        const proc = createMockChildProcess();
        expect(reusable.proxyRouteChanged('http://127.0.0.1:43210')).toBe(
            false
        );
        reusable.track(proc, 43210, 'session-1', 'http://127.0.0.1:43210');
        expect(reusable.proxyRouteChanged('http://127.0.0.1:43210')).toBe(
            false
        );
        expect(reusable.proxyRouteChanged(null)).toBe(true);
        reusable.clear(proc);
        expect(reusable.proxyRouteChanged(null)).toBe(false);
    });

    it('MPV: a changed route is reported only while a process is retained', () => {
        const reusable = new MpvReusableProcess();
        const proc = createMockChildProcess();
        expect(reusable.proxyRouteChanged('http://127.0.0.1:43210')).toBe(
            false
        );
        reusable.track(
            proc,
            '/tmp/mpv.sock',
            'session-1',
            null,
            'http://127.0.0.1:43210'
        );
        expect(reusable.proxyRouteChanged('http://127.0.0.1:43210')).toBe(
            false
        );
        expect(reusable.proxyRouteChanged(null)).toBe(true);
        reusable.clear(proc);
        expect(reusable.proxyRouteChanged(null)).toBe(false);
    });
});
