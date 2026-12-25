import { TitleCasePipe } from '@angular/common';
import {
    ChangeDetectionStrategy,
    Component,
    effect,
    inject,
    signal,
} from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { TranslateService } from '@ngx-translate/core';
import { ParentalLockService } from '@iptvnator/services';
import {
    CategoryEditorComponent,
    CategoryEditorRow,
} from '../../../category-editor/category-editor.component';

export interface GroupManagementDialogGroup {
    readonly count: number;
    readonly key: string;
}

export interface GroupManagementDialogData {
    /** The source to offer "Edit channels" for. */
    readonly playlistId?: string | null;
    readonly groups: GroupManagementDialogGroup[];
    readonly hiddenGroupTitles: string[];
    /** Parental lock: present only while the lock feature is enabled. */
    readonly lockedGroupTitles?: string[];
}

export interface GroupManagementDialogResult {
    readonly hiddenGroupTitles: string[];
    /** Absent when the dialog offered no lock toggles. */
    readonly lockedGroupTitles?: string[];
}

/** M3U groups in the same editor Xtream and Stalker use for categories. */
@Component({
    selector: 'app-group-management-dialog',
    imports: [CategoryEditorComponent],
    template: `
        <app-category-editor
            [(categories)]="categories"
            heading="CHANNELS.GROUP_MANAGEMENT.TITLE"
            subtitle="DIALOGS.GROUPS"
            [showLocks]="showLocks"
            [editChannelsOf]="data.playlistId ?? null"
            (saveRequested)="save()"
            (cancelled)="dialogRef.close(undefined)"
        />
    `,
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class GroupManagementDialogComponent {
    readonly dialogRef = inject(
        MatDialogRef<
            GroupManagementDialogComponent,
            GroupManagementDialogResult | undefined
        >
    );
    readonly data = inject<GroupManagementDialogData>(MAT_DIALOG_DATA);
    private readonly parentalLock = inject(ParentalLockService);
    private readonly translate = inject(TranslateService);

    readonly showLocks = this.data.lockedGroupTitles !== undefined;
    readonly categories = signal<CategoryEditorRow[]>(
        this.data.groups.map((group) => ({
            id: group.key,
            providerId: group.key,
            name: group.key
                ? new TitleCasePipe().transform(group.key)
                : this.translate.instant('CHANNELS.UNGROUPED'),
            count: group.count,
            selected: !this.data.hiddenGroupTitles.includes(group.key),
            lockedDraft: (this.data.lockedGroupTitles ?? []).includes(
                group.key
            ),
        }))
    );

    constructor() {
        // A relock while the editor is open: the locked group names it
        // lists (with or without lock toggles — every group is listed) and
        // the lock list it can rewrite are behind the PIN.
        effect(() => {
            if (this.parentalLock.active()) {
                this.dialogRef.close(undefined);
            }
        });
    }

    save(): void {
        const keys = (pick: (row: CategoryEditorRow) => boolean) =>
            this.categories()
                .filter(pick)
                .map((row) => String(row.id));

        this.dialogRef.close({
            hiddenGroupTitles: keys((row) => !row.selected),
            ...(this.showLocks
                ? { lockedGroupTitles: keys((row) => row.lockedDraft) }
                : {}),
        });
    }
}
