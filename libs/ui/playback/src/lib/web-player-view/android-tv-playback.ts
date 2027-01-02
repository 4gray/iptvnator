import { AndroidPlaybackProfile } from './android-playback-profile';
import {
    DOCUMENT,
    DestroyRef,
    Injector,
    afterNextRender,
    computed,
    effect,
    inject,
    linkedSignal,
    signal,
    untracked,
    type WritableSignal,
} from '@angular/core';
import { ParentalLockService } from '@iptvnator/services';
import { sourceProfileName } from '@iptvnator/services/source-sync/connection';
import { activePersonalScope } from '@iptvnator/services/profiles/active-scope';
import {
    createRandomId,
    type ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import {
    captureAndroidPlaybackVolume,
    createAndroidNativePlaybackMessage,
    isAndroidNativePlayable,
    parsePlaybackHttpUrl,
    restoreAndroidWebVolume,
    stopAndroidNativePlayback,
    type AndroidPlaybackWindow,
    type FreshLivePlaybackResolver,
} from './android-native-playback-request';
import {
    createAndroidPlaybackResultListener,
    ownsAndroidPlayback,
    type AndroidPlaybackEvents,
    type AndroidPlaybackSession,
} from './android-native-playback-result';
import { AndroidWebPlaybackRetry } from './android-web-playback-retry';
import { AndroidInlineSurface } from './android-inline-surface';

export class AndroidTvPlayback {
    private readonly window = inject(DOCUMENT)
        .defaultView as AndroidPlaybackWindow | null;
    private readonly injector = inject(Injector);
    private readonly parentalLock = this.window?.TvShell?.postMessage
        ? inject(ParentalLockService)
        : null;
    private readonly session = signal<AndroidPlaybackSession | null>(null);
    private readonly webRetry = new AndroidWebPlaybackRetry();
    private readonly profile = new AndroidPlaybackProfile(
        this.window,
        inject(DestroyRef),
        () => this.releaseSession()
    );

    private readonly enabled = signal(
        this.window?.iptvnatorAndroidPlaybackEnabled === true
    );
    readonly isEnabled = this.enabled.asReadonly();
    readonly isShell = typeof this.window?.TvShell?.postMessage === 'function';
    readonly failed = computed(() => this.ownedSession()?.failed === true);
    readonly started = computed(() => this.ownedSession()?.started === true);
    readonly unavailable = computed(
        () => this.ownedSession()?.unavailable === true
    );
    readonly suspended = computed(() => this.ownedSession() !== null);
    readonly pending = computed(() => this.ownedSession()?.pending ?? false);
    /** Experimental stand: Media3 inside the page rectangle. */
    readonly inline = new AndroidInlineSurface(this.window, this.pending);
    readonly refreshingLink = computed(
        () => this.pending() && this.ownedSession()?.refresh !== undefined
    );
    readonly refreshingWeb = computed(
        () => this.refreshingLink() && this.ownedSession()?.refresh === 'web'
    );
    readonly linkFailed = computed(
        () => this.ownedSession()?.linkFailed === true
    );
    readonly webVolume: WritableSignal<number>;

    constructor(
        private readonly currentOwner: () => string,
        private readonly currentToken: () => symbol,
        volume: () => number,
        private readonly onStarted: AndroidPlaybackEvents['onStarted'],
        private readonly onPosition: AndroidPlaybackEvents['onPosition'],
        private readonly onEnded: () => void,
        private readonly reloadWeb: () => void,
        private readonly waitForActivity?: (
            sessionId: string | undefined
        ) => Promise<void> | undefined,
        private readonly freshLive?: {
            resolver: () => FreshLivePlaybackResolver | null;
            returnToWeb: () => void;
        }
    ) {
        this.webVolume = linkedSignal({
            source: () => [this.currentOwner(), volume()],
            computation: () => volume(),
        });
        const window = this.window;
        if (!window?.TvShell?.postMessage) return;
        effect(() => {
            const session = this.session();
            const owned = this.ownedSession();
            const lockedNative =
                session?.refresh !== 'web' && this.parentalLock?.enabled();
            if (owned?.fresh && lockedNative) {
                this.session.set({
                    ...owned,
                    pending: false,
                    refresh: undefined,
                    fresh: false,
                });
                if (owned.pending) stopAndroidNativePlayback(window, owned.id);
                untracked(() => this.freshLive?.returnToWeb());
            } else if (session?.pending && (!owned || lockedNative)) {
                this.releaseSession();
            }
            this.webRetry.flush(
                () => this.playbackOwner(),
                () => this.freshLive?.resolver()
            );
        });
        const availability = () => {
            const enabled = window.iptvnatorAndroidPlaybackEnabled === true;
            this.enabled.set(enabled);
            this.profile.availability();
            if (!enabled && this.ownedSession()) {
                if (this.freshLive) this.freshLive.returnToWeb();
                else this.returnToWeb();
            }
        };
        const result = createAndroidPlaybackResultListener(
            () => this.ownedSession(),
            (session) => this.session.set(session),
            () => this.handleUnavailable(),
            {
                onStarted: this.onStarted,
                onPosition: this.onPosition,
                onEnded: this.onEnded,
            }
        );
        window.addEventListener(
            'iptvnator:android-playback-availability',
            availability
        );
        window.addEventListener('iptvnator:android-playback-result', result);
        inject(DestroyRef).onDestroy(() => {
            this.releaseSession();

            window.removeEventListener(
                'iptvnator:android-playback-availability',
                availability
            );
            window.removeEventListener(
                'iptvnator:android-playback-result',
                result
            );
        });
    }

    needsFreshLink(playback: ResolvedPortalPlayback): boolean {
        return (
            this.isShell &&
            playback.isLive === true &&
            playback.requiresFreshStreamUrl === true &&
            !!this.freshLive?.resolver()
        );
    }

    canOpen(playback: ResolvedPortalPlayback): boolean {
        return this.enabled() && this.canUse(playback);
    }

    canUse(playback: ResolvedPortalPlayback): boolean {
        return (
            this.profile.canOpen() &&
            this.isShell &&
            !this.parentalLock?.enabled() &&
            (!playback.requiresFreshStreamUrl ||
                (this.needsFreshLink(playback) &&
                    this.freshLive?.resolver()?.available() === true)) &&
            isAndroidNativePlayable(playback)
        );
    }

    open(
        playback: ResolvedPortalPlayback,
        live: boolean,
        startTime: number,
        captions: boolean,
        surface: HTMLElement,
        fromRecovery = false
    ): void {
        const window = this.window;
        const bridge = window?.TvShell;
        if (!window || !bridge || !this.canOpen(playback) || this.pending())
            return;
        const resolver = playback.requiresFreshStreamUrl
            ? this.freshLive?.resolver()
            : null;
        const session = this.begin(
            surface,
            live,
            fromRecovery,
            resolver ? 'native' : undefined
        );
        const { id } = session;
        afterNextRender(
            async () => {
                if (!this.isCurrent(id)) return;
                const current = resolver
                    ? await this.resolveFresh(
                          id,
                          resolver,
                          isAndroidNativePlayable
                      )
                    : playback;
                if (!current || !this.isCurrent(id) || !this.enabled()) return;
                try {
                    const beginning = this.waitForActivity?.(
                        live
                            ? undefined
                            : current.contentInfo?.activitySessionId
                    );
                    if (beginning) await beginning;
                    if (!this.isCurrent(id) || !this.enabled()) return;
                    const attempt = this.ownedSession();
                    if (!attempt) return;
                    this.session.set({ ...attempt, refresh: undefined });
                    const message = createAndroidNativePlaybackMessage({
                        ...session,
                        playback: current,
                        startTime,
                        captions,
                        // A temporary portal link needs the player screen's lease.
                        inline: this.inline.open(id, surface, !resolver),
                    });
                    if (message.length > 64 * 1024)
                        return this.handleUnavailable();
                    window.iptvnatorAndroidCheckpointRequestId = id;
                    bridge.postMessage(message);
                    this.profile.postedId = id;
                } catch {
                    if (this.isCurrent(id)) this.handleUnavailable();
                }
            },
            { injector: this.injector }
        );
    }

    refreshWeb(
        surface: HTMLElement,
        prepare: () => Promise<void>,
        apply: (playback: ResolvedPortalPlayback) => void
    ): boolean {
        const resolver = this.freshLive?.resolver();
        if (!resolver) return false;
        if (this.refreshingWeb()) return true;
        const previous = this.ownedSession();
        const queueRetry = () =>
            this.webRetry.queue(this.playbackOwner(), resolver, () =>
                this.refreshWeb(surface, prepare, apply)
            );
        if (!resolver.available()) {
            queueRetry();
            return true;
        }
        const revision = resolver.selectionRevision?.();
        const { id } = this.begin(surface, true, false, 'web');
        if (previous?.pending && previous.refresh !== 'web')
            stopAndroidNativePlayback(this.window, previous.id);
        afterNextRender(
            async () => {
                if (this.ownedSession()?.id !== id) return;
                const playback = await this.resolveFresh(
                    id,
                    resolver,
                    (link) => Boolean(parsePlaybackHttpUrl(link)),
                    prepare
                );
                const attempt = this.ownedSession();
                if (attempt?.id !== id) return;
                if (!playback) {
                    if (
                        !attempt.linkFailed &&
                        this.freshLive?.resolver() === resolver
                    ) {
                        if (revision !== resolver.selectionRevision?.()) {
                            queueRetry();
                        } else {
                            this.session.set({ ...attempt, linkFailed: true });
                        }
                    }
                    return;
                }
                this.restoreWebVolume();
                apply(playback);
            },
            { injector: this.injector }
        );
        return true;
    }

    private begin(
        surface: HTMLElement,
        live: boolean,
        fromRecovery: boolean,
        refresh?: 'native' | 'web'
    ) {
        const session = {
            id: createRandomId(),
            ...this.playbackOwner(),
            pending: true,
            refresh,
            live,
            ...captureAndroidPlaybackVolume(surface, this.ownedSession()),
            fromRecovery,
            fresh: refresh === 'native',
        };
        this.webRetry.clear();
        this.session.set(session);
        return session;
    }

    private async resolveFresh(
        id: string,
        resolver: FreshLivePlaybackResolver,
        playable: (playback: ResolvedPortalPlayback) => boolean,
        prepare?: () => Promise<void>
    ): Promise<ResolvedPortalPlayback | null> {
        let linkFailed = false;
        try {
            if (prepare) await prepare();
            const playback =
                this.isCurrent(id) && this.freshLive?.resolver() === resolver
                    ? await resolver.resolve()
                    : null;
            if (this.isCurrent(id) && this.freshLive?.resolver() === resolver) {
                if (playback?.isLive === true && playable(playback))
                    return playback;
                linkFailed = playback !== null;
            }
        } catch {
            linkFailed = true;
        }
        const attempt = this.ownedSession();
        if (attempt?.pending && attempt.id === id) {
            this.session.set({
                ...attempt,
                pending: false,
                refresh: undefined,
                linkFailed,
            });
        }
        return null;
    }

    private isCurrent(id: string): boolean {
        const session = this.ownedSession();
        if (!session && this.session()?.id === id) this.releaseSession();
        return (
            session?.pending === true &&
            session.id === id &&
            (session.refresh === 'web' || !this.parentalLock?.enabled())
        );
    }

    returnToWeb(): void {
        const session = this.ownedSession();
        if (this.inline.finish(() => this.resumeWeb())) return;
        this.resumeWeb(session?.pending ? session.id : undefined);
    }

    private handleUnavailable(): void {
        const session = this.ownedSession();
        if (session?.fromRecovery || session?.fresh) {
            this.session.set({ ...session, pending: false, unavailable: true });
        } else {
            this.resumeWeb();
        }
    }

    private resumeWeb(cancelId?: string): void {
        this.restoreWebVolume();
        if (cancelId) stopAndroidNativePlayback(this.window, cancelId);
        this.reloadWeb();
    }

    restoreWebVolume(): void {
        const session = this.ownedSession();
        this.webRetry.clear();
        this.session.set(null);
        if (session) {
            restoreAndroidWebVolume(session);
            this.webVolume.set(session.volume);
        }
    }

    private releaseSession(): void {
        const session = this.session();
        this.webRetry.clear();
        this.session.set(null);
        this.profile.stop(session);
    }

    private readonly playbackOwner = () => ({
        owner: this.currentOwner(),
        profile: sourceProfileName(),
        personalScope: activePersonalScope(),
        token: this.currentToken(),
    });

    private ownedSession() {
        const session = this.session();
        if (session && ownsAndroidPlayback(session, this.playbackOwner()))
            return session;
        return null;
    }
}
