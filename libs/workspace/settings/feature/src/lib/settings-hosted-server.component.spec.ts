import { Clipboard } from '@angular/cdk/clipboard';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import type {
    HostedCloudflareStatus,
    HostedServerMode,
    HostedServerStatus,
} from '@iptvnator/shared/interfaces';
import { TranslateModule } from '@ngx-translate/core';
import { DialogService } from '@iptvnator/ui/components';
import { SettingsHostedServerComponent } from './settings-hosted-server.component';

const address = '192.168.40.5';
const origin = 'https://library.example.test';
const lanUrl = 'http://192.168.40.5:4334';
const tls = {
    certificatePath: '/fixtures/cert.pem',
    keyPath: '/fixtures/key.pem',
};
const tunnel = {
    mode: 'cloudflare',
    origin,
    ...tls,
    team: 'example-team',
    audience: 'a'.repeat(64),
    managed: true,
} satisfies HostedServerMode;

describe('hosted server settings', () => {
    const originalElectron = window.electron;
    const control = vi.fn();
    const connector = vi.fn();
    const copy = vi.fn();
    const confirm = vi.fn();
    const devices = vi.fn();
    const getPathForFile = vi.fn();
    let fixture: ComponentFixture<SettingsHostedServerComponent>;
    let component: SettingsHostedServerComponent;
    let root: HTMLElement;

    function setStatus(status: HostedServerStatus): void {
        control.mockResolvedValue(status);
        component.status.set(status);
        fixture.detectChanges();
    }

    beforeEach(async () => {
        vi.resetAllMocks();
        vi.useFakeTimers();
        window.electron = {
            hostedServerControl: control,
            hostedCloudflareControl: connector,
            hostedDeviceControl: devices,
            getPathForFile,
        } as unknown as typeof window.electron;
        control.mockResolvedValue({
            state: 'stopped',
            availableAddresses: [address],
        });
        connector.mockResolvedValue({
            state: 'stopped',
            savedToken: false,
            secureStorage: true,
        } satisfies HostedCloudflareStatus);
        devices.mockResolvedValue({ passwordConfigured: false });
        TestBed.configureTestingModule({
            imports: [SettingsHostedServerComponent, TranslateModule.forRoot()],
            providers: [
                { provide: Clipboard, useValue: { copy } },
                {
                    provide: DialogService,
                    useValue: { openConfirmDialog: confirm },
                },
            ],
        });
        fixture = TestBed.createComponent(SettingsHostedServerComponent);
        component = fixture.componentInstance;
        root = fixture.nativeElement;
        await vi.advanceTimersByTimeAsync(0);
        fixture.detectChanges();
    });

    afterEach(() => {
        fixture.destroy();
        window.electron = originalElectron;
        vi.useRealTimers();
    });

    it('only offers a retry after an interrupted reset, including after reopening settings', async () => {
        setStatus({ state: 'error', error: 'reset' });
        expect(root.querySelector('[role=alert]')?.textContent).toContain(
            'HOSTED_SERVER.SETUP_RESET_FAILED'
        );
        expect(
            root.querySelector('[data-test-id="hosted-access-method"]')
        ).toBeNull();
        expect(
            root.querySelector('[data-test-id="hosted-server-start"]')
        ).toBeNull();
        const retry = root.querySelector<HTMLButtonElement>(
            '[data-test-id="hosted-server-reset-setup"]'
        )!;
        expect(retry.disabled).toBe(false);
        retry.click();
        control.mockResolvedValue({ state: 'stopped' });
        confirm.mock.lastCall![0].onConfirm();
        await vi.advanceTimersByTimeAsync(0);
        fixture.detectChanges();
        expect(control).toHaveBeenCalledWith('reset-setup');
        expect(root.querySelector('[role=alert]')).toBeNull();
        expect(
            root.querySelector('[data-test-id="hosted-server-start"]')
        ).not.toBeNull();
    });

    it('requires confirmation before clearing setup and remembers no old connection drafts', async () => {
        setStatus({
            state: 'stopped',
            configuration: tunnel,
            savedConfigurations: { cloudflare: tunnel },
        });
        component.selectMode('cloudflare');
        component.connector.set({
            state: 'running',
            savedToken: true,
            secureStorage: true,
            ready: true,
        });
        component.token.set('synthetic-draft');
        component.selectMode('https');
        component.origin.set('https://old-draft.example.test');
        const button = root.querySelector<HTMLButtonElement>(
            '[data-test-id="hosted-server-reset-setup"]'
        )!;
        button.click();
        expect(control).not.toHaveBeenCalledWith('reset-setup');
        expect(confirm.mock.lastCall?.[0]).toMatchObject({
            tone: 'destructive',
            message: 'HOSTED_SERVER.RESET_SETUP_CONFIRM',
        });
        control.mockResolvedValue({
            state: 'stopped',
            availableAddresses: [address],
        });
        connector.mockImplementation(() => new Promise(() => undefined));
        confirm.mock.lastCall![0].onConfirm();
        await vi.advanceTimersByTimeAsync(0);
        expect(control).toHaveBeenCalledWith('reset-setup');
        expect(component.connector()).toMatchObject({
            state: 'stopped',
            savedToken: false,
            ready: false,
        });
        expect(component.mode()).toBe('lan');
        component.selectMode('cloudflare');
        expect(component.token()).toBe('');
        expect(component.origin()).toBe('');
        component.selectMode('https');
        expect(component.origin()).toBe('');
    });

    it('starts Home network with required pairing and leaves the QR closed', async () => {
        expect(component.mode()).toBe('lan');
        const running = { state: 'running', mode: 'lan', endpoint: lanUrl };
        control.mockResolvedValue(running);
        await Promise.all([component.start(), component.start()]);
        expect(
            control.mock.calls.filter(
                ([command]) => typeof command === 'object'
            )
        ).toEqual([
            [
                {
                    start: true,
                    configuration: { mode: 'lan', address, access: 'paired' },
                },
            ],
        ]);
        fixture.detectChanges();
        expect(
            root.querySelector('[data-test-id="hosted-device-pair"]')
        ).not.toBeNull();
        expect(
            root.querySelector('[data-test-id="hosted-server-active-mode"]')
                ?.textContent
        ).toContain('HOSTED_SERVER.HOME_NETWORK');
        expect(root.querySelector('qrcode')).toBeNull();
    });

    it('keeps saved profiles and unsaved edits across mode changes and navigation', async () => {
        setStatus({
            state: 'stopped',
            configuration: { mode: 'lan', address, access: 'paired' },
            lanAddress: address,
            savedConfigurations: { cloudflare: tunnel },
        });
        component.selectMode('cloudflare');
        expect(component.origin()).toBe(origin);
        expect(component.team()).toBe(tunnel.team);
        component.selectMode('https');
        expect(component.origin()).toBe('');
        expect(component.address()).toBe('');
        component.address.set('192.168.40.10');
        component.origin.set('https://custom.example.test');
        component.certificate.set(tls.certificatePath);
        component.selectMode('cloudflare');
        expect(component.origin()).toBe(origin);
        expect(component.audience()).toBe(tunnel.audience);
        component.selectMode('https');
        expect(component.origin()).toBe('https://custom.example.test');
        expect(component.address()).toBe('192.168.40.10');
        expect(component.certificate()).toBe(tls.certificatePath);
        component.selectMode('lan');
        expect(component.address()).toBe(address);
        component.selectMode('https');
        fixture.destroy();
        fixture = TestBed.createComponent(SettingsHostedServerComponent);
        component = fixture.componentInstance;
        await vi.advanceTimersByTimeAsync(0);
        expect(component.mode()).toBe('https');
        expect(component.origin()).toBe('https://custom.example.test');
        component.selectMode('cloudflare');
        expect(component.team()).toBe(tunnel.team);
    });

    it('keeps the browser-selected tunnel for a manual restart despite an older poll', async () => {
        const previous: HostedServerStatus = {
            state: 'stopped',
            configuration: tunnel,
        };
        setStatus(previous);
        component.selectMode('cloudflare');
        component.token.set('synthetic-old-token');
        component.error.set('HOSTED_SERVER.MODE_INVALID');
        const selected = {
            ...tunnel,
            origin: 'https://second.example.test',
            team: 'second-team',
            audience: 'b'.repeat(64),
            certificatePath: '',
            keyPath: '',
        };
        let finishPoll!: (status: HostedServerStatus) => void;
        control.mockReturnValueOnce(
            new Promise<HostedServerStatus>((resolve) => {
                finishPoll = resolve;
            })
        );
        const visible = vi
            .spyOn(document, 'hidden', 'get')
            .mockReturnValue(false);
        document.dispatchEvent(new Event('visibilitychange'));
        visible.mockRestore();
        const connected: HostedServerStatus = {
            state: 'running',
            mode: 'cloudflare',
            endpoint: selected.origin,
            configuration: selected,
        };
        control.mockResolvedValue(connected);
        component.onBrowserSetup(connected);
        finishPoll(previous);
        await vi.advanceTimersByTimeAsync(0);
        expect(component.endpoint()).toBe(selected.origin);
        expect(component.errorLabel()).toBe('');

        connector.mockResolvedValue({
            state: 'stopped',
            secureStorage: true,
            savedToken: true,
        });
        control.mockResolvedValue({
            state: 'stopped',
            configuration: selected,
        });
        await component.stop();
        await vi.advanceTimersByTimeAsync(0);
        component.toggleCloudflareAdvanced();
        fixture.detectChanges();
        expect(component.origin()).toBe(selected.origin);
        expect(component.token()).toBe('');
        await component.start();
        expect(control).toHaveBeenCalledWith({
            start: true,
            configuration: selected,
        });
    });

    it('drops the old Cloudflare draft if browser setup finished while Settings was closed', async () => {
        component.selectMode('cloudflare');
        component.origin.set('https://previous.example.test');
        component.token.set('synthetic-old-token');
        fixture.destroy();
        control.mockResolvedValue({
            state: 'running',
            mode: 'cloudflare',
            endpoint: origin,
            configuration: tunnel,
        } satisfies HostedServerStatus);
        fixture = TestBed.createComponent(SettingsHostedServerComponent);
        component = fixture.componentInstance;
        await vi.advanceTimersByTimeAsync(0);
        expect(component.origin()).toBe(origin);
        expect(component.team()).toBe(tunnel.team);
        expect(component.token()).toBe('');
    });

    it('sets the certificate and key independently from the file pickers', () => {
        component.selectMode('https');
        fixture.detectChanges();
        const files =
            root.querySelectorAll<HTMLInputElement>('input[type="file"]');
        expect(files).toHaveLength(2);
        for (const [index, path] of [
            tls.certificatePath,
            tls.keyPath,
        ].entries()) {
            Object.defineProperty(files[index], 'files', {
                value: [new File([], 'selected.pem')],
                configurable: true,
            });
            getPathForFile.mockReturnValueOnce(path);
            files[index].dispatchEvent(new Event('change'));
        }
        expect(component.certificate()).toBe(tls.certificatePath);
        expect(component.key()).toBe(tls.keyPath);
        Object.defineProperty(files[1], 'files', { value: [] });
        files[1].dispatchEvent(new Event('change'));
        expect(component.key()).toBe(tls.keyPath);
    });

    it('shows example PEM paths in the empty certificate and key fields', () => {
        component.selectMode('https');
        fixture.detectChanges();
        const placeholder = (id: string) =>
            root
                .querySelector(`[data-test-id="${id}"]`)
                ?.getAttribute('placeholder');
        expect(placeholder('hosted-certificate-path')).toBe(
            '/etc/ssl/library.example/fullchain.pem'
        );
        expect(placeholder('hosted-key-path')).toBe(
            '/etc/ssl/library.example/privkey.pem'
        );
    });

    it('shows the network address label, since the row title names the mode', () => {
        const select = root.querySelector(
            '[data-test-id="hosted-network-address"]'
        )!;
        const label = select
            .closest('app-field')!
            .querySelector('.app-field__label')!;
        expect(select.getAttribute('aria-labelledby')).toContain(label.id);
        expect(label.textContent?.trim()).toBe('HOSTED_SERVER.NETWORK_ADDRESS');
        expect(label.classList).not.toContain('app-field__label--hidden');
    });

    it('selects a server mode from the cards', () => {
        const picker = root.querySelector(
            '[data-test-id="hosted-access-method"]'
        )!;
        const cards =
            picker.querySelectorAll<HTMLButtonElement>('[role="radio"]');
        expect(cards).toHaveLength(3);
        expect(cards[0].getAttribute('aria-checked')).toBe('true');
        cards[2].click();
        fixture.detectChanges();
        expect(component.mode()).toBe('cloudflare');
        expect(
            root.querySelector('[data-test-id="hosted-certificate-path"]')
        ).toBeNull();
        cards[1].click();
        fixture.detectChanges();
        expect(component.mode()).toBe('https');
        expect(
            root.querySelector('[data-test-id="hosted-certificate-path"]')
        ).not.toBeNull();
    });

    it('offers the saved Custom HTTPS profile when the previous mode was the retired proxy', async () => {
        fixture.destroy();
        TestBed.resetTestingModule();
        TestBed.configureTestingModule({
            imports: [SettingsHostedServerComponent, TranslateModule.forRoot()],
            providers: [
                { provide: Clipboard, useValue: { copy } },
                {
                    provide: DialogService,
                    useValue: { openConfirmDialog: confirm },
                },
            ],
        });
        control.mockResolvedValue({
            state: 'stopped',
            configuration: {
                mode: 'proxy',
                address: '',
                origin: 'https://retired.example.test',
                certificatePath: '',
                keyPath: '',
            },
            savedConfigurations: {
                https: { mode: 'https', address, origin, ...tls },
            },
        } satisfies HostedServerStatus);
        fixture = TestBed.createComponent(SettingsHostedServerComponent);
        component = fixture.componentInstance;
        await vi.advanceTimersByTimeAsync(0);
        expect(component.mode()).toBe('https');
        expect(component.origin()).toBe(origin);
        expect(component.address()).toBe(address);
        expect(component.certificate()).toBe(tls.certificatePath);
    });

    it('always requires pairing when serving on a LAN address', async () => {
        component.address.set(address);
        await component.start();
        expect(control).toHaveBeenCalledWith({
            start: true,
            configuration: { mode: 'lan', address, access: 'paired' },
        });
    });

    it('validates HTTPS settings and submits the complete configuration once', async () => {
        component.mode.set('https');
        component.origin.set('https://user:secret@library.example.test');
        expect(component.canSubmit()).toBe(false);
        component.certificate.set(tls.certificatePath);
        component.key.set(tls.keyPath);
        await component.start();
        expect(component.error()).toBe('HOSTED_SERVER.HTTPS_INVALID');
        expect(control).toHaveBeenCalledTimes(1);
        component.origin.set(origin + '/');
        await component.start();
        expect(control).toHaveBeenCalledWith({
            start: true,
            configuration: { mode: 'https', address, origin, ...tls },
        });
    });

    it.each([
        { state: 'unavailable', secureStorage: true },
        { state: 'stopped', secureStorage: false },
    ] as const)(
        'can disable a saved managed connector when its requirements are unavailable ($state)',
        async (capability) => {
            setStatus({
                state: 'stopped',
                savedConfigurations: { cloudflare: tunnel },
            });
            component.connector.set({ ...capability, savedToken: true });
            component.selectMode('cloudflare');
            component.advancedCloudflare.set(true);
            fixture.detectChanges();
            const checkbox =
                root.querySelector<HTMLInputElement>('mat-checkbox input');
            if (!checkbox)
                throw new Error('Missing external connector checkbox');
            expect(checkbox.checked).toBe(false);
            expect(checkbox.disabled).toBe(false);
            expect(component.canSubmit()).toBe(false);
            checkbox.click();
            fixture.detectChanges();
            expect(checkbox.checked).toBe(true);
            expect(checkbox.disabled).toBe(true);
            await component.start();
            expect(control).toHaveBeenCalledWith({
                start: true,
                configuration: { ...tunnel, managed: false },
            });
        }
    );

    it('passes managed tunnel settings with the token in the start action and clears the input', async () => {
        component.mode.set(tunnel.mode);
        component.origin.set(tunnel.origin);
        component.team.set(tunnel.team);
        component.audience.set(tunnel.audience);
        component.managed.set(true);
        expect(component.canSubmit()).toBe(false);
        component.token.set('synthetic-token-1234');
        expect(component.canSubmit()).toBe(true);
        await component.start();
        expect(control).toHaveBeenCalledWith({
            start: true,
            configuration: { ...tunnel, certificatePath: '', keyPath: '' },
            connectorToken: 'synthetic-token-1234',
        });
        expect(component.token()).toBe('');
        expect(
            connector.mock.calls.every(([command]) => command === 'status')
        ).toBe(true);
    });

    it.each([false, true])(
        'opens manual setup without a CLI and preserves saved managed settings (%s)',
        async (saved) => {
            if (saved)
                setStatus({
                    state: 'stopped',
                    savedConfigurations: { cloudflare: tunnel },
                });
            component.connector.set({
                state: 'unavailable',
                savedToken: saved,
                secureStorage: true,
            });
            window.electron = {
                ...window.electron,
                hostedCloudflareSetupControl: async () => ({
                    stage: 'unavailable' as const,
                }),
            };
            component.selectMode('cloudflare');
            fixture.detectChanges();
            await vi.advanceTimersByTimeAsync(0);
            fixture.detectChanges();
            expect(
                root.querySelector(
                    '[data-test-id="cloudflare-advanced-toggle"]'
                )
            ).toBeNull();
            expect(
                root.querySelector('[data-test-id="hosted-https-origin"]')
            ).not.toBeNull();
            expect(component.managed()).toBe(saved);
            expect(component.origin()).toBe(saved ? tunnel.origin : '');
        }
    );

    it('guides first-time setup through protected Access and one scoped token, without changing existing settings', async () => {
        component.selectMode('cloudflare');
        fixture.detectChanges();
        expect(
            root.querySelector('[data-test-id="cloudflare-browser-setup"]')
        ).not.toBeNull();
        expect(
            root.querySelector(
                'app-settings-hosted-server input[type=password]'
            )
        ).toBeNull();
        component.advancedCloudflare.set(true);
        fixture.detectChanges();
        const guide = root.querySelector(
            '[data-test-id="cloudflare-guided-setup"]'
        )!;
        expect(guide.querySelector('a')?.getAttribute('href')).toBe(
            'https://dash.cloudflare.com/'
        );
        expect(guide.querySelector('a')?.getAttribute('target')).toBe('_blank');
        expect(component.managed()).toBe(true);
        component.origin.set(tunnel.origin);
        component.team.set('https://example-team.cloudflareaccess.com');
        component.audience.set(tunnel.audience);
        component.token.set(
            'cloudflared.exe service install synthetic-token-1234'
        );
        fixture.detectChanges();
        const start = root.querySelector<HTMLButtonElement>(
            '[data-test-id="hosted-server-start"]'
        )!;
        expect(start.disabled).toBe(true);
        root.querySelector<HTMLInputElement>(
            '[data-test-id="cloudflare-setup-confirmed"] input'
        )!.click();
        fixture.detectChanges();
        expect(start.disabled).toBe(false);
        start.click();
        await vi.advanceTimersByTimeAsync(0);
        expect(control).toHaveBeenCalledWith({
            start: true,
            configuration: { ...tunnel, certificatePath: '', keyPath: '' },
            connectorToken: 'synthetic-token-1234',
        });
        expect(component.token()).toBe('');
    });

    it('defaults to app-managed for a fresh/reset draft even before connector readiness, preserves opt-out and never assumes Access verification', () => {
        setStatus({ state: 'stopped' });
        component.connector.set({
            state: 'unavailable',
            savedToken: false,
            secureStorage: false,
        });
        component.selectMode('cloudflare');
        expect(component.advancedCloudflare()).toBe(false);
        expect(component.managed()).toBe(true);
        expect(component.guidedConfirmed()).toBe(false);
        component.advancedCloudflare.set(true);
        fixture.detectChanges();
        expect(
            root.querySelector<HTMLInputElement>('mat-checkbox input')?.checked
        ).toBe(false);
        component.origin.set(origin);
        component.team.set(tunnel.team);
        component.audience.set(tunnel.audience);
        component.guidedConfirmed.set(true);
        component.token.set('synthetic-token-1234');
        expect(component.canSubmit()).toBe(false);
        component.connector.set({
            state: 'stopped',
            savedToken: false,
            secureStorage: true,
        });
        expect(component.managed()).toBe(true);
        expect(component.canSubmit()).toBe(true);
        component.managed.set(false);
        component.selectMode('lan');
        component.selectMode('cloudflare');
        expect(component.managed()).toBe(false);
        expect(component.guidedConfirmed()).toBe(false);
    });
    it('retains advanced manual mode and existing tunnel configuration, refusing malformed account fields', () => {
        setStatus({
            state: 'stopped',
            savedConfigurations: { cloudflare: tunnel },
        });
        component.connector.set({
            state: 'stopped',
            savedToken: true,
            secureStorage: true,
        });
        component.selectMode('cloudflare');
        component.advancedCloudflare.set(true);
        fixture.detectChanges();
        expect(
            root.querySelector('[data-test-id="cloudflare-guided-setup"]')
        ).toBeNull();
        expect(component.canSubmit()).toBe(true);
        expect(component.origin()).toBe(origin);
        component.team.set('https://evil.example');
        expect(component.canSubmit()).toBe(false);
        component.team.set(tunnel.team);
        component.token.set(
            'cloudflared.exe service install synthetic-token-1234; other'
        );
        expect(component.canSubmit()).toBe(false);
        component.token.set('');
        expect(component.canSubmit()).toBe(true);
        root.querySelector<HTMLButtonElement>(
            '[data-test-id="cloudflare-toggle-guided"]'
        )!.click();
        fixture.detectChanges();
        expect(
            root.querySelector('[data-test-id="cloudflare-guided-setup"]')
        ).not.toBeNull();
        expect(component.origin()).toBe(origin);
        expect(component.audience()).toBe(tunnel.audience);
    });

    it('shows why Cloudflare pairing is disabled and tests the route without a browser', async () => {
        setStatus({
            state: 'running',
            mode: 'cloudflare',
            endpoint: origin,
            publicRoute: 'unverified',
        });
        const pair = () =>
            root.querySelector<HTMLButtonElement>(
                '[data-test-id="hosted-device-pair"]'
            );
        expect(pair()?.disabled).toBe(true);
        expect(
            root.querySelector('#hosted-pairing-unavailable')?.textContent
        ).toContain('HOSTED_SERVER.ROUTE_unverified');
        pair()?.click();
        expect(devices).not.toHaveBeenCalled();
        expect(
            root.querySelector('[data-test-id="hosted-server-active-mode"]')
                ?.textContent
        ).toContain('HOSTED_SERVER.TUNNEL');
        setStatus({
            state: 'running',
            mode: 'cloudflare',
            endpoint: origin,
            publicRoute: 'access-protected',
        });
        expect(pair()?.disabled).toBe(false);
        expect(root.querySelector('#hosted-pairing-unavailable')).toBeNull();
        const testButton = root.querySelector<HTMLButtonElement>(
            '[data-test-id="hosted-test-remote-connection"]'
        );
        expect(testButton?.tagName).toBe('BUTTON');
        expect(testButton?.getAttribute('href')).toBeNull();
        testButton?.click();
        await Promise.resolve();
        fixture.detectChanges();
        expect(control).toHaveBeenCalledWith('test-remote');
        expect(component.remoteFeedback()).toBe(
            'HOSTED_SERVER.REMOTE_PROTECTED'
        );
        expect(root.querySelector('qrcode')).toBeNull();
        expect(devices).not.toHaveBeenCalled();
    });

    it('refuses a remote invitation while the managed connector has failed even if Access responds', async () => {
        const running: HostedServerStatus = {
            state: 'running',
            mode: 'cloudflare',
            endpoint: origin,
            configuration: tunnel,
            publicRoute: 'access-protected',
        };
        component.connector.set({
            state: 'error',
            savedToken: true,
            secureStorage: true,
        });
        setStatus(running);
        const pair = root.querySelector<HTMLButtonElement>(
            '[data-test-id="hosted-device-pair"]'
        )!;
        expect(pair.disabled).toBe(true);
        expect(
            root.querySelector('[data-test-id="hosted-test-remote-connection"]')
        ).not.toBeNull();
        component.connector.set({
            state: 'running',
            savedToken: true,
            secureStorage: true,
            ready: null,
        });
        fixture.detectChanges();
        expect(pair.disabled).toBe(true);
        expect(component.connectorState()).toBe('starting');
        expect(devices).not.toHaveBeenCalled();
        component.connector.set({
            state: 'running',
            savedToken: true,
            secureStorage: true,
            ready: false,
        });
        fixture.detectChanges();
        expect(pair.disabled).toBe(true);
        expect(
            root.querySelector('[data-test-id="hosted-connector-status"]')
                ?.textContent
        ).toContain('HOSTED_SERVER.CONNECTOR_error');
        component.connector.set({
            state: 'error',
            savedToken: true,
            secureStorage: true,
        });
        fixture.detectChanges();
        expect(
            root.querySelector('#hosted-pairing-unavailable')?.textContent
        ).toContain('HOSTED_SERVER.CONNECTOR_error');
        pair.click();
        expect(devices).not.toHaveBeenCalled();
        const retry = root.querySelector<HTMLButtonElement>(
            '[data-test-id="hosted-connector-retry"]'
        )!;
        expect(retry).not.toBeNull();
        connector.mockResolvedValue({
            state: 'running',
            savedToken: true,
            secureStorage: true,
            ready: true,
        });
        control.mockClear();
        await Promise.all([
            component.retryConnector(),
            component.retryConnector(),
        ]);
        fixture.detectChanges();
        expect(
            connector.mock.calls.filter(
                ([command]) => typeof command === 'object'
            )
        ).toEqual([[{ start: true }]]);
        expect(
            control.mock.calls.every(([command]) => command === 'status')
        ).toBe(true);
        expect(pair.disabled).toBe(false);
        expect(
            root.querySelector('[data-test-id="hosted-connector-status"]')
                ?.textContent
        ).toContain('HOSTED_SERVER.CONNECTOR_running');
    });

    it('asks for a private network when the local-only server has no available addresses', () => {
        setStatus({ state: 'running', mode: 'lan' });
        expect(root.textContent).toContain('HOSTED_SERVER.PC_ONLY');
        expect(root.textContent).toContain('HOSTED_SERVER.NO_ADDRESS');
        expect(
            root.querySelector('[data-test-id="hosted-server-share-lan"]')
        ).toBeNull();
        expect(
            root.querySelector('[data-test-id="hosted-device-pair"]')
        ).toBeNull();
    });

    it('restarts a local-only server with required pairing after an explicit address selection', async () => {
        setStatus({
            state: 'running',
            mode: 'lan',
            availableAddresses: [address],
        });
        const disclosure = root.querySelector<HTMLElement>(
            '[data-test-id="hosted-server-share-lan"]'
        );
        expect(disclosure?.textContent).toContain(
            'HOSTED_SERVER.LAN_SHARE_ACTION'
        );
        disclosure!.click();
        const restart = root.querySelector<HTMLButtonElement>(
            '[data-test-id="hosted-server-restart-share"]'
        )!;
        expect(restart.disabled).toBe(true);
        expect(restart.closest('details')?.textContent).toContain(
            'HOSTED_SERVER.LAN_RESTART_NOTICE'
        );

        component.lanShareAddress.set(address);
        fixture.detectChanges();
        expect(restart.disabled).toBe(false);
        control.mockResolvedValue({
            state: 'running',
            mode: 'lan',
            endpoint: lanUrl,
        });
        restart.click();
        await vi.advanceTimersByTimeAsync(0);
        fixture.detectChanges();

        expect(control).toHaveBeenCalledWith({
            start: true,
            configuration: { mode: 'lan', address, access: 'paired' },
        });
        expect(
            root.querySelector('[data-test-id="hosted-device-pair"]')
        ).not.toBeNull();
        expect(root.querySelector('qrcode')).toBeNull();
    });

    it('can disable autostart after a startup error', async () => {
        setStatus({ state: 'error', error: 'port', autoStart: true });
        const button = Array.from(root.querySelectorAll('button')).find(
            (entry) =>
                entry.textContent?.includes('HOSTED_SERVER.DISABLE_AUTOSTART')
        );
        expect(button).toBeDefined();
        button!.click();
        expect(control).toHaveBeenCalledWith('stop');
        await vi.advanceTimersByTimeAsync(0);
    });

    it('reports address copy failures without exposing details', () => {
        copy.mockReturnValueOnce(true).mockReturnValueOnce(false);
        component.copyAddress(lanUrl);
        expect(copy).toHaveBeenCalledWith(lanUrl);
        expect(component.feedback()).toBe('HOSTED_SERVER.ADDRESS_COPIED');
        component.copyAddress(lanUrl);
        expect(component.feedback()).toBe('HOSTED_SERVER.COPY_FAILED');
    });

    it('cancels browser setup when choosing manual configuration or leaving Cloudflare', async () => {
        const setup = vi
            .fn()
            .mockRejectedValue(new Error('synthetic cancel failure'));
        window.electron = {
            ...window.electron,
            hostedCloudflareSetupControl: setup,
        } as typeof window.electron;
        component.selectMode('cloudflare');
        component.toggleCloudflareAdvanced();
        expect(component.advancedCloudflare()).toBe(true);
        expect(setup).toHaveBeenCalledWith({ action: 'cancel' });
        component.toggleCloudflareAdvanced();
        expect(component.advancedCloudflare()).toBe(false);
        expect(setup).toHaveBeenCalledTimes(1);
        component.selectMode('https');
        expect(setup).toHaveBeenCalledTimes(2);
        expect(component.mode()).toBe('https');
        await vi.advanceTimersByTimeAsync(0);
    });

    it('refreshes hosted status when browser setup completes', async () => {
        const running: HostedServerStatus = {
            state: 'running',
            mode: 'cloudflare',
            endpoint: origin,
            configuration: tunnel,
            publicRoute: 'access-protected',
        };
        control.mockResolvedValue(running);
        control.mockClear();
        component.onBrowserSetup(running);
        expect(component.status()).toEqual(running);
        expect(control).toHaveBeenCalledWith('status');
        await vi.advanceTimersByTimeAsync(0);
        expect(component.endpoint()).toBe(origin);
    });

    it('releases busy state and reports a setup reset failure without discarding local drafts', async () => {
        component.selectMode('https');
        component.origin.set('https://draft.example.test');
        control.mockRejectedValueOnce(new Error('synthetic reset failure'));
        component.confirmResetSetup();
        confirm.mock.lastCall![0].onConfirm();
        await vi.advanceTimersByTimeAsync(0);
        expect(component.error()).toBe('HOSTED_SERVER.SETUP_RESET_FAILED');
        expect(component.origin()).toBe('https://draft.example.test');
        expect(component.mode()).toBe('https');
        expect(component.busy()).toBe(false);
    });

    it('reports a rejected connector retry and leaves the failed state retryable', async () => {
        setStatus({
            state: 'running',
            mode: 'cloudflare',
            endpoint: origin,
            configuration: tunnel,
        });
        const failed: HostedCloudflareStatus = {
            state: 'error',
            savedToken: true,
            secureStorage: true,
        };
        component.connector.set(failed);
        connector.mockRejectedValueOnce(new Error('synthetic retry failure'));
        connector.mockResolvedValue(failed);
        await component.retryConnector();
        expect(component.error()).toBe('HOSTED_SERVER.ERROR_connector');
        expect(component.connector()).toEqual(failed);
        expect(component.busy()).toBe(false);
        expect(component.canRetryConnector()).toBe(true);
    });

    it('forgets a token only while the server is stopped and retains it on failure', async () => {
        const saved: HostedCloudflareStatus = {
            state: 'stopped',
            savedToken: true,
            secureStorage: true,
        };
        component.connector.set(saved);
        component.token.set('synthetic-token');
        setStatus({ state: 'running', mode: 'lan', endpoint: lanUrl });
        connector.mockClear();
        await component.forgetToken();
        expect(connector).not.toHaveBeenCalled();
        setStatus({ state: 'stopped' });
        connector.mockRejectedValueOnce(new Error('synthetic forget failure'));
        await component.forgetToken();
        expect(component.error()).toBe(
            'HOSTED_SERVER.CLOUDFLARE_FORGET_FAILED'
        );
        expect(component.token()).toBe('synthetic-token');
        expect(component.connector()).toEqual(saved);
        connector.mockResolvedValueOnce({ ...saved, savedToken: false });
        await component.forgetToken();
        expect(connector).toHaveBeenLastCalledWith('forget');
        expect(component.token()).toBe('');
        expect(component.connector()?.savedToken).toBe(false);
        expect(component.busy()).toBe(false);
    });

    it('does not probe a stopped host and ignores a stale remote verification result', async () => {
        control.mockClear();
        await component.testRemote();
        expect(control).not.toHaveBeenCalledWith('test-remote');
        const running: HostedServerStatus = {
            state: 'running',
            mode: 'cloudflare',
            endpoint: origin,
            publicRoute: 'access-protected',
        };
        setStatus(running);
        let finish!: (status: HostedServerStatus) => void;
        control.mockImplementationOnce(
            () =>
                new Promise((resolve) => {
                    finish = resolve;
                })
        );
        const pending = component.testRemote();
        expect(component.testingRemote()).toBe(true);
        await component.testRemote();
        expect(
            control.mock.calls.filter(([command]) => command === 'test-remote')
        ).toHaveLength(1);
        setStatus({ ...running, endpoint: 'https://different.example.test' });
        finish(running);
        await pending;
        expect(component.remoteFeedback()).toBe('');
        expect(component.testingRemote()).toBe(false);
        control.mockRejectedValueOnce(new Error('synthetic probe failure'));
        await component.testRemote();
        expect(component.remoteFeedback()).toBe(
            'HOSTED_SERVER.REMOTE_UNVERIFIED'
        );
        expect(component.testingRemote()).toBe(false);
    });

    it('reports a rejected hosted-server operation and can read new status afterwards', async () => {
        control.mockRejectedValueOnce(new Error('synthetic stop failure'));
        await component.stop();
        expect(component.error()).toBe('HOSTED_SERVER.MODE_INVALID');
        expect(component.busy()).toBe(false);
        await vi.advanceTimersByTimeAsync(0);
        control.mockRejectedValueOnce(new Error('synthetic status failure'));
        await vi.advanceTimersByTimeAsync(3000);
        expect(component.error()).toBe('HOSTED_SERVER.ERROR_startup');
        connector.mockRejectedValueOnce(
            new Error('synthetic connector status failure')
        );
        control.mockResolvedValue({
            state: 'running',
            mode: 'lan',
            endpoint: lanUrl,
        });
        await vi.advanceTimersByTimeAsync(3000);
        expect(component.status().state).toBe('running');
        expect(component.connector()).toBeUndefined();
    });
});
