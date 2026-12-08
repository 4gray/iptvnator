import { CategoryLockTarget } from './workspace-category-lock-action.service';

/** One category row a context-menu action applies to. */
export type CategoryActionTarget = CategoryLockTarget;

/**
 * What a provider fills in to offer "Hide category" in the right-click menu.
 * Both methods persist the change the same way the "Manage categories"
 * dialog does, refresh the rail, and report their own failures; they resolve
 * `false` when nothing changed. A handler that leaves either method out is
 * a stub: the menu then offers no Hide item for that provider.
 */
export interface CategoryQuickHideHandler {
    hide?(target: CategoryActionTarget): Promise<boolean>;
    restore?(target: CategoryActionTarget): Promise<boolean>;
}
