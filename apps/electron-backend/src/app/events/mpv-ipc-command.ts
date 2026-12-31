import { createConnection, type Socket } from 'net';
import { traceExternalPlayer } from './external-player-runtime';
import {
    MpvMediaObserver,
    readEntryId,
    type MpvIpcMediaMessage,
} from './mpv-media-observer';
import type {
    ExternalPlayerNavigationEvent,
    ExternalPlayerNavigationState,
} from '@iptvnator/shared/interfaces';

/**
 * Bounds connect, write and the wait for mpv's reply. It matches the IPC
 * quit bound the reuse teardown relies on before its exit windows start.
 */
export const MPV_IPC_COMMAND_TIMEOUT_MS = 2_000;
const MPV_MEDIA_OBSERVATION_TIMEOUT_MS = 30_000;

/** One newline-delimited JSON reply of mpv's IPC protocol. */
export interface MpvIpcReply {
    request_id: number;
    error: string;
    data?: unknown;
}

export type MpvMediaOutcome = boolean | 'unsupported' | undefined;

/** Native JSON values mpv accepts as command parameters. */
export type MpvIpcCommandArgument =
    string | number | Record<string, string> | string[];

export interface MpvIpcCommandOptions {
    /** Checked once connected; a `false` skips the write and resolves `false`. */
    shouldDispatch?: () => boolean;
    /** Runs right after the command was written, before any reply. */
    onDispatched?: () => void;
    media?: {
        signal: AbortSignal;
        onOutcome: (loaded: MpvMediaOutcome) => void;
        bindNavigation?: (
            request: (direction?: 'next' | 'previous') => boolean,
            setState: (state: ExternalPlayerNavigationState) => boolean
        ) => () => void;
        onNavigation?: (
            entryId: number,
            type: ExternalPlayerNavigationEvent['type']
        ) => void;
    };
}

type MpvIpcMessage = Partial<MpvIpcReply> & MpvIpcMediaMessage;

/**
 * A command mpv answered with an error, or one whose reply never came.
 * `dispatched` tells whether the command reached the socket, so callers can
 * treat the player state as possibly changed. The message never carries
 * command arguments, which may include stream URLs.
 */
export class MpvIpcCommandError extends Error {
    constructor(
        readonly command: string,
        message: string,
        readonly dispatched: boolean,
        readonly mpvError: string | null = null
    ) {
        super(`mpv ${command}: ${message}`);
        this.name = 'MpvIpcCommandError';
    }
}

let nextRequestId = 1;

function parseReplyLine(line: string): MpvIpcMessage | null {
    try {
        const parsed: unknown = JSON.parse(line);
        return parsed && typeof parsed === 'object'
            ? (parsed as MpvIpcMessage)
            : null;
    } catch {
        return null;
    }
}

/** Synchronize only the exact admitted playlist entry with the standalone
 * surface. No stream URL or profile credential enters the control script. */
function navigationSurface(
    client: Socket,
    currentEntry: () => number | undefined,
    accepts: () => boolean
) {
    let armedEntry: number | undefined;
    let pending: ExternalPlayerNavigationState | undefined;
    const send = (args: string[]) => {
        if (client.destroyed) return false;
        try {
            client.write(
                JSON.stringify({
                    command: [
                        'script-message-to',
                        'iptvnator_navigation',
                        ...args,
                    ],
                    request_id: nextRequestId++,
                }) + '\n'
            );
            return true;
        } catch {
            return false; // Missing script must not interrupt playback.
        }
    };
    const publishState = () => {
        if (armedEntry === undefined || !pending) return true;
        const state = pending;
        return send([
            'set-state',
            String(armedEntry),
            String(state.canPrevious),
            String(state.canNext),
            state.nextTitle ?? '',
            String(state.autoplay),
        ]);
    };
    return {
        sync() {
            const entry = currentEntry();
            if (entry === armedEntry) return;
            const args =
                entry === undefined
                    ? ['clear-entry', String(armedEntry)]
                    : ['set-entry', String(entry)];
            armedEntry = entry;
            send(args);
            if (armedEntry !== undefined) publishState();
        },
        setState(state: ExternalPlayerNavigationState) {
            if (!accepts() || client.destroyed) return false;
            pending = state;
            return publishState();
        },
    };
}

/** Observe the singleton playlist and the held player EOF independently. */
function subscribeNavigation(client: Socket, observer: MpvMediaObserver) {
    try {
        for (const [id, name] of [
            [observer.subscriptionId, 'playlist'],
            [observer.eofSubscriptionId, 'eof-reached'],
        ] as const) {
            if (id === undefined) continue;
            client.write(
                JSON.stringify({
                    command: ['observe_property', id, name],
                    request_id: id,
                }) + '\n'
            );
        }
    } catch {
        observer.retireNavigation();
    }
}

function earlyObservedEvent(event: string, navigation: boolean): boolean {
    return (
        ['start-file', 'file-loaded', 'end-file'].includes(event) ||
        (navigation && ['client-message', 'shutdown'].includes(event))
    );
}

function observeJsonLines(
    client: Socket,
    consume: (line: string) => void,
    active: () => boolean
): void {
    let buffered = '';
    client.on('data', (chunk) => {
        if (!active()) return;
        buffered += chunk.toString();
        const lines = buffered.split('\n');
        buffered = lines.pop() ?? '';
        for (const line of lines) {
            if (line.trim()) consume(line);
            if (!active()) return;
        }
    });
}

/**
 * Sends one command to a reused mpv over its IPC socket and resolves with
 * mpv's matching reply. Every command carries a `request_id`; event lines
 * and replies to other requests on the same connection are skipped. Resolves
 * `false` when `shouldDispatch` vetoed the write, and rejects with
 * {@link MpvIpcCommandError} on an error reply, a missing reply, or a socket
 * failure.
 */
export function sendMpvCommand(
    socketPath: string,
    command: string,
    args: MpvIpcCommandArgument[],
    options: MpvIpcCommandOptions = {}
): Promise<MpvIpcReply | false> {
    return new Promise((resolve, reject) => {
        const requestId = nextRequestId++;
        const client = createConnection(socketPath);
        const request =
            JSON.stringify({
                command: [command, ...args],
                request_id: requestId,
            }) + '\n';
        let settled = false;
        let dispatched = false;
        let timeoutHandle: NodeJS.Timeout | null = null;
        const media = options.media;
        let observer: MpvMediaObserver | undefined;
        const earlyEvents: MpvIpcMessage[] = [];
        let navigationOverflow = false;
        let unbindNavigation: (() => void) | undefined;
        const surface = navigationSurface(
            client,
            () => observer?.navigationEntry(),
            () => observer?.acceptsNavigationState() === true
        );
        const observe = (event: MpvIpcMessage) => {
            observer?.observe(event);
            surface.sync();
        };
        const disconnect = () => {
            if (timeoutHandle) clearTimeout(timeoutHandle);
            media?.signal.removeEventListener('abort', disconnect);
            observer?.retireNavigation();
            surface.sync();
            unbindNavigation?.();
            observer = undefined;
            if (!client.destroyed) client.destroy();
        };
        const publishMedia = (loaded: MpvMediaOutcome) => {
            if (loaded === undefined || loaded === 'unsupported') {
                observer?.retireNavigation();
                surface.sync();
            }
            if (timeoutHandle) clearTimeout(timeoutHandle);
            timeoutHandle = null;
            if (!media?.signal.aborted) media?.onOutcome(loaded);
        };
        const finishMedia = (loaded: MpvMediaOutcome) => {
            disconnect();
            publishMedia(loaded);
        };
        const settle = (
            outcome: { reply: MpvIpcReply | false } | { error: Error }
        ) => {
            if (settled) return;
            settled = true;
            if (timeoutHandle) clearTimeout(timeoutHandle);
            if ('error' in outcome) {
                disconnect();
                reject(outcome.error);
            } else {
                const entry =
                    media && !media.signal.aborted && outcome.reply
                        ? readEntryId(outcome.reply.data)
                        : undefined;
                if (entry === undefined || !media) {
                    if (outcome.reply && media) finishMedia('unsupported');
                    else disconnect();
                } else {
                    const subscriptionId =
                        media.onNavigation && !navigationOverflow
                            ? nextRequestId++
                            : undefined;
                    observer = new MpvMediaObserver(
                        entry,
                        media,
                        publishMedia,
                        finishMedia,
                        () => timeoutHandle !== null,
                        subscriptionId,
                        subscriptionId === undefined
                            ? undefined
                            : nextRequestId++
                    );
                    media?.signal.addEventListener('abort', disconnect, {
                        once: true,
                    });
                    timeoutHandle = setTimeout(
                        () => publishMedia(undefined),
                        MPV_MEDIA_OBSERVATION_TIMEOUT_MS
                    ).unref();
                }
                resolve(outcome.reply);
                earlyEvents.splice(0).forEach(observe);
                if (observer?.subscriptionId !== undefined) {
                    unbindNavigation = media?.bindNavigation?.(
                        (direction) =>
                            observer?.requestNavigation(direction) === true,
                        surface.setState
                    );
                    subscribeNavigation(client, observer);
                }
            }
        };
        const fail = (message: string, mpvError: string | null = null) =>
            settle({
                error: new MpvIpcCommandError(
                    command,
                    message,
                    dispatched,
                    mpvError
                ),
            });
        const consumeLine = (line: string) => {
            const reply = parseReplyLine(line);
            if (!reply) return;
            if (media && dispatched && reply.event) {
                if (settled) observe(reply);
                else if (
                    earlyObservedEvent(reply.event, !!media.onNavigation)
                ) {
                    if (earlyEvents.length < 16) earlyEvents.push(reply);
                    else navigationOverflow = true;
                }
                return;
            }
            if (settled) {
                observe(reply);
                return;
            }
            if (reply.request_id !== requestId) return;
            // mpv always answers with a string `error`; anything else is not
            // a confirmation and must not skip the fallback.
            if (typeof reply.error !== 'string') {
                fail('malformed reply');
                return;
            }
            const error = reply.error;
            traceExternalPlayer('mpv ipc reply', { command, error });
            if (error === 'success') {
                settle({
                    reply: { request_id: requestId, error, data: reply.data },
                });
            } else {
                fail(error, error);
            }
        };

        client.on('connect', () => {
            try {
                if (options.shouldDispatch && !options.shouldDispatch()) {
                    settle({ reply: false });
                    return;
                }
                traceExternalPlayer('mpv ipc command', {
                    command,
                    argsCount: args.length,
                });
                client.write(request);
                dispatched = true;
                options.onDispatched?.();
            } catch (error) {
                fail(error instanceof Error ? error.message : String(error));
            }
        });
        observeJsonLines(client, consumeLine, () => !settled || !!observer);
        client.on('error', (error) =>
            settled
                ? observer
                    ? finishMedia(undefined)
                    : disconnect()
                : fail(error.message)
        );
        client.on('close', () =>
            settled
                ? observer
                    ? finishMedia(undefined)
                    : disconnect()
                : fail('socket closed before reply')
        );
        timeoutHandle = setTimeout(
            () => fail('reply timed out'),
            MPV_IPC_COMMAND_TIMEOUT_MS
        );
        timeoutHandle.unref();
    });
}
