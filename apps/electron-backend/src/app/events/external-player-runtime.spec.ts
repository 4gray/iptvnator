const send = jest.fn();

jest.mock('../app', () => ({
    __esModule: true,
    default: {
        mainWindow: {
            isDestroyed: () => false,
            webContents: { send: (...args: unknown[]) => send(...args) },
        },
    },
}));

import { readExternalPlayerErrorCode } from '@iptvnator/shared/interfaces';
import {
    buildPlayerStartError,
    classifyPlayerError,
    sendPlayerErrorNotification,
    sendPlaybackPositionUpdate,
    sendExternalPlayerNavigation,
} from './external-player-runtime';

describe('external player error notifications', () => {
    beforeEach(() => send.mockClear());

    it.each([
        ['Failed to open https://example.test/live.m3u8', 'stream-open-failed'],
        ['Protocol not found', 'unsupported-protocol'],
        ['Connection refused', 'connection-failed'],
        ['HTTP error 403 Forbidden', 'access-denied'],
        ['HTTP error 404 Not Found', 'stream-not-found'],
        ['HTTP/2 403', 'access-denied'],
        ['[ffmpeg] HTTP 404', 'stream-not-found'],
        ['Server returned 404', 'stream-not-found'],
        ['HTTP status code: 403', 'access-denied'],
        ['403 Forbidden', 'access-denied'],
        ['404 Not Found', 'stream-not-found'],
        ['error reading 403.ts', null],
        ['HTTP 4040', null],
        ['error opening demo14032.ts: HTTP 404', 'stream-not-found'],
        ['tcp: Timed out', 'timed-out'],
        ['some unrecognised output', null],
    ])('classifies %j as %s', (output, code) => {
        expect(classifyPlayerError(output)).toBe(code);
    });

    it('sends a code and the raw output instead of an English sentence', () => {
        sendPlayerErrorNotification('MPV', 'HTTP error 403 Forbidden');

        expect(send).toHaveBeenCalledWith('player-error', {
            player: 'MPV',
            code: 'access-denied',
            error: 'HTTP error 403 Forbidden',
        });
    });

    it('lets the caller name the code', () => {
        sendPlayerErrorNotification(
            'VLC',
            'VLC player closed unexpectedly (exit code: 1)',
            'closed-unexpectedly'
        );

        expect(send).toHaveBeenCalledWith(
            'player-error',
            expect.objectContaining({ code: 'closed-unexpectedly' })
        );
    });

    it('tags start failures so the renderer can translate the rejection', () => {
        const error = buildPlayerStartError('MPV', new Error('spawn ENOENT'), {
            mode: 'direct',
            playerPath: 'mpv',
            command: 'mpv',
            argsPrefix: [],
        });

        expect(readExternalPlayerErrorCode(error)).toBe('start-failed');
        expect(error.message).toContain(
            'Failed to start MPV player: spawn ENOENT'
        );
    });
});

it('echoes a native checkpoint with its original personal scope', () => {
    const personalScope = 'profile:11111111-1111-4111-8111-111111111111';
    sendPlaybackPositionUpdate(
        'synthetic-session',
        {
            playlistId: 'synthetic-source',
            contentXtreamId: 7,
            contentType: 'vod',
            personalScope,
        },
        { positionSeconds: 30, durationSeconds: 100 }
    );
    expect(send).toHaveBeenCalledWith(
        'playback-position-update',
        expect.objectContaining({
            personalScope,
            sessionId: 'synthetic-session',
        })
    );
});

it('publishes native navigation as a scoped event without a stream URL', () => {
    const event = {
        sessionId: 'session',
        launchId: 'launch',
        playlistEntryId: 42,
        type: 'next-requested' as const,
    };
    send.mockClear();
    sendExternalPlayerNavigation(event);
    expect(send.mock.calls).toEqual([['EXTERNAL_PLAYER_NAVIGATION', event]]);
});
