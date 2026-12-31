import { vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { CloudflareBrowserSetupComponent } from './cloudflare-browser-setup.component';
import type {
    CloudflareSetupCommand,
    CloudflareSetupResult,
} from '@iptvnator/shared/interfaces';

function setupTranslations(): TranslateService {
    TestBed.configureTestingModule({
        imports: [CloudflareBrowserSetupComponent, TranslateModule.forRoot()],
    });
    const translate = TestBed.inject(TranslateService);
    for (const language of ['en', 'fr']) {
        translate.setTranslation(
            language,
            JSON.parse(
                readFileSync(
                    resolve(
                        process.cwd(),
                        `apps/web/src/assets/i18n/${language}.json`
                    ),
                    'utf8'
                )
            )
        );
    }
    translate.use('en');
    return translate;
}

describe('Cloudflare browser setup UI', () => {
    const original = window.electron;
    afterEach(() => {
        window.electron = original;
    });
    it('defaults to sign in, selects account and tunnel, then starts reviewed hostname without a token field', async () => {
        const invoke = vi.fn(async (command: CloudflareSetupCommand) => {
            if (command.action === 'status') return { stage: 'idle' };
            if (command.action === 'begin')
                return {
                    stage: 'accounts',
                    choices: [{ id: 'a', name: 'Account' }],
                };
            if (command.action === 'account')
                return {
                    stage: 'tunnels',
                    choices: [{ id: 't', name: 'Existing tunnel' }],
                };
            if (command.action === 'tunnel')
                return {
                    stage: 'routes',
                    routes: [
                        {
                            origin: 'https://library.example.test',
                            team: 'team',
                            audience: 'a'.repeat(64),
                        },
                    ],
                };
            if (command.action === 'connect')
                return { stage: 'connected', status: { state: 'running' } };
            return { stage: 'cancelled' };
        });
        window.electron = {
            hostedCloudflareSetupControl: invoke,
        } as unknown as typeof window.electron;
        setupTranslations();
        const fixture = TestBed.createComponent(
                CloudflareBrowserSetupComponent
            ),
            root = fixture.nativeElement as HTMLElement;
        await fixture.whenStable();
        fixture.detectChanges();
        expect(root.querySelector('input[type=password]')).toBeNull();
        root.querySelector<HTMLButtonElement>(
            '[data-test-id="cloudflare-browser-signin"]'
        )?.click();
        await fixture.whenStable();
        fixture.detectChanges();
        expect(root.textContent).toContain('Account');
        root.querySelector<HTMLButtonElement>('button')?.click();
        await fixture.whenStable();
        fixture.detectChanges();
        expect(root.textContent).toContain('Existing tunnel');
        root.querySelector<HTMLButtonElement>('button')?.click();
        await fixture.whenStable();
        fixture.detectChanges();
        expect(root.textContent).toContain('https://library.example.test');
        const connected = vi.fn();
        fixture.componentInstance.connected.subscribe(connected);
        root.querySelector<HTMLButtonElement>('button')?.click();
        await fixture.whenStable();
        fixture.detectChanges();
        expect(connected).toHaveBeenCalledWith({ state: 'running' });
        expect(invoke).toHaveBeenCalledWith({
            action: 'connect',
            origin: 'https://library.example.test',
        });
        fixture.destroy();
    });
    it('keeps a verified selection on a recoverable token failure and retries without sign-in', async () => {
        const origin = 'https://library.example.test';
        const routes = [{ origin, team: 'team', audience: 'a'.repeat(64) }];
        let attempts = 0;
        const invoke = vi.fn(async (command: CloudflareSetupCommand) => {
            if (command.action === 'status') return { stage: 'idle' };
            if (command.action === 'begin')
                return {
                    stage: 'accounts',
                    choices: [{ id: 'a', name: 'Account' }],
                };
            if (command.action === 'account')
                return {
                    stage: 'tunnels',
                    choices: [{ id: 't', name: 'Tunnel' }],
                };
            if (command.action === 'tunnel') return { stage: 'routes', routes };
            if (command.action === 'connect')
                return ++attempts === 1
                    ? { stage: 'routes', routes, issue: 'token-permission' }
                    : { stage: 'connected', status: { state: 'running' } };
            return { stage: 'cancelled' };
        });
        window.electron = {
            hostedCloudflareSetupControl: invoke,
        } as unknown as typeof window.electron;
        setupTranslations();
        const fixture = TestBed.createComponent(
            CloudflareBrowserSetupComponent
        );
        const c = fixture.componentInstance;
        await fixture.whenStable();
        await c.send({ action: 'begin' });
        await c.send({ action: 'account', id: 'a' });
        await c.send({ action: 'tunnel', id: 't' });
        await c.send({ action: 'connect', origin });
        fixture.detectChanges();
        expect(fixture.nativeElement.textContent).toContain('4/4');
        expect(fixture.nativeElement.textContent).toContain(
            'Cloudflare denied the connector credential request'
        );
        expect(c.state()).toMatchObject({ stage: 'routes', routes });
        await c.send({ action: 'connect', origin });
        expect(c.state()).toMatchObject({ stage: 'connected' });
        expect(
            invoke.mock.calls.filter(([command]) => command.action === 'begin')
        ).toHaveLength(1);
        fixture.destroy();
    });
    it('detaches a destroyed settings view without cancelling final Start and resumes redacted failure on remount', async () => {
        let result: CloudflareSetupResult = { stage: 'idle' };
        let finish!: (r: CloudflareSetupResult) => void;
        const invoke = vi.fn(async (command: CloudflareSetupCommand) => {
            if (command.action === 'status') return result;
            if (command.action === 'connect') {
                result = {
                    stage: 'busy',
                    diagnostic: {
                        phase: 'credential-request',
                        outcome: 'pending',
                        at: 1,
                    },
                };
                return new Promise<CloudflareSetupResult>((r) => {
                    finish = r;
                });
            }
            return { stage: 'cancelled' };
        });
        window.electron = {
            hostedCloudflareSetupControl: invoke,
        } as unknown as typeof window.electron;
        setupTranslations();
        const first = TestBed.createComponent(CloudflareBrowserSetupComponent);
        await first.whenStable();
        const pending = first.componentInstance.send({
            action: 'connect',
            origin: 'https://library.example.test',
        });
        first.destroy();
        const second = TestBed.createComponent(CloudflareBrowserSetupComponent);
        await second.whenStable();
        second.detectChanges();
        expect(second.componentInstance.state()).toMatchObject({
            stage: 'busy',
        });
        result = {
            stage: 'error',
            issue: 'session-local-files',
            diagnostic: {
                phase: 'session-cleanup',
                outcome: 'error',
                issue: 'session-local-files',
                at: 2,
            },
        };
        finish(result);
        await pending;
        await second.componentInstance.send({ action: 'status' });
        second.detectChanges();
        expect(second.nativeElement.textContent).toContain(
            'IPTVnator could not remove'
        );
        expect(second.nativeElement.textContent).toContain(
            'Closing temporary authorization'
        );
        expect(
            invoke.mock.calls.some(([command]) => command.action === 'cancel')
        ).toBe(false);
        second.destroy();
    });
    it('keeps certificate and key inputs in shared fields and forwards typed paths', async () => {
        const origin = 'https://library.example.test';
        const invoke = vi.fn(async (command: CloudflareSetupCommand) => {
            if (command.action === 'status') {
                return {
                    stage: 'routes',
                    tlsError: true,
                    routes: [
                        {
                            origin,
                            team: 'team',
                            audience: 'a'.repeat(64),
                            tlsHostname: 'origin.example.test',
                        },
                    ],
                };
            }
            return { stage: 'connected', status: { state: 'running' } };
        });
        window.electron = {
            hostedCloudflareSetupControl: invoke,
        } as unknown as typeof window.electron;
        setupTranslations();
        const fixture = TestBed.createComponent(
            CloudflareBrowserSetupComponent
        );
        await fixture.whenStable();
        fixture.detectChanges();
        const host = fixture.nativeElement as HTMLElement;
        const inputs =
            host.querySelectorAll<HTMLInputElement>('app-field input');
        expect(inputs).toHaveLength(2);
        for (const [index, value] of [
            '/test/cert.pem',
            '/test/key.pem',
        ].entries()) {
            inputs[index].value = value;
            inputs[index].dispatchEvent(new Event('input'));
        }
        fixture.detectChanges();
        const start = Array.from(host.querySelectorAll('button')).find(
            (button) => button.textContent?.includes('Start selected tunnel')
        );
        expect(start).toBeDefined();
        start!.click();
        await fixture.whenStable();
        expect(invoke).toHaveBeenCalledWith({
            action: 'connect',
            origin,
            certificatePath: '/test/cert.pem',
            keyPath: '/test/key.pem',
        });
        fixture.destroy();
    });
    it('keeps TLS errors and files on the selected route in a mixed tunnel', async () => {
        const first = {
            origin: 'https://first.example.test',
            team: 'team',
            audience: 'a'.repeat(64),
            tlsHostname: 'one.example.test',
        };
        const second = {
            ...first,
            origin: 'https://second.example.test',
            tlsHostname: 'two.example.test',
        };
        const routes = [
            first,
            second,
            {
                ...first,
                origin: 'https://third.example.test',
                tlsHostname: undefined,
            },
        ];
        const invoke = vi.fn(async (command: CloudflareSetupCommand) => ({
            stage: 'routes',
            routes,
            tlsError: command.action === 'connect',
        }));
        window.electron = {
            hostedCloudflareSetupControl: invoke,
        } as unknown as typeof window.electron;
        setupTranslations();
        const fixture = TestBed.createComponent(
            CloudflareBrowserSetupComponent
        );
        const host = fixture.nativeElement as HTMLElement;
        await fixture.whenStable();
        fixture.detectChanges();
        const start = async (index: number) => {
            host.querySelectorAll<HTMLButtonElement>('section > div > button')[
                index
            ].click();
            await fixture.whenStable();
            fixture.detectChanges();
        };
        await start(0);
        expect(host.querySelectorAll('[role="alert"]')).toHaveLength(1);
        expect(host.textContent).toContain(first.tlsHostname);
        expect(host.textContent).not.toContain(second.tlsHostname);
        const inputs = host.querySelectorAll('input');
        expect(inputs).toHaveLength(2);
        inputs[0].value = '/test/first-cert.pem';
        inputs[1].value = '/test/first-key.pem';
        for (const input of Array.from(inputs))
            input.dispatchEvent(new Event('input'));
        fixture.detectChanges();
        await start(1);
        expect(invoke).toHaveBeenLastCalledWith({
            action: 'connect',
            origin: second.origin,
        });
        expect(host.textContent).toContain(second.tlsHostname);
        expect(host.textContent).not.toContain(first.tlsHostname);
        expect(
            Array.from(host.querySelectorAll('input'), (input) => input.value)
        ).toEqual(['', '']);
        await start(0);
        expect(invoke).toHaveBeenLastCalledWith({
            action: 'connect',
            origin: first.origin,
            certificatePath: '/test/first-cert.pem',
            keyPath: '/test/first-key.pem',
        });
        fixture.destroy();
    });

    it.each(['account', 'tunnel'] as const)(
        'clears TLS paths when changing the %s even for the same hostname',
        async (action) => {
            const origin = 'https://library.example.test';
            const invoke = vi.fn(async (command: CloudflareSetupCommand) => {
                if (command.action === 'status')
                    return {
                        stage: action === 'account' ? 'accounts' : 'tunnels',
                        choices: [
                            { id: 'a', name: 'First' },
                            { id: 'b', name: 'Second' },
                        ],
                    };
                return {
                    stage: 'routes',
                    tlsError: command.action === 'connect',
                    routes: [
                        {
                            origin,
                            team: 'team',
                            audience: 'a'.repeat(64),
                            tlsHostname: 'origin.example.test',
                        },
                    ],
                };
            });
            window.electron = {
                hostedCloudflareSetupControl: invoke,
            } as unknown as typeof window.electron;
            setupTranslations();
            const fixture = TestBed.createComponent(
                CloudflareBrowserSetupComponent
            );
            const host = fixture.nativeElement as HTMLElement;
            const wizard = fixture.componentInstance;
            await fixture.whenStable();
            await wizard.send({ action, id: 'a' });
            await wizard.send({ action: 'connect', origin });
            fixture.detectChanges();
            const input = host.querySelector('input')!;
            input.value = '/test/previous-cert.pem';
            input.dispatchEvent(new Event('input'));
            wizard.back();
            await wizard.send({ action, id: 'b' });
            fixture.detectChanges();
            const start = host.querySelector<HTMLButtonElement>(
                'section > div > button'
            );
            start!.click();
            await fixture.whenStable();
            expect(invoke).toHaveBeenLastCalledWith({
                action: 'connect',
                origin,
            });
            fixture.destroy();
        }
    );

    it('offers sign-in recovery when a changed route has no earlier choice', async () => {
        const invoke = vi.fn(async (command: CloudflareSetupCommand) =>
            command.action === 'status'
                ? { stage: 'routes', issue: 'route-changed', routes: [] }
                : { stage: 'cancelled' }
        );
        window.electron = {
            hostedCloudflareSetupControl: invoke,
        } as unknown as typeof window.electron;
        setupTranslations();
        const fixture = TestBed.createComponent(
            CloudflareBrowserSetupComponent
        );
        const host = fixture.nativeElement as HTMLElement;
        await fixture.whenStable();
        fixture.detectChanges();
        expect(host.querySelectorAll('[role="alert"]')).toHaveLength(1);
        const back = host.querySelector('button')!;
        expect(back.textContent).toContain('Back to browser sign-in');
        back.click();
        await fixture.whenStable();
        fixture.detectChanges();
        expect(invoke).toHaveBeenLastCalledWith({ action: 'cancel' });
        expect(
            host.querySelector('[data-test-id="cloudflare-browser-signin"]')
        ).not.toBeNull();
        fixture.destroy();
    });

    it('renders diagnostic recovery, steps and TLS instructions in French with exact placeholders', async () => {
        const invoke = vi.fn(async () => ({
            stage: 'error',
            issue: 'token-permission',
            diagnostic: {
                phase: 'credential-request',
                outcome: 'error',
                at: 1,
            },
        }));
        window.electron = {
            hostedCloudflareSetupControl: invoke,
        } as unknown as typeof window.electron;
        const translate = setupTranslations();
        translate.use('fr');
        const fixture = TestBed.createComponent(
            CloudflareBrowserSetupComponent
        );
        await fixture.whenStable();
        fixture.detectChanges();
        const host = fixture.nativeElement as HTMLElement;
        expect(host.textContent).toContain('Cloudflare a refusé');
        expect(host.textContent).toContain(
            'Dernière étape : Demande d’identifiant du tunnel'
        );
        expect(host.textContent).not.toContain(
            'Cloudflare denied the connector credential request'
        );
        fixture.componentInstance.state.set({
            stage: 'routes',
            tlsError: true,
            routes: [
                {
                    origin: 'https://library.example.test',
                    tlsHostname: 'origin.example.test',
                    team: 'team',
                    audience: 'a'.repeat(64),
                },
            ],
        });
        fixture.detectChanges();
        expect(host.textContent).toContain('4/4');
        expect(host.textContent).toContain(
            'Origine HTTPS existante : origin.example.test.'
        );
        expect(host.textContent).not.toContain('{{hostname}}');
        translate.use('en');
        fixture.detectChanges();
        expect(host.textContent).toContain(
            'Existing HTTPS origin: origin.example.test.'
        );
        fixture.destroy();
    });

    it('polls a busy backend until a result is available and stops polling on destruction', async () => {
        vi.useFakeTimers();
        try {
            const invoke = vi.fn(async () => ({ stage: 'busy' }));
            window.electron = {
                hostedCloudflareSetupControl: invoke,
            } as unknown as typeof window.electron;
            setupTranslations();
            const fixture = TestBed.createComponent(
                CloudflareBrowserSetupComponent
            );
            await vi.advanceTimersByTimeAsync(0);
            expect(invoke).toHaveBeenCalledTimes(1);
            await vi.advanceTimersByTimeAsync(1000);
            expect(invoke).toHaveBeenCalledTimes(2);
            fixture.destroy();
            await vi.advanceTimersByTimeAsync(3000);
            expect(invoke).toHaveBeenCalledTimes(2);
            expect(invoke.mock.calls).toEqual([
                [{ action: 'status' }],
                [{ action: 'status' }],
            ]);
        } finally {
            vi.useRealTimers();
        }
    });

    it('recovers a rejected start from the backend status without showing bridge exception text', async () => {
        const result = {
            stage: 'routes',
            routes: [
                {
                    origin: 'https://library.example.test',
                    team: 'team',
                    audience: 'a'.repeat(64),
                },
            ],
            issue: 'route-changed',
        } satisfies CloudflareSetupResult;
        const invoke = vi
            .fn()
            .mockResolvedValueOnce({ stage: 'idle' })
            .mockRejectedValueOnce(new Error('synthetic internal exception'))
            .mockResolvedValueOnce(result);
        window.electron = {
            hostedCloudflareSetupControl: invoke,
        } as unknown as typeof window.electron;
        const translate = setupTranslations();
        translate.use('fr');
        const fixture = TestBed.createComponent(
            CloudflareBrowserSetupComponent
        );
        await fixture.whenStable();
        await fixture.componentInstance.send({ action: 'begin' });
        fixture.detectChanges();
        expect(fixture.componentInstance.state()).toEqual(result);
        expect(invoke.mock.calls).toEqual([
            [{ action: 'status' }],
            [{ action: 'begin' }],
            [{ action: 'status' }],
        ]);
        expect(fixture.nativeElement.textContent).toContain(
            translate.instant('HOSTED_SERVER.BROWSER_ISSUE_ROUTE_CHANGED')
        );
        expect(fixture.nativeElement.textContent).not.toContain(
            'synthetic internal exception'
        );
        fixture.destroy();
    });

    it.each(['idle', 'unavailable', 'rejected'] as const)(
        'reports a bounded interrupted error when recovery status is %s',
        async (recovery) => {
            const invoke = vi
                .fn()
                .mockResolvedValueOnce({ stage: 'idle' })
                .mockRejectedValueOnce(new Error('synthetic bridge failure'));
            if (recovery === 'rejected') {
                invoke.mockRejectedValueOnce(
                    new Error('synthetic status failure')
                );
            } else {
                invoke.mockResolvedValueOnce({ stage: recovery });
            }
            window.electron = {
                hostedCloudflareSetupControl: invoke,
            } as unknown as typeof window.electron;
            const translate = setupTranslations();
            const fixture = TestBed.createComponent(
                CloudflareBrowserSetupComponent
            );
            await fixture.whenStable();
            await fixture.componentInstance.send({
                action: 'connect',
                origin: 'https://library.example.test',
            });
            fixture.detectChanges();
            expect(fixture.componentInstance.state()).toEqual({
                stage: 'error',
                issue: 'interrupted',
            });
            expect(fixture.nativeElement.textContent).toContain(
                translate.instant('HOSTED_SERVER.BROWSER_ISSUE_INTERRUPTED')
            );
            expect(fixture.nativeElement.textContent).not.toContain(
                'synthetic'
            );
            fixture.destroy();
        }
    );

    it('ignores rejected superseded requests and a recovery response that arrives after cancel', async () => {
        let rejectFirst!: (error: Error) => void;
        let recover!: (result: CloudflareSetupResult) => void;
        const invoke = vi
            .fn()
            .mockResolvedValueOnce({ stage: 'idle' })
            .mockImplementationOnce(
                () =>
                    new Promise((_resolve, reject) => {
                        rejectFirst = reject;
                    })
            )
            .mockResolvedValueOnce({ stage: 'cancelled' })
            .mockRejectedValueOnce(new Error('synthetic failure'))
            .mockImplementationOnce(
                () =>
                    new Promise<CloudflareSetupResult>((resolve) => {
                        recover = resolve;
                    })
            )
            .mockResolvedValueOnce({ stage: 'cancelled' });
        window.electron = {
            hostedCloudflareSetupControl: invoke,
        } as unknown as typeof window.electron;
        setupTranslations();
        const fixture = TestBed.createComponent(
            CloudflareBrowserSetupComponent
        );
        await fixture.whenStable();
        const component = fixture.componentInstance;
        const pending = component.send({ action: 'begin' });
        await component.send({ action: 'cancel' });
        rejectFirst(new Error('superseded'));
        await pending;
        expect(invoke).toHaveBeenCalledTimes(3);
        expect(component.state()).toEqual({ stage: 'cancelled' });

        const recoveredPending = component.send({ action: 'begin' });
        await Promise.resolve();
        expect(invoke).toHaveBeenLastCalledWith({ action: 'status' });
        await component.send({ action: 'cancel' });
        recover({
            stage: 'accounts',
            choices: [{ id: 'stale', name: 'Stale' }],
        });
        await recoveredPending;
        expect(component.state()).toEqual({ stage: 'cancelled' });
        fixture.destroy();
    });

    it('returns to a previous selection without invoking IPC and clears history on cancel', async () => {
        const accounts = {
            stage: 'accounts',
            choices: [{ id: 'a', name: 'Account' }],
        };
        const tunnels = { stage: 'tunnels', choices: [] };
        const invoke = vi
            .fn()
            .mockResolvedValueOnce(accounts)
            .mockResolvedValueOnce(tunnels)
            .mockResolvedValueOnce({ stage: 'cancelled' });
        window.electron = {
            hostedCloudflareSetupControl: invoke,
        } as unknown as typeof window.electron;
        const translate = setupTranslations();
        const fixture = TestBed.createComponent(
            CloudflareBrowserSetupComponent
        );
        const component = fixture.componentInstance;
        await fixture.whenStable();
        await component.send({ action: 'account', id: 'a' });
        fixture.detectChanges();
        expect(fixture.nativeElement.textContent).toContain(
            translate.instant('HOSTED_SERVER.BROWSER_NO_TUNNELS')
        );
        expect(component.canGoBack()).toBe(true);
        component.back();
        expect(component.state()).toEqual(accounts);
        expect(component.canGoBack()).toBe(false);
        expect(invoke).toHaveBeenCalledTimes(2);
        component.cancel();
        await fixture.whenStable();
        expect(component.state()).toEqual({ stage: 'cancelled' });
        expect(invoke).toHaveBeenLastCalledWith({ action: 'cancel' });
        fixture.destroy();
    });

    it('reports unavailable bridge without offering sign-in', async () => {
        window.electron = {} as typeof window.electron;
        const translate = setupTranslations();
        const fixture = TestBed.createComponent(
            CloudflareBrowserSetupComponent
        );
        await fixture.whenStable();
        fixture.detectChanges();
        expect(fixture.componentInstance.state()).toEqual({
            stage: 'unavailable',
        });
        expect(fixture.nativeElement.textContent).toContain(
            translate.instant('HOSTED_SERVER.BROWSER_UNAVAILABLE')
        );
        expect(
            fixture.nativeElement.querySelector(
                '[data-test-id="cloudflare-browser-signin"]'
            )
        ).toBeNull();
        fixture.destroy();
    });
});
