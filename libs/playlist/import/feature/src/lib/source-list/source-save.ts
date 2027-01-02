import { inject, type Signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Actions, ofType } from '@ngrx/effects';
import { Store } from '@ngrx/store';
import { PlaylistActions } from '@iptvnator/m3u-state';
import { StalkerSessionService } from '@iptvnator/portal/stalker/data-access';
import type { Playlist } from '@iptvnator/shared/interfaces';
import { playlistFor } from './source-check';
import type { SourceListRow } from './source-list-rows';

/** Stores sources of a pasted list without leaving the dialog. */
export function createSourceSave(autoImportEpg: Signal<boolean>) {
    const store = inject(Store);
    const stalkerSession = inject(StalkerSessionService);
    const saves = new Map<string, (saved: boolean) => void>();

    inject(Actions)
        .pipe(ofType(PlaylistActions.addPlaylistSettled), takeUntilDestroyed())
        .subscribe(({ playlistId, saved }) => saves.get(playlistId)?.(saved));

    /** Resolves once the source is in the user's storage, or is not. */
    function save(
        row: SourceListRow,
        found: Partial<Playlist> | undefined
    ): Promise<boolean> {
        const playlist = playlistFor(row.candidate, found, autoImportEpg());
        if (!playlist) return Promise.resolve(false);
        // As in the Stalker form: the session just negotiated replaces an
        // older one before the row can be used.
        if (playlist.macAddress)
            stalkerSession.publishImportedSession(playlist);
        return new Promise<boolean>((resolve) => {
            saves.set(playlist._id, resolve);
            store.dispatch(
                PlaylistActions.addPlaylist({ playlist, inBackground: true })
            );
        }).finally(() => saves.delete(playlist._id));
    }

    return save;
}
