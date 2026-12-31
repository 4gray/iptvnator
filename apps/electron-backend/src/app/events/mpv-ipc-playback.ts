import type { ChildProcess } from 'node:child_process';
import type {
    ExternalPlayerNavigationEvent,
    ExternalPlayerSession,
} from '@iptvnator/shared/interfaces';
import { MpvHttpOverrides, type MpvHttpOptions } from './mpv-http-options';
import { externalPlayerProcessTeardownGate } from './external-player-process';
import { externalPlayerSessions } from './external-player-runtime';
import { getPlayerProxyUrl } from '../services/proxy-bridge.service';
import {
    allowExternalPlayerMediaDispatch,
    markExternalPlayerOpened,
} from './external-player-idle-monitor';
import {
    MPV_IPC_COMMAND_TIMEOUT_MS,
    MpvIpcCommandError,
    type MpvMediaOutcome,
    type MpvIpcCommandOptions,
    sendMpvCommand,
} from './mpv-ipc-command';

import {
    bindMpvNavigation,
    isMpvNavigationSession,
    publishMpvNavigation,
    type NavigationRequest,
    type NavigationStateUpdate,
} from './mpv-navigation-session';
export {
    bindMpvNavigation,
    isMpvNavigationSession,
    publishMpvNavigation,
    requestExternalPlayerNext,
    requestExternalPlayerPrevious,
    setExternalPlayerNavigationState,
    shouldObserveMpvMedia,
} from './mpv-navigation-session';

export function freshMpvChildTermination() {
    let pending: Promise<void> | undefined;
    return (child: ChildProcess) =>
        (pending ??= externalPlayerProcessTeardownGate
            .terminate(child)
            .finally(() => {
                pending = undefined;
            }));
}

export function settleVetoedFreshMpvLaunch(sessionId: string) {
    const session = externalPlayerSessions.getSession(sessionId);
    if (session?.errorCode === 'previous-closing')
        return externalPlayerSessions.updateSession(sessionId, {
            canClose: false,
        });
}

type ConfigureMpvHttp = (
    socketPath: string,
    shouldDispatch: () => boolean
) => Promise<boolean>;

function prepareFreshMpvMedia(
    playerPath: string,
    configureHttp?: ConfigureMpvHttp
) {
    if (/(?:^|[\\/])iina(?:-cli)?$/i.test(playerPath)) return undefined;
    const controller = new AbortController();
    let awaitingDispatch = true;
    let stopped = () => false;
    return {
        signal: controller.signal,
        configureHttp,
        abort: () => controller.abort(),
        watchStop: (watcher: () => boolean) => {
            stopped = watcher;
        },
        get stopped() {
            return stopped();
        },
        get awaitingDispatch() {
            return awaitingDispatch && !stopped();
        },
        settleDispatch: () => {
            awaitingDispatch = false;
        },
    };
}

export function prepareFreshMpvPlayback(
    playerPath: string,
    socketPath: string | null,
    tracksProcess: boolean,
    guideLaunch: boolean,
    forcePositional: boolean,
    options: MpvHttpOptions
) {
    const hasOverrides = Object.keys(options).length > 0;
    const overrides = new MpvHttpOverrides();
    const configure =
        tracksProcess && hasOverrides
            ? (socket: string, shouldDispatch: () => boolean) =>
                  overrides.apply(socket, options, shouldDispatch)
            : undefined;
    const media =
        socketPath && !forcePositional && (guideLaunch || configure)
            ? prepareFreshMpvMedia(playerPath, configure)
            : undefined;
    const startupOptions = media && configure ? {} : options;
    return {
        media,
        overrides: hasOverrides && (!media || !configure) ? null : overrides,
        startupOptions: {
            // Only a reused instance idles between loads (#1736).
            keepAlive: tracksProcess,
            userAgent: startupOptions['user-agent'],
            referer: startupOptions.referrer,
            headerArgument: startupOptions['http-header-fields'],
            playerPath,
            proxyUrl: getPlayerProxyUrl() ?? undefined,
        },
    };
}

export function mpvMediaObservation(
    sessionId: string,
    signal: AbortSignal,
    hasOwner: () => boolean,
    navigationOwner = hasOwner
): NonNullable<MpvIpcCommandOptions['media']> {
    return {
        signal,
        onOutcome: (loaded) => {
            if (hasOwner()) publishMpvMediaOutcome(sessionId, loaded);
        },
        ...(isMpvNavigationSession(
            externalPlayerSessions.getSession(sessionId)
        ) && {
            bindNavigation: (
                request: NavigationRequest,
                setState: NavigationStateUpdate
            ) => bindMpvNavigation(sessionId, request, setState),
            onNavigation: (
                entryId: number,
                type: ExternalPlayerNavigationEvent['type']
            ) => {
                if (navigationOwner())
                    publishMpvNavigation(sessionId, entryId, type);
            },
        }),
    };
}

export function publishMpvMediaOutcome(
    sessionId: string,
    loaded: MpvMediaOutcome
): void {
    const current = externalPlayerSessions.getSession(sessionId);
    if (
        !current ||
        current.status === 'closed' ||
        current.status === 'error' ||
        externalPlayerSessions.isCloseRequested(sessionId)
    )
        return;
    externalPlayerSessions.updateSession(
        sessionId,
        loaded === undefined || loaded === 'unsupported'
            ? {
                  mediaLoaded: false,
                  playbackUnverified: true,
                  ...(loaded === 'unsupported' && {
                      mediaObservationUnavailable: true,
                  }),
              }
            : loaded
              ? {
                    mediaLoaded: true,
                    playbackIdle: false,
                    playbackUnverified: undefined,
                }
              : { mediaLoaded: false, playbackIdle: true }
    );
}

export function markMpvOpened(
    sessionId: string,
    socketPath?: string | null,
    hasOwner = () => true,
    { confirmFreshMedia = false, reuseAvailable = false } = {}
) {
    const current = externalPlayerSessions.getSession(sessionId);
    if (current?.launchId && current.status === 'launching')
        externalPlayerSessions.updateSession(sessionId, {
            reuseAvailable,
            ...(confirmFreshMedia &&
                current.mediaLoaded !== true && {
                    mediaLoaded: false,
                    playbackUnverified: socketPath
                        ? current.playbackUnverified
                        : true,
                    mediaObservationUnavailable: socketPath
                        ? current.mediaObservationUnavailable
                        : true,
                }),
        });
    return markExternalPlayerOpened(
        sessionId,
        socketPath
            ? async (shouldDispatch) => {
                  if (!hasOwner()) return undefined;
                  const canRead = () => shouldDispatch() && hasOwner();
                  const reply = await sendMpvCommand(
                      socketPath,
                      'get_property',
                      ['idle-active'],
                      { shouldDispatch: canRead }
                  );
                  if (!canRead()) return undefined;
                  return reply && typeof reply.data === 'boolean'
                      ? reply.data
                      : null;
              }
            : undefined
    );
}

export async function completeFreshMpvLaunch(
    session: ExternalPlayerSession,
    socketPath: string | null,
    hasOwner: () => boolean,
    guideLaunch: boolean,
    media: ReturnType<typeof prepareFreshMpvMedia> | undefined,
    tracksProcess: boolean
): Promise<ExternalPlayerSession | null> {
    const signal = media?.signal;
    if (socketPath && signal && !signal.aborted) {
        const current = externalPlayerSessions.getSession(session.id);
        if (guideLaunch && current?.status === 'launching')
            externalPlayerSessions.updateSession(session.id, {
                mediaLoaded: false,
            });
        if (
            !(await loadFreshMpvMedia(
                session.id,
                socketPath,
                session.streamUrl,
                hasOwner,
                signal,
                media.settleDispatch,
                media.configureHttp,
                guideLaunch
            ))
        )
            return null;
    }
    if (media?.stopped) return null;
    if (signal?.aborted)
        return externalPlayerSessions.getSession(session.id) ?? session;
    markMpvOpened(
        session.id,
        guideLaunch && !signal ? null : socketPath,
        hasOwner,
        {
            confirmFreshMedia: guideLaunch,
            reuseAvailable: tracksProcess && guideLaunch && !!media,
        }
    );
    return externalPlayerSessions.getSession(session.id) ?? session;
}

/** Dispatch once the new child exposes IPC. Guide launches observe that exact entry. */
export async function loadFreshMpvMedia(
    sessionId: string,
    socketPath: string,
    url: string,
    hasOwner: () => boolean,
    signal: AbortSignal,
    onDispatched?: () => void,
    configureHttp?: ConfigureMpvHttp,
    observeMedia = true
): Promise<boolean> {
    const deadline = Date.now() + MPV_IPC_COMMAND_TIMEOUT_MS;
    const shouldDispatch = () => {
        const status = externalPlayerSessions.getSession(sessionId)?.status;
        return (
            !signal.aborted &&
            hasOwner() &&
            (status === 'launching' ||
                status === 'opened' ||
                status === 'playing')
        );
    };
    let configured = !configureHttp;
    while (shouldDispatch()) {
        try {
            const allowDispatch = () =>
                shouldDispatch() && allowExternalPlayerMediaDispatch(sessionId);
            if (configureHttp && !configured) {
                if (!(await configureHttp(socketPath, allowDispatch)))
                    return false;
                configured = true;
            }
            const reply = await sendMpvCommand(
                socketPath,
                'loadfile',
                [url, 'replace'],
                {
                    shouldDispatch: allowDispatch,
                    onDispatched,
                    media: observeMedia
                        ? mpvMediaObservation(sessionId, signal, shouldDispatch)
                        : undefined,
                }
            );
            return reply !== false;
        } catch (error) {
            if (
                error instanceof MpvIpcCommandError &&
                !error.dispatched &&
                shouldDispatch()
            ) {
                if (Date.now() >= deadline) return false;
                await new Promise<void>((resolve) =>
                    setTimeout(resolve, 50).unref()
                );
                continue;
            }
            if (!configured || !observeMedia) return false;
            if (shouldDispatch()) publishMpvMediaOutcome(sessionId, undefined);
            return true;
        }
    }
    return true;
}
