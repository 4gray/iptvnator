import { EventEmitter } from 'node:events';
import type { ChildProcess } from 'child_process';

const mockSendPlayerErrorNotification = jest.fn();
const mockMarkError = jest.fn();

jest.mock('./external-player-runtime', () => ({
    externalPlayerSessions: {
        markError: (...args: unknown[]) => mockMarkError(...args),
    },
    sendPlayerErrorNotification: (...args: unknown[]) =>
        mockSendPlayerErrorNotification(...args),
    traceExternalPlayer: jest.fn(),
}));

import {
    attachMpvOutputHandlers,
    markMpvExitFailure,
} from './mpv-output-errors';

function fakeProcess() {
    const stdout = new EventEmitter();
    const stderr = new EventEmitter();
    attachMpvOutputHandlers({ stdout, stderr } as unknown as ChildProcess);
    return { stdout, stderr };
}

describe('MPV output errors', () => {
    let consoleError: jest.SpyInstance;

    beforeEach(() => {
        mockSendPlayerErrorNotification.mockReset();
        mockMarkError.mockReset();
        consoleError = jest
            .spyOn(console, 'error')
            .mockImplementation(() => undefined);
    });

    afterEach(() => {
        consoleError.mockRestore();
    });

    it('reports an error line on stdout and ignores the status line', () => {
        const { stdout } = fakeProcess();

        stdout.emit(
            'data',
            Buffer.from('AV: 00:00:01 / 00:10:00\nFailed to open stream\n')
        );

        expect(consoleError).toHaveBeenCalledTimes(1);
        expect(consoleError).toHaveBeenCalledWith(
            '[MPV]',
            'ERROR from stdout:',
            'Failed to open stream'
        );
        expect(mockSendPlayerErrorNotification).toHaveBeenCalledWith(
            'MPV',
            'Failed to open stream'
        );
    });

    it('logs stderr and reports it when it names an error', () => {
        const { stderr } = fakeProcess();

        stderr.emit('data', Buffer.from('HTTP error 403 Forbidden'));

        expect(consoleError).toHaveBeenCalledWith(
            '[MPV]',
            'stderr:',
            'HTTP error 403 Forbidden'
        );
        expect(consoleError).toHaveBeenCalledWith(
            '[MPV]',
            'ERROR:',
            'HTTP error 403 Forbidden'
        );
        expect(mockSendPlayerErrorNotification).toHaveBeenCalledTimes(1);
    });

    it('redacts credentials that mpv prints in a stream URL', () => {
        const { stderr } = fakeProcess();

        stderr.emit(
            'data',
            Buffer.from(
                'Failed to open http://user:hunter2@example.com/live/1.ts'
            )
        );

        expect(JSON.stringify(consoleError.mock.calls)).not.toContain(
            'hunter2'
        );
    });

    it('marks the session failed on an unexpected exit', () => {
        markMpvExitFailure('session-1', 2);

        expect(consoleError).toHaveBeenCalledWith(
            '[MPV]',
            'MPV player closed unexpectedly (exit code: 2)'
        );
        expect(mockMarkError).toHaveBeenCalledWith(
            'session-1',
            'MPV player closed unexpectedly (exit code: 2)',
            { code: 'closed-unexpectedly' }
        );
    });
});
