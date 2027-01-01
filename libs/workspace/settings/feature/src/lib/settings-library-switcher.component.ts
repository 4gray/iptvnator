import {
    ChangeDetectionStrategy,
    Component,
    computed,
    ElementRef,
    inject,
    model,
    output,
    signal,
    viewChild,
} from '@angular/core';
import { FormsModule, ReactiveFormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import {
    FieldComponent,
    FieldControlDirective,
} from '@iptvnator/ui/components/form-field';
import { MatIconModule } from '@angular/material/icon';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { DialogService } from '@iptvnator/ui/components';
import {
    changeSourceLibrary,
    countLocalSources,
    sourceLibraries,
    SourceSyncService,
} from '@iptvnator/services/source-sync';
import {
    sameLibrary,
    type DiscoveredSourceServer,
    type SavedSourceServerConnection as Server,
    type SourceLibraryChange,
} from '@iptvnator/shared/interfaces';
import { normalizeSourceServerUrl } from '@iptvnator/shared/interfaces/source-definition';
import { SettingsServerDiscoveryComponent } from './settings-server-discovery.component';
import { serverAddressControl, matchesServerAddress } from './server-address';

type Check = { count?: number; error?: string };

@Component({
    selector: 'app-settings-library-switcher',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [
        FormsModule,
        ReactiveFormsModule,
        MatButtonModule,
        FieldComponent,
        MatIconModule,
        FieldControlDirective,
        TranslateModule,
        SettingsServerDiscoveryComponent,
    ],
    templateUrl: './settings-library-switcher.component.html',
    styleUrl: './settings-server-section.component.scss',
    styles: [
        `
            :host {
                display: block;
                border-block-start: 1px solid var(--settings-item-border);
            }
            .library-row {
                min-height: 48px;
                padding-block: var(--app-space-2-5);
                row-gap: var(--app-space-2);
            }
            .library-row[aria-current='true'] {
                background: var(--app-selection-surface);
            }
            .library-row .settings-chip {
                background: var(--app-widget-bg);
                color: var(--app-heading-color);
            }
            .library-name {
                min-width: 0;
                overflow-wrap: anywhere;
            }
            .library-editor {
                grid-column: 1 / -1;
            }
        `,
    ],
})
export class SettingsLibrarySwitcherComponent {
    readonly busy = model.required<boolean>();
    readonly localSelected = output<void>();
    protected readonly sync = inject(SourceSyncService);
    private readonly dialog = inject(DialogService);
    private readonly translate = inject(TranslateService);
    private readonly address =
        viewChild<ElementRef<HTMLInputElement>>('address');
    private readonly tokenField =
        viewChild<ElementRef<HTMLInputElement>>('tokenField');
    /** Only the desktop app can look around the network; a web page cannot. */
    protected readonly canDiscover = !!window.electron?.sourceSyncDiscover;
    protected readonly servers = signal<Server[]>([]);
    protected readonly localCount = signal<number | null>(null);
    protected readonly results = signal(new Map<string, Check>());
    protected readonly switching = signal('');
    protected readonly message = signal('');
    protected readonly editor = signal<Server | 'add' | null>(null);
    protected readonly url = serverAddressControl('');
    /** Saved servers whose address did not answer, the active one included. */
    protected readonly unreachable = computed(
        () =>
            new Set(
                this.servers()
                    .filter((server) =>
                        this.active(server)
                            ? this.sync.state() === 'offline'
                            : this.results().get(server.apiUrl)?.error ===
                              'SOURCE_SYNC.CONNECTION_FAILED'
                    )
                    .map((server) => server.apiUrl)
            )
    );
    protected name = '';
    protected token = '';

    constructor() {
        void countLocalSources().then(
            (count) => this.localCount.set(count),
            () => this.localCount.set(null)
        );
        try {
            this.load();
            const current = this.servers().find((server) =>
                this.active(server)
            );
            if (!this.servers().length) this.edit('add', false);
            else if (current && this.sync.state() === 'locked')
                this.edit(current, false);
        } catch {
            this.message.set('SOURCE_SYNC.CONNECTION_RECOVERY');
        }
    }

    protected active(server: Server): boolean {
        return sameLibrary(this.sync.connection, server);
    }

    private load(): void {
        const servers = sourceLibraries();
        this.servers.set(servers);
        this.results.set(new Map());
        for (const server of servers) {
            if (this.active(server)) continue;
            void changeSourceLibrary({
                action: 'inspect',
                apiUrl: server.apiUrl,
                previous: server,
            }).then(
                (count) => this.report(server, { count: count ?? undefined }),
                (error) => this.report(server, { error: this.errorKey(error) })
            );
        }
    }

    private report(server: Server, result: Check) {
        if (
            !this.servers().includes(server) ||
            this.switching() === server.apiUrl ||
            this.results().has(server.apiUrl)
        )
            return;
        this.results.update((map) => new Map(map).set(server.apiUrl, result));
    }

    protected count(server: Server): number | undefined {
        if (this.active(server))
            return this.sync.state() === 'connected'
                ? this.sync.sourceIds().size
                : undefined;
        return this.results().get(server.apiUrl)?.count;
    }

    protected edit(server: Server | 'add' | null, focus = true) {
        this.editor.set(server);
        this.url.reset(server && server !== 'add' ? server.apiUrl : '');
        this.name = server && server !== 'add' ? (server.name ?? '') : '';
        this.token = '';
        this.message.set('');
        if (focus && server)
            setTimeout(() => this.address()?.nativeElement.focus());
    }

    /** An open server connects at once; a protected one still needs its token. */
    protected useFound(found: DiscoveredSourceServer): void {
        const name = found.host ?? '';
        if (found.auth === 'none') {
            this.edit(null);
            void this.apply({ action: 'select', apiUrl: found.apiUrl, name });
            return;
        }
        this.edit('add', false);
        this.url.setValue(found.apiUrl);
        this.name = name;
        this.focusToken();
    }

    /**
     * The saved token is never sent to a new address by itself: any device can
     * claim a server's public identity, so the person enters the token again.
     */
    protected readdress(server: Server, found: DiscoveredSourceServer): void {
        this.edit(server, false);
        this.url.setValue(found.apiUrl);
        if (found.auth === 'token') this.focusToken();
        else setTimeout(() => this.address()?.nativeElement.focus());
    }

    private focusToken(): void {
        setTimeout(() => this.tokenField()?.nativeElement.focus());
    }

    protected savedToken(): boolean {
        const target = this.editor();
        return (
            !!target &&
            target !== 'add' &&
            target.hasToken &&
            matchesServerAddress(this.url.value, target.apiUrl)
        );
    }

    protected save(select: boolean): void {
        this.url.markAsTouched();
        if (this.url.invalid) return;
        const editor = this.editor();
        const previous = editor && editor !== 'add' ? editor : undefined;
        const input = this.url.value.trim().replace(/\/+$/, '');
        const apiUrl =
            input === previous?.apiUrl
                ? input
                : normalizeSourceServerUrl(input);
        void this.apply({
            action: select ? 'select' : 'save',
            apiUrl,
            previous,
            token: this.token,
            name: this.name.trim(),
        });
    }

    protected select(server: Server): void {
        this.edit(null);
        void this.apply({
            action: 'select',
            apiUrl: server.apiUrl,
            previous: server,
        });
    }

    protected remove(server: Server): void {
        void this.dialog.openConfirmDialog({
            title: this.translate.instant('SOURCE_SYNC.FORGET_SERVER'),
            subtitle: server.name || server.apiUrl,
            message:
                this.translate.instant('SOURCE_SYNC.REMOVE_HINT') +
                (this.active(server)
                    ? ' ' + this.translate.instant('SOURCE_SYNC.RETURN_LOCAL')
                    : ''),
            confirmLabel: this.translate.instant('REMOVE'),
            tone: 'destructive',
            onConfirm: () =>
                this.apply({
                    action: 'remove',
                    apiUrl: server.apiUrl,
                    previous: server,
                }),
        });
    }

    private async apply(change: SourceLibraryChange) {
        if (this.busy()) return;
        this.busy.set(true);
        this.message.set('');
        const { previous, action, apiUrl } = change;
        const active = sameLibrary(previous, this.sync.connection);
        if (action !== 'remove') this.switching.set(apiUrl);
        try {
            await changeSourceLibrary(change, this.sync.connection);
            this.token = '';
            if (
                active &&
                action !== 'remove' &&
                sourceLibraries().some((server) => this.active(server))
            ) {
                await this.sync.refresh();
            } else if (active || action === 'select') {
                if (!window.electron?.sourceSyncLibrary) location.reload();
                return;
            }
            this.load();
            this.edit(this.servers().length ? null : 'add');
        } catch (error) {
            const key = this.errorKey(error);
            if (!active && previous?.apiUrl === apiUrl && action !== 'remove') {
                this.results.update((map) =>
                    new Map(map).set(apiUrl, { error: key })
                );
            }
            if (this.editor() || action !== 'select' || !previous)
                this.message.set(key);
        } finally {
            this.switching.set('');
            this.busy.set(false);
        }
    }

    private errorKey(error: unknown): string {
        const key =
            error instanceof Error
                ? error.message.match(/SOURCE_SYNC\.[A-Z_]+/)?.[0]
                : undefined;
        return !key || key === 'SOURCE_SYNC.OFFLINE'
            ? 'SOURCE_SYNC.CONNECTION_FAILED'
            : key;
    }
}
