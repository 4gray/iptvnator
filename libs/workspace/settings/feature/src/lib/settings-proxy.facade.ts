import { Injectable, signal } from '@angular/core';
import type {
    ProxyConfig,
    ProxyConfigState,
    ProxyMode,
    ProxyTestResult,
} from '@iptvnator/shared/interfaces';

/**
 * The editable proxy form as the user left it, kept so unsaved edits survive a
 * switch to another settings section and back (issue #153). It mirrors the raw
 * reactive-form value plus the password-dirty flag, which the store needs to
 * tell "keep the saved password" from "clear it".
 */
export interface ProxyFormDraft {
    mode: ProxyMode;
    url: string;
    username: string;
    password: string;
    bypass: string;
    passwordDirty: boolean;
}

/**
 * Renderer side of the desktop proxy setting (issue #153). Talks to the main
 * process over the preload bridge; the section is only reachable on Electron,
 * so `window.electron` is expected to exist. The stored password is never read
 * back — only whether one is set — so the form shows a placeholder for it.
 *
 * Provided in root (not on the section component) so its state — including the
 * unsaved {@link draft} — outlives the routed section, which Angular destroys
 * whenever the user views a different settings section.
 */
@Injectable({ providedIn: 'root' })
export class SettingsProxyFacade {
    readonly state = signal<ProxyConfigState | null>(null);
    readonly testResult = signal<ProxyTestResult | null>(null);
    readonly busy = signal(false);
    /** The last failure from save, for the template; cleared on next success. */
    readonly error = signal<string | null>(null);
    /** Unsaved form edits, rehydrated when the section is re-entered. */
    readonly draft = signal<ProxyFormDraft | null>(null);

    async load(): Promise<void> {
        const bridge = window.electron;
        if (!bridge) return;
        // Drop transient messages from a prior visit; the unsaved draft is kept
        // deliberately so edits survive a section switch.
        this.testResult.set(null);
        this.error.set(null);
        this.state.set(await bridge.getProxyConfig());
    }

    async save(config: ProxyConfig): Promise<void> {
        const bridge = window.electron;
        if (!bridge) return;
        this.busy.set(true);
        try {
            this.state.set(await bridge.setProxyConfig(config));
            this.testResult.set(null);
            this.error.set(null);
            // The edits are now persisted; drop the draft so a later re-entry
            // rehydrates from the saved state, not a stale copy.
            this.draft.set(null);
        } catch (error) {
            this.error.set((error as Error).message);
        } finally {
            this.busy.set(false);
        }
    }

    async test(config: ProxyConfig): Promise<void> {
        const bridge = window.electron;
        if (!bridge) return;
        this.busy.set(true);
        this.testResult.set(null);
        try {
            this.testResult.set(await bridge.testProxyConfig(config));
        } finally {
            this.busy.set(false);
        }
    }
}
