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
    type WritableSignal,
} from '@angular/core';
import { ParentalLockService } from '@iptvnator/services';
import { sourceProfileName } from '@iptvnator/services/source-sync/connection';
import {
    createRandomId,
    type ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import type { PlayerTimeUpdate } from '../playback-history/player-time-update';
import {
    persistVolume,
    rememberAudibleVolume,
} from '../player-controls/controls-format.utils';
import {
    captureAndroidPlaybackVolume,
    createAndroidNativePlaybackMessage,
    isAndroidNativePlayable,
    parsePlaybackHttpUrl,
    type FreshLivePlaybackResolver,
} from './android-native-playback-request';
import {
    androidPlayedSeconds,
    androidPositionUpdate,
    hasValidAndroidPosition,
    type AndroidPlaybackResult,
} from './android-native-playback-result';

type AndroidWindow = Window & {
    TvShell?: { postMessage(message: string): void };
    iptvnatorAndroidPlaybackEnabled?: boolean;
};

export class AndroidTvPlayback {
    private readonly window = inject(DOCUMENT)
        .defaultView as AndroidWindow | null;
    private readonly injector = inject(Injector);
    private readonly parentalLock = this.window?.TvShell?.postMessage
        ? inject(ParentalLockService)
        : null;
    private readonly session = signal<{
        readonly id: string;
        readonly owner: string;
        readonly profile: string;
        readonly token: symbol;
        readonly pending: boolean;
        readonly refresh?: 'native' | 'web';
        readonly linkFailed?: boolean;
        readonly fresh?: boolean;
        readonly live: boolean;
        readonly volume: number;
        readonly audibleVolume: number;
        readonly fromRecovery: boolean;
        readonly unavailable?: boolean;
        readonly failed?: boolean;
    } | null>(null);

    private readonly enabled = signal(
        this.window?.iptvnatorAndroidPlaybackEnabled === true
    );
    readonly isShell = typeof this.window?.TvShell?.postMessage === 'function';
    readonly failed = computed(() => this.ownedSession()?.failed === true);
    readonly unavailable = computed(
        () => this.ownedSession()?.unavailable === true
    );
    readonly suspended = computed(() => this.ownedSession() !== null);
    readonly pending = computed(() => this.ownedSession()?.pending ?? false);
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
        private readonly onStarted: (
            playedSeconds: number,
            confirm: boolean
        ) => void,
        private readonly onPosition: (
            position: PlayerTimeUpdate,
            replayTime: number
        ) => void,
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
            if (
                session?.pending &&
                (!this.ownedSession() ||
                    (session.refresh !== 'web' && this.parentalLock?.enabled()))
            ) {
                this.cancel(session.id);
                this.session.set(null);
            }
        });
        const availability = () => {
            const enabled = window.iptvnatorAndroidPlaybackEnabled === true;
            this.enabled.set(enabled);
            if (!enabled && this.ownedSession()) {
                if (this.freshLive) this.freshLive.returnToWeb();
                else this.returnToWeb();
            }
        };
        const result = (event: Event) => {
            if (!(event instanceof CustomEvent)) return;
            const session = this.ownedSession();
            if (
                !session?.pending ||
                session.refresh === 'web' ||
                event.detail?.id !== session.id
            )
                return;
            const { id } = session;
            const data = event.detail.result as AndroidPlaybackResult | null;
            if (!data) {
                this.handleUnavailable();
                return;
            }
            this.session.set({
                ...session,
                pending: false,
                failed: data.failed,
            });
            if (hasValidAndroidPosition(data)) {
                const played = androidPlayedSeconds(data);
                if (played > 0 || data.started === true)
                    this.onStarted(
                        played,
                        !session.fromRecovery && !session.live && !data.failed
                    );
                if (this.ownedSession()?.id !== id) return;
                if (data.durationMs > 0 || data.positionMs > 0) {
                    const position = androidPositionUpdate(data);
                    this.onPosition(
                        position,
                        data.ended ? 0 : position.currentTime
                    );
                }
            }
            if (
                (session.live || data.ended === true) &&
                this.ownedSession()?.id === id
            ) {
                this.onEnded();
            }
        };
        window.addEventListener(
            'iptvnator:android-playback-availability',
            availability
        );
        window.addEventListener('iptvnator:android-playback-result', result);
        inject(DestroyRef).onDestroy(() => {
            const session = this.session();
            this.session.set(null);
            if (session?.pending) this.cancel(session.id);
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
        return (
            this.enabled() &&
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
                    });
                    if (message.length > 64 * 1024) {
                        this.handleUnavailable();
                        return;
                    }
                    window.iptvnatorAndroidCheckpointRequestId = id;
                    bridge.postMessage(message);
                } catch {
                    if (this.isCurrent(id)) this.handleUnavailable();
                }
            },
            { injector: this.injector }
        );
    }

    refreshWeb(
        surface: HTMLElement,
        apply: (playback: ResolvedPortalPlayback) => void
    ): boolean {
        const resolver = this.freshLive?.resolver();
        if (!resolver) return false;
        if (this.refreshingWeb() || !resolver.available()) return true;
        const previous = this.ownedSession();
        const { id } = this.begin(surface, true, false, 'web');
        if (previous?.pending && previous.refresh !== 'web')
            this.cancel(previous.id);
        afterNextRender(
            async () => {
                if (!this.isCurrent(id)) return;
                const playback = await this.resolveFresh(id, resolver, (link) =>
                    Boolean(parsePlaybackHttpUrl(link))
                );
                if (!playback || !this.isCurrent(id)) return;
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
            owner: this.currentOwner(),
            profile: sourceProfileName(),
            token: this.currentToken(),
            pending: true,
            refresh,
            live,
            ...captureAndroidPlaybackVolume(surface, this.ownedSession()),
            fromRecovery,
            fresh: refresh === 'native',
        };
        this.session.set(session);
        return session;
    }

    private async resolveFresh(
        id: string,
        resolver: FreshLivePlaybackResolver,
        playable: (playback: ResolvedPortalPlayback) => boolean
    ): Promise<ResolvedPortalPlayback | null> {
        let linkFailed = false;
        try {
            const playback = await resolver.resolve();
            if (this.isCurrent(id) && this.freshLive?.resolver() === resolver) {
                if (playback?.isLive === true && playable(playback))
                    return playback;
                linkFailed = playback !== null;
            }
        } catch {
            linkFailed = true;
        }
        const attempt = this.ownedSession();
        if (attempt?.id === id) {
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
        return (
            session?.id === id &&
            (session.refresh === 'web' || !this.parentalLock?.enabled())
        );
    }

    returnToWeb(): void {
        const session = this.ownedSession();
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
        if (cancelId) this.cancel(cancelId);
        this.reloadWeb();
    }

    restoreWebVolume(): void {
        const session = this.ownedSession();
        this.session.set(null);
        if (session) {
            // Shared controls read the persisted volume when they attach to the new engine.
            try {
                persistVolume(session.volume);
            } catch {
                // The engine input still preserves the volume when storage is unavailable.
            }
            rememberAudibleVolume(session.audibleVolume);
            this.webVolume.set(session.volume);
        }
    }

    private cancel(id: string): void {
        try {
            this.window?.TvShell?.postMessage(
                JSON.stringify(['stopNative', id])
            );
        } catch {
            // A destroyed document may have already lost access to its bridge.
        }
    }

    private ownedSession() {
        const session = this.session();
        return session?.token === this.currentToken() &&
            session.owner === this.currentOwner() &&
            session.profile === sourceProfileName()
            ? session
            : null;
    }
}
