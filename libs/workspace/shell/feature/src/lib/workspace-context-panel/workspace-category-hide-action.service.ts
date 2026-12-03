import { inject, Injectable } from '@angular/core';
import { NotificationService } from '@iptvnator/services/notifications';
import { showHiddenWithUndo } from '@iptvnator/ui/components';
import {
    CategoryActionTarget,
    CategoryQuickHideHandler,
} from './category-quick-hide-handler';
import { StalkerCategoryQuickHide } from './stalker-category-quick-hide';
import { XtreamCategoryQuickHide } from './xtream-category-quick-hide';

type WiredHandler = Required<CategoryQuickHideHandler>;

/**
 * The single-category hide behind the category rail's right-click menu.
 * Builds the row's target, says whether its provider can hide it, and runs
 * the provider's handler followed by the "… hidden · Undo" toast. The
 * persistence itself lives in the per-provider handlers.
 */
@Injectable({ providedIn: 'root' })
export class WorkspaceCategoryHideActionService {
    private readonly notifications = inject(NotificationService);
    private readonly handlers: Record<
        CategoryActionTarget['provider'],
        CategoryQuickHideHandler
    > = {
        xtreams: inject(XtreamCategoryQuickHide),
        stalker: inject(StalkerCategoryQuickHide),
    };

    /**
     * The target a right-clicked row stands for, or `null` for Stalker's
     * "All" genre, which offers no row actions at all.
     */
    target(
        provider: CategoryActionTarget['provider'],
        playlistId: string,
        section: string,
        item: CategoryActionTarget['item']
    ): CategoryActionTarget | null {
        const target = { provider, playlistId, section, item };
        return this.isStalkerAll(target) ? null : target;
    }

    /** False for Stalker's "All" and for any provider still a stub. */
    canHide(target: CategoryActionTarget): boolean {
        return !this.isStalkerAll(target) && this.wired(target) !== null;
    }

    /**
     * Hides one category through its provider, then offers Undo. Resolves
     * false when the provider cannot hide it or the handler refused.
     */
    async hide(target: CategoryActionTarget): Promise<boolean> {
        const handler = this.canHide(target) ? this.wired(target) : null;
        if (!handler || !(await handler.hide(target))) {
            return false;
        }
        showHiddenWithUndo(
            this.notifications,
            'CATEGORY_ACTIONS.CATEGORY_HIDDEN',
            this.nameOf(target),
            () => handler.restore(target).then(() => undefined)
        );
        return true;
    }

    private wired(target: CategoryActionTarget): WiredHandler | null {
        const handler = this.handlers[target.provider];
        return typeof handler.hide === 'function' &&
            typeof handler.restore === 'function'
            ? (handler as WiredHandler)
            : null;
    }

    private isStalkerAll(target: CategoryActionTarget): boolean {
        return (
            target.provider === 'stalker' &&
            String(target.item.category_id ?? target.item.id) === '*'
        );
    }

    private nameOf(target: CategoryActionTarget): string {
        return target.item.category_name ?? target.item.name ?? '';
    }
}
