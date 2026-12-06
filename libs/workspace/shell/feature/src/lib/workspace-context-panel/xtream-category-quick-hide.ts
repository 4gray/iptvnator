import { inject, Injectable } from '@angular/core';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import {
    DatabaseService,
    editPwaXtreamVisibility,
    RuntimeCapabilitiesService,
    USER_DATA_STORAGE,
} from '@iptvnator/services';
import { NotificationService } from '@iptvnator/services/notifications';
import { toParentalLockXtreamCategoryType } from '@iptvnator/shared/interfaces';
import {
    CategoryActionTarget,
    CategoryQuickHideHandler,
} from './category-quick-hide-handler';

/** The vocabulary the `hidden` column and the explicit journal share. */
type XtreamDbCategoryType = 'live' | 'movies' | 'series';

/**
 * Xtream's right-click hide. Writes the same explicit visibility the "Manage
 * categories" dialog writes — the SQLite `hidden` column on the desktop, the
 * stored journal in the PWA — then reloads the rail and falls back to "All"
 * when the row it hid was the one on screen.
 */
@Injectable({ providedIn: 'root' })
export class XtreamCategoryQuickHide implements CategoryQuickHideHandler {
    private readonly dbService = inject(DatabaseService);
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly userDataStorage = inject(USER_DATA_STORAGE);
    private readonly xtreamStore = inject(XtreamStore);
    private readonly notifications = inject(NotificationService);

    hide(target: CategoryActionTarget): Promise<boolean> {
        return this.setHidden(target, true);
    }

    restore(target: CategoryActionTarget): Promise<boolean> {
        return this.setHidden(target, false);
    }

    private async setHidden(
        target: CategoryActionTarget,
        hidden: boolean
    ): Promise<boolean> {
        const type = toParentalLockXtreamCategoryType(target.section);
        const providerId = this.providerId(target);

        if (
            target.provider !== 'xtreams' ||
            !target.playlistId ||
            !type ||
            providerId === null
        ) {
            return false;
        }

        try {
            if (this.runtime.supportsXtreamSqliteDataSource) {
                await this.writeToDatabase(target, type, providerId, hidden);
            } else {
                // The map carries the selection the editor would have left
                // behind, so `false` is what marks the row hidden.
                editPwaXtreamVisibility(
                    this.userDataStorage,
                    target.playlistId,
                    type,
                    new Map([[providerId, !hidden]])
                );
            }
        } catch {
            this.notifications.error('XTREAM.CATEGORY_MANAGEMENT.SAVE_FAILED');
            return false;
        }

        await this.refresh(target, hidden);
        return true;
    }

    private async writeToDatabase(
        target: CategoryActionTarget,
        type: XtreamDbCategoryType,
        providerId: number,
        hidden: boolean
    ): Promise<void> {
        const rowId = await this.rowId(target, type, providerId);
        // Explicit: the choice is journaled, so the next provider import
        // cannot quietly undo it.
        if (
            rowId === null ||
            !(await this.dbService.updateCategoryVisibility(
                [rowId],
                hidden,
                true
            ))
        ) {
            throw new Error('Xtream category visibility was not saved.');
        }
    }

    /**
     * The desktop rail renders database rows, whose `id` is the key the write
     * takes. A row that reaches here without `xtream_id` did not come from
     * the database, so the key is read back by provider id, which is the id
     * that survives a refresh.
     */
    private async rowId(
        target: CategoryActionTarget,
        type: XtreamDbCategoryType,
        providerId: number
    ): Promise<number | null> {
        const rowId = Number(target.item.id);
        if (target.item.xtream_id !== undefined && Number.isFinite(rowId)) {
            return rowId;
        }
        const rows = await this.dbService.getAllXtreamCategories(
            target.playlistId,
            type
        );
        const match = rows.find((row) => Number(row.xtream_id) === providerId);
        return match ? Number(match.id) : null;
    }

    /** `xtream_id` on a database row, `category_id` on a provider row. */
    private providerId(target: CategoryActionTarget): number | null {
        const id = Number(target.item.xtream_id ?? target.item.category_id);
        return Number.isFinite(id) ? id : null;
    }

    /**
     * The id the rail keys its selection by, read the way the category click
     * reads it: `category_id` when the row carries one, otherwise `id`.
     */
    private selectionId(target: CategoryActionTarget): number | null {
        const id = Number(target.item.category_id ?? target.item.id);
        return Number.isFinite(id) ? id : null;
    }

    private async refresh(
        target: CategoryActionTarget,
        hidden: boolean
    ): Promise<void> {
        const selectionId = this.selectionId(target);
        const selected = this.xtreamStore.selectedCategoryId();

        if (
            hidden &&
            selectionId !== null &&
            selected !== null &&
            selected !== undefined &&
            Number(selected) === selectionId
        ) {
            // The category just hidden is the one on screen: "All" is the
            // rail's no-selection state.
            this.xtreamStore.setSelectedCategory(null);
        }

        await this.xtreamStore.reloadCategories();
        if (!this.runtime.supportsXtreamSqliteDataSource) {
            // Only the PWA keeps a content cache the hidden rows must leave.
            await this.xtreamStore.reloadCachedContent();
        }
    }
}
