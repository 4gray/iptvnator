import { capturePersonalScopeGuard } from '@iptvnator/services/profiles/active-scope';
import { Injectable, inject } from '@angular/core';
import type { UnifiedCollectionItem } from '@iptvnator/portal/shared/util';
import { LazyMatDialog } from '@iptvnator/ui/components/lazy-dialog';
import { dialogSize } from '@iptvnator/ui/dialog/dialog-size';
import { firstValueFrom } from 'rxjs';

interface EditedList {
    id: string;
    name: string;
}

export type FavoriteVodListDialogData =
    | {
          action: 'create';
          items: readonly UnifiedCollectionItem[];
          /** Runs on confirm, before the list is saved; false aborts it. */
          beforeSave?: () => Promise<boolean>;
      }
    | { action: 'rename' | 'remove'; list: EditedList; count: number };

/** Create, rename and delete dialogs for lists of favorite movies and series. */
@Injectable({ providedIn: 'root' })
export class FavoriteVodListDialogs {
    private readonly lazyDialog = inject(LazyMatDialog);

    /** Resolves to the new list's id, or null when cancelled. */
    async create(
        items: readonly UnifiedCollectionItem[] = [],
        beforeSave?: () => Promise<boolean>
    ): Promise<string | null> {
        const result = await this.open({
            action: 'create',
            items: [...items],
            beforeSave,
        });
        return typeof result === 'string' ? result : null;
    }

    async rename(list: EditedList): Promise<boolean> {
        return (await this.open({ action: 'rename', list, count: 0 })) === true;
    }

    async remove(list: EditedList, count: number): Promise<boolean> {
        return (await this.open({ action: 'remove', list, count })) === true;
    }

    private async open(data: FavoriteVodListDialogData) {
        const requireCurrentProfile = capturePersonalScopeGuard();
        const [dialog, { FavoriteVodListDialogComponent }] = await Promise.all([
            this.lazyDialog.resolve(),
            import('./favorite-vod-list-dialog.component'),
        ]);
        try {
            requireCurrentProfile();
        } catch {
            return;
        }
        const ref = dialog.open<
            InstanceType<typeof FavoriteVodListDialogComponent>,
            FavoriteVodListDialogData,
            string | true
        >(FavoriteVodListDialogComponent, {
            ...dialogSize(data.action === 'remove' ? 'sm' : 'md'),
            data,
        });
        return firstValueFrom(ref.afterClosed());
    }
}
