import type { ChildProcess } from 'child_process';
import {
    ExternalPlayerSession,
    PlayerContentInfo,
    readExternalPlayerErrorCode,
} from '@iptvnator/shared/interfaces';
import {
    MPV_PLAYER_ARGUMENTS,
    MPV_REUSE_INSTANCE,
    store,
} from '../services/store.service';
import {
    buildExternalPlayerSpawnSpec,
    buildFreshMpvArgs,
    buildPlayerArgsWithCustomArguments,
    isRunningInFlatpak,
    resolveExternalPlayerLaunchContext,
    shouldReuseMpvInstance,
    shouldUseMpvSocketBridge,
} from './external-player-launch-context';
import { mpvHttpOptions } from './mpv-http-options';
import { traceOpenMpvPlayer } from './mpv-open-trace';
import { getMpvPath } from './mpv-path';
import { getPlayerProxyUrl } from '../services/proxy-bridge.service';
import { resolveEffectiveExternalPlaybackRequest } from './external-player-playback-request';
import {
    buildPlayerStartError,
    externalPlayerSessions,
    traceExternalPlayer,
} from './external-player-runtime';
import { externalPlayerProcessTeardownGate } from './external-player-process';
import {
    assertQueuedLaunchAllowed,
    MpvLaunchQueue,
    QueuedMpvLaunch,
    settleCancelledQueuedLaunch,
} from './mpv-launch-queue';
import { MpvReusableProcess } from './mpv-reusable-process';
import type { MpvReuseAttemptState } from './mpv-reuse-types';
import {
    completeFreshMpvLaunch,
    freshMpvChildTermination,
    prepareFreshMpvPlayback,
    settleVetoedFreshMpvLaunch,
} from './mpv-ipc-playback';
import {
    createMpvIpcEndpoint,
    spawnPlayerWithEndpoint,
} from './mpv-ipc-endpoint';
import {
    attachMpvOutputHandlers,
    markMpvExitFailure,
} from './mpv-output-errors';
import {
    startPositionPolling,
    stopPositionPolling,
} from './mpv-position-polling';

export interface OpenExternalPlayerRequest {
    url: string;
    title: string;
    thumbnail?: string;
    userAgent?: string;
    referer?: string;
    origin?: string;
    contentInfo?: PlayerContentInfo;
    startTime?: number;
    headers?: Record<string, string>;
    launchId?: string;
    requestId?: string;
}

const reusableMpvProcess = new MpvReusableProcess();
export function setMpvReuseInstance(reuseInstance: boolean): void {
    traceExternalPlayer('set mpv reuse instance', { reuseInstance });
    store.set(MPV_REUSE_INSTANCE, reuseInstance);

    if (!reuseInstance) {
        reusableMpvProcess.stopStored(
            'clean up mpv process after disabling reuse',
            stopPositionPolling,
            true
        );
    }
}

/**
 * Kill the MPV instance kept alive for reuse. The reused process is spawned
 * non-detached with piped stdio, so without an explicit kill it outlives the
 * app and keeps playing after quit.
 */
export function shutdownMpvSession(): void {
    mpvLaunchQueue.cancelAll();
    reusableMpvProcess.stopStored(
        'kill reused mpv process on app shutdown',
        stopPositionPolling
    );
    stopPositionPolling();
}

// MPV launches run one at a time; see MpvLaunchQueue. Each launch begins its
// session at once, so the newest launch is the active one Stop targets.
const mpvLaunchQueue = new MpvLaunchQueue(() =>
    reusableMpvProcess.storedOwnerSessionId()
);

export function openMpvPlayer(
    request: OpenExternalPlayerRequest
): Promise<ExternalPlayerSession> {
    try {
        externalPlayerProcessTeardownGate.assertLaunchAllowed();
    } catch (error) {
        return Promise.reject(error);
    }
    const displacedSessionId = externalPlayerSessions.getActiveSessionId();
    const session = externalPlayerSessions.beginSession({
        ...request,
        player: 'mpv',
        streamUrl: request.url,
    });
    return mpvLaunchQueue.enqueue(session, (queue) =>
        launchMpvPlayer(request, session, displacedSessionId, queue)
    );
}

async function launchMpvPlayer(
    request: OpenExternalPlayerRequest,
    session: ExternalPlayerSession,
    displacedSessionId: string | null,
    queue: QueuedMpvLaunch,
    forcePositional = false
): Promise<ExternalPlayerSession> {
    const {
        url,
        title,
        userAgent,
        referer,
        origin,
        contentInfo,
        startTime,
        headers,
    } = request;
    const current = externalPlayerSessions.getSession(session.id);
    const settleStop = () =>
        settleCancelledQueuedLaunch(session, queue.pendingStop());
    // Stopped while it waited in the queue, directly or by a later Stop.
    if (current?.status === 'closed') return current;
    if (queue.queued && queue.cancelled()) return settleStop();
    if (queue.queued) {
        // The last started launch owns the child the gate waits for; the
        // session displaced at enqueue time is the fallback.
        assertQueuedLaunchAllowed(session, [
            queue.lastStartedSessionId(),
            displacedSessionId,
        ]);
    }
    queue.markInFlight();
    const previousProcessSessionId = reusableMpvProcess.currentSessionId();
    const reuseState: MpvReuseAttemptState = {
        teardownUnconfirmed: false,
        contentMutated: false,
    };
    let freshTeardownUnconfirmed = false;

    try {
        const isFlatpak = isRunningInFlatpak();
        const mpvLaunchContext = resolveExternalPlayerLaunchContext(
            'mpv',
            getMpvPath({ isFlatpak }),
            { isFlatpak }
        );
        const customMpvArguments = store.get(MPV_PLAYER_ARGUMENTS, '');
        const requestedReuseInstance = store.get(MPV_REUSE_INSTANCE, false);
        const reuseInstance = shouldReuseMpvInstance(
            requestedReuseInstance,
            isFlatpak
        );
        // A retained process cannot change its --http-proxy arg. When the player
        // proxy route changed since it launched, replace it so the fresh process
        // uses the new route instead of reusing a stale one.
        if (
            reuseInstance &&
            reusableMpvProcess.proxyRouteChanged(getPlayerProxyUrl())
        ) {
            reusableMpvProcess.stopStored(
                'replace reused mpv process after proxy route change',
                stopPositionPolling,
                true
            );
        }
        const useSocketBridge = shouldUseMpvSocketBridge(isFlatpak);
        const playback = resolveEffectiveExternalPlaybackRequest({
            url,
            userAgent,
            referer,
            origin,
            headers,
        });

        const httpOptions = mpvHttpOptions(playback);

        traceOpenMpvPlayer({
            launchContext: mpvLaunchContext,
            requestedReuseInstance,
            reuseInstance,
            url,
            playback,
            contentInfo,
            startTime,
            customArguments: customMpvArguments,
        });

        if (reuseInstance && !forcePositional) {
            const reused = await reusableMpvProcess.tryReuse({
                session,
                previousProcessSessionId,
                url,
                title,
                httpOptions,
                contentInfo,
                startTime,
                state: reuseState,
                startPositionPolling,
                stopPositionPolling,
            });
            if (reused) return reused;
            if (queue.stopped()) return settleStop();
        }

        const endpoint = useSocketBridge ? createMpvIpcEndpoint() : undefined;
        const socketPath = endpoint?.path ?? null;
        const tracksProcess = reuseInstance && !!socketPath;
        const guideLaunch = !!session.launchId && !contentInfo;
        const { media, overrides, startupOptions } = prepareFreshMpvPlayback(
            mpvLaunchContext.playerPath,
            socketPath,
            tracksProcess,
            guideLaunch,
            forcePositional,
            httpOptions
        );
        if (tracksProcess) media?.watchStop(reusableMpvProcess.watchStop());
        const args = buildFreshMpvArgs(socketPath, {
            ...startupOptions,
            title,
            startTime,
            customArguments: customMpvArguments,
        });
        if (!media) args.push(url);

        let fallingBack = false;
        let requestedClose: Promise<void> | undefined;
        const terminate = freshMpvChildTermination();
        const proc = await new Promise<ChildProcess>((resolve, reject) => {
            let settled = false;
            const resolveLaunch = () => {
                if (settled) return;
                settled = true;
                clearTimeout(startConfirmationTimer);
                resolve(proc);
            };
            const rejectLaunch = (error: Error) => {
                if (settled) return;
                settled = true;
                clearTimeout(startConfirmationTimer);
                reject(error);
            };
            const spawnSpec = buildExternalPlayerSpawnSpec(
                mpvLaunchContext,
                buildPlayerArgsWithCustomArguments(customMpvArguments, args)
            );
            // Reuse teardown yields while waiting for the old child. Another
            // external process may enter teardown during that window, so the
            // process-wide invariant must be checked at the actual spawn too.
            const proc = spawnPlayerWithEndpoint(
                spawnSpec.command,
                spawnSpec.args,
                tracksProcess,
                endpoint
            );

            attachMpvOutputHandlers(proc);

            proc.on('error', (err) => {
                media?.abort();
                console.error('Failed to start MPV player:', err);
                const processSessionId = reusableMpvProcess.sessionIdFor(
                    proc,
                    session.id
                );
                reusableMpvProcess.clear(proc);
                stopPositionPolling(processSessionId);
                if (fallingBack) return resolveLaunch();
                externalPlayerSessions.markError(
                    processSessionId,
                    `Failed to start MPV player: ${err.message}`,
                    { code: 'start-failed' }
                );
                rejectLaunch(
                    buildPlayerStartError('MPV', err, mpvLaunchContext)
                );
            });

            proc.on('exit', (code) => {
                media?.abort();
                const processSessionId = reusableMpvProcess.sessionIdFor(
                    proc,
                    session.id
                );
                reusableMpvProcess.clear(proc);
                stopPositionPolling(processSessionId);
                const stopping =
                    externalPlayerSessions.isCloseRequested(processSessionId);
                fallingBack ||= !!media?.awaitingDispatch && !stopping;
                if (fallingBack && !stopping) return resolveLaunch();
                if (code && !stopping)
                    markMpvExitFailure(processSessionId, code);
                else externalPlayerSessions.markClosed(processSessionId);
                resolveLaunch();
            });

            if (tracksProcess && socketPath) {
                reusableMpvProcess.track(
                    proc,
                    socketPath,
                    session.id,
                    overrides,
                    getPlayerProxyUrl()
                );
            } else proc.unref();

            const closeChild = async () => {
                media?.abort();
                if (
                    tracksProcess &&
                    !reusableMpvProcess.owns(proc, session.id)
                ) {
                    return;
                }
                try {
                    await terminate(proc);
                } catch (error) {
                    const teardownError =
                        error instanceof Error
                            ? error
                            : new Error(String(error));
                    freshTeardownUnconfirmed = true;
                    externalPlayerSessions.markError(
                        session.id,
                        teardownError.message,
                        { canClose: true }
                    );
                    rejectLaunch(teardownError);
                    throw teardownError;
                }
            };
            externalPlayerSessions.attachCloser(
                session.id,
                () => (requestedClose = closeChild())
            );
            if (!tracksProcess && media)
                mpvLaunchQueue.watchDetachedDispatch(session.id, media);

            if (useSocketBridge && contentInfo && socketPath) {
                startPositionPolling(socketPath, contentInfo, session.id);
            }

            const startConfirmationTimer = setTimeout(() => {
                if (!proc.killed) resolveLaunch();
            }, 100);
            startConfirmationTimer.unref();
        });

        const opened = await completeFreshMpvLaunch(
            session,
            socketPath,
            () =>
                !tracksProcess ||
                reusableMpvProcess.currentSessionId() === session.id,
            guideLaunch,
            media,
            tracksProcess
        );
        media?.settleDispatch();
        if (opened && !fallingBack && !requestedClose && !media?.stopped)
            return opened;
        fallingBack = true;
        try {
            await (requestedClose ?? terminate(proc));
        } catch (error) {
            fallingBack = false;
            freshTeardownUnconfirmed = true;
            throw error;
        }
        if (queue.stopped() || requestedClose || media?.stopped)
            return settleStop();
        const vetoed = settleVetoedFreshMpvLaunch(session.id);
        if (vetoed) return vetoed;
        return launchMpvPlayer(
            request,
            session,
            displacedSessionId,
            queue,
            true
        );
    } catch (error) {
        console.error('Error opening MPV player:', error);
        if (!reuseState.teardownUnconfirmed && !freshTeardownUnconfirmed)
            stopPositionPolling(session.id);
        const restoredSession =
            reuseState.teardownUnconfirmed &&
            !reuseState.contentMutated &&
            displacedSessionId
                ? externalPlayerSessions.restoreActiveSession(
                      displacedSessionId,
                      session.id
                  )
                : null;
        externalPlayerSessions.markError(
            session.id,
            error instanceof Error ? error.message : String(error),
            {
                code: readExternalPlayerErrorCode(error) ?? undefined,
                canClose:
                    freshTeardownUnconfirmed ||
                    (reuseState.teardownUnconfirmed &&
                        (reuseState.contentMutated || !restoredSession)),
            }
        );
        throw error;
    }
}
