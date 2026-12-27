import {
    ChangeDetectionStrategy,
    Component,
    computed,
    DestroyRef,
    inject,
    output,
    signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { TranslateModule } from '@ngx-translate/core';
import {
    FieldComponent,
    FieldControlDirective,
} from '@iptvnator/ui/components/form-field';
import type {
    CloudflareSetupCommand,
    CloudflareSetupResult,
    HostedServerStatus,
} from '@iptvnator/shared/interfaces';
import { issueText, phaseLabel } from './cloudflare-setup-labels';

@Component({
    selector: 'app-cloudflare-browser-setup',
    imports: [
        MatButtonModule,
        TranslateModule,
        FieldComponent,
        FieldControlDirective,
    ],
    changeDetection: ChangeDetectionStrategy.OnPush,
    template: `
        <section data-test-id="cloudflare-browser-setup">
            <p class="wizard-step" aria-live="polite">
                @if (stepNumber(); as step) {
                    {{ step }}/4 ·
                }
                {{ stepLabel() | translate }}
            </p>
            <h3>{{ 'HOSTED_SERVER.BROWSER_SETUP_TITLE' | translate }}</h3>
            <p>{{ 'HOSTED_SERVER.BROWSER_SETUP_EXPLANATION' | translate }}</p>
            @let current = state();
            @if (
                current.stage === 'idle' ||
                current.stage === 'error' ||
                current.stage === 'cancelled'
            ) {
                <button
                    mat-flat-button
                    type="button"
                    (click)="send({ action: 'begin' })"
                    data-test-id="cloudflare-browser-signin"
                >
                    {{ 'HOSTED_SERVER.BROWSER_SIGNIN' | translate }}
                </button>
            }
            @if (current.stage === 'unavailable') {
                <p role="status">
                    {{ 'HOSTED_SERVER.BROWSER_UNAVAILABLE' | translate }}
                </p>
            }
            @if (current.stage === 'error') {
                <p role="alert">
                    {{
                        current.issue
                            ? (issueText(current.issue) | translate)
                            : ('HOSTED_SERVER.BROWSER_SETUP_ERROR' | translate)
                    }}
                </p>
                @if (current.diagnostic) {
                    <p>
                        {{
                            'HOSTED_SERVER.BROWSER_LAST_STAGE'
                                | translate
                                    : {
                                          phase:
                                              (phaseLabel(
                                                  current.diagnostic.phase
                                              ) | translate),
                                      }
                        }}
                    </p>
                }
            }
            @if (current.stage === 'busy') {
                <p role="status">
                    {{ 'HOSTED_SERVER.BROWSER_WAITING' | translate }}
                </p>
                @if (current.diagnostic) {
                    <p>
                        {{ phaseLabel(current.diagnostic.phase) | translate }}
                    </p>
                }
            }
            @if (current.stage === 'accounts' || current.stage === 'tunnels') {
                <p>
                    {{
                        (current.stage === 'accounts'
                            ? 'HOSTED_SERVER.BROWSER_ACCOUNT'
                            : 'HOSTED_SERVER.BROWSER_TUNNEL'
                        ) | translate
                    }}
                </p>
                @for (choice of current.choices; track choice.id) {
                    <button
                        mat-flat-button
                        type="button"
                        (click)="
                            send({
                                action:
                                    current.stage === 'accounts'
                                        ? 'account'
                                        : 'tunnel',
                                id: choice.id,
                            })
                        "
                    >
                        {{ choice.name }}
                    </button>
                } @empty {
                    <p role="alert">
                        {{
                            (current.stage === 'accounts'
                                ? 'HOSTED_SERVER.BROWSER_NO_ACCOUNTS'
                                : 'HOSTED_SERVER.BROWSER_NO_TUNNELS'
                            ) | translate
                        }}
                    </p>
                }
            }
            @if (current.stage === 'routes') {
                @if (current.routes.length) {
                    <p>{{ 'HOSTED_SERVER.BROWSER_ROUTE' | translate }}</p>
                }
                @if (current.issue) {
                    <p role="alert">
                        {{ issueText(current.issue) | translate }}
                    </p>
                }
                @for (route of current.routes; track route.origin) {
                    @let files = tlsFiles()[route.origin];
                    <div>
                        <strong>{{ route.origin }}</strong> ({{ route.team }})
                        @if (
                            route.tlsHostname && failedOrigin() === route.origin
                        ) {
                            <p>
                                {{
                                    'HOSTED_SERVER.BROWSER_TLS_ORIGIN'
                                        | translate
                                            : { hostname: route.tlsHostname }
                                }}
                            </p>
                            <app-field
                                [label]="
                                    'HOSTED_SERVER.CERTIFICATE_PATH' | translate
                                "
                            >
                                <input
                                    appFieldControl
                                    [value]="files?.certificatePath ?? ''"
                                    (input)="
                                        setPath(
                                            route.origin,
                                            'certificatePath',
                                            $any($event.target).value
                                        )
                                    "
                                />
                            </app-field>
                            <app-field
                                [label]="'HOSTED_SERVER.KEY_PATH' | translate"
                            >
                                <input
                                    appFieldControl
                                    [value]="files?.keyPath ?? ''"
                                    (input)="
                                        setPath(
                                            route.origin,
                                            'keyPath',
                                            $any($event.target).value
                                        )
                                    "
                                />
                            </app-field>
                            <p role="alert">
                                {{
                                    'HOSTED_SERVER.BROWSER_TLS_INVALID'
                                        | translate
                                }}
                            </p>
                        }
                        <button
                            mat-flat-button
                            type="button"
                            (click)="
                                send({
                                    action: 'connect',
                                    origin: route.origin,
                                    ...(route.tlsHostname ? files : {}),
                                })
                            "
                        >
                            {{
                                'HOSTED_SERVER.BROWSER_START_SELECTED'
                                    | translate
                            }}
                        </button>
                    </div>
                } @empty {
                    @if (!current.issue) {
                        <p role="alert">
                            {{ 'HOSTED_SERVER.BROWSER_NO_MATCH' | translate }}
                        </p>
                    }
                }
            }
            @if (
                current.stage === 'busy' ||
                current.stage === 'accounts' ||
                current.stage === 'tunnels' ||
                current.stage === 'routes'
            ) {
                @if (canGoBack()) {
                    <button mat-button type="button" (click)="back()">
                        {{ 'BACK' | translate }}
                    </button>
                }
                <button mat-button type="button" (click)="cancel()">
                    {{
                        (current.stage === 'routes' &&
                        current.issue === 'route-changed' &&
                        !canGoBack()
                            ? 'HOSTED_SERVER.BROWSER_BACK'
                            : 'CANCEL'
                        ) | translate
                    }}
                </button>
            }
        </section>
    `,
    styles: `
        section {
            display: grid;
            gap: 14px;
            padding: 16px;
            border: 1px solid var(--mat-sys-outline-variant);
            border-radius: 12px;
        }
        h3,
        p {
            margin: 0;
        }
        .wizard-step {
            font-weight: 600;
        }
        button {
            justify-self: start;
        }
    `,
})
export class CloudflareBrowserSetupComponent {
    private previous: CloudflareSetupResult[] = [];
    readonly state = signal<CloudflareSetupResult>({ stage: 'busy' });
    private attemptedOrigin?: string;
    protected readonly tlsFiles = signal<
        Partial<Record<string, { certificatePath?: string; keyPath?: string }>>
    >({});
    protected readonly failedOrigin = computed(() => {
        const current = this.state();
        if (current.stage !== 'routes' || !current.tlsError) return;
        if (this.attemptedOrigin) return this.attemptedOrigin;
        // A remounted wizard only knows the failing origin if it is unique.
        const tls = current.routes.filter((route) => route.tlsHostname);
        return tls.length === 1 ? tls[0].origin : undefined;
    });
    protected setPath(
        origin: string,
        key: 'certificatePath' | 'keyPath',
        value: string
    ): void {
        this.tlsFiles.update((files) => ({
            ...files,
            [origin]: { ...files[origin], [key]: value },
        }));
    }
    stepNumber(): number | undefined {
        const stage = this.state().stage;
        if (stage === 'busy') return undefined;
        if (stage === 'accounts') return 2;
        if (stage === 'tunnels') return 3;
        if (stage === 'routes') return 4;
        return 1;
    }
    stepLabel(): string {
        const stage = this.state().stage;
        if (stage === 'accounts') return 'HOSTED_SERVER.BROWSER_ACCOUNT';
        if (stage === 'tunnels') return 'HOSTED_SERVER.BROWSER_TUNNEL';
        if (stage === 'routes') return 'HOSTED_SERVER.BROWSER_START_SELECTED';
        return stage === 'busy'
            ? 'HOSTED_SERVER.BROWSER_WAITING'
            : 'HOSTED_SERVER.BROWSER_SIGNIN';
    }
    protected readonly issueText = issueText;
    protected readonly phaseLabel = phaseLabel;
    readonly unavailable = output<void>();
    readonly connected = output<HostedServerStatus>();
    private readonly destroyRef = inject(DestroyRef);
    private revision = 0;
    private poll?: ReturnType<typeof setTimeout>;
    constructor() {
        void this.send({ action: 'status' });
        this.destroyRef.onDestroy(() => {
            this.revision++;
            if (this.poll) clearTimeout(this.poll);
        });
    }
    private applySetupResult(result: CloudflareSetupResult): void {
        this.state.set(result);
        if (result.stage === 'unavailable') this.unavailable.emit();
        if (result.stage === 'busy')
            this.poll = setTimeout(
                () => void this.send({ action: 'status' }),
                1000
            );
        if (result.stage === 'connected') this.connected.emit(result.status);
    }

    private isCurrentRevision(revision: number): boolean {
        return revision === this.revision && !this.destroyRef.destroyed;
    }

    async send(command: CloudflareSetupCommand): Promise<void> {
        if (this.poll) clearTimeout(this.poll);
        this.poll = undefined;
        const invoke = window.electron?.hostedCloudflareSetupControl;
        if (!invoke) {
            this.state.set({ stage: 'unavailable' });
            return;
        }
        const old = this.state();
        if (command.action === 'connect') this.attemptedOrigin = command.origin;
        else if (command.action !== 'status') {
            this.attemptedOrigin = undefined;
            this.tlsFiles.set({});
        }
        if (command.action === 'begin' || command.action === 'cancel')
            this.previous = [];
        if (command.action === 'account' || command.action === 'tunnel')
            this.previous.push(old);
        const revision = ++this.revision;
        if (command.action !== 'status') this.state.set({ stage: 'busy' });
        try {
            const result = await invoke(command);
            if (!this.isCurrentRevision(revision)) return;
            this.applySetupResult(result);
        } catch {
            if (!this.isCurrentRevision(revision)) return;
            if (command.action !== 'status') {
                try {
                    const recovered = await invoke({ action: 'status' });
                    if (!this.isCurrentRevision(revision)) return;
                    if (
                        recovered.stage !== 'idle' &&
                        recovered.stage !== 'unavailable'
                    ) {
                        this.applySetupResult(recovered);
                        return;
                    }
                } catch {
                    /* Report a bounded error without exposing bridge details. */
                }
            }
            if (this.isCurrentRevision(revision))
                this.state.set({ stage: 'error', issue: 'interrupted' });
        }
    }
    canGoBack(): boolean {
        return this.previous.length > 0 && this.state().stage !== 'busy';
    }
    back(): void {
        const last = this.previous.pop();
        if (last) this.state.set(last);
    }
    cancel(): void {
        void this.send({ action: 'cancel' });
    }
}
