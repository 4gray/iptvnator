import { TitleCasePipe } from '@angular/common';
import {
    ChangeDetectionStrategy,
    Component,
    effect,
    inject,
    Injector,
    signal,
} from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { TranslateService } from '@ngx-translate/core';
import { ParentalLockService } from '@iptvnator/services';
import {
    categorySelectionChanges,
    categorySelectionInitialized,
    categorySelectionClientFor,
} from '@iptvnator/services/category-selection';
import {
    type CategorySelectionSnapshot,
    compileCategorySelection,
    displayM3uGroupName,
} from '@iptvnator/shared/interfaces/category-selection';
import { capturePersonalScopeGuard } from '@iptvnator/services/profiles/active-scope';
import { NotificationService } from '@iptvnator/services/notifications';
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
    readonly snapshot?: CategorySelectionSnapshot;
    /** Remote saves run before the opener can discard a stale dialog result. */
    readonly isCurrent?: () => boolean;
    readonly hiddenGroupTitles: string[];
    /** Parental lock: present only while the lock feature is enabled. */
    readonly lockedGroupTitles?: string[];
}

export interface GroupManagementDialogResult {
    readonly remoteSelectionSaved?: boolean;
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
            [subtitle]="subtitle"
            [isSaving]="isSaving()"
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
    private readonly injector = inject(Injector);
    private readonly requireScope = capturePersonalScopeGuard();
    readonly isSaving = signal(false);
    readonly subtitle = this.data.snapshot
        ? this.data.snapshot.address.scope === 'shared'
            ? 'XTREAM.CATEGORY_MANAGEMENT.SHARED_SELECTION'
            : 'XTREAM.CATEGORY_MANAGEMENT.PROFILE_SELECTION'
        : 'DIALOGS.GROUPS';
    private readonly effective =
        this.data.snapshot && categorySelectionInitialized(this.data.snapshot)
            ? compileCategorySelection(this.data.snapshot)
            : undefined;
    private readonly ungrouped =
        inject(TranslateService).instant('CHANNELS.UNGROUPED');

    readonly showLocks = this.data.lockedGroupTitles !== undefined;
    readonly categories = signal<CategoryEditorRow[]>(
        this.data.groups.map((group) => ({
            id: group.key,
            providerId: group.key,
            name: this.data.snapshot
                ? displayM3uGroupName(group.key, this.ungrouped)
                : group.key
                  ? new TitleCasePipe().transform(group.key)
                  : this.ungrouped,
            count: group.count,
            selected:
                this.effective?.(group.key) ??
                !this.data.hiddenGroupTitles.includes(group.key),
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

    save(): void | Promise<void> {
        if (this.data.snapshot) return this.saveRemote(this.data.snapshot);
        this.closeResult();
    }

    private async saveRemote(
        snapshot: CategorySelectionSnapshot
    ): Promise<void> {
        if (this.isSaving()) return;
        const current = () =>
            !this.parentalLock.active() && this.data.isCurrent?.() !== false;
        this.isSaving.set(true);
        try {
            this.requireScope();
            if (!current()) return this.dialogRef.close(undefined);
            const client = categorySelectionClientFor(this.injector);
            if (!client)
                throw new Error('Category selection connection unavailable');
            const patch = categorySelectionChanges(
                snapshot,
                this.categories().map((row) => ({
                    categoryId: String(row.id),
                    enabled: row.selected,
                }))
            );
            await client.save(snapshot, patch);
            this.requireScope();
            if (current()) this.closeResult(true);
            else this.dialogRef.close(undefined);
        } catch {
            this.injector
                .get(NotificationService)
                .error('XTREAM.CATEGORY_MANAGEMENT.SAVE_FAILED');
        } finally {
            this.isSaving.set(false);
        }
    }

    private closeResult(remoteSelectionSaved = false): void {
        const keys = (pick: (row: CategoryEditorRow) => boolean) =>
            this.categories()
                .filter(pick)
                .map((row) => String(row.id));

        this.dialogRef.close({
            hiddenGroupTitles: keys((row) => !row.selected),
            ...(remoteSelectionSaved ? { remoteSelectionSaved: true } : {}),
            ...(this.showLocks
                ? { lockedGroupTitles: keys((row) => row.lockedDraft) }
                : {}),
        });
    }
}
