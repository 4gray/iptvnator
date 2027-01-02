import {
    DestroyRef,
    Injectable,
    computed,
    effect,
    inject,
    signal,
    untracked,
} from '@angular/core';
import {
    EmbeddedMpvBounds,
    EmbeddedMpvSession,
    EmbeddedMpvSubtitleStyle,
    EmbeddedMpvSupport,
    PlayerPictureAdjustments,
    RecordingStartMetadata,
    ResolvedPortalPlayback,
    watchEmbeddedMpvSupport,
} from '@iptvnator/shared/interfaces';
import { TranslateService } from '@ngx-translate/core';
import { PlayerPictureStore } from '@iptvnator/services/player-picture';
import { EmbeddedMpvCommandRunner } from './embedded-mpv-command-runner';
import { embeddedMpvHttpStatus } from './embedded-mpv-controls-status';
import { watchDevicePixelRatio } from './embedded-mpv-dpr-watch';
import { measureBounds } from './embedded-mpv-format.utils';
import {
    createErrorSession,
    createLoadingSession,
    waitForStartupPaint,
} from './embedded-mpv-session-factory';
import { EmbeddedMpvSessionHandover } from './embedded-mpv-session-handover';
import { EmbeddedMpvStalledTracker } from './embedded-mpv-stalled-tracker';
import { MINI_PLAYER_HOST } from '../mini-player/mini-player-source';

export type EmbeddedMpvBoundsProvider = (
    host: HTMLElement
) => EmbeddedMpvBounds;

type ElectronBridge = Window['electron'];

/**
 * Cadence of the host-position drift poll. 500 ms keeps a stuck native
 * window user-invisible (it snaps back within half a second) while costing
 * one getBoundingClientRect per tick and zero IPC while nothing moves.
 */
const POSITION_POLL_INTERVAL_MS = 500;

/**
 * Sub-pixel measurement noise must not re-send bounds every tick: after a
 * sync the next poll re-measures the same layout, so anything below half a
 * CSS pixel is the same position. Real layout shifts move by whole pixels.
 */
const POSITION_POLL_EPSILON_PX = 0.5;

function boundsDiffer(a: EmbeddedMpvBounds, b: EmbeddedMpvBounds): boolean {
    return (
        Math.abs(a.x - b.x) > POSITION_POLL_EPSILON_PX ||
        Math.abs(a.y - b.y) > POSITION_POLL_EPSILON_PX ||
        Math.abs(a.width - b.width) > POSITION_POLL_EPSILON_PX ||
        Math.abs(a.height - b.height) > POSITION_POLL_EPSILON_PX ||
        a.controlsInset !== b.controlsInset
    );
}

function frameCanvas(host: HTMLElement): Element | null {
    return host.querySelector('canvas[data-embedded-mpv-frame]');
}

@Injectable()
export class EmbeddedMpvSessionController {
    readonly support = signal<EmbeddedMpvSupport | null>(null);
    readonly session = signal<EmbeddedMpvSession | null>(null);
    readonly sessionId = signal<string | null>(null);
    readonly retryToken = signal(0);

    private readonly stalledTracker = new EmbeddedMpvStalledTracker();
    readonly stalled = this.stalledTracker.stalled;

    private readonly commands = new EmbeddedMpvCommandRunner({
        sessionId: this.sessionId,
        session: this.session,
    });

    readonly isFrameCopyEngine = computed(
        () => this.support()?.engine === 'frame-copy'
    );

    private readonly sessionStatus = computed(
        () => this.session()?.status ?? null
    );

    private readonly destroyRef = inject(DestroyRef);
    private readonly translate = inject(TranslateService);
    private readonly picture = inject(PlayerPictureStore);
    private readonly handover = inject(EmbeddedMpvSessionHandover);
    private readonly inMiniPlayer =
        inject(MINI_PLAYER_HOST, { optional: true }) === true;
    private readonly unsubscribeSessionUpdate?: () => void;

    private boundsProvider: EmbeddedMpvBoundsProvider = (host) =>
        measureBounds(host);
    private activeBoundsSync: (() => void) | null = null;
    private boundsAnimationFrame: number | null = null;

    constructor() {
        this.unsubscribeSessionUpdate =
            window.electron?.onEmbeddedMpvSessionUpdate?.((session) => {
                if (session.id !== this.sessionId()) {
                    return;
                }
                this.session.set(session);
            });

        let stopSupportWatch: (() => void) | undefined;
        if (typeof window.electron?.getEmbeddedMpvSupport === 'function') {
            stopSupportWatch = this.watchSupport();
        } else {
            // No reason: the player shows its translated "not available".
            this.support.set({
                supported: false,
                platform: typeof window === 'undefined' ? 'web' : 'unknown',
            });
        }

        // Track status only so this effect does not re-run on every
        // position-poll snapshot (~2 Hz) where stalled tracking is a no-op.
        effect(() => {
            const status = this.sessionStatus();
            untracked(() => this.stalledTracker.track(status));
        });

        this.destroyRef.onDestroy(() => {
            this.unsubscribeSessionUpdate?.();
            stopSupportWatch?.();
            this.stalledTracker.cancel();
            if (this.boundsAnimationFrame !== null) {
                cancelAnimationFrame(this.boundsAnimationFrame);
                this.boundsAnimationFrame = null;
            }
        });
    }

    setBoundsProvider(provider: EmbeddedMpvBoundsProvider): void {
        this.boundsProvider = provider;
    }

    triggerBoundsSync(): void {
        this.activeBoundsSync?.();
    }

    retry(): void {
        this.stalledTracker.reset();
        this.session.set(null);
        this.sessionId.set(null);
        this.retryToken.update((value) => value + 1);
    }

    /**
     * Spin up an embedded MPV session bound to `host`. Returns a teardown the
     * caller invokes when host/playback changes or the component tears down.
     */
    startSession(
        host: HTMLElement,
        playback: ResolvedPortalPlayback,
        initialVolume: number,
        subtitlesOff = false
    ): () => void {
        let disposed = false;
        let activeSessionId: string | null = null;
        let lastSyncedBounds: EmbeddedMpvBounds | null = null;

        const syncBounds = () => {
            if (!activeSessionId) {
                return;
            }
            const bounds = this.boundsProvider(host);
            lastSyncedBounds = bounds;
            void window.electron
                ?.setEmbeddedMpvBounds(activeSessionId, bounds)
                .catch(() => undefined);
        };

        const scheduleBoundsSync = () => {
            if (this.boundsAnimationFrame !== null) {
                cancelAnimationFrame(this.boundsAnimationFrame);
            }
            this.boundsAnimationFrame = requestAnimationFrame(() => {
                this.boundsAnimationFrame = null;
                syncBounds();
            });
        };

        this.activeBoundsSync = scheduleBoundsSync;

        const resizeObserver = new ResizeObserver(() => scheduleBoundsSync());
        resizeObserver.observe(host);
        window.addEventListener('resize', scheduleBoundsSync);

        // ResizeObserver reports size changes only: an ancestor re-layout
        // that translates the host without resizing it (sidebar content
        // settling, panels loading below the player) moves the DOM while the
        // native child window keeps its old coordinates, and no DOM event
        // observes "position changed" (#1428). A low-frequency poll compares
        // the measured bounds against the last synced ones and re-syncs only
        // on drift, so the idle cost is one getBoundingClientRect per tick
        // with no IPC.
        //
        // The poll touches no Angular state, so with zoneless change
        // detection it schedules no render: the drift path is rAF →
        // setEmbeddedMpvBounds IPC. Frame-copy paints into a DOM canvas
        // that moves with the layout, so only native-view can go stale on a
        // position-only shift. Skip both polling and scroll IPC for the canvas.
        let positionPoll: number | undefined;
        if (!untracked(this.isFrameCopyEngine)) {
            window.addEventListener('scroll', scheduleBoundsSync, true);
            positionPoll = window.setInterval(() => {
                if (!activeSessionId || !lastSyncedBounds) return;
                if (boundsDiffer(this.boundsProvider(host), lastSyncedBounds)) {
                    scheduleBoundsSync();
                }
            }, POSITION_POLL_INTERVAL_MS);
        }

        const stopDprWatch = watchDevicePixelRatio(scheduleBoundsSync);

        /** Mini player only: unregisters, and says whether to park. */
        let release: (() => { keep: boolean }) | null = null;
        const own = (id: string) => {
            activeSessionId = id;
            this.sessionId.set(id);
            // A page may take the session while the window still shows it.
            release = this.holdInMiniPlayer(host, id, playback, () => {
                activeSessionId = null;
            });
        };
        const attachFrames = (id: string) =>
            this.attachFrames(
                host,
                id,
                () => !disposed && activeSessionId === id
            );

        const create = async () => {
            // The stream may already be running: left by the page for the
            // mini player, or by the mini player for the page it returns to.
            const running = untracked(() => this.isFrameCopyEngine())
                ? this.handover.claim(playback.streamUrl)
                : null;
            if (running) {
                own(running.id);
                // Multiview may have left it silent: sound follows the player.
                this.session.set({ ...running, volume: initialVolume });
                void window.electron
                    ?.setEmbeddedMpvVolume(running.id, initialVolume)
                    ?.catch(() => undefined);
                // The effect runs before the view shows the frame canvas.
                await waitForStartupPaint();
                if (disposed) return;
                await attachFrames(running.id);
                if (!disposed) scheduleBoundsSync();
                return;
            }
            this.session.set(createLoadingSession(playback, initialVolume));
            await waitForStartupPaint();
            if (disposed) {
                return;
            }

            const electron = this.getElectronBridge();
            if (!electron) {
                throw new Error(this.notAvailableMessage());
            }

            const prepared = await electron.prepareEmbeddedMpv?.();
            if (disposed) {
                return;
            }
            if (prepared && !prepared.supported) {
                throw new Error(prepared.reason || this.notAvailableMessage());
            }

            const created = await electron.createEmbeddedMpvSession(
                measureBounds(host),
                playback.title,
                initialVolume,
                subtitlesOff,
                untracked(() => this.picture.values())
            );

            if (disposed) {
                await electron.disposeEmbeddedMpvSession(created.id);
                return;
            }

            own(created.id);
            this.session.set(created);
            await electron.loadEmbeddedMpvPlayback(created.id, playback);
            if (disposed) {
                return;
            }
            if (untracked(() => this.isFrameCopyEngine())) {
                await attachFrames(created.id);
            }
            if (!disposed) scheduleBoundsSync();
        };

        void create().catch((error) => {
            // A rejection can land after teardown (fast channel zapping):
            // writing the error session then would clobber the state of the
            // session that replaced this one and null its sessionId.
            if (disposed) {
                return;
            }
            // Factory is pure; clear sessionId here (controller owns mutation).
            this.sessionId.set(null);
            this.session.set(
                createErrorSession(playback, initialVolume, error)
            );
        });

        return () => {
            disposed = true;
            resizeObserver.disconnect();
            window.removeEventListener('resize', scheduleBoundsSync);
            window.removeEventListener('scroll', scheduleBoundsSync, true);
            window.clearInterval(positionPoll);
            stopDprWatch();

            if (this.activeBoundsSync === scheduleBoundsSync) {
                this.activeBoundsSync = null;
            }
            if (this.boundsAnimationFrame !== null) {
                cancelAnimationFrame(this.boundsAnimationFrame);
                this.boundsAnimationFrame = null;
            }

            const id = activeSessionId;
            const last = untracked(() => this.session());
            activeSessionId = null;
            this.sessionId.set(null);
            this.session.set(null);
            // Null when a page already took the session from the window.
            const held = release?.();
            if (id) {
                this.endOrPark(id, playback, last, held?.keep);
            }
        };
    }

    private holdInMiniPlayer(
        host: HTMLElement,
        id: string,
        playback: ResolvedPortalPlayback,
        taken: () => void
    ): (() => { keep: boolean }) | null {
        if (!this.inMiniPlayer) return null;
        return this.handover.hold(id, {
            streamUrl: playback.streamUrl,
            snapshot: () => untracked(() => this.session()),
            letGo: () => {
                taken();
                frameCanvas(host)?.removeAttribute('data-session-id');
                window.electron?.detachEmbeddedMpvFrameView?.(id);
            },
        });
    }

    /**
     * Frame-copy engine: start the preload frame pump that paints helper
     * frames onto the component's canvas. A failed attach (no canvas, no
     * WebGL2, reader missing) must surface as a session error — otherwise
     * the helper keeps playing audio behind a black canvas with no recovery
     * UI.
     */
    private async attachFrames(
        host: HTMLElement,
        id: string,
        stillOwned: () => boolean
    ): Promise<void> {
        frameCanvas(host)?.setAttribute('data-session-id', id);
        const attached = await window.electron
            ?.attachEmbeddedMpvFrameView?.(id)
            .catch(() => false);
        if (attached !== false || !stillOwned()) {
            return;
        }
        // A fast refusal can reach the player before the frame reader attaches.
        const failed = this.session();
        await window.electron
            ?.disposeEmbeddedMpvSession(id)
            .catch(() => undefined);
        if (
            failed?.id === id &&
            failed.status === 'error' &&
            embeddedMpvHttpStatus(failed.error)
        ) {
            throw new Error(failed.error);
        }
        throw new Error(
            this.translate.instant('EMBEDDED_MPV.PLAYER.FRAME_VIEW_FAILED')
        );
    }

    /**
     * Teardown of a session this controller still owns. A playing stream
     * stays alive for the player that takes over: the mini player when the
     * page is left, the page the mini player goes back to (`keep`).
     */
    private endOrPark(
        id: string,
        playback: ResolvedPortalPlayback,
        last: EmbeddedMpvSession | null,
        keep = this.handover.takeoverExpected
    ): void {
        const frameCopy = untracked(() => this.isFrameCopyEngine());
        if (frameCopy) {
            window.electron?.detachEmbeddedMpvFrameView?.(id);
        }
        if (
            keep &&
            frameCopy &&
            last?.id === id &&
            (last.status === 'playing' || last.status === 'paused') &&
            !last.recording?.active
        ) {
            this.handover.park(playback.streamUrl, last);
            return;
        }
        void window.electron?.disposeEmbeddedMpvSession(id);
    }

    // Transport/track/recording commands delegate to the command runner (owns
    // IPC + snapshot reconciliation). Bound fields keep the public API stable.
    readonly togglePaused = (): Promise<void> => this.commands.togglePaused();
    readonly seekBy = (deltaSeconds: number): Promise<boolean> =>
        this.commands.seekBy(deltaSeconds);
    readonly seekTo = (seconds: number): Promise<void> =>
        this.commands.seekTo(seconds);
    readonly applyVolume = (value: number): Promise<void> =>
        this.commands.applyVolume(value);
    readonly setAudioTrack = (trackId: number): Promise<void> =>
        this.commands.setAudioTrack(trackId);
    readonly setSubtitleTrack = (trackId: number): Promise<void> =>
        this.commands.setSubtitleTrack(trackId);
    readonly addExternalSubtitle = (): Promise<boolean> =>
        this.commands.addExternalSubtitle();
    readonly setSubtitleDelay = (seconds: number): Promise<void> =>
        this.commands.setSubtitleDelay(seconds);
    readonly setSubtitleStyle = (
        style: EmbeddedMpvSubtitleStyle
    ): Promise<void> => this.commands.setSubtitleStyle(style);
    readonly setPictureAdjustments = (
        values: PlayerPictureAdjustments
    ): Promise<void> => this.commands.setPictureAdjustments(values);
    readonly setSpeed = (speed: number): Promise<void> =>
        this.commands.setSpeed(speed);
    readonly setVideoFit = (
        mode: 'original' | 'crop' | 'stretch'
    ): Promise<void> => this.commands.setVideoFit(mode);
    readonly setAspect = (aspect: string): Promise<void> =>
        this.commands.setAspect(aspect);
    readonly startRecording = (
        directory: string | undefined,
        title: string,
        metadata?: RecordingStartMetadata
    ): Promise<EmbeddedMpvSession['recording'] | null> =>
        this.commands.startRecording(directory, title, metadata);
    readonly stopRecording = (): Promise<
        EmbeddedMpvSession['recording'] | null
    > => this.commands.stopRecording();

    /**
     * Loads support and keeps asking while the answer is inconclusive: the
     * session effect starts playback as soon as `support` turns supported,
     * so a player mounted during that window recovers by itself.
     */
    private watchSupport(): () => void {
        return watchEmbeddedMpvSupport(
            () => {
                const electron = this.getElectronBridge();
                if (!electron?.getEmbeddedMpvSupport) {
                    return Promise.resolve({
                        supported: false,
                        platform: electron?.platform ?? 'unknown',
                    });
                }
                return electron.getEmbeddedMpvSupport();
            },
            (support) => this.support.set(support),
            (error) =>
                this.support.set({
                    supported: false,
                    platform: window.electron?.platform ?? 'unknown',
                    reason:
                        error instanceof Error ? error.message : String(error),
                })
        );
    }

    private getElectronBridge(): ElectronBridge | undefined {
        return window.electron;
    }

    private notAvailableMessage(): string {
        return this.translate.instant('EMBEDDED_MPV.PLAYER.NOT_AVAILABLE');
    }
}
