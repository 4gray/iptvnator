jest.mock('electron', () => ({
    app: { getPath: jest.fn(() => '/tmp'), isPackaged: false },
    ipcMain: { handle: jest.fn() },
}));

import { buildFreshMpvArgs } from './external-player-launch-context';
import { prepareFreshMpvPlayback } from './mpv-ipc-playback';

const SOCKET = '/tmp/iptvnator-mpv-test/ipc';

describe('external MPV idle mode', () => {
    it('lets a one-off MPV exit when its stream ends or fails', () => {
        // With --idle=yes a finished or failed stream left a windowless mpv
        // running and its exit code was never seen (#1736).
        const args = buildFreshMpvArgs(SOCKET, { title: 'Live channel' });

        expect(args).toContain(`--input-ipc-server=${SOCKET}`);
        expect(args).toContain('--idle=once');
        expect(args).not.toContain('--idle=yes');
    });

    it('keeps the reusable MPV instance idling between loads', () => {
        const args = buildFreshMpvArgs(SOCKET, {
            title: 'Live channel',
            keepAlive: true,
        });

        expect(args).toContain('--idle=yes');
        expect(args).not.toContain('--idle=once');
    });

    it('passes no idle mode without an IPC socket', () => {
        const args = buildFreshMpvArgs(null, { title: 'Live channel' });

        expect(args.some((arg) => arg.startsWith('--idle'))).toBe(false);
    });

    it.each([
        [true, true],
        [false, false],
    ])(
        'keeps the process alive only when it is tracked for reuse (%s)',
        (tracksProcess, keepAlive) => {
            const { startupOptions } = prepareFreshMpvPlayback(
                '/usr/bin/mpv',
                SOCKET,
                tracksProcess,
                false,
                false,
                {}
            );

            expect(startupOptions.keepAlive).toBe(keepAlive);
        }
    );
});
