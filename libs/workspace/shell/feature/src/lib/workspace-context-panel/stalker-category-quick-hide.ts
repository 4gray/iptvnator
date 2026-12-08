import { inject, Injectable } from '@angular/core';
import { Store } from '@ngrx/store';
import { firstValueFrom } from 'rxjs';
import { PlaylistActions } from '@iptvnator/m3u-state';
import { PlaylistsService } from '@iptvnator/services';
import { NotificationService } from '@iptvnator/services/notifications';
import { toParentalLockStalkerCategoryType } from '@iptvnator/shared/interfaces';
import {
    CategoryActionTarget,
    CategoryQuickHideHandler,
} from './category-quick-hide-handler';

@Injectable({ providedIn: 'root' })
export class StalkerCategoryQuickHide implements CategoryQuickHideHandler {
    private readonly playlists = inject(PlaylistsService);
    private readonly store = inject(Store);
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
        const contentType = toParentalLockStalkerCategoryType(
            target.section
        );
        const rawId = target.item.category_id ?? target.item.id;

        if (
            target.provider !== 'stalker' ||
            !target.playlistId ||
            !contentType ||
            rawId === undefined ||
            rawId === null
        ) {
            return false;
        }

        const id = String(rawId);

        if (!id.trim() || id.trim() === '*') {
            return false;
        }

        try {
            const current = await firstValueFrom(
                this.playlists.getPlaylistById(target.playlistId)
            );

            if (!current?.macAddress) {
                return false;
            }

            const alreadyHidden =
                current.hiddenStalkerCategories?.[contentType]?.includes(
                    id
                ) ?? false;

            if (alreadyHidden === hidden) {
                return false;
            }

            const saved = await firstValueFrom(
                this.playlists.updateStalkerCategoryVisibility(
                    target.playlistId,
                    {
                        [contentType]: hidden
                            ? { hide: [id] }
                            : { show: [id] },
                    }
                )
            );

            this.store.dispatch(
                PlaylistActions.stalkerCategoryVisibilitySaved({
                    playlistId: target.playlistId,
                    hiddenStalkerCategories:
                        saved.hiddenStalkerCategories ?? {},
                })
            );

            return true;
        } catch {
            this.notifications.error(
                'XTREAM.CATEGORY_MANAGEMENT.SAVE_FAILED'
            );
            return false;
        }
    }
}