import { EMPTY } from 'rxjs';
import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Store } from '@ngrx/store';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { PlaylistActions } from '@iptvnator/m3u-state';
import { StalkerPortalDiscoveryService } from '@iptvnator/portal/stalker/data-access';
import { DataService, RuntimeCapabilitiesService } from '@iptvnator/services';
import { ProviderImportCandidate } from '@iptvnator/shared/interfaces';
import { PlaylistType } from '@iptvnator/playlist/shared/ui';
import { AddPlaylistDialogComponent } from './add-playlist-dialog.component';

type ChildSignalKey =
    | 'urlUpload'
    | 'fileUpload'
    | 'textImport'
    | 'xtreamImport'
    | 'stalkerImport'
    | 'autoImport';

describe('AddPlaylistDialogComponent', () => {
    const fetchedPlaylist = {
        _id: 'fetched',
        title: 'Fetched title',
        importDate: '',
        lastUsage: '',
        count: 0,
        autoRefresh: false,
    };
    let component: AddPlaylistDialogComponent;
    let dataService: {
        sendIpcEvent: jest.Mock;
        fetchPlaylistDefinition: jest.Mock;
    };
    let dialogRef: { close: jest.Mock; beforeClosed: () => typeof EMPTY };
    let store: { dispatch: jest.Mock };

    beforeEach(() => {
        dataService = {
            sendIpcEvent: jest.fn(),
            fetchPlaylistDefinition: jest
                .fn()
                .mockResolvedValue(fetchedPlaylist),
        };
        dialogRef = {
            close: jest.fn(),
            beforeClosed: () => EMPTY,
        };
        store = {
            dispatch: jest.fn(),
        };

        TestBed.configureTestingModule({
            providers: [
                {
                    provide: DataService,
                    useValue: dataService,
                },
                {
                    provide: MatDialogRef,
                    useValue: dialogRef,
                },
                {
                    provide: Store,
                    useValue: store,
                },
                {
                    provide: MatSnackBar,
                    useValue: {
                        open: jest.fn(),
                    },
                },
                {
                    provide: TranslateService,
                    useValue: {
                        instant: jest.fn((value: string) => value),
                    },
                },
                {
                    provide: MAT_DIALOG_DATA,
                    useValue: null,
                },
            ],
        });

        component = TestBed.runInInjectionContext(
            () => new AddPlaylistDialogComponent()
        );
    });

    /**
     * Replaces a read-only `viewChild` signal with a stub that resolves to a
     * minimal structural double of the child component, or to `undefined`
     * while the child is not rendered yet.
     */
    function stubChild(key: ChildSignalKey, child: object | undefined): void {
        Object.defineProperty(component, key, {
            value: jest.fn(() => child),
            configurable: true,
        });
    }

    it('adds a fetched playlist with a trimmed custom title', async () => {
        stubChild('urlUpload', {
            form: {
                valid: true,
                disable: jest.fn(),
                enable: jest.fn(),
                getRawValue: () => ({
                    playlistName: '  My Playlist  ',
                    userAgent: '  IPTVnator-Test/1.0  ',
                    playlistUrl: ' https://example.com/list.m3u ',
                }),
            },
        });

        await component.submitUrlPlaylist();

        expect(dataService.fetchPlaylistDefinition).toHaveBeenCalledWith(
            'https://example.com/list.m3u',
            'IPTVnator-Test/1.0',
            { signal: expect.any(AbortSignal) }
        );
        expect(store.dispatch).toHaveBeenCalledWith(
            PlaylistActions.handleAddingPlaylistByUrl({
                isTemporary: false,
                playlist: {
                    ...fetchedPlaylist,
                    title: 'My Playlist',
                    filename: 'My Playlist',
                },
            })
        );
        expect(dialogRef.close).toHaveBeenCalled();
    });

    it('retains the fetched title when the optional name is blank', async () => {
        stubChild('urlUpload', {
            form: {
                valid: true,
                disable: jest.fn(),
                enable: jest.fn(),
                getRawValue: () => ({
                    playlistName: '   ',
                    userAgent: '   ',
                    playlistUrl: 'https://example.com/list.m3u',
                }),
            },
        });

        await component.submitUrlPlaylist();

        expect(dataService.fetchPlaylistDefinition).toHaveBeenCalledWith(
            'https://example.com/list.m3u',
            undefined,
            { signal: expect.any(AbortSignal) }
        );
        expect(store.dispatch).toHaveBeenCalledWith(
            PlaylistActions.handleAddingPlaylistByUrl({
                isTemporary: false,
                playlist: fetchedPlaylist,
            })
        );
        expect(dialogRef.close).toHaveBeenCalled();
    });

    it('dispatches imported text and closes the dialog', () => {
        component.uploadAsText('#EXTM3U');

        expect(store.dispatch).toHaveBeenCalledWith(
            PlaylistActions.parsePlaylist({
                uploadType: 'TEXT',
                playlist: '#EXTM3U',
                title: 'HOME.IMPORTED_AS_TEXT',
            })
        );
        expect(dialogRef.close).toHaveBeenCalled();
    });

    it('closes the dialog after a successful file import', () => {
        component.onFileImported();

        expect(dialogRef.close).toHaveBeenCalled();
    });

    it('opens on the paste field when no deep-link type is provided', () => {
        // Constructor-injected MAT_DIALOG_DATA is null in this spec setup.
        expect(component.method()).toBe('auto');
        expect(component.pasteView()).toBe(true);
    });

    it.each([
        ['url' as PlaylistType, 'url' as PlaylistType],
        ['file' as PlaylistType, 'file' as PlaylistType],
        ['text' as PlaylistType, 'text' as PlaylistType],
        ['xtream' as PlaylistType, 'xtream' as PlaylistType],
        ['stalker' as PlaylistType, 'stalker' as PlaylistType],
    ])(
        'opens directly on the %s method when MAT_DIALOG_DATA.type === %s (deep-link from rail / shell action)',
        (deepLinkType, expectedMethod) => {
            // Rebuild the component with a deep-link to confirm the
            // flat-method signal honours the legacy { type } payload shape.
            TestBed.resetTestingModule();
            TestBed.configureTestingModule({
                providers: [
                    { provide: DataService, useValue: dataService },
                    { provide: MatDialogRef, useValue: dialogRef },
                    { provide: Store, useValue: store },
                    { provide: MatSnackBar, useValue: { open: jest.fn() } },
                    {
                        provide: TranslateService,
                        useValue: {
                            instant: jest.fn((value: string) => value),
                        },
                    },
                    {
                        provide: MAT_DIALOG_DATA,
                        useValue: { type: deepLinkType },
                    },
                ],
            });
            const deepLinked = TestBed.runInInjectionContext(
                () => new AddPlaylistDialogComponent()
            );

            expect(deepLinked.method()).toBe(expectedMethod);
            expect(deepLinked.playlistType()).toBe(expectedMethod);
        }
    );

    describe('auto-detect candidate handoff', () => {
        const applyPrefill = () =>
            (
                component as unknown as { applyPendingPrefill(): void }
            ).applyPendingPrefill();

        it.each([
            ['xtream', 'xtream'],
            ['stalker', 'stalker'],
            ['m3u-url', 'url'],
            ['m3u-text', 'text'],
        ] as const)(
            'switches to the %s import form for a %s candidate',
            (kind, expectedMethod) => {
                component.onCandidateSelected({
                    kind,
                    confidence: 'high',
                } as ProviderImportCandidate);

                expect(component.method()).toBe(expectedMethod);
            }
        );

        it('prefills the xtream form once the child exists and clears the pending candidate', () => {
            const patchValue = jest.fn();
            stubChild('xtreamImport', { form: { patchValue } });

            component.onCandidateSelected({
                kind: 'xtream',
                confidence: 'high',
                serverUrl: 'http://tv.example.com:8080',
                username: 'alice',
                password: 's3cret',
                suggestedTitle: 'tv.example.com',
            });
            applyPrefill();

            expect(patchValue).toHaveBeenCalledWith({
                title: 'tv.example.com',
                serverUrl: 'http://tv.example.com:8080',
                username: 'alice',
                password: 's3cret',
            });

            // A second run must be a no-op — the candidate was consumed.
            applyPrefill();
            expect(patchValue).toHaveBeenCalledTimes(1);
        });

        it('drops the candidate when the user switches to another method first', () => {
            const patchValue = jest.fn();
            stubChild('xtreamImport', { form: { patchValue } });

            component.onCandidateSelected({
                kind: 'xtream',
                confidence: 'high',
                username: 'alice',
            });
            // The user clicks another tile before the xtream form mounted.
            component.method.set('file');
            applyPrefill();

            // Coming back to the xtream form later must not prefill it.
            component.method.set('xtream');
            applyPrefill();

            expect(patchValue).not.toHaveBeenCalled();
        });

        it('keeps the candidate pending while the target form does not exist yet', () => {
            stubChild('xtreamImport', undefined);
            const patchValue = jest.fn();

            component.onCandidateSelected({
                kind: 'xtream',
                confidence: 'high',
                username: 'alice',
            });
            applyPrefill();

            // Child appears on a later change-detection pass.
            stubChild('xtreamImport', { form: { patchValue } });
            applyPrefill();

            expect(patchValue).toHaveBeenCalledWith(
                expect.objectContaining({ username: 'alice' })
            );
        });

        it('prefills the stalker form including identity fields', () => {
            const patchValue = jest.fn();
            stubChild('stalkerImport', { form: { patchValue } });

            component.onCandidateSelected({
                kind: 'stalker',
                confidence: 'high',
                portalUrl: 'http://stb.example.com/c/',
                macAddress: '00:1A:79:12:34:56',
                serialNumber: 'SN123',
                deviceId1: 'a'.repeat(64),
                deviceId2: 'b'.repeat(64),
                signature1: 'c'.repeat(64),
                signature2: 'd'.repeat(64),
                username: 'stbuser',
                password: 'stbpass',
                suggestedTitle: 'stb.example.com',
            });
            applyPrefill();

            expect(patchValue).toHaveBeenCalledWith({
                title: 'stb.example.com',
                portalUrl: 'http://stb.example.com/c/',
                macAddress: '00:1A:79:12:34:56',
                serialNumber: 'SN123',
                deviceId1: 'a'.repeat(64),
                deviceId2: 'b'.repeat(64),
                signature1: 'c'.repeat(64),
                signature2: 'd'.repeat(64),
                username: 'stbuser',
                password: 'stbpass',
            });
        });

        it('prefills the URL form for an m3u-url candidate', () => {
            const patchValue = jest.fn();
            stubChild('urlUpload', {
                form: { patchValue },
            });

            component.onCandidateSelected({
                kind: 'm3u-url',
                confidence: 'high',
                url: 'https://lists.example.com/main.m3u',
                suggestedTitle: 'lists.example.com',
            });
            applyPrefill();

            expect(patchValue).toHaveBeenCalledWith({
                playlistUrl: 'https://lists.example.com/main.m3u',
                playlistName: 'lists.example.com',
            });
        });

        it('prefills the raw-text form for an m3u-text candidate', () => {
            const patchValue = jest.fn();
            stubChild('textImport', { textForm: { patchValue } });

            component.onCandidateSelected({
                kind: 'm3u-text',
                confidence: 'high',
                text: '#EXTM3U\nhttp://streams.example.com/1.ts',
            });
            applyPrefill();

            expect(patchValue).toHaveBeenCalledWith({
                text: '#EXTM3U\nhttp://streams.example.com/1.ts',
            });
        });
    });

    function selectType(type: PlaylistType): void {
        component.method.set(type);
    }
});

describe('AddPlaylistDialogComponent actions', () => {
    function render(type: PlaylistType) {
        TestBed.configureTestingModule({
            imports: [AddPlaylistDialogComponent, TranslateModule.forRoot()],
            providers: [
                { provide: DataService, useValue: { sendIpcEvent: jest.fn() } },
                {
                    provide: MatDialogRef,
                    useValue: { close: jest.fn(), beforeClosed: () => EMPTY },
                },
                { provide: Store, useValue: { dispatch: jest.fn() } },
                { provide: MatSnackBar, useValue: { open: jest.fn() } },
                { provide: MAT_DIALOG_DATA, useValue: { type } },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { isElectron: true },
                },
                {
                    provide: StalkerPortalDiscoveryService,
                    useValue: { discover: jest.fn() },
                },
            ],
        });
        const fixture = TestBed.createComponent(AddPlaylistDialogComponent);
        fixture.detectChanges();
        return fixture;
    }

    function primaryLabel(root: HTMLElement): string | undefined {
        const buttons = root.querySelectorAll<HTMLButtonElement>(
            '[appDialogFooter] button'
        );
        return buttons[buttons.length - 1]?.textContent?.trim();
    }

    it.each<PlaylistType>(['url', 'text', 'xtream', 'stalker'])(
        'submits the %s form with the shared "Add playlist" label',
        (type) => {
            const fixture = render(type);

            expect(primaryLabel(fixture.nativeElement)).toBe(
                'WORKSPACE.SHELL.ADD_PLAYLIST'
            );
        }
    );

    it('shows a single ellipsis while a Stalker portal validates', () => {
        const fixture = render('stalker');
        fixture.componentInstance.stalkerImport()?.isLoading.set(true);
        fixture.detectChanges();

        expect(primaryLabel(fixture.nativeElement)).toBe(
            'HOME.STALKER_PORTAL.VALIDATING'
        );
    });

    it('offers the three source types and marks the chosen one', () => {
        const fixture = render('file');
        const radios = Array.from(
            (
                fixture.nativeElement as HTMLElement
            ).querySelectorAll<HTMLButtonElement>('[role="radio"]')
        );

        expect(
            radios.map((radio) => [
                radio.textContent?.trim(),
                radio.getAttribute('aria-checked'),
            ])
        ).toEqual([
            ['DIALOGS.SOURCE_KIND.M3U', 'true'],
            ['DIALOGS.SOURCE_KIND.XTREAM', 'false'],
            ['DIALOGS.SOURCE_KIND.STALKER', 'false'],
        ]);
    });

    it('offers the other two ways to hand over an M3U playlist', () => {
        const fixture = render('file');
        const root = fixture.nativeElement as HTMLElement;
        const ways = () =>
            Array.from(root.querySelectorAll('.apd-ways button')).map(
                (button) => button.getAttribute('data-test-id')
            );

        expect(ways()).toEqual(['m3u-way-url', 'm3u-way-text']);
        root.querySelector<HTMLButtonElement>(
            '[data-test-id="m3u-way-text"]'
        )?.click();
        fixture.detectChanges();
        expect(ways()).toEqual(['m3u-way-url', 'm3u-way-file']);

        fixture.componentInstance.selectKind('xtream');
        fixture.detectChanges();
        expect(ways()).toEqual([]);
        fixture.componentInstance.selectKind('m3u');
        expect(fixture.componentInstance.method()).toBe('text');
    });

    it('names the method picker with a translated label', () => {
        const fixture = render('url');
        const group = (fixture.nativeElement as HTMLElement).querySelector(
            '[role="radiogroup"]'
        );

        expect(group?.getAttribute('aria-label')).toBe(
            'HOME.ADD_PLAYLIST.METHOD_GROUP_LABEL'
        );
    });
});
