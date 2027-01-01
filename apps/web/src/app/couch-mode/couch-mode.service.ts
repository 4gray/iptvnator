import { DOCUMENT } from '@angular/common';
import {
    DestroyRef,
    effect,
    inject,
    Injectable,
    Injector,
    untracked,
} from '@angular/core';
import { RuntimeCapabilitiesService, SettingsStore } from '@iptvnator/services';
import {
    COUCH_MODE_CLASS,
    DEFAULT_COUCH_CHANNEL_OFFSET,
} from '@iptvnator/shared/interfaces';
import { createLogger } from '@iptvnator/shared/logging';

const logger = createLogger('Couch mode');

/** The TV shell's remote-control layer, copied into the web build. */
export const TV_LAYER_SRC = 'tvshell/tv.js';

/**
 * Runs the opt-in desktop couch mode from the moment the saved setting is on:
 * at start-up, or right after it is saved. Nothing is loaded or listened to
 * while it is off. The layer cannot be removed from a running page, so
 * switching the setting off applies at the next start.
 */
@Injectable({ providedIn: 'root' })
export class CouchModeService {
    private readonly document = inject(DOCUMENT);
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly settings = inject(SettingsStore);
    private readonly destroyRef = inject(DestroyRef);
    private readonly injector = inject(Injector);
    private watching = false;
    private running = false;
    /** The one load of the TV layer: a retry must not add a second script. */
    private layerLoad?: Promise<void>;

    /** True from the moment the couch mode starts until the app closes. */
    get isRunning(): boolean {
        return this.running;
    }

    start(): void {
        if (this.watching || !this.runtime.supportsCouchMode) return;
        this.watching = true;
        effect(
            () => {
                if (this.settings.couchMode?.() !== true) return;
                untracked(() => void this.activate());
            },
            { injector: this.injector }
        );
    }

    private async activate(): Promise<void> {
        if (this.running) return;
        this.running = true;
        // Set first: it tells the desktop's TV layer apart from the TV shell.
        const root = this.document.documentElement;
        root.classList.add(COUCH_MODE_CLASS);
        try {
            const [{ startCouchRuntime }] = await Promise.all([
                import('./couch-runtime'),
                this.loadTvLayer(),
            ]);
            this.destroyRef.onDestroy(
                startCouchRuntime(this.document, {
                    channelOffset: () =>
                        Number(
                            this.settings.couchChannelOffset?.() ??
                                DEFAULT_COUCH_CHANNEL_OFFSET
                        ) || 0,
                    resumeLastChannel:
                        this.settings.couchResumeLastChannel?.() !== false,
                })
            );
        } catch {
            // Saving the setting again tries once more. A TV layer that did
            // load stays, with its class, and is reused by that retry.
            this.running = false;
            if (!this.layerLoad) root.classList.remove(COUCH_MODE_CLASS);
            logger.warn('Could not load its navigation layer.');
        }
    }

    private loadTvLayer(): Promise<void> {
        return (this.layerLoad ??= new Promise((resolve, reject) => {
            const script = this.document.createElement('script');
            // From where this code was loaded, not from `<base href>`: the
            // packaged build's `./` follows the route, so a script requested
            // from Settings would be looked for under the Settings path.
            script.src = new URL(TV_LAYER_SRC, import.meta.url).href;
            // Keeps the pointer, the scrollbars, the network and the clipboard
            // as they are on a desktop.
            script.setAttribute('data-layout', 'desktop');
            script.addEventListener('load', () => resolve());
            script.addEventListener('error', () => {
                script.remove();
                this.layerLoad = undefined;
                reject(new Error('tv.js did not load'));
            });
            this.document.head.appendChild(script);
        }));
    }
}
