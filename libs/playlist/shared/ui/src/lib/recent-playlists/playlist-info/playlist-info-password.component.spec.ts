import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Store } from '@ngrx/store';
import { TranslateModule } from '@ngx-translate/core';
import { of, Subject } from 'rxjs';
import { EpgRuntimeBridgeService } from '@iptvnator/epg/data-access';
import {
    DatabaseService,
    PlaylistsService,
    RuntimeCapabilitiesService,
    SettingsStore,
} from '@iptvnator/services';
import { Playlist } from '@iptvnator/shared/interfaces';
import { PlaylistInfoComponent } from './playlist-info.component';
import { STALKER_PLAYLIST_CONNECTION_EDITOR } from './stalker-playlist-connection-editor.token';

/** The edit dialog masks a stored password exactly like the add forms. */
describe('PlaylistInfoComponent password field', () => {
    const base = {
        id: 'playlist-1',
        _id: 'playlist-1',
        title: 'Source',
        count: 0,
        importDate: '2026-04-01T00:00:00.000Z',
        autoRefresh: false,
        username: 'user1',
        password: 'pass1',
    };
    const xtream = {
        ...base,
        serverUrl: 'http://xtream.example:8080',
    } as Playlist & { id: string };
    const stalker = {
        ...base,
        portalUrl: 'http://portal.example/portal.php',
        macAddress: '00:1A:79:00:00:01',
    } as Playlist & { id: string };

    function render(playlist: Playlist & { id: string }) {
        TestBed.configureTestingModule({
            imports: [PlaylistInfoComponent, TranslateModule.forRoot()],
            providers: [
                { provide: MAT_DIALOG_DATA, useValue: playlist },
                {
                    provide: PlaylistsService,
                    useValue: { getPlaylistById: jest.fn(() => of(playlist)) },
                },
                {
                    provide: DatabaseService,
                    useValue: { updateXtreamPlaylistDetails: jest.fn() },
                },
                {
                    provide: EpgRuntimeBridgeService,
                    useValue: { supportsDataManagement: false },
                },
                { provide: Store, useValue: { dispatch: jest.fn() } },
                {
                    provide: SettingsStore,
                    useValue: { getSettings: jest.fn(() => ({ epgUrl: [] })) },
                },
                { provide: MatSnackBar, useValue: { open: jest.fn() } },
                {
                    provide: MatDialogRef,
                    useValue: {
                        beforeClosed: () => new Subject<void>(),
                        close: jest.fn(),
                    },
                },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: {
                        supportsDesktopFileSave: false,
                        supportsXtreamSqliteDataSource: true,
                    },
                },
                { provide: STALKER_PLAYLIST_CONNECTION_EDITOR, useValue: {} },
            ],
        });
        const fixture = TestBed.createComponent(PlaylistInfoComponent);
        fixture.detectChanges();
        return fixture;
    }

    it('rejects invalid Xtream edits before dispatch or Electron persistence', async () => {
        const component = render(xtream).componentInstance;
        component.playlistDetails.patchValue({
            serverUrl: 'not-a-url',
            username: ' ',
            password: '',
        });
        expect(component.playlistDetails.invalid).toBe(true);
        await component.saveChanges(component.playlistDetails.value);
        await component.connectionTest.test();
        expect(TestBed.inject(Store).dispatch).not.toHaveBeenCalled();
        expect(
            TestBed.inject(DatabaseService).updateXtreamPlaylistDetails
        ).not.toHaveBeenCalled();
        expect(TestBed.inject(MatDialogRef).close).not.toHaveBeenCalled();
        expect(TestBed.inject(MatSnackBar).open).not.toHaveBeenCalled();
        expect(component.playlistDetails.get('serverUrl')?.value).toBe(
            'not-a-url'
        );
        expect(component.isSaving()).toBe(false);
    });

    it('shows both required Xtream credential fields when stored values are missing', () => {
        const fixture = render({ ...xtream, username: '', password: '' });
        const root = fixture.nativeElement as HTMLElement;
        expect(
            root.querySelector('input[formcontrolname="username"]')
        ).not.toBeNull();
        expect(
            root.querySelector('input[formcontrolname="password"]')
        ).not.toBeNull();
        expect(fixture.componentInstance.playlistDetails.invalid).toBe(true);
    });

    it('starts blank Stalker identity collapsed and keeps entered values when folded', () => {
        const fixture = render({ ...stalker, username: '', password: '' });
        const details = fixture.nativeElement.querySelector(
            'details'
        ) as HTMLDetailsElement;
        expect(details.open).toBe(false);
        fixture.componentInstance.playlistDetails
            .get('stalkerDeviceId1')
            ?.setValue('PINNED-ID');
        fixture.detectChanges();
        expect(details.open).toBe(true);
        details.open = false;
        fixture.detectChanges();
        expect(
            fixture.componentInstance.playlistDetails.getRawValue()
                .stalkerDeviceId1
        ).toBe('PINNED-ID');
    });

    it.each([
        ['Xtream', xtream],
        ['Stalker', stalker],
    ])(
        'labels every %s text field from above, without Material form fields',
        async (_, playlist) => {
            const fixture = render(playlist);
            await fixture.whenStable();
            fixture.detectChanges();
            const root = fixture.nativeElement as HTMLElement;
            const inputs = Array.from(
                root.querySelectorAll<HTMLInputElement>(
                    'input.app-field__control'
                )
            );

            expect(root.querySelector('mat-form-field')).toBeNull();
            expect(inputs.length).toBeGreaterThan(3);
            for (const input of inputs) {
                const label = root.querySelector(`label[for="${input.id}"]`);
                expect(label?.closest('app-field')).toBe(
                    input.closest('app-field')
                );
            }
            // Username and password share one row, as in the add forms.
            expect(
                root
                    .querySelector('input[formcontrolname="username"]')
                    ?.closest('.app-field-row')
            ).toBe(
                root
                    .querySelector('input[formcontrolname="password"]')
                    ?.closest('.app-field-row')
            );
        }
    );

    it.each([
        ['Xtream', xtream],
        ['Stalker', stalker],
    ])(
        'masks a stored %s password until it is revealed',
        async (_, playlist) => {
            const fixture = render(playlist);
            await fixture.whenStable();
            fixture.detectChanges();
            const root = fixture.nativeElement as HTMLElement;
            const password = root.querySelector(
                'input[formcontrolname="password"]'
            ) as HTMLInputElement;
            const toggle = password
                .closest('app-field')
                ?.querySelector('button') as HTMLButtonElement;

            expect(password.value).toBe('pass1');
            expect(password.type).toBe('password');
            expect(toggle.type).toBe('button');
            expect(toggle.getAttribute('aria-label')).toBe(
                'HOME.SHOW_PASSWORD'
            );
            expect(toggle.getAttribute('aria-pressed')).toBe('false');

            toggle.click();
            fixture.detectChanges();

            expect(password.type).toBe('text');
            expect(toggle.getAttribute('aria-pressed')).toBe('true');
            // A toggle never submits the edit form it sits in.
            expect(fixture.componentInstance.isSaving()).toBe(false);
        }
    );
});
