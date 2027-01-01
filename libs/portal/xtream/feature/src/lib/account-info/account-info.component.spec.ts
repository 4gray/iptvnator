import { signal } from '@angular/core';
import type { WritableSignal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA } from '@angular/material/dialog';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { TranslateModule } from '@ngx-translate/core';
import { XtreamApiService } from '@iptvnator/portal/xtream/data-access';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access/store';
import { DataService } from '@iptvnator/services';
import { CONNECTIVITY_GUARD_RESET } from '@iptvnator/shared/interfaces';
import { AccountInfoComponent } from './account-info.component';

describe('AccountInfoComponent', () => {
    let fixture: ComponentFixture<AccountInfoComponent>;
    let component: AccountInfoComponent;
    let xtreamApiService: {
        getAccountInfo: jest.Mock;
    };
    let currentPlaylist: WritableSignal<null>;
    let dataService: { sendIpcEvent: jest.Mock };

    beforeEach(async () => {
        xtreamApiService = {
            getAccountInfo: jest.fn().mockResolvedValue({
                user_info: {
                    active_cons: '0',
                    allowed_output_formats: [],
                    max_connections: '0',
                    status: 'Active',
                    username: 'dialog-user',
                },
                server_info: {
                    server_protocol: 'http',
                    url: 'dialog.example.test',
                },
            }),
        };
        currentPlaylist = signal(null);
        dataService = {
            sendIpcEvent: jest.fn().mockResolvedValue({ success: true }),
        };

        await TestBed.configureTestingModule({
            imports: [
                AccountInfoComponent,
                NoopAnimationsModule,
                TranslateModule.forRoot(),
            ],
            providers: [
                {
                    provide: DataService,
                    useValue: dataService,
                },
                {
                    provide: MAT_DIALOG_DATA,
                    useValue: {
                        playlist: {
                            id: 'dialog-playlist',
                            title: 'Dialog Xtream',
                            serverUrl: 'https://dialog.example.test',
                            username: 'dialog-user',
                            password: 'dialog-secret',
                            userAgent:
                                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
                        },
                    },
                },
                {
                    provide: XtreamApiService,
                    useValue: xtreamApiService,
                },
                {
                    provide: XtreamStore,
                    useValue: {
                        currentPlaylist,
                    },
                },
            ],
        }).compileComponents();

        fixture = TestBed.createComponent(AccountInfoComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
        await fixture.whenStable();
    });

    it('explains a guard refusal and clears the notice on successful retry', async () => {
        xtreamApiService.getAccountInfo.mockRejectedValueOnce(
            new Error(
                "Error invoking remote method 'XTREAM_REQUEST': Portal https://portal.example is not responding; skipped after repeated connection failures"
            )
        );
        await component.reload();
        fixture.detectChanges();
        expect(component.requestsPaused()).toBe(true);
        expect(fixture.nativeElement.textContent).toContain(
            'PORTALS.REQUESTS_PAUSED.TITLE'
        );
        expect(fixture.nativeElement.textContent).toContain(
            'PORTALS.REQUESTS_PAUSED.RETRY'
        );
        await component.reload();
        expect(component.requestsPaused()).toBe(false);
        expect(component.loadState()).toBe('ready');
    });

    it('keeps actual network errors distinct from a paused request', async () => {
        xtreamApiService.getAccountInfo.mockRejectedValueOnce(
            new Error('connect ECONNREFUSED')
        );
        await component.reload();
        fixture.detectChanges();
        expect(component.requestsPaused()).toBe(false);
        expect(fixture.nativeElement.textContent).toContain(
            'PORTALS.ERROR_VIEW.PORTAL_UNAVAILABLE.TITLE'
        );
        expect(
            fixture.nativeElement.querySelector('.account-skeleton')
        ).toBeNull();
    });

    it('loads account info from dialog-supplied playlist credentials', () => {
        expect(xtreamApiService.getAccountInfo).toHaveBeenCalledWith({
            serverUrl: 'https://dialog.example.test',
            username: 'dialog-user',
            password: 'dialog-secret',
            userAgent:
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        });
        expect(component.loadState()).toBe('ready');
        expect(component.playlistLabel()).toBe('Dialog Xtream');
    });

    it('shows unknown content counts when dashboard does not supply them', () => {
        expect(component.heroStats().map((stat) => stat.value)).toEqual([
            '0/0',
            '-',
            '-',
            '-',
        ]);
    });

    it('treats account status as active regardless of provider casing', () => {
        component.accountInfo.set({
            user_info: {
                active_cons: '0',
                allowed_output_formats: [],
                auth: 1,
                created_at: '1700000000',
                exp_date: '0',
                is_trial: '0',
                max_connections: '0',
                message: '',
                password: 'dialog-pass',
                status: 'active',
                username: 'dialog-user',
            },
            server_info: {
                https_port: '443',
                port: '80',
                rtmp_port: '1935',
                server_protocol: 'http',
                time_now: '2024-01-01 00:00:00',
                timestamp_now: 1704067200,
                timezone: 'UTC',
                url: 'dialog.example.test',
            },
        });

        expect(component.isActive()).toBe(true);
        expect(component.userDetails()[0]?.tone).toBe('positive');
    });

    it('maps a trial account to the dialog view model', () => {
        component.accountInfo.set({
            user_info: {
                active_cons: '1',
                allowed_output_formats: ['m3u8', 'ts'],
                auth: 1,
                created_at: '1700000000',
                exp_date: '1800000000',
                is_trial: '1',
                max_connections: '2',
                message: 'Synthetic provider notice',
                password: 'dialog-pass',
                status: 'Active',
                username: 'dialog-user',
            },
            server_info: {
                https_port: '443',
                port: '80',
                rtmp_port: '1935',
                server_protocol: 'https',
                time_now: '2024-01-01 00:00:00',
                timestamp_now: 1704067200,
                timezone: 'Europe/Berlin',
                url: 'dialog.example.test',
            },
        });

        expect(component.pills()).toEqual([
            { text: 'Active', modifier: 'active' },
            {
                text: 'XTREAM.ACCOUNT_INFO.TRIAL_ACCOUNT',
                translate: true,
                modifier: 'trial',
            },
        ]);
        expect(component.eyebrow()).toEqual([
            { text: 'https' },
            { text: 'Europe/Berlin' },
        ]);
        expect(component.message()).toEqual({
            text: 'Synthetic provider notice',
        });
        expect(component.heroStats()[0]).toMatchObject({
            value: '1/2',
            meter: 50,
        });
        const [userPanel, serverPanel] = component.panels();
        expect(userPanel.chips?.items).toEqual([
            { value: 'm3u8' },
            { value: 'ts' },
        ]);
        expect(serverPanel.chips?.items.map((port) => port.value)).toEqual([
            '80',
            '443',
            '1935',
        ]);
    });

    it('falls back to the Xtream eyebrow and no pills without account data', () => {
        component.accountInfo.set(null);

        expect(component.pills()).toEqual([]);
        expect(component.eyebrow()).toEqual([{ text: 'Xtream' }]);
        expect(component.message()).toBeNull();
    });

    it('clears the connectivity guard before the Retry button re-reads the account', async () => {
        // The account request is exactly what a tripped guard fast-fails, so a
        // reset placed after it would leave Retry doing nothing for 30 seconds.
        // The automatic first load deliberately does not reset.
        expect(dataService.sendIpcEvent).not.toHaveBeenCalled();
        xtreamApiService.getAccountInfo.mockClear();

        await component.reload();

        expect(dataService.sendIpcEvent).toHaveBeenCalledWith(
            CONNECTIVITY_GUARD_RESET,
            { url: 'https://dialog.example.test' }
        );
        expect(
            dataService.sendIpcEvent.mock.invocationCallOrder[0]
        ).toBeLessThan(
            xtreamApiService.getAccountInfo.mock.invocationCallOrder[0]
        );
    });
});
