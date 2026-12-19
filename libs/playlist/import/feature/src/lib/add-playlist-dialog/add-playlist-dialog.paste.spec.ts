import { EMPTY } from 'rxjs';
import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { Store } from '@ngrx/store';
import { TranslateModule } from '@ngx-translate/core';
import { DataService, RuntimeCapabilitiesService } from '@iptvnator/services';
import { StalkerPortalDiscoveryService } from '@iptvnator/portal/stalker/data-access';
import { AddPlaylistDialogComponent } from './add-playlist-dialog.component';

/**
 * The dialog opened from the first-run welcome's paste field, rendered with
 * the real import forms, so the prefill is read back from the form controls
 * the user sees.
 */
describe('AddPlaylistDialogComponent with pasted text', () => {
    async function open(paste: string) {
        await TestBed.configureTestingModule({
            imports: [
                AddPlaylistDialogComponent,
                TranslateModule.forRoot(),
                NoopAnimationsModule,
            ],
            providers: [
                {
                    provide: StalkerPortalDiscoveryService,
                    useValue: { discover: jest.fn() },
                },
                { provide: DataService, useValue: { sendIpcEvent: jest.fn() } },
                {
                    provide: MatDialogRef,
                    useValue: { close: jest.fn(), beforeClosed: () => EMPTY },
                },
                { provide: Store, useValue: { dispatch: jest.fn() } },
                { provide: MatSnackBar, useValue: { open: jest.fn() } },
                {
                    provide: MAT_DIALOG_DATA,
                    useValue: { type: 'auto', paste },
                },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { isElectron: true },
                },
            ],
        }).compileComponents();

        const fixture = TestBed.createComponent(AddPlaylistDialogComponent);
        fixture.autoDetectChanges();
        await fixture.whenStable();
        // The prefill lands once the target form has mounted.
        await new Promise((resolve) => setTimeout(resolve));
        await fixture.whenStable();
        return fixture.componentInstance;
    }

    it('fills the Xtream form for one recognized Xtream login', async () => {
        const dialog = await open(
            'Server: http://iptv.example.test:8080\nUsername: demo\nPassword: secret'
        );

        expect(dialog.method()).toBe('xtream');
        expect(dialog.xtreamImport()?.form.getRawValue()).toEqual(
            expect.objectContaining({
                serverUrl: 'http://iptv.example.test:8080',
                username: 'demo',
                password: 'secret',
            })
        );
        // Going back to auto-detect still shows what was pasted.
        expect(dialog.autoDetectText()).toContain('Username: demo');
    });

    it('fills the URL form for one playlist link', async () => {
        const dialog = await open('https://lists.example.test/channels.m3u');

        expect(dialog.method()).toBe('url');
        expect(dialog.urlUpload()?.form.getRawValue().playlistUrl).toBe(
            'https://lists.example.test/channels.m3u'
        );
    });

    it('stays on auto-detect, paste in place, when nothing is recognized', async () => {
        const dialog = await open('hello there');

        expect(dialog.method()).toBe('auto');
        expect(dialog.autoImport()?.textControl.value).toBe('hello there');
    });

    it('stays on auto-detect for the user to pick among several sources', async () => {
        const dialog = await open(
            [
                'https://one.example.test/a.m3u',
                'https://two.example.test/b.m3u',
            ].join('\n')
        );

        expect(dialog.method()).toBe('auto');
        expect(dialog.autoImport()?.candidates()).toHaveLength(2);
    });
});
