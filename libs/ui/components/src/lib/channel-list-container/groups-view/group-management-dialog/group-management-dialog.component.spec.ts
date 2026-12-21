import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { TranslateModule } from '@ngx-translate/core';
import { ParentalLockService } from '@iptvnator/services';
import {
    GroupManagementDialogComponent,
    GroupManagementDialogData,
} from './group-management-dialog.component';

describe('GroupManagementDialogComponent', () => {
    const dialogRef = { close: jest.fn() };
    const parentalLock = { active: signal(false) };

    async function create(
        data: GroupManagementDialogData
    ): Promise<ComponentFixture<GroupManagementDialogComponent>> {
        await TestBed.configureTestingModule({
            imports: [
                GroupManagementDialogComponent,
                TranslateModule.forRoot(),
            ],
            providers: [
                { provide: MatDialogRef, useValue: dialogRef },
                { provide: MAT_DIALOG_DATA, useValue: data },
                { provide: ParentalLockService, useValue: parentalLock },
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
        jest.clearAllMocks();
        parentalLock.active.set(false);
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
