import {
    ChangeDetectionStrategy,
    Component,
    computed,
    input,
    output,
    signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import type {
    DiscoveredSourceServer,
    SavedSourceServerConnection,
} from '@iptvnator/shared/interfaces';
import { TranslateModule } from '@ngx-translate/core';

/** Looks for IPTVnator servers in the home network when the person asks. */
@Component({
    selector: 'app-settings-server-discovery',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [MatButtonModule, MatIconModule, TranslateModule],
    templateUrl: './settings-server-discovery.component.html',
    styleUrl: './settings-server-section.component.scss',
    styles: [
        `
            :host {
                display: block;
                border-block: 1px solid var(--settings-item-border);
            }
        `,
    ],
})
export class SettingsServerDiscoveryComponent {
    readonly busy = input.required<boolean>();
    readonly servers = input.required<SavedSourceServerConnection[]>();
    readonly unreachable = input.required<ReadonlySet<string>>();
    readonly picked = output<DiscoveredSourceServer>();
    readonly moved = output<{
        server: SavedSourceServerConnection;
        found: DiscoveredSourceServer;
    }>();
    protected readonly isMac = window.electron?.platform === 'darwin';
    protected readonly searching = signal(false);
    /** `null` until the first search finishes. */
    protected readonly found = signal<DiscoveredSourceServer[] | null>(null);
    protected readonly rows = computed(() =>
        (this.found() ?? []).map((found) => {
            const saved = this.servers().find(
                (server) =>
                    server.apiUrl === found.apiUrl ||
                    server.instanceId === found.instanceId
            );
            return {
                found,
                saved,
                // A name such as nas.home.test can still lead to the same
                // server, so a working saved address is left alone.
                moved:
                    !!saved &&
                    saved.apiUrl !== found.apiUrl &&
                    this.unreachable().has(saved.apiUrl),
            };
        })
    );

    protected async search(): Promise<void> {
        if (this.searching()) return;
        this.searching.set(true);
        try {
            this.found.set(
                (await window.electron?.sourceSyncDiscover?.()) ?? []
            );
        } catch {
            this.found.set([]);
        } finally {
            this.searching.set(false);
        }
    }
}
