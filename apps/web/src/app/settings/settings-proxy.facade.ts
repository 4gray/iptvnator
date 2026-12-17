import { Injectable, signal } from '@angular/core';
import type {
    ProxyConfig,
    ProxyConfigState,
    ProxyTestResult,
} from '@iptvnator/shared/interfaces';

/**
 * Renderer side of the desktop proxy setting (issue #153). Talks to the main
 * process over the preload bridge; the section is only reachable on Electron,
 * so `window.electron` is expected to exist. The stored password is never read
 * back — only whether one is set — so the form shows a placeholder for it.
 */
@Injectable()
export class SettingsProxyFacade {
    readonly state = signal<ProxyConfigState | null>(null);
    readonly testResult = signal<ProxyTestResult | null>(null);
    readonly busy = signal(false);

    async load(): Promise<void> {
        const bridge = window.electron;
        if (!bridge) return;
        this.state.set(await bridge.getProxyConfig());
    }

    async save(config: ProxyConfig): Promise<void> {
        const bridge = window.electron;
        if (!bridge) return;
        this.busy.set(true);
        try {
            this.state.set(await bridge.setProxyConfig(config));
            this.testResult.set(null);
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
