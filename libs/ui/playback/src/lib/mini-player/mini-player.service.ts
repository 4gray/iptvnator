import {
    computed,
    DestroyRef,
    effect,
    inject,
    Injectable,
    EnvironmentInjector,
    signal,
    untracked,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
    NavigationCancel,
    NavigationEnd,
    NavigationError,
    NavigationSkipped,
    NavigationStart,
    Router,
} from '@angular/router';
import { EmbeddedMpvSessionHandover } from '../embedded-mpv-player/embedded-mpv-session-handover';
import {
    getOpenCollectionDetailItemState,
    getOpenStalkerItemState,
    PORTAL_EXTERNAL_PLAYBACK,
} from '@iptvnator/portal/shared/util';
import { ParentalLockService, SettingsStore } from '@iptvnator/services';
import {
    isLabEnabled,
    VideoPlayer,
    type ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import {
    miniPlayerReturnTarget,
    pagePath,
    type MiniPlayerReturnTarget,
} from './mini-player-return';

/** What a page player hands over when its page is left while it plays. */
export interface MiniPlayerOffer {
    readonly playback: ResolvedPortalPlayback;
    readonly isLive: boolean;
    /** Seconds reached on the page; where the mini player resumes a title. */
    readonly position: number;
    /** Engine the page played it with (HTML5 for a DASH channel, say). */
    readonly player?: VideoPlayer | null;
}

/** The page being left, between NavigationStart and its outcome. */
interface Leaving {
    readonly url: string;
    readonly state: unknown;
    /** The page stays; only the title it showed in place is closed. */
    readonly inPlace?: boolean;
}

/** The stream playing in the mini player, and the page it came from. */
export interface MiniPlayerSession extends MiniPlayerOffer {
    /** Distinguishes two hand-overs of the same stream. */
    readonly key: string;
    readonly returnUrl: string;
    readonly returnState: unknown;
    /**
     * A channel started in the window itself, from a list that stays on
     * screen (`MiniPlayerPreviewService`). It needs no lab: with the lab
     * off it lives as long as the page of that list.
     */
    readonly preview?: {
        readonly channel: string;
        /** The channel's own page, where a click on the window leads. */
        readonly target: MiniPlayerReturnTarget;
    };
}

/**
 * Finds what follows the episode the mini player plays. The window has no
 * page behind it, so the app provides this from the source's own data.
 */
export interface MiniPlayerNextEpisode {
    next(
        session: MiniPlayerSession,
        signal: AbortSignal
    ): Promise<ResolvedPortalPlayback | null>;
}

/**
 * Owner of the mini player (Settings → Labs → Mini player).
 *
 * A page player lives and dies with its page. When the page is left while
 * its stream plays, the player offers the stream here on its way out, and
 * the workspace shell opens it again in a small floating window at the same
 * second. The window returns the user to the page, where the page's own
 * player takes over.
 *
 * Contract: docs/architecture/mini-player.md.
 */
@Injectable({ providedIn: 'root' })
export class MiniPlayerService {
    private readonly router = inject(Router);
    private readonly settings = inject(SettingsStore);
    private readonly parentalLock = inject(ParentalLockService);
    private readonly handover = inject(EmbeddedMpvSessionHandover);
    private readonly externalPlayback = inject(PORTAL_EXTERNAL_PLAYBACK, {
        optional: true,
    });

    private readonly injector = inject(EnvironmentInjector);

    /**
     * The lookup of a next episode reads a series through the Xtream and
     * Stalker data layers, which must not load with the shell for a lab that
     * is off by default: it is imported on the first request. A field so
     * specs can substitute it.
     */
    loadNextEpisode: () => Promise<MiniPlayerNextEpisode> = async () =>
        this.injector.get(
            (await import('./mini-player-next-episode.service'))
                .MiniPlayerNextEpisodeService
        );

    readonly enabled = computed(() =>
        isLabEnabled(this.settings.labs?.(), 'miniPlayer')
    );
    private readonly current = signal<MiniPlayerSession | null>(null);
    /** The stream the shell shows in the floating window, if any. */
    readonly session = computed(() => {
        const session = this.current();
        return this.enabled() || session?.preview ? session : null;
    });

    private leaving: Leaving | null = null;
    private offered: MiniPlayerOffer | null = null;
    private pageStreams = 0;
    private sequence = 0;
    /** Page the user returned to and whose title should start again. */
    private readonly resumeAt = signal<string | null>(null);
    readonly resumePending = computed(() => this.resumeAt() !== null);
    /** Second the window reached when the user went back to the page. */
    private returned: { url: string; position: number } | null = null;
    private expanding = false;

    constructor() {
        // The stream belongs to the profile that started it: a switch (to a
        // child's profile, say) must not leave it playing.
        const profileSwitched = () => this.retire();
        window.addEventListener('iptvnator-profile-switched', profileSwitched);
        inject(DestroyRef).onDestroy(() =>
            window.removeEventListener(
                'iptvnator-profile-switched',
                profileSwitched
            )
        );
        // Turning the lab off ends the session; it is not kept for later.
        effect(() => {
            if (!this.enabled()) untracked(() => this.retire());
        });
        // So does the parental lock coming back on: the window cannot tell
        // whether its title is one of the locked ones.
        effect(() => {
            if (this.parentalLock.active()) untracked(() => this.retire());
        });
        // MPV or VLC started from another page takes playback over.
        effect(() => {
            if (this.externalPlayback?.activeSession())
                untracked(() => this.close());
        });
        // Optional for the partial Router stubs of host specs.
        this.router.events?.pipe(takeUntilDestroyed()).subscribe((event) => {
            if (event instanceof NavigationStart) {
                // A title closed in place just before (a Stalker Back that
                // also navigates) keeps the state that opens it again.
                const closing = this.leaving?.inPlace ? this.leaving : null;
                this.leaving = closing ?? {
                    url: this.router.url,
                    // After Back or Forward the browser already shows the
                    // state of the entry it went to, not of this page.
                    state: this.withPageReturnState(
                        event.navigationTrigger === 'popstate'
                            ? this.pageState
                            : currentHistoryState()
                    ),
                };
                if (!closing) this.offered = null;
                // Unanswered, it is not for the next page.
                this.reopening.set(null);
                this.handover.expectTakeover(this.enabled());
                // Kept across the page's own query changes (a list search):
                // losing it would rebuild the playback without its start.
                if (
                    !this.expanding &&
                    pagePath(event.url) !== pagePath(this.router.url)
                )
                    this.returned = null;
                // A resume request is only for the page it was made for.
                if (
                    this.resumeAt() !== null &&
                    pagePath(event.url) !== this.resumeAt()
                )
                    this.resumeAt.set(null);
            } else if (event instanceof NavigationEnd) {
                this.pageState = currentHistoryState();
                this.endPreviewLeftBehind(event.urlAfterRedirects);
                void this.settle(event.urlAfterRedirects);
            } else if (
                event instanceof NavigationCancel ||
                event instanceof NavigationError ||
                event instanceof NavigationSkipped
            ) {
                // A same-URL step (the history Back of an in-place detail)
                // must not cancel the close it belongs to.
                if (this.leaving?.inPlace) return;
                this.leaving = null;
                this.offered = null;
                this.handover.expectTakeover(false);
            }
        });
    }

    /** History state of the page the router last arrived on. */
    private pageState: unknown = null;

    private pageReturnState: (() => Record<string, unknown> | null) | null =
        null;

    /**
     * For a page that shows its title in place, without a URL of its own (a
     * Stalker detail): history state that opens the title again on return.
     * Returns the function that withdraws it.
     */
    offerReturnState(state: () => Record<string, unknown> | null): () => void {
        this.pageReturnState = state;
        return () => {
            if (this.pageReturnState === state) this.pageReturnState = null;
        };
    }

    private withPageReturnState(state: unknown): unknown {
        const extra = this.enabled() ? this.pageReturnState?.() : null;
        if (!extra) return state;
        const base = state && typeof state === 'object' ? state : {};
        return { ...base, ...extra };
    }

    /** Nothing playing, nothing pending: the stream's owner is gone. */
    private retire(): void {
        this.sequence++;
        this.leaving = null;
        this.offered = null;
        this.resumeAt.set(null);
        this.returned = null;
        this.handover.expectTakeover(false);
        this.close();
    }

    /**
     * A stream is being looked up for the window. The ticket is void once
     * anything else asks for the window or the stream's owner is gone.
     */
    reserve(): number {
        return ++this.sequence;
    }

    /** Puts a looked-up stream into the window; false for a void ticket. */
    show(ticket: number, session: Omit<MiniPlayerSession, 'key'>): boolean {
        if (ticket !== this.sequence || this.pageStreams > 0) return false;
        this.advancing?.abort.abort();
        this.current.set({ ...session, key: `mini-player-${ticket}` });
        return true;
    }

    /** Without the lab nothing plays on after its page was left. */
    private endPreviewLeftBehind(url: string): void {
        const session = this.current();
        if (!session?.preview || this.enabled() || this.expanding) return;
        if (pagePath(url) !== pagePath(session.returnUrl)) this.close();
    }

    /** A page player got a stream: it replaces the mini player's. */
    pageStreamOpened(streamUrl?: string, player?: VideoPlayer | null): void {
        this.pageStreams++;
        // The page opens what the window plays, with the engine that can
        // take a running session: it moves over instead of starting again.
        const moves =
            !!streamUrl &&
            player === VideoPlayer.EmbeddedMpv &&
            this.current()?.playback.streamUrl === streamUrl;
        if (moves) this.handover.keepHeldFor(streamUrl);
        else this.handover.endParked();
        this.dismiss();
    }

    /**
     * A page player lost its stream or is going away. `offer` is the stream
     * while it was playing; it is taken only when the page is being left.
     */
    pageStreamClosed(offer: MiniPlayerOffer | null): void {
        this.pageStreams = Math.max(0, this.pageStreams - 1);
        if (offer && this.enabled() && this.leaving) this.offered = offer;
        // No navigation will settle a title that was closed in place.
        if (this.leaving?.inPlace) void this.settle(this.router.url);
    }

    /**
     * The page is about to close, by its own Back, the title it shows in
     * place (a Stalker detail over its list): no navigation follows, or one
     * that starts only after the player is gone. Its playing stream moves
     * to the mini player as if the page were left. Call before the title is
     * dropped, so `offerReturnState` can still name it.
     */
    closingInPlace(): void {
        if (!this.enabled() || this.pageStreams === 0) return;
        const state = this.withPageReturnState(currentHistoryState());
        // Only a page that can open the title again hands it over: without
        // the item in the return state (Stalker search), going back from
        // the window would find nothing to reopen.
        if (
            !getOpenStalkerItemState(state) &&
            !getOpenCollectionDetailItemState(state)
        )
            return;
        this.leaving = { url: this.router.url, state, inPlace: true };
        this.offered = null;
        this.handover.expectTakeover(true);
    }

    /** A page player has a stream: the page can be left for the window. */
    get pagePlaying(): boolean {
        return this.pageStreams > 0;
    }

    private readonly returnAsked = signal(0);
    /**
     * Counts the requests to go back to the page that came from outside
     * the window (the shortcut). The window answers them itself, because
     * it knows the second it has reached and saves it first.
     */
    readonly returnRequests = this.returnAsked.asReadonly();

    requestReturn(): void {
        if (this.session()) this.returnAsked.update((count) => count + 1);
    }

    /** The window plays an episode and something can look for the next. */
    readonly canAdvance = computed(
        () => this.session()?.playback.contentInfo?.contentType === 'episode'
    );
    private advancing: {
        session: MiniPlayerSession;
        abort: AbortController;
        done: Promise<boolean>;
    } | null = null;

    /**
     * Plays the episode after the current one in the window. False when
     * there is none, it cannot be opened, or the window moved on meanwhile.
     * A second request for the same episode (the button during the lookup
     * its end started) joins the first one.
     */
    advance(): Promise<boolean> {
        const session = this.session();
        if (!session || !this.canAdvance()) return Promise.resolve(false);
        if (this.advancing?.session === session) return this.advancing.done;
        this.advancing?.abort.abort();
        const abort = new AbortController();
        const done = this.loadNextEpisode()
            .then((lookup) => lookup.next(session, abort.signal))
            .catch(() => null)
            .then((next) => {
                if (this.advancing?.abort === abort) this.advancing = null;
                if (abort.signal.aborted || this.current() !== session || !next)
                    return false;
                this.current.set({
                    ...session,
                    playback: next,
                    position: next.startTime ?? 0,
                    key: `mini-player-${++this.sequence}`,
                });
                return true;
            });
        this.advancing = { session, abort, done };
        return done;
    }

    /** Closed by the user or taken over: nothing may go on playing. */
    close(): void {
        // Nor may a stream still being looked up open the window again.
        this.sequence++;
        // A session the window has not picked up yet has no other owner.
        this.handover.endParked();
        this.dismiss();
    }

    private dismiss(): void {
        this.advancing?.abort.abort();
        this.current.set(null);
        // A page still loading must not start what was just dismissed.
        this.resumeAt.set(null);
    }

    private readonly reopening = signal<{
        state: Record<string, unknown> | null;
    } | null>(null);
    /**
     * Set when "back to the page" is asked for on the page itself: the
     * history state its in-place title opens from. A page that shows titles
     * in place reads it in an effect and opens the title.
     */
    readonly reopenInPlace = this.reopening.asReadonly();

    /** The page took the request; it is answered once. */
    takeReopenInPlace(): Record<string, unknown> | null {
        const state = this.reopening()?.state ?? null;
        this.reopening.set(null);
        return state;
    }

    /** Where "back to the page" leads for the current stream. */
    returnTarget(): MiniPlayerReturnTarget | null {
        const session = this.current();
        return session
            ? (session.preview?.target ?? miniPlayerReturnTarget(session))
            : null;
    }

    /**
     * Back to the page the stream came from. The window keeps playing until
     * the page's own player mounts, so a page that cannot start it again
     * leaves the user with the mini player rather than with nothing.
     */
    async expand(position?: number): Promise<boolean> {
        const session = this.current();
        const target = this.returnTarget();
        if (!session || !target) return false;
        this.resumeAt.set(target.resume ? pagePath(target.url) : null);
        this.returned = session.isLive
            ? null
            : {
                  url: session.playback.streamUrl,
                  position: position ?? session.position,
              };
        // The user is on that page already (its title was closed in place):
        // the router would skip the navigation, so the page reopens it.
        if (pagePath(target.url) === pagePath(this.router.url)) {
            this.reopening.set({ state: target.state ?? null });
            return true;
        }
        this.expanding = true;
        try {
            return await this.router.navigateByUrl(target.url, {
                state: target.state,
            });
        } finally {
            this.expanding = false;
        }
    }

    /**
     * For a page without saved positions (an M3U movie): the second the
     * window reached for `streamUrl`, while the user stays on the page the
     * window returned them to. Plain data, so reading it re-renders nothing.
     */
    returnPosition(streamUrl: string): number | undefined {
        return this.returned?.url === streamUrl
            ? this.returned.position
            : undefined;
    }

    /**
     * For a page host: true once, when the user came back to this page from
     * the mini player and the page should start its title again.
     */
    consumeResume(): boolean {
        if (this.resumeAt() !== pagePath(this.router.url)) return false;
        this.resumeAt.set(null);
        return true;
    }

    private async settle(url: string): Promise<void> {
        const leaving = this.leaving;
        const offer = this.offered;
        this.leaving = null;
        this.offered = null;
        this.handover.expectTakeover(false);
        // Already settled when the title was closed in place.
        if (!leaving) return;
        const session = await this.sessionFor(url, leaving, offer);
        // Without a window, a stream the page left running has no taker.
        if (session) this.current.set(session);
        else this.handover.endParked();
    }

    private async sessionFor(
        url: string,
        leaving: Leaving | null,
        offer: MiniPlayerOffer | null
    ): Promise<MiniPlayerSession | null> {
        const stays =
            !leaving?.inPlace && pagePath(url) === pagePath(leaving?.url ?? '');
        if (!leaving || !offer || stays) return null;
        const sequence = ++this.sequence;
        if (!(await this.canFloat(offer.player))) return null;
        // A page player that mounted meanwhile owns playback now.
        if (sequence !== this.sequence || this.pageStreams > 0) return null;
        return {
            ...offer,
            // Embedded MPV takes its start from the descriptor itself.
            playback: offer.isLive
                ? offer.playback
                : { ...offer.playback, startTime: offer.position },
            key: `mini-player-${sequence}`,
            returnUrl: leaving.url,
            returnState: leaving.state,
        };
    }

    /**
     * The native-view Embedded MPV engine draws in a platform window under
     * the page, which cannot follow a floating element yet.
     */
    async canFloat(engine?: VideoPlayer | null): Promise<boolean> {
        const player = engine ?? this.settings.player?.();
        if (player === VideoPlayer.MPV || player === VideoPlayer.VLC)
            return false;
        if (player !== VideoPlayer.EmbeddedMpv) return true;
        try {
            const support = await window.electron?.getEmbeddedMpvSupport?.();
            return !support?.supported || support.engine === 'frame-copy';
        } catch {
            return true;
        }
    }
}

function currentHistoryState(): unknown {
    return typeof window === 'undefined' ? null : window.history.state;
}

/**
 * For the page of a movie or a series, in its injection context: when the
 * user comes back from the mini player, `start` runs once `ready` says the
 * page can play (its title and saved position are loaded). `start` gets the
 * stream the window is playing, so a series page can pick that very episode;
 * it then uses the page's own play action, which resumes from the saved
 * second.
 */
export function resumeFromMiniPlayer(
    ready: () => boolean,
    start: (playing: ResolvedPortalPlayback | null) => void
): void {
    const service = inject(MiniPlayerService);
    effect(() => {
        if (!service.resumePending() || !ready()) return;
        untracked(() => {
            if (service.consumeResume())
                start(service.session()?.playback ?? null);
        });
    });
}

/**
 * For a page that shows a title in place: `state` is added to the history
 * state the mini player returns with, while the page lives. Call in an
 * injection context.
 */
export function returnStateForMiniPlayer(
    state: () => Record<string, unknown> | null
): void {
    inject(DestroyRef).onDestroy(
        inject(MiniPlayerService).offerReturnState(state)
    );
}
