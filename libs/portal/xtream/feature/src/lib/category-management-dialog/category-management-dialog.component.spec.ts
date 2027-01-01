import { toObservable } from '@angular/core/rxjs-interop';
import { firstValueFrom, filter, of } from 'rxjs';
import { signal } from '@angular/core';
import { LazySnackBar } from '@iptvnator/services/lazy-snack-bar';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import {
    CategoryEditorComponent,
    CategoryEditorRow,
} from '@iptvnator/ui/components';
import {
    MAT_DIALOG_DATA,
    MatDialogRef,
    MatDialogState,
} from '@angular/material/dialog';
import { TranslateModule } from '@ngx-translate/core';
import { XTREAM_DATA_SOURCE } from '@iptvnator/portal/xtream/data-access';
import {
    DatabaseService,
    ParentalLockService,
    PlaylistsService,
    RuntimeCapabilitiesService,
    SourceActivityService,
    XtreamPendingRestoreService,
    XCategoryFromDb,
} from '@iptvnator/services';
import { setActivePersonalScope } from '@iptvnator/services/profiles/active-scope';
import { CategorySelectionService } from '@iptvnator/services/category-selection';
import {
    invalidateSourceVerification,
    sourceConnection,
} from '@iptvnator/services/source-sync/connection';
import type { CategorySelectionSnapshot } from '@iptvnator/shared/interfaces/category-selection';
import { XtreamDeferredCatalogRestoreService } from '@iptvnator/services/xtream-catalog-restore';
import {
    CategoryManagementDialogComponent,
    CategoryManagementDialogData,
} from './category-management-dialog.component';

jest.mock('@iptvnator/services/source-sync/connection', () => ({
    ...jest.requireActual('@iptvnator/services/source-sync/connection'),
    sourceConnection: jest.fn(),
}));

const ERROR_TOAST = expect.objectContaining({
    politeness: 'assertive',
    panelClass: expect.arrayContaining(['app-notification--error']),
});

// Local database IDs deliberately differ from provider IDs.
const categories: XCategoryFromDb[] = [
    { id: 11, xtream_id: 101, name: 'FR News', hidden: false },
    { id: 12, xtream_id: 102, name: 'FR Sports', hidden: true },
    { id: 13, xtream_id: 103, name: 'DE News', hidden: false },
    { id: 14, xtream_id: 104, name: 'DE Sports', hidden: true },
].map((category) => ({
    ...category,
    playlist_id: 'mock-playlist',
    type: 'live',
    locked: false,
}));

describe('CategoryManagementDialogComponent', () => {
    let fixture: ComponentFixture<CategoryManagementDialogComponent>;
    let component: CategoryManagementDialogComponent;
    let editor: CategoryEditorComponent<CategoryEditorRow>;
    const linkedSelection = {
        read: jest.fn(),
        save: jest.fn(),
        supports: jest.fn(),
    };
    const playlists = { getAllPlaylists: jest.fn() };
    const db = {
        updateCategoryVisibility: jest.fn(),
    };
    const dataSource = {
        getAllCategories: jest.fn(),
    };
    const dialogRef = {
        close: jest.fn(),
        getState: jest.fn(),
    };
    const snackBar = { open: jest.fn().mockResolvedValue(null) };
    const parentalLock = {
        enabled: signal(false),
        active: signal(false),
        lockedXtreamIds: jest.fn(() => [] as number[]),
        setXtreamLocks: jest.fn(),
        ensureLocksReadable: jest.fn(async () => true),
    };
    const isCurrent = jest.fn(() => true);
    const data: CategoryManagementDialogData = {
        isCurrent,
        playlistId: 'mock-playlist',
        contentType: 'live',
        itemCounts: new Map(),
    };

    /** The browser path stores choices by provider ID. */
    async function createDialog(supportsVisibility: boolean): Promise<void> {
        await TestBed.configureTestingModule({
            imports: [
                CategoryManagementDialogComponent,
                TranslateModule.forRoot(),
            ],
            providers: [
                { provide: DatabaseService, useValue: db },
                { provide: PlaylistsService, useValue: playlists },
                {
                    provide: CategorySelectionService,
                    useValue: linkedSelection,
                },
                { provide: XTREAM_DATA_SOURCE, useValue: dataSource },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: {
                        supportsXtreamSqliteDataSource: supportsVisibility,
                    },
                },
                { provide: MatDialogRef, useValue: dialogRef },
                { provide: MAT_DIALOG_DATA, useValue: data },
                { provide: ParentalLockService, useValue: parentalLock },
                { provide: LazySnackBar, useValue: snackBar },
            ],
        }).compileComponents();
        fixture = TestBed.createComponent(CategoryManagementDialogComponent);
        component = fixture.componentInstance;
        editor = fixture.debugElement.query(
            By.directive(CategoryEditorComponent)
        ).componentInstance;
        const loaded = TestBed.runInInjectionContext(() =>
            firstValueFrom(
                toObservable(component.isLoading).pipe(
                    filter((loading) => !loading)
                )
            )
        );
        fixture.detectChanges();
        await loaded;
        await fixture.whenStable();
        fixture.detectChanges();
    }

    beforeEach(async () => {
        jest.clearAllMocks();
        isCurrent.mockReturnValue(true);
        (sourceConnection as jest.Mock).mockReturnValue(null);
        linkedSelection.read.mockReset();
        linkedSelection.save.mockReset();
        dialogRef.getState.mockReturnValue(MatDialogState.OPEN);
        dataSource.getAllCategories.mockResolvedValue(categories);
        localStorage.removeItem('xtream-category-visibility:mock-playlist');
        db.updateCategoryVisibility.mockResolvedValue(true);
        parentalLock.enabled.set(false);
        parentalLock.active.set(false);
        parentalLock.setXtreamLocks.mockResolvedValue(true);
        data.contentType = 'live';
        await createDialog(true);
    });

    function selectedIds() {
        return component
            .categories()
            .filter((c) => c.selected)
            .map((c) => c.id);
    }

    function bulkButtons(): HTMLButtonElement[] {
        fixture.detectChanges();
        return Array.from(
            fixture.nativeElement.querySelectorAll('.bulk-actions button')
        );
    }

    async function openLinked(
        rows: XCategoryFromDb[],
        cached = false,
        scope: CategorySelectionSnapshot['address']['scope'] = 'shared',
        fresh = false
    ) {
        TestBed.resetTestingModule();
        dialogRef.close.mockClear();
        (sourceConnection as jest.Mock).mockReturnValue({
            instanceId: 'nas',
            apiUrl: 'https://example.test',
        });
        const snapshot: CategorySelectionSnapshot = {
            version: 1,
            address: {
                instanceId: 'nas',
                sourceId: 'mock-playlist',
                sourceIncarnation: 'inc',
                provider: 'xtream',
                section: data.contentType === 'vod' ? 'movie' : 'live',
                scope,
            },
            baseline: {
                revision: fresh ? 0 : 1,
                defaultEnabled: true,
                choices: fresh ? [] : [{ categoryId: '007', enabled: false }],
            },
            overrides:
                scope === 'shared'
                    ? null
                    : { revision: fresh ? 0 : 1, choices: [] },
            etag: '"raw"',
        };
        setActivePersonalScope(scope);
        linkedSelection.read.mockResolvedValue(snapshot);
        linkedSelection.save.mockResolvedValue(snapshot);
        dataSource.getAllCategories.mockResolvedValue(rows);
        await createDialog(cached);
        return snapshot;
    }

    afterEach(() => {
        setActivePersonalScope('shared');
    });

    it('edits a linked desktop profile when every cached category has an exact provider key', async () => {
        data.contentType = 'vod';
        const snapshot = await openLinked(
            [
                {
                    ...categories[0],
                    type: 'movies',
                    xtream_id: 7,
                    rawCategoryId: '007',
                },
            ],
            true,
            'profile:aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
        );
        expect(linkedSelection.read).toHaveBeenCalledWith(
            { sourceId: data.playlistId, provider: 'xtream', section: 'movie' },
            true
        );
        expect(component.subtitle()).toBe(
            'XTREAM.CATEGORY_MANAGEMENT.PROFILE_SELECTION'
        );
        expect(component.categories()[0].selected).toBe(false);
        editor.selectAll();
        await component.save();
        expect(linkedSelection.save).toHaveBeenCalledWith(snapshot, {
            sourceIncarnation: 'inc',
            changes: [{ categoryId: '007', enabled: true }],
        });
        expect(db.updateCategoryVisibility).not.toHaveBeenCalled();
        expect(dialogRef.close).toHaveBeenCalledWith({
            remoteSelectionSaved: true,
        });
    });

    it('does not save a linked draft with no categories', async () => {
        await openLinked(
            [],
            false,
            'profile:aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
        );
        await component.save();
        expect(linkedSelection.save).not.toHaveBeenCalled();
        expect(dialogRef.close).not.toHaveBeenCalled();
    });

    it('closes the editor when server support is unresolved without writing local preferences', async () => {
        linkedSelection.read.mockRejectedValueOnce(new Error('Offline'));
        await openLinked([categories[0]]);
        expect(snackBar.open).toHaveBeenCalledWith(
            'PORTALS.CATALOG_LOAD_ERROR.TITLE',
            'CLOSE',
            ERROR_TOAST
        );
        expect(dialogRef.close).toHaveBeenCalledWith(false);
        await component.save();
        expect(linkedSelection.save).not.toHaveBeenCalled();
        expect(
            localStorage.getItem('xtream-category-visibility:mock-playlist')
        ).toBeNull();
    });

    it('keeps unsaved choices after a disconnection without updating the local sidecar', async () => {
        await openLinked([categories[0]]);
        editor.deselectAll();
        (sourceConnection as jest.Mock).mockReturnValue(null);
        await component.save();
        expect(snackBar.open).toHaveBeenCalledWith(
            'XTREAM.CATEGORY_MANAGEMENT.SAVE_FAILED',
            'CLOSE',
            ERROR_TOAST
        );
        expect(linkedSelection.save).not.toHaveBeenCalled();
        expect(dialogRef.close).not.toHaveBeenCalled();
        expect(component.isSaving()).toBe(false);
        expect(selectedIds()).toEqual([]);
        expect(
            localStorage.getItem('xtream-category-visibility:mock-playlist')
        ).toBeNull();
    });

    it('refuses a stale draft when a profile changes and switches back before Save', async () => {
        await openLinked([categories[0]]);
        editor.deselectAll();
        setActivePersonalScope('profile:aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
        setActivePersonalScope('shared');
        await component.save();
        expect(linkedSelection.save).not.toHaveBeenCalled();
        expect(dialogRef.close).not.toHaveBeenCalled();
    });

    it('discards a linked desktop save queued across a change of source', async () => {
        await openLinked([{ ...categories[0], rawCategoryId: '101' }], true);
        const release = TestBed.inject(SourceActivityService).begin([
            data.playlistId,
        ]);
        editor.deselectAll();
        const saving = component.save();
        isCurrent.mockReturnValue(false);
        release();
        await saving;
        expect(linkedSelection.save).not.toHaveBeenCalled();
        expect(db.updateCategoryVisibility).not.toHaveBeenCalled();
        expect(dialogRef.close).toHaveBeenCalledWith(false);
    });

    it('drops the local lock draft if a source changes while the server saves', async () => {
        parentalLock.enabled.set(true);
        const snapshot = await openLinked([categories[0]]);
        editor.deselectAll();
        linkedSelection.save.mockImplementationOnce(async () => {
            isCurrent.mockReturnValue(false);
            return snapshot;
        });
        await component.save();
        expect(linkedSelection.save).toHaveBeenCalledTimes(1);
        expect(parentalLock.setXtreamLocks).not.toHaveBeenCalled();
        expect(dialogRef.close).toHaveBeenCalledWith(false);
    });

    it('sends one patch for repeated Save and ignores a relocked editor', async () => {
        const snapshot = await openLinked([categories[0]]);
        expect(component.subtitle()).toBe(
            'XTREAM.CATEGORY_MANAGEMENT.SHARED_SELECTION'
        );
        editor.deselectAll();
        parentalLock.active.set(true);
        await component.save();
        expect(linkedSelection.save).not.toHaveBeenCalled();
        parentalLock.active.set(false);
        await Promise.all([component.save(), component.save()]);
        expect(linkedSelection.save).toHaveBeenCalledTimes(1);
        expect(linkedSelection.save).toHaveBeenCalledWith(snapshot, {
            sourceIncarnation: 'inc',
            changes: [{ categoryId: '101', enabled: false }],
        });
    });

    it('saves the uniquely known raw provider key, not its numeric alias', async () => {
        const snapshot = await openLinked([
            { ...categories[0], id: 7, xtream_id: 7, rawCategoryId: '007' },
        ]);
        expect(component.categories()[0].selected).toBe(false);
        editor.toggleCategory(component.categories()[0]);
        await component.save();
        expect(linkedSelection.save).toHaveBeenCalledWith(snapshot, {
            sourceIncarnation: 'inc',
            changes: [{ categoryId: '007', enabled: true }],
        });
        expect(db.updateCategoryVisibility).not.toHaveBeenCalled();
    });
    it('opens the desktop editor with witnessed exact identity and saves the server selection only', async () => {
        const snapshot = await openLinked(
            [{ ...categories[0], id: 7, xtream_id: 7, rawCategoryId: '007' }],
            true
        );
        expect(dialogRef.close).not.toHaveBeenCalledWith(false);
        expect(component.categories()[0].selected).toBe(false);
        editor.toggleCategory(component.categories()[0]);
        await component.save();
        expect(linkedSelection.save).toHaveBeenCalledWith(snapshot, {
            sourceIncarnation: 'inc',
            changes: [{ categoryId: '007', enabled: true }],
        });
        expect(db.updateCategoryVisibility).not.toHaveBeenCalled();
    });
    it('keeps new profiles on the server baseline and excludes device-wide import', async () => {
        await openLinked(
            [{ ...categories[0], rawCategoryId: '101', hidden: true }],
            true,
            'profile:aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
            true
        );
        expect(component.categories()[0].selected).toBe(true);
        expect(component.canImportDefaults()).toBe(false);
        await component.importExistingDefaults();
        expect(playlists.getAllPlaylists).not.toHaveBeenCalled();
        expect(linkedSelection.save).not.toHaveBeenCalled();
    });

    it('preserves a dirty category draft instead of importing over it', async () => {
        await openLinked([{ ...categories[0], rawCategoryId: '101' }], true);
        editor.deselectAll();
        expect(component.canImportDefaults()).toBe(false);
        await component.importExistingDefaults();
        expect(playlists.getAllPlaylists).not.toHaveBeenCalled();
        expect(linkedSelection.save).not.toHaveBeenCalled();
        editor.selectAll();
        expect(component.canImportDefaults()).toBe(true);
    });

    it.each(['profile', 'connection', 'verification', 'repointed', 'removed'])(
        'refuses a stale import when the editor owner changes (%s)',
        async (reason) => {
            const row = { ...categories[0], rawCategoryId: '101' };
            const original = await openLinked([row], true, 'shared', true);
            playlists.getAllPlaylists.mockReturnValue(
                of([
                    { _id: 'mock-playlist', serverUrl: 'https://example.test' },
                    { _id: 'other', serverUrl: 'https://example.test' },
                ])
            );
            linkedSelection.supports.mockImplementation(
                (id) => reason !== 'removed' || id !== 'mock-playlist'
            );
            linkedSelection.read.mockImplementation(async (target) => ({
                ...original,
                address: {
                    ...original.address,
                    ...target,
                    sourceIncarnation: reason === 'repointed' ? 'new' : 'inc',
                },
            }));
            if (reason === 'profile') {
                setActivePersonalScope(
                    'profile:aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
                );
                setActivePersonalScope('shared');
            } else if (reason === 'connection') {
                (sourceConnection as jest.Mock).mockReturnValue({
                    instanceId: 'nas',
                    apiUrl: 'https://replacement.test',
                });
            } else if (reason === 'verification')
                invalidateSourceVerification();

            await component.importExistingDefaults();
            expect(component.importReview()).toBeNull();
            expect(linkedSelection.save).not.toHaveBeenCalled();
            expect(dialogRef.close).toHaveBeenCalledWith(false);
        }
    );

    it('explicitly imports all witnessed linked Xtream source defaults, without replacing existing server selections', async () => {
        const row = {
            ...categories[0],
            id: 7,
            xtream_id: 7,
            rawCategoryId: '007',
            hidden: true,
        };
        const existing = await openLinked([row], true);
        expect(linkedSelection.save).not.toHaveBeenCalled();
        playlists.getAllPlaylists.mockReturnValue(
            of([
                {
                    _id: 'mock-playlist',
                    serverUrl: 'https://synthetic.invalid',
                },
                { _id: 'second', serverUrl: 'https://synthetic.invalid' },
                { _id: 'local', serverUrl: 'https://synthetic.invalid' },
            ])
        );
        linkedSelection.supports.mockImplementation((id) => id !== 'local');
        linkedSelection.read.mockImplementation(async (target) => ({
            ...existing,
            address: { ...existing.address, ...target },
            baseline:
                target.sourceId === 'mock-playlist' && target.section === 'live'
                    ? existing.baseline
                    : { revision: 0, defaultEnabled: true, choices: [] },
        }));
        dataSource.getAllCategories.mockImplementation(async (id, type) =>
            id === 'second' && type === 'series'
                ? []
                : [{ ...row, playlist_id: id, type }]
        );
        const button = fixture.nativeElement.querySelector(
            '[data-test-id="import-existing-category-defaults"]'
        );
        expect(button).not.toBeNull();
        button.click();
        await fixture.whenStable();
        expect(linkedSelection.save).not.toHaveBeenCalled();
        expect(component.importReview()).toMatchObject({
            sources: 2,
            sections: 4,
            linkedSections: 4,
        });
        await component.save();
        expect(linkedSelection.save).not.toHaveBeenCalled();
        fixture.detectChanges();
        const review = fixture.nativeElement.querySelector(
            '[data-test-id="category-import-review"]'
        );
        expect(review.textContent).toContain('IMPORT_REVIEW_SCOPE');
        expect(review.textContent).not.toContain('IMPORT_REVIEW_COUNTS');
        fixture.nativeElement
            .querySelector('[data-test-id="import-existing-category-defaults"]')
            .click();
        await fixture.whenStable();
        expect(linkedSelection.save).toHaveBeenCalledTimes(4);
        for (const [snapshot, patch] of linkedSelection.save.mock.calls) {
            expect(snapshot.baseline.revision).toBe(0);
            expect(patch).toEqual({
                sourceIncarnation: 'inc',
                defaultEnabled: true,
                changes: [{ categoryId: '007', enabled: false }],
            });
        }
        expect(db.updateCategoryVisibility).not.toHaveBeenCalled();
        expect(parentalLock.setXtreamLocks).not.toHaveBeenCalled();
        expect(dialogRef.close).toHaveBeenCalledWith({
            remoteSelectionSaved: true,
        });
    });

    it('imports the old standalone hidden choice using the fresh exact linked witness, not the linked default', async () => {
        const row = {
            ...categories[0],
            id: 7,
            xtream_id: 7,
            rawCategoryId: '007',
            name: 'French',
            hidden: false,
        };
        const enabled = {
            ...row,
            id: 8,
            xtream_id: 8,
            rawCategoryId: '008',
            name: 'English',
        };
        const renamed = {
            ...row,
            id: 9,
            xtream_id: 9,
            rawCategoryId: '009',
            name: 'Changed',
        };
        const fresh = {
            ...row,
            id: 10,
            xtream_id: 10,
            rawCategoryId: '010',
            name: 'New',
        };
        let inventory = [row, enabled, renamed, fresh];
        const existing = await openLinked([row], true);
        playlists.getAllPlaylists.mockReturnValue(
            of([
                {
                    _id: 'mock-playlist',
                    serverUrl: 'https://synthetic.invalid',
                },
            ])
        );
        linkedSelection.supports.mockReturnValue(true);
        linkedSelection.read.mockImplementation(async (target) => ({
            ...existing,
            address: { ...existing.address, ...target },
            baseline: { revision: 0, defaultEnabled: true, choices: [] },
        }));
        dataSource.getAllCategories.mockImplementation(
            async (_id, type, force) =>
                type === 'live' && force ? inventory : []
        );
        const readLegacy = jest.fn(async (_id, type) =>
            type === 'live'
                ? [
                      {
                          xtreamId: 7,
                          name: 'French',
                          rawCategoryId: null,
                          hidden: true,
                      },
                      {
                          xtreamId: 8,
                          name: 'English',
                          rawCategoryId: null,
                          hidden: false,
                      },
                      {
                          xtreamId: 9,
                          name: 'Before',
                          rawCategoryId: null,
                          hidden: false,
                      },
                      {
                          xtreamId: 11,
                          name: 'Removed',
                          rawCategoryId: null,
                          hidden: false,
                      },
                  ]
                : null
        );
        const previous = Object.getOwnPropertyDescriptor(window, 'electron');
        Object.defineProperty(window, 'electron', {
            configurable: true,
            value: { dbReadStandaloneCategorySelection: readLegacy },
        });
        try {
            await component.importExistingDefaults();
            expect(readLegacy).toHaveBeenCalledWith(
                'mock-playlist',
                'live',
                'nas'
            );
            expect(dataSource.getAllCategories).toHaveBeenCalledWith(
                'mock-playlist',
                'live',
                true
            );
            expect(linkedSelection.save).not.toHaveBeenCalled();
            expect(component.importReview()).toEqual({
                sources: 1,
                sections: 1,
                verified: 2,
                enabled: 1,
                unavailable: 2,
                unverifiedCurrent: 2,
                linkedSections: 0,
            });
            fixture.detectChanges();
            expect(
                fixture.nativeElement.querySelector(
                    '[data-test-id="category-import-review"]'
                ).textContent
            ).toContain('IMPORT_REVIEW_COUNTS');
            expect(
                fixture.nativeElement.querySelector(
                    '[data-test-id="import-existing-category-defaults"]'
                ).textContent
            ).toContain('IMPORT_CONFIRM_VERIFIED');
            // A changed freshly fetched inventory requires a fresh preview, not a write.
            inventory = [
                ...inventory,
                { ...fresh, id: 12, xtream_id: 12, rawCategoryId: '012' },
            ];
            await component.importExistingDefaults();
            expect(linkedSelection.save).not.toHaveBeenCalled();
            expect(component.importReview()?.unverifiedCurrent).toBe(3);
            fixture.detectChanges();
            fixture.nativeElement
                .querySelector(
                    '[data-test-id="import-existing-category-defaults"]'
                )
                .click();
            await fixture.whenStable();
            expect(linkedSelection.save).toHaveBeenCalledTimes(1);
            expect(dialogRef.close).toHaveBeenCalledWith({
                remoteSelectionSaved: true,
            });
            expect(linkedSelection.save.mock.calls[0][1]).toEqual({
                sourceIncarnation: 'inc',
                defaultEnabled: false,
                changes: [{ categoryId: '008', enabled: true }],
            });
        } finally {
            if (previous) Object.defineProperty(window, 'electron', previous);
            else Reflect.deleteProperty(window, 'electron');
        }
    });

    it('refuses import when the source-selection editor is superseded during preflight', async () => {
        const row = {
            ...categories[0],
            id: 7,
            xtream_id: 7,
            rawCategoryId: '007',
        };
        const existing = await openLinked([row], true);
        playlists.getAllPlaylists.mockReturnValue(
            of([
                {
                    _id: 'mock-playlist',
                    serverUrl: 'https://synthetic.invalid',
                },
            ])
        );
        linkedSelection.supports.mockReturnValue(true);
        linkedSelection.read.mockImplementation(async (target) => ({
            ...existing,
            address: { ...existing.address, ...target },
            baseline: { revision: 0, defaultEnabled: true, choices: [] },
        }));
        dataSource.getAllCategories.mockImplementation(async () => {
            isCurrent.mockReturnValue(false);
            return [row];
        });
        await component.importExistingDefaults();
        expect(linkedSelection.save).not.toHaveBeenCalled();
        expect(dialogRef.close).toHaveBeenCalledWith(false);
    });

    it('reports partial import after a stale revision and never retries or writes later sections', async () => {
        const row = {
            ...categories[0],
            id: 7,
            xtream_id: 7,
            rawCategoryId: '007',
            hidden: true,
        };
        const existing = await openLinked([row], true);
        playlists.getAllPlaylists.mockReturnValue(
            of([
                {
                    _id: 'mock-playlist',
                    serverUrl: 'https://synthetic.invalid',
                },
            ])
        );
        linkedSelection.supports.mockReturnValue(true);
        linkedSelection.read.mockImplementation(async (target) => ({
            ...existing,
            address: { ...existing.address, ...target },
            baseline: { revision: 0, defaultEnabled: true, choices: [] },
        }));
        dataSource.getAllCategories.mockResolvedValue([row]);
        linkedSelection.save
            .mockResolvedValueOnce(existing)
            .mockRejectedValueOnce(new Error('412'));
        await component.importExistingDefaults();
        expect(linkedSelection.save).not.toHaveBeenCalled();
        await component.importExistingDefaults();
        expect(linkedSelection.save).toHaveBeenCalledTimes(2);
        expect(dialogRef.close).toHaveBeenCalledWith({
            remoteSelectionSaved: true,
        });
        expect(db.updateCategoryVisibility).not.toHaveBeenCalled();
    });

    it('refuses ambiguous or missing raw IDs before any source-default import writes', async () => {
        const row = {
            ...categories[0],
            id: 7,
            xtream_id: 7,
            rawCategoryId: '007',
            hidden: true,
        };
        const existing = await openLinked([row], true);
        playlists.getAllPlaylists.mockReturnValue(
            of([
                {
                    _id: 'mock-playlist',
                    serverUrl: 'https://synthetic.invalid',
                },
            ])
        );
        linkedSelection.supports.mockReturnValue(true);
        linkedSelection.read.mockImplementation(async (target) => ({
            ...existing,
            address: { ...existing.address, ...target },
            baseline: { revision: 0, defaultEnabled: true, choices: [] },
        }));
        dataSource.getAllCategories.mockImplementation(async (_id, type) =>
            type === 'series' ? [{ ...row, rawCategoryId: null }] : [row]
        );
        await component.importExistingDefaults();
        expect(linkedSelection.save).not.toHaveBeenCalled();
        expect(dialogRef.close).toHaveBeenCalledWith(false);
    });

    it('refuses a linked cached Electron editor until original provider identity is witnessed', async () => {
        await openLinked(
            [{ ...categories[1], rawCategoryId: '102' }, categories[0]],
            true
        );
        expect(snackBar.open).toHaveBeenCalledWith(
            'XTREAM.CATEGORY_MANAGEMENT.RAW_ID_UNAVAILABLE',
            'CLOSE',
            ERROR_TOAST
        );
        expect(dialogRef.close).toHaveBeenCalledWith(false);
        await component.save();
        expect(linkedSelection.save).not.toHaveBeenCalled();
        expect(db.updateCategoryVisibility).not.toHaveBeenCalled();
    });

    it('refuses editing distinct raw provider keys collapsed into one legacy numeric lock ID', async () => {
        await openLinked([
            { ...categories[0], id: 7, xtream_id: 7, rawCategoryId: '007' },
            { ...categories[1], id: 7, xtream_id: 7 },
        ]);
        expect(snackBar.open).toHaveBeenCalledWith(
            'XTREAM.CATEGORY_MANAGEMENT.RAW_ID_UNAVAILABLE',
            'CLOSE',
            ERROR_TOAST
        );
        expect(dialogRef.close).toHaveBeenCalledWith(false);
        await component.save();
        expect(linkedSelection.save).not.toHaveBeenCalled();
        expect(db.updateCategoryVisibility).not.toHaveBeenCalled();
    });

    it('hides the header close while a save is in flight, so the caller always gets a result', () => {
        const headerClose = () =>
            (fixture.nativeElement as HTMLElement).querySelector(
                '.app-dialog__close'
            );
        expect(headerClose()).not.toBeNull();

        component.isSaving.set(true);
        fixture.detectChanges();

        expect(headerClose()).toBeNull();
    });

    it('selects only matches and preserves both states outside the filter', () => {
        editor.searchTerm.set('fr');
        editor.selectAll();
        expect(selectedIds()).toEqual([11, 12, 13]);
        editor.clearSearch();
        expect(selectedIds()).toEqual([11, 12, 13]);
    });

    it('deselects only matches and keeps edits when the filter changes', () => {
        editor.searchTerm.set('FR');
        editor.deselectAll();
        expect(selectedIds()).toEqual([13]);
        editor.searchTerm.set('DE');
        editor.selectAll();
        expect(selectedIds()).toEqual([13, 14]);
        editor.clearSearch();
        expect(selectedIds()).toEqual([13, 14]);
    });

    it('uses the matching group for action states and the whole list for the counter', () => {
        editor.searchTerm.set('FR');
        expect(bulkButtons().map((button) => button.disabled)).toEqual([
            false,
            false,
        ]);
        editor.selectAll();
        expect(bulkButtons().map((button) => button.disabled)).toEqual([
            true,
            false,
        ]);
        expect(editor.selectedCount()).toBe(3);
        expect(editor.totalCount()).toBe(4);
        editor.deselectAll();
        expect(bulkButtons().map((button) => button.disabled)).toEqual([
            false,
            true,
        ]);
        expect(editor.selectedCount()).toBe(1);
        expect(bulkButtons()[0].textContent).toContain('SELECT_FILTERED');
        expect(bulkButtons()[1].textContent).toContain('DESELECT_FILTERED');
    });

    it('disables both actions with no matches and leaves every selection intact', () => {
        editor.searchTerm.set('no matches');
        expect(bulkButtons().map((button) => button.disabled)).toEqual([
            true,
            true,
        ]);
        expect(
            fixture.nativeElement.querySelector('.empty-message').textContent
        ).toContain('NO_RESULTS');
        editor.selectAll();
        editor.deselectAll();
        expect(selectedIds()).toEqual([11, 13]);
    });

    it('applies bulk actions to the entire list with an empty filter', () => {
        editor.selectAll();
        expect(selectedIds()).toEqual([11, 12, 13, 14]);
        expect(bulkButtons()[0].disabled).toBe(true);
        editor.deselectAll();
        expect(selectedIds()).toEqual([]);
        expect(bulkButtons()[1].disabled).toBe(true);
        expect(bulkButtons()[0].textContent).toContain('SELECT_ALL');
    });

    it('disables both actions for an empty catalog', () => {
        component.categories.set([]);
        expect(bulkButtons().map((button) => button.disabled)).toEqual([
            true,
            true,
        ]);
    });

    it('renders the actual partial selection as individually checked categories', () => {
        editor.searchTerm.set('FR');
        fixture.detectChanges();
        const checkboxes: HTMLInputElement[] = Array.from(
            fixture.nativeElement.querySelectorAll('mat-checkbox input')
        );
        expect(checkboxes.map((checkbox) => checkbox.checked)).toEqual([
            true,
            false,
        ]);
        checkboxes[1].click();
        fixture.detectChanges();
        expect(selectedIds()).toEqual([11, 12, 13]);
        expect(bulkButtons()[0].disabled).toBe(true);
    });

    it('saves only changed categories using local IDs even while filtered', async () => {
        editor.searchTerm.set('FR');
        editor.deselectAll();
        await component.save();
        expect(db.updateCategoryVisibility.mock.calls).toEqual([
            [[11], true, true],
        ]);
        expect(dialogRef.close).toHaveBeenCalledWith(true);
    });

    it('skips visibility DB writes when no category selection changed', async () => {
        await component.save();
        expect(db.updateCategoryVisibility).not.toHaveBeenCalled();
        expect(dialogRef.close).toHaveBeenCalledWith(true);
    });

    it('updates baseline after a partial write so retrying a reverted toggle persists', async () => {
        // Initial: [11: visible, 12: hidden, 13: visible, 14: hidden]
        const checkboxes = (): HTMLInputElement[] =>
            Array.from(
                fixture.nativeElement.querySelectorAll('mat-checkbox input')
            );
        checkboxes()[0].click(); // hide 11
        checkboxes()[1].click(); // show 12
        fixture.detectChanges();
        db.updateCategoryVisibility
            .mockResolvedValueOnce(true) // toHide [11] succeeds
            .mockResolvedValueOnce(false) // toShow [12] fails
            .mockResolvedValueOnce(true); // retry succeeds

        await component.save();
        expect(dialogRef.close).not.toHaveBeenCalled();

        // User reverts 11 back to visible and retries.
        checkboxes()[0].click();
        fixture.detectChanges();
        await component.save();

        expect(db.updateCategoryVisibility.mock.calls).toEqual([
            [[11], true, true],
            [[12], false, true],
            [[11, 12], false, true],
        ]);
        expect(dialogRef.close).toHaveBeenCalledWith(true);
    });

    it('keeps a desktop visibility edit queued while Live TV is being replaced', async () => {
        const release = TestBed.inject(SourceActivityService).begin([
            data.playlistId,
        ]);
        editor.searchTerm.set('FR');
        editor.deselectAll();
        const saving = component.save();
        try {
            expect(db.updateCategoryVisibility).not.toHaveBeenCalled();
            expect(component.isSaving()).toBe(true);
            expect(dialogRef.close).not.toHaveBeenCalled();
        } finally {
            release();
            await saving;
        }

        expect(db.updateCategoryVisibility.mock.calls).toEqual([
            [[11], true, true],
        ]);
        expect(dialogRef.close).toHaveBeenCalledWith(true);
    });

    it('discards a queued desktop save when the editor closes before replacement finishes', async () => {
        const release = TestBed.inject(SourceActivityService).begin([
            data.playlistId,
        ]);
        const saving = component.save();
        dialogRef.getState.mockReturnValue(MatDialogState.CLOSING);
        release();
        await saving;

        expect(db.updateCategoryVisibility).not.toHaveBeenCalled();
        expect(dialogRef.close).not.toHaveBeenCalled();
    });

    it.each([false, true])(
        'records explicit native intent without changing dormant DOM data (failed=%s)',
        async (failed) => {
            localStorage.clear();
            try {
                const pending = new XtreamPendingRestoreService();
                const deferred = new XtreamDeferredCatalogRestoreService();
                const state = {
                    favorites: [],
                    playbackPositions: [],
                    hiddenCategories: [102, 999].map((xtreamId) => ({
                        categoryType: 'live' as const,
                        xtreamId,
                    })),
                    recentlyViewed: [
                        {
                            contentType: 'movie' as const,
                            xtreamId: 800,
                            viewedAt: 'synthetic',
                        },
                    ],
                };
                pending.set(data.playlistId, state);
                deferred.prepare(data.playlistId, state, []);
                db.updateCategoryVisibility.mockResolvedValue(!failed);
                editor.selectAll();
                await component.save();
                const expected = state.hiddenCategories;
                expect(
                    deferred.getSnapshot(data.playlistId).state.hiddenCategories
                ).toEqual(expected);
                expect(
                    pending.getOrThrow(data.playlistId)?.hiddenCategories
                ).toEqual(expected);
                expect(
                    deferred.getSnapshot(data.playlistId).state.recentlyViewed
                ).toEqual(state.recentlyViewed);
                if (failed) expect(dialogRef.close).not.toHaveBeenCalled();
                else {
                    expect(db.updateCategoryVisibility).toHaveBeenCalledWith(
                        [12, 14],
                        false,
                        true
                    );
                    expect(dialogRef.close).toHaveBeenCalledWith(true);
                }
            } finally {
                localStorage.clear();
            }
        }
    );

    it('closes without saving when the session relocks while it is open', () => {
        parentalLock.enabled.set(true);
        fixture.detectChanges();
        expect(dialogRef.close).not.toHaveBeenCalled();

        parentalLock.active.set(true);
        fixture.detectChanges();

        expect(dialogRef.close).toHaveBeenCalledWith(false);
        expect(db.updateCategoryVisibility).not.toHaveBeenCalled();
        expect(parentalLock.setXtreamLocks).not.toHaveBeenCalled();
    });

    it('drops the lock draft when the session relocks during a pending save', async () => {
        parentalLock.enabled.set(true);
        component.showLocks.set(true);
        fixture.detectChanges();
        let finishVisibility: () => void = () => undefined;
        db.updateCategoryVisibility.mockImplementationOnce(
            () =>
                new Promise<boolean>(
                    (resolve) => (finishVisibility = () => resolve(true))
                )
        );
        editor.deselectAll();

        const saving = component.save();
        parentalLock.active.set(true);
        finishVisibility();
        await saving;

        expect(parentalLock.setXtreamLocks).not.toHaveBeenCalled();
    });

    it('offers no lock toggles, and saves no locks, while the lock store is unreadable', async () => {
        parentalLock.enabled.set(true);
        parentalLock.ensureLocksReadable.mockResolvedValueOnce(false);
        await component.ngOnInit();
        expect(component.showLocks()).toBe(false);

        await component.save();

        expect(parentalLock.setXtreamLocks).not.toHaveBeenCalled();
        expect(dialogRef.close).toHaveBeenCalledWith(true);
    });

    it('discards pending bulk changes on cancel', () => {
        editor.searchTerm.set('FR');
        editor.selectAll();
        component.cancel();
        expect(db.updateCategoryVisibility).not.toHaveBeenCalled();
        expect(dialogRef.close).toHaveBeenCalledWith(false);
        expect(categories.map((c) => c.hidden)).toEqual([
            false,
            true,
            false,
            true,
        ]);
    });

    it('reports a failed lock write with the translated lock message', async () => {
        parentalLock.enabled.set(true);
        component.showLocks.set(true);
        parentalLock.setXtreamLocks.mockResolvedValueOnce(false);

        await component.save();

        expect(snackBar.open).toHaveBeenCalledWith(
            'PARENTAL_LOCK.SAVE_FAILED',
            'CLOSE',
            ERROR_TOAST
        );
        expect(dialogRef.close).not.toHaveBeenCalled();
        expect(component.isSaving()).toBe(false);
    });

    it('does not blame the locks when the visibility write fails', async () => {
        parentalLock.enabled.set(true);
        component.showLocks.set(true);
        editor.deselectAll();
        db.updateCategoryVisibility.mockRejectedValueOnce(new Error('db'));

        await component.save();

        expect(parentalLock.setXtreamLocks).not.toHaveBeenCalled();
        expect(snackBar.open).toHaveBeenCalledWith(
            'XTREAM.CATEGORY_MANAGEMENT.SAVE_FAILED',
            'CLOSE',
            ERROR_TOAST
        );
        expect(dialogRef.close).not.toHaveBeenCalled();
    });

    it('labels the clear-search button', () => {
        editor.searchTerm.set('fr');
        fixture.detectChanges();

        const clear: HTMLButtonElement = fixture.nativeElement.querySelector(
            '.search-inline__clear'
        );
        expect(clear.getAttribute('aria-label')).toBe(
            'EMBEDDED_MPV.PLAYER.CLEAR_SEARCH'
        );
    });

    describe('in the PWA', () => {
        beforeEach(async () => {
            TestBed.resetTestingModule();
            parentalLock.enabled.set(true);
            await createDialog(false);
        });

        it('offers visibility controls when parental locking is off', async () => {
            TestBed.resetTestingModule();
            parentalLock.enabled.set(false);
            await createDialog(false);
            expect(
                fixture.nativeElement.querySelectorAll('mat-checkbox')
            ).toHaveLength(categories.length);
            expect(
                fixture.nativeElement.querySelectorAll('.lock-toggle')
            ).toHaveLength(0);
        });

        it('saves edited provider IDs without replacing missing categories or another section', async () => {
            const key = 'xtream-category-visibility:mock-playlist';
            const unlisted = {
                categoryType: 'live',
                xtreamId: 77,
                hidden: true,
            };
            const otherSection = {
                categoryType: 'movies',
                xtreamId: 101,
                hidden: true,
            };
            localStorage.setItem(
                key,
                JSON.stringify({
                    version: 1,
                    categories: [unlisted, otherSection],
                })
            );
            editor.toggleCategory(component.categories()[0]);
            editor.toggleLock(component.categories()[1]);

            await component.save();

            expect(JSON.parse(localStorage.getItem(key)!)).toEqual({
                version: 1,
                categories: [
                    unlisted,
                    otherSection,
                    { categoryType: 'live', xtreamId: 101, hidden: true },
                ],
            });
            expect(db.updateCategoryVisibility).not.toHaveBeenCalled();
            expect(parentalLock.setXtreamLocks).toHaveBeenCalledWith(
                'mock-playlist',
                'live',
                [102]
            );
            expect(dialogRef.close).toHaveBeenCalledWith(true);
        });

        it('keeps the draft open when the stored visibility cannot be read', async () => {
            const key = 'xtream-category-visibility:mock-playlist';
            localStorage.setItem(key, '{');
            editor.toggleCategory(component.categories()[0]);
            await component.save();
            expect(localStorage.getItem(key)).toBe('{');
            expect(snackBar.open).toHaveBeenCalledWith(
                'XTREAM.CATEGORY_MANAGEMENT.SAVE_FAILED',
                'CLOSE',
                ERROR_TOAST
            );
            expect(dialogRef.close).not.toHaveBeenCalled();
        });

        it('reports a failed lock write with the translated lock message', async () => {
            parentalLock.setXtreamLocks.mockRejectedValueOnce(
                new Error('store')
            );

            await component.save();

            expect(snackBar.open).toHaveBeenCalledWith(
                'PARENTAL_LOCK.SAVE_FAILED',
                'CLOSE',
                ERROR_TOAST
            );
            expect(dialogRef.close).not.toHaveBeenCalled();
        });
    });

    it.each([
        ['live', 'live'],
        ['vod', 'movies'],
        ['series', 'series'],
    ] as const)(
        'loads all %s categories including hidden categories',
        async (contentType, dbType) => {
            data.contentType = contentType;
            await component.ngOnInit();
            expect(dataSource.getAllCategories).toHaveBeenLastCalledWith(
                'mock-playlist',
                dbType
            );
            expect(selectedIds()).toEqual([11, 13]);
        }
    );
});
