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
    DatabaseService,
    ParentalLockService,
    PlaylistsService,
    RuntimeCapabilitiesService,
    SourceActivityService,
    USER_DATA_STORAGE,
    XCategoryFromDb,
} from '@iptvnator/services';
import {
    categorySelectionClientFor,
    categorySelectionUsesServer,
} from '@iptvnator/services/category-selection';
import {
    compileCategorySelection,
    type CategorySelectionSnapshot,
} from '@iptvnator/shared/interfaces/category-selection';
import { capturePersonalScopeGuard } from '@iptvnator/services/profiles/active-scope';
import { firstValueFrom } from 'rxjs';
import {
    planExistingCategoryDefaults,
    readExistingCategoryDefaults,
    type ExistingCategoryReview,
} from './import-existing-category-defaults';
import { createLogger } from '@iptvnator/portal/shared/util';
import { CategoryEditorComponent } from '@iptvnator/ui/components';
import {
    buildCategoryDraft,
    saveCategoryVisibility,
    type CategoryWithSelection,
} from './category-editor-draft';

export interface CategoryManagementDialogData {
    playlistId: string;
    contentType: 'live' | 'vod' | 'series';
    itemCounts: Map<number, number>;
    /** A queued Save can outlive the source and section in the workspace. */
    readonly isCurrent?: () => boolean;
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
            [editChannelsOf]="
                data.contentType === 'live' ? data.playlistId : null
            "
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
            // Numeric parental-lock IDs cannot distinguish aliases such as 007 and 7.
            // Electron must also witness each exact key before syncing a cached row.
            if (
                snapshot &&
                ((this.runtime.supportsXtreamSqliteDataSource &&
                    allCategories.some(
                        (category) => !category.rawCategoryId
                    )) ||
                    new Set(allCategories.map((category) => category.xtream_id))
                        .size !== allCategories.length)
            ) {
                this.selectionLoadFailed = true;
                this.showLocks.set(false);
                this.notifications.error(
                    'XTREAM.CATEGORY_MANAGEMENT.RAW_ID_UNAVAILABLE'
                );
                this.dialogRef.close(false);
                return;
            }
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
            const draft = buildCategoryDraft(
                allCategories,
                enabled,
                lockedIds,
                this.data.itemCounts
            );
            this.initialSelection = draft.initialSelection;
            this.categories.set(draft.categories);
        } catch (error) {
            this.selectionLoadFailed = true;
            this.showLocks.set(false);
            this.notifications.error('PORTALS.CATALOG_LOAD_ERROR.TITLE');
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
        if (
            this.selectionLoadFailed ||
            !this.canImportDefaults() ||
            this.isSaving() ||
            this.isLoading() ||
            this.parentalLock.active() ||
            this.data.isCurrent?.() === false
        )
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
                    this.parentalLock.active() ||
                    this.data.isCurrent?.() === false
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
                    readExistingCategoryDefaults(
                        id,
                        type,
                        snapshot,
                        this.sourceActivity,
                        this.dataSource,
                        requireCurrent
                    ),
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
        if (
            this.selectionLoadFailed ||
            !this.categories().length ||
            this.isLoading() ||
            this.isSaving() ||
            this.parentalLock.active() ||
            this.importReview()
        )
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
        if (this.data.isCurrent?.() === false)
            return this.dialogRef.close(false);
        try {
            await this.saveVisibility(categories);
        } catch (error) {
            this.logger.error('Error saving category visibility', error);
            this.notifications.error('XTREAM.CATEGORY_MANAGEMENT.SAVE_FAILED');
            return;
        }
        if (this.data.isCurrent?.() === false)
            return this.dialogRef.close(false);
        if (!(await this.saveLocks(categories))) {
            this.notifications.error('PARENTAL_LOCK.SAVE_FAILED');
            return;
        }
        this.dialogRef.close(
            this.selection() ? { remoteSelectionSaved: true } : true
        );
    }

    private async saveVisibility(
        categories: CategoryWithSelection[]
    ): Promise<void> {
        this.requireEditorScope();
        await saveCategoryVisibility(categories, {
            injector: this.injector,
            selection: this.selection,
            setSelection: (value) => {
                this.requireEditorScope();
                this.selection.set(value);
            },
            sqlite: this.runtime.supportsXtreamSqliteDataSource,
            initialSelection: this.initialSelection,
            userDataStorage: this.userDataStorage,
            playlistId: this.data.playlistId,
            type: this.getDbType(),
            db: this.dbService,
        });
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
