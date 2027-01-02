import { EMPTY } from 'rxjs';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { TranslateModule } from '@ngx-translate/core';
import { DataService, RuntimeCapabilitiesService } from '@iptvnator/services';
import { XtreamConnectionTestService } from '@iptvnator/services/xtream-connection-test';
import {
    StalkerPortalDiscoveryService,
    StalkerSessionService,
} from '@iptvnator/portal/stalker/data-access';
import { AddPlaylistDialogComponent } from './add-playlist-dialog.component';
import { provideImportStore } from './import-store.stub';

const XTREAM_MESSAGE =
    'Server: http://iptv.example.test:8080\nUsername: demo\nPassword: secret';

/**
 * The dialog's paste view, rendered with the real import forms: what a
 * recognized source shows, and what Add does with it.
 */
describe('AddPlaylistDialogComponent with pasted text', () => {
    let fixture: ComponentFixture<AddPlaylistDialogComponent>;
    let dialog: AddPlaylistDialogComponent;
    const store = { dispatch: jest.fn() };
    const dialogRef = { close: jest.fn(), beforeClosed: () => EMPTY };
    const connectionTest = { test: jest.fn() };
    const discovery = { discover: jest.fn() };
    const data = {
        sendIpcEvent: jest.fn(),
        fetchPlaylistDefinition: jest.fn(),
        playlistImportRecovery: jest.fn(),
    };

    const settle = async () => {
        await fixture.whenStable();
        await new Promise((resolve) => setTimeout(resolve));
        await fixture.whenStable();
    };
    const root = () => fixture.nativeElement as HTMLElement;
    const added = () =>
        store.dispatch.mock.calls.map(([action]) => action.playlist);

    async function open(paste: string) {
        jest.clearAllMocks();
        await TestBed.configureTestingModule({
            imports: [
                AddPlaylistDialogComponent,
                TranslateModule.forRoot(),
                NoopAnimationsModule,
            ],
            providers: [
                { provide: StalkerPortalDiscoveryService, useValue: discovery },
                {
                    provide: StalkerSessionService,
                    useValue: { publishImportedSession: jest.fn() },
                },
                {
                    provide: XtreamConnectionTestService,
                    useValue: connectionTest,
                },
                { provide: DataService, useValue: data },
                { provide: MatDialogRef, useValue: dialogRef },
                ...provideImportStore(store),
                { provide: MatSnackBar, useValue: { open: jest.fn() } },
                { provide: MAT_DIALOG_DATA, useValue: { paste } },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { isElectron: true },
                },
            ],
        }).compileComponents();

        fixture = TestBed.createComponent(AddPlaylistDialogComponent);
        fixture.autoDetectChanges();
        dialog = fixture.componentInstance;
        await settle();
    }

    async function pressAdd() {
        root()
            .querySelector<HTMLButtonElement>(
                '[data-test-id="add-source-recognized"]'
            )
            ?.click();
        await settle();
    }

    it('names the recognized source and sends nothing before Add', async () => {
        await open(XTREAM_MESSAGE);

        expect(dialog.method()).toBe('auto');
        expect(dialog.autoImport()?.current()).toEqual(
            expect.objectContaining({ kind: 'xtream', username: 'demo' })
        );
        expect(root().querySelector('app-xtream-code-import')).toBeNull();
        expect(connectionTest.test).not.toHaveBeenCalled();
        expect(store.dispatch).not.toHaveBeenCalled();
    });

    it('tests an Xtream account on Add and stores the active one', async () => {
        await open(XTREAM_MESSAGE);
        connectionTest.test.mockResolvedValue({
            status: 'active',
            serverUrl: 'http://iptv.example.test:8080',
            usedHttpFallback: false,
        });

        await pressAdd();

        // No silent downgrade to HTTP from the paste view.
        expect(connectionTest.test.mock.calls[0][2]).toBe(false);
        expect(added()).toEqual([
            expect.objectContaining({
                title: 'iptv.example.test',
                serverUrl: 'http://iptv.example.test:8080',
                username: 'demo',
                password: 'secret',
            }),
        ]);
        expect(dialogRef.close).toHaveBeenCalled();
    });

    it('stores the source under the name typed on its card', async () => {
        await open(XTREAM_MESSAGE);
        connectionTest.test.mockResolvedValue({
            status: 'active',
            serverUrl: 'http://iptv.example.test:8080',
            usedHttpFallback: false,
        });
        const name = root().querySelector<HTMLInputElement>(
            '[data-test-id="auto-detect-name"]'
        );
        if (name) name.value = 'Living room';
        name?.dispatchEvent(new Event('input'));

        await pressAdd();

        expect(added()[0].title).toBe('Living room');
    });

    it('keeps a failed check on the card and can add the account anyway', async () => {
        await open(XTREAM_MESSAGE);
        connectionTest.test.mockResolvedValue({
            status: 'unavailable',
            serverUrl: 'http://iptv.example.test:8080',
            usedHttpFallback: false,
            failure: { kind: 'connection', canTryHttp: false },
        });

        await pressAdd();

        expect(store.dispatch).not.toHaveBeenCalled();
        expect(dialogRef.close).not.toHaveBeenCalled();
        expect(dialog.pasteView()).toBe(true);
        expect(
            root().querySelector('[data-test-id="auto-detect-status"]')
                ?.textContent
        ).toContain('HOME.XTREAM_PLAYLIST.CONNECTION_TEST.CONNECTION_ERROR');
        // The form that ran the check stays mounted, out of sight.
        expect(root().querySelector<HTMLElement>('.apd-manual')?.hidden).toBe(
            true
        );

        root()
            .querySelector<HTMLButtonElement>(
                '[data-test-id="auto-detect-add-anyway"]'
            )
            ?.click();
        await settle();

        expect(added()).toEqual([
            expect.objectContaining({ username: 'demo', password: 'secret' }),
        ]);
    });

    it('opens the form with the failed check when details are edited', async () => {
        await open(XTREAM_MESSAGE);
        connectionTest.test.mockResolvedValue({
            status: 'inactive',
            serverUrl: 'http://iptv.example.test:8080',
            usedHttpFallback: false,
        });
        await pressAdd();

        root()
            .querySelector<HTMLButtonElement>(
                '[data-test-id="auto-detect-use"]'
            )
            ?.click();
        await settle();

        expect(dialog.pasteView()).toBe(false);
        expect(dialog.method()).toBe('xtream');
        expect(
            root().querySelector('app-xtream-code-import [role="status"]')
                ?.textContent
        ).toContain('HOME.XTREAM_PLAYLIST.CONNECTION_TEST.INACTIVE');
        expect(dialog.xtreamImport()?.form.getRawValue()).toEqual(
            expect.objectContaining({ username: 'demo', password: 'secret' })
        );
    });

    it('drops a failed check when the pasted text changes', async () => {
        await open(XTREAM_MESSAGE);
        connectionTest.test.mockResolvedValue({
            status: 'expired',
            serverUrl: 'http://iptv.example.test:8080',
            usedHttpFallback: false,
        });
        await pressAdd();
        expect(dialog.quickStatus()?.state).toBe('failed');

        dialog
            .autoImport()
            ?.textControl.setValue('https://lists.example.test/channels.m3u');
        await settle();

        expect(dialog.method()).toBe('auto');
        expect(dialog.quickStatus()).toBeNull();
        expect(root().querySelector('app-xtream-code-import')).toBeNull();
    });

    it('shows the form when the detected values cannot be submitted', async () => {
        // Credentials alone: recognized, but without a server to ask.
        await open('Username: demo\nPassword: secret');

        await pressAdd();

        expect(connectionTest.test).not.toHaveBeenCalled();
        expect(dialog.pasteView()).toBe(false);
        expect(dialog.method()).toBe('xtream');
        expect(dialog.xtreamImport()?.form.controls.serverUrl.touched).toBe(
            true
        );
    });

    it('fetches and stores a playlist link on Add', async () => {
        await open('https://lists.example.test/channels.m3u');
        data.fetchPlaylistDefinition.mockResolvedValue({
            _id: 'playlist-1',
            title: 'channels.m3u',
        });

        await pressAdd();

        expect(data.fetchPlaylistDefinition).toHaveBeenCalledWith(
            'https://lists.example.test/channels.m3u',
            undefined,
            expect.anything()
        );
        expect(added()).toEqual([
            expect.objectContaining({ title: 'lists.example.test' }),
        ]);
        expect(dialogRef.close).toHaveBeenCalled();
    });

    it('keeps a playlist link that could not be fetched', async () => {
        await open('https://lists.example.test/channels.m3u');
        data.fetchPlaylistDefinition.mockRejectedValue({ status: 404 });

        await pressAdd();

        expect(store.dispatch).not.toHaveBeenCalled();
        expect(dialog.quickStatus()).toEqual(
            expect.objectContaining({
                state: 'failed',
                messages: [{ key: 'HOME.URL_UPLOAD.ERROR_404' }],
            })
        );
    });

    it('relays a portal refusal on the card', async () => {
        await open(
            'Portal: http://stb.example.test/c/\nMAC: 00:1A:79:12:34:56'
        );
        discovery.discover.mockResolvedValue({
            status: 'auth-rejected',
            error: new Error('refused'),
        });

        await pressAdd();

        expect(discovery.discover).toHaveBeenCalledTimes(1);
        expect(store.dispatch).not.toHaveBeenCalled();
        expect(dialog.quickStatus()?.state).toBe('failed');
        expect(dialog.pasteView()).toBe(true);
    });

    it('adds the form picked of a link that can be read in two ways', async () => {
        const link =
            'http://iptv.example.test/get.php?username=demo&password=secret';
        await open(link);
        data.fetchPlaylistDefinition.mockResolvedValue({ _id: 'playlist-2' });
        expect(dialog.autoImport()?.candidates()).toHaveLength(2);
        expect(dialog.listView()).toBe(false);

        root().querySelectorAll<HTMLButtonElement>('[role="radio"]')[1].click();
        await settle();
        await pressAdd();

        expect(data.fetchPlaylistDefinition.mock.calls[0][0]).toBe(link);
    });

    it('offers the certificate approval beside the failed playlist check', async () => {
        await open('https://lists.example.test/channels.m3u');
        data.fetchPlaylistDefinition.mockRejectedValueOnce(new Error('tls'));
        data.playlistImportRecovery.mockImplementationOnce((_error, retry) => ({
            messageKey: 'TLS_MESSAGE',
            actionKey: 'TLS_ACTION',
            run: retry,
        }));
        await pressAdd();
        const approve = root().querySelector<HTMLButtonElement>(
            '[data-test-id="auto-detect-recovery"]'
        );
        expect(approve?.textContent).toContain('TLS_ACTION');
        expect(dialogRef.close).not.toHaveBeenCalled();

        data.fetchPlaylistDefinition.mockResolvedValue({ _id: 'playlist-3' });
        approve?.click();
        await settle();

        expect(data.fetchPlaylistDefinition).toHaveBeenCalledTimes(2);
        expect(dialogRef.close).toHaveBeenCalled();
    });

    it('shows several sources as a checklist and leaves it on another text', async () => {
        await open(
            [
                'https://one.example.test/a.m3u',
                'http://two.example.test/get.php?username=demo&password=secret',
            ].join('\n')
        );

        expect(dialog.listView()).toBe(true);
        expect(root().querySelectorAll('mat-checkbox')).toHaveLength(3);
        expect(root().textContent).not.toContain('secret');
        expect(
            root().querySelector('[data-test-id="add-source-recognized"]')
        ).toBeNull();
        expect(dialog.showsEpgOption()).toBe(true);

        dialog.autoImport()?.textControl.setValue(XTREAM_MESSAGE);
        await settle();

        expect(dialog.listView()).toBe(false);
        expect(
            root().querySelector('[data-test-id="add-source-recognized"]')
        ).not.toBeNull();
    });

    it('reads a dropped text file as a paste', async () => {
        await open('');
        const file = Object.assign(new File([], 'sources.txt'), {
            text: () => Promise.resolve(XTREAM_MESSAGE),
        });

        await dialog
            .autoImport()
            ?.onFilesDropped([file] as unknown as FileList);
        await settle();

        expect(dialog.method()).toBe('auto');
        expect(dialog.autoImport()?.current()?.kind).toBe('xtream');
    });

    it('keeps the paste in place when nothing is recognized', async () => {
        await open('hello there');

        expect(dialog.method()).toBe('auto');
        expect(dialog.autoImport()?.textControl.value).toBe('hello there');
        expect(
            root().querySelector<HTMLButtonElement>(
                '[data-test-id="add-source-recognized"]'
            )?.disabled
        ).toBe(true);
    });

    it('opens a form by hand and returns to the paste', async () => {
        await open('hello there');

        root()
            .querySelector<HTMLButtonElement>(
                '[data-test-id="add-source-manual-stalker"]'
            )
            ?.click();
        await settle();
        expect(dialog.method()).toBe('stalker');
        expect(root().querySelector('app-auto-import')).toBeNull();

        root()
            .querySelector<HTMLButtonElement>(
                '[data-test-id="add-source-paste"]'
            )
            ?.click();
        await settle();

        expect(dialog.method()).toBe('auto');
        expect(dialog.autoImport()?.textControl.value).toBe('hello there');
    });
});
