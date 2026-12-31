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

import { EventEmitter } from 'events';
import { type ChildProcess } from 'child_process';
import { getPlayerProxyUrl } from '../services/proxy-bridge.service';
import { externalPlayerProcessTeardownGate } from './external-player-process';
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

// A reused player keeps the proxy it launched with, so the session service must
// replace it when the active player proxy route changes.
describe.each([
    {
        player: 'VLC',
        create: () => {
            const reusable = new VlcReusableProcess();
            return {
                reusable,
                track: (proc: ChildProcess) =>
                    reusable.track(proc, 43210, 'session-1'),
            };
        },
    },
    {
        player: 'MPV',
        create: () => {
            const reusable = new MpvReusableProcess();
            return {
                reusable,
                track: (proc: ChildProcess) =>
                    reusable.track(proc, '/tmp/mpv.sock', 'session-1', null),
            };
        },
    },
])('$player proxy route of a retained process', ({ create }) => {
    const route = getPlayerProxyUrl as jest.Mock;
    const stopPolling = jest.fn();

    beforeEach(() => {
        stopPolling.mockClear();
        route.mockReturnValue('http://127.0.0.1:43210');
        jest.spyOn(
            externalPlayerProcessTeardownGate,
            'terminate'
        ).mockResolvedValue(undefined);
        jest.spyOn(
            externalPlayerProcessTeardownGate,
            'terminateInBackground'
        ).mockReturnValue(undefined);
    });
    afterEach(() => jest.restoreAllMocks());

    it('keeps the process while the route is the same', () => {
        const { reusable, track } = create();
        track(createMockChildProcess());
        reusable.stopIfProxyRouteChanged(stopPolling);
        expect(reusable.currentSessionId()).toBe('session-1');
        expect(stopPolling).not.toHaveBeenCalled();
    });

    it('stops the process once the route changed', () => {
        const { reusable, track } = create();
        track(createMockChildProcess());
        route.mockReturnValue(null);
        reusable.stopIfProxyRouteChanged(stopPolling);
        expect(reusable.currentSessionId()).toBeNull();
        expect(stopPolling).toHaveBeenCalledWith('session-1');
    });
});
