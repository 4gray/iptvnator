import { computed, Injectable, signal } from '@angular/core';
import {
    ExternalPlayerSession,
    ExternalPlayerNavigationState,
    PlayerContentInfo,
} from '@iptvnator/shared/interfaces';
import { Subject } from 'rxjs';

/** Launch order when both carry it, else the start time. */
function startedBefore(
    session: ExternalPlayerSession,
    other: ExternalPlayerSession
): boolean {
    if (session.launchOrder !== undefined && other.launchOrder !== undefined) {
        return session.launchOrder < other.launchOrder;
    }
    return Date.parse(session.startedAt) < Date.parse(other.startedAt);
}

@Injectable({
    providedIn: 'root',
})
export class ExternalPlaybackService {
    readonly activeSession = signal<ExternalPlayerSession | null>(null);
    private readonly userStops = new Subject<string>();
    private readonly episodeNavigationOwner = signal<string | null>(null);
    private readonly episodeNavigationBusy = signal(false);
    private readonly episodeNavigationAvailability = signal<
        | (Pick<ExternalPlayerNavigationState, 'canPrevious' | 'canNext'> & {
              sessionId: string;
          })
        | null
    >(null);
    private readonly canRequestEpisodeNavigation = computed(() => {
        const active = this.activeSession();
        return (
            !!active &&
            active.player === 'mpv' &&
            active.contentInfo?.contentType === 'episode' &&
            active.launchId === this.episodeNavigationOwner() &&
            active.mediaLoaded === true &&
            active.id === this.episodeNavigationAvailability()?.sessionId &&
            !active.closedByRequest &&
            active.status !== 'closed' &&
            active.status !== 'error' &&
            !this.episodeNavigationBusy()
        );
    });

    readonly canRequestNextEpisode = computed(
        () =>
            !!window.electron?.requestExternalPlayerNext &&
            this.canRequestEpisodeNavigation() &&
            this.episodeNavigationAvailability()?.canNext === true
    );
    readonly canRequestPreviousEpisode = computed(
        () =>
            !!window.electron?.requestExternalPlayerPrevious &&
            this.canRequestEpisodeNavigation() &&
            this.episodeNavigationAvailability()?.canPrevious === true
    );

    setEpisodeNavigationOwner(launchId: string | null): void {
        this.episodeNavigationOwner.set(launchId);
        this.episodeNavigationAvailability.set(null);
        this.episodeNavigationBusy.set(false);
    }

    setEpisodeNavigationAvailability(
        launchId: string,
        sessionId: string,
        state: Pick<ExternalPlayerNavigationState, 'canPrevious' | 'canNext'>
    ): void {
        const active = this.activeSession();
        if (
            this.episodeNavigationOwner() === launchId &&
            active?.launchId === launchId &&
            active.id === sessionId
        ) {
            this.episodeNavigationAvailability.set({
                sessionId,
                canPrevious: state.canPrevious,
                canNext: state.canNext,
            });
        }
    }

    setEpisodeNavigationBusy(launchId: string, busy: boolean): void {
        if (this.episodeNavigationOwner() === launchId)
            this.episodeNavigationBusy.set(busy);
    }

    requestNextEpisode(): void {
        const active = this.activeSession();
        if (active?.launchId && this.canRequestNextEpisode())
            void window.electron
                ?.requestExternalPlayerNext?.(active.id, active.launchId)
                .catch(() => undefined);
    }
    requestPreviousEpisode(): void {
        const active = this.activeSession();
        if (active?.launchId && this.canRequestPreviousEpisode())
            void window.electron
                ?.requestExternalPlayerPrevious?.(active.id, active.launchId)
                .catch(() => undefined);
    }
    readonly stopRequested = this.userStops.asObservable();
    private readonly stops = new Map<string, Promise<void>>();
    private readonly dismissedSessionId = signal<string | null>(null);

    readonly visibleSession = computed(() => {
        const session = this.activeSession();
        if (!session || session.status === 'closed') {
            return null;
        }

        if (this.dismissedSessionId() === session.id) {
            return null;
        }

        return session;
    });

    constructor() {
        window.electron?.onExternalPlayerSessionUpdate?.((session) => {
            this.handleSessionUpdate(session);
        });
    }

    dismissActiveSession(): void {
        const session = this.activeSession();
        if (!session) {
            return;
        }

        this.dismissedSessionId.set(session.id);
    }

    restoreDismissedSession(sessionId: string): void {
        if (
            this.activeSession()?.id === sessionId &&
            this.dismissedSessionId() === sessionId
        )
            this.dismissedSessionId.set(null);
    }

    restoreDisplacedSession(
        session: ExternalPlayerSession,
        displacedId: string
    ): void {
        if (this.activeSession()?.id === displacedId)
            this.handleSessionUpdate({
                ...session,
                restoredFromSessionId: displacedId,
            });
    }

    async closeActiveSession(): Promise<void> {
        await this.closeSession(this.activeSession(), true);
    }

    pendingStop(sessionId: string): Promise<void> | undefined {
        return this.stops.get(sessionId);
    }

    async closeSession(
        session: ExternalPlayerSession | null | undefined,
        userRequested = false
    ): Promise<void> {
        if (!session) {
            return;
        }

        if (!session.canClose || !window.electron?.closeExternalPlayerSession) {
            this.dismissedSessionId.set(session.id);
            return;
        }

        if (userRequested) {
            const pending = this.pendingStop(session.id);
            if (pending) return pending;
            const closing = Promise.resolve()
                .then(() => this.closeSession(session))
                .finally(() => this.stops.delete(session.id));
            this.stops.set(session.id, closing);
            this.userStops.next(session.id);
            return closing;
        }

        const previousDismissedSessionId = this.dismissedSessionId();
        this.dismissedSessionId.set(session.id);

        try {
            const updatedSession =
                await window.electron.closeExternalPlayerSession(session.id);
            if (updatedSession) {
                this.handleSessionUpdate(updatedSession);
                return;
            }

            this.activeSession.update((current) =>
                current?.id === session.id
                    ? {
                          ...current,
                          status: 'closed',
                          canClose: false,
                          updatedAt: new Date().toISOString(),
                      }
                    : current
            );
        } catch (error) {
            if (this.dismissedSessionId() === session.id) {
                this.dismissedSessionId.set(previousDismissedSessionId);
            }
            throw error;
        }
    }

    findMatchingSession(
        contentInfo: PlayerContentInfo | null | undefined
    ): ExternalPlayerSession | null {
        const session = this.activeSession();
        if (!contentInfo || !session?.contentInfo) {
            return null;
        }

        if (session.status === 'error' || session.status === 'closed') {
            return null;
        }

        return this.matchesContent(contentInfo, session.contentInfo)
            ? session
            : null;
    }

    private handleSessionUpdate(session: ExternalPlayerSession): void {
        const current = this.activeSession();
        const restoresCurrentReplacement =
            current?.id === session.restoredFromSessionId;
        // A launching update means a new launch only when it did not start
        // before the current one: an older launch still settling (MPV runs
        // launches one at a time) must not take the dock back from it.
        const isLatestLaunch =
            session.status === 'launching' &&
            (!current ||
                current.id === session.id ||
                !startedBefore(session, current));

        if (
            !current ||
            current.id === session.id ||
            isLatestLaunch ||
            restoresCurrentReplacement
        ) {
            this.activeSession.set(session);
        }

        if (isLatestLaunch || restoresCurrentReplacement) {
            this.dismissedSessionId.set(null);
        }
    }

    private matchesContent(
        left: PlayerContentInfo,
        right: PlayerContentInfo
    ): boolean {
        return (
            left.playlistId === right.playlistId &&
            left.contentType === right.contentType &&
            left.contentXtreamId === right.contentXtreamId
        );
    }
}
