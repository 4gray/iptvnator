import { DOCUMENT } from '@angular/common';
import { DestroyRef, inject, Injectable } from '@angular/core';
import { RuntimeCapabilitiesService, SettingsStore } from '@iptvnator/services';
import { COUCH_MODE_CLASS } from '@iptvnator/shared/interfaces';
import { CouchController, CouchTvShell } from './couch-controller';
import { CouchSeek } from './couch-seek';
import { CouchSelection } from './couch-selection';

/** The TV shell's remote-control layer, copied into the web build. */
export const TV_LAYER_SRC = 'tvshell/tv.js';

/**
 * Starts the opt-in desktop couch mode. Nothing is loaded or listened to
 * unless the setting was on when the application started.
 */
@Injectable({ providedIn: 'root' })
export class CouchModeService {
    private readonly document = inject(DOCUMENT);
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly settings = inject(SettingsStore);
    private readonly destroyRef = inject(DestroyRef);
    private started = false;

    async start(): Promise<void> {
        if (this.started || !this.runtime.supportsCouchMode) return;
        this.started = true;
        await this.settings.loadSettings();
        if (this.settings.couchMode?.() !== true) return;
        // Set first: it tells the desktop's TV layer apart from the TV shell.
        const root = this.document.documentElement;
        root.classList.add(COUCH_MODE_CLASS);
        try {
            await this.loadTvLayer();
        } catch {
            root.classList.remove(COUCH_MODE_CLASS);
            console.warn('Couch mode could not load its navigation layer.');
            return;
        }
        const view = this.document.defaultView as
            (Window & { __tvShell?: CouchTvShell }) | null;
        const controller = new CouchController(
            this.document,
            new CouchSelection(this.document),
            new CouchSeek(this.document, view?.electron),
            () => view?.__tvShell
        );
        controller.attach();
        this.destroyRef.onDestroy(() => controller.detach());
    }

    private loadTvLayer(): Promise<void> {
        return new Promise((resolve, reject) => {
            const script = this.document.createElement('script');
            script.src = TV_LAYER_SRC;
            // Keeps the pointer, the scrollbars, the network and the clipboard
            // as they are on a desktop.
            script.setAttribute('data-layout', 'desktop');
            script.addEventListener('load', () => resolve());
            script.addEventListener('error', () => {
                script.remove();
                reject(new Error('tv.js did not load'));
            });
            this.document.head.appendChild(script);
        });
    }
}
