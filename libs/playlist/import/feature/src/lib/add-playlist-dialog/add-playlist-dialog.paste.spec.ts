import { EMPTY } from 'rxjs';
import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Store } from '@ngrx/store';
import { TranslateService } from '@ngx-translate/core';
import { DataService } from '@iptvnator/services';
import { AddPlaylistDialogComponent } from './add-playlist-dialog.component';

/** The dialog opened from the first-run welcome's paste field. */
describe('AddPlaylistDialogComponent with pasted text', () => {
    function open(paste: string): AddPlaylistDialogComponent {
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: DataService,
                    useValue: {
                        sendIpcEvent: jest.fn(),
                        fetchPlaylistDefinition: jest.fn(),
                    },
                },
                {
                    provide: MatDialogRef,
                    useValue: { close: jest.fn(), beforeClosed: () => EMPTY },
                },
                { provide: Store, useValue: { dispatch: jest.fn() } },
                { provide: MatSnackBar, useValue: { open: jest.fn() } },
                {
                    provide: TranslateService,
                    useValue: { instant: (value: string) => value },
                },
                {
                    provide: MAT_DIALOG_DATA,
                    useValue: { type: 'auto', paste },
                },
            ],
        });
        return TestBed.runInInjectionContext(
            () => new AddPlaylistDialogComponent()
        );
    }

    it('opens the Xtream form for one recognized Xtream login', () => {
        const dialog = open(
            'Server: http://iptv.example.test:8080\nUsername: demo\nPassword: secret'
        );

        expect(dialog.method()).toBe('xtream');
        // Going back to auto-detect still shows what was pasted.
        expect(dialog.autoDetectText()).toContain('Username: demo');
    });

    it('opens the URL form for one playlist link', () => {
        const dialog = open('https://lists.example.test/channels.m3u');

        expect(dialog.method()).toBe('url');
    });

    it('stays on auto-detect when nothing is recognized', () => {
        const dialog = open('hello there');

        expect(dialog.method()).toBe('auto');
        expect(dialog.autoDetectText()).toBe('hello there');
    });

    it('stays on auto-detect for the user to pick among several sources', () => {
        const dialog = open(
            [
                'https://one.example.test/a.m3u',
                'https://two.example.test/b.m3u',
            ].join('\n')
        );

        expect(dialog.method()).toBe('auto');
    });
});
