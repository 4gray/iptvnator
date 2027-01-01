import {
    computed,
    DestroyRef,
    inject,
    Injectable,
    signal,
} from '@angular/core';
import { RuntimeCapabilitiesService, SettingsStore } from '@iptvnator/services';
import {
    EmbeddedMpvSupport,
    VideoPlayer,
    watchEmbeddedMpvSupport,
} from '@iptvnator/shared/interfaces';

/**
 * Probes the desktop backend for embedded MPV support so the playback
 * section can hide options the current build cannot deliver.
 */
@Injectable()
export class SettingsEmbeddedMpvFacade {
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly settingsStore = inject(SettingsStore);
    private stopSupportWatch: (() => void) | undefined;

    readonly support = signal<EmbeddedMpvSupport | null>(null);

    readonly supported = computed(
        () => this.runtime.isElectron && !!this.support()?.supported
    );

    readonly frameCopyAvailable = computed(
        () => this.runtime.isElectron && !!this.support()?.frameCopyAvailable
    );

    /**
     * Whether the player can be picked. Where only frame-copy can run it
     * (Linux on native Wayland or without a system mpv) the player reports
     * itself unsupported until the app starts with that engine, and the app
     * only does so once the player is saved: the pick has to come first, and
     * the restart notice says the rest.
     */
    readonly selectable = computed(
        () => this.supported() || this.frameCopyAvailable()
    );

    readonly frameCopyActive = computed(
        () => this.support()?.engine === 'frame-copy'
    );

    /**
     * The compatibility-mode value the running app effectively uses, for the
     * restart notice. `undefined` where a restart would not change the
     * engine: frame-copy is not available here, or the saved player is not
     * Embedded MPV (the app only starts with frame-copy for its users).
     */
    readonly runningNativeView = computed(() =>
        this.frameCopyAvailable() &&
        this.settingsStore.getSettings().player === VideoPlayer.EmbeddedMpv
            ? !this.frameCopyActive()
            : undefined
    );

    constructor() {
        inject(DestroyRef).onDestroy(() => this.stopSupportWatch?.());
    }

    /**
     * Resolves with the first answer. An inconclusive one keeps being asked
     * for while the page is open, so the option appears without reopening it.
     */
    async load(): Promise<void> {
        // Settings only reads `supported`; an unsupported answer carries no
        // reason because nothing on this page displays one.
        if (!this.runtime.isElectron) {
            this.support.set({ supported: false, platform: 'web' });
            return;
        }

        if (!window.electron?.getEmbeddedMpvSupport) {
            this.support.set({
                supported: false,
                platform: window.electron.platform,
            });
            return;
        }

        this.stopSupportWatch?.();
        await new Promise<void>((answered) => {
            this.stopSupportWatch = watchEmbeddedMpvSupport(
                () => window.electron.getEmbeddedMpvSupport(),
                (support) => {
                    this.support.set(support);
                    answered();
                },
                (error) => {
                    this.support.set({
                        supported: false,
                        platform: window.electron.platform,
                        reason:
                            error instanceof Error
                                ? error.message
                                : String(error),
                    });
                    answered();
                }
            );
        });
    }

    /**
     * Opens the native folder picker for MPV recordings.
     * @returns the selected folder, or null when the user cancelled or the
     * desktop bridge cannot show the dialog
     */
    async selectRecordingFolder(): Promise<string | null> {
        if (
            !this.runtime.isElectron ||
            !window.electron?.selectEmbeddedMpvRecordingFolder
        ) {
            return null;
        }

        return (
            (await window.electron.selectEmbeddedMpvRecordingFolder()) ?? null
        );
    }
}
