jest.mock('net', () => ({
    createConnection: jest.fn(),
}));

jest.mock('./external-player-runtime', () => {
    const { ExternalPlayerSessionRegistry } = jest.requireActual(
        './external-player-session-registry'
    );
    return {
        traceExternalPlayer: jest.fn(),
        sendExternalPlayerNavigation: jest.fn(),
        externalPlayerSessions: new ExternalPlayerSessionRegistry(jest.fn()),
    };
});

import { EventEmitter } from 'events';
import { createConnection } from 'net';
import {
    externalPlayerSessions,
    sendExternalPlayerNavigation,
} from './external-player-runtime';
import { externalPlayerProcessTeardownGate } from './external-player-process';
import {
    MPV_IPC_COMMAND_TIMEOUT_MS,
    MpvIpcCommandError,
    sendMpvCommand,
} from './mpv-ipc-command';
import {
    loadFreshMpvMedia,
    markMpvOpened,
    requestExternalPlayerNext,
    requestExternalPlayerPrevious,
    setExternalPlayerNavigationState,
    mpvMediaObservation,
} from './mpv-ipc-playback';

type SocketMock = EventEmitter & {
    write: jest.Mock;
    destroy: jest.Mock;
    destroyed: boolean;
};

const createConnectionMock = createConnection as unknown as jest.Mock;
const socketPath = '/tmp/mpv-ipc-command.sock';
const streamUrl = 'https://example.com/stream.m3u8?token=secret-token';

function nextSocket(): SocketMock {
    const socket: SocketMock = Object.assign(new EventEmitter(), {
        write: jest.fn(() => true),
        destroy: jest.fn(() => {
            socket.destroyed = true;
        }),
        destroyed: false,
    });
    createConnectionMock.mockReturnValueOnce(socket);
    return socket;
}

function writtenRequest(socket: SocketMock): {
    command: Array<string | number>;
    request_id: number;
} {
    return JSON.parse(String(socket.write.mock.calls[0][0]).trim());
}

function reply(socket: SocketMock, ...lines: Array<object | string>): void {
    socket.emit(
        'data',
        Buffer.from(
            lines
                .map((line) =>
                    typeof line === 'string' ? line : JSON.stringify(line)
                )
                .join('\n') + '\n'
        )
    );
}

async function settle(): Promise<void> {
    await new Promise<void>((resolve) => setImmediate(resolve));
}

describe('sendMpvCommand', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    it.each(['eof', 'manual', 'foreign', 'stop', 'disconnect', 'stale'])(
        'fences owned navigation: %s',
        async (scenario) => {
            const socket = nextSocket();
            const controller = new AbortController();
            const onNavigation = jest.fn();
            const onOutcome = jest.fn();
            let requestNext: (() => boolean) | undefined;
            const pending = sendMpvCommand(
                socketPath,
                'loadfile',
                [streamUrl, 'replace'],
                {
                    media: {
                        signal: controller.signal,
                        onOutcome,
                        onNavigation,
                        bindNavigation: (request) => {
                            requestNext = request;
                            return () => {
                                requestNext = undefined;
                            };
                        },
                    },
                }
            );
            socket.emit('connect');
            reply(socket, {
                request_id: writtenRequest(socket).request_id,
                error: 'success',
                data: { playlist_entry_id: 42 },
            });
            await pending;
            const subscription = JSON.parse(
                String(socket.write.mock.calls[1][0])
            );
            const id = subscription.request_id;
            expect(subscription.command).toEqual([
                'observe_property',
                id,
                'playlist',
            ]);
            expect(requestNext?.()).toBe(false);
            reply(
                socket,
                { request_id: id, error: 'success' },
                {
                    event: 'property-change',
                    id,
                    name: 'playlist',
                    data: [{ id: 42 }],
                },
                { event: 'start-file', playlist_entry_id: 42 },
                { event: 'file-loaded' }
            );
            if (scenario === 'manual') {
                reply(socket, {
                    event: 'client-message',
                    args: ['iptvnator-next', 'extra'],
                });
                expect(onNavigation).not.toHaveBeenCalled();
                expect(requestNext?.()).toBe(true);
                expect(onNavigation).toHaveBeenLastCalledWith(
                    42,
                    'next-requested'
                );
                reply(socket, {
                    event: 'client-message',
                    args: ['iptvnator-next', '42'],
                });
                reply(socket, {
                    event: 'client-message',
                    args: ['iptvnator-previous', '43'],
                });
                expect(onNavigation).toHaveBeenCalledTimes(2);
                reply(socket, {
                    event: 'client-message',
                    args: ['iptvnator-previous', '42'],
                });
                expect(onNavigation).toHaveBeenLastCalledWith(
                    42,
                    'previous-requested'
                );
                expect(onNavigation).toHaveBeenCalledTimes(3);
                expect(
                    socket.write.mock.calls.map(
                        ([line]) => JSON.parse(String(line)).command
                    )
                ).toContainEqual([
                    'script-message-to',
                    'iptvnator_navigation',
                    'set-entry',
                    '42',
                ]);
                onNavigation.mockClear();
            }
            if (scenario === 'foreign') {
                reply(socket, {
                    event: 'property-change',
                    id,
                    name: 'playlist',
                    data: [{ id: 42 }, { id: 43 }],
                });
                expect(requestNext?.()).toBe(false);
            }
            if (scenario === 'stop')
                reply(socket, {
                    event: 'end-file',
                    playlist_entry_id: 42,
                    reason: 'stop',
                });
            if (scenario === 'disconnect') socket.emit('close');
            if (scenario === 'stale')
                reply(socket, { event: 'start-file', playlist_entry_id: 43 });
            reply(
                socket,
                { event: 'end-file', playlist_entry_id: 42, reason: 'eof' },
                { event: 'end-file', playlist_entry_id: 42, reason: 'eof' }
            );
            if (scenario === 'eof' || scenario === 'manual') {
                expect(onNavigation).toHaveBeenCalledTimes(1);
                expect(onNavigation).toHaveBeenCalledWith(42, 'ended');
            } else expect(onNavigation).not.toHaveBeenCalled();
            controller.abort();
            expect(requestNext).toBeUndefined();
        }
    );

    it('reuses only the exact active session and launch for a native Next request', async () => {
        const session = externalPlayerSessions.beginSession({
            player: 'mpv',
            launchId: 'synthetic-episode',
            title: 'Synthetic',
            streamUrl,
            contentInfo: {
                playlistId: 'synthetic-playlist',
                contentXtreamId: 1,
                contentType: 'episode',
            },
        });
        const socket = nextSocket();
        const controller = new AbortController();
        const pending = sendMpvCommand(
            socketPath,
            'loadfile',
            [streamUrl, 'replace'],
            {
                media: mpvMediaObservation(
                    session.id,
                    controller.signal,
                    () => true
                ),
            }
        );
        socket.emit('connect');
        reply(socket, {
            request_id: writtenRequest(socket).request_id,
            error: 'success',
            data: { playlist_entry_id: 42 },
        });
        await pending;
        const id = JSON.parse(String(socket.write.mock.calls[1][0])).request_id;
        reply(
            socket,
            { request_id: id, error: 'success' },
            {
                event: 'property-change',
                id,
                name: 'playlist',
                data: [{ id: 42 }],
            },
            { event: 'start-file', playlist_entry_id: 42 },
            { event: 'file-loaded' }
        );
        const hints = {
            canPrevious: true,
            canNext: true,
            nextTitle: 'Example\n title',
            autoplay: true,
        };
        expect(
            setExternalPlayerNavigationState(session.id, 'old-launch', hints)
        ).toBe(false);
        expect(
            setExternalPlayerNavigationState(session.id, 'synthetic-episode', {
                ...hints,
                canNext: 'yes',
            })
        ).toBe(false);
        expect(
            setExternalPlayerNavigationState(
                session.id,
                'synthetic-episode',
                hints
            )
        ).toBe(true);
        expect(
            socket.write.mock.calls.map(
                ([line]) => JSON.parse(String(line)).command
            )
        ).toContainEqual([
            'script-message-to',
            'iptvnator_navigation',
            'set-state',
            '42',
            'true',
            'true',
            'Example  title',
            'true',
        ]);
        expect(requestExternalPlayerNext(session.id, 'old-launch')).toBe(false);
        expect(
            requestExternalPlayerNext('wrong-session', 'synthetic-episode')
        ).toBe(false);
        expect(requestExternalPlayerNext(session.id, 'synthetic-episode')).toBe(
            true
        );
        expect(sendExternalPlayerNavigation).toHaveBeenCalledWith({
            sessionId: session.id,
            launchId: 'synthetic-episode',
            playlistEntryId: 42,
            type: 'next-requested',
        });
        expect(requestExternalPlayerPrevious(session.id, 'old-launch')).toBe(
            false
        );
        expect(
            requestExternalPlayerPrevious(session.id, 'synthetic-episode')
        ).toBe(true);
        expect(sendExternalPlayerNavigation).toHaveBeenLastCalledWith({
            sessionId: session.id,
            launchId: 'synthetic-episode',
            playlistEntryId: 42,
            type: 'previous-requested',
        });
        reply(socket, {
            event: 'property-change',
            id,
            name: 'playlist',
            data: [{ id: 42 }, { id: 43 }],
        });
        expect(requestExternalPlayerNext(session.id, 'synthetic-episode')).toBe(
            false
        );
        expect(
            requestExternalPlayerPrevious(session.id, 'synthetic-episode')
        ).toBe(false);
        expect(
            socket.write.mock.calls.map(
                ([line]) => JSON.parse(String(line)).command
            )
        ).toContainEqual([
            'script-message-to',
            'iptvnator_navigation',
            'clear-entry',
            '42',
        ]);
        expect(sendExternalPlayerNavigation).toHaveBeenCalledTimes(2);
        controller.abort();
        externalPlayerSessions.markClosed(session.id);
    });

    it('opens a socketless guide launch without confirming media', () => {
        const session = externalPlayerSessions.beginSession({
            player: 'mpv',
            launchId: 'synthetic-guide-launch',
            title: 'Synthetic Channel',
            streamUrl: 'https://example.test/synthetic.ts',
        });
        expect(
            markMpvOpened(session.id, null, undefined, {
                confirmFreshMedia: true,
            })
        ).toMatchObject({
            status: 'opened',
            reuseAvailable: false,
            mediaLoaded: false,
            playbackUnverified: true,
            mediaObservationUnavailable: true,
        });
        expect(createConnectionMock).not.toHaveBeenCalled();
    });

    it.each(['redirect', 'timeout'] as const)(
        'follows only the fresh loadfile entry (%s)',
        async (outcome) => {
            jest.useFakeTimers();
            const session = externalPlayerSessions.beginSession({
                player: 'mpv',
                title: 'Synthetic Channel',
                streamUrl,
            });
            externalPlayerSessions.markOpened(session.id);
            externalPlayerSessions.updateSession(session.id, {
                mediaLoaded: false,
            });
            const starting = nextSocket();
            const socket = nextSocket();
            const opening = loadFreshMpvMedia(
                session.id,
                socketPath,
                streamUrl,
                () => true,
                new AbortController().signal
            );
            starting.emit('error', new Error('connect ENOENT'));
            await jest.advanceTimersByTimeAsync(50);
            expect(starting.write).not.toHaveBeenCalled();
            socket.emit('connect');
            const { command, request_id } = writtenRequest(socket);
            expect(command).toEqual(['loadfile', streamUrl, 'replace']);
            reply(socket, {
                request_id,
                error: 'success',
                data: { playlist_entry_id: 2 },
            });
            await opening;
            reply(
                socket,
                { event: 'start-file', playlist_entry_id: 20 },
                { event: 'file-loaded' }
            );
            expect(
                externalPlayerSessions.getSession(session.id)?.mediaLoaded
            ).toBe(false);
            if (outcome === 'redirect') {
                reply(
                    socket,
                    {
                        event: 'end-file',
                        reason: 'redirect',
                        playlist_entry_id: 2,
                        playlist_insert_id: 3,
                        playlist_insert_num_entries: 1,
                    },
                    { event: 'start-file', playlist_entry_id: 3 },
                    { event: 'file-loaded' }
                );
                expect(
                    externalPlayerSessions.getSession(session.id)?.mediaLoaded
                ).toBe(true);
                reply(
                    socket,
                    { event: 'start-file', playlist_entry_id: 20 },
                    { event: 'file-loaded' }
                );
                expect(
                    externalPlayerSessions.getSession(session.id)
                ).toMatchObject({
                    mediaLoaded: false,
                    playbackUnverified: true,
                });
            } else {
                await jest.advanceTimersByTimeAsync(30_000);
                expect(
                    externalPlayerSessions.getSession(session.id)
                ).toMatchObject({
                    mediaLoaded: false,
                    playbackUnverified: true,
                });
            }
            externalPlayerSessions.markClosed(session.id);
        }
    );

    it('reports that the fresh MPV write was vetoed by teardown', async () => {
        const session = externalPlayerSessions.beginSession({
            player: 'mpv',
            title: 'Synthetic Channel',
            streamUrl,
        });
        const socket = nextSocket();
        const gate = jest
            .spyOn(externalPlayerProcessTeardownGate, 'assertLaunchAllowed')
            .mockImplementationOnce(() => {
                throw new Error('Synthetic player still stopping');
            });
        try {
            const opening = loadFreshMpvMedia(
                session.id,
                socketPath,
                streamUrl,
                () => true,
                new AbortController().signal
            );
            socket.emit('connect');
            await expect(opening).resolves.toBe(false);
            expect(socket.write).not.toHaveBeenCalled();
            expect(externalPlayerSessions.getSession(session.id)).toMatchObject(
                {
                    status: 'error',
                    errorCode: 'previous-closing',
                    canClose: true,
                }
            );
        } finally {
            gate.mockRestore();
            externalPlayerSessions.markClosed(session.id);
        }
    });

    it('sends a request_id and resolves with the matching reply', async () => {
        const socket = nextSocket();
        const pending = sendMpvCommand(socketPath, 'loadfile', [
            streamUrl,
            'replace',
            -1,
            'start=0',
        ]);
        socket.emit('connect');

        const request = writtenRequest(socket);
        expect(request.command).toEqual([
            'loadfile',
            streamUrl,
            'replace',
            -1,
            'start=0',
        ]);
        expect(Number.isInteger(request.request_id)).toBe(true);
        expect(String(socket.write.mock.calls[0][0]).endsWith('\n')).toBe(true);

        reply(socket, {
            data: { playlist_entry_id: 1 },
            request_id: request.request_id,
            error: 'success',
        });
        await expect(pending).resolves.toEqual({
            request_id: request.request_id,
            error: 'success',
            data: { playlist_entry_id: 1 },
        });
        expect(socket.destroy).toHaveBeenCalledTimes(1);
    });

    it.each([true, false])(
        'observes media for the acknowledged playlist entry (%s)',
        async (loaded) => {
            const socket = nextSocket();
            const controller = new AbortController();
            const onOutcome = jest.fn();
            const pending = sendMpvCommand(
                socketPath,
                'loadfile',
                [streamUrl],
                {
                    media: { signal: controller.signal, onOutcome },
                }
            );
            socket.emit('connect');
            reply(socket, {
                request_id: writtenRequest(socket).request_id,
                error: 'success',
                data: { playlist_entry_id: 2 },
            });
            await expect(pending).resolves.toMatchObject({ error: 'success' });
            expect(onOutcome).not.toHaveBeenCalled();
            expect(socket.destroyed).toBe(false);

            reply(
                socket,
                { event: 'start-file', playlist_entry_id: 1 },
                { event: 'file-loaded' }
            );
            expect(onOutcome).not.toHaveBeenCalled();
            reply(
                socket,
                { event: 'start-file', playlist_entry_id: 2 },
                loaded
                    ? { event: 'file-loaded' }
                    : {
                          event: 'end-file',
                          reason: 'error',
                          playlist_entry_id: 2,
                      }
            );
            expect(onOutcome).toHaveBeenCalledTimes(1);
            expect(onOutcome).toHaveBeenCalledWith(loaded);
            if (loaded) {
                reply(socket, {
                    event: 'end-file',
                    reason: 'stop',
                    playlist_entry_id: 2,
                });
                expect(onOutcome).toHaveBeenLastCalledWith(false);
            }
            expect(socket.destroyed).toBe(false);
            reply(
                socket,
                { event: 'start-file', playlist_entry_id: 2 },
                { event: 'file-loaded' }
            );
            expect(onOutcome).toHaveBeenLastCalledWith(true);
            controller.abort();
            expect(socket.destroyed).toBe(true);
        }
    );

    it('releases an acknowledged media observer when superseded', async () => {
        const socket = nextSocket();
        const controller = new AbortController();
        const onOutcome = jest.fn();
        const pending = sendMpvCommand(socketPath, 'loadfile', [streamUrl], {
            media: { signal: controller.signal, onOutcome },
        });
        socket.emit('connect');
        reply(socket, {
            request_id: writtenRequest(socket).request_id,
            error: 'success',
            data: { playlist_entry_id: 2 },
        });
        await pending;
        controller.abort();
        reply(
            socket,
            { event: 'start-file', playlist_entry_id: 2 },
            { event: 'file-loaded' }
        );
        expect(onOutcome).not.toHaveBeenCalled();
        expect(socket.destroyed).toBe(true);
    });

    it('follows a matching redirect and ignores media outside its inserted entries', async () => {
        const socket = nextSocket();
        const onOutcome = jest.fn();
        const pending = sendMpvCommand(socketPath, 'loadfile', [streamUrl], {
            media: { signal: new AbortController().signal, onOutcome },
        });
        socket.emit('connect');
        reply(
            socket,
            { event: 'start-file', playlist_entry_id: 2 },
            {
                event: 'end-file',
                reason: 'redirect',
                playlist_entry_id: 2,
                playlist_insert_id: 3,
                playlist_insert_num_entries: 2,
            },
            { event: 'start-file', playlist_entry_id: 20 },
            { event: 'file-loaded' }
        );
        reply(socket, {
            request_id: writtenRequest(socket).request_id,
            error: 'success',
            data: { playlist_entry_id: 2 },
        });
        await pending;
        expect(onOutcome).not.toHaveBeenCalled();
        reply(
            socket,
            { event: 'start-file', playlist_entry_id: 4 },
            { event: 'file-loaded' }
        );
        expect(onOutcome).toHaveBeenCalledWith(true);
    });

    it.each([true, false])(
        'observes outer siblings after a nested redirect (%s)',
        async (loaded) => {
            const socket = nextSocket();
            const onOutcome = jest.fn();
            const pending = sendMpvCommand(
                socketPath,
                'loadfile',
                [streamUrl],
                {
                    media: { signal: new AbortController().signal, onOutcome },
                }
            );
            socket.emit('connect');
            reply(socket, {
                request_id: writtenRequest(socket).request_id,
                error: 'success',
                data: { playlist_entry_id: 2 },
            });
            await pending;
            reply(
                socket,
                {
                    event: 'end-file',
                    reason: 'redirect',
                    playlist_entry_id: 2,
                    playlist_insert_id: 3,
                    playlist_insert_num_entries: 2,
                },
                {
                    event: 'end-file',
                    reason: 'redirect',
                    playlist_entry_id: 3,
                    playlist_insert_id: 5,
                    playlist_insert_num_entries: 1,
                },
                { event: 'end-file', reason: 'error', playlist_entry_id: 5 }
            );
            expect(onOutcome).not.toHaveBeenCalled();
            reply(
                socket,
                { event: 'start-file', playlist_entry_id: 4 },
                loaded
                    ? { event: 'file-loaded' }
                    : {
                          event: 'end-file',
                          reason: 'error',
                          playlist_entry_id: 4,
                      }
            );
            expect(onOutcome).toHaveBeenCalledTimes(1);
            expect(onOutcome).toHaveBeenCalledWith(loaded);
        }
    );

    it('reports a readiness timeout and still confirms the same slow MPV entry', async () => {
        jest.useFakeTimers();
        const socket = nextSocket();
        const controller = new AbortController();
        const onOutcome = jest.fn();
        const pending = sendMpvCommand(socketPath, 'loadfile', [streamUrl], {
            media: { signal: controller.signal, onOutcome },
        });
        socket.emit('connect');
        reply(socket, {
            request_id: writtenRequest(socket).request_id,
            error: 'success',
            data: { playlist_entry_id: 2 },
        });
        await pending;
        await jest.runOnlyPendingTimersAsync();
        expect(onOutcome).toHaveBeenCalledTimes(1);
        expect(onOutcome).toHaveBeenCalledWith(undefined);
        expect(socket.destroyed).toBe(false);
        reply(
            socket,
            { event: 'start-file', playlist_entry_id: 2 },
            { event: 'file-loaded' }
        );
        expect(onOutcome).toHaveBeenLastCalledWith(true);
        controller.abort();
        expect(socket.destroyed).toBe(true);
    });

    it('gives consecutive commands distinct request ids', async () => {
        const first = nextSocket();
        const second = nextSocket();
        const firstPending = sendMpvCommand(socketPath, 'set_property', [
            'user-agent',
            'agent',
        ]);
        const secondPending = sendMpvCommand(socketPath, 'set_property', [
            'referrer',
            'https://example.com/',
        ]);
        first.emit('connect');
        second.emit('connect');
        const firstId = writtenRequest(first).request_id;
        const secondId = writtenRequest(second).request_id;
        expect(secondId).not.toBe(firstId);

        reply(first, { request_id: firstId, error: 'success' });
        reply(second, { request_id: secondId, error: 'success' });
        await expect(firstPending).resolves.toMatchObject({
            request_id: firstId,
        });
        await expect(secondPending).resolves.toMatchObject({
            request_id: secondId,
        });
    });

    it('resolves false without writing when dispatch is vetoed', async () => {
        const socket = nextSocket();
        const onDispatched = jest.fn();
        const pending = sendMpvCommand(socketPath, 'loadfile', [streamUrl], {
            shouldDispatch: () => false,
            onDispatched,
        });
        socket.emit('connect');

        await expect(pending).resolves.toBe(false);
        expect(socket.write).not.toHaveBeenCalled();
        expect(onDispatched).not.toHaveBeenCalled();
        expect(socket.destroy).toHaveBeenCalledTimes(1);
    });

    it('rejects with mpv error text after the command was dispatched', async () => {
        const socket = nextSocket();
        const onDispatched = jest.fn();
        const pending = sendMpvCommand(socketPath, 'seek', ['10', 'absolute'], {
            onDispatched,
        });
        socket.emit('connect');
        expect(onDispatched).toHaveBeenCalledTimes(1);

        reply(socket, {
            request_id: writtenRequest(socket).request_id,
            error: 'error running command',
        });
        await expect(pending).rejects.toMatchObject({
            name: 'MpvIpcCommandError',
            command: 'seek',
            dispatched: true,
            mpvError: 'error running command',
            message: 'mpv seek: error running command',
        });
        expect(socket.destroy).toHaveBeenCalledTimes(1);
    });

    it.each([
        ['a missing error', {}],
        ['a non-string error', { error: 0 }],
    ])(
        'rejects a matching reply with %s instead of confirming it',
        async (_label, fields) => {
            const socket = nextSocket();
            const pending = sendMpvCommand(socketPath, 'loadfile', [streamUrl]);
            socket.emit('connect');

            reply(socket, {
                request_id: writtenRequest(socket).request_id,
                data: { playlist_entry_id: 1 },
                ...fields,
            });
            await expect(pending).rejects.toMatchObject({
                name: 'MpvIpcCommandError',
                dispatched: true,
                mpvError: null,
                message: 'mpv loadfile: malformed reply',
            });
        }
    );

    it('rejects an undispatched command on a socket error without echoing arguments', async () => {
        const socket = nextSocket();
        const pending = sendMpvCommand(socketPath, 'loadfile', [streamUrl]);
        socket.emit('error', new Error('connect ENOENT'));

        const error = (await pending.catch((caught) => caught)) as unknown;
        expect(error).toBeInstanceOf(MpvIpcCommandError);
        expect(error).toMatchObject({
            dispatched: false,
            mpvError: null,
            message: 'mpv loadfile: connect ENOENT',
        });
        expect(socket.write).not.toHaveBeenCalled();
        expect(String((error as Error).message)).not.toContain('secret');
    });

    it('rejects when the socket closes before a reply', async () => {
        const socket = nextSocket();
        const pending = sendMpvCommand(socketPath, 'quit', []);
        socket.emit('connect');
        socket.emit('close');

        await expect(pending).rejects.toMatchObject({
            command: 'quit',
            dispatched: true,
            message: 'mpv quit: socket closed before reply',
        });
    });

    it('times out a reply that never comes', async () => {
        jest.useFakeTimers();
        const socket = nextSocket();
        const pending = sendMpvCommand(socketPath, 'loadfile', [streamUrl]);
        socket.emit('connect');
        let settled = false;
        void pending.catch(() => (settled = true));

        await jest.advanceTimersByTimeAsync(MPV_IPC_COMMAND_TIMEOUT_MS - 1);
        expect(settled).toBe(false);
        await jest.advanceTimersByTimeAsync(1);
        expect(settled).toBe(true);
        await expect(pending).rejects.toMatchObject({
            dispatched: true,
            message: 'mpv loadfile: reply timed out',
        });
        expect(socket.destroy).toHaveBeenCalledTimes(1);
    });

    it('skips events, foreign replies and malformed lines, and joins split chunks', async () => {
        const socket = nextSocket();
        const pending = sendMpvCommand(socketPath, 'loadfile', [streamUrl]);
        socket.emit('connect');
        const requestId = writtenRequest(socket).request_id;
        let settled = false;
        void pending.then(
            () => (settled = true),
            () => (settled = true)
        );

        reply(
            socket,
            { event: 'start-file', playlist_entry_id: 1 },
            {
                event: 'end-file',
                reason: 'error',
                file_error: 'loading failed',
            },
            { request_id: requestId + 1, error: 'error running command' },
            'not json',
            '42'
        );
        await settle();
        expect(settled).toBe(false);

        const ownReply = JSON.stringify({
            request_id: requestId,
            error: 'success',
        });
        socket.emit('data', Buffer.from(ownReply.slice(0, 10)));
        await settle();
        expect(settled).toBe(false);
        socket.emit('data', Buffer.from(ownReply.slice(10) + '\n'));

        await expect(pending).resolves.toMatchObject({
            request_id: requestId,
            error: 'success',
        });
    });

    it('ignores data that arrives after settling', async () => {
        const socket = nextSocket();
        const pending = sendMpvCommand(socketPath, 'quit', []);
        socket.emit('connect');
        const requestId = writtenRequest(socket).request_id;
        reply(socket, { request_id: requestId, error: 'success' });
        await expect(pending).resolves.toMatchObject({ error: 'success' });

        expect(() =>
            reply(socket, { request_id: requestId, error: 'late failure' })
        ).not.toThrow();
        expect(() => socket.emit('close')).not.toThrow();
        expect(socket.destroy).toHaveBeenCalledTimes(1);
    });
});
