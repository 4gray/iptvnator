import {
    ChangeDetectionStrategy,
    Component,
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
    CloudflareSetupIssue,
    CloudflareSetupPhase,
    CloudflareSetupResult,
    HostedServerStatus,
} from '@iptvnator/shared/interfaces';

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
            <p class="wizard-step" aria-live="polite">{{ stepLabel() }}</p>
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
                            ? issueText(current.issue)
                            : ('HOSTED_SERVER.BROWSER_SETUP_ERROR' | translate)
                    }}
                </p>
                @if (current.diagnostic) {
                    <p>
                        Last stage: {{ phaseLabel(current.diagnostic.phase) }}
                    </p>
                }
            }
            @if (current.stage === 'busy') {
                <p role="status">
                    {{ 'HOSTED_SERVER.BROWSER_WAITING' | translate }}
                </p>
                @if (current.diagnostic) {
                    <p>{{ phaseLabel(current.diagnostic.phase) }}</p>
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
                            current.stage === 'accounts'
                                ? 'Cloudflare returned no accessible accounts.'
                                : 'Cloudflare returned no eligible remotely managed tunnels for this account.'
                        }}
                    </p>
                }
            }
            @if (current.stage === 'routes') {
                <p>{{ 'HOSTED_SERVER.BROWSER_ROUTE' | translate }}</p>
                @if (current.issue) {
                    <p role="alert">{{ issueText(current.issue) }}</p>
                }
                @for (route of current.routes; track route.origin) {
                    <div>
                        <strong>{{ route.origin }}</strong> ({{ route.team }})
                        @if (route.tlsHostname && current.tlsError) {
                            <p>
                                Existing HTTPS origin: {{ route.tlsHostname }}.
                                Choose your existing certificate and private
                                key.
                            </p>
                            <app-field
                                [label]="
                                    'HOSTED_SERVER.CERTIFICATE_PATH' | translate
                                "
                            >
                                <input
                                    appFieldControl
                                    [value]="certificatePath()"
                                    (input)="
                                        certificatePath.set(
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
                                    [value]="keyPath()"
                                    (input)="
                                        keyPath.set($any($event.target).value)
                                    "
                                />
                            </app-field>
                        }
                        @if (current.tlsError) {
                            <p role="alert">
                                Certificate and key must match the verified
                                HTTPS origin hostname and be valid.
                            </p>
                        }
                        <button
                            mat-flat-button
                            type="button"
                            (click)="
                                send({
                                    action: 'connect',
                                    origin: route.origin,
                                    ...(route.tlsHostname
                                        ? {
                                              certificatePath:
                                                  certificatePath(),
                                              keyPath: keyPath(),
                                          }
                                        : {}),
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
                    <p role="alert">
                        No existing tunnel route satisfies the local origin and
                        Access protection requirements.
                    </p>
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
                        Back / change selection
                    </button>
                }
                <button mat-button type="button" (click)="cancel()">
                    {{ 'CANCEL' | translate }}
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
    readonly certificatePath = signal('');
    readonly keyPath = signal('');
    stepLabel(): string {
        const stage = this.state().stage;
        if (stage === 'accounts') return 'Step 2 of 4 · Choose account';
        if (stage === 'tunnels') return 'Step 3 of 4 · Choose tunnel';
        if (stage === 'routes') return 'Step 4 of 4 · Review and start';
        return stage === 'busy'
            ? 'Loading Cloudflare setup…'
            : 'Step 1 of 4 · Sign in';
    }
    issueText(issue: CloudflareSetupIssue): string {
        return {
            interrupted:
                'The previous setup was interrupted. Its last completed stage is shown; sign in again to continue safely.',
            'route-check':
                'Could not recheck the selected route. Retry Start; no connector was changed.',
            'route-changed':
                'The protected route changed. Go back and select the tunnel again.',
            'token-permission':
                'Cloudflare denied the connector credential request. Check tunnel permissions, or cancel and sign in again.',
            'token-timeout':
                'Cloudflare did not return the connector credential in time. Retry Start.',
            'token-command':
                'The Cloudflare connector credential request failed. Retry Start.',
            'token-response':
                'Cloudflare returned an unexpected connector credential response. No credential was saved.',
            'session-cleanup':
                'The temporary Cloudflare authorization could not be closed safely. Hosting was not started. Sign in again to retry.',
            'session-profile-delete':
                'Cloudflare could not close the temporary authorization profile. Local temporary files were removed, and hosting was not started. Sign in again to retry.',
            'session-local-files':
                'Windows could not remove the temporary sign-in files. Hosting was not started. Close the Cloudflare authorization browser tab, then try again.',
            'host-start':
                'The local server could not start after Cloudflare authorization. Check local hosting settings.',
            'host-tls':
                'The local server could not start HTTPS. Check the origin certificate and key.',
            'host-port':
                'The local server port is unavailable. Stop the conflicting listener and retry.',
            'host-connector':
                'The local Cloudflare connector did not start. Check bundled connector availability and secure storage.',
        }[issue];
    }
    phaseLabel(phase: CloudflareSetupPhase): string {
        return {
            authorization: 'Waiting for browser authorization',
            accounts: 'Loading accounts',
            tunnels: 'Loading tunnels',
            'route-discovery': 'Verifying existing protected route',
            'route-recheck': 'Rechecking protected route',
            'tls-check': 'Validating local origin certificate',
            'credential-request': 'Requesting tunnel credential',
            'session-cleanup': 'Closing temporary authorization',
            'local-start': 'Starting local server and connector',
        }[phase];
    }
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
