import { once } from 'node:events';
import { PassThrough } from 'node:stream';
import type { ChildProcess } from 'child_process';

const mockSendPlayerErrorNotification = jest.fn();
const mockTrace = jest.fn();
const mockMarkError = jest.fn();

jest.mock('./external-player-runtime', () => ({
    externalPlayerSessions: {
        markError: (...args: unknown[]) => mockMarkError(...args),
    },
    sendPlayerErrorNotification: (...args: unknown[]) =>
        mockSendPlayerErrorNotification(...args),
    traceExternalPlayer: (...args: unknown[]) => mockTrace(...args),
}));

import {
    attachMpvOutputHandlers,
    markMpvExitFailure,
} from './mpv-output-errors';

function fakeProcess() {
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    attachMpvOutputHandlers({ stdout, stderr } as unknown as ChildProcess);
    return { stdout, stderr };
}

describe('MPV output errors', () => {
    let consoleError: jest.SpyInstance;

    beforeEach(() => {
        mockSendPlayerErrorNotification.mockReset();
        mockMarkError.mockReset();
        mockTrace.mockReset();
        consoleError = jest
            .spyOn(console, 'error')
            .mockImplementation(() => undefined);
    });

    afterEach(() => {
        consoleError.mockRestore();
    });

    it('reports an error line on stdout and ignores the status line', () => {
        const { stdout } = fakeProcess();

        stdout.write(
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

    it.each(['stdout', 'stderr'] as const)(
        'ignores status-like digits in ordinary %s output',
        (channel) => {
            const stream = fakeProcess()[channel];
            stream.write('Playing: demo14032.ts\nPlaying: demo14042.ts\n');
            stream.write('Playing: https://media.example.test/404.ts?id=403\n');
            stream.write('Cache: 10.403s (404 KiB)\r');
            stream.write('Playing: error-404.ts\n');
            expect(mockSendPlayerErrorNotification).not.toHaveBeenCalled();
            if (channel === 'stdout') {
                expect(consoleError).not.toHaveBeenCalled();
                expect(mockTrace).toHaveBeenCalledTimes(5);
            }
        }
    );

    it.each(['stdout', 'stderr'] as const)(
        'reports HTTP responses on %s, including across pipe reads',
        (channel) => {
            const stream = fakeProcess()[channel];
            stream.write('[ffmpeg] HTTP 40');
            stream.write('3 Forbidden\r\nHTTP/1.1 404 Not Found\n');
            stream.write('Server returned 403\n');
            expect(mockSendPlayerErrorNotification.mock.calls).toEqual([
                ['MPV', '[ffmpeg] HTTP 403 Forbidden'],
                ['MPV', 'HTTP/1.1 404 Not Found'],
                ['MPV', 'Server returned 403'],
            ]);
        }
    );

    it('logs stderr and reports it when it names an error', () => {
        const { stderr } = fakeProcess();

        stderr.write('HTTP error 403 Forbidden\n');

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

        stderr.write(
            Buffer.from(
                'Failed to open http://user:hunter2@example.com/live/1.ts\n'
            )
        );

        expect(consoleError).toHaveBeenCalled();
        expect(JSON.stringify(consoleError.mock.calls)).not.toContain(
            'hunter2'
        );
    });

    it.each(['stdout', 'stderr'] as const)(
        'redacts split Xtream URLs on %s before logging, tracing or notifying',
        (channel) => {
            const stream = fakeProcess()[channel];
            stream.write('Failed to open https://media.example.test/live/');
            stream.write('demo-account/demo-');
            expect(consoleError).not.toHaveBeenCalled();
            expect(mockTrace).not.toHaveBeenCalled();
            expect(mockSendPlayerErrorNotification).not.toHaveBeenCalled();
            stream.write('value/1.ts\r\n');
            expect(consoleError).toHaveBeenCalled();
            if (channel === 'stdout')
                expect(mockTrace).toHaveBeenCalledTimes(1);
            expect(mockSendPlayerErrorNotification).toHaveBeenCalledTimes(1);
            expect(mockSendPlayerErrorNotification).toHaveBeenCalledWith(
                'MPV',
                expect.stringContaining('Failed to open')
            );
            expect(
                JSON.stringify([
                    consoleError.mock.calls,
                    mockTrace.mock.calls,
                    mockSendPlayerErrorNotification.mock.calls,
                ])
            ).not.toMatch(/demo-account|demo-value/);
        }
    );

    it('keeps the pipes separate and flushes the last UTF-8 line at EOF', async () => {
        const { stdout, stderr } = fakeProcess();
        const line = Buffer.from('Error opening Démo');
        stdout.write(line.subarray(0, -3));
        stderr.write('Connection refused\rHTTP error 403\n');
        const ended = once(stdout, 'end');
        stdout.end(line.subarray(-3));
        await ended;
        expect(mockSendPlayerErrorNotification.mock.calls).toEqual([
            ['MPV', 'Connection refused'],
            ['MPV', 'HTTP error 403'],
            ['MPV', 'Error opening Démo'],
        ]);
    });

    it('discards the entire oversized line including its tail and recovers at the next line', () => {
        const { stderr } = fakeProcess();
        stderr.write('Failed to open ' + 'x'.repeat(65536));
        stderr.write('demo-account/demo-value/1.ts\nConnection refused\n');
        expect(mockSendPlayerErrorNotification.mock.calls).toEqual([
            ['MPV', 'Connection refused'],
        ]);
        expect(JSON.stringify(consoleError.mock.calls)).not.toMatch(
            /demo-|Failed to open/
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
