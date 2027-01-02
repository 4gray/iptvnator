import type { MatDialog } from '@angular/material/dialog';
import { appUpdateReleasesListUrl } from '@iptvnator/shared/interfaces';
import { AppUpdateReleaseNotesDialogComponent } from '@iptvnator/workspace/release-notes/ui';

/**
 * Opens the full notes of a minor release (`0.27`). The browser build has no
 * bridge to load them through, so it opens the page on GitHub.
 */
export function openWhatsNewReleaseNotes(
    dialog: MatDialog,
    minorVersion: string
): void {
    const version = `${minorVersion}.0`;
    if (typeof window.electron?.getAppUpdateReleaseNotes === 'function') {
        AppUpdateReleaseNotesDialogComponent.open(dialog, {
            initialVersion: version,
        });
        return;
    }
    window.open(
        `${appUpdateReleasesListUrl('stable')}/tag/v${version}`,
        '_blank',
        'noreferrer'
    );
}
