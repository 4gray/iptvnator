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
            'Windows could not remove'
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
});
