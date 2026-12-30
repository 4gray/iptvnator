import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { TranslateModule } from '@ngx-translate/core';
import { ParentalLockService } from '@iptvnator/services';
import { CategorySelectionService } from '@iptvnator/services/category-selection';
import { sourceConnection } from '@iptvnator/services/source-sync/connection';
import { NotificationService } from '@iptvnator/services/notifications';
import { linkedGroups, linkedServer } from '../../linked-groups.fixture';
import type { CategorySelectionSnapshot } from '@iptvnator/shared/interfaces/category-selection';

vi.mock(
    '@iptvnator/services/source-sync/connection',
    async (importOriginal) => ({
        ...(await importOriginal<object>()),
        sourceConnection: vi.fn(),
    })
);
import {
    GroupManagementDialogComponent,
    GroupManagementDialogData,
} from './group-management-dialog.component';

describe('GroupManagementDialogComponent', () => {
    const dialogRef = { close: vi.fn() };
    const parentalLock = { active: signal(false) };
    const saveSelection = vi.fn();
    const error = vi.fn();

    async function create(
        data: GroupManagementDialogData
    ): Promise<ComponentFixture<GroupManagementDialogComponent>> {
        await TestBed.configureTestingModule({
            imports: [
                GroupManagementDialogComponent,
                TranslateModule.forRoot(),
            ],
            providers: [
                { provide: NotificationService, useValue: { error } },
                { provide: MatDialogRef, useValue: dialogRef },
                { provide: MAT_DIALOG_DATA, useValue: data },
                { provide: ParentalLockService, useValue: parentalLock },
                {
                    provide: CategorySelectionService,
                    useValue: { save: saveSelection },
                },
            ],
        }).compileComponents();
        const fixture = TestBed.createComponent(GroupManagementDialogComponent);
        fixture.detectChanges();
        return fixture;
    }

    const groups = [
        { key: 'News', count: 3 },
        { key: 'Adult', count: 2 },
    ];

    beforeEach(() => {
        vi.clearAllMocks();
        vi.mocked(sourceConnection).mockReturnValue(linkedServer);
        parentalLock.active.set(false);
    });

    it('saves exact M3U keys through the scoped remote editor without a legacy local result', async () => {
        const snapshot: CategorySelectionSnapshot = {
            ...linkedGroups('source'),
            baseline: {
                revision: 1,
                defaultEnabled: true,
                choices: [{ categoryId: 'News', enabled: false }],
            },
        };
        saveSelection.mockResolvedValue(snapshot);
        const fixture = await create({
            groups: [
                ...groups,
                { key: 'news', count: 1 },
                { key: '', count: 1 },
                { key: ' ', count: 1 },
                { key: ' News ', count: 1 },
                { key: 'Demo  group', count: 1 },
            ],
            hiddenGroupTitles: ['Adult'],
            snapshot,
        });
        const dialog = fixture.componentInstance;
        expect(
            dialog.categories().map((row) => [row.id, row.selected])
        ).toEqual([
            ['News', false],
            ['Adult', true],
            ['news', true],
            ['', true],
            [' ', true],
            [' News ', true],
            ['Demo  group', true],
        ]);
        expect(dialog.categories().map((row) => row.name)).toEqual([
            'News',
            'Adult',
            'news',
            'CHANNELS.UNGROUPED',
            '␠',
            '␠News␠',
            'Demo␠␠group',
        ]);
        dialog.categories.update((rows) =>
            rows.map((row) =>
                row.id === '' ? { ...row, selected: false } : row
            )
        );
        await dialog.save();
        expect(saveSelection).toHaveBeenCalledWith(snapshot, {
            sourceIncarnation: 'inc',
            changes: [{ categoryId: '', enabled: false }],
        });
        expect(dialogRef.close).toHaveBeenCalledWith({
            remoteSelectionSaved: true,
            hiddenGroupTitles: ['News', ''],
        });
    });

    it('inherits all groups in a fresh named profile without uploading device choices', async () => {
        const shared = linkedGroups('source');
        const snapshot: CategorySelectionSnapshot = {
            ...shared,
            address: {
                ...shared.address,
                scope: 'profile:aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
            },
            baseline: { revision: 0, defaultEnabled: true, choices: [] },
            overrides: { revision: 0, choices: [] },
        };
        const fixture = await create({
            groups: [{ key: 'Demo group', count: 1 }],
            snapshot,
            hiddenGroupTitles: ['Demo group'],
        });
        expect(fixture.componentInstance.categories()[0].selected).toBe(true);
        expect(saveSelection).not.toHaveBeenCalled();
        await fixture.componentInstance.save();
        expect(saveSelection).toHaveBeenCalledWith(snapshot, {
            sourceIncarnation: 'inc',
            changes: [{ categoryId: 'Demo group', enabled: null }],
        });
    });

    it('keeps the profile draft editable after disconnection instead of persisting household choices', async () => {
        const shared = linkedGroups('source');
        const fixture = await create({
            groups,
            hiddenGroupTitles: [],
            snapshot: {
                ...shared,
                address: {
                    ...shared.address,
                    scope: 'profile:aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                },
                overrides: { revision: 1, choices: [] },
            },
        });
        const dialog = fixture.componentInstance;
        expect(dialog.subtitle).toBe(
            'XTREAM.CATEGORY_MANAGEMENT.PROFILE_SELECTION'
        );
        vi.mocked(sourceConnection).mockReturnValue(null);
        await dialog.save();
        expect(error).toHaveBeenCalledWith(
            'XTREAM.CATEGORY_MANAGEMENT.SAVE_FAILED'
        );
        expect(saveSelection).not.toHaveBeenCalled();
        expect(dialogRef.close).not.toHaveBeenCalled();
        expect(dialog.isSaving()).toBe(false);
    });

    it('rejects duplicate saves and drops the result on a relock', async () => {
        const fixture = await create({
            groups,
            hiddenGroupTitles: [],
            snapshot: linkedGroups('source'),
        });
        const dialog = fixture.componentInstance;
        parentalLock.active.set(true);
        await dialog.save();
        expect(saveSelection).not.toHaveBeenCalled();
        parentalLock.active.set(false);
        const first = dialog.save();
        const duplicate = dialog.save();
        parentalLock.active.set(true);
        await Promise.all([first, duplicate]);
        expect(saveSelection).toHaveBeenCalledTimes(1);
        expect(dialog.isSaving()).toBe(false);
        expect(dialogRef.close).not.toHaveBeenCalledWith(
            expect.objectContaining({ remoteSelectionSaved: true })
        );
    });

    it('names each visibility checkbox, including the ungrouped fallback', async () => {
        const fixture = await create({
            groups: [...groups, { key: '', count: 1 }],
            hiddenGroupTitles: [],
        });
        const inputs = Array.from(
            fixture.nativeElement.querySelectorAll('input[type="checkbox"]')
        ) as HTMLInputElement[];
        expect(inputs.map((input) => input.getAttribute('aria-label'))).toEqual(
            ['News', 'Adult', 'CHANNELS.UNGROUPED']
        );
    });

    it('closes without a result when the session relocks while locks are shown', async () => {
        const fixture = await create({
            groups,
            hiddenGroupTitles: [],
            lockedGroupTitles: ['Adult'],
        });
        expect(dialogRef.close).not.toHaveBeenCalled();

        parentalLock.active.set(true);
        fixture.detectChanges();

        expect(dialogRef.close).toHaveBeenCalledWith(undefined);
    });

    it('keeps the plain hide/show editor open while nothing relocks', async () => {
        const fixture = await create({ groups, hiddenGroupTitles: ['News'] });
        fixture.detectChanges();

        expect(dialogRef.close).not.toHaveBeenCalled();
        expect(fixture.componentInstance.showLocks).toBe(false);
    });

    it('closes the editor without lock toggles too on a relock: it lists every group', async () => {
        // Opened without toggles because the lock store was unreadable.
        const fixture = await create({ groups, hiddenGroupTitles: ['News'] });

        parentalLock.active.set(true);
        fixture.detectChanges();

        expect(dialogRef.close).toHaveBeenCalledWith(undefined);
    });

    it('returns hidden and locked group keys on save', async () => {
        const fixture = await create({
            groups,
            hiddenGroupTitles: ['News'],
            lockedGroupTitles: [],
        });
        const dialog = fixture.componentInstance;
        dialog.categories.update((rows) =>
            rows.map((row) =>
                row.id === 'Adult' ? { ...row, lockedDraft: true } : row
            )
        );

        dialog.save();

        expect(dialogRef.close).toHaveBeenCalledWith({
            hiddenGroupTitles: ['News'],
            lockedGroupTitles: ['Adult'],
        });
    });

    it('leaves the lock list out of the result without lock toggles', async () => {
        const fixture = await create({ groups, hiddenGroupTitles: [] });

        fixture.componentInstance.save();

        expect(dialogRef.close).toHaveBeenCalledWith({
            hiddenGroupTitles: [],
        });
    });
});
