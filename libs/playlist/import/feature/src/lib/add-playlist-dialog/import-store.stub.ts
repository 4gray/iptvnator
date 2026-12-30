import { signal } from '@angular/core';
import { Actions } from '@ngrx/effects';
import { Store } from '@ngrx/store';
import type { PlaylistMeta } from '@iptvnator/shared/interfaces';
import { type Observable, NEVER } from 'rxjs';

/** The store as the import dialog sees it, for specs. */
export function provideImportStore(
    store: { dispatch: unknown } = { dispatch: () => undefined },
    playlists: PlaylistMeta[] = [],
    actions$: Observable<unknown> = NEVER
) {
    return [
        {
            provide: Store,
            useValue: Object.assign(store, {
                selectSignal: () => signal(playlists),
            }),
        },
        { provide: Actions, useValue: actions$ },
    ];
}
