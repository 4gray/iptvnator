import { inject, Injectable } from '@angular/core';
import { dialogSize } from '@iptvnator/ui/dialog/dialog-size';
import { LazyMatDialog } from '../lazy-dialog/lazy-mat-dialog';
import type {
    ConfirmDialogComponent,
    ConfirmDialogData,
} from './confirm-dialog.component';
import { createLogger } from '@iptvnator/shared/logging';

const logger = createLogger('Dialogs');

@Injectable({
    providedIn: 'root',
})
export class DialogService {
    private readonly lazyDialog = inject(LazyMatDialog);

    /**
     * The dynamic import; a field so specs can substitute it. The component
     * loads with the first confirmation: this service is created with the
     * app, so a static import would put the component, Material's dialog
     * and buttons on the initial path.
     */
    loadConfirmDialog = () => import('./confirm-dialog.component');

    /**
     * Opens the confirm dialog with provided data. The returned promise
     * settles once the dialog is open; a failed chunk load is logged, and
     * the action is not performed.
     * @param data dialog meta info
     */
    async openConfirmDialog(data: ConfirmDialogData): Promise<void> {
        let dialogModule: Awaited<ReturnType<typeof this.loadConfirmDialog>>;
        let dialog: Awaited<ReturnType<LazyMatDialog['resolve']>>;
        try {
            [dialog, dialogModule] = await Promise.all([
                this.lazyDialog.resolve(),
                this.loadConfirmDialog(),
            ]);
        } catch (error) {
            logger.error('Could not open the confirmation dialog:', error);
            return;
        }
        const dialogRef = dialog.open<
            ConfirmDialogComponent,
            ConfirmDialogData
        >(dialogModule.ConfirmDialogComponent, {
            ...dialogSize('sm'),
            data,
            // A caller may still ask for a wider dialog (a long message).
            ...(data.width ? { width: data.width } : {}),
        });
        dialogRef
            .afterClosed()
            .subscribe((result) =>
                result && !data.keepOpenOnConfirm ? data.onConfirm() : null
            );
    }
}
