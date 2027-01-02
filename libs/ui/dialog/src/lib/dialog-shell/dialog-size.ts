import type { MatDialogConfig } from '@angular/material/dialog';

/** The width presets of the UI kit's dialog shell. */
export type DialogSize = 'sm' | 'md' | 'lg';

/**
 * - `sm`: a confirmation or a PIN prompt; two actions fit side by side in
 *   every locale.
 * - `md`: a form or a list.
 * - `lg`: a picker with a grid, a table, or long text.
 */
export const DIALOG_WIDTHS: Readonly<Record<DialogSize, string>> = {
    sm: '440px',
    md: '560px',
    lg: '760px',
};

/**
 * The pane class of a form, list or picker dialog (`md`, `lg`). Below the
 * phone width the shell's stylesheet opens such a pane edge to edge, as a
 * full-screen dialog; a confirmation or a PIN prompt (`sm`) stays a small
 * centred window. A call site that sets its own `panelClass` after the
 * spread passes this class along with it.
 */
export const DIALOG_PHONE_FULL_PANEL = 'app-dialog-pane--phone-full';

/**
 * The part of a `MatDialogConfig` a size preset owns. Spread it before the
 * call site's own options, so `data`, `autoFocus` or a tighter `maxHeight`
 * still win. The import is type-only, and a service created with the app
 * imports this file through `@iptvnator/ui/dialog/dialog-size`: the
 * library barrel would carry its components onto the startup path.
 */
export function dialogSize(
    size: DialogSize
): Pick<MatDialogConfig, 'width' | 'maxWidth' | 'maxHeight' | 'panelClass'> {
    return {
        width: DIALOG_WIDTHS[size],
        maxWidth: 'calc(100vw - 32px)',
        maxHeight: 'calc(100vh - 32px)',
        ...(size !== 'sm' && { panelClass: DIALOG_PHONE_FULL_PANEL }),
    };
}
