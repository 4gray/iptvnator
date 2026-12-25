import {
    ChangeDetectionStrategy,
    Component,
    computed,
    effect,
    inject,
    Injector,
    OnInit,
    signal,
} from '@angular/core';
import {
    MAT_DIALOG_DATA,
    MatDialogRef,
    MatDialogState,
} from '@angular/material/dialog';
import { NotificationService } from '@iptvnator/services/notifications';
import { XTREAM_DATA_SOURCE } from '@iptvnator/portal/xtream/data-access';
import {
    categorySelectionClientFor,
    categorySelectionChanges,
    categorySelectionUsesServer,
    DatabaseService,
    editPwaXtreamVisibility,
    ParentalLockService,
    PlaylistsService,
    RuntimeCapabilitiesService,
    SourceActivityService,
    USER_DATA_STORAGE,
    XCategoryFromDb,
} from '@iptvnator/services';
import {
    compileCategorySelection,
    type CategorySelectionSnapshot,
} from '@iptvnator/shared/interfaces/category-selection';
import { capturePersonalScopeGuard } from '@iptvnator/services/profiles/active-scope';
import { firstValueFrom } from 'rxjs';
import {
    planExistingCategoryDefaults,
    previewStandaloneCategorySelection,
    type ExistingCategoryReview,
} from './import-existing-category-defaults';
import { createLogger } from '@iptvnator/portal/shared/util';
import {
    CategoryEditorComponent,
    CategoryEditorRow,
} from '@iptvnator/ui/components';

export interface CategoryManagementDialogData {
    playlistId: string;
    contentType: 'live' | 'vod' | 'series';
    itemCounts: Map<number, number>;
}

interface CategoryWithSelection extends CategoryEditorRow {
    readonly id: number;
    readonly providerId: number;
    readonly rawCategoryId?: string;
}

@Component({
    selector: 'app-category-management-dialog',
    imports: [CategoryEditorComponent],
    template: `
        <app-category-editor
            [(categories)]="categories"
            [subtitle]="subtitle()"
            [showLocks]="showLocks()"
            [isLoading]="isLoading()"
            [isSaving]="isSaving()"
            [editChannelsOf]="data.contentType === 'live' ? data.playlistId : null"
            [importExistingDefaults]="canImportDefaults()"
            [importReview]="importReview()"
            (importRequested)="importExistingDefaults()"
            (saveRequested)="save()"
            (cancelled)="cancel()"
        />
    `,
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CategoryManagementDialogComponent implements OnInit {
    private readonly dbService = inject(DatabaseService);
    private readonly injector = inject(Injector);
    private readonly requireEditorScope = capturePersonalScopeGuard();
    private readonly selection = signal<CategorySelectionSnapshot | undefined>(
        undefined
    );
    readonly subtitle = signal('DIALOGS.XTREAM_CATEGORIES');
    readonly canImportDefaults = computed(
        () =>
            this.runtime.supportsXtreamSqliteDataSource &&
            this.selection()?.address.scope === 'shared' &&
            this.categories().every(
                (row) =>
                    row.selected ===
                        this.initialSelection.get(row.providerId) &&
                    row.lockedDraft === this.initialLocks.has(row.providerId)
            )
    );
    readonly importReview = signal<ExistingCategoryReview | null>(null);
    private importReviewFingerprint: string | null = null;
    private selectionLoadFailed = false;
    private readonly dataSource = inject(XTREAM_DATA_SOURCE);
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly sourceActivity = inject(SourceActivityService);
    private readonly parentalLock = inject(ParentalLockService);
    private readonly userDataStorage = inject(USER_DATA_STORAGE);
    private initialSelection = new Map<number, boolean>();
    private initialLocks = new Set<number>();
    private readonly notifications = inject(NotificationService);
    private readonly dialogRef = inject(
        MatDialogRef<CategoryManagementDialogComponent>
    );
    readonly data = inject<CategoryManagementDialogData>(MAT_DIALOG_DATA);
    private readonly logger = createLogger('CategoryManagementDialog');

    /**
     * Lock toggles, only once the lock store has been read: a draft built
     * from the empty fail-closed snapshot would, if storage recovered by
     * Save, replace the real locks with nothing.
     */
    readonly showLocks = signal(false);
    readonly isLoading = signal(true);
    readonly isSaving = signal(false);
    readonly categories = signal<CategoryWithSelection[]>([]);

    constructor() {
        // The PIN gate only covers opening: a relock (idle timer, Lock now)
        // while the editor is open must take its locked names and its
        // lock-rewriting Save away too.
        effect(() => {
            if (this.parentalLock.active()) {
                this.dialogRef.close(false);
            }
        });
    }

    async ngOnInit(): Promise<void> {
        await this.loadCategories();
    }

    private async loadCategories(): Promise<void> {
        try {
            const type = this.getDbType();
            this.showLocks.set(
                this.parentalLock.enabled() &&
                    (await this.parentalLock.ensureLocksReadable())
            );
            const allCategories = await this.waitForCategories(type);
            const snapshot = await categorySelectionClientFor(
                this.injector
            )?.read(
                {
                    sourceId: this.data.playlistId,
                    provider: 'xtream',
                    section: type === 'movies' ? 'movie' : type,
                },
                true
            );
            this.requireEditorScope();
            this.selection.set(snapshot);
            if (
                snapshot &&
                this.runtime.supportsXtreamSqliteDataSource &&
                allCategories.some((category) => !category.rawCategoryId)
            ) {
                this.selectionLoadFailed = true;
                this.showLocks.set(false);
                this.notifications.error(
                    'XTREAM.CATEGORY_MANAGEMENT.RAW_ID_UNAVAILABLE'
                );
                this.dialogRef.close(false);
                return;
            }
            // The legacy editor drives numeric parental-lock IDs. Refuse a draft
            // when distinct raw categories collide rather than displaying one as the other.
            if (
                snapshot &&
                new Set(allCategories.map((category) => category.xtream_id))
                    .size !== allCategories.length
            )
                throw new Error('Ambiguous numeric category identity');
            if (snapshot)
                this.subtitle.set(
                    snapshot.address.scope === 'shared'
                        ? 'XTREAM.CATEGORY_MANAGEMENT.SHARED_SELECTION'
                        : 'XTREAM.CATEGORY_MANAGEMENT.PROFILE_SELECTION'
                );
            const enabled =
                snapshot && categorySelectionUsesServer(snapshot)
                    ? compileCategorySelection(snapshot)
                    : undefined;
            // The renderer's lock store is authoritative; the row's `locked`
            // column is only its SQLite mirror.
            const lockedIds = new Set(
                this.parentalLock.lockedXtreamIds(this.data.playlistId, type)
            );
            this.initialLocks = lockedIds;
            this.initialSelection = new Map(
                allCategories.map((category) => [
                    category.xtream_id,
                    enabled?.(
                        category.rawCategoryId ?? String(category.xtream_id)
                    ) ?? !category.hidden,
                ])
            );
            this.categories.set(
                allCategories.map((c) => ({
                    id: c.id,
                    providerId: c.xtream_id,
                    ...(typeof c.rawCategoryId === 'string'
                        ? { rawCategoryId: c.rawCategoryId }
                        : {}),
                    name: c.name,
                    count: this.data.itemCounts.get(c.id) ?? 0,
                    selected:
                        enabled?.(c.rawCategoryId ?? String(c.xtream_id)) ??
                        !c.hidden,
                    lockedDraft: lockedIds.has(c.xtream_id),
                }))
            );
        } catch (error) {
            this.selectionLoadFailed = true;
            this.showLocks.set(false);
            this.notifications.error('XTREAM.CATEGORY_MANAGEMENT.SAVE_FAILED');
            this.dialogRef.close(false);
            this.logger.error('Error loading categories', error);
        } finally {
            this.isLoading.set(false);
        }
    }

    private async waitForCategories(
        type: 'live' | 'movies' | 'series'
    ): Promise<XCategoryFromDb[]> {
        const retryDeadlineMs = Date.now() + 10000;
        const expectedCategoryCount = this.data.itemCounts.size;

        while (true) {
            const categories = await this.dataSource.getAllCategories(
                this.data.playlistId,
                type
            );

            if (
                categories.length > 0 ||
                expectedCategoryCount === 0 ||
                Date.now() >= retryDeadlineMs
            ) {
                return categories;
            }

            await new Promise((resolve) => setTimeout(resolve, 250));
        }
    }

    private getDbType(): 'live' | 'movies' | 'series' {
        switch (this.data.contentType) {
            case 'live':
                return 'live';
            case 'vod':
                return 'movies';
            case 'series':
                return 'series';
        }
    }

    async importExistingDefaults(): Promise<void> {
        if (!this.canImportDefaults() || this.isSaving() || this.isLoading())
            return;
        this.isSaving.set(true);
        let imported = 0;
        try {
            const client = categorySelectionClientFor(this.injector);
            if (!client)
                throw new Error('Category selection connection unavailable');
            const requireCurrent = () => {
                this.requireEditorScope();
                if (
                    this.dialogRef.getState() !== MatDialogState.OPEN ||
                    this.parentalLock.active()
                )
                    throw new Error('Category selection editor closed');
            };
            const playlists = await firstValueFrom(
                this.injector.get(PlaylistsService).getAllPlaylists()
            );
            requireCurrent();
            const ids = playlists
                .filter(
                    (p) =>
                        p.serverUrl && !p.macAddress && client.supports(p._id)
                )
                .map((p) => p._id);
            const result = await planExistingCategoryDefaults(
                client,
                ids,
                (id, type, snapshot) =>
                    this.sourceActivity.runWhenIdle(id, async () => {
                        requireCurrent();
                        const legacy =
                            await window.electron?.dbReadStandaloneCategorySelection?.(
                                id,
                                type,
                                snapshot.address.instanceId
                            );
                        requireCurrent();
                        if (!legacy?.length)
                            return this.dataSource.getAllCategories(id, type);
                        const inventory =
                            await this.dataSource.getAllCategories(
                                id,
                                type,
                                true
                            );
                        requireCurrent();
                        return previewStandaloneCategorySelection(
                            legacy,
                            inventory
                        );
                    }),
                requireCurrent
            );
            const { plans, skipped, review } = result;
            const fingerprint = JSON.stringify(result);
            if (review && fingerprint !== this.importReviewFingerprint) {
                // First click is only a read-only preview. Changed evidence needs another review.
                this.importReview.set(review);
                this.importReviewFingerprint = fingerprint;
                return;
            }
            if (this.importReviewFingerprint && !review)
                throw new Error('Category import review changed');
            for (const { snapshot, patch } of plans) {
                requireCurrent();
                await client.save(snapshot, patch);
                imported++;
            }
            this.notifications.success(
                'XTREAM.CATEGORY_MANAGEMENT.IMPORT_RESULT',
                { imported, skipped }
            );
            this.dialogRef.close(imported > 0);
        } catch {
            this.notifications.error(
                'XTREAM.CATEGORY_MANAGEMENT.IMPORT_FAILED',
                { imported }
            );
            // The already committed sections keep their server revision; do not retry old drafts.
            this.dialogRef.close(imported > 0);
        } finally {
            this.isSaving.set(false);
        }
    }

    async save(): Promise<void> {
        if (this.selectionLoadFailed || this.isLoading() || this.importReview())
            return;
        this.isSaving.set(true);
        try {
            const categories = this.categories();
            if (this.runtime.supportsXtreamSqliteDataSource) {
                await this.sourceActivity.runWhenIdle(
                    this.data.playlistId,
                    async () => {
                        if (
                            this.dialogRef.getState() === MatDialogState.OPEN &&
                            !this.parentalLock.active()
                        ) {
                            await this.saveDraft(categories);
                        }
                    }
                );
            } else {
                await this.saveDraft(categories);
            }
        } finally {
            this.isSaving.set(false);
        }
    }

    private async saveDraft(
        categories: CategoryWithSelection[]
    ): Promise<void> {
        try {
            await this.saveVisibility(categories);
        } catch (error) {
            this.logger.error('Error saving category visibility', error);
            this.notifications.error('XTREAM.CATEGORY_MANAGEMENT.SAVE_FAILED');
            return;
        }
        if (!(await this.saveLocks(categories))) {
            this.notifications.error('PARENTAL_LOCK.SAVE_FAILED');
            return;
        }
        this.dialogRef.close(true);
    }

    private async saveVisibility(
        categories: CategoryWithSelection[]
    ): Promise<void> {
        this.requireEditorScope();
        const snapshot = this.selection();
        if (snapshot) {
            const client = categorySelectionClientFor(this.injector);
            if (!client)
                throw new Error('Category selection connection unavailable');
            const patch = categorySelectionChanges(
                snapshot,
                categories.map((row) => ({
                    categoryId: row.rawCategoryId ?? String(row.providerId),
                    enabled: row.selected,
                }))
            );
            this.selection.set(await client.save(snapshot, patch));
            return;
        }
        if (!this.runtime.supportsXtreamSqliteDataSource) {
            const changes = new Map(
                categories
                    .filter(
                        (row) =>
                            row.selected !==
                            this.initialSelection.get(row.providerId)
                    )
                    .map((row) => [row.providerId, row.selected])
            );
            editPwaXtreamVisibility(
                this.userDataStorage,
                this.data.playlistId,
                this.getDbType(),
                changes
            );
            for (const [id, selected] of changes)
                this.initialSelection.set(id, selected);
            return;
        }
        const changed = categories.filter(
            (row) => row.selected !== this.initialSelection.get(row.providerId)
        );
        const toHide = changed.filter((c) => !c.selected);
        const toShow = changed.filter((c) => c.selected);
        if (toHide.length > 0) {
            if (
                !(await this.dbService.updateCategoryVisibility(
                    toHide.map((c) => c.id),
                    true,
                    true
                ))
            )
                throw new Error('Saving explicit category visibility failed.');
            for (const row of toHide) {
                this.initialSelection.set(row.providerId, false);
            }
        }
        if (toShow.length > 0) {
            if (
                !(await this.dbService.updateCategoryVisibility(
                    toShow.map((c) => c.id),
                    false,
                    true
                ))
            )
                throw new Error('Saving explicit category visibility failed.');
            for (const row of toShow) {
                this.initialSelection.set(row.providerId, true);
            }
        }
    }

    /** False only when a lock write was attempted and did not persist. */
    private async saveLocks(
        categories: CategoryWithSelection[]
    ): Promise<boolean> {
        // A relock while the visibility writes ran closed the dialog: its
        // lock draft is dropped. The lock store refuses a removal that
        // still commits after a relock (it checks at commit time).
        if (!this.showLocks() || this.parentalLock.active()) {
            return true;
        }
        try {
            const saved = await this.parentalLock.setXtreamLocks(
                this.data.playlistId,
                this.getDbType(),
                categories.filter((c) => c.lockedDraft).map((c) => c.providerId)
            );
            if (!saved) {
                this.logger.error('Category locks were not saved');
            }
            return saved;
        } catch (error) {
            this.logger.error('Error saving category locks', error);
            return false;
        }
    }

    cancel(): void {
        this.dialogRef.close(false);
    }
}
