import { ChildProcess } from 'child_process';
import {
    ExternalPlayerSession,
    readExternalPlayerErrorCode,
} from '@iptvnator/shared/interfaces';
import { getPlayerProxyUrl } from '../services/proxy-bridge.service';
import { createLogger, redactSensitiveData } from '@iptvnator/shared/logging';
import {
    externalPlayerProcessTeardownGate,
    hasExited,
} from './external-player-process';
import {
    externalPlayerSessions,
    traceExternalPlayer,
} from './external-player-runtime';
import { sendMpvCommand, type MpvIpcCommandOptions } from './mpv-ipc-command';
import { markMpvOpened, publishMpvMediaOutcome } from './mpv-ipc-playback';
import { MpvHttpOverrides } from './mpv-http-options';
import type { MpvReuseAttemptState, MpvReuseOptions } from './mpv-reuse-types';

const logger = createLogger('MPV');

/**
 * The per-file start of a reuse load: the requested offset, else zero. A
 * `seek` right after `loadfile` runs before the file is loaded and mpv
 * rejects it, so the offset travels with the load itself and no seek is
 * sent on the reuse path.
 */
function reuseStartSeconds(startTime: number | undefined): number {
    return typeof startTime === 'number' &&
        Number.isFinite(startTime) &&
        startTime >= 0
        ? startTime
        : 0;
}

/** Owns the one MPV child/socket retained when instance reuse is enabled. */
export class MpvReusableProcess {
    private process: ChildProcess | null = null;
    private socketPath: string | null = null;
    private httpOverrides: MpvHttpOverrides | null = null;
    private launchedProxyRoute: string | null = null;
    private readonly mediaObservers = new WeakMap<
        ChildProcess,
        AbortController
    >();
    private processSessionId: string | null = null;
    private readonly processSessionIds = new WeakMap<ChildProcess, string>();
    // Bumped whenever the stored player is stopped (reuse disabled or app
    // quitting). Launches run one at a time, so the only thing that can
    // overtake an in-flight reuse attempt is that stop, which cancels it.
    private stopGeneration = 0;

    watchStop(): () => boolean {
        const generation = this.stopGeneration;
        return () => generation !== this.stopGeneration;
    }

    currentSessionId(): string | null {
        return this.processSessionId;
    }

    /**
     * The session that owns the stored child right now. A failed reuse
     * attempt hands the child back to its previous owner while it tears it
     * down, so this reads the per-child mapping, not the last recorded id.
     */
    storedOwnerSessionId(): string | null {
        if (!this.process) return null;
        return (
            this.processSessionIds.get(this.process) ?? this.processSessionId
        );
    }

    sessionIdFor(process: ChildProcess, fallback: string): string {
        return this.processSessionIds.get(process) ?? fallback;
    }

    owns(process: ChildProcess, sessionId: string): boolean {
        return this.processSessionIds.get(process) === sessionId;
    }

    track(
        process: ChildProcess,
        socketPath: string,
        sessionId: string,
        httpOverrides: MpvHttpOverrides | null
    ): void {
        this.process = process;
        this.socketPath = socketPath;
        this.httpOverrides = httpOverrides;
        this.processSessionId = sessionId;
        this.launchedProxyRoute = getPlayerProxyUrl();
        this.processSessionIds.set(process, sessionId);
    }

    clear(process: ChildProcess): boolean {
        if (this.process !== process) return false;
        this.process = null;
        this.socketPath = null;
        this.httpOverrides = null;
        this.processSessionId = null;
        this.launchedProxyRoute = null;
        return true;
    }

    stopStored(
        reason: string,
        stopPositionPolling: (sessionId: string) => void,
        guardFutureLaunches = false
    ): void {
        // A launch still waiting for mpv's reply must not fall back to a
        // fresh, again-reusable player once reuse is disabled or the app
        // quits: cancel it so it settles its own session instead.
        this.stopGeneration += 1;
        const process = this.process;
        if (!process || process.killed) return;
        const sessionId = this.storedOwnerSessionId();
        externalPlayerSessions.requestClose(sessionId);
        traceExternalPlayer(reason);
        if (guardFutureLaunches) {
            externalPlayerProcessTeardownGate.terminateInBackground(process);
        } else {
            process.kill();
        }
        this.clear(process);
        if (sessionId) stopPositionPolling(sessionId);
    }

    /**
     * Load the stream in the retained process, or resolve to `null` when a
     * fresh one is needed. mpv keeps the proxy it launched with, so after a
     * route change the retained process is replaced instead.
     */
    reuseOrRetire(
        options: MpvReuseOptions
    ): Promise<ExternalPlayerSession | null> {
        return this.process && this.launchedProxyRoute !== getPlayerProxyUrl()
            ? this.retire(this.process, options.state)
            : this.tryReuse(options);
    }

    /** Resolves once the process has exited; only then may another start. */
    private async retire(
        process: ChildProcess,
        state: MpvReuseAttemptState
    ): Promise<null> {
        traceExternalPlayer('replace mpv after proxy route change');
        externalPlayerSessions.requestClose(this.storedOwnerSessionId());
        try {
            await externalPlayerProcessTeardownGate.terminate(process);
        } catch (error) {
            state.teardownUnconfirmed = true;
            throw error;
        }
        return null;
    }

    private async tryReuse(
        options: MpvReuseOptions
    ): Promise<ExternalPlayerSession | null> {
        const reusedProcess = this.process;
        const reusedSocketPath = this.socketPath;
        const httpOverrides = this.httpOverrides;
        if (!reusedProcess || reusedProcess.killed || !reusedSocketPath) {
            return null;
        }

        traceExternalPlayer('reuse existing mpv instance');
        const { session, state } = options;
        const cancelled = this.watchStop();
        // The stored-player stop is already tearing the child down; settle
        // only once its exit is confirmed, else stay a closable error so Stop
        // can retry while the teardown gate blocks further launches.
        const settleCancelled = async () => {
            traceExternalPlayer('mpv reuse cancelled by a stored-player stop');
            try {
                await externalPlayerProcessTeardownGate.terminate(
                    reusedProcess
                );
            } catch (error) {
                state.teardownUnconfirmed = true;
                return (
                    externalPlayerSessions.markError(
                        session.id,
                        error instanceof Error ? error.message : String(error),
                        { canClose: true }
                    ) ?? session
                );
            }
            return (
                externalPlayerSessions.markClosed(session.id, true) ?? session
            );
        };
        const reusedProcessSessionId =
            this.processSessionIds.get(reusedProcess) ??
            options.previousProcessSessionId;
        let closeRequested = false;
        let retryableClose: Promise<void> | null = null;
        let launchClose: Promise<void> | null = null;
        let fallbackTeardown: Promise<void> | undefined;

        // Launches run one at a time, so nothing else acts on this child while
        // this attempt is in flight: its Stop always reaches the child then,
        // whoever the per-child mapping names (the previous owner before
        // the input changes or during a failed attempt's teardown, possibly closed
        // already). Once the attempt settles, ownership decides as before.
        let attemptInFlight = true;
        // A Stop of this session that could not confirm the exit keeps the
        // right to retry that exact child after the attempt settles.
        let ownsFailedTeardown = false;
        const ownsReusedProcess = () =>
            attemptInFlight ||
            ownsFailedTeardown ||
            this.processSessionIds.get(reusedProcess) === session.id ||
            externalPlayerSessions.getActiveSessionId() === session.id;
        const closeReusedProcess = async () => {
            externalPlayerProcessTeardownGate.beginTeardown(reusedProcess);
            try {
                await sendMpvCommand(reusedSocketPath, 'quit', []);
            } catch {
                await externalPlayerProcessTeardownGate.terminate(
                    reusedProcess
                );
                return;
            }
            await externalPlayerProcessTeardownGate.terminate(reusedProcess, {
                sendTerminationSignal: false,
            });
        };
        const finishRequestedClose = async () => {
            if (launchClose) {
                try {
                    await launchClose;
                } catch (error) {
                    state.teardownUnconfirmed = true;
                    throw error;
                }
            }
            return externalPlayerSessions.markClosed(session.id) ?? session;
        };

        externalPlayerSessions.attachCloser(session.id, (exact) => {
            closeRequested = true;
            const owner = this.processSessionIds.get(reusedProcess);
            if (
                exact &&
                !state.contentMutated &&
                !ownsFailedTeardown &&
                !launchClose &&
                !fallbackTeardown &&
                owner !== session.id
            ) {
                if (owner)
                    externalPlayerSessions.restoreActiveSession(
                        owner,
                        session.id
                    );
                return;
            }
            if (!ownsReusedProcess()) return;
            if (!retryableClose) {
                const closeAttempt = fallbackTeardown ?? closeReusedProcess();
                retryableClose = closeAttempt;
                launchClose ??= closeAttempt;
                void closeAttempt.catch((error) => {
                    if (retryableClose === closeAttempt) retryableClose = null;
                    ownsFailedTeardown = true;
                    state.teardownUnconfirmed = true;
                    externalPlayerSessions.markError(
                        session.id,
                        error instanceof Error ? error.message : String(error),
                        { canClose: true }
                    );
                });
            }
            return retryableClose;
        });

        // Once Stop or `loadfile` reaches the socket the player content may have
        // changed, whatever mpv replies, so the attempted session owns the
        // child from the write onwards: an exit or a stale Stop for the
        // previous session during the reply wait then lands on the right
        // session instead of terminating the new playback, and the previous
        // session's position poll can no longer read the new stream's
        // position under the old content.
        const media =
            session.launchId && !options.contentInfo
                ? new AbortController()
                : undefined;
        const onContentDispatched = () => {
            if (state.contentMutated) return;
            this.mediaObservers.get(reusedProcess)?.abort();
            if (media) {
                this.mediaObservers.set(reusedProcess, media);
                externalPlayerSessions.updateSession(session.id, {
                    mediaLoaded: false,
                });
            }
            state.contentMutated = true;
            this.processSessionId = session.id;
            this.processSessionIds.set(reusedProcess, session.id);
            if (reusedProcessSessionId) {
                externalPlayerSessions.markClosed(reusedProcessSessionId);
                options.stopPositionPolling(reusedProcessSessionId);
            }
        };

        try {
            await this.applyReuseCommands(
                options,
                reusedSocketPath,
                httpOverrides,
                () => {
                    if (closeRequested || cancelled()) return false;
                    externalPlayerProcessTeardownGate.assertLaunchAllowed();
                    return true;
                },
                onContentDispatched,
                media && {
                    signal: media.signal,
                    onOutcome: (loaded) => {
                        if (
                            this.processSessionIds.get(reusedProcess) ===
                            session.id
                        )
                            publishMpvMediaOutcome(session.id, loaded);
                    },
                }
            );
            if (closeRequested) return await finishRequestedClose();
            if (cancelled()) return await settleCancelled();
            if (hasExited(reusedProcess)) {
                // The child exited while its reply was in flight; its exit
                // handler has already settled the session that owned it.
                return externalPlayerSessions.getSession(session.id) ?? session;
            }

            if (options.contentInfo) {
                options.startPositionPolling(
                    reusedSocketPath,
                    options.contentInfo,
                    session.id
                );
            } else {
                options.stopPositionPolling(session.id);
            }
            return (
                markMpvOpened(
                    session.id,
                    reusedSocketPath,
                    () =>
                        this.process === reusedProcess &&
                        this.processSessionIds.get(reusedProcess) ===
                            session.id,
                    { reuseAvailable: true }
                ) ?? session
            );
        } catch (error) {
            const current = externalPlayerSessions.getSession(session.id);
            if (current?.status === 'closed') return current;
            if (closeRequested) return await finishRequestedClose();
            if (cancelled()) return await settleCancelled();
            if (
                !state.contentMutated &&
                readExternalPlayerErrorCode(error) === 'previous-closing'
            ) {
                const owner = this.processSessionIds.get(reusedProcess);
                if (
                    owner &&
                    !externalPlayerProcessTeardownGate.isStopping(reusedProcess)
                )
                    externalPlayerSessions.restoreActiveSession(
                        owner,
                        session.id
                    );
                throw error;
            }
            if (current?.status === 'error' && hasExited(reusedProcess)) {
                // The child died while its reply was in flight and its exit
                // handler already reported the failure; a fresh launch under
                // this terminal session could never be shown as opened.
                return current;
            }
            if (httpOverrides) {
                logger.error(
                    'Failed to send command to existing MPV:',
                    redactSensitiveData(error)
                );
            }

            if (state.contentMutated) {
                if (reusedProcessSessionId) {
                    this.processSessionIds.set(
                        reusedProcess,
                        reusedProcessSessionId
                    );
                } else {
                    this.processSessionIds.delete(reusedProcess);
                }
            }
            try {
                fallbackTeardown =
                    externalPlayerProcessTeardownGate.terminate(reusedProcess);
                await fallbackTeardown;
            } catch (teardownError) {
                if (state.contentMutated) {
                    this.processSessionIds.set(reusedProcess, session.id);
                }
                state.teardownUnconfirmed = true;
                throw teardownError;
            } finally {
                fallbackTeardown = undefined;
            }
            this.clear(reusedProcess);
            options.stopPositionPolling(
                state.contentMutated
                    ? session.id
                    : (reusedProcessSessionId ?? session.id)
            );
            if (closeRequested) return await finishRequestedClose();
            // Reuse may have been disabled, or the app may be quitting,
            // while the teardown above waited for the child to exit.
            if (cancelled()) return await settleCancelled();
            return null;
        } finally {
            attemptInFlight = false;
        }
    }

    private async applyReuseCommands(
        options: MpvReuseOptions,
        socketPath: string,
        httpOverrides: MpvHttpOverrides | null,
        shouldDispatch: () => boolean,
        onContentDispatched: () => void,
        media?: MpvIpcCommandOptions['media']
    ): Promise<void> {
        if (!httpOverrides) {
            // A positional fallback used startup flags. Replace that child
            // because its original HTTP settings were never captured.
            throw new Error('MPV HTTP defaults are unavailable');
        }
        if (!shouldDispatch()) return;
        if (
            httpOverrides.needsUpdate(options.httpOptions) &&
            !(await httpOverrides.apply(
                socketPath,
                options.httpOptions,
                shouldDispatch,
                onContentDispatched
            ))
        )
            return;
        const fileOptions: Record<string, string> = {
            ...options.httpOptions,
            start: String(reuseStartSeconds(options.startTime)),
        };
        if (options.title) {
            fileOptions['force-media-title'] = options.title;
        }
        const reply = await sendMpvCommand(
            socketPath,
            'loadfile',
            [options.url, 'replace', -1, fileOptions],
            { shouldDispatch, onDispatched: onContentDispatched, media }
        );
        if (!reply) return;
        traceExternalPlayer('loaded new url in existing mpv instance');
    }
}
