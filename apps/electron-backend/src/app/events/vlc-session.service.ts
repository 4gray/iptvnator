import { AddressInfo, createServer } from 'net';
import {
    PlayerContentInfo,
    readExternalPlayerErrorCode,
    XTREAM_CLIENT_USER_AGENT,
} from '@iptvnator/shared/interfaces';
import {
    VLC_PLAYER_ARGUMENTS,
    VLC_PLAYER_PATH,
    VLC_REUSE_INSTANCE,
    store,
} from '../services/store.service';
import { getPlayerProxyUrl } from '../services/proxy-bridge.service';
import {
    buildExternalPlayerSpawnSpec,
    buildPlayerArgsWithCustomArguments,
    getDefaultVlcPath,
    isRunningInFlatpak,
    normalizeCustomPlayerPath,
    parseExternalPlayerArguments,
    PlayerPathOptions,
    resolveExternalPlayerLaunchContext,
    shouldReuseVlcInstance,
} from './external-player-launch-context';
import { resolveEffectiveExternalPlaybackRequest } from './external-player-playback-request';
import { ExternalPlayerPositionPollers } from './external-player-position-pollers';
import {
    buildPlayerStartError,
    ExternalPlaybackSnapshot,
    externalPlayerSessions,
    maskUrlForLogs,
    sendPlaybackActivityUpdate,
    sendPlaybackPositionUpdate,
    sendPlayerErrorNotification,
    traceExternalPlayer,
} from './external-player-runtime';
import { externalPlayerProcessTeardownGate } from './external-player-process';
import {
    createPrivatePlayerIpcEndpoint,
    spawnPlayerWithEndpoint,
} from './mpv-ipc-endpoint';
import {
    getVlcPlaybackSnapshot,
    getVlcPlaybackState,
    markVlcOpened,
    type VlcRcAddress,
} from './vlc-rc';
export {
    buildVlcEnqueueCommands,
    parseVlcRcNumericResponse,
    parseVlcRcPlaybackState,
} from './vlc-rc';
import { VlcReusableProcess } from './vlc-reusable-process';
import type { VlcReuseAttemptState } from './vlc-reuse-types';
import { createLogger } from '@iptvnator/shared/logging';

const logger = createLogger('VLC');

export interface OpenVlcPlayerRequest {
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

const reusableVlcProcess = new VlcReusableProcess();
const vlcPollers = new ExternalPlayerPositionPollers();

function getVlcPath(options: PlayerPathOptions = {}): string {
    return (
        normalizeCustomPlayerPath(store.get(VLC_PLAYER_PATH)) ??
        getDefaultVlcPath(options)
    );
}

function stopVlcPositionPolling(sessionId?: string): void {
    vlcPollers.stop(sessionId);
}

function startVlcPositionPolling(
    port: VlcRcAddress,
    contentInfo: PlayerContentInfo,
    sessionId: string,
    onSnapshot?: (snapshot: ExternalPlaybackSnapshot) => void,
    onStopped?: () => void
): void {
    vlcPollers.start(sessionId, 1500, 2000, async (isCurrent) => {
        const primary = vlcPollers.isPrimary(sessionId);
        // A reply requested before a newer window launched should not
        // change the old session. Its next poll observes it in the background.
        const ownsReply = () =>
            isCurrent() && primary === vlcPollers.isPrimary(sessionId);
        try {
            const snapshot = await getVlcPlaybackSnapshot(port);
            if (!ownsReply()) return;
            if (snapshot) {
                if (primary) {
                    onSnapshot?.(snapshot);
                    sendPlaybackPositionUpdate(
                        sessionId,
                        contentInfo,
                        snapshot
                    );
                } else {
                    sendPlaybackActivityUpdate(
                        sessionId,
                        contentInfo,
                        snapshot.positionSeconds
                    );
                }
                return;
            }

            const playbackState = await getVlcPlaybackState(port);
            if (!ownsReply()) return;
            if (playbackState === 'stopped') {
                if (primary) onStopped?.();
                stopVlcPositionPolling(sessionId);
            }
        } catch {
            if (ownsReply()) stopVlcPositionPolling(sessionId);
        }
    });
}

function getFreePort(): Promise<number> {
    return new Promise((resolve, reject) => {
        const server = createServer();
        server.unref();
        server.on('error', reject);
        server.listen(0, '127.0.0.1', () => {
            const address = server.address() as AddressInfo;
            const port = address.port;
            server.close(() => {
                resolve(port);
            });
        });
    });
}

export function setVlcReuseInstance(reuseInstance: boolean): void {
    traceExternalPlayer('set vlc reuse instance', { reuseInstance });
    store.set(VLC_REUSE_INSTANCE, reuseInstance);

    if (!reuseInstance) {
        const sessionId = reusableVlcProcess.currentSessionId();
        reusableVlcProcess.stopStored(
            'clean up vlc process after disabling reuse',
            () => {
                if (sessionId) stopVlcPositionPolling(sessionId);
            },
            true
        );
    }
}

/**
 * Kill the VLC instance kept alive for reuse. The reused process is spawned
 * non-detached, so without an explicit kill it outlives the app and keeps
 * playing after quit.
 */
export function shutdownVlcSession(): void {
    reusableVlcProcess.stopStored(
        'kill reused vlc process on app shutdown',
        stopVlcPositionPolling
    );
    stopVlcPositionPolling();
}

/**
 * The VLC `--http-proxy` argument for the active player proxy, or none.
 * VLC takes host:port, not a URL; the loopback bridge is credential-free.
 */
function vlcProxyArgs(): string[] {
    const playerProxyUrl = getPlayerProxyUrl();
    return playerProxyUrl
        ? [`--http-proxy=${new URL(playerProxyUrl).host}`]
        : [];
}

export async function openVlcPlayer({
    url,
    title,
    thumbnail,
    userAgent,
    referer,
    origin,
    contentInfo,
    startTime,
    headers,
    launchId,
    requestId,
}: OpenVlcPlayerRequest) {
    externalPlayerProcessTeardownGate.assertLaunchAllowed();
    const isFlatpak = isRunningInFlatpak();
    const requestedReuseInstance = store.get(VLC_REUSE_INSTANCE, false);
    const reuseInstance = shouldReuseVlcInstance(
        requestedReuseInstance,
        isFlatpak
    );
    // A retained process cannot change its --http-proxy arg. When the player
    // proxy route changed since it launched, replace it so the fresh process
    // uses the new route instead of reusing a stale one.
    if (
        reuseInstance &&
        reusableVlcProcess.proxyRouteChanged(getPlayerProxyUrl())
    ) {
        const staleSessionId = reusableVlcProcess.currentSessionId();
        reusableVlcProcess.stopStored(
            'replace reused vlc process after proxy route change',
            () => {
                if (staleSessionId) stopVlcPositionPolling(staleSessionId);
            },
            true
        );
    }
    const stopped = reuseInstance ? reusableVlcProcess.watchStop() : undefined;
    const displacedSessionId = externalPlayerSessions.getActiveSessionId();
    const session = externalPlayerSessions.beginSession({
        player: 'vlc',
        launchId,
        requestId,
        title,
        thumbnail,
        streamUrl: url,
        contentInfo,
    });
    const reuseState: VlcReuseAttemptState = {
        teardownUnconfirmed: false,
        contentMutated: false,
        closeRequested: false,
        requestedClose: null,
    };
    let freshTeardownUnconfirmed = false;
    let closeRetained: (() => Promise<void>) | undefined;

    try {
        const vlcLaunchContext = resolveExternalPlayerLaunchContext(
            'vlc',
            getVlcPath({ isFlatpak }),
            { isFlatpak }
        );
        const customVlcArguments = store.get(VLC_PLAYER_ARGUMENTS, '');
        const guideLaunch = !!session.launchId && !contentInfo;
        const effectiveRequest = resolveEffectiveExternalPlaybackRequest({
            url,
            userAgent,
            referer,
            origin,
            headers,
        });
        if (guideLaunch)
            effectiveRequest.effectiveUserAgent =
                effectiveRequest.effectiveUserAgent?.trim() ||
                XTREAM_CLIENT_USER_AGENT;
        const {
            mergedHeaders,
            effectiveOrigin,
            effectiveReferer,
            effectiveUserAgent,
            headerFields,
        } = effectiveRequest;
        traceExternalPlayer('open vlc player', {
            path: vlcLaunchContext.playerPath,
            launchMode: vlcLaunchContext.mode,
            requestedReuseInstance,
            reuseInstance,
            stream: maskUrlForLogs(url),
            hasUserAgent: Boolean(effectiveUserAgent),
            hasReferer: Boolean(effectiveReferer),
            hasOrigin: Boolean(effectiveOrigin),
            hasContentInfo: Boolean(contentInfo),
            startTime: startTime ?? null,
            customArgumentCount:
                parseExternalPlayerArguments(customVlcArguments).length,
        });

        const superseded = () =>
            (guideLaunch || reusableVlcProcess.hasPrivateControl()) &&
            externalPlayerSessions.isNewerLaunch(
                reusableVlcProcess.currentSessionId(),
                session
            );
        while (reuseInstance) {
            if (stopped?.())
                return (
                    externalPlayerSessions.markClosed(session.id, true) ??
                    session
                );
            if (reuseState.closeRequested) break;
            if (superseded())
                return externalPlayerSessions.markClosed(session.id) ?? session;
            if (!guideLaunch || reusableVlcProcess.hasPrivateControl()) {
                const previousProcessSessionId =
                    reusableVlcProcess.currentSessionId();
                reuseState.contentMutated = false;
                const reused = await reusableVlcProcess.tryReuse({
                    session,
                    url,
                    title,
                    effectiveUserAgent,
                    effectiveReferer,
                    effectiveOrigin,
                    mergedHeaders,
                    contentInfo,
                    startTime,
                    state: reuseState,
                    startPositionPolling: startVlcPositionPolling,
                    stopPositionPolling: stopVlcPositionPolling,
                });
                if (reused) return reused;
                if (
                    guideLaunch &&
                    previousProcessSessionId !==
                        reusableVlcProcess.currentSessionId()
                )
                    continue;
            }
            closeRetained = reusableVlcProcess.replacementCloser(guideLaunch);
            if (!closeRetained) break;
            try {
                await closeRetained();
                closeRetained = undefined;
            } catch (error) {
                reuseState.teardownUnconfirmed = true;
                throw error;
            }
            if (!guideLaunch) break;
        }

        const privateEndpoint =
            guideLaunch && !isFlatpak
                ? createPrivatePlayerIpcEndpoint('vlc')
                : undefined;
        let rcPort: VlcRcAddress = privateEndpoint?.path ?? 0;
        if (!guideLaunch && (contentInfo || reuseInstance)) {
            try {
                rcPort = await getFreePort();
                traceExternalPlayer('using vlc rc port', { rcPort });
            } catch (e) {
                logger.error('Failed to get free port for VLC:', e);
            }
        }

        const args: string[] = [...vlcProxyArgs()];

        if (typeof rcPort === 'string') {
            args.push(
                '--extraintf=oldrc',
                `--rc-unix=${rcPort}`,
                '--rc-host=',
                '--rc-fake-tty'
            );
        } else if (rcPort) {
            args.push('--extraintf=rc');
            args.push(`--rc-host=127.0.0.1:${rcPort}`);
            if (process.platform === 'win32') {
                // Keep TCP control without VLC's separate DOS console.
                args.push('--rc-quiet');
            }
        }

        if (startTime) {
            args.push(`--start-time=${startTime}`);
        }
        args.push(url);

        if (effectiveUserAgent) {
            args.push(`:http-user-agent=${effectiveUserAgent}`);
        }

        if (effectiveReferer) {
            args.push(`:http-referrer=${effectiveReferer}`);
        }

        if (effectiveOrigin && !effectiveReferer) {
            args.push(`:http-referrer=${effectiveOrigin}`);
        }

        // Same field list MPV sends via --http-header-fields: a real
        // `Origin: ...` header (deduplicated against the merged headers)
        // plus every non-empty custom header.
        headerFields.forEach((field) => {
            args.push(`:http-header=${field}`);
        });

        if (title) {
            args.push(`:meta-title=${title}`);
        }

        traceExternalPlayer('vlc args prepared', {
            argCount: args.length,
            hasRcPort: !!rcPort,
        });
        let lastVlcSnapshot: ExternalPlaybackSnapshot | null = null;
        let getPlaybackRcPort: () => VlcRcAddress = () => 0;

        await new Promise<void>((resolve, reject) => {
            let settled = false;
            let closeRequested = false;
            let requestedClose: Promise<void> | null = null;

            const resolveSpawn = () => {
                if (settled) {
                    return;
                }

                settled = true;
                resolve();
            };

            const rejectSpawn = (error: Error) => {
                if (settled) {
                    return;
                }

                settled = true;
                reject(error);
            };

            const spawnVlc = (playerArgs: string[], isRetry = false) => {
                if (reuseState.closeRequested) {
                    privateEndpoint?.dispose();
                    closeRequested = true;
                    const pendingReuseClose =
                        reuseState.requestedClose ?? Promise.resolve();
                    void pendingReuseClose.then(() => {
                        externalPlayerSessions.markClosed(session.id);
                        resolveSpawn();
                    }, rejectSpawn);
                    return;
                }
                if (
                    externalPlayerSessions.getSession(session.id)?.status ===
                        'closed' ||
                    stopped?.() ||
                    (reuseInstance && superseded())
                ) {
                    privateEndpoint?.dispose();
                    closeRequested = true;
                    externalPlayerSessions.markClosed(session.id, stopped?.());
                    resolveSpawn();
                    return;
                }
                try {
                    // Port allocation and reuse fallback both yield. Another
                    // exact child can enter teardown during either wait, so
                    // the process-wide invariant must be checked at the
                    // actual spawn boundary as well as at request entry.
                    externalPlayerProcessTeardownGate.assertLaunchAllowed();
                } catch (error) {
                    privateEndpoint?.dispose();
                    const launchError =
                        error instanceof Error
                            ? error
                            : new Error(String(error));
                    if (settled) {
                        const current = externalPlayerSessions.getSession(
                            session.id
                        );
                        if (current?.status !== 'closed') {
                            externalPlayerSessions.markError(
                                session.id,
                                launchError.message,
                                {
                                    code:
                                        readExternalPlayerErrorCode(
                                            launchError
                                        ) ?? undefined,
                                }
                            );
                        }
                    } else {
                        rejectSpawn(launchError);
                    }
                    return;
                }
                const spawnSpec = buildExternalPlayerSpawnSpec(
                    vlcLaunchContext,
                    buildPlayerArgsWithCustomArguments(
                        customVlcArguments,
                        playerArgs
                    )
                );
                const trackProcess =
                    reuseInstance && (guideLaunch || (!isRetry && !!rcPort));
                const proc = spawnPlayerWithEndpoint(
                    spawnSpec.command,
                    spawnSpec.args,
                    trackProcess,
                    isRetry ? undefined : privateEndpoint,
                    guideLaunch ? 'ignore' : undefined
                );
                getPlaybackRcPort = () =>
                    !isRetry &&
                    !externalPlayerProcessTeardownGate.isStopping(proc) &&
                    (trackProcess
                        ? reusableVlcProcess.canPoll(proc, session.id)
                        : !!session.launchId)
                        ? rcPort
                        : 0;

                proc.once('spawn', () => {
                    if (closeRequested) return;
                    if (
                        isRetry &&
                        (session.launchId ||
                            externalPlayerSessions.getSession(session.id)
                                ?.playbackIdle !== undefined)
                    )
                        externalPlayerSessions.updateSession(session.id, {
                            playbackIdle: undefined,
                            reuseAvailable: false,
                            ...(session.launchId && !contentInfo
                                ? {
                                      mediaLoaded: false,
                                      playbackUnverified: true,
                                      mediaObservationUnavailable: true,
                                  }
                                : {}),
                        });
                    resolveSpawn();
                });

                if (trackProcess) {
                    reusableVlcProcess.track(
                        proc,
                        isRetry ? 0 : rcPort,
                        session.id,
                        getPlayerProxyUrl()
                    );
                    traceExternalPlayer('tracking vlc process for reuse', {
                        rcPort,
                    });
                }

                const markVlcSessionClosed = () => {
                    if (
                        externalPlayerSessions.getSession(session.id)
                            ?.status === 'closed'
                    ) {
                        return;
                    }

                    if (lastVlcSnapshot && contentInfo) {
                        sendPlaybackPositionUpdate(
                            session.id,
                            contentInfo,
                            lastVlcSnapshot
                        );
                    }

                    externalPlayerSessions.markClosed(session.id);
                };

                const flushVlcPlaybackPosition = async () => {
                    if (isRetry || !rcPort || !contentInfo) {
                        return;
                    }

                    const snapshot =
                        (await getVlcPlaybackSnapshot(rcPort)) ??
                        lastVlcSnapshot;
                    if (!snapshot) {
                        return;
                    }

                    lastVlcSnapshot = snapshot;
                    sendPlaybackPositionUpdate(
                        session.id,
                        contentInfo,
                        snapshot
                    );
                };

                externalPlayerSessions.attachCloser(session.id, () => {
                    closeRequested = true;
                    if (
                        trackProcess &&
                        !reusableVlcProcess.owns(proc, session.id)
                    ) {
                        return;
                    }
                    if (!requestedClose) {
                        // Position flush uses two bounded RC requests. Guard
                        // the exact child before either request yields so no
                        // replacement can reuse or overlap it while Stop is
                        // still preparing the teardown.
                        externalPlayerProcessTeardownGate.beginTeardown(proc);
                        const closeAttempt = (async () => {
                            await flushVlcPlaybackPosition();
                            await externalPlayerProcessTeardownGate.terminate(
                                proc
                            );
                        })();
                        requestedClose = closeAttempt;
                        void closeAttempt.catch((error) => {
                            if (requestedClose === closeAttempt) {
                                requestedClose = null;
                            }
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
                            rejectSpawn(teardownError);
                        });
                    }
                    return requestedClose;
                });
                if (!isRetry && !!rcPort && contentInfo) {
                    startVlcPositionPolling(
                        rcPort,
                        contentInfo,
                        session.id,
                        (snapshot) => {
                            lastVlcSnapshot = snapshot;
                        },
                        () => {
                            markVlcSessionClosed();
                        }
                    );
                }

                if (proc.stdout) {
                    proc.stdout.on('data', (data) => {
                        const output = data.toString().trim();
                        if (output) {
                            traceExternalPlayer('vlc stdout', { output });
                        }
                    });
                }

                if (proc.stderr) {
                    proc.stderr.on('data', (data) => {
                        const output = data.toString().trim();
                        if (output) {
                            logger.error('stderr:', output);
                        }
                    });
                }

                proc.on('error', (err) => {
                    logger.error('Failed to start VLC player:', err);
                    if (
                        !closeRequested &&
                        externalPlayerProcessTeardownGate.isTeardownPending(
                            proc
                        )
                    )
                        return;
                    const processSessionId = reusableVlcProcess.sessionIdFor(
                        proc,
                        session.id
                    );
                    reusableVlcProcess.clear(proc);
                    stopVlcPositionPolling(processSessionId);
                    if (reusableVlcProcess.isRecovering(proc)) return;
                    if (closeRequested) {
                        void requestedClose?.then(() => {
                            // A spawn failure reports `close` without an
                            // `exit` event. Close the exact session before
                            // settling OPEN_VLC_PLAYER so the renderer
                            // cannot receive a stale `opened` result.
                            externalPlayerSessions.markClosed(session.id);
                            resolveSpawn();
                        }, rejectSpawn);
                        return;
                    }
                    if (
                        processSessionId === session.id &&
                        !isRetry &&
                        !!rcPort
                    ) {
                        traceExternalPlayer(
                            'retry vlc without rc interface after start error'
                        );
                        const retryArgs = playerArgs.filter(
                            (arg) =>
                                !arg.includes('--extraintf') &&
                                !arg.includes('--rc-host') &&
                                !arg.includes('--rc-unix') &&
                                arg !== '--rc-fake-tty' &&
                                arg !== '--rc-quiet'
                        );
                        spawnVlc(retryArgs, true);
                    } else {
                        externalPlayerSessions.markError(
                            processSessionId,
                            `Failed to start VLC player: ${err.message}`,
                            { code: 'start-failed' }
                        );
                        rejectSpawn(
                            buildPlayerStartError('VLC', err, vlcLaunchContext)
                        );
                    }
                });

                proc.on('exit', (code) => {
                    traceExternalPlayer('vlc exited', { code });
                    const processSessionId = reusableVlcProcess.sessionIdFor(
                        proc,
                        session.id
                    );
                    reusableVlcProcess.clear(proc);
                    stopVlcPositionPolling(processSessionId);
                    if (reusableVlcProcess.isRecovering(proc)) return;
                    const stopping =
                        externalPlayerProcessTeardownGate.isTeardownPending(
                            proc
                        ) ||
                        externalPlayerSessions.isCloseRequested(
                            processSessionId
                        );

                    if (
                        !closeRequested &&
                        lastVlcSnapshot &&
                        contentInfo &&
                        externalPlayerSessions.getSession(session.id)
                            ?.status !== 'closed'
                    ) {
                        sendPlaybackPositionUpdate(
                            session.id,
                            contentInfo,
                            lastVlcSnapshot
                        );
                    }

                    if (
                        code === 1 &&
                        processSessionId === session.id &&
                        !closeRequested &&
                        !stopping &&
                        !isRetry &&
                        !!rcPort
                    ) {
                        traceExternalPlayer(
                            'retry vlc without rc interface after exit'
                        );
                        stopVlcPositionPolling(processSessionId);
                        const retryArgs = playerArgs.filter(
                            (arg) =>
                                !arg.includes('--extraintf') &&
                                !arg.includes('--rc-host') &&
                                !arg.includes('--rc-unix') &&
                                arg !== '--rc-fake-tty' &&
                                arg !== '--rc-quiet'
                        );
                        spawnVlc(retryArgs, true);
                        return;
                    }

                    if (code && !stopping) {
                        logger.error(`VLC exited with error code ${code}`);
                        sendPlayerErrorNotification(
                            'VLC',
                            `VLC player closed unexpectedly (exit code: ${code})`,
                            'closed-unexpectedly'
                        );
                        externalPlayerSessions.markError(
                            processSessionId,
                            `VLC player closed unexpectedly (exit code: ${code})`,
                            { code: 'closed-unexpectedly' }
                        );
                        resolveSpawn();
                        return;
                    }

                    externalPlayerSessions.markClosed(processSessionId);
                    resolveSpawn();
                });

                if (!trackProcess) {
                    proc.unref();
                }
            };

            spawnVlc(args);
        });

        return (
            markVlcOpened(
                session.id,
                () => getPlaybackRcPort(),
                effectiveRequest,
                reuseInstance
            ) ?? session
        );
    } catch (error) {
        logger.error('Error opening VLC player:', error);
        const restoredSession =
            reuseState.teardownUnconfirmed &&
            !reuseState.contentMutated &&
            displacedSessionId
                ? externalPlayerSessions.restoreActiveSession(
                      displacedSessionId,
                      session.id
                  )
                : null;
        if (reuseState.teardownUnconfirmed && !restoredSession && closeRetained)
            externalPlayerSessions.attachCloser(session.id, closeRetained);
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
