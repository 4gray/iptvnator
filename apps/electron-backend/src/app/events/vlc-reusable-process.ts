import { ChildProcess } from 'child_process';
import {
    ExternalPlayerSession,
    PlayerContentInfo,
    readExternalPlayerErrorCode,
} from '@iptvnator/shared/interfaces';
import {
    externalPlayerProcessTeardownGate,
    hasExited,
} from './external-player-process';
import {
    ExternalPlaybackSnapshot,
    externalPlayerSessions,
    sendPlaybackPositionUpdate,
    traceExternalPlayer,
} from './external-player-runtime';
import {
    buildVlcEnqueueCommands,
    markVlcInputUnverified,
    markVlcOpened,
    sendVlcRcCommand,
    sendVlcRcCommands,
    type VlcRcAddress,
} from './vlc-rc';
import type { VlcReuseOptions } from './vlc-reuse-types';
import { getPlayerProxyUrl } from '../services/proxy-bridge.service';

/** Owns the one VLC child/RC port retained when instance reuse is enabled. */
export class VlcReusableProcess {
    private process: ChildProcess | null = null;
    private rcPort: VlcRcAddress | null = null;
    private processSessionId: string | null = null;
    private launchedProxyRoute: string | null = null;
    private readonly processSessionIds = new WeakMap<ChildProcess, string>();
    private readonly recoveringChildren = new WeakSet<ChildProcess>();
    private reuseOrder = 0;
    private dispatchedReuse = 0;
    private stopGeneration = 0;
    private readonly storedStops = new WeakMap<
        ChildProcess,
        Promise<void> | null
    >();

    hasPrivateControl(): boolean {
        return typeof this.rcPort === 'string';
    }

    watchStop(): () => boolean {
        const generation = this.stopGeneration;
        return () => generation !== this.stopGeneration;
    }

    replacementCloser(
        privateControl: boolean
    ): (() => Promise<void>) | undefined {
        const { process, processSessionId, rcPort } = this;
        const compatible =
            rcPort && (!privateControl || this.hasPrivateControl());
        if (!process || !processSessionId || compatible) return undefined;
        return async () => {
            if (externalPlayerSessions.getSession(processSessionId)?.canClose)
                await externalPlayerSessions.closeSession(
                    processSessionId,
                    true
                );
            // VLC can stop its media and close the session without exiting.
            if (!hasExited(process)) {
                this.recoveringChildren.add(process);
                await externalPlayerProcessTeardownGate.terminate(process);
            }
            this.clear(process);
        };
    }

    currentSessionId(): string | null {
        return this.processSessionId;
    }

    /**
     * A retained process cannot change the proxy it launched with. Stop it when
     * the player proxy route changed since, so a fresh one takes its place.
     */
    stopIfProxyRouteChanged(
        stopPositionPolling: (sessionId: string) => void
    ): void {
        if (!this.process || this.launchedProxyRoute === getPlayerProxyUrl())
            return;
        const sessionId = this.processSessionId;
        this.stopStored(
            'replace reused vlc process after proxy route change',
            () => {
                if (sessionId) stopPositionPolling(sessionId);
            },
            true
        );
    }

    sessionIdFor(process: ChildProcess, fallback: string): string {
        return this.processSessionIds.get(process) ?? fallback;
    }

    owns(process: ChildProcess, sessionId: string): boolean {
        return this.processSessionIds.get(process) === sessionId;
    }

    isRecovering(process: ChildProcess): boolean {
        return this.recoveringChildren.has(process);
    }

    canPoll(process: ChildProcess, sessionId: string): boolean {
        return (
            this.owns(process, sessionId) &&
            !this.storedStops.has(process) &&
            !externalPlayerProcessTeardownGate.isStopping(process)
        );
    }

    track(
        process: ChildProcess,
        rcPort: VlcRcAddress,
        sessionId: string
    ): void {
        this.process = process;
        this.rcPort = rcPort;
        this.processSessionId = sessionId;
        this.launchedProxyRoute = getPlayerProxyUrl();
        this.processSessionIds.set(process, sessionId);
    }

    clear(process: ChildProcess): boolean {
        if (this.process !== process) return false;
        this.process = null;
        this.rcPort = null;
        this.processSessionId = null;
        this.launchedProxyRoute = null;
        return true;
    }

    stopStored(
        reason: string,
        stopPositionPolling: () => void,
        guardFutureLaunches = false
    ): void {
        this.stopGeneration += 1;
        const process = this.process;
        if (!process || process.killed) return;
        externalPlayerSessions.requestClose(this.processSessionId);
        traceExternalPlayer(reason);
        const stopping = guardFutureLaunches
            ? externalPlayerProcessTeardownGate.terminate(process)
            : null;
        this.storedStops.set(process, stopping);
        if (stopping) void stopping.catch(() => undefined);
        else process.kill();
        this.clear(process);
        stopPositionPolling();
    }

    async tryReuse(
        options: VlcReuseOptions
    ): Promise<ExternalPlayerSession | null> {
        const { process: reusedProcess, rcPort: reusedRcPort } = this;
        if (!reusedProcess || reusedProcess.killed || !reusedRcPort)
            return null;

        const { session, state } = options;
        const cancelled = this.watchStop();
        let reusedProcessSessionId = this.processSessionIds.get(reusedProcess);
        const order = ++this.reuseOrder;
        const supersededOrder = () => order < this.dispatchedReuse;
        const replaced = () =>
            this.process !== reusedProcess &&
            (session.launchId && !session.contentInfo
                ? externalPlayerSessions.isNewerLaunch(
                      this.processSessionId,
                      session
                  )
                : this.process !== null);
        const superseded = () =>
            state.contentMutated
                ? !this.owns(reusedProcess, session.id)
                : supersededOrder() || replaced();
        const lostChild = () =>
            hasExited(reusedProcess) ||
            (!state.contentMutated && this.process !== reusedProcess);
        const retire = () => {
            const snapshot = externalPlayerSessions.getSession(session.id);
            return snapshot?.status === 'error'
                ? snapshot
                : (externalPlayerSessions.markClosed(session.id) ?? session);
        };
        const unverifyAfterClear = (owner: string) => {
            if (!state.contentMutated && order === this.dispatchedReuse)
                markVlcInputUnverified(owner);
        };
        const restoreOwner = (owner: string) => {
            unverifyAfterClear(owner);
            externalPlayerSessions.restoreActiveSession(owner, session.id);
        };
        let retryableClose: Promise<void> | null = null;
        let launchClose: Promise<void> | null = null;
        let fallbackTeardown: Promise<void> | undefined;
        let ownsFailedTeardown = false;
        const settleCancelled = async () => {
            const stopped = this.storedStops.has(reusedProcess);
            if (!stopped && !this.owns(reusedProcess, session.id))
                return retire();
            try {
                await (this.storedStops.get(reusedProcess) ??
                    externalPlayerProcessTeardownGate.terminate(reusedProcess, {
                        sendTerminationSignal: !stopped,
                    }));
            } catch (error) {
                ownsFailedTeardown = true;
                return (
                    externalPlayerSessions.markError(
                        session.id,
                        error instanceof Error ? error.message : String(error),
                        { canClose: true }
                    ) ?? session
                );
            }
            return retire();
        };

        const ownsReusedProcess = () =>
            ownsFailedTeardown ||
            this.processSessionIds.get(reusedProcess) === session.id ||
            externalPlayerSessions.getActiveSessionId() === session.id;
        const closeReusedProcess = async () => {
            if (hasExited(reusedProcess)) return;
            externalPlayerProcessTeardownGate.beginTeardown(reusedProcess);
            try {
                await sendVlcRcCommand(reusedRcPort, 'quit');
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
            state.closeRequested = true;
            const owner = this.processSessionIds.get(reusedProcess);
            if (
                exact &&
                !ownsFailedTeardown &&
                !(launchClose ?? fallbackTeardown) &&
                owner !== session.id &&
                (!state.contentMutated || superseded())
            ) {
                if (owner) restoreOwner(owner);
                return;
            }
            if (!fallbackTeardown && !ownsReusedProcess()) return;
            if (!retryableClose) {
                const closeAttempt = fallbackTeardown ?? closeReusedProcess();
                retryableClose = closeAttempt;
                launchClose ??= closeAttempt;
                void closeAttempt.catch((error) => {
                    if (retryableClose === closeAttempt) retryableClose = null;
                    ownsFailedTeardown = state.teardownUnconfirmed = true;
                    externalPlayerSessions.markError(
                        session.id,
                        error instanceof Error ? error.message : String(error),
                        { canClose: true }
                    );
                });
            }
            state.requestedClose = retryableClose;
            return retryableClose;
        });

        try {
            await sendVlcRcCommands(
                reusedRcPort,
                buildVlcEnqueueCommands({
                    url: options.url,
                    title: options.title,
                    userAgent: options.effectiveUserAgent,
                    referer: options.effectiveReferer,
                    origin: options.effectiveOrigin,
                    headers: options.mergedHeaders,
                    startTime: options.startTime,
                }),
                () => (this.dispatchedReuse = order),
                () => {
                    state.contentMutated = true;
                    reusedProcessSessionId =
                        this.processSessionIds.get(reusedProcess) ??
                        reusedProcessSessionId;
                    this.processSessionId = session.id;
                    this.processSessionIds.set(reusedProcess, session.id);
                    if (reusedProcessSessionId) {
                        externalPlayerSessions.markClosed(
                            reusedProcessSessionId
                        );
                        options.stopPositionPolling(reusedProcessSessionId);
                    }
                },
                (index) => {
                    if (
                        state.closeRequested ||
                        cancelled() ||
                        supersededOrder() ||
                        superseded() ||
                        lostChild()
                    )
                        return false;
                    // Both clear and add change playback.
                    if (index < 2)
                        externalPlayerProcessTeardownGate.assertLaunchAllowed();
                    return true;
                }
            );
            if (state.closeRequested) return await finishRequestedClose();
            if (cancelled()) return await settleCancelled();
            if (superseded()) return retire();
            if (lostChild()) return state.contentMutated ? retire() : null;
            let lastSnapshot: ExternalPlaybackSnapshot | null = null;
            if (options.contentInfo) {
                options.startPositionPolling(
                    reusedRcPort,
                    options.contentInfo,
                    session.id,
                    (snapshot) => {
                        lastSnapshot = snapshot;
                    },
                    () => {
                        if (
                            lastSnapshot &&
                            externalPlayerSessions.getSession(session.id)
                                ?.status !== 'closed'
                        ) {
                            sendPlaybackPositionUpdate(
                                session.id,
                                options.contentInfo as PlayerContentInfo,
                                lastSnapshot
                            );
                        }
                        externalPlayerSessions.markClosed(session.id);
                    }
                );
            }
            return (
                markVlcOpened(
                    session.id,
                    () =>
                        this.canPoll(reusedProcess, session.id)
                            ? reusedRcPort
                            : 0,
                    options,
                    true
                ) ?? session
            );
        } catch (error) {
            const current = externalPlayerSessions.getSession(session.id);
            if (current?.status === 'closed') return current;
            if (state.closeRequested) return await finishRequestedClose();
            if (cancelled()) return await settleCancelled();
            if (superseded()) return retire();
            if (lostChild()) return state.contentMutated ? retire() : null;
            if (supersededOrder()) return current ?? session;
            if (readExternalPlayerErrorCode(error) === 'previous-closing') {
                const owner = this.processSessionIds.get(reusedProcess);
                if (state.contentMutated) state.teardownUnconfirmed = true;
                else if (
                    owner &&
                    !externalPlayerProcessTeardownGate.isStopping(reusedProcess)
                )
                    restoreOwner(owner);
                throw error;
            }
            console.error('VLC reuse failed; spawning fresh:', error);

            if (state.contentMutated)
                this.recoveringChildren.add(reusedProcess);
            else
                unverifyAfterClear(
                    this.sessionIdFor(reusedProcess, session.id)
                );
            try {
                fallbackTeardown =
                    externalPlayerProcessTeardownGate.terminate(reusedProcess);
                await fallbackTeardown;
            } catch (teardownError) {
                state.teardownUnconfirmed = true;
                throw teardownError;
            } finally {
                fallbackTeardown = undefined;
                this.recoveringChildren.delete(reusedProcess);
            }
            this.clear(reusedProcess);
            options.stopPositionPolling(
                state.contentMutated
                    ? session.id
                    : (reusedProcessSessionId ?? session.id)
            );
            if (state.closeRequested) return await finishRequestedClose();
            if (cancelled()) return await settleCancelled();
            return null;
        }
    }
}
