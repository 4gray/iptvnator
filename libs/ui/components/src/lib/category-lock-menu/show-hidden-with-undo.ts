import { NotificationService } from '@iptvnator/services/notifications';

/** The two "… hidden" messages a context-menu hide can confirm with. */
export type HiddenMessageKey =
    'CATEGORY_ACTIONS.CATEGORY_HIDDEN' | 'CATEGORY_ACTIONS.GROUP_HIDDEN';

/**
 * Confirms a right-click hide with an "Undo" toast. Default duration, not
 * sticky: hiding is cheap to reverse from the "Manage categories" dialog too.
 */
export function showHiddenWithUndo(
    notifications: NotificationService,
    messageKey: HiddenMessageKey,
    name: string,
    undo: () => void | Promise<void>
): void {
    notifications.info(
        messageKey,
        { name },
        {
            action: {
                labelKey: 'CATEGORY_ACTIONS.UNDO',
                run: () => void undo(),
            },
        }
    );
}
