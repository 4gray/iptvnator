import type { MatDialog, MatDialogConfig } from '@angular/material/dialog';
import type { PlaylistMeta } from '@iptvnator/shared/interfaces';
import { dialogSize } from '@iptvnator/ui/dialog/dialog-size';

let loadingDialog = false;

/**
 * Opens the source properties dialog. The dialog, its form and the Material
 * fields it uses load on first use: every caller (dashboard, header, source
 * switcher, Sources, the error view) is on screen long before anyone asks
 * for the properties of a source.
 */
export async function openPlaylistInfoDialog(
    dialog: Pick<MatDialog, 'open'>,
    playlist: PlaylistMeta
): Promise<void> {
    // Clicks while the first load is in flight would each open an editor
    // once it arrives; only the first one does.
    if (loadingDialog) {
        return;
    }
    loadingDialog = true;
    let PlaylistInfoComponent: typeof import('./playlist-info.component').PlaylistInfoComponent;
    try {
        ({ PlaylistInfoComponent } = await import('./playlist-info.component'));
    } finally {
        loadingDialog = false;
    }
    // One frame for Sources, switcher, dashboard and workspace entry points.
    const config: MatDialogConfig<PlaylistMeta> = {
        ...dialogSize('md'),
        data: playlist,
    };
    dialog.open(PlaylistInfoComponent, config);
}
