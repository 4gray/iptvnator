import { onTestFinished } from 'vitest';
import { Clipboard } from '@angular/cdk/clipboard';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import type { HostedDeviceList } from '@iptvnator/shared/interfaces';
import { DialogService } from '@iptvnator/ui/components';
import { TranslateModule } from '@ngx-translate/core';
import { SettingsHostedDevicesComponent } from './settings-hosted-devices.component';

describe('hosted device settings', () => {
    const originalElectron = window.electron;
    const shellWindow = window as Window & { __tvShell?: unknown };
    const originalShell = shellWindow.__tvShell;
    const control = vi.fn();
    const copy = vi.fn(() => true);
    const confirm = vi.fn();
    const inviteId = 'a'.repeat(43);
    const inviteUrl = `http://192.168.40.5:4334/pair-device#${inviteId}`;
    const claim = {
        inviteId,
        claimId: 'b'.repeat(43),
        name: 'Synthetic phone',
        confirmationCode: '012345',
    };
    const device = { id: 'synthetic-id', name: claim.name, canApprove: false };
    let snapshot: HostedDeviceList;
    let passwordConfigured: boolean;
    let fixture: ComponentFixture<SettingsHostedDevicesComponent>;
    let root: HTMLElement;
    let currentInviteUrl: string;

    function clickButton(selector: string): void {
        const button = root.querySelector<HTMLButtonElement>(selector);
        if (!button) throw new Error(`Missing button ${selector}`);
        button.click();
    }

    beforeEach(() => {
        vi.resetAllMocks();
        copy.mockReturnValue(true);
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2030-01-01T12:00:00.000Z'));
        snapshot = { pending: [], devices: [] };
        currentInviteUrl = inviteUrl;
        passwordConfigured = false;
        control.mockImplementation(
            async ({ action, password, deviceId, canApprove }) => {
                if (action === 'list') return snapshot;
                if (action === 'browser-settings')
                    return { passwordConfigured };
                if (action === 'set-browser-password')
                    passwordConfigured = password !== null;
                if (action === 'invite')
                    return {
                        url: currentInviteUrl,
                        expiresAt: '2030-01-01T12:05:00.000Z',
                    };
                if (action === 'approve')
                    snapshot = { pending: [], devices: [device] };
                if (action === 'revoke' || action === 'revoke-all')
                    snapshot = { pending: [], devices: [] };
                if (action === 'set-device-approval') {
                    snapshot = {
                        ...snapshot,
                        devices: snapshot.devices.map((paired) =>
                            paired.id === deviceId
                                ? { ...paired, canApprove }
                                : paired
                        ),
                    };
                }
            }
        );
        window.electron = {
            hostedDeviceControl: control,
        } as unknown as typeof window.electron;
        TestBed.configureTestingModule({
            imports: [
                SettingsHostedDevicesComponent,
                TranslateModule.forRoot(),
            ],
            providers: [
                { provide: Clipboard, useValue: { copy } },
                {
                    provide: DialogService,
                    useValue: { openConfirmDialog: confirm },
                },
            ],
        });
        fixture = TestBed.createComponent(SettingsHostedDevicesComponent);
        fixture.componentRef.setInput('lanAvailable', true);
        fixture.detectChanges();
        root = fixture.nativeElement;
    });

    afterEach(() => {
        fixture.destroy();
        window.electron = originalElectron;
        shellWindow.__tvShell = originalShell;
        vi.useRealTimers();
    });

    it('requires destructive confirmation and clears the visible invite and device list after bulk revoke', async () => {
        snapshot = { pending: [], devices: [device] };
        clickButton('[data-test-id="hosted-device-pair"]');
        await vi.advanceTimersByTimeAsync(0);
        fixture.detectChanges();
        clickButton('[data-test-id="hosted-devices-revoke-all"]');
        expect(control).not.toHaveBeenCalledWith({ action: 'revoke-all' });
        expect(confirm.mock.lastCall?.[0]).toMatchObject({
            tone: 'destructive',
            message: 'HOSTED_SERVER.REVOKE_ALL_CONFIRM',
        });
        confirm.mock.lastCall![0].onConfirm();
        await vi.advanceTimersByTimeAsync(0);
        fixture.detectChanges();
        expect(control).toHaveBeenCalledWith({ action: 'revoke-all' });
        expect(root.querySelector('qrcode')).toBeNull();
        expect(root.textContent).toContain('HOSTED_SERVER.ALL_DEVICES_REVOKED');
        expect(root.textContent).not.toContain(device.name);
    });

    it('offers a separate incoming TV scanner without generating an outgoing invite', () => {
        const scanLibraryQr = vi.fn();
        shellWindow.__tvShell = {
            handheld: true,
            openDeviceSettings: vi.fn(),
            openExternal: vi.fn(),
            libraryConnection: () => ({ canScanQr: true }),
            scanLibraryQr,
            disconnectLibrary: vi.fn(),
            pairLibrary: vi.fn(),
            connectLibrary: vi.fn(),
        };
        fixture.destroy();
        fixture = TestBed.createComponent(SettingsHostedDevicesComponent);
        fixture.componentRef.setInput('lanAvailable', true);
        fixture.detectChanges();
        root = fixture.nativeElement;
        clickButton('[data-test-id="hosted-device-scan-tv"]');
        expect(scanLibraryQr).toHaveBeenCalledTimes(1);
        expect(control).not.toHaveBeenCalled();
        expect(
            root.querySelector('[data-test-id="hosted-device-pair"]')
        ).not.toBeNull();
    });

    it('shows a single-use QR, allows copying it, and requires approval and revocation actions', async () => {
        expect(
            root.querySelector('[data-test-id="hosted-device-pair"]')
                ?.textContent
        ).toContain('HOSTED_SERVER.PAIR_DEVICE');
        clickButton('[data-test-id="hosted-device-pair"]');
        await vi.advanceTimersByTimeAsync(0);
        fixture.detectChanges();
        expect(
            root.querySelector('[data-test-id="hosted-device-pair-qr"]')
        ).not.toBeNull();
        clickButton('[data-test-id="hosted-device-copy-link"]');
        expect(copy).toHaveBeenCalledWith(inviteUrl);
        snapshot = { pending: [claim], devices: [] };
        await vi.advanceTimersByTimeAsync(2000);
        fixture.detectChanges();
        expect(
            root.querySelector('[data-test-id="hosted-device-pair-qr"]')
        ).toBeNull();
        const confirmationCode = root.querySelector('.pairing-code');
        expect(confirmationCode?.textContent).toBe('012345');
        expect(confirmationCode?.getAttribute('dir')).toBe('ltr');
        expect(
            confirmationCode?.closest('.pairing-code-group')?.textContent
        ).toContain('HOSTED_SERVER.PAIR_CODE');
        const approveSelector = '[data-test-id="hosted-device-approve"]';
        const approve = root.querySelector(approveSelector);
        expect(approve?.closest('li')).toBe(confirmationCode?.closest('li'));
        expect(approve?.textContent).toContain('HOSTED_SERVER.PAIR_APPROVE');
        expect(approve?.getAttribute('aria-describedby')?.split(' ')).toEqual([
            `hosted-pairing-name-${claim.claimId}`,
            `hosted-pairing-code-${claim.claimId}`,
            'hosted-pairing-compare',
        ]);
        expect(control).not.toHaveBeenCalledWith(
            expect.objectContaining({ action: 'approve' })
        );

        clickButton(approveSelector);
        await vi.advanceTimersByTimeAsync(0);
        fixture.detectChanges();
        expect(control).toHaveBeenCalledWith({
            action: 'approve',
            claimId: claim.claimId,
        });
        expect(root.querySelector('.device-row')?.textContent).toContain(
            'HOSTED_SERVER.REVOKE_DEVICE'
        );
        clickButton('.device-row .app-destructive-button');
        expect(confirm).toHaveBeenCalledWith(
            expect.objectContaining({ subtitle: device.name })
        );
        expect(control).not.toHaveBeenCalledWith(
            expect.objectContaining({ action: 'revoke' })
        );
        confirm.mock.calls[0][0].onConfirm();
        await vi.advanceTimersByTimeAsync(0);
        fixture.detectChanges();
        expect(control).toHaveBeenCalledWith({
            action: 'revoke',
            deviceId: device.id,
        });
        expect(root.textContent).toContain(
            'HOSTED_SERVER.PAIRED_DEVICES_EMPTY'
        );
    });

    it('hides the Cloudflare QR only when that invitation is closed', async () => {
        fixture.componentRef.setInput('cloudflare', true);
        fixture.detectChanges();
        currentInviteUrl = `https://library.example.test/connect-device.html#iptvnator-access=synthetic&invite=${inviteId}`;
        const qr = () =>
            root.querySelector('[data-test-id="hosted-device-pair-qr"]');
        snapshot = { pending: [], devices: [], inviteActive: true };
        clickButton('[data-test-id="hosted-device-pair"]');
        await vi.advanceTimersByTimeAsync(0);
        fixture.detectChanges();
        expect(control).toHaveBeenCalledWith({ action: 'list', inviteId });
        expect(qr()).not.toBeNull();
        // A different invitation was used.
        snapshot = { pending: [], devices: [device], inviteActive: true };
        await vi.advanceTimersByTimeAsync(2000);
        fixture.detectChanges();
        expect(qr()).not.toBeNull();
        snapshot = { ...snapshot, inviteActive: false };
        await vi.advanceTimersByTimeAsync(2000);
        fixture.detectChanges();
        expect(qr()).toBeNull();
        expect(
            root.querySelector('[data-test-id="hosted-device-copy-link"]')
        ).toBeNull();
        expect(root.querySelector('.device-row')?.textContent).toContain(
            device.name
        );
    });

    it('shows pairing approval only after the server confirms the device setting', async () => {
        snapshot = { pending: [], devices: [device] };
        clickButton('button[aria-controls="hosted-device-list"]');
        await vi.advanceTimersByTimeAsync(0);
        fixture.detectChanges();
        const selector =
            '[data-test-id="hosted-device-approval"] [role="switch"]';
        const checked = () =>
            root.querySelector(selector)?.getAttribute('aria-checked');
        expect(checked()).toBe('false');

        clickButton(selector);
        fixture.detectChanges();
        expect(checked()).toBe('false');
        await vi.advanceTimersByTimeAsync(0);
        fixture.detectChanges();
        expect(control).toHaveBeenCalledWith({
            action: 'set-device-approval',
            deviceId: device.id,
            canApprove: true,
        });
        expect(checked()).toBe('true');

        control.mockRejectedValueOnce(new Error('Synthetic write failure'));
        clickButton(selector);
        await vi.advanceTimersByTimeAsync(0);
        fixture.detectChanges();
        expect(checked()).toBe('true');
        expect(root.textContent).toContain(
            'HOSTED_SERVER.DEVICE_ACTION_FAILED'
        );

        clickButton(selector);
        await vi.advanceTimersByTimeAsync(0);
        fixture.detectChanges();
        expect(control).toHaveBeenCalledWith({
            action: 'set-device-approval',
            deviceId: device.id,
            canApprove: false,
        });
        expect(checked()).toBe('false');
    });

    it('keeps device management available when LAN sharing is unavailable', () => {
        fixture.componentRef.setInput('lanAvailable', false);
        fixture.detectChanges();
        expect(
            root.querySelector('[data-test-id="hosted-device-pair"]')
        ).toBeNull();
        expect(
            root.querySelector('button[aria-controls="hosted-device-list"]')
        ).not.toBeNull();
    });

    it('clears a displayed QR when the pairing mode or device address changes', async () => {
        const qr = '[data-test-id="hosted-device-pair-qr"]';
        const pair = '[data-test-id="hosted-device-pair"]';
        fixture.componentRef.setInput(
            'deviceEndpoint',
            'http://192.168.40.5:4334'
        );
        fixture.detectChanges();
        clickButton(pair);
        await vi.advanceTimersByTimeAsync(0);
        fixture.detectChanges();
        expect(root.querySelector(qr)).not.toBeNull();

        fixture.componentRef.setInput('cloudflare', true);
        fixture.detectChanges();
        expect(root.querySelector(qr)).toBeNull();
        clickButton(pair);
        await vi.advanceTimersByTimeAsync(0);
        fixture.detectChanges();
        expect(root.querySelector(qr)).not.toBeNull();

        fixture.componentRef.setInput(
            'deviceEndpoint',
            'http://192.168.40.6:4334'
        );
        fixture.detectChanges();
        expect(root.querySelector(qr)).toBeNull();
    });

    it('configures, replaces and clears a masked phone approval password only while HTTPS is active', async () => {
        const passwordSelector =
            '[data-test-id="hosted-browser-pairing-password"]';
        const clearSelector = '[data-test-id="hosted-browser-pairing-clear"]';
        expect(root.querySelector(passwordSelector)).toBeNull();
        expect(control).not.toHaveBeenCalledWith({
            action: 'browser-settings',
        });
        fixture.componentRef.setInput('lanAvailable', false);
        fixture.componentRef.setInput(
            'httpsOrigin',
            'https://library.example.test'
        );
        fixture.detectChanges();
        await vi.advanceTimersByTimeAsync(0);
        fixture.detectChanges();
        expect(control).toHaveBeenCalledWith({ action: 'browser-settings' });
        expect(root.querySelector(clearSelector)).toBeNull();

        const input = root.querySelector<HTMLInputElement>(passwordSelector);
        const options = input?.closest('details');
        expect(options?.open).toBe(false);
        options?.querySelector('summary')?.click();
        expect(options?.open).toBe(true);
        expect(input?.type).toBe('password');
        expect(input?.minLength).toBe(12);
        expect(input?.maxLength).toBe(128);
        if (!input?.form) throw new Error('Missing password form');
        // requestSubmit requires a connected form in jsdom.
        const settingsForm = document.createElement('form');
        root.before(settingsForm);
        settingsForm.appendChild(root);
        const saveSettings = vi.fn();
        settingsForm.addEventListener('submit', saveSettings);
        onTestFinished(() => settingsForm.remove());
        for (const password of [
            'synthetic-passphrase',
            'updated-synthetic-password',
        ]) {
            input.value = password;
            input.form.requestSubmit();
            expect(saveSettings).not.toHaveBeenCalled();
            expect(input.value).toBe('');
            await vi.advanceTimersByTimeAsync(0);
            fixture.detectChanges();
            expect(control).toHaveBeenCalledWith({
                action: 'set-browser-password',
                password,
            });
            expect(root.textContent).toContain(
                'HOSTED_SERVER.PHONE_PASSWORD_SAVED'
            );
            expect(root.textContent).not.toContain(password);
        }

        clickButton(clearSelector);
        expect(confirm).toHaveBeenCalledWith(
            expect.objectContaining({
                subtitle: 'HOSTED_SERVER.PHONE_PASSWORD_LABEL',
            })
        );
        expect(control).not.toHaveBeenCalledWith({
            action: 'set-browser-password',
            password: null,
        });
        confirm.mock.calls[0][0].onConfirm();
        await vi.advanceTimersByTimeAsync(0);
        fixture.detectChanges();
        expect(control).toHaveBeenCalledWith({
            action: 'set-browser-password',
            password: null,
        });
        expect(root.textContent).toContain(
            'HOSTED_SERVER.PHONE_PASSWORD_CLEARED'
        );
        expect(root.querySelector(clearSelector)).toBeNull();

        fixture.componentRef.setInput('httpsOrigin', undefined);
        fixture.detectChanges();
        expect(root.querySelector(passwordSelector)).toBeNull();
    });

    it('expires a visible invitation and refuses to copy an expired link', async () => {
        const component = fixture.componentInstance;
        await component.pair();
        fixture.detectChanges();
        expect(component.invite()).not.toBeNull();
        vi.setSystemTime(new Date('2030-01-01T12:05:00.000Z'));
        component.copyPairingLink();
        expect(copy).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(2000);
        expect(component.invite()).toBeNull();
        expect(component.inviteExpired()).toBe(true);
        fixture.detectChanges();
        expect(root.querySelector('qrcode')).toBeNull();
    });

    it('does not display a pairing invitation from an address that changed during its request', async () => {
        let finish!: (value: { url: string; expiresAt: string }) => void;
        control.mockImplementationOnce(
            () =>
                new Promise((resolve) => {
                    finish = resolve;
                })
        );
        const component = fixture.componentInstance;
        const pending = component.pair();
        fixture.componentRef.setInput(
            'deviceEndpoint',
            'http://alternate.example.test:4334'
        );
        fixture.detectChanges();
        finish({ url: inviteUrl, expiresAt: '2030-01-01T12:05:00.000Z' });
        await pending;
        expect(component.invite()).toBeNull();
        expect(component.busy()).toBe(false);
        expect(root.querySelector('qrcode')).toBeNull();
    });

    it('reports a failed clipboard operation and never sends a pairing request when no endpoint is available', async () => {
        const component = fixture.componentInstance;
        await component.pair();
        copy.mockReturnValueOnce(false);
        component.copyPairingLink();
        expect(component.message()).toBe('HOSTED_SERVER.COPY_FAILED');
        fixture.componentRef.setInput('lanAvailable', false);
        fixture.detectChanges();
        control.mockClear();
        await component.pair();
        expect(control).not.toHaveBeenCalled();
        expect(component.invite()).toBeNull();
    });

    it('keeps a stale device list response from restoring a device after revoke-all', async () => {
        let finish!: (list: HostedDeviceList) => void;
        control.mockImplementationOnce(
            () =>
                new Promise((resolve) => {
                    finish = resolve;
                })
        );
        const component = fixture.componentInstance;
        component.toggleDevices();
        component.confirmRevokeAll();
        confirm.mock.lastCall![0].onConfirm();
        await vi.advanceTimersByTimeAsync(0);
        expect(component.list()).toEqual({ pending: [], devices: [] });
        finish({ pending: [], devices: [device] });
        await vi.advanceTimersByTimeAsync(0);
        fixture.detectChanges();
        expect(component.list()).toEqual({ pending: [], devices: [] });
        expect(root.textContent).not.toContain(device.name);
        expect(component.listFailed()).toBe(false);
    });

    it('reports a list failure then refreshes on a later poll', async () => {
        const component = fixture.componentInstance;
        control.mockRejectedValueOnce(new Error('synthetic list error'));
        component.toggleDevices();
        await vi.advanceTimersByTimeAsync(0);
        expect(component.listFailed()).toBe(true);
        snapshot = { pending: [], devices: [device] };
        await vi.advanceTimersByTimeAsync(2000);
        expect(component.listFailed()).toBe(false);
        expect(component.list()).toEqual(snapshot);
    });

    it('does not expose bridge details if pairing becomes unavailable', async () => {
        window.electron = {} as typeof window.electron;
        const component = fixture.componentInstance;
        await component.pair();
        expect(component.message()).toBe('HOSTED_SERVER.DEVICE_ACTION_FAILED');
        expect(component.busy()).toBe(false);
        expect(component.invite()).toBeNull();
    });

    it('reports a password write failure and suppresses success from an obsolete origin', async () => {
        const component = fixture.componentInstance;
        fixture.componentRef.setInput(
            'httpsOrigin',
            'https://library.example.test'
        );
        fixture.detectChanges();
        await vi.advanceTimersByTimeAsync(0);
        const password = document.createElement('input');
        password.value = 'synthetic-passphrase';
        control.mockRejectedValueOnce(
            new Error('synthetic password write failure')
        );
        component.savePassword(new Event('submit'), password);
        await vi.advanceTimersByTimeAsync(0);
        expect(password.value).toBe('');
        expect(component.passwordNotice()).toEqual({
            key: 'HOSTED_SERVER.PHONE_PASSWORD_UPDATE_FAILED',
            error: true,
        });

        let finish!: () => void;
        control.mockImplementationOnce(
            () =>
                new Promise<void>((resolve) => {
                    finish = resolve;
                })
        );
        password.value = 'another-synthetic-password';
        component.savePassword(new Event('submit'), password);
        expect(component.passwordBusy()).toBe(true);
        fixture.componentRef.setInput(
            'httpsOrigin',
            'https://different.example.test'
        );
        fixture.detectChanges();
        finish();
        await vi.advanceTimersByTimeAsync(0);
        expect(component.passwordNotice()).toBeNull();
        expect(component.passwordBusy()).toBe(false);
        expect(component.passwordSettings.value()).toEqual({
            passwordConfigured: false,
        });
    });
});
