import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { DialogService } from '@iptvnator/ui/components';
import type { HostedServerStatus } from '@iptvnator/shared/interfaces';
import { TranslateModule } from '@ngx-translate/core';
import { HOSTED_HIDDEN_POLL_PAUSE_KILL_SWITCH_KEY } from './hosted-status-poll';
import { SettingsHostedDevicesComponent } from './settings-hosted-devices.component';
import { SettingsHostedServerComponent } from './settings-hosted-server.component';

const MINUTE = 60_000;

describe('hosted settings polling in a hidden window', () => {
    const originalElectron = window.electron;
    const server = vi.fn();
    const connector = vi.fn();
    const devices = vi.fn();
    let hidden: boolean;
    let fixture: ComponentFixture<unknown> | undefined;

    const deviceLists = () =>
        devices.mock.calls.filter(([command]) => command.action === 'list')
            .length;

    function setHidden(value: boolean): void {
        hidden = value;
        document.dispatchEvent(new Event('visibilitychange'));
    }

    function clearCalls(): void {
        server.mockClear();
        connector.mockClear();
        devices.mockClear();
    }

    async function openServer(): Promise<SettingsHostedServerComponent> {
        const created = TestBed.createComponent(SettingsHostedServerComponent);
        fixture = created;
        await vi.advanceTimersByTimeAsync(0);
        return created.componentInstance;
    }

    async function openDevices(): Promise<SettingsHostedDevicesComponent> {
        const created = TestBed.createComponent(SettingsHostedDevicesComponent);
        fixture = created;
        created.componentRef.setInput('lanAvailable', true);
        created.detectChanges();
        await created.componentInstance.pair();
        await vi.advanceTimersByTimeAsync(0);
        return created.componentInstance;
    }

    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2030-01-01T12:00:00.000Z'));
        hidden = false;
        vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
        server.mockResolvedValue({
            state: 'stopped',
            configuration: {
                mode: 'https',
                origin: 'https://library.example.test',
                address: '',
                certificatePath: '/fixtures/cert.pem',
                keyPath: '/fixtures/key.pem',
            },
        } satisfies HostedServerStatus);
        connector.mockResolvedValue({
            state: 'stopped',
            savedToken: false,
            secureStorage: true,
        });
        devices.mockImplementation(async ({ action }) =>
            action === 'invite'
                ? {
                      url: `http://192.168.40.5:4334/pair-device#${'a'.repeat(43)}`,
                      expiresAt: '2030-01-01T12:00:30.000Z',
                  }
                : { pending: [], devices: [] }
        );
        window.electron = {
            hostedServerControl: server,
            hostedCloudflareControl: connector,
            hostedDeviceControl: devices,
        } as unknown as typeof window.electron;
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [{ provide: DialogService, useValue: {} }],
        });
    });

    afterEach(() => {
        fixture?.destroy();
        fixture = undefined;
        window.electron = originalElectron;
        localStorage.clear();
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    it('stops reading the server status and reads once on return', async () => {
        await openServer();
        clearCalls();
        await vi.advanceTimersByTimeAsync(MINUTE);
        expect(server).toHaveBeenCalledTimes(20);

        setHidden(true);
        clearCalls();
        await vi.advanceTimersByTimeAsync(MINUTE);
        expect(server).not.toHaveBeenCalled();
        expect(connector).not.toHaveBeenCalled();

        setHidden(false);
        expect(server).toHaveBeenCalledTimes(1);
        expect(connector).toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(3000);
        expect(server).toHaveBeenCalledTimes(2);
    });

    it('fills the form even when Settings opens in a hidden window', async () => {
        hidden = true;
        const component = await openServer();
        expect(server).toHaveBeenCalledTimes(1);
        expect(component.mode()).toBe('https');
        expect(component.origin()).toBe('https://library.example.test');
        await vi.advanceTimersByTimeAsync(MINUTE);
        expect(server).toHaveBeenCalledTimes(1);
    });

    it('stops listing devices but still expires the invitation', async () => {
        const component = await openDevices();
        expect(component.invite()).not.toBeNull();

        setHidden(true);
        clearCalls();
        await vi.advanceTimersByTimeAsync(28_000);
        expect(component.invite()).not.toBeNull();
        await vi.advanceTimersByTimeAsync(2000);
        expect(component.invite()).toBeNull();
        expect(component.inviteExpired()).toBe(true);
        await vi.advanceTimersByTimeAsync(30_000);
        expect(deviceLists()).toBe(0);

        setHidden(false);
        expect(deviceLists()).toBe(1);
    });

    it('does not read collapsed devices on return', async () => {
        const component = await openDevices();
        component.toggleDevices();
        setHidden(true);
        clearCalls();
        setHidden(false);
        expect(deviceLists()).toBe(0);
    });

    it.each([
        ['server', openServer],
        ['devices', openDevices],
    ])('removes the %s listener on destroy', async (_name, open) => {
        const add = vi.spyOn(document, 'addEventListener');
        const remove = vi.spyOn(document, 'removeEventListener');
        await open();
        const added = add.mock.calls.filter(
            ([type]) => type === 'visibilitychange'
        );
        expect(added).toHaveLength(1);

        fixture?.destroy();
        fixture = undefined;
        expect(remove).toHaveBeenCalledWith('visibilitychange', added[0][1]);
        clearCalls();
        setHidden(false);
        await vi.advanceTimersByTimeAsync(MINUTE);
        expect(server).not.toHaveBeenCalled();
        expect(devices).not.toHaveBeenCalled();
    });

    it('keeps reading while hidden when the kill switch is off', async () => {
        localStorage.setItem(HOSTED_HIDDEN_POLL_PAUSE_KILL_SWITCH_KEY, 'off');
        await openServer();
        setHidden(true);
        clearCalls();
        await vi.advanceTimersByTimeAsync(MINUTE);
        expect(server).toHaveBeenCalledTimes(20);
        setHidden(false);
        expect(server).toHaveBeenCalledTimes(20);
    });

    it('still pauses when localStorage is unavailable', async () => {
        vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
            throw new Error('blocked');
        });
        await openServer();
        setHidden(true);
        clearCalls();
        await vi.advanceTimersByTimeAsync(MINUTE);
        expect(server).not.toHaveBeenCalled();
    });
});
